# Controles do admin do workspace (ADA-319)

Spec de discovery e desenho escrita em 2026-12-06 (nenhuma linha de código de produto ainda), baseada no épico oficial do Notion (**ADA-319 · Controles do admin do workspace**, Tamanho `M`, Valor sugerido `R$ 300`) e na `main` em `63d1278` (`ADA-351`, `#497`).

Verificado em 2026-12-06 no upstream (`marlonwlv/nod`): o épico `ADA-252` (`Workspace para times`, `PR #427`) já está na `main`; não há PR aberto nem branch no upstream para `ADA-319`.

---

## O que o épico pede (Notion)

Com a empresa inteira no mesmo workspace, o admin precisa controlar quem entra e o que vale no workspace (requisito para clientes B2B). **Fora do escopo:** SSO/SAML, cobrança e planos.

Escopo em `Ajustes › Pessoas` (protótipo base `ADA-254`) e numa seção nova **`Ajustes › Segurança`** (sem protótipo ainda: exige print aprovado pelo Marlon antes da implementação final da tela):

1. **Domínios permitidos:** só e-mails de domínios da empresa entram (ex.: `@leapy.com.br`). Cadastro/entrada com e-mail fora do domínio permitido é recusado com mensagem clara.
2. **Entrada por link de convite com aprovação:** quem usa o link fica pendente até um admin (ou dono) aprovar, e o admin é avisado.
3. **Quem pode criar e compartilhar bots:** `todos`, `só admins` (inclui dono) ou `desligado` — bloqueado no servidor, não só na tela.
4. **Apps permitidos:** lista de apps/ferramentas que valem no workspace; o que estiver fora some da interface para membros e a ferramenta do bot é recusada no servidor.
5. **Mensagens proativas dos bots:** liga/desliga para o workspace.
6. **Histórico do admin:** toda mudança acima registrada com quem, quando e o quê.
7. **Paridade no chat:** toda regra acima também muda pelo chat (ex.: *"só aceita e-mail `@leapy.com.br`"*), com o mesmo efeito no banco.
8. **Controle de acesso:** só dono e admins mudam essas regras; membro comum recebe **HTTP 403** (e recusa explicada no chat).

---

## O que já existe e pode ser reaproveitado (`ADA-252` e base atual)

| Peça | Onde já mora no código | Como o ADA-319 reaproveita |
| --- | --- | --- |
| Workspace = tenant e papéis | `src/db/migrations/0191_workspaces.sql` (`membros`: `dono`, `admin`, `membro`; `nod_papel_no_workspace`) | Reaproveita os papéis (`dono` e `admin` gerem; `membro` recebe `403`) |
| Regras puras e constantes | `src/domain/workspace-time.ts` (`gere`, lista de provedores públicos, `Papel`) | Estende com validação de domínios permitidos, modos de criação de bots, allowlist e textos |
| Convites por e-mail e link | `0191_workspaces.sql` (`convites`, `nod_aceitar_convite`, `token_hash`), `src/use-cases/workspaces-time.ts` | Estende o fluxo de `tipo = 'link'` para suportar estado pendente quando aprovação estiver ligada |
| Domínio da empresa (auto-entrada) | `0192_workspaces_dominio_do_admin.sql`, `0191_workspaces.sql` (`nod_ligar_dominio`, `nod_workspaces_do_dominio`, `nod_entrar_por_dominio`) | Mantém auto-entrada separada da **restrição** de domínios permitidos (ou coordena sem quebrar `nod_admitir_pessoa`) |
| Histórico do workspace | `0191_workspaces.sql` (`eventos_workspace`), `src/use-cases/workspaces-time.ts` (`historico`) | Amplia `eventos_workspace_tipo` com os eventos de segurança e exibe na trilha de Histórico |
| Aviso e contador de pendências | `WorkspaceNoSeletorDto.pedidos` (`src/contracts/workspace-time.ts`), `ws.pedidosAbertos`, `d.avisar` (`src/use-cases/workspaces-time.ts`) | Reaproveita para avisar dono/admins no chat e destacar pendências de link no seletor |
| Serviço, rotas HTTP e contrato de motivo | `src/use-cases/workspaces-time.ts`, `src/adapters/http/rotas/workspaces-time.ts` (`MOTIVOS_WORKSPACE`), `src/db/schema/workspaces.ts` | Adiciona endpoints em `/api/t/:tenant/workspace/seguranca/*` e `/workspace/link/pedidos/*` com `Rota.acao` |
| Paridade no chat | `src/contracts/ferramentas-workspace-time.ts` (`gerir_workspace`), `src/domain/acoes/workspace.ts`, `src/use-cases/acoes/workspace.ts`, `src/use-cases/gerir-workspace.ts` | Estende `gerir_workspace` e o registro de ações (com testes em `tests/integration/paridade-workspace.test.ts`) |
| Telas de Ajustes e Design System | `web/telas/espaco.ts` (`SECOES_DO_WORKSPACE_TIME`), `web/telas/config-pessoas.ts`, `web/lib/ajustes.ts`, `web/estado/reducer.ts`, `web/lib/linha-config.ts` | Adiciona seção `"seguranca"` em `SECOES_DO_WORKSPACE_TIME` e pendências de link em `config-pessoas.ts` |
| Criação e cópia de bots | `src/use-cases/criar-agente.ts` (`criarAgente`), `src/use-cases/duplicar-agente.ts`, `src/use-cases/acoes/bots.ts`, `src/adapters/http/rotas/agentes.ts` | Ponto único no servidor para checar `criacao_bots` (`todos` / `admins` / `desligado`) |
| Catálogo e execução de apps | `src/adapters/http/rotas/conectores.ts` (`GET /conectores`), `src/adapters/http/rotas/marketplace.ts`, `src/use-cases/emitir-plano-turno.ts` (`montarPlano`), `src/use-cases/chamar-ferramenta.ts` | Ponto único para filtrar apps permitidos na listagem da UI e barrar ferramenta no plano/portão |
| Mensagens proativas | `src/use-cases/avisar-pessoa.ts` (`avisar_pessoa`), `src/adapters/fundo/scheduler-rotina.ts` / `src/use-cases/disparar-rotina.ts` | Ponto único para respeitar `proativas_ligadas` do workspace |

> **Observação sobre `NOD_ADMINS`:** fluxos legados pré-`ADA-252` (`src/use-cases/ajustes-aprovacao.ts` e `src/adapters/http/rotas/marketplace.ts`) ainda usam `NOD_ADMINS` por variável de ambiente. No `ADA-319`, as regras do workspace devem usar o papel real de `membros` (`dono` / `admin`) no tenant, via `nod_papel_no_workspace`.

---

## Proposta de desenho

### 1. Banco de dados e migração (`0203_workspace_seguranca.sql`, só aditiva)

Seguindo `AGENTS.md` e `scripts/migracao-aditiva.ts` (`SET LOCAL lock_timeout = '5s'`, sem comando destrutivo, com `-- ROLLBACK:` completo no fim e prova em `tests/conformidade/rollback-ida-e-volta.test.ts`):

1. **Colunas de política em `tenants`** (ou tabela global dedicada registrada em `tests/conformidade/gate-rls.ts` + `src/db/schema/workspaces.ts`; colunas com `DEFAULT` seguro em `tenants` evitam criar exceção nova de RLS e preservam o comportamento atual nos workspaces existentes):
   - `seg_criacao_bots text NOT NULL DEFAULT 'todos'` (`CHECK (seg_criacao_bots IN ('todos', 'admins', 'desligado'))`)
   - `seg_link_aprovacao boolean NOT NULL DEFAULT false`
   - `seg_proativas boolean NOT NULL DEFAULT true`
   - `seg_apps_restrito boolean NOT NULL DEFAULT false` (distingue *"sem restrição configurada"* de *"allowlist ativa, inclusive vazia"*)
2. **Tabela `workspace_dominios_permitidos`** (separada de `dominios_admitidos` para não interferir na admissão automática `nod_admitir_pessoa` da `0052`/`0192` nem quebrar `tests/conformidade/admissao-por-dominio.test.ts`):
   - `(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, dominio text NOT NULL, criado_por uuid, criado_em timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY (tenant_id, dominio))`
   - Sem linhas para o `tenant_id` = sem restrição de domínio; com 1+ linhas = só e-mails cujo domínio está na lista entram no workspace.
3. **Tabela `workspace_apps_permitidos`**:
   - `(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, app_slug text NOT NULL, criado_por uuid, criado_em timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY (tenant_id, app_slug))`
   - Só é aplicada quando `tenants.seg_apps_restrito = true`.
4. **Tabela `workspace_pedidos_link`** (entrada pendente via link de convite):
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `tenant_id uuid NOT NULL`, `convite_id uuid NOT NULL REFERENCES convites(id) ON DELETE CASCADE`, `conta_id uuid NOT NULL REFERENCES contas(id) ON DELETE CASCADE`, `nome text NOT NULL`, `iniciais text NOT NULL`, `estado text NOT NULL DEFAULT 'pendente'` (`CHECK (estado IN ('pendente', 'aprovado', 'recusado'))`), `criado_em timestamptz NOT NULL DEFAULT clock_timestamp()`, `resolvido_em timestamptz`, `resolvido_por uuid`.
   - Índice único `UNIQUE (convite_id, conta_id) WHERE estado = 'pendente'` para serializar cliques repetidos.
5. **Histórico (`eventos_workspace`)**:
   - Expandir a constraint `eventos_workspace_tipo` (`DROP CONSTRAINT` + `ADD CONSTRAINT` — permitido em `scripts/migracao-aditiva.ts`) para incluir:
     - `'seguranca_dominios'`, `'seguranca_link_aprovacao'`, `'seguranca_criacao_bots'`, `'seguranca_apps'`, `'seguranca_proativas'`, `'pedido_link_criado'`, `'pedido_link_aprovado'`, `'pedido_link_recusado'`.
   - Adicionar coluna `detalhe text` (opcional, curta, sem dado sensível) para descrever na frase do Histórico o que mudou (ex.: domínio adicionado/removido, modo `só admins`, lista de apps, etc.).
6. **Funções `SECURITY DEFINER` (mesmo padrão da `0191`) + privilégios em `src/db/schema/workspaces.ts`:**
   - Escrita exclusivamente por funções do dono (`nod_app` não recebe `INSERT`/`UPDATE`/`DELETE` direto nas tabelas de política, conferido por `tests/conformidade/workspaces.test.ts` e `gate-rls.ts`):
     - `nod_seguranca_workspace(p_tenant)` — leitura das políticas, domínios, apps permitidos e pedidos pendentes;
     - `nod_definir_dominios_workspace(p_tenant, p_ator, p_dominios text[])` — valida `dono|admin`, grava lista e registra em `eventos_workspace`;
     - `nod_definir_seguranca_workspace(p_tenant, p_ator, ...)` — atualiza `seg_criacao_bots`, `seg_link_aprovacao`, `seg_proativas`, `seg_apps_restrito` + `workspace_apps_permitidos`, validando `dono|admin` (`nao_permitido` → HTTP `403`) e gravando no Histórico;
     - `nod_aceitar_convite(...)` (evolução via `CREATE OR REPLACE FUNCTION`): antes de ligar conta ao workspace, confere `workspace_dominios_permitidos` (retorna `'dominio_nao_permitido'` se fora) e, se `tipo = 'link'` e `seg_link_aprovacao = true`, cria/reaproveita registro em `workspace_pedidos_link` e retorna `'pendente'`;
     - `nod_decidir_pedido_link(p_tenant, p_ator, p_pedido, p_aprovar)`: valida `dono|admin`, trava convite `FOR UPDATE`, valida domínio permitido e limite de usos, chama `nod_ligar_conta_ao_workspace`, incrementa `convites.usos` e registra evento;
     - `nod_entrar_por_dominio(...)` e envio de convites (`convidar`): validam `workspace_dominios_permitidos`.

---

### 2. Domínio puro (`src/domain/workspace-seguranca.ts`)

Sem I/O e sem relógio global:
- `ModosCriacaoBots`: `"todos" | "admins" | "desligado"`, validação `lerModoCriacaoBots`.
- Normalização e validação de domínios (`normalizarDominiosPermitidos`): lowercase, sem `@`, formato DNS válido, rejeita provedores públicos (`DOMINIOS_PUBLICOS` já existente em `src/domain/workspace-time.ts`) com motivo claro (`dominio_publico`).
- `emailNoDominioPermitido(email, dominiosPermitidos)`: retorna `true` se `dominiosPermitidos.length === 0` ou se o domínio do e-mail está na lista.
- `podeCriarOuCompartilharBot(papel, modo)`: `todos` → qualquer papel; `admins` → `dono | admin`; `desligado` → `false`.
- `appPermitidoNoWorkspace(slug, politica)`: se `!politica.appsRestrito`, `true`; senão compara o app base (`appDoConector(slug)` de `src/domain/catalogo-de-apps.ts` — tratando contas múltiplas `<app>--<conta>`) contra `politica.appsPermitidos`.
- Formatadores de frase para os novos eventos do Histórico (`eventos_workspace`).

---

### 3. Regras no servidor (casos de uso e portões)

1. **Domínio permitido na entrada e convite (`src/use-cases/workspaces-time.ts`):**
   - `convidar`: se o workspace tem `dominiosPermitidos`, e-mails de fora retornam erro claro por linha (`resultado: "dominio_nao_permitido"` ou recusa explícita no `EnvioDeConviteDto`).
   - `aceitar` (convite por e-mail ou link) e `entrarPorDominio`: recusa com `ErroDeDominio("nao_permitido", { cause: "dominio_nao_permitido" })` (exposto em `MOTIVOS_WORKSPACE` para a UI explicar o domínio exigido).
   - Cadastro novo (a confirmar com Marlon na Pergunta 1): se houver vínculo pendente/endereço de workspace no fluxo de entrada, aplica a mesma mensagem clara.
2. **Entrada por link com aprovação:**
   - `aceitar` com link em workspace onde `seg_link_aprovacao = true` grava pedido pendente, retorna `{ status: "pendente", workspace }` (sem criar sessão no workspace ainda), incrementa contagem em `pedidosAbertos` (refletido no seletor para dono/admins) e envia aviso no chat para dono/admins.
   - `decidirPedidoLink(escopo, pedidoId, aprovar)`: apenas `dono | admin` (`403` para `membro`), efetiva entrada se aprovado e avisa a pessoa no chat (na conta/Pessoal dela, como nos avisos de `ADA-252`).
3. **Quem cria e compartilha bots:**
   - Em `criarAgente` (`src/use-cases/criar-agente.ts` — exceto `criarAgenteSemReserva` usado exclusivamente pelo `garantirNod` no onboarding inicial) e `duplicarAgente` (`src/use-cases/duplicar-agente.ts`, ou nos pontos de compartilhamento conforme Pergunta 2): consulta a política do workspace + papel da pessoa e bloqueia com `ErroDeDominio("nao_permitido", { cause: "criacao_bots_bloqueada" })` (**HTTP 403**).
   - Na web, o botão/ação pode mostrar estado explicativo, mas a trava real mora no servidor.
4. **Apps permitidos:**
   - **`GET /conectores` e catálogo (`src/adapters/http/rotas/conectores.ts`, `src/adapters/http/rotas/marketplace.ts`):** para `papel === "membro"`, filtra `conectores` e `marketplace` exibindo apenas apps permitidos (ou conforme Pergunta 3).
   - **Conectar / habilitar (`marketplace.ts`, `habilitarConector`):** recusa com `ErroDeDominio("nao_permitido", { cause: "app_nao_permitido" })` para app fora da allowlist.
   - **Execução do bot (`emitir-plano-turno.ts` + `chamar-ferramenta.ts`):** `emitirPlanoTurno` remove conectores fora da allowlist antes de chamar `montarPlano`; como defesa em profundidade, `chamar-ferramenta.ts` confere novamente e recusa no servidor (`app_bloqueado_workspace`), garantindo que nenhuma concessão antiga burle a política.
5. **Mensagens proativas:**
   - Em `avisarPessoa` (`src/use-cases/avisar-pessoa.ts`) e nos disparos de fundo (`src/use-cases/disparar-rotina.ts` / `src/adapters/fundo/scheduler-rotina.ts`, conforme Pergunta 4): se `seg_proativas === false` no tenant, recusa/pula com motivo explícito no log/resultado, sem enviar mensagem proativa.

---

### 4. Rotas HTTP (`src/adapters/http/rotas/workspaces-time.ts`)

Todas as mutações exigem escopo da sessão (`dono` ou `admin` → membro recebe **403**) e declaram `Rota.acao` (para auditoria de paridade `ADR-135`):

| Método e caminho | `Rota.acao` | O que faz |
| --- | --- | --- |
| `GET /workspace/seguranca` | (leitura) | Devolve políticas atuais (e o resumo efetivo para o membro saber o que está bloqueado) |
| `POST /workspace/seguranca/dominios` | `workspace.seguranca_dominios` | Define a lista de domínios permitidos |
| `POST /workspace/seguranca/link-aprovacao` | `workspace.seguranca_link_aprovacao` | Liga/desliga aprovação obrigatória no link de convite |
| `POST /workspace/seguranca/criacao-bots` | `workspace.seguranca_criacao_bots` | Define `todos \| admins \| desligado` |
| `POST /workspace/seguranca/apps` | `workspace.seguranca_apps` | Liga/desliga restrição e define allowlist de slugs de apps |
| `POST /workspace/seguranca/proativas` | `workspace.seguranca_proativas` | Liga/desliga mensagens proativas dos bots |
| `POST /workspace/link/pedidos/:id/decidir` | `workspace.decidir_pedido_link` | Aprova ou recusa entrada pendente via link |

---

### 5. No chat (`gerir_workspace` e paridade)

Estender `ACOES_GERIR_WORKSPACE` (`src/contracts/ferramentas-workspace-time.ts`), `ACOES_WORKSPACE` (`src/domain/acoes/workspace.ts`), `EXECUTORES_WORKSPACE` (`src/use-cases/acoes/workspace.ts`) e `src/use-cases/gerir-workspace.ts`:

| Ação (id) | O que faz pelo chat | Risco / Permissão |
| --- | --- | --- |
| `workspace.seguranca_dominios` | Define domínios permitidos (ex.: *"só aceita e-mail @leapy.com.br"*) | `muda` (só dono/admin; membro recebe recusa explicada) |
| `workspace.seguranca_link_aprovacao` | Liga/desliga aprovação de entrada por link | `muda` (só dono/admin) |
| `workspace.seguranca_criacao_bots` | Define quem cria/compartilha bots (`todos`/`admins`/`desligado`) | `muda` (só dono/admin) |
| `workspace.seguranca_apps` | Define apps permitidos no workspace | `muda` (só dono/admin) |
| `workspace.seguranca_proativas` | Liga/desliga mensagens proativas dos bots | `muda` (só dono/admin) |
| `workspace.decidir_pedido_link` | Aprova/recusa pedido pendente de entrada por link | `muda` (só dono/admin) |

Atualizar `docs/paridade.piso.json` e `docs/paridade.md` via `npm run paridade`.

---

### 6. Telas e Design System

- **`Ajustes › Pessoas` (`web/telas/config-pessoas.ts`, seguindo `ADA-254`):**
  - Grupo **"Pedidos pendentes"** (visível quando há pendências de entrada via link para dono/admin): nome/e-mail da conta, data do pedido e botões **Recusar** e **Aprovar** (no padrão `linhaConfig` + pílulas do DS).
- **Nova seção `Ajustes › Segurança` (`web/telas/config-seguranca.ts` + `web/telas/espaco.ts` + `web/estado/reducer.ts` + `web/lib/ajustes.ts`):**
  - Entra em `SECOES_DO_WORKSPACE_TIME` (`["workspace", "pessoas", "seguranca"]`), dentro do mesmo modal de Configurações (também listada em `listaDeSecoes` no celular e indexada em `AJUSTES` para a busca/⌘K).
  - Organizada com `grupoConfig`, `linhaConfig`, `switchLinha` e `seletorLinha` (`web/lib/linha-config.ts`), tokens de `web/tokens.css`, **zero componente legado** (`docs/design-system/componentes.md`):
    1. **Acesso ao workspace:** domínios permitidos (lista de chips/adição + remoção) e switch *"Aprovar quem entra por link de convite"*.
    2. **Bots e mensagens:** seletor *"Quem pode criar e compartilhar bots"* (`Todos` / `Só admins` / `Desligado`) e switch *"Permitir mensagens proativas dos bots"*.
    3. **Apps permitidos:** switch *"Restringir apps no workspace"* + lista/seleção dos apps liberados.
    4. **Nota para membros:** quando `papel === "membro"`, exibe resumo em modo leitura (mesmo padrão `wsp-so-ler` de `config-pessoas.ts`).
  - **Obrigatório pelo épico:** gerar rascunho/print da seção `Segurança` (claro, escuro e `390 px`) e mandar para aprovação do **Marlon** antes de fechar a UI final.

---

## Plano de testes e evidências (Definição de Pronto)

- **Unit (`tests/unit/`):**
  - `domain/workspace-seguranca.test.ts`: normalização de domínios, recusa de provedores públicos, permissão por papel, allowlist de apps (incluindo contas múltiplas `<app>--<conta>`).
  - `web/ada319-seguranca.test.ts`: renderização de `Ajustes › Segurança` (dono/admin vs membro), pedidos pendentes em `Pessoas`, inclusão na navegação/busca (`espaco.ts` / `ajustes.ts`).
- **Integration (`tests/integration/` com Postgres real, `withRollback`):**
  - `workspaces-seguranca.test.ts`: cadastro/convite/link fora do domínio recusado com motivo claro; entrada via link pendente avisa admin e só vira membro após aprovação; membro sem permissão recebe `403` ao tentar mudar regras ou criar bot quando bloqueado; app fora da allowlist não aparece para membro e é recusado em `chamar-ferramenta` / `emitir-plano-turno`; mudança registrada em `eventos_workspace` com ator e horário.
  - `paridade-workspace.test.ts`: todas as novas ações de `gerir_workspace` chegam ao mesmo estado no banco que as rotas HTTP.
- **Conformidade (`tests/conformidade/`):**
  - `workspaces.test.ts`, `rls.test.ts` (ou exceções justificadas em `gate-rls.ts` se alguma tabela for global sob `SECURITY DEFINER`), `rollback-ida-e-volta.test.ts` para a `0203`, `paridade.test.ts`.
- **Evidência visual e CI:**
  - `npm run check` verde, `gitleaks` limpo, commits assinados com `-s` (DCO).
  - Screenshots de `Ajustes › Segurança` e `Ajustes › Pessoas` (pendências) em **claro**, **escuro** e **`390 px`** (`alvos-44px` verde) + **vídeo de até 2 min** no PR final para `marlonwlv/nod`.

---

## Perguntas em aberto ao Marlon

1. **Domínios permitidos:** a lista aceita múltiplos domínios por workspace (ex.: `@empresa.com` e `@empresa.com.br`)? Quando ligada, barra também convites por e-mail enviados pelo admin para fora desses domínios, ou só a entrada direta / link / auto-cadastro? Provedores públicos (`gmail.com`, etc.) continuam sempre recusados na lista?
2. **Compartilhar bots:** como a galeria (`ADA-326`) ainda está sendo feita em paralelo, o bloqueio de "compartilhar bots" no `ADA-319` deve travar o quê hoje — bots com `visibility = 'equipe'`, exportação/instalação `nod-pacote`, quadros compartilhados, ou todos?
3. **Apps permitidos:** a allowlist restringe **só membros** ou também impede **admins** de conectarem/usarem apps fora da lista? E para conectores que um membro já tinha habilitado antes da trava: ocultamos da UI e bloqueamos a execução no servidor preservando a credencial caso o admin libere depois?
4. **Mensagens proativas:** desligar no workspace deve bloquear apenas `avisar_pessoa` (mensagens espontâneas no chat), também pausar/bloquear disparos de rotinas agendadas, ou os dois?
5. **Aprovação no link de convite:** a exigência de aprovação vale como configuração do workspace (*"todo link exige aprovação"*) ou por link na hora de criar?
