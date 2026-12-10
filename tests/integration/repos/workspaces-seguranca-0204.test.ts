import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { Tx } from "../../../src/shared/types.ts";
import { db } from "../../helpers/db.ts";
import { describeIntegracao } from "../../helpers/integracao.ts";

/**
 * ADA-319: verifica as tabelas globais e funções SECURITY DEFINER da migração 0203, chamadas como `nod_app` dentro de
 * transações desfeitas: autorização (`dono`/`admin` vs `membro`), validação de domínios, allowlist de apps, pedidos
 * pendentes de entrada por link e trilha no `eventos_workspace`.
 */
const DESFAZER: unique symbol = Symbol("desfazer");
async function desfeita(fn: (tx: Tx) => Promise<void>): Promise<void> {
  await db.begin(async (tx) => {
    await fn(tx);
    throw DESFAZER;
  }).catch((e: unknown) => {
    if (e !== DESFAZER) throw e;
  });
}

const hash = (t: string) => createHash("sha256").update(t).digest();

async function conta(tx: Tx, dominio = `empresa-${randomUUID().slice(0, 6)}.example`) {
  const email = `u-${randomUUID().slice(0, 8)}@${dominio}`;
  const [c] = await tx<{ id: string }[]>`insert into contas (email) values (${email}) returning id`;
  return { id: c!.id, email };
}

async function criarWorkspace(tx: Tx, contaId: string, pessoal = false) {
  const [w] = await tx<{ o_status: string; o_tenant_id: string; o_pessoa_id: string }[]>`
    select * from nod_criar_workspace(${contaId}, 'Leapy', ${pessoal ? null : `w-${randomUUID().slice(0, 8)}`}, 'Dono', 'DO', ${pessoal})`;
  return w!;
}

async function linkConvite(tx: Tx, tenant: string, por: string, limite = 10) {
  const token = randomUUID();
  await tx`
    insert into convites (tenant_id, tipo, email, papel, token_hash, criado_por, expira_em, limite)
    values (${tenant}, 'link', null, 'membro', ${hash(token)}, ${por}, '2999-01-01', ${limite})`;
  return token;
}

describeIntegracao("workspaces: controles de segurança do admin (0203)", () => {
  it("padrões iniciais da segurança e restrição por papel (dono/admin sim, membro não)", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx, "leapy.test");
      const membroConta = await conta(tx, "leapy.test");
      const w = await criarWorkspace(tx, dono.id);
      const token = await linkConvite(tx, w.o_tenant_id, w.o_pessoa_id);
      const [membro] = await tx<{ o_pessoa_id: string }[]>`
        select o_pessoa_id from nod_aceitar_convite(${hash(token)}, ${membroConta.id}, 'Bia', 'BI')`;

      const [inicial] = await tx<{
        o_criacao_bots: string;
        o_link_aprovacao: boolean;
        o_proativas: boolean;
        o_apps_restrito: boolean;
        o_dominios: string[];
        o_apps: string[];
      }[]>`select * from nod_seguranca_workspace(${w.o_tenant_id})`;
      expect(inicial).toEqual({
        o_criacao_bots: "todos",
        o_link_aprovacao: false,
        o_proativas: true,
        o_apps_restrito: false,
        o_dominios: [],
        o_apps: [],
      });

      const [rMembroDom] = await tx<{ r: string }[]>`
        select nod_definir_dominios_workspace(${w.o_tenant_id}, ${membro!.o_pessoa_id}, ${["leapy.test"]}::text[]) as r`;
      expect(rMembroDom?.r).toBe("nao_permitido");

      const [rMembroSeg] = await tx<{ r: string }[]>`
        select nod_definir_seguranca_workspace(${w.o_tenant_id}, ${membro!.o_pessoa_id}, 'admins', true, false, true, ${["slack"]}::text[]) as r`;
      expect(rMembroSeg?.r).toBe("nao_permitido");
    });
  });

  it("domínios permitidos: valida público/formato, persiste normalizado, impede Pessoal e audita", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx, "leapy.test");
      const w = await criarWorkspace(tx, dono.id);
      const pessoal = await criarWorkspace(tx, dono.id, true);

      const [pub] = await tx<{ r: string }[]>`
        select nod_definir_dominios_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, ${["gmail.com"]}::text[]) as r`;
      expect(pub?.r).toBe("dominio_publico");

      const [inv] = await tx<{ r: string }[]>`
        select nod_definir_dominios_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, ${["sem-ponto"]}::text[]) as r`;
      expect(inv?.r).toBe("entrada_invalida");

      const [pes] = await tx<{ r: string }[]>`
        select nod_definir_dominios_workspace(${pessoal.o_tenant_id}, ${pessoal.o_pessoa_id}, ${["leapy.test"]}::text[]) as r`;
      expect(pes?.r).toBe("entrada_invalida");

      const [ok] = await tx<{ r: string }[]>`
        select nod_definir_dominios_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, ${[" @Leapy.TEST ", "parceiro.test", "leapy.test"]}::text[]) as r`;
      expect(ok?.r).toBe("ok");

      const [seg] = await tx<{ o_dominios: string[] }[]>`select o_dominios from nod_seguranca_workspace(${w.o_tenant_id})`;
      expect(seg?.o_dominios).toEqual(["leapy.test", "parceiro.test"]);

      const [okLimpar] = await tx<{ r: string }[]>`
        select nod_definir_dominios_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, ${[]}::text[]) as r`;
      expect(okLimpar?.r).toBe("ok");

      const evs = await tx<{ tipo: string; detalhe: string | null }[]>`
        select tipo, detalhe from eventos_workspace where tenant_id = ${w.o_tenant_id} and tipo = 'seguranca_dominios' order by em asc`;
      expect(evs).toEqual([
        { tipo: "seguranca_dominios", detalhe: "@leapy.test, @parceiro.test" },
        { tipo: "seguranca_dominios", detalhe: null },
      ]);
    });
  });

  it("políticas de bots, apps e proativas auditam somente o que mudou e validam slugs", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx, "leapy.test");
      const w = await criarWorkspace(tx, dono.id);

      const [slugDuplo] = await tx<{ r: string }[]>`
        select nod_definir_seguranca_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, null, null, null, true, ${["slack--abc"]}::text[]) as r`;
      expect(slugDuplo?.r).toBe("entrada_invalida");

      const [r1] = await tx<{ r: string }[]>`
        select nod_definir_seguranca_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, 'admins', true, false, true, ${["Slack", "notion"]}::text[]) as r`;
      expect(r1?.r).toBe("ok");

      const [seg] = await tx<{
        o_criacao_bots: string;
        o_link_aprovacao: boolean;
        o_proativas: boolean;
        o_apps_restrito: boolean;
        o_apps: string[];
      }[]>`select o_criacao_bots, o_link_aprovacao, o_proativas, o_apps_restrito, o_apps from nod_seguranca_workspace(${w.o_tenant_id})`;
      expect(seg).toEqual({
        o_criacao_bots: "admins",
        o_link_aprovacao: true,
        o_proativas: false,
        o_apps_restrito: true,
        o_apps: ["notion", "slack"],
      });

      // Alterar só proativas não regrava nem re-audita as outras chaves.
      const [r2] = await tx<{ r: string }[]>`
        select nod_definir_seguranca_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, null, null, true, null, null) as r`;
      expect(r2?.r).toBe("ok");

      const evs = await tx<{ tipo: string; detalhe: string | null }[]>`
        select tipo, detalhe from eventos_workspace where tenant_id = ${w.o_tenant_id} and tipo like 'seguranca_%' order by em asc, id asc`;
      expect(evs.filter((e) => e.tipo === "seguranca_criacao_bots")).toHaveLength(1);
      expect(evs.filter((e) => e.tipo === "seguranca_link_aprovacao")).toHaveLength(1);
      expect(evs.filter((e) => e.tipo === "seguranca_apps")).toEqual([{ tipo: "seguranca_apps", detalhe: "notion, slack" }]);
      expect(evs.filter((e) => e.tipo === "seguranca_proativas")).toEqual([
        { tipo: "seguranca_proativas", detalhe: "desligado" },
        { tipo: "seguranca_proativas", detalhe: "ligado" },
      ]);
    });
  });

  it("link com aprovação de admin: verifica domínio, evita duplicidade, recusa/aprova e audita", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx, "leapy.test");
      const w = await criarWorkspace(tx, dono.id);
      const token = await linkConvite(tx, w.o_tenant_id, w.o_pessoa_id, 5);

      const foraConta = await conta(tx, "gmail.com");
      const joaoConta = await conta(tx, "leapy.test");
      const anaConta = await conta(tx, "leapy.test");

      // Sem exigir aprovação ainda.
      const [semExig] = await tx<{ o_status: string }[]>`
        select o_status from nod_pedir_entrada_link(${hash(token)}, ${joaoConta.id}, 'João', 'JO')`;
      expect(semExig?.o_status).toBe("nao_exige_aprovacao");

      await tx`select nod_definir_dominios_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, ${["leapy.test"]}::text[])`;
      await tx`select nod_definir_seguranca_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, null, true, null, null, null)`;

      // Fora do domínio é barrado já no pedido.
      const [barrado] = await tx<{ o_status: string }[]>`
        select o_status from nod_pedir_entrada_link(${hash(token)}, ${foraConta.id}, 'Fora', 'FO')`;
      expect(barrado?.o_status).toBe("dominio_recusado");

      // Pedido válido e deduplicação pendente.
      const [p1] = await tx<{ o_status: string; o_pedido_id: string | null }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(token)}, ${joaoConta.id}, 'João Silva', 'JS')`;
      expect(p1?.o_status).toBe("pendente");
      expect(p1?.o_pedido_id).toBeTruthy();

      const [pDup] = await tx<{ o_status: string; o_pedido_id: string | null }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(token)}, ${joaoConta.id}, 'João Silva', 'JS')`;
      expect(pDup?.o_status).toBe("ja_pendente");
      expect(pDup?.o_pedido_id).toBe(p1?.o_pedido_id);

      const [pAna] = await tx<{ o_status: string; o_pedido_id: string | null }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(token)}, ${anaConta.id}, 'Ana Paula', 'AP')`;
      expect(pAna?.o_status).toBe("pendente");

      // Aprova João e recusa Ana.
      const [aprov] = await tx<{ o_status: string; o_pessoa_id: string | null; o_conta_id: string | null }[]>`
        select o_status, o_pessoa_id, o_conta_id from nod_decidir_pedido_link(${w.o_tenant_id}, ${w.o_pessoa_id}, ${p1!.o_pedido_id!}, true)`;
      expect(aprov?.o_status).toBe("ok");
      expect(aprov?.o_conta_id).toBe(joaoConta.id);

      // Membro comum (João) não pode decidir o pedido de Ana.
      const [membroDecide] = await tx<{ o_status: string }[]>`
        select o_status from nod_decidir_pedido_link(${w.o_tenant_id}, ${aprov!.o_pessoa_id!}, ${pAna!.o_pedido_id!}, true)`;
      expect(membroDecide?.o_status).toBe("nao_permitido");

      const [rec] = await tx<{ o_status: string; o_pessoa_id: string | null }[]>`
        select o_status, o_pessoa_id from nod_decidir_pedido_link(${w.o_tenant_id}, ${w.o_pessoa_id}, ${pAna!.o_pedido_id!}, false)`;
      expect(rec?.o_status).toBe("ok");
      expect(rec?.o_pessoa_id).toBeNull();

      // Decidir duas vezes devolve ja_resolvido.
      const [reDec] = await tx<{ o_status: string }[]>`
        select o_status from nod_decidir_pedido_link(${w.o_tenant_id}, ${w.o_pessoa_id}, ${p1!.o_pedido_id!}, true)`;
      expect(reDec?.o_status).toBe("ja_resolvido");

      const [conv] = await tx<{ usos: number }[]>`select usos from convites where token_hash = ${hash(token)}`;
      expect(conv?.usos).toBe(1);

      const tipos = (await tx<{ tipo: string }[]>`
        select tipo from eventos_workspace where tenant_id = ${w.o_tenant_id} and tipo like 'pedido_link_%' order by em asc, id asc`).map((r) => r.tipo);
      expect(tipos).toEqual(["pedido_link_criado", "pedido_link_criado", "pedido_link_aprovado", "pedido_link_recusado"]);
    });
  });

  it("link trocado ou vencido: encerra pedido antigo com motivo, libera novo pedido e devolve o papel do link", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx, "leapy.test");
      const w = await criarWorkspace(tx, dono.id);
      await tx`select nod_definir_seguranca_workspace(${w.o_tenant_id}, ${w.o_pessoa_id}, null, true, null, null, null)`;

      const tokenA = await linkConvite(tx, w.o_tenant_id, w.o_pessoa_id, 5);
      const cand1 = await conta(tx, "leapy.test");
      const cand2 = await conta(tx, "leapy.test");
      const cand3 = await conta(tx, "leapy.test");

      // Caso A: cand1 pede no link A, link A é cancelado e substituído por B (admin), aprovação encerra ped1A com 'invalido' e cand1 pede de novo em B.
      const [ped1A] = await tx<{ o_status: string; o_pedido_id: string }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(tokenA)}, ${cand1.id}, 'Cand Um', 'CU')`;
      expect(ped1A?.o_status).toBe("pendente");

      await tx`update convites set estado = 'cancelado', resolvido_em = clock_timestamp() where token_hash = ${hash(tokenA)}`;
      const tokenB = randomUUID();
      await tx`
        insert into convites (tenant_id, tipo, email, papel, token_hash, criado_por, expira_em, limite)
        values (${w.o_tenant_id}, 'link', null, 'admin', ${hash(tokenB)}, ${w.o_pessoa_id}, '2999-01-01', 5)`;

      const [decInvalido] = await tx<{ o_status: string; o_papel: string | null }[]>`
        select o_status, o_papel from nod_decidir_pedido_link(${w.o_tenant_id}, ${w.o_pessoa_id}, ${ped1A!.o_pedido_id}, true)`;
      expect(decInvalido).toEqual({ o_status: "invalido", o_papel: null });

      const [rowEncerrado] = await tx<{ estado: string; motivo_encerramento: string | null }[]>`
        select estado, motivo_encerramento from workspace_pedidos_link where id = ${ped1A!.o_pedido_id}`;
      expect(rowEncerrado).toEqual({ estado: "encerrado", motivo_encerramento: "invalido" });

      const [ped1B] = await tx<{ o_status: string; o_pedido_id: string }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(tokenB)}, ${cand1.id}, 'Cand Um', 'CU')`;
      expect(ped1B?.o_status).toBe("pendente");
      expect(ped1B?.o_pedido_id).not.toBe(ped1A?.o_pedido_id);

      const [aprovAdmin] = await tx<{ o_status: string; o_papel: string | null }[]>`
        select o_status, o_papel from nod_decidir_pedido_link(${w.o_tenant_id}, ${w.o_pessoa_id}, ${ped1B!.o_pedido_id}, true)`;
      expect(aprovAdmin).toEqual({ o_status: "ok", o_papel: "admin" });

      // Caso B: cand2 e cand3 pedem em um link C; link C vence -> nod_decidir_pedido_link encerra ped2C como 'vencido';
      // depois admin emite link D (cancelando C) e cand3 pede novamente pelo link D, auto-encerrando ped3C.
      await tx`update convites set estado = 'cancelado', resolvido_em = clock_timestamp() where token_hash = ${hash(tokenB)}`;
      const tokenC = randomUUID();
      await tx`
        insert into convites (tenant_id, tipo, email, papel, token_hash, criado_por, expira_em, limite)
        values (${w.o_tenant_id}, 'link', null, 'membro', ${hash(tokenC)}, ${w.o_pessoa_id}, '2999-01-01', 5)`;
      const [ped2C] = await tx<{ o_status: string; o_pedido_id: string }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(tokenC)}, ${cand2.id}, 'Cand Dois', 'CD')`;
      expect(ped2C?.o_status).toBe("pendente");
      const [ped3C] = await tx<{ o_status: string; o_pedido_id: string }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(tokenC)}, ${cand3.id}, 'Cand Tres', 'CT')`;
      expect(ped3C?.o_status).toBe("pendente");

      await tx`update convites set expira_em = clock_timestamp() - interval '1 minute' where token_hash = ${hash(tokenC)}`;
      const [decVencido] = await tx<{ o_status: string; o_papel: string | null }[]>`
        select o_status, o_papel from nod_decidir_pedido_link(${w.o_tenant_id}, ${w.o_pessoa_id}, ${ped2C!.o_pedido_id}, true)`;
      expect(decVencido).toEqual({ o_status: "vencido", o_papel: null });

      const [rowVencido] = await tx<{ estado: string; motivo_encerramento: string | null }[]>`
        select estado, motivo_encerramento from workspace_pedidos_link where id = ${ped2C!.o_pedido_id}`;
      expect(rowVencido).toEqual({ estado: "encerrado", motivo_encerramento: "vencido" });

      await tx`update convites set estado = 'cancelado', resolvido_em = clock_timestamp() where token_hash = ${hash(tokenC)}`;
      const tokenD = randomUUID();
      await tx`
        insert into convites (tenant_id, tipo, email, papel, token_hash, criado_por, expira_em, limite)
        values (${w.o_tenant_id}, 'link', null, 'membro', ${hash(tokenD)}, ${w.o_pessoa_id}, '2999-01-01', 5)`;
      const [ped3D] = await tx<{ o_status: string; o_pedido_id: string }[]>`
        select o_status, o_pedido_id from nod_pedir_entrada_link(${hash(tokenD)}, ${cand3.id}, 'Cand Tres', 'CT')`;
      expect(ped3D?.o_status).toBe("pendente");
      expect(ped3D?.o_pedido_id).not.toBe(ped3C?.o_pedido_id);

      const [rowAutoEncerrado] = await tx<{ estado: string; motivo_encerramento: string | null }[]>`
        select estado, motivo_encerramento from workspace_pedidos_link where id = ${ped3C!.o_pedido_id}`;
      expect(rowAutoEncerrado).toEqual({ estado: "encerrado", motivo_encerramento: "invalido" });
    });
  });
});
