import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { GuardaSessao } from "../../src/adapters/http/sessao-revogavel.ts";
import { cunharCookie } from "../../src/adapters/http/sessao-cookie.ts";
import { criarRotasAgentes } from "../../src/adapters/http/rotas/agentes.ts";
import { rotasConectores } from "../../src/adapters/http/rotas/conectores.ts";
import type { DepsRotas } from "../../src/adapters/http/rotas/executar-caso.ts";
import { rotasWorkspaceAtual, rotasWorkspacesDaConta } from "../../src/adapters/http/rotas/workspaces-time.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { textoDominioRecusado } from "../../src/domain/workspace-seguranca.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import * as repoContas from "../../src/repositories/contas.repo.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import type { Quem } from "../../src/use-cases/conta.ts";
import { concluirOnboarding, criarBotDoOnboarding, garantirNod } from "../../src/use-cases/onboarding.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { depsSobreTrx, MARLON, servicosDeTeste, useCasesDeTeste } from "../helpers/deps-l6.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorDeTeste } from "../helpers/servidor-de-teste.ts";
import { withRollback } from "../helpers/with-rollback.ts";
import { mundoWs, pessoaComConta, type MundoWs } from "../helpers/workspaces-mundo.ts";

const SEGREDO = "segredo-de-teste";

const quemNo = (q: Quem, r: { sessao: { escopo: Escopo; sid: string } }): Quem => ({ ...q, escopo: r.sessao.escopo, sid: r.sessao.sid });

function sessaoHttp(q: Quem) {
  const escopo = q.escopo!;
  return { cookie: `nod_sessao=${cunharCookie(escopo, SEGREDO, q.sid)}`, ...escopo };
}

function guardaSobreTrx(trx: Tx): GuardaSessao {
  return {
    async conferir(escopo, sid) {
      return sid !== null && (await repoContas.sessaoViva(trx, sid, escopo)) !== null;
    },
    async criar() {
      return randomUUID();
    },
    async revogar() {
      return true;
    },
    async revogarOutras() {
      return 0;
    },
  };
}

async function criarServidorWorkspace(trx: Tx, m: MundoWs) {
  const dentro = async <T,>(escopo: Escopo, fn: (deps: Deps) => Promise<T>): Promise<T> => {
    const caixa: { valor?: T } = {};
    await trx.savepoint(async (sp) => {
      await vincularEscopo(sp, escopo);
      caixa.valor = await fn(depsSobreTrx(sp, escopo));
    });
    return caixa.valor as T;
  };
  const depsRotas: DepsRotas = {
    abrirTx: (escopo) => async (fn) => {
      const caixa: { valor?: unknown } = {};
      await trx.savepoint(async (sp) => {
        await vincularEscopo(sp, escopo);
        caixa.valor = await fn(sp);
      });
      return caixa.valor as never;
    },
    services: servicosDeTeste((t) => criarRepos(t, MARLON), MARLON),
    useCases: useCasesDeTeste(),
  };
  return servidorDeTeste([
    ...rotasWorkspacesDaConta({
      servico: m.w,
      guarda: guardaSobreTrx(trx),
      segredo: SEGREDO,
      seguro: false,
      emailDaSessao: async (escopo) => (await repoContas.contaDaPessoa(trx, escopo))?.email ?? null,
    }),
    ...rotasWorkspaceAtual(m.w),
    ...rotasConectores({ dentro, cifrar: (s) => s, decifrar: (s) => s }),
    ...criarRotasAgentes(depsRotas),
  ], { segredoSessao: SEGREDO });
}

describeIntegracao("ADA-319: segurança do workspace, enforcement no servidor e histórico", () => {
  it("apenas dono e admin gerem segurança; membro recebe 403 e domínio/link/bots/apps/proativas bloqueiam no servidor", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = mundoWs(trx);
      const donoPessoal = await pessoaComConta(m, "Dono");
      const candidatoFora = await pessoaComConta(m, "Fora");
      const candidatoAprovado = await pessoaComConta(m, "Aprovado");
      const candidatoRecusado = await pessoaComConta(m, "Recusado");
      const membroConta = await pessoaComConta(m, "Membro");
      const adminConta = await pessoaComConta(m, "Admin");

      const leapy = await m.w.criar(donoPessoal, { nome: "Leapy", endereco: `leapy-${Math.random().toString(36).slice(2, 8)}` });
      const dono = quemNo(donoPessoal, leapy);
      const srv = await criarServidorWorkspace(trx, m);
      try {
        const sDono = sessaoHttp(dono);

        // Adiciona Admin e Membro antes de restringir o domínio.
        const cAdmin = await m.w.convidar(dono.escopo!, { emails: [adminConta.email], papel: "admin" });
        expect(cAdmin.envios[0]?.resultado).toBe("enviado");
        const convAdmin = (await m.w.estado(dono.escopo!)).convites.find((c) => c.email === adminConta.email);
        const entAdmin = await m.w.aceitar(adminConta, { conviteId: convAdmin!.id });
        if (!("sessao" in entAdmin)) throw new Error("admin não deveria ficar pendente");
        const admin = quemNo(adminConta, entAdmin);
        const sAdmin = sessaoHttp(admin);

        const cMembro = await m.w.convidar(dono.escopo!, { emails: [membroConta.email], papel: "membro" });
        expect(cMembro.envios[0]?.resultado).toBe("enviado");
        const convMembro = (await m.w.estado(dono.escopo!)).convites.find((c) => c.email === membroConta.email);
        const entMembro = await m.w.aceitar(membroConta, { conviteId: convMembro!.id });
        if (!("sessao" in entMembro)) throw new Error("membro não deveria ficar pendente");
        const membro = quemNo(membroConta, entMembro);
        const sMembro = sessaoHttp(membro);

        // 1) Membro recebe 403 em todas as rotas de segurança e pedidos de link.
        for (const [metodo, path, body] of [
          ["GET", "workspace/seguranca", undefined],
          ["PUT", "workspace/seguranca", { proativas: false }],
          ["PUT", "workspace/seguranca/dominios", { dominios: ["leapy.test"] }],
          ["GET", "workspace/link/pedidos", undefined],
          ["POST", `workspace/link/pedidos/${randomUUID()}/aprovar`, {}],
          ["POST", `workspace/link/pedidos/${randomUUID()}/recusar`, {}],
        ] as const) {
          const r = await srv.chamar(sMembro, metodo, path, body);
          expect(r.status).toBe(403);
        }

        // 2) Domínio público é recusado; domínio corporativo restringe convites e entrada por link (HTTP 403 claro).
        const rPublico = await srv.chamar(sDono, "PUT", "workspace/seguranca/dominios", { dominios: ["gmail.com"] });
        expect(rPublico.status).toBe(400);

        const rDom = await srv.chamar(sDono, "PUT", "workspace/seguranca/dominios", { dominios: ["LEAPY.TEST"] });
        expect(rDom.status).toBe(200);
        expect(await rDom.json()).toMatchObject({ dominiosPermitidos: ["leapy.test"] });

        const convFora = await m.w.convidar(dono.escopo!, { emails: [candidatoFora.email], papel: "membro" });
        expect(convFora.envios).toEqual([{ email: candidatoFora.email, resultado: "dominio_recusado" }]);

        const link = await m.w.criarLink(dono.escopo!, { dias: 7, limite: 10, papel: "membro" });
        const linkToken = link.url.split("/").at(-1)!;

        // Candidato com e-mail @exemplo.com.br tenta aceitar o link quando o workspace só aceita @leapy.test.
        const rFora = await fetch(`${srv.url}/api/conta/convite/aceitar`, {
          method: "POST",
          headers: { cookie: sessaoHttp(candidatoFora).cookie, "content-type": "application/json" },
          body: JSON.stringify({ token: linkToken }),
        });
        expect(rFora.status).toBe(403);
        expect(await rFora.json()).toMatchObject({
          codigo: "nao_permitido",
          motivo: "dominio_nao_permitido",
          mensagem: textoDominioRecusado(["leapy.test"]),
        });

        const domTeste = candidatoAprovado.email.split("@")[1]!;

        // Admin libera o domínio das contas de teste + exige aprovação de link.
        expect((await srv.chamar(sAdmin, "PUT", "workspace/seguranca/dominios", { dominios: [domTeste] })).status).toBe(200);
        const rSeg = await srv.chamar(sAdmin, "PUT", "workspace/seguranca", {
          linkAprovacao: true,
          criacaoBots: "admins",
          appsRestrito: true,
          appsPermitidos: ["slack"],
          proativas: false,
        });
        expect(rSeg.status).toBe(200);
        expect(await rSeg.json()).toMatchObject({
          dominiosPermitidos: [domTeste],
          linkAprovacao: true,
          criacaoBots: "admins",
          appsRestrito: true,
          appsPermitidos: ["slack"],
          proativas: false,
        });

        // 3) Entrada por link com aprovação ligada -> HTTP 202 sem cookie de troca, aviso aos admins, aprovar e recusar.
        const rPrevia = await fetch(`${srv.url}/api/conta/convite?t=${encodeURIComponent(linkToken)}`);
        expect(rPrevia.status).toBe(200);
        expect(await rPrevia.json()).toMatchObject({ linkAprovacao: true, dominiosPermitidos: [domTeste] });

        const avisosAntes = m.avisos.length;
        const rPed1 = await fetch(`${srv.url}/api/conta/convite/aceitar`, {
          method: "POST",
          headers: { cookie: sessaoHttp(candidatoAprovado).cookie, "content-type": "application/json" },
          body: JSON.stringify({ token: linkToken }),
        });
        expect(rPed1.status).toBe(202);
        const bodyPed1 = (await rPed1.json()) as { pendente: boolean; pedidoId: string; mensagem: string };
        expect(bodyPed1).toMatchObject({ pendente: true, pedidoId: expect.any(String), mensagem: expect.any(String) });
        expect(rPed1.headers.getSetCookie().some((c) => c.startsWith("nod_sessao="))).toBe(false);

        const novosAvisos = m.avisos.slice(avisosAntes);
        expect(novosAvisos.some((a) => a.payload?.kind === "workspace" && a.payload.tipo === "pedido_link" && a.payload.pedidoId === bodyPed1.pedidoId)).toBe(true);

        const estadoComPedido = await (await srv.chamar(sDono, "GET", "workspace")).json() as { pedidosLink: { id: string }[]; pedidos: number };
        expect(estadoComPedido.pedidosLink).toHaveLength(1);
        expect(estadoComPedido.pedidos).toBeGreaterThanOrEqual(1);

        const listaPed = await (await srv.chamar(sDono, "GET", "workspace/link/pedidos")).json() as { pedidos: { id: string; email: string; papel: string }[] };
        expect(listaPed.pedidos).toEqual([expect.objectContaining({ id: bodyPed1.pedidoId, email: candidatoAprovado.email, papel: "membro" })]);

        const rAprova = await srv.chamar(sAdmin, "POST", `workspace/link/pedidos/${bodyPed1.pedidoId}/aprovar`, {});
        expect(rAprova.status).toBe(200);
        expect(await rAprova.json()).toMatchObject({ ok: true, status: "ok", pessoaId: expect.any(String) });

        // Repetir decisão já encerrada falha; aprovado agora é membro.
        const rAprovaRepetida = await srv.chamar(sDono, "POST", `workspace/link/pedidos/${bodyPed1.pedidoId}/aprovar`, {});
        expect(rAprovaRepetida.ok).toBe(false);
        expect([404, 409]).toContain(rAprovaRepetida.status);
        const membrosDepois = (await m.w.estado(dono.escopo!)).membros.map((x) => x.email);
        expect(membrosDepois).toContain(candidatoAprovado.email);
        expect(m.avisos.some((a) => a.texto.includes("aprovou"))).toBe(true);

        // Segundo pedido recusado pelo admin não entra.
        const rPed2 = await fetch(`${srv.url}/api/conta/convite/aceitar`, {
          method: "POST",
          headers: { cookie: sessaoHttp(candidatoRecusado).cookie, "content-type": "application/json" },
          body: JSON.stringify({ token: linkToken }),
        });
        expect(rPed2.status).toBe(202);
        const bodyPed2 = (await rPed2.json()) as { pedidoId: string };
        const rRecusa = await srv.chamar(sDono, "POST", `workspace/link/pedidos/${bodyPed2.pedidoId}/recusar`, {});
        expect(rRecusa.status).toBe(200);
        expect(await rRecusa.json()).toMatchObject({ ok: true, status: "ok" });
        expect((await m.w.estado(dono.escopo!)).membros.map((x) => x.email)).not.toContain(candidatoRecusado.email);
        expect(m.avisos.some((a) => a.texto.includes("não aprovou") || a.texto.includes("recus"))).toBe(true);

        // 4) Rotas HTTP de bots (/agentes e /duplicar) e onboarding (onboarding.ts:201) no Postgres real:
        // sob "admins", membro novo ganha o Nod e conclui o onboarding sem bot, mas criarBotDoOnboarding recusa com nao_permitido; admin cria normalmente.
        await vincularEscopo(trx, membro.escopo!);
        const depsMembroOnb = depsSobreTrx(trx, membro.escopo!);
        await garantirNod(depsMembroOnb, {});
        await expect(
          criarBotDoOnboarding(depsMembroOnb, { nome: "Atendente", descricao: "Triagem inicial." }),
        ).rejects.toMatchObject({ codigo: "nao_permitido", cause: "criacao_bots_bloqueada" });
        const onbConcluido = await concluirOnboarding(depsMembroOnb, {});
        expect(onbConcluido.data.botId).toBeNull();

        await vincularEscopo(trx, admin.escopo!);
        const depsAdminOnb = depsSobreTrx(trx, admin.escopo!);
        const onbAdmin = await criarBotDoOnboarding(depsAdminOnb, { nome: "Secretária", descricao: "Agenda e pendências." });
        expect(onbAdmin.data.agente.nome).toBe("Secretária");

        const botMembro = await srv.chamar(sMembro, "POST", "agentes", { dono: "pessoa", nome: "Proibido" });
        expect(botMembro.status).toBe(403);

        const botAdmin = await srv.chamar(sAdmin, "POST", "agentes", { dono: "empresa", nome: "Permitido" });
        expect(botAdmin.status).toBe(201);
        const botId = ((await botAdmin.json()) as { agente: { id: string } }).agente.id;

        expect((await srv.chamar(sMembro, "POST", `agentes/${botId}/duplicar`, {})).status).toBe(403);
        const dupAdmin = await srv.chamar(sAdmin, "POST", `agentes/${botId}/duplicar`, {});
        expect([200, 201]).toContain(dupAdmin.status);

        expect((await srv.chamar(sDono, "PUT", "workspace/seguranca", { criacaoBots: "desligado" })).status).toBe(200);
        expect((await srv.chamar(sDono, "POST", "agentes", { dono: "pessoa", nome: "Nem Dono" })).status).toBe(403);

        // 5) GET /conectores oculta apps não permitidos para membro (mantendo slack e slack--time), e preserva catálogo para admin.
        await vincularEscopo(trx, membro.escopo!);
        const depsMembro = depsSobreTrx(trx, membro.escopo!);
        await depsMembro.repos.conectores.criar({ nome: "Gmail", slug: "gmail", transporte: "http", url: "https://mcp.exemplo.test/gmail", declaracao: "toca" });
        await depsMembro.repos.conectores.criar({ nome: "Slack", slug: "slack--time", transporte: "http", url: "https://mcp.exemplo.test/slack", declaracao: "toca" });

        await vincularEscopo(trx, admin.escopo!);
        const depsAdmin = depsSobreTrx(trx, admin.escopo!);
        await depsAdmin.repos.conectores.criar({ nome: "Gmail", slug: "gmail", transporte: "http", url: "https://mcp.exemplo.test/gmail", declaracao: "toca" });
        await depsAdmin.repos.conectores.criar({ nome: "Slack", slug: "slack--time", transporte: "http", url: "https://mcp.exemplo.test/slack", declaracao: "toca" });

        const connMembro = await srv.chamar(sMembro, "GET", "conectores");
        expect(connMembro.status).toBe(200);
        const bodyConnMembro = (await connMembro.json()) as { conectores: { slug: string }[]; marketplace: { slug: string }[] };
        expect(bodyConnMembro.conectores.map((c) => c.slug)).toEqual(["slack--time"]);
        expect(bodyConnMembro.marketplace.map((a) => a.slug)).toEqual(["slack"]);

        const connAdmin = await srv.chamar(sAdmin, "GET", "conectores");
        expect(connAdmin.status).toBe(200);
        const bodyConnAdmin = (await connAdmin.json()) as { conectores: { slug: string }[]; marketplace: { slug: string }[] };
        expect(bodyConnAdmin.conectores.map((c) => c.slug).sort()).toEqual(["gmail", "slack--time"]);
        expect(bodyConnAdmin.marketplace.some((a) => a.slug === "gmail")).toBe(true);

        // 6) Histórico de auditoria traduz alterações de segurança e decisões de pedido em português.
        const rHist = await srv.chamar(sDono, "GET", "workspace/historico");
        expect(rHist.status).toBe(200);
        const frases = ((await rHist.json()) as { eventos: { frase: string }[] }).eventos.map((e) => e.frase);
        expect(frases.some((f) => f.includes("domínios permitidos"))).toBe(true);
        expect(frases.some((f) => f.includes("aprovação para entrada por link"))).toBe(true);
        expect(frases.some((f) => f.includes("criação e compartilhamento de bots"))).toBe(true);
        expect(frases.some((f) => f.includes("restringiu apps permitidos"))).toBe(true);
        expect(frases.some((f) => f.includes("mensagens proativas dos bots"))).toBe(true);
        expect(frases.some((f) => f.includes("aprovou entrada pelo link"))).toBe(true);

        // 7) Revisão PR #1: link trocado encerra pedido antigo (com commit antes do 409), libera novo pedido e boas-vindas usa o papel do link ("admin").
        const candLinkNovo = await pessoaComConta(m, "linknovoadmin");
        const rLinkB = await srv.chamar(sDono, "POST", "workspace/link", { dias: 7, limite: 5, papel: "admin" });
        expect(rLinkB.status).toBe(200);
        const tokenB = new URL(((await rLinkB.json()) as { url: string }).url).pathname.split("/").pop()!;

        const rPedB = await fetch(`${srv.url}/api/conta/convite/aceitar`, {
          method: "POST",
          headers: { cookie: sessaoHttp(candLinkNovo).cookie, "content-type": "application/json" },
          body: JSON.stringify({ token: tokenB }),
        });
        expect(rPedB.status).toBe(202);
        const pedB = (await rPedB.json()) as { pedidoId: string };

        // Admin troca o link por C antes de aprovar o pedido B.
        const rLinkC = await srv.chamar(sDono, "POST", "workspace/link", { dias: 7, limite: 5, papel: "admin" });
        expect(rLinkC.status).toBe(200);
        const tokenC = new URL(((await rLinkC.json()) as { url: string }).url).pathname.split("/").pop()!;

        // Tentar aprovar pedB falha (409), MAS comita o encerramento de pedB e o evento no Histórico.
        const rAprovaAntigo = await srv.chamar(sDono, "POST", `workspace/link/pedidos/${pedB.pedidoId}/aprovar`, {});
        expect(rAprovaAntigo.status).toBe(409);

        const pedDepois = await (await srv.chamar(sDono, "GET", "workspace/link/pedidos")).json() as { pedidos: { id: string }[] };
        expect(pedDepois.pedidos.some((p) => p.id === pedB.pedidoId)).toBe(false);

        const rHistEncerrado = await (await srv.chamar(sDono, "GET", "workspace/historico")).json() as { eventos: { frase: string }[] };
        expect(rHistEncerrado.eventos.some((e) => e.frase.includes("Pedido de entrada pelo link encerrado"))).toBe(true);

        // Mesma pessoa consegue pedir de novo pelo link C (papel admin) e recebe boas-vindas como admin.
        const avisosAntesAdmin = m.avisos.length;
        const rPedC = await fetch(`${srv.url}/api/conta/convite/aceitar`, {
          method: "POST",
          headers: { cookie: sessaoHttp(candLinkNovo).cookie, "content-type": "application/json" },
          body: JSON.stringify({ token: tokenC }),
        });
        expect(rPedC.status).toBe(202);
        const pedC = (await rPedC.json()) as { pedidoId: string };

        const rAprovaAdmin = await srv.chamar(sDono, "POST", `workspace/link/pedidos/${pedC.pedidoId}/aprovar`, {});
        expect(rAprovaAdmin.status).toBe(200);
        const novosAvisosAdmin = m.avisos.slice(avisosAntesAdmin);
        const boasVindasAdmin = novosAvisosAdmin.find((a) => a.payload?.kind === "workspace" && a.payload.tipo === "entrou");
        expect(boasVindasAdmin?.texto).toContain("como admin");
        expect(boasVindasAdmin?.texto).not.toContain("como membro");
      } finally {
        await srv.close();
      }
    });
  });
});
