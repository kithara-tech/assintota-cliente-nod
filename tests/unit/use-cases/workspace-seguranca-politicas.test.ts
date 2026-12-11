import { describe, expect, it } from "vitest";
import { descreverNegacao } from "../../../src/domain/estado-degradacao.ts";
import { avisarPessoa } from "../../../src/use-cases/avisar-pessoa.ts";
import { chamarFerramentaFase1 } from "../../../src/use-cases/chamar-ferramenta.ts";
import { concederLote } from "../../../src/use-cases/conceder.ts";
import { criarAgente, criarAgenteSemReserva } from "../../../src/use-cases/criar-agente.ts";
import { duplicarAgente } from "../../../src/use-cases/duplicar-agente.ts";
import { emitirPlanoTurno } from "../../../src/use-cases/emitir-plano-turno.ts";
import { habilitarConector } from "../../../src/use-cases/habilitar-conector.ts";
import { concluirInstalarApp } from "../../../src/use-cases/instalar-app.ts";
import { concluirOnboarding, criarBotDoOnboarding } from "../../../src/use-cases/onboarding.ts";
import { pedirAcesso } from "../../../src/use-cases/pedir-acesso.ts";
import { registrarConector } from "../../../src/use-cases/registrar-conector.ts";
import { reservarAppSlack } from "../../../src/use-cases/slack/levar.ts";
import { depsEmMemoria, esperarErro, executar, MARLON } from "../../helpers/deps-l6.ts";
import { TENANT_PADRAO } from "../../helpers/ids.ts";
import { definirPapelEmMemoria, definirSegurancaEmMemoria } from "../../helpers/repos-memoria.ts";

const AGORA = 1_758_000_000_000;
const PRONTO = { estado: "pronto" as const, versao: "1.0.0", em: AGORA };

async function botComTurno(
  d: ReturnType<typeof depsEmMemoria>,
  opcoes: { origem?: "conversa" | "rotina"; confirmado?: boolean; nome?: string } = {},
) {
  const { data } = await executar(d.deps, criarAgente, { dono: "pessoa", nome: opcoes.nome ?? "Vera" });
  if (opcoes.confirmado ?? true) {
    await d.deps.repos.agentes.atualizarPerfil(data.agente.id, { confirmado: true });
  }
  const turno = await d.deps.repos.turnos.enfileirar({
    executor: "catcher",
    conversaId: data.conversa.id,
    agenteId: data.agente.id,
    origem: opcoes.origem ?? "conversa",
    prazoEm: AGORA + 60_000,
    profundidade: 0,
    entradaTexto: "verifique o status",
    entradaConfianca: "confiavel",
    modelo: "auto",
    harness: "claude-cli",
  });
  if (!turno) throw new Error("turno não criado");
  await d.deps.repos.turnos.reivindicar({ machineId: "m1", agora: AGORA });
  return { agenteId: data.agente.id, conversaId: data.conversa.id, turnoId: turno.id };
}

describe("ADA-319: políticas de segurança do workspace nos casos de uso", () => {
  describe("quem pode criar e compartilhar bots (seg_criacao_bots)", () => {
    it("criacaoBots = 'admins': membro é bloqueado em criarAgente, duplicarAgente, reservarAppSlack e perde criar_bots no plano; admin e dono passam", async () => {
      const mem = depsEmMemoria(MARLON, { relogio: () => AGORA });
      const { deps, banco } = mem;
      const { data: base } = await executar(deps, criarAgente, { dono: "pessoa", nome: "Vera" });
      await deps.repos.agentes.atualizarPerfil(base.agente.id, { confirmado: true });
      const turnoBase = await deps.repos.turnos.enfileirar({
        executor: "catcher",
        conversaId: base.conversa.id,
        agenteId: base.agente.id,
        origem: "conversa",
        prazoEm: AGORA + 60_000,
        profundidade: 0,
        entradaTexto: "olá",
        entradaConfianca: "confiavel",
        modelo: "auto",
        harness: "claude-cli",
      });

      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { criacaoBots: "admins" });
      definirPapelEmMemoria(banco, MARLON, "membro");

      await esperarErro(() => criarAgente(deps, { dono: "pessoa", nome: "Bot Membro" }), "nao_permitido");
      await esperarErro(() => criarAgente(deps, { dono: "empresa", nome: "Bot Time" }), "nao_permitido");
      await esperarErro(() => duplicarAgente(deps, { agenteId: base.agente.id }), "nao_permitido");
      await esperarErro(() => reservarAppSlack(deps, { agenteId: base.agente.id, modo: "compartilhado" }), "nao_permitido");

      const planoMembro = (await executar(deps, emitirPlanoTurno, { turnoId: turnoBase!.id, machineId: "m1", executor: "local", harnesses: { "claude-cli": PRONTO } })).data;
      expect(planoMembro.catalogo.ferramentas.some((f) => f.nome === "criar_bots")).toBe(false);

      definirPapelEmMemoria(banco, MARLON, "admin");
      const { data: criadoAdmin } = await executar(deps, criarAgente, { dono: "empresa", nome: "Bot Admin" });
      expect(criadoAdmin.agente.nome).toBe("Bot Admin");
      const { data: copiado } = await executar(deps, duplicarAgente, { agenteId: base.agente.id });
      expect(copiado.agente.duplicadoDe).toBe(base.agente.id);
      // Cobertura em memória de cofre para reservarAppSlack além do portão de política.
      deps.repos.cofre = { ...deps.repos.cofre, itemVivo: async () => null };
      const { data: slackAdmin } = await executar(deps, reservarAppSlack, { agenteId: base.agente.id, modo: "compartilhado" });
      expect(slackAdmin.app.agenteId).toBe(base.agente.id);

      const planoAdmin = (await executar(deps, emitirPlanoTurno, { turnoId: turnoBase!.id, machineId: "m1", executor: "local", harnesses: { "claude-cli": PRONTO } })).data;
      expect(planoAdmin.catalogo.ferramentas.some((f) => f.nome === "criar_bots")).toBe(true);
    });

    it("onboarding de membro novo em workspace 'Só admins' (onboarding.ts:201): criarBotDoOnboarding recusa com nao_permitido (criacao_bots_bloqueada), enquanto garantirNod e concluirOnboarding sem bot funcionam", async () => {
      const mem = depsEmMemoria(MARLON, { relogio: () => AGORA });
      const { deps, banco } = mem;

      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { criacaoBots: "admins" });
      definirPapelEmMemoria(banco, MARLON, "membro");

      await expect(
        criarBotDoOnboarding(deps, { nome: "Atendente", descricao: "Triagem de mensagens e suporte." }),
      ).rejects.toMatchObject({ codigo: "nao_permitido", cause: "criacao_bots_bloqueada" });
      expect((await deps.repos.onboarding.buscar()).botId).toBeNull();

      // Concluir o onboarding sem bot continua possível para não prender o membro na entrada.
      const { data: concluidoSemBot } = await executar(deps, concluirOnboarding, {});
      expect(concluidoSemBot.concluidoEm).toBe(AGORA);
      expect(concluidoSemBot.botId).toBeNull();
    });

    it("criacaoBots = 'desligado': bloqueia até o dono na criação, duplicação e Slack, mas mantém criarAgenteSemReserva (Nod) liberado", async () => {
      const mem = depsEmMemoria(MARLON, { relogio: () => AGORA });
      const { deps, banco } = mem;
      const { data: base } = await executar(deps, criarAgente, { dono: "pessoa", nome: "Vera" });

      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { criacaoBots: "desligado" });
      definirPapelEmMemoria(banco, MARLON, "dono");

      await esperarErro(() => criarAgente(deps, { dono: "pessoa", nome: "Bloqueado" }), "nao_permitido");
      await esperarErro(() => duplicarAgente(deps, { agenteId: base.agente.id }), "nao_permitido");
      await esperarErro(() => reservarAppSlack(deps, { agenteId: base.agente.id, modo: "compartilhado" }), "nao_permitido");

      definirPapelEmMemoria(banco, MARLON, "membro");
      const nod = await criarAgenteSemReserva(deps, { dono: "pessoa", nome: "Nod", titulo: "Workspace", descricao: "Sistema" });
      expect(nod.data.agente.nome).toBe("Nod");
    });
  });

  describe("mensagens proativas (seg_proativas)", () => {
    it("proativas = false: omite avisar_pessoa no plano e faz avisarPessoa retornar erro 'proativas_desligadas' sem gravar", async () => {
      const mem = depsEmMemoria(MARLON, { relogio: () => AGORA });
      const { deps, banco } = mem;
      const bot = await botComTurno(mem, { origem: "rotina" });

      const planoAntes = (await executar(deps, emitirPlanoTurno, { turnoId: bot.turnoId, machineId: "m1", executor: "local", harnesses: { "claude-cli": PRONTO } })).data;
      expect(planoAntes.catalogo.ferramentas.some((f) => f.nome === "avisar_pessoa")).toBe(true);

      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { proativas: false });

      const planoDepois = (await executar(deps, emitirPlanoTurno, { turnoId: bot.turnoId, machineId: "m1", executor: "local", harnesses: { "claude-cli": PRONTO } })).data;
      expect(planoDepois.catalogo.ferramentas.some((f) => f.nome === "avisar_pessoa")).toBe(false);

      const antesMsgs = banco.mensagens.length;
      const res = await avisarPessoa(deps, {
        turnoId: bot.turnoId,
        agenteId: bot.agenteId,
        conversaId: bot.conversaId,
        texto: "Novo evento crítico no sistema",
      });
      expect(res.data).toMatchObject({ ok: false, erro: "proativas_desligadas", instrucao: expect.stringContaining("proativas") });
      expect(banco.mensagens).toHaveLength(antesMsgs);
    });
  });

  describe("lista branca de apps permitidos (seg_apps_restrito / seg_apps_permitidos)", () => {
    it("bloqueia registrarConector, habilitarConector, concederLote e pedirAcesso fora da lista; aceita multi-conta do app permitido", async () => {
      const mem = depsEmMemoria(MARLON, { relogio: () => AGORA });
      const { deps, banco } = mem;
      const bot = await botComTurno(mem, { origem: "conversa" });

      const gmail = await deps.repos.conectores.criar({ nome: "Gmail", slug: "gmail", transporte: "http", url: "https://mcp.exemplo.test/gmail", declaracao: "toca" });
      await deps.repos.conectores.registrarSonda(gmail!.id, {
        ok: true,
        agora: AGORA,
        catalogo: [{ nome: "ler_email", descricao: "Lê e-mails", schema: { type: "object" }, readOnlyHint: true }],
      });
      // Desliga antes de restringir para provar que religar é bloqueado enquanto desligar segue liberado.
      await deps.repos.conectores.habilitar(gmail!.id, false);

      const slackBase = await deps.repos.conectores.criar({ nome: "Slack", slug: "slack", transporte: "http", url: "https://mcp.exemplo.test/slack", declaracao: "toca" });
      await deps.repos.conectores.registrarSonda(slackBase!.id, {
        ok: true,
        agora: AGORA,
        catalogo: [{ nome: "postar", descricao: "Posta no canal", schema: { type: "object" }, readOnlyHint: false }],
      });

      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { appsRestrito: true, appsPermitidos: ["slack"] });

      await esperarErro(
        () => registrarConector(deps, { nome: "Linear", slug: "linear", transporte: "stdio", comando: "linear-mcp", cifrar: (s) => s }),
        "nao_permitido",
      );
      await esperarErro(() => habilitarConector(deps, { conectorId: gmail!.id, habilitado: true }), "nao_permitido");
      await esperarErro(() => concederLote(deps, { agenteId: bot.agenteId, conectorId: gmail!.id, capacidades: ["ler_email"], autorTipo: "pessoa" }), "nao_permitido");
      await esperarErro(
        () => pedirAcesso(deps, {
          turnoId: bot.turnoId,
          agenteId: bot.agenteId,
          conversaId: bot.conversaId,
          conector: "gmail",
          capacidades: ["ler_email"],
          nivel: "leitura",
          nao_pedido: [],
        }),
        "nao_permitido",
      );

      // Multi-conta do app permitido ("slack--vendas") passa na política.
      const multi = await registrarConector(deps, { nome: "Slack Vendas", slug: "slack--vendas", transporte: "stdio", comando: "slack-mcp", cifrar: (s) => s });
      expect(multi.data.slug).toBe("slack--vendas");

      const concedidoSlack = await concederLote(deps, { agenteId: bot.agenteId, conectorId: slackBase!.id, capacidades: ["postar"], autorTipo: "pessoa" });
      expect(concedidoSlack.data.concessoes).toHaveLength(1);
    });

    it("filtra conectores no emitirPlanoTurno e recusa chamada direta, apps_buscar e apps_usar para app não permitido em plano já emitido", async () => {
      const mem = depsEmMemoria(MARLON, { relogio: () => AGORA });
      const { deps, banco } = mem;
      const bot = await botComTurno(mem, { origem: "conversa" });

      const gmail = await deps.repos.conectores.criar({ nome: "Gmail", slug: "gmail", transporte: "http", url: "https://mcp.exemplo.test/gmail", declaracao: "toca" });
      await deps.repos.conectores.registrarSonda(gmail!.id, {
        ok: true,
        agora: AGORA,
        catalogo: [{ nome: "listar_emails", descricao: "Lista e-mails da caixa", schema: { type: "object" }, readOnlyHint: true }],
      });
      const slack = await deps.repos.conectores.criar({ nome: "Slack", slug: "slack--time", transporte: "http", url: "https://mcp.exemplo.test/slack", declaracao: "toca" });
      await deps.repos.conectores.registrarSonda(slack!.id, {
        ok: true,
        agora: AGORA,
        catalogo: [{ nome: "listar_canais", descricao: "Lista canais do time", schema: { type: "object" }, readOnlyHint: true }],
      });
      await concederLote(deps, { agenteId: bot.agenteId, conectorId: gmail!.id, capacidades: ["listar_emails"], autorTipo: "pessoa" });
      await concederLote(deps, { agenteId: bot.agenteId, conectorId: slack!.id, capacidades: ["listar_canais"], autorTipo: "pessoa" });

      // Conector extra não concedido no plano também aparece em apps_buscar se permitido.
      const gmailExtra = await deps.repos.conectores.buscar(gmail!.id);
      expect(gmailExtra?.slug).toBe("gmail");

      // Plano emitido ANTES da restrição contém tanto Gmail quanto Slack--time.
      const planoAntigo = (await executar(deps, emitirPlanoTurno, { turnoId: bot.turnoId, machineId: "m1", executor: "local", harnesses: { "claude-cli": PRONTO } })).data;
      expect(planoAntigo.catalogo.servidores.map((s) => s.nome).sort()).toEqual(["gmail", "slack--time"]);

      // Admin restringe apenas para ["slack"].
      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { appsRestrito: true, appsPermitidos: ["slack"] });

      // Novo plano já omite Gmail, mantendo apenas slack--time.
      const planoNovo = (await executar(deps, emitirPlanoTurno, { turnoId: bot.turnoId, machineId: "m1", executor: "local", harnesses: { "claude-cli": PRONTO } })).data;
      expect(planoNovo.catalogo.servidores.map((s) => s.nome)).toEqual(["slack--time"]);
      expect(planoNovo.catalogo.ferramentas.some((f) => f.conectorId === gmail!.id)).toBe(false);
      expect(planoNovo.catalogo.ferramentas.some((f) => f.conectorId === slack!.id)).toBe(true);

      // Turno em andamento com planoAntigo: apps_buscar não exibe ferramentas de Gmail; exibe apenas Slack.
      const busca = await chamarFerramentaFase1(deps, {
        turnoId: bot.turnoId,
        agenteId: bot.agenteId,
        nome: "apps_buscar",
        argumentos: { busca: "lista" },
        plano: planoAntigo,
      });
      if (!("ok" in busca.data) || !busca.data.ok) throw new Error("esperava resposta ok em apps_buscar");
      expect(busca.data.conteudo).not.toContain("gmail");
      expect(busca.data.conteudo).toContain("slack--time");

      // apps_usar recusado ao tentar acionar ferramenta do Gmail presente no planoAntigo -> app_bloqueado_workspace.
      const usar = await chamarFerramentaFase1(deps, {
        turnoId: bot.turnoId,
        agenteId: bot.agenteId,
        nome: "apps_usar",
        argumentos: { ferramenta: "gmail__listar_emails", argumentos: {} },
        plano: planoAntigo,
      });
      expect(usar.data).toMatchObject({ ok: false, negacao: { motivo: "app_bloqueado_workspace", terminal: true } });

      // Novo turno ativo: apps_usar com planoNovo (Gmail já omitido do catálogo) devolve erro explícito app_bloqueado_workspace sem bloquear o turno,
      // e em seguida a chamada direta com planoAntigo no mesmo turno2 é negada de forma terminal.
      const turno2 = await deps.repos.turnos.enfileirar({
        executor: "catcher",
        conversaId: bot.conversaId,
        agenteId: bot.agenteId,
        origem: "conversa",
        prazoEm: AGORA + 60_000,
        profundidade: 0,
        entradaTexto: "tente de novo",
        entradaConfianca: "confiavel",
        modelo: "auto",
        harness: "claude-cli",
      });
      await deps.repos.turnos.reivindicar({ machineId: "m1", agora: AGORA });

      const planoNovoTurno2 = { ...planoNovo, turnoId: turno2!.id };
      const usarPlanoNovo = await chamarFerramentaFase1(deps, {
        turnoId: turno2!.id,
        agenteId: bot.agenteId,
        nome: "apps_usar",
        argumentos: { ferramenta: "gmail__listar_emails", argumentos: {} },
        plano: planoNovoTurno2,
      });
      expect(usarPlanoNovo.data).toMatchObject({ ok: true, isError: true });
      if ("ok" in usarPlanoNovo.data && usarPlanoNovo.data.ok) {
        expect(usarPlanoNovo.data.conteudo).toContain("app_bloqueado_workspace");
      }

      const planoAntigoTurno2 = { ...planoAntigo, turnoId: turno2!.id };
      const fDireta = await chamarFerramentaFase1(deps, {
        turnoId: turno2!.id,
        agenteId: bot.agenteId,
        nome: "gmail__listar_emails",
        argumentos: {},
        plano: planoAntigoTurno2,
      });
      expect(fDireta.data).toMatchObject({ ok: false, negacao: { motivo: "app_bloqueado_workspace", classe: "ferramenta_negada", terminal: true } });

      // Turno 3 ativo: chamada direta com planoNovo (já filtrado) também devolve app_bloqueado_workspace.
      const turno3 = await deps.repos.turnos.enfileirar({
        executor: "catcher",
        conversaId: bot.conversaId,
        agenteId: bot.agenteId,
        origem: "conversa",
        prazoEm: AGORA + 60_000,
        profundidade: 0,
        entradaTexto: "tente de novo 2",
        entradaConfianca: "confiavel",
        modelo: "auto",
        harness: "claude-cli",
      });
      await deps.repos.turnos.reivindicar({ machineId: "m1", agora: AGORA });

      const planoNovoTurno3 = { ...planoNovo, turnoId: turno3!.id };
      const fDiretaFiltrado = await chamarFerramentaFase1(deps, {
        turnoId: turno3!.id,
        agenteId: bot.agenteId,
        nome: "gmail__listar_emails",
        argumentos: {},
        plano: planoNovoTurno3,
      });
      expect(fDiretaFiltrado.data).toMatchObject({ ok: false, negacao: { motivo: "app_bloqueado_workspace", classe: "ferramenta_negada", terminal: true } });
      if (!("ok" in fDiretaFiltrado.data) || fDiretaFiltrado.data.ok) throw new Error("esperava negação");
      expect(descreverNegacao(fDiretaFiltrado.data.negacao, AGORA)).toContain("app bloqueado pelo admin deste workspace");
    });

    it("bloqueia instalar pacote de terceiro (ADA-351) fora da allowlist e libera quando o slug autor/app está permitido", async () => {
      const mem = depsEmMemoria(MARLON, { relogio: () => AGORA });
      const { deps, banco } = mem;
      await deps.repos.preferencias.gravar({ experimentos: { quadro: true } });
      const bot = await botComTurno(mem, { origem: "conversa" });
      const pacoteInbox = {
        formato: 1,
        tipo: "app",
        slug: "marlonwlv/inbox",
        nome: "Inbox",
        descricao: "Pendências.",
        autor: { nome: "Maria" },
        versao: "1.0.0",
        nodMinimo: "1.0.0-rc.1",
        preco: { modelo: "gratis" },
        permissoes: [{ id: "conversa.ler", motivo: "Listar." }],
        apps_conectados: [],
        ferramentas: [],
        telas: [{ id: "principal", titulo: "Inbox", html: "<p>inbox</p>" }],
      };

      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { appsRestrito: true, appsPermitidos: ["slack"] });
      const bloqueado = await concluirInstalarApp(
        deps,
        { turnoId: bot.turnoId, agenteId: bot.agenteId, conversaId: bot.conversaId, op: "instalar", repo: "marlonwlv/nod-app-inbox" },
        "marlonwlv/nod-app-inbox",
        { ok: true, bruto: pacoteInbox, versaoNod: "1.0.0-rc.17" },
      );
      expect(bloqueado.data).toMatchObject({ ok: false, erro: "entrada_invalida" });
      if (!bloqueado.data.ok) expect(bloqueado.data.instrucao).toContain("não está na lista de apps permitidos");

      definirSegurancaEmMemoria(banco, TENANT_PADRAO, { appsRestrito: true, appsPermitidos: ["slack", "marlonwlv/inbox"] });
      const permitido = await concluirInstalarApp(
        deps,
        { turnoId: bot.turnoId, agenteId: bot.agenteId, conversaId: bot.conversaId, op: "instalar", repo: "marlonwlv/nod-app-inbox" },
        "marlonwlv/nod-app-inbox",
        { ok: true, bruto: pacoteInbox, versaoNod: "1.0.0-rc.17" },
      );
      expect(permitido.data.ok).toBe(true);
    });
  });
});
