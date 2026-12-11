-- ADA-319: Controles de segurança do admin do workspace (domínios permitidos, aprovação para link,
-- criação/compartilhamento de bots, allowlist de apps, proativas, pedidos de entrada por link e histórico).
-- Aditiva (scripts/migracao-aditiva.ts) e reversível (-- ROLLBACK: abaixo).

SET LOCAL lock_timeout = '5s';

ALTER TYPE motivo_negacao ADD VALUE IF NOT EXISTS 'app_bloqueado_workspace';

-- Políticas por workspace na tabela tenants (defaults preservam comportamento atual de todos os espaços).
ALTER TABLE tenants
  ADD COLUMN seg_criacao_bots text NOT NULL DEFAULT 'todos',
  ADD COLUMN seg_link_aprovacao boolean NOT NULL DEFAULT false,
  ADD COLUMN seg_proativas boolean NOT NULL DEFAULT true,
  ADD COLUMN seg_apps_restrito boolean NOT NULL DEFAULT false;

ALTER TABLE tenants
  ADD CONSTRAINT tenants_seg_criacao_bots CHECK (seg_criacao_bots IN ('todos', 'admins', 'desligado'));

-- Domínios de e-mail permitidos no workspace (vazio = qualquer domínio). Global como membros/convites
-- porque precisa ser conferida ANTES de quem entra virar membro do tenant (aceitar convite, login, link).
CREATE TABLE workspace_dominios_permitidos (
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  dominio text NOT NULL,
  adicionado_por uuid,
  adicionado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, dominio),
  CONSTRAINT workspace_dominios_permitidos_formato CHECK (
    dominio = lower(btrim(dominio))
    AND length(dominio) BETWEEN 3 AND 253
    AND dominio ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
  )
);
REVOKE ALL ON workspace_dominios_permitidos FROM PUBLIC;
GRANT SELECT ON workspace_dominios_permitidos TO nod_app;

-- Allowlist de slugs de apps/conectores permitidos quando tenants.seg_apps_restrito = true.
CREATE TABLE workspace_apps_permitidos (
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  app_slug text NOT NULL,
  adicionado_por uuid,
  adicionado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, app_slug),
  CONSTRAINT workspace_apps_permitidos_slug CHECK (
    app_slug = lower(btrim(app_slug))
    AND app_slug ~ '^[a-z0-9_-]{1,64}(/[a-z0-9_-]{1,64})?$'
    AND position('--' IN app_slug) = 0
  )
);
REVOKE ALL ON workspace_apps_permitidos FROM PUBLIC;
GRANT SELECT ON workspace_apps_permitidos TO nod_app;

-- Pedidos de entrada via link quando tenants.seg_link_aprovacao = true.
-- Global (sem RLS) porque o solicitante ainda não pertence ao workspace de destino.
CREATE TABLE workspace_pedidos_link (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  convite_id uuid NOT NULL REFERENCES convites (id) ON DELETE CASCADE,
  conta_id uuid NOT NULL REFERENCES contas (id) ON DELETE CASCADE,
  email text NOT NULL,
  nome text NOT NULL,
  iniciais text NOT NULL,
  estado text NOT NULL DEFAULT 'pendente',
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolvido_em timestamptz,
  resolvido_por uuid,
  motivo_encerramento text,
  CONSTRAINT workspace_pedidos_link_estado CHECK (estado IN ('pendente', 'aprovado', 'recusado', 'encerrado')),
  CONSTRAINT workspace_pedidos_link_motivo CHECK (
    (estado = 'encerrado') = (motivo_encerramento IS NOT NULL)
    AND (motivo_encerramento IS NULL OR motivo_encerramento IN ('invalido', 'vencido', 'esgotado', 'dominio_recusado'))
  ),
  CONSTRAINT workspace_pedidos_link_resolvido CHECK ((estado = 'pendente') = (resolvido_em IS NULL)),
  CONSTRAINT workspace_pedidos_link_email CHECK (
    email = lower(email) AND length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  CONSTRAINT workspace_pedidos_link_nome CHECK (length(btrim(nome)) BETWEEN 1 AND 80),
  CONSTRAINT workspace_pedidos_link_iniciais CHECK (length(btrim(iniciais)) BETWEEN 1 AND 3)
);
CREATE UNIQUE INDEX workspace_pedidos_link_pendente
  ON workspace_pedidos_link (convite_id, conta_id) WHERE estado = 'pendente';
CREATE INDEX workspace_pedidos_link_do_tenant
  ON workspace_pedidos_link (tenant_id, criado_em DESC) WHERE estado = 'pendente';
REVOKE ALL ON workspace_pedidos_link FROM PUBLIC;
GRANT SELECT ON workspace_pedidos_link TO nod_app;

-- Trilha de auditoria no eventos_workspace para alterações de segurança e decisões de link.
ALTER TABLE eventos_workspace
  ADD COLUMN detalhe text;

ALTER TABLE eventos_workspace
  ADD CONSTRAINT eventos_workspace_detalhe CHECK (detalhe IS NULL OR length(detalhe) <= 240);

ALTER TABLE eventos_workspace
  DROP CONSTRAINT eventos_workspace_tipo;

ALTER TABLE eventos_workspace
  ADD CONSTRAINT eventos_workspace_tipo CHECK (tipo IN (
    'criou', 'convidou', 'link_criado', 'link_desligado', 'convite_cancelado', 'convite_reenviado', 'entrou', 'recusou',
    'papel', 'posse', 'removeu', 'saiu', 'renomeou', 'endereco', 'dominio_ligado', 'dominio_desligado', 'excluiu',
    'seguranca_dominios', 'seguranca_link_aprovacao', 'seguranca_criacao_bots', 'seguranca_apps', 'seguranca_proativas',
    'pedido_link_criado', 'pedido_link_aprovado', 'pedido_link_recusado', 'pedido_link_encerrado'
  ));

-- --------------------------------------------------------------------------- funções SECURITY DEFINER (owner nod_dono)

-- Lê políticas e listas de domínios/apps do workspace.
CREATE FUNCTION nod_seguranca_workspace(p_tenant uuid)
RETURNS TABLE (
  o_criacao_bots text,
  o_link_aprovacao boolean,
  o_proativas boolean,
  o_apps_restrito boolean,
  o_dominios text[],
  o_apps text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    t.seg_criacao_bots,
    t.seg_link_aprovacao,
    t.seg_proativas,
    t.seg_apps_restrito,
    COALESCE((SELECT array_agg(d.dominio ORDER BY d.dominio) FROM public.workspace_dominios_permitidos d WHERE d.tenant_id = t.id), ARRAY[]::text[]),
    COALESCE((SELECT array_agg(a.app_slug ORDER BY a.app_slug) FROM public.workspace_apps_permitidos a WHERE a.tenant_id = t.id), ARRAY[]::text[])
  FROM public.tenants t
  WHERE t.id = p_tenant AND t.excluido_em IS NULL;
$$;
REVOKE ALL ON FUNCTION nod_seguranca_workspace(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_seguranca_workspace(uuid) TO nod_app;

-- Substitui a lista de domínios permitidos do workspace (dono e admin) e registra evento em eventos_workspace.
-- Códigos: ok | nao_encontrado | nao_permitido | dominio_publico | entrada_invalida.
CREATE FUNCTION nod_definir_dominios_workspace(p_tenant uuid, p_ator uuid, p_dominios text[])
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_t public.tenants%ROWTYPE;
  v_papel text;
  v_limpos text[];
  v_antigos text[];
  v_d text;
  v_detalhe text;
BEGIN
  SELECT * INTO v_t FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'nao_encontrado'; END IF;
  SELECT papel INTO v_papel FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  IF v_papel IS NULL OR v_papel NOT IN ('dono', 'admin') THEN RETURN 'nao_permitido'; END IF;

  SELECT COALESCE(array_agg(DISTINCT d ORDER BY d), ARRAY[]::text[])
    INTO v_limpos
    FROM (
      SELECT regexp_replace(regexp_replace(lower(btrim(x)), '^@+', ''), '\.+$', '') AS d
        FROM unnest(COALESCE(p_dominios, ARRAY[]::text[])) AS x
       WHERE btrim(coalesce(x, '')) <> ''
    ) s;

  IF COALESCE(cardinality(v_limpos), 0) > 50 THEN RETURN 'entrada_invalida'; END IF;
  IF v_t.pessoal AND COALESCE(cardinality(v_limpos), 0) > 0 THEN RETURN 'entrada_invalida'; END IF;

  FOREACH v_d IN ARRAY v_limpos LOOP
    IF length(v_d) NOT BETWEEN 3 AND 253
       OR v_d !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' THEN
      RETURN 'entrada_invalida';
    END IF;
    IF v_d IN (
      'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.com.br',
      'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'msn.com', 'aol.com'
    ) THEN
      RETURN 'dominio_publico';
    END IF;
  END LOOP;

  SELECT COALESCE(array_agg(dominio ORDER BY dominio), ARRAY[]::text[])
    INTO v_antigos
    FROM public.workspace_dominios_permitidos
   WHERE tenant_id = p_tenant;

  IF v_antigos IS DISTINCT FROM v_limpos THEN
    DELETE FROM public.workspace_dominios_permitidos WHERE tenant_id = p_tenant;
    FOREACH v_d IN ARRAY v_limpos LOOP
      INSERT INTO public.workspace_dominios_permitidos (tenant_id, dominio, adicionado_por)
      VALUES (p_tenant, v_d, p_ator);
    END LOOP;
    IF cardinality(v_limpos) > 0 THEN
      v_detalhe := left(array_to_string(ARRAY(SELECT '@' || x FROM unnest(v_limpos) AS x), ', '), 240);
    END IF;
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, detalhe)
    VALUES (p_tenant, 'seguranca_dominios', p_ator, v_detalhe);
  END IF;
  RETURN 'ok';
END
$$;
REVOKE ALL ON FUNCTION nod_definir_dominios_workspace(uuid, uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_definir_dominios_workspace(uuid, uuid, text[]) TO nod_app;

-- Atualiza políticas de segurança e allowlist de apps (dono e admin), auditando apenas o que mudou.
-- Parâmetros nulos preservam o valor atual. Códigos: ok | nao_encontrado | nao_permitido | entrada_invalida.
CREATE FUNCTION nod_definir_seguranca_workspace(
  p_tenant uuid,
  p_ator uuid,
  p_criacao_bots text,
  p_link_aprovacao boolean,
  p_proativas boolean,
  p_apps_restrito boolean,
  p_apps text[]
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_t public.tenants%ROWTYPE;
  v_papel text;
  v_criacao text;
  v_link boolean;
  v_proat boolean;
  v_apps_restrito boolean;
  v_apps_novos text[];
  v_apps_antigos text[];
  v_apps_efetivos text[];
  v_a text;
  v_mudou_apps_flag boolean;
  v_mudou_apps_lista boolean;
  v_detalhe_apps text;
BEGIN
  SELECT * INTO v_t FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'nao_encontrado'; END IF;
  SELECT papel INTO v_papel FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  IF v_papel IS NULL OR v_papel NOT IN ('dono', 'admin') THEN RETURN 'nao_permitido'; END IF;

  v_criacao := COALESCE(NULLIF(btrim(p_criacao_bots), ''), v_t.seg_criacao_bots);
  v_link := COALESCE(p_link_aprovacao, v_t.seg_link_aprovacao);
  v_proat := COALESCE(p_proativas, v_t.seg_proativas);
  v_apps_restrito := COALESCE(p_apps_restrito, v_t.seg_apps_restrito);

  IF v_criacao NOT IN ('todos', 'admins', 'desligado') THEN RETURN 'entrada_invalida'; END IF;
  IF v_t.pessoal AND v_link THEN RETURN 'entrada_invalida'; END IF;

  SELECT COALESCE(array_agg(app_slug ORDER BY app_slug), ARRAY[]::text[])
    INTO v_apps_antigos
    FROM public.workspace_apps_permitidos
   WHERE tenant_id = p_tenant;

  IF p_apps IS NOT NULL THEN
    SELECT COALESCE(array_agg(DISTINCT a ORDER BY a), ARRAY[]::text[])
      INTO v_apps_novos
      FROM (
        SELECT lower(btrim(x)) AS a
          FROM unnest(p_apps) AS x
         WHERE btrim(coalesce(x, '')) <> ''
      ) s;
    IF COALESCE(cardinality(v_apps_novos), 0) > 200 THEN RETURN 'entrada_invalida'; END IF;
    FOREACH v_a IN ARRAY v_apps_novos LOOP
      IF v_a !~ '^[a-z0-9_-]{1,64}(/[a-z0-9_-]{1,64})?$' OR position('--' IN v_a) > 0 THEN
        RETURN 'entrada_invalida';
      END IF;
    END LOOP;
  END IF;

  UPDATE public.tenants
     SET seg_criacao_bots = v_criacao,
         seg_link_aprovacao = v_link,
         seg_proativas = v_proat,
         seg_apps_restrito = v_apps_restrito
   WHERE id = p_tenant;

  IF p_apps IS NOT NULL AND v_apps_novos IS DISTINCT FROM v_apps_antigos THEN
    DELETE FROM public.workspace_apps_permitidos WHERE tenant_id = p_tenant;
    FOREACH v_a IN ARRAY v_apps_novos LOOP
      INSERT INTO public.workspace_apps_permitidos (tenant_id, app_slug, adicionado_por)
      VALUES (p_tenant, v_a, p_ator);
    END LOOP;
  END IF;

  IF v_link IS DISTINCT FROM v_t.seg_link_aprovacao THEN
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, detalhe)
    VALUES (p_tenant, 'seguranca_link_aprovacao', p_ator, CASE WHEN v_link THEN 'ligado' ELSE 'desligado' END);
  END IF;

  IF v_criacao IS DISTINCT FROM v_t.seg_criacao_bots THEN
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, detalhe)
    VALUES (p_tenant, 'seguranca_criacao_bots', p_ator, v_criacao);
  END IF;

  IF v_proat IS DISTINCT FROM v_t.seg_proativas THEN
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, detalhe)
    VALUES (p_tenant, 'seguranca_proativas', p_ator, CASE WHEN v_proat THEN 'ligado' ELSE 'desligado' END);
  END IF;

  v_mudou_apps_flag := (v_apps_restrito IS DISTINCT FROM v_t.seg_apps_restrito);
  v_mudou_apps_lista := (p_apps IS NOT NULL AND v_apps_novos IS DISTINCT FROM v_apps_antigos);
  v_apps_efetivos := CASE WHEN p_apps IS NOT NULL THEN v_apps_novos ELSE v_apps_antigos END;

  IF v_mudou_apps_flag OR (v_apps_restrito AND v_mudou_apps_lista) THEN
    IF v_apps_restrito THEN
      v_detalhe_apps := CASE
        WHEN COALESCE(cardinality(v_apps_efetivos), 0) = 0 THEN 'nenhum app'
        ELSE left(array_to_string(v_apps_efetivos, ', '), 240)
      END;
    END IF;
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, detalhe)
    VALUES (p_tenant, 'seguranca_apps', p_ator, v_detalhe_apps);
  END IF;

  RETURN 'ok';
END
$$;
REVOKE ALL ON FUNCTION nod_definir_seguranca_workspace(uuid, uuid, text, boolean, boolean, boolean, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_definir_seguranca_workspace(uuid, uuid, text, boolean, boolean, boolean, text[]) TO nod_app;

-- Registra pedido de entrada por link quando o workspace exige aprovação de admin.
-- Confere domínio permitido, duplicidade pendente, vencimento e limite do link.
CREATE FUNCTION nod_pedir_entrada_link(p_hash bytea, p_conta uuid, p_nome text, p_iniciais text)
RETURNS TABLE (o_status text, o_tenant_id uuid, o_pedido_id uuid, o_convite_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_c public.convites%ROWTYPE;
  v_email text;
  v_dom text;
  v_exige boolean;
  v_pessoa uuid;
  v_pedido uuid;
  v_nome text := btrim(coalesce(p_nome, ''));
  v_ini text := btrim(coalesce(p_iniciais, ''));
BEGIN
  SELECT * INTO v_c FROM public.convites WHERE token_hash = p_hash FOR UPDATE;
  IF NOT FOUND OR v_c.estado <> 'aberto' OR v_c.tipo <> 'link'
     OR NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v_c.tenant_id AND t.excluido_em IS NULL AND NOT t.pessoal) THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  SELECT c.email INTO v_email FROM public.contas c WHERE c.id = p_conta;
  IF v_email IS NULL THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  SELECT cp.pessoa_id INTO v_pessoa FROM public.conta_pessoas cp WHERE cp.conta_id = p_conta AND cp.tenant_id = v_c.tenant_id;
  IF FOUND THEN
    RETURN QUERY SELECT 'ja_membro'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;
  IF v_c.expira_em <= clock_timestamp() THEN
    RETURN QUERY SELECT 'vencido'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;
  IF v_c.usos >= v_c.limite THEN
    RETURN QUERY SELECT 'esgotado'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;
  IF length(v_nome) NOT BETWEEN 1 AND 80 OR length(v_ini) NOT BETWEEN 1 AND 3 THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  v_dom := lower(split_part(v_email, '@', 2));
  IF EXISTS (SELECT 1 FROM public.workspace_dominios_permitidos d WHERE d.tenant_id = v_c.tenant_id)
     AND NOT EXISTS (SELECT 1 FROM public.workspace_dominios_permitidos d WHERE d.tenant_id = v_c.tenant_id AND d.dominio = v_dom) THEN
    RETURN QUERY SELECT 'dominio_recusado'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;

  SELECT t.seg_link_aprovacao INTO v_exige FROM public.tenants t WHERE t.id = v_c.tenant_id;
  IF NOT COALESCE(v_exige, false) THEN
    RETURN QUERY SELECT 'nao_exige_aprovacao'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;

  UPDATE public.workspace_pedidos_link pl
     SET estado = 'encerrado',
         motivo_encerramento = CASE
           WHEN c.estado <> 'aberto' THEN 'invalido'
           WHEN c.expira_em <= clock_timestamp() THEN 'vencido'
           ELSE 'esgotado'
         END,
         resolvido_em = clock_timestamp()
    FROM public.convites c
   WHERE pl.convite_id = c.id
     AND pl.tenant_id = v_c.tenant_id
     AND pl.conta_id = p_conta
     AND pl.estado = 'pendente'
     AND (c.estado <> 'aberto' OR c.expira_em <= clock_timestamp() OR (c.tipo = 'link' AND c.usos >= c.limite));

  SELECT pl.id INTO v_pedido
    FROM public.workspace_pedidos_link pl
   WHERE pl.tenant_id = v_c.tenant_id AND pl.conta_id = p_conta AND pl.estado = 'pendente'
   LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'ja_pendente'::text, v_c.tenant_id, v_pedido, v_c.id;
    RETURN;
  END IF;

  INSERT INTO public.workspace_pedidos_link (tenant_id, convite_id, conta_id, email, nome, iniciais)
  VALUES (v_c.tenant_id, v_c.id, p_conta, v_email, v_nome, v_ini)
  RETURNING id INTO v_pedido;

  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, alvo_email, detalhe)
  VALUES (v_c.tenant_id, 'pedido_link_criado', NULL, v_c.criado_por, v_email, left(v_nome, 240));

  RETURN QUERY SELECT 'pendente'::text, v_c.tenant_id, v_pedido, v_c.id;
END
$$;
REVOKE ALL ON FUNCTION nod_pedir_entrada_link(bytea, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_pedir_entrada_link(bytea, uuid, text, text) TO nod_app;

-- Aprova ou recusa pedido pendente de entrada por link (apenas dono e admin).
-- Quando aprovado: confere domínio permitido, validade/limite do link, liga a conta ao workspace e audita.
CREATE FUNCTION nod_decidir_pedido_link(p_tenant uuid, p_ator uuid, p_pedido uuid, p_aprovar boolean)
RETURNS TABLE (o_status text, o_pessoa_id uuid, o_conta_id uuid, o_email text, o_nome text, o_papel text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_papel text;
  v_ped public.workspace_pedidos_link%ROWTYPE;
  v_c public.convites%ROWTYPE;
  v_email_conta text;
  v_dom text;
  v_pessoa uuid;
  v_novo boolean;
  v_motivo text;
  v_papel_membro text;
BEGIN
  PERFORM 1 FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL AND NOT pessoal FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  SELECT papel INTO v_papel FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  IF v_papel IS NULL OR v_papel NOT IN ('dono', 'admin') THEN
    RETURN QUERY SELECT 'nao_permitido'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::text, NULL::text;
    RETURN;
  END IF;

  SELECT * INTO v_ped FROM public.workspace_pedidos_link WHERE id = p_pedido AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  IF v_ped.estado <> 'pendente' THEN
    RETURN QUERY SELECT 'ja_resolvido'::text, NULL::uuid, v_ped.conta_id, v_ped.email, v_ped.nome, NULL::text;
    RETURN;
  END IF;

  IF NOT p_aprovar THEN
    UPDATE public.workspace_pedidos_link
       SET estado = 'recusado', resolvido_em = clock_timestamp(), resolvido_por = p_ator
     WHERE id = v_ped.id;
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_email, detalhe)
    VALUES (p_tenant, 'pedido_link_recusado', p_ator, v_ped.email, left(v_ped.nome, 240));
    RETURN QUERY SELECT 'ok'::text, NULL::uuid, v_ped.conta_id, v_ped.email, v_ped.nome, NULL::text;
    RETURN;
  END IF;

  SELECT c.email INTO v_email_conta FROM public.contas c WHERE c.id = v_ped.conta_id;
  IF v_email_conta IS NULL THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, v_ped.conta_id, v_ped.email, v_ped.nome, NULL::text;
    RETURN;
  END IF;

  SELECT cp.pessoa_id INTO v_pessoa
    FROM public.conta_pessoas cp
   WHERE cp.conta_id = v_ped.conta_id AND cp.tenant_id = p_tenant;
  IF FOUND THEN
    SELECT m.papel INTO v_papel_membro FROM public.membros m WHERE m.tenant_id = p_tenant AND m.pessoa_id = v_pessoa;
    UPDATE public.workspace_pedidos_link
       SET estado = 'aprovado', resolvido_em = clock_timestamp(), resolvido_por = p_ator
     WHERE id = v_ped.id;
    RETURN QUERY SELECT 'ja_membro'::text, v_pessoa, v_ped.conta_id, v_email_conta, v_ped.nome, v_papel_membro;
    RETURN;
  END IF;

  SELECT * INTO v_c FROM public.convites WHERE id = v_ped.convite_id AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND OR v_c.estado <> 'aberto' THEN
    v_motivo := 'invalido';
  ELSIF v_c.expira_em <= clock_timestamp() THEN
    v_motivo := 'vencido';
  ELSIF v_c.tipo = 'link' AND v_c.usos >= v_c.limite THEN
    v_motivo := 'esgotado';
  END IF;

  IF v_motivo IS NULL THEN
    v_dom := lower(split_part(v_email_conta, '@', 2));
    IF EXISTS (SELECT 1 FROM public.workspace_dominios_permitidos d WHERE d.tenant_id = p_tenant)
       AND NOT EXISTS (SELECT 1 FROM public.workspace_dominios_permitidos d WHERE d.tenant_id = p_tenant AND d.dominio = v_dom) THEN
      v_motivo := 'dominio_recusado';
    END IF;
  END IF;

  IF v_motivo IS NOT NULL THEN
    UPDATE public.workspace_pedidos_link
       SET estado = 'encerrado', motivo_encerramento = v_motivo, resolvido_em = clock_timestamp(), resolvido_por = p_ator
     WHERE id = v_ped.id;
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_email, detalhe)
    VALUES (p_tenant, 'pedido_link_encerrado', p_ator, v_email_conta, left(v_ped.nome || ' (' || v_motivo || ')', 240));
    RETURN QUERY SELECT v_motivo, NULL::uuid, v_ped.conta_id, v_email_conta, v_ped.nome, NULL::text;
    RETURN;
  END IF;

  SELECT l.o_pessoa_id, l.o_novo INTO v_pessoa, v_novo
    FROM public.nod_ligar_conta_ao_workspace(v_ped.conta_id, p_tenant, v_c.papel, v_ped.nome, v_ped.iniciais) l;

  UPDATE public.convites SET usos = usos + 1 WHERE id = v_c.id;
  UPDATE public.workspace_pedidos_link
     SET estado = 'aprovado', resolvido_em = clock_timestamp(), resolvido_por = p_ator
   WHERE id = v_ped.id;

  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, alvo_email, papel, detalhe)
  VALUES (p_tenant, 'pedido_link_aprovado', p_ator, v_pessoa, v_email_conta, v_c.papel, left(v_ped.nome, 240));
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel)
  VALUES (p_tenant, 'entrou', v_pessoa, v_c.criado_por, v_c.papel);

  RETURN QUERY SELECT 'ok'::text, v_pessoa, v_ped.conta_id, v_email_conta, v_ped.nome, v_c.papel;
END
$$;
REVOKE ALL ON FUNCTION nod_decidir_pedido_link(uuid, uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_decidir_pedido_link(uuid, uuid, uuid, boolean) TO nod_app;

-- ROLLBACK:
-- DROP FUNCTION IF EXISTS nod_decidir_pedido_link(uuid, uuid, uuid, boolean);
-- DROP FUNCTION IF EXISTS nod_pedir_entrada_link(bytea, uuid, text, text);
-- DROP FUNCTION IF EXISTS nod_definir_seguranca_workspace(uuid, uuid, text, boolean, boolean, boolean, text[]);
-- DROP FUNCTION IF EXISTS nod_definir_dominios_workspace(uuid, uuid, text[]);
-- DROP FUNCTION IF EXISTS nod_seguranca_workspace(uuid);
-- DROP TABLE IF EXISTS workspace_pedidos_link;
-- DROP TABLE IF EXISTS workspace_apps_permitidos;
-- DROP TABLE IF EXISTS workspace_dominios_permitidos;
-- ALTER TABLE eventos_workspace DROP CONSTRAINT IF EXISTS eventos_workspace_tipo;
-- ALTER TABLE eventos_workspace ADD CONSTRAINT eventos_workspace_tipo CHECK (tipo IN (
--   'criou', 'convidou', 'link_criado', 'link_desligado', 'convite_cancelado', 'convite_reenviado', 'entrou', 'recusou',
--   'papel', 'posse', 'removeu', 'saiu', 'renomeou', 'endereco', 'dominio_ligado', 'dominio_desligado', 'excluiu'
-- ));
-- ALTER TABLE eventos_workspace DROP CONSTRAINT IF EXISTS eventos_workspace_detalhe;
-- ALTER TABLE eventos_workspace DROP COLUMN IF EXISTS detalhe;
-- ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_seg_criacao_bots;
-- ALTER TABLE tenants DROP COLUMN IF EXISTS seg_apps_restrito;
-- ALTER TABLE tenants DROP COLUMN IF EXISTS seg_proativas;
-- ALTER TABLE tenants DROP COLUMN IF EXISTS seg_link_aprovacao;
-- ALTER TABLE tenants DROP COLUMN IF EXISTS seg_criacao_bots;
-- ALTER TYPE motivo_negacao RENAME TO motivo_negacao_0203;
-- CREATE TYPE motivo_negacao AS ENUM (
--   'capacidade_desligada', 'teto_canal', 'alcance_insuficiente', 'fora_do_catalogo', 'plano_ausente',
--   'plano_expirado', 'catalogo_vazio', 'conector_indisponivel', 'parada_ativa', 'args_invalidos',
--   'falha_tecnica', 'timeout_transporte'
-- );
-- DROP TYPE motivo_negacao_0203;
