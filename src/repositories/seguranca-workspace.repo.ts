import { SEGURANCA_PADRAO, lerModoCriacaoBots, type SegurancaWorkspace } from "../domain/workspace-seguranca.ts";
import type { Papel } from "../domain/workspace-time.ts";
import type { Conn, Escopo } from "../shared/types.ts";

export { SEGURANCA_PADRAO };

/**
 * Leitura das políticas de segurança do workspace (0203, ADA-319) e do papel atual de `escopo.pessoaId` via funções
 * SECURITY DEFINER do `nod_dono`. Escrita continua exclusiva do serviço de workspaces (`workspaces-time.repo.ts`).
 */
export function segurancaWorkspaceRepo(conn: Conn, escopo: Escopo) {
  return {
    async buscar(): Promise<SegurancaWorkspace> {
      const [l] = await conn<{
        o_criacao_bots: string;
        o_link_aprovacao: boolean;
        o_proativas: boolean;
        o_apps_restrito: boolean;
        o_dominios: string[] | null;
        o_apps: string[] | null;
      }[]>`select * from nod_seguranca_workspace(${escopo.tenantId})`;
      if (!l) return SEGURANCA_PADRAO;
      return {
        criacaoBots: lerModoCriacaoBots(l.o_criacao_bots) ?? "todos",
        linkAprovacao: Boolean(l.o_link_aprovacao),
        proativas: Boolean(l.o_proativas),
        appsRestrito: Boolean(l.o_apps_restrito),
        dominiosPermitidos: l.o_dominios ?? [],
        appsPermitidos: l.o_apps ?? [],
      };
    },

    async papelAtual(): Promise<Papel | null> {
      const [l] = await conn<{ p: Papel | null }[]>`select nod_papel_no_workspace(${escopo.tenantId}, ${escopo.pessoaId}) as p`;
      return l?.p ?? null;
    },
  };
}
