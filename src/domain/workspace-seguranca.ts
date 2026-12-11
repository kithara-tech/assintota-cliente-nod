import { separarChave } from "./contas-do-app.ts";
import { DOMINIOS_PUBLICOS } from "./salvaguardas-provisorio.ts";
import { gere, type Papel } from "./workspace-time.ts";

/**
 * Regras puras dos controles de segurança do admin no workspace (ADA-319).
 * Sem banco, sem I/O e sem relógio global: validações de domínios permitidos, criação/compartilhamento de bots,
 * allowlist de apps, mensagens proativas, estado dos pedidos de entrada por link e textos do Histórico.
 */

export const MODOS_CRIACAO_BOTS = ["todos", "admins", "desligado"] as const;
export type ModoCriacaoBots = (typeof MODOS_CRIACAO_BOTS)[number];

export const ESTADOS_PEDIDO_LINK = ["pendente", "aprovado", "recusado", "encerrado"] as const;
export type EstadoPedidoLink = (typeof ESTADOS_PEDIDO_LINK)[number];

export const MAX_DOMINIOS_PERMITIDOS = 50;
export const MAX_APPS_PERMITIDOS = 200;

export type SegurancaWorkspace = {
  dominiosPermitidos: readonly string[];
  linkAprovacao: boolean;
  criacaoBots: ModoCriacaoBots;
  proativas: boolean;
  appsRestrito: boolean;
  appsPermitidos: readonly string[];
};

export const SEGURANCA_PADRAO: SegurancaWorkspace = {
  dominiosPermitidos: [],
  linkAprovacao: false,
  criacaoBots: "todos",
  proativas: true,
  appsRestrito: false,
  appsPermitidos: [],
};

const FORMA_DOMINIO = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const FORMA_APP_SLUG = /^[a-z0-9_-]{1,64}(\/[a-z0-9_-]{1,64})?$/;

export function lerModoCriacaoBots(bruto: unknown): ModoCriacaoBots | null {
  return bruto === "todos" || bruto === "admins" || bruto === "desligado" ? bruto : null;
}

/** Normaliza um domínio corporativo (" @Leapy.COM.BR " → "leapy.com.br") e recusa formato inválido ou provedor aberto. */
export function normalizarDominioPermitido(
  bruto: unknown,
): { ok: true; dominio: string } | { ok: false; valor: string; motivo: "formato" | "dominio_publico" } {
  const texto = typeof bruto === "string" ? bruto : "";
  const d = texto.trim().toLowerCase().replace(/^@+/, "").replace(/\.+$/, "");
  if (!d || d.length > 253 || !FORMA_DOMINIO.test(d)) return { ok: false, valor: texto.trim(), motivo: "formato" };
  if (DOMINIOS_PUBLICOS.has(d)) return { ok: false, valor: d, motivo: "dominio_publico" };
  return { ok: true, dominio: d };
}

/**
 * Lê uma lista de domínios (array ou texto separado por vírgula, ponto e vírgula ou quebra de linha),
 * remove duplicados e ordena. Mantém inválidos separados para a UI/chat responder com o motivo exato.
 */
export function lerListaDeDominios(bruto: unknown): {
  validos: string[];
  invalidos: { valor: string; motivo: "formato" | "dominio_publico" }[];
  excesso: boolean;
} {
  const itens = Array.isArray(bruto)
    ? bruto.filter((x): x is string => typeof x === "string")
    : typeof bruto === "string"
      ? bruto.split(/[\n,;]+/)
      : [];
  const validos = new Set<string>();
  const invalidos: { valor: string; motivo: "formato" | "dominio_publico" }[] = [];
  for (const raw of itens) {
    const limpo = raw.trim();
    if (!limpo) continue;
    const res = normalizarDominioPermitido(limpo);
    if (res.ok) validos.add(res.dominio);
    else if (!invalidos.some((i) => i.valor === res.valor && i.motivo === res.motivo)) {
      invalidos.push({ valor: res.valor, motivo: res.motivo });
    }
  }
  const lista = [...validos].sort();
  return {
    validos: lista.slice(0, MAX_DOMINIOS_PERMITIDOS),
    invalidos,
    excesso: lista.length > MAX_DOMINIOS_PERMITIDOS,
  };
}

/** Extrai o domínio normalizado de um e-mail (null se inválido). */
export function dominioDoEmail(email: string): string | null {
  const i = email.lastIndexOf("@");
  if (i <= 0 || i === email.length - 1) return null;
  const d = email.slice(i + 1).trim().toLowerCase().replace(/\.+$/, "");
  return FORMA_DOMINIO.test(d) ? d : null;
}

/** Lista vazia = sem restrição de domínio no workspace; lista preenchida = o e-mail precisa bater com um deles. */
export function emailPermitidoNoWorkspace(email: string, dominiosPermitidos: readonly string[]): boolean {
  if (dominiosPermitidos.length === 0) return true;
  const dom = dominioDoEmail(email);
  if (!dom) return false;
  return dominiosPermitidos.some((p) => p.toLowerCase() === dom);
}

/** Valida e normaliza uma lista de slugs de apps permitidos (null = entrada não é lista ou algum slug é inválido). */
export function lerListaDeAppsPermitidos(bruto: unknown): string[] | null {
  if (!Array.isArray(bruto)) return null;
  const slugs = new Set<string>();
  for (const item of bruto) {
    if (typeof item !== "string") return null;
    const limpo = item.trim().toLowerCase();
    if (!FORMA_APP_SLUG.test(limpo) || limpo.includes("--")) return null;
    slugs.add(limpo);
    if (slugs.size > MAX_APPS_PERMITIDOS) return null;
  }
  return [...slugs].sort();
}

/** Só dono e admins gerem as políticas de segurança (reutiliza `gere` da ADA-252). */
export function podeMudarSeguranca(papel: Papel | null | undefined): boolean {
  return gere(papel);
}

/** Verifica se o papel pode criar ou compartilhar bots segundo a política atual do workspace. */
export function podeCriarOuCompartilharBot(papel: Papel | null | undefined, modo: ModoCriacaoBots): boolean {
  if (!papel || modo === "desligado") return false;
  if (modo === "todos") return true;
  return gere(papel);
}

/**
 * Verifica se o app/conector (incluindo contas adicionais `<app>--<conta>`, ADR-196) está liberado no workspace.
 * Quando `appsRestrito` é false, todo app do catálogo vale.
 */
export function appPermitidoNoWorkspace(
  slug: string,
  politica: Pick<SegurancaWorkspace, "appsRestrito" | "appsPermitidos">,
): boolean {
  if (!politica.appsRestrito) return true;
  const base = (separarChave(slug.trim().toLowerCase())?.app ?? slug.trim().toLowerCase());
  if (!base) return false;
  return politica.appsPermitidos.some((a) => a.toLowerCase() === base);
}

export function podeEnviarProativa(politica: Pick<SegurancaWorkspace, "proativas">): boolean {
  return politica.proativas;
}

// ------------------------------------------------------------------------------------------- textos de aviso e histórico

export function textoDominioRecusado(dominiosPermitidos: readonly string[]): string {
  const lista = dominiosPermitidos.map((d) => `@${d}`).join(", ");
  return dominiosPermitidos.length === 1
    ? `Este workspace aceita apenas e-mails ${lista}.`
    : `Este workspace aceita apenas e-mails dos domínios: ${lista}.`;
}

export function textoPedidoLinkPendente(workspace: string): string {
  return `Pedido enviado para entrar no ${workspace}. Um admin precisa aprovar sua entrada.`;
}

export function textoPedidoLinkParaAdmin(c: { quem: string; workspace: string }): string {
  return `${c.quem} pediu para entrar no ${c.workspace} pelo link de convite · aprove ou recuse em Ajustes › Pessoas`;
}

export function textoDecisaoPedidoLink(c: { workspace: string; quem: string; aprovado: boolean }): string {
  return c.aprovado
    ? `${c.quem} aprovou sua entrada no ${c.workspace}`
    : `${c.quem} não aprovou seu pedido para entrar no ${c.workspace}`;
}

const ROTULO_MODO_BOTS: Record<ModoCriacaoBots, string> = {
  todos: "Todos",
  admins: "Só admins",
  desligado: "Desligado",
};

/** Traduz um evento de segurança de `eventos_workspace` para a frase exibida no Histórico. */
export function fraseEventoSeguranca(tipo: string, ator: string, detalhe: string | null): string | null {
  switch (tipo) {
    case "seguranca_dominios":
      return detalhe
        ? `${ator} definiu os domínios permitidos (${detalhe})`
        : `${ator} liberou entrada para qualquer domínio`;
    case "seguranca_link_aprovacao":
      return detalhe === "ligado"
        ? `${ator} ligou aprovação para entrada por link`
        : `${ator} desligou aprovação para entrada por link`;
    case "seguranca_criacao_bots": {
      const rotulo = detalhe && detalhe in ROTULO_MODO_BOTS ? ROTULO_MODO_BOTS[detalhe as ModoCriacaoBots] : (detalhe ?? "—");
      return `${ator} mudou criação e compartilhamento de bots para ${rotulo}`;
    }
    case "seguranca_apps":
      return detalhe
        ? `${ator} restringiu apps permitidos (${detalhe})`
        : `${ator} liberou todos os apps no workspace`;
    case "seguranca_proativas":
      return detalhe === "ligado"
        ? `${ator} ligou mensagens proativas dos bots`
        : `${ator} desligou mensagens proativas dos bots`;
    case "pedido_link_criado":
      return `${ator} pediu para entrar pelo link de convite`;
    case "pedido_link_aprovado":
      return `${ator} aprovou entrada pelo link${detalhe ? ` de ${detalhe}` : ""}`;
    case "pedido_link_recusado":
      return `${ator} recusou entrada pelo link${detalhe ? ` de ${detalhe}` : ""}`;
    case "pedido_link_encerrado":
      return `Pedido de entrada pelo link encerrado${detalhe ? `: ${detalhe}` : ""}`;
    default:
      return null;
  }
}
