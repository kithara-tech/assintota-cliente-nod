import { ErroDeDominio } from "../domain/erro.ts";
import { appPermitidoNoWorkspace, podeCriarOuCompartilharBot, podeEnviarProativa } from "../domain/workspace-seguranca.ts";
import type { Deps } from "./tipos.ts";

/**
 * Pontos únicos de aplicação das políticas de segurança do workspace (ADA-319, 0203) nos casos de uso e rotas.
 * Todo bloqueio lança `ErroDeDominio("nao_permitido")` (HTTP 403) com causa fechada para auditoria/UI.
 */

export async function exigirCriacaoOuCompartilhamentoBot(deps: Pick<Deps, "repos">, causa = "criacao_bots_bloqueada"): Promise<void> {
  const seg = await deps.repos.segurancaWorkspace.buscar();
  if (seg.criacaoBots === "todos") return;
  const papel = await deps.repos.segurancaWorkspace.papelAtual();
  if (!podeCriarOuCompartilharBot(papel, seg.criacaoBots)) {
    throw new ErroDeDominio("nao_permitido", { cause: causa });
  }
}

export async function exigirAppPermitido(deps: Pick<Deps, "repos">, slug: string): Promise<void> {
  const seg = await deps.repos.segurancaWorkspace.buscar();
  if (!appPermitidoNoWorkspace(slug, seg)) {
    throw new ErroDeDominio("nao_permitido", { cause: "app_bloqueado_workspace" });
  }
}

export async function permitirProativaNoWorkspace(deps: Pick<Deps, "repos">): Promise<boolean> {
  const seg = await deps.repos.segurancaWorkspace.buscar();
  return podeEnviarProativa(seg);
}
