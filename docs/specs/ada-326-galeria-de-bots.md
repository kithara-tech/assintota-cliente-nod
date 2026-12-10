# Galeria de bots, times e skills (ADA-326)

Spec de discovery e desenho (nenhuma linha de código de produto). Primeira versão em 2026-12-06; reescrita em 2026-12-08
a partir do texto oficial do épico no Notion, que a primeira versão não tinha. Base: `main` em `f4c145a` (XUM-60, #519).

Verificado em 2026-12-08 sobre essa base: não há exportador de pacote em `src/` (nenhum `exportar` de bot, time ou
pacote); o instalador do ADA-351 recusa bot e time (`src/domain/instalar-app.ts`, `prepararInstalacao`: "por enquanto o
nod instala pelo chat só apps"); nenhuma migração, rota ou tela fala de galeria. O ADA-319 (controles do admin, branch
`frente/ada-319-controles-admin`) ainda não está na `main` e é dependência deste épico (ver
[Cruzamento com o ADA-319](#cruzamento-com-o-ada-319)).

## O que o épico pede

Texto do Notion, citado como fato.

**Objetivo.** Fase 2 do open source: qualquer pessoa instala e compartilha bots, times e skills. O formato do pacote já
existe (`nod-pacote.json`, ADR-164); faltam o importador, a revisão antes de instalar e uma galeria.

**Escopo.**

1. Exportar bot, time ou skill para `nod-pacote.json` (sem segredos, sem memória privada).
2. Importar por link, arquivo ou repositório GitHub (público; privado com o GitHub conectado).
3. Tela de revisão antes de instalar: o que vem no pacote, quais apps e permissões ele pede, e o que muda nos bots
   existentes.
4. Skill em todos os meus bots num passo só, com Desfazer.
5. Galeria pública mínima: lista, busca, página do item e botão Instalar (curadoria manual por enquanto).
6. Pelo chat: "instala este bot: `<link>`", "exporta o time Produto".

**Fora do escopo.** Marketplace pago, avaliações e comentários.

**Referência.** OpenMausBot v0.1.170 e v0.1.181 (templates de time, skill do GitHub, skill em todos os bots); Grok Bot
v0.77/v0.78 (template público ou só do time).

**Design.** Não há protótipo aprovado. As jornadas de compartilhar e importar (ADA-284) foram canceladas antes do
protótipo, e a página dela no Paper está vazia. Antes de codar a tela, fazer um rascunho da revisão de instalação e da
galeria no padrão do kit (lista em cartões, a galeria como uma página de Apps) e mandar para aprovação.

**Definição de pronto (específica).**

- Exportar e importar de volta o mesmo bot dá um bot equivalente (teste de ida e volta).
- Nenhum segredo, token ou memória privada sai no pacote (teste que falha se sair).
- Pacote inválido, ou que pede acesso não declarado, é recusado com o motivo.
- Nada é instalado sem a confirmação na tela de revisão.
- Importar de um repositório GitHub público funciona ponta a ponta.
- "Skill em todos os meus bots" aplica e o Desfazer reverte tudo.
- Galeria lista, busca e instala pelo menos 5 itens de exemplo.

Vale também a definição de pronto de todo épico: PR contra a `main` com DCO, CI inteira verde, testes novos para cada
item acima, paridade tela × chat, prints em claro, escuro e 390 px, vídeo de até 2 min.

### O que o Notion não responde

Ficam como decisão provisória desta spec (o jeito mais conservador) e viram pergunta no fim:

- **O que é "skill".** Esta spec trata skill como um pacote novo de instruções (tipo `skill` no `nod-pacote.json`) que
  se soma a um bot sem trocar a missão dele. Não é a skill do Claude Code do Mac (o "/" do chat, `src/contracts/comandos.ts`)
  nem, por enquanto, o item `skill` da memória de time (ADR-172). Pergunta 13.
- **"Por link".** Só links do GitHub (repositório, arquivo e gist), buscados com as cercas do buscador do ADA-351.
  Qualquer https abre uma porta de SSRF que o épico não pediu. Pergunta 15.
- **Repositório privado.** Lido com o app GitHub que a pessoa já conectou em Apps. Pergunta 16.
- **Rotinas de um bot instalado** nascem pausadas: sem os apps conectados, rodariam e falhariam. Pergunta 17.
- **Versão nova de um pacote instalado.** O bot instalado é uma cópia; a versão nova aparece na página do item, e
  reinstalar passa pela revisão de novo. Pergunta 18.

## O que já existe e pode ser reaproveitado

| Peça | Onde | O que serve para a galeria |
| --- | --- | --- |
| Formato do pacote | `src/contracts/pacote.ts` (`TIPOS_PACOTE = ["app", "bot", "time"]`, `PerfilBotPacote`, `RotinaPacote`, tetos), `src/domain/pacote.ts` (`lerPacote`, `permissoesEfetivas`, `decidirAtualizacao`, `hashPacote`, `NUNCA_VIAJA`), ADR-164 | O validador fechado por padrão: campo desconhecido e campo com nome de segredo já são recusados; memória, conversas, segredos, máquina e contas de IA nunca viajam |
| Buscador do GitHub | `src/adapters/pacotes/buscador-github.ts` (só `raw.githubusercontent.com`, sem redirect, teto de bytes e de tempo) | A importação por repositório e por link do GitHub |
| Instalar app pelo chat | `src/domain/instalar-app.ts` (`prepararInstalacao`), `src/use-cases/instalar-app.ts` (`conferirInstalarApp`, `concluirInstalarApp`: busca fora da transação, cria a proposta e a decisão `app`), migração `0194_apps_instalados.sql` (`pacote`, `pacote_hash`, `pacote_repo`), ação `paginas.instalar_app` | O molde do caminho do chat: buscar fora da transação, validar, mostrar o cartão, gravar hash e origem |
| Modelos de bot prontos | `src/domain/roteiro-onboarding.ts` (`MODELOS_DE_BOT`: Atendente, Coordenador, Secretário, Revisor), `src/contracts/onboarding.ts` (`ModeloDeBot`) | A semente da galeria: quatro modelos já escritos e testados no onboarding |
| Criar e duplicar bot | `src/use-cases/criar-agente.ts` (`criarAgente`), `src/use-cases/duplicar-agente.ts` (o que viaja e o que não viaja), ações `bots.criar` e `bots.duplicar` (`src/domain/acoes/bots.ts`), `src/domain/criar-bots.ts` (`validarBotsNovos`), ADR-050 | Instalar um bot é criar um bot completo; a regra "cópia não herda acesso" já está decidida |
| Times | `src/domain/times.ts`, `src/domain/acoes/times.ts` (`times.criar` e os outros, todos `vivo`) | Instalar e exportar um time reaproveita a criação de time |
| Skill como item de time | `src/domain/memoria-de-time.ts` (`TipoItemDeMemoria` com `"skill"`), `0174_vm_do_nod_sala_memoria_de_time_passkey.sql` (`itens_memoria_time`), ADR-172 | Outra noção de "skill" que já existe (pergunta 13) |
| Marketplace | `web/react/marketplace/marketplace.tsx` (nav com Apps, Plugins "Em breve", Bots "Em breve", Avançado), `web/react/marketplace/vitrine.tsx` (`Inicio`, `Conectados`), `src/domain/catalogo-marketplace.ts` | A galeria é "uma página de Apps": a seção Bots, hoje desligada, é o lugar |
| Registro de ações | `src/domain/acoes/index.ts`, `src/contracts/acoes.ts` (`ONDAS`), `docs/paridade.md`, `docs/paridade.piso.json` (`vivo: 95` na base), skill `acao-no-chat` | A paridade tela × chat |
| Decisão (cartão) | `src/contracts/decisao.ts` (`TipoDecisao`, com `"app"` do ADA-351), `web/lib/card-proposta.ts` (`cardProposta`) | O cartão "Instalar" pelo chat |
| RLS | `nod_escopar_tabela` (AGENTS.md), `tests/conformidade/gate-rls.ts` | Toda tabela nova com RLS por pessoa |

Componentes do Marketplace que estão na lista de legados de `docs/design-system/componentes.md` e **não** entram em
código novo: os ícones `IconeBots`, `IconeApps` e afins de `pecas.tsx` e o `Segmentado` do Marketplace (sem substituto).

## O que muda

### Visão

1. **Exportar.** No menu "…" do bot, do time e da skill, a linha **Exportar**. Sai um `nod-pacote.json` para baixar.
   Antes de baixar, a pessoa vê o que vai no arquivo e o que ficou de fora (memória, conversas, acessos, credenciais).
2. **Importar.** Em Marketplace › Bots, **Importar**: colar um link do GitHub, escolher um arquivo ou dizer o
   repositório (`dono/repo`, com pasta opcional). Pelo chat, o mesmo com o link ou o arquivo anexado.
3. **Revisão antes de instalar.** Toda instalação, de qualquer origem (link, arquivo, repositório, galeria, chat), para
   na revisão: o que vem (bots, time, skill, rotinas), os apps e as permissões pedidas, e o que muda nos bots que a pessoa
   já tem (nome repetido vira cópia com nome livre; skill: em quais bots entra). Só **Instalar** na revisão instala.
4. **Skill em todos os meus bots.** Na revisão de uma skill, a escolha é "num bot" ou **"em todos os meus bots"** (todos
   os bots da pessoa, menos o Nod). Depois de aplicar, o aviso traz **Desfazer**, que tira a skill de todos de uma vez.
   No perfil do bot, a seção **Skills** lista as que ele tem, com Remover.
5. **Galeria.** Marketplace › Bots liga a seção: lista em cartões, busca, página do item com **Instalar**. Os itens são
   pacotes do autor `nod` no repositório (curadoria manual = PR no nod), pelo menos 5 na estreia (pergunta 14).

### Tabelas e migração (só aditivas, RLS por pessoa)

O catálogo da galeria **não vai para o banco**: são arquivos `nod-pacote.json` em `pacotes/galeria/<nome>/`, lidos e
validados por `lerPacote` na subida do servidor, como o Canvas (`pacotes/canvas/nod-pacote.json`). Não nasce tabela
global nem exceção em `gate-rls.ts`, e o catálogo é revisado no PR.

Migração nova com o próximo número livre no merge com o upstream (hoje a última da `main` é a 0202 e o ADA-319 usa a
0203), com `-- ROLLBACK:` completo e a prova de `tests/conformidade/rollback-ida-e-volta.test.ts`:

1. `ALTER TABLE agentes ADD COLUMN pacote_slug text, ADD COLUMN pacote_versao text, ADD COLUMN pacote_hash text`
   (nulos, CHECK de formato como o `pacote_hash` da 0194): de que pacote o bot veio. Atende o gatilho "a versão
   instalada ainda não é gravada" da ADR-164.
2. Tabela `pacotes_em_revisao` com `nod_escopar_tabela`: `id`, `origem` (`link`, `arquivo`, `github`, `galeria`),
   `referencia` (o link ou `dono/repo[/pasta]`, sem query string), `pacote jsonb` (já validado), `hash`, `criado_em`,
   `expira_em` (1 h), `instalado_em`. É o que garante "nada instala sem a revisão": instalar recebe o `id` e o `hash`
   desta linha, nunca um pacote novo.
3. Tabela `skills_do_bot` com `nod_escopar_tabela`: `id`, `agente_id` (FK `(tenant_id, agente_id)` → `agentes`,
   `ON DELETE CASCADE`), `slug`, `versao`, `hash`, `nome`, `instrucoes` (cópia do pacote, até `TETO_INSTRUCOES`),
   `lote_id` (o mesmo para todas as linhas de um "em todos os meus bots"), `criado_em`, `removido_em` (remoção suave, para
   o Desfazer). `UNIQUE (tenant_id, agente_id, slug) WHERE removido_em IS NULL`. Teto de 5 skills ativas por bot
   (definido aqui).

### Contratos

- `src/contracts/pacote.ts`: tipo **`skill`** em `TIPOS_PACOTE`, com `skill { nome, descricao, instrucoes }`; no perfil
  de bot, os campos opcionais `forma` e `cor`, e por rotina `cron` e `fuso` opcionais (hoje `RotinaPacote.quando` é texto
  livre e não vira agenda). Campo novo opcional não muda `formato: 1`; tipo novo pede emenda da ADR-164.
- `src/contracts/galeria.ts` (novo): `ItemDaGaleria` (o que a lista mostra, sem as instruções inteiras),
  `RevisaoDePacoteDto` (o que vem, apps e permissões, o que muda, recusas) e `OrigemPacote`.

### Domínio puro (`src/domain/pacotes/`)

Sem I/O, `agora` por parâmetro, testado em `tests/unit/domain/pacotes/`.

- `exportar.ts`: `pacoteDoBot(bot, rotinas, acessos)`, `pacoteDoTime(time, bots)`, `pacoteDaSkill(skill)`. Montam o
  pacote **por lista do que entra** (nome, título, descrição, instruções, forma, cor, rotinas com `cron`, e os apps como
  `apps_conectados` com slug e nível), nunca copiando o objeto do banco. Credencial, memória, conversa, máquina e conta de
  IA não têm campo de onde sair. O resultado passa por `lerPacote` antes de sair: se o próprio validador recusa, a
  exportação falha com o motivo.
- `origem.ts`: do texto colado para a origem. Link do GitHub (`github.com/dono/repo[/tree/ramo/pasta]`,
  `github.com/.../blob/.../nod-pacote.json`, `gist.github.com/...`) vira a URL raw que o buscador aceita; `dono/repo`
  também. Qualquer outro link é recusado (`pacote_origem_invalida`).
- `revisao.ts`: `revisarPacote(pacote, contexto)` devolve a revisão ou as recusas. Recusa com motivo: pacote inválido
  (os problemas de `lerPacote`, até 5); **acesso não declarado** (ferramenta num pacote que não é `nativo`, `implica`
  para permissão não pedida, rotina ou instrução que cita um app do catálogo que não está em `apps_conectados`); pacote
  pago (fora do escopo); `nodMinimo` maior que este nod; app fora da lista do workspace (ADA-319). O que muda nos bots
  existentes: nome repetido vira o nome livre seguinte (`nomeDaCopia`, como o Duplicar); skill: lista dos bots que a
  recebem e os que já a têm (ficam como estão).
- `skills.ts`: `podeAdicionarSkill(bot, skills, slug)` (teto, repetida, o Nod não leva skill) e
  `instrucoesComSkills(descricao, skills)` (o bloco que vai ao prompt, com teto de tamanho).
- `galeria.ts`: `catalogoDaGaleria(pacotes)` (só pacotes válidos do autor `nod`) e `buscarNaGaleria(catalogo, termo)`
  (sem acento, por nome, título e descrição).
- `src/domain/roteiro-onboarding.ts`: `MODELOS_DE_BOT` passa a ler os pacotes da galeria (uma fonte só), com um teste de
  contrato que amarra os dois, como `pacote-canvas.test.ts` amarra o Canvas.
- `src/domain/prompt-sistema.ts`: seção "Skills deste bot" na parte estável do prompt, depois da missão. Muda o prompt de
  referência (`npm run prompt:referencia`, diff revisado no PR).

### Casos de uso (`src/use-cases/pacotes/`)

- `exportarPacote`: confere a trava do ADA-319, monta o pacote e grava o arquivo como anexo (na tela, para baixar; no
  chat, na conversa).
- `revisarPacote`: busca **fora da transação** (como `concluirInstalarApp`), valida, monta a revisão e grava em
  `pacotes_em_revisao`. Pelo chat, cria a decisão `pacote` com a revisão no cartão.
- `instalarPacote(id, hash, escolhas)`: só instala uma linha de `pacotes_em_revisao` não vencida e não instalada, com o
  mesmo hash. Bot: `criarAgente` (perfil confirmado, sem acesso nenhum, rotinas pausadas, `pacote_*` gravados) e os apps
  do pacote viram o pedido de acesso de sempre (`pedir_acesso`), nunca concessão. Time: os bots e as seções. Skill: as
  linhas em `skills_do_bot`, com um `lote_id` quando é "em todos".
- `removerSkill` e `desfazerLoteDeSkill(lote_id)`: remoção suave; o Desfazer tira todas as linhas do lote numa transação.

### Rotas

| Método e caminho | Ação (`Rota.acao`) | O que faz |
| --- | --- | --- |
| `POST /pacotes/exportar` | `pacotes.exportar` | Corpo `{tipo, id}`. Devolve o arquivo e o resumo do que ficou de fora |
| `POST /pacotes/revisoes` | `pacotes.revisar` | Corpo `{origem, referencia}` ou o arquivo. Busca, valida e devolve a revisão |
| `GET /pacotes/revisoes/:id` | (leitura) | A revisão gravada |
| `POST /pacotes/revisoes/:id/instalar` | `pacotes.instalar` | Corpo `{hash, alvo?}` (`alvo` da skill: um bot ou `todos`) |
| `GET /galeria`, `GET /galeria/:nome` | (leitura) | Lista, busca (`?q=`) e página do item. Instalar da galeria é `POST /pacotes/revisoes` com `origem: "galeria"` |
| `DELETE /agentes/:id/skills/:sid` | `skills.remover` | Tira uma skill de um bot |
| `POST /skills/lotes/:lote/desfazer` | `skills.desfazer` | O Desfazer do "em todos os meus bots" |

### Telas

Sem protótipo. **Cada item abaixo vai em print (claro, escuro e 390 px) para aprovação do Marlon antes do código**,
com o rascunho que o Notion pede (lista em cartões, a galeria como uma página de Apps):

1. **Galeria** em Marketplace › Bots: a seção deixa de ser `aria-disabled`; lista em cartões no molde da vitrine de Apps
   (`vitrine.tsx`), busca, página do item. A separação entre bots, times e skills pede um segmentado, e o segmentado não
   tem padrão definido (`segmentado` e `Segmentado` são legados sem substituto): **pedido de aprovação**.
2. **Importar** (link, arquivo, repositório): diálogo React do design system (`confirmarNoReact` como base, sem o
   `bt pri`).
3. **Revisão antes de instalar**: lista em cartões; os pedidos de app e permissão em `linhaConfig`; recusa em
   `avisoErro`; o botão Instalar em pílula. Peça central do épico: **pedido de aprovação**.
4. **Exportar**: a linha no menu "…" (`MenuAncorado`) e o resumo do que vai e do que fica de fora antes de baixar.
5. **Seção Skills no perfil do bot** (`grupoConfig` e `linhaConfig`, Remover no menu "…") e o aviso com **Desfazer**
   depois de "em todos os meus bots".
6. **Cartão do chat** "Instalar" (`cardProposta`, com Detalhes recolhido mostrando a revisão).

Nenhum ícone novo: se a galeria pedir ícone de bot, time ou skill, entra no pedido de aprovação.

## No chat

| Ação (id) | O que faz | Risco | cartaoNoChat | Estado | Em que bot |
| --- | --- | --- | --- | --- | --- |
| `pacotes.exportar` | Exportar um bot, time ou skill para `nod-pacote.json` | muda | não | vivo | todos, em conversa (ferramenta nova `pacotes`, acao `exportar`) |
| `pacotes.revisar` | Buscar um pacote (link, arquivo, repositório, galeria) e mostrar a revisão | muda | não | vivo | todos, em conversa (`pacotes`, acao `revisar`) |
| `pacotes.instalar` | Instalar um pacote revisado | pessoa_confirma | sim | vivo | todos, em conversa (o cartão da revisão) |
| `skills.remover` | Tirar uma skill de um bot | muda | não | vivo | todos, em conversa e criação (`pacotes`, acao `remover_skill`) |
| `skills.desfazer` | Desfazer o "em todos os meus bots" | muda | não | vivo | todos, em conversa e criação (`pacotes`, acao `desfazer_skill`) |

Ver a galeria é leitura: a ferramenta `pacotes` tem `buscar` (o mesmo `buscarNaGaleria` da tela) e não entra no
registro.

**Como a pessoa pede:**
- "Instala este bot: github.com/fulano/bot-atendente."
- "Exporta o time Produto."
- "Põe a skill de revisar PR em todos os meus bots." / "Desfaz isso." / "Tira essa skill da Secretária."

**O cartão:** `cartaoNoChat` é declarativo. `pacotes.instalar` é `pessoa_confirma`: o cartão sai sempre, também em
"Ignorar todas as aprovações", porque o épico diz que nada instala sem a confirmação na revisão. As outras quatro são
`muda` e seguem o modo do bot.

**Risco:** instalar põe instrução de fora em bots da pessoa: só ela confirma. Revisar só busca e mostra. Exportar não
muda nada na conta, mas leva instruções para um arquivo: `muda`, e depois de conteúdo de fora (cerca 3 da ADR-082) vira
cartão. Remover e desfazer só reduzem efeito.

- [ ] Dá para fazer pelo chat com qualquer bot: a mesma ação pela tela e pelo chat chega ao mesmo estado, com o
  cartão que o risco e o modo pedem.

O piso de `docs/paridade.piso.json` sobe 5 sobre o da `main` no merge, no PR que ligar as ações.

## Cruzamento com o ADA-319

- Todo caminho deste épico que cria ou compartilha bot chama `exigirCriacaoOuCompartilhamentoBot`
  (`src/use-cases/politica-workspace.ts` na branch do ADA-319): instalar bot ou time (de qualquer origem, inclusive a
  galeria) e exportar. Instalar bot já passa por `criarAgente`, que o ADA-319 trava; exportar chama a trava ele mesmo.
  Se exportar conta como "compartilhar" é a pergunta 6, do ADA-319.
- Pacote que pede app fora da lista do workspace é recusado na revisão, com o motivo, antes de instalar
  (`appPermitidoNoWorkspace`, `src/domain/workspace-seguranca.ts` na branch do ADA-319).
- Ordem de merge: este PR depende do ADA-319 na `main`. Até lá, a branch não chama as duas funções.

## Pede ADR?

Sim, com o próximo número livre no merge (hoje a `main` vai até a ADR-204). Rascunho:

**ADR-NNN — Exportar, importar e a galeria de pacotes: revisão obrigatória, nada concedido** (emenda a ADR-164; usa a
ADR-050 e a ADR-135).

1. Exportar monta o pacote por lista do que entra e o passa por `lerPacote`; memória, conversa, credencial, máquina e
   conta de IA não têm campo de onde sair.
2. Importar aceita GitHub (repositório, arquivo, gist), arquivo e a galeria. Toda origem para em `pacotes_em_revisao`, e
   instalar só aceita o `id` e o `hash` revisados (`pessoa_confirma`).
3. O pacote ganha o tipo `skill` e, no bot, os campos opcionais `forma`, `cor`, `cron` e `fuso` (formato continua 1).
4. Instalar cria cópias da pessoa, sem acesso e com rotinas pausadas; o bot guarda `pacote_slug`, `pacote_versao` e
   `pacote_hash`.
5. A galeria são pacotes do autor `nod` no repositório; curadoria é PR.
6. Gatilhos: pacote de terceiro na galeria → assinatura por autor (o gatilho da ADR-164); a parte estável do prompt
   crescer mais de 10% por causa das skills → skills sob demanda; mais de 30 itens → catálogo fora do código.

## Plano de testes

Uma linha por item da definição de pronto específica:

| Item da DoD | Teste | Modo |
| --- | --- | --- |
| Exportar e importar de volta dá um bot equivalente | `tests/integration/pacotes-ida-e-volta.test.ts`: exporta um bot com rotinas e apps, importa, instala e compara perfil, rotinas (pausadas) e pedidos de acesso; o mesmo para um time e uma skill | integration |
| Nenhum segredo, token ou memória privada sai | `tests/integration/pacotes-sem-segredo.test.ts`: bot com memória, conversa, credencial no cofre e concessão com token; o arquivo exportado não contém nenhum desses valores (busca pelos textos semeados). Mutante: incluir a memória em `pacoteDoBot` faz o teste falhar. Mais `tests/unit/domain/pacotes/exportar.test.ts` | integration + unit |
| Pacote inválido ou com acesso não declarado é recusado com o motivo | `tests/unit/domain/pacotes/revisao.test.ts`: JSON quebrado, campo desconhecido, campo de segredo, ferramenta fora de `nativo`, `implica` sem a permissão, rotina que cita app fora de `apps_conectados`, pago, `nodMinimo` alto; cada um com o motivo | unit |
| Nada instala sem a confirmação na revisão | `tests/integration/pacotes-revisao.test.ts`: instalar sem revisão, com hash diferente, revisão vencida ou já instalada → recusado; pelo chat, sem o cartão aprovado nada é criado, também em "Ignorar todas as aprovações" | integration |
| Importar de um repositório GitHub público ponta a ponta | `tests/concurrency/pacotes-github-e2e.test.ts`: servidor completo com `fetch` falso do raw do GitHub, chat "instala este bot: <link>" → cartão → aprovar → bot criado. E um roteiro manual com um repositório público de verdade, no vídeo | concurrency |
| Skill em todos os bots aplica e o Desfazer reverte tudo | `tests/integration/skills-em-todos.test.ts`: aplica em N bots (o Nod fica de fora, quem já tinha fica igual), Desfazer tira todas as do lote e nenhuma outra | integration |
| Galeria lista, busca e instala pelo menos 5 itens | `tests/unit/domain/pacotes/galeria.test.ts` (catálogo com os 5 itens válidos, busca sem acento) e `tests/integration/galeria-instalar.test.ts` (instala cada um dos 5 pela revisão) | unit + integration |

E as catracas do repositório:

- `tests/conformidade/rls.test.ts` cobre `pacotes_em_revisao` e `skills_do_bot`; `rollback-ida-e-volta.test.ts` cobre a
  migração; `paridade.test.ts` com o piso novo.
- `tests/integration/paridade-pacotes.test.ts`: tela e chat chegam ao mesmo estado, para as cinco ações.
- `tests/unit/domain/pacote.test.ts`: o tipo `skill` e os campos novos aceitos, campo desconhecido segue recusado.
- `tests/unit/domain/pacote-galeria.test.ts`: os modelos do onboarding batem com os pacotes, com um mutante.
- Prompt de referência com o cenário "bot com duas skills".
- `fuzz-acoes.test.ts` com as cinco ações; `qa-pelas-acoes.test.ts` nos dois caminhos.
- Componentes (`tests/unit/**/*.test.tsx`): galeria, revisão, seção Skills.
- Evidência: prints da galeria, da revisão, do importar, do exportar e da seção Skills em claro, escuro e 390 px;
  `node scripts/alvos-44px/rodar.ts claro|escuro` limpo; vídeo de até 2 min (importar do GitHub pelo chat, revisar,
  instalar; exportar o time; skill em todos e Desfazer).

## Riscos

- **Skill é instrução que entra no prompt.** Pacote de fora é injeção em potencial. Mitigação: a revisão mostra as
  instruções inteiras, instalar é `pessoa_confirma`, e o texto passa pelas regras de `lerPacote` (sem bidi nem
  invisíveis).
- **SSRF e pacote enorme.** Mitigação: só GitHub, sem redirect, teto de bytes e de tempo (buscador do ADA-351).
- **Exportar vaza o que não devia.** Mitigação: exportar por lista do que entra, o teste com valores semeados e o
  mutante.
- **Prompt maior.** Cada skill soma na parte estável; o teste de referência falha acima de 10%. Mitigação: teto por
  skill e por bot.
- **Nome "skill" ambíguo** com o "/" do chat e com o item `skill` da memória de time. Mitigação: pergunta 13.
- **Rotina que roda sem acesso.** Mitigação: nascem pausadas.
- **Duas fontes dos modelos** (onboarding e galeria). Mitigação: uma fonte só e o teste de contrato.
- **Dependência do ADA-319.** Mitigação: merge depois dele; a ordem está no estado dos épicos.

## Perguntas em aberto ao Marlon

12. Aprova o rascunho da revisão de instalação e da galeria (a enviar)?
13. "Skill" na galeria é o item `skill` da memória de time (ADR-172) ou um pacote novo de instruções?
14. Quais os 5 itens de exemplo da galeria?
15. Importar "por link" aceita qualquer endereço https de um `nod-pacote.json` ou só links do GitHub (repositório,
    arquivo e gist)?
16. Repositório GitHub privado: o nod lê com o GitHub que a pessoa conectou em Apps ou com outra credencial?
17. As rotinas de um bot instalado nascem pausadas, para a pessoa ligar depois de conectar os apps?
18. Bot instalado de um pacote que ganha versão nova: segue a regra de atualização da ADR-164 (§7) ou é sempre uma
    cópia que não acompanha?

## Estimativa grosseira

| Parte | Dias |
| --- | --- |
| ADR e emenda do formato (tipo `skill`, campos opcionais) com testes do validador | 0,5 |
| Exportar (domínio, caso de uso, rota, teste sem segredo) | 1 |
| Importar e revisão (origens, `revisarPacote`, `pacotes_em_revisao`, instalar bot e time) | 2 |
| Skills (tabela, em todos, Desfazer, prompt e referência) | 1,5 |
| Galeria (5 pacotes, onboarding lendo os pacotes, busca) | 1 |
| Ferramenta `pacotes`, registro, paridade e fuzz | 1 |
| Rascunho para aprovação e telas (galeria, importar, revisão, exportar, Skills) | 2–2,5 |
| QA, prints claro/escuro/390 px e vídeo | 1 |
| **Total** | **10 a 10,5 dias** |
