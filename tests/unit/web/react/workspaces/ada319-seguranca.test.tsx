import { describe, expect, it } from "vitest";
import type { WorkspaceAtualDto } from "../../../../../src/contracts/workspace-time.ts";
import { TELA_PESSOAS_INICIAL, type TelaPessoas } from "../../../../../web/lib/pessoas-workspace.ts";
import { renderPessoas } from "../../../../../web/telas/config-pessoas.ts";
import { renderSeguranca } from "../../../../../web/telas/config-seguranca.ts";
import { htmlPaginaDoConvite } from "../../../../../web/telas/pagina-convite.ts";

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0);

function dadosWorkspace(over: Partial<WorkspaceAtualDto> = {}): WorkspaceAtualDto {
  return {
    tenantId: "t-1",
    nome: "Leapy",
    endereco: "leapy",
    pessoal: false,
    papel: "dono",
    dominio: null,
    meuDominio: "leapy.test",
    semDono: false,
    membros: [
      { pessoaId: "p-1", nome: "Marlon", iniciais: "M", email: "marlon@leapy.test", papel: "dono", entrouEm: AGORA - 86_400_000, voce: true },
    ],
    convites: [],
    link: null,
    pedidos: 0,
    pedidosLink: [],
    politicas: {
      dominiosPermitidos: ["leapy.test"],
      linkAprovacao: true,
      criacaoBots: "admins",
      proativas: false,
      appsRestrito: true,
      appsPermitidos: ["slack", "custom_mcp"],
    },
    ...over,
  };
}

function tela(over: Partial<TelaPessoas> = {}, dadosOver: Partial<WorkspaceAtualDto> = {}): TelaPessoas {
  return {
    ...TELA_PESSOAS_INICIAL,
    dados: dadosWorkspace(dadosOver),
    ...over,
  };
}

describe("ADA-319 · Ajustes › Segurança (telas)", () => {
  it("exibe estado de carregamento e erro com retry quando dados ainda não chegaram", () => {
    const carregando = renderSeguranca({ ...TELA_PESSOAS_INICIAL, carregando: true });
    expect(carregando).toContain("Carregando");
    const falhou = renderSeguranca({ ...TELA_PESSOAS_INICIAL, erro: "Falha ao carregar" });
    expect(falhou).toContain("Falha ao carregar");
    expect(falhou).toContain('data-act="wsp-reler"');
  });

  it("renderiza controles interativos para dono/admin com os cinco #ajuste-seguranca-* e allowlist de apps", () => {
    const html = renderSeguranca(tela({ erroDominio: "Domínio inválido." }));
    for (const id of ["seguranca-dominios", "seguranca-link-aprovacao", "seguranca-criacao-bots", "seguranca-proativas", "seguranca-apps"]) {
      expect(html).toContain(`id="ajuste-${id}"`);
    }
    expect(html).toContain("@leapy.test");
    expect(html).toContain('data-act="wsp-dominio-remover" data-dominio="leapy.test"');
    expect(html).toContain('data-form="wsp-dominio-adicionar"');
    expect(html).toContain("Domínio inválido.");
    expect(html).toContain('data-act="wsp-link-aprovacao"');
    expect(html).toContain('data-act-change="wsp-criacao-bots"');
    expect(html).toContain('<option value="admins" selected>Só admins e dono</option>');
    expect(html).toContain('data-act="wsp-proativas"');
    expect(html).toContain('data-act="wsp-apps-restrito"');
    expect(html).toContain('role="switch" aria-checked="true" aria-label="Slack" data-act="wsp-app-alternar" data-slug="slack"');
    expect(html).toContain('role="switch" aria-checked="true" aria-label="custom_mcp" data-act="wsp-app-alternar" data-slug="custom_mcp"');
    expect(html).not.toContain("wsp-acao-pri");
    expect(html).not.toContain("wsp-app-chip");
    expect(html).not.toContain("wsp-dominio-chip");
    expect(html).not.toContain('data-form="wsp-app-adicionar"');
  });

  it("para membro comum, renderiza apenas leitura sem switches, seletores ou formulários de edição", () => {
    const html = renderSeguranca(tela({}, { papel: "membro" }));
    expect(html).toContain("Só o dono e os admins alteram as regras de segurança.");
    expect(html).toContain("@leapy.test");
    expect(html).toContain("Obrigatória");
    expect(html).toContain("Só admins e dono");
    expect(html).toContain("Pausadas");
    expect(html).toContain("Restrito");
    expect(html).toContain("Slack");
    expect(html).toContain("Liberado");
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain("<select");
    expect(html).not.toContain('data-form="wsp-dominio-adicionar"');
    expect(html).not.toContain('data-act="wsp-dominio-remover"');
  });

  it("renderiza seção Pedidos para entrar pelo link em Pessoas e oculta para membro", () => {
    const html = renderPessoas(
      tela(
        { convidando: true },
        {
          pedidosLink: [
            { id: "ped-1", nome: "Bia Lima", iniciais: "BL", email: "bia@leapy.test", papel: "membro", criadoEm: AGORA - 120_000 },
          ],
          link: {
            id: "l-1",
            url: "https://nodbot.ai/c/abc",
            papel: "membro",
            expiraEm: AGORA + 86_400_000,
            limite: 10,
            usos: 2,
            vencido: false,
          },
        },
      ),
      AGORA,
    );
    expect(html).toContain("Pedidos para entrar pelo link");
    expect(html).toContain("Bia Lima");
    expect(html).toContain("bia@leapy.test");
    expect(html).toContain('data-act="wsp-pedido-aprovar" data-id="ped-1"');
    expect(html).toContain('data-act="wsp-pedido-recusar" data-id="ped-1"');
    expect(html).toContain("exige aprovação");
    expect(html).toContain("Aceita apenas @leapy.test");

    const paraMembro = renderPessoas(
      tela({}, {
        papel: "membro",
        pedidosLink: [
          { id: "ped-1", nome: "Bia Lima", iniciais: "BL", email: "bia@leapy.test", papel: "membro", criadoEm: AGORA - 120_000 },
        ],
      }),
      AGORA,
    );
    expect(paraMembro).not.toContain("Pedidos para entrar pelo link");
    expect(paraMembro).not.toContain('data-act="wsp-pedido-aprovar"');
  });

  it("htmlPaginaDoConvite informa quando o link exige aprovação e exibe estado pendente", () => {
    const aberta = htmlPaginaDoConvite({
      previa: {
        estado: "aberto",
        workspace: "Leapy",
        quem: "Marlon",
        papel: "membro",
        expiraEm: AGORA + 86_400_000,
        tipo: "link",
        pedido: false,
        linkAprovacao: true,
        dominiosPermitidos: ["leapy.test"],
      },
      sessao: "conta",
      ocupado: false,
      pedido: false,
      outroEmail: false,
      erro: null,
    });
    expect(aberta).toContain("A entrada por este link precisa de aprovação.");
    expect(aberta).toContain("Apenas e-mails @leapy.test podem entrar.");
    expect(aberta).toContain("Pedir para entrar no Leapy");

    const pendente = htmlPaginaDoConvite({
      previa: {
        estado: "aberto",
        workspace: "Leapy",
        quem: "Marlon",
        papel: "membro",
        expiraEm: AGORA + 86_400_000,
        tipo: "link",
        pedido: false,
      },
      sessao: "conta",
      ocupado: false,
      pedido: false,
      outroEmail: false,
      pendenteAprovacao: "Seu pedido foi enviado. Um admin precisa aprovar sua entrada no Leapy.",
      erro: null,
    });
    expect(pendente).toContain("Pedido enviado para aprovação");
    expect(pendente).toContain("Um admin precisa aprovar sua entrada no Leapy.");
  });
});
