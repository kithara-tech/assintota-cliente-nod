import { describe, expect, it } from "vitest";
import {
  appPermitidoNoWorkspace,
  dominioDoEmail,
  emailPermitidoNoWorkspace,
  fraseEventoSeguranca,
  lerListaDeAppsPermitidos,
  lerListaDeDominios,
  lerModoCriacaoBots,
  normalizarDominioPermitido,
  podeCriarOuCompartilharBot,
  podeEnviarProativa,
  podeMudarSeguranca,
  textoDecisaoPedidoLink,
  textoDominioRecusado,
  textoPedidoLinkParaAdmin,
  textoPedidoLinkPendente,
} from "../../../src/domain/workspace-seguranca.ts";

/** ADA-319: regras puras dos controles de segurança do admin no workspace. */
describe("workspace segurança (ADA-319): regras puras", () => {
  it("normaliza domínios corporativos e recusa formato inválido ou provedores públicos", () => {
    expect(normalizarDominioPermitido("  @Leapy.COM.BR. ")).toEqual({ ok: true, dominio: "leapy.com.br" });
    expect(normalizarDominioPermitido("gmail.com")).toEqual({ ok: false, valor: "gmail.com", motivo: "dominio_publico" });
    expect(normalizarDominioPermitido("@Outlook.com")).toEqual({ ok: false, valor: "outlook.com", motivo: "dominio_publico" });
    expect(normalizarDominioPermitido("sem-tld")).toEqual({ ok: false, valor: "sem-tld", motivo: "formato" });
    expect(normalizarDominioPermitido("")).toEqual({ ok: false, valor: "", motivo: "formato" });
  });

  it("lê lista de domínios deduplicada, ordenada e separando inválidos", () => {
    expect(lerListaDeDominios("@Acme.com; leapy.com.br\n@acme.com, gmail.com, ruim")).toEqual({
      validos: ["acme.com", "leapy.com.br"],
      invalidos: [
        { valor: "gmail.com", motivo: "dominio_publico" },
        { valor: "ruim", motivo: "formato" },
      ],
      excesso: false,
    });
    expect(lerListaDeDominios(["b.com", "a.com", "b.com"])).toEqual({
      validos: ["a.com", "b.com"],
      invalidos: [],
      excesso: false,
    });
  });

  it("valida domínio do e-mail contra allowlist (vazia = sem restrição)", () => {
    expect(dominioDoEmail("Rafa@Leapy.COM.BR")).toBe("leapy.com.br");
    expect(dominioDoEmail("sem-arroba")).toBeNull();
    expect(emailPermitidoNoWorkspace("qualquer@gmail.com", [])).toBe(true);
    expect(emailPermitidoNoWorkspace("Ana@Leapy.com.br", ["leapy.com.br", "parceiro.io"])).toBe(true);
    expect(emailPermitidoNoWorkspace("fora@gmail.com", ["leapy.com.br"])).toBe(false);
    expect(textoDominioRecusado(["leapy.com.br"])).toBe("Este workspace aceita apenas e-mails @leapy.com.br.");
  });

  it("controla quem cria/compartilha bots e quem altera segurança", () => {
    expect([lerModoCriacaoBots("todos"), lerModoCriacaoBots("admins"), lerModoCriacaoBots("desligado"), lerModoCriacaoBots("outro")]).toEqual([
      "todos",
      "admins",
      "desligado",
      null,
    ]);
    expect([podeMudarSeguranca("dono"), podeMudarSeguranca("admin"), podeMudarSeguranca("membro"), podeMudarSeguranca(null)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect([podeCriarOuCompartilharBot("membro", "todos"), podeCriarOuCompartilharBot("membro", "admins"), podeCriarOuCompartilharBot("admin", "admins")]).toEqual([
      true,
      false,
      true,
    ]);
    expect([podeCriarOuCompartilharBot("dono", "desligado"), podeCriarOuCompartilharBot("admin", "desligado")]).toEqual([false, false]);
  });

  it("allowlist de apps valida slugs, respeita modo irrestrito e trata contas múltiplas (--)", () => {
    expect(lerListaDeAppsPermitidos(["Slack", "linear", "slack", "github"])).toEqual(["github", "linear", "slack"]);
    expect(lerListaDeAppsPermitidos(["gmail--pessoal"])).toBeNull();
    expect(lerListaDeAppsPermitidos("slack")).toBeNull();

    expect(appPermitidoNoWorkspace("notion", { appsRestrito: false, appsPermitidos: [] })).toBe(true);
    expect(appPermitidoNoWorkspace("gmail--pessoal", { appsRestrito: true, appsPermitidos: ["gmail", "slack"] })).toBe(true);
    expect(appPermitidoNoWorkspace("notion", { appsRestrito: true, appsPermitidos: ["gmail", "slack"] })).toBe(false);
    expect(appPermitidoNoWorkspace("gmail", { appsRestrito: true, appsPermitidos: [] })).toBe(false);
  });

  it("proativas, avisos de pedido no link e frases de histórico", () => {
    expect(podeEnviarProativa({ proativas: true })).toBe(true);
    expect(podeEnviarProativa({ proativas: false })).toBe(false);
    expect(textoPedidoLinkPendente("Leapy")).toContain("Leapy");
    expect(textoPedidoLinkParaAdmin({ quem: "Camila", workspace: "Leapy" })).toContain("Ajustes › Pessoas");
    expect(textoDecisaoPedidoLink({ workspace: "Leapy", quem: "Marlon", aprovado: true })).toContain("aprovou");
    expect(textoDecisaoPedidoLink({ workspace: "Leapy", quem: "Marlon", aprovado: false })).toContain("não aprovou");

    expect(fraseEventoSeguranca("seguranca_criacao_bots", "Marlon", "admins")).toBe(
      "Marlon mudou criação e compartilhamento de bots para Só admins",
    );
    expect(fraseEventoSeguranca("seguranca_proativas", "Marlon", "desligado")).toBe(
      "Marlon desligou mensagens proativas dos bots",
    );
    expect(fraseEventoSeguranca("desconhecido", "Marlon", null)).toBeNull();
  });
});
