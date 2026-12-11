import { describe, expect, it } from "vitest";
import { estadoInicial, reduzir } from "../../../web/estado/reducer.ts";
import { AJUSTES, buscarAjustes, NOME_DA_SECAO } from "../../../web/lib/ajustes.ts";
import { ErroApi } from "../../../web/lib/erro-api.ts";
import { fraseDoErroDoWorkspace } from "../../../web/lib/workspaces.ts";
import type { DadosConta } from "../../../web/telas/config-conta.ts";
import { renderEspaco, SECOES_DO_WORKSPACE_TIME } from "../../../web/telas/espaco.ts";

describe("ADA-319 · Ajustes › Segurança (catálogo e navegação)", () => {
  it("registra a seção Segurança em NOME_DA_SECAO, SECOES_DO_WORKSPACE_TIME e na busca de Ajustes", () => {
    expect(NOME_DA_SECAO.seguranca).toBe("Segurança");
    expect(SECOES_DO_WORKSPACE_TIME.map((s) => s.id)).toEqual(["workspace", "pessoas", "seguranca"]);
    const ids = AJUSTES.filter((a) => a.secao === "seguranca").map((a) => a.id);
    expect(ids).toEqual([
      "seguranca-dominios",
      "seguranca-link-aprovacao",
      "seguranca-criacao-bots",
      "seguranca-proativas",
      "seguranca-apps",
    ]);
    expect(buscarAjustes("dominio").some((a) => a.id === "seguranca-dominios")).toBe(true);
    expect(buscarAjustes("allowlist").some((a) => a.id === "seguranca-apps")).toBe(true);
  });

  it("integra a seção Segurança em renderEspaco no desktop e lista no celular", () => {
    const conta: DadosConta = { contas: false, minhaConta: false, nome: null, email: null, senha: false, legado: false };
    const e = reduzir(estadoInicial, { tipo: "espaco", secao: "seguranca" });
    const h = renderEspaco(
      e,
      { onde: "mac", situacao: "ligados" },
      { rotulo: "Início", icone: "" },
      {
        conta,
        contaPagina: null,
        tema: "sistema",
        workspaceTime: {
          workspace: () => '<section class="wsp-secao">ws</section>',
          pessoas: () => '<section class="wsp-secao">p</section>',
          seguranca: () => '<section class="wsp-secao" id="seg-ok">seg</section>',
        },
      },
      false,
    );
    expect(h).toContain('data-secao="seguranca"');
    expect(h).toContain('id="seg-ok"');

    const semTime = renderEspaco(e, { onde: "mac", situacao: "ligados" }, { rotulo: "Início", icone: "" }, { conta, contaPagina: null, tema: "sistema" }, false);
    expect(semTime).toContain("Pessoal");
  });

  it("preserva mensagem clara de dominio_nao_permitido no erro de aceite", () => {
    const err = Object.assign(
      new ErroApi(403, "nao_permitido", "Só e-mails @leapy.test podem entrar no Leapy."),
      { motivo: "dominio_nao_permitido" },
    );
    expect(fraseDoErroDoWorkspace(err, { nao_permitido: "Este convite é para outro e-mail." })).toBe(
      "Só e-mails @leapy.test podem entrar no Leapy.",
    );
  });
});
