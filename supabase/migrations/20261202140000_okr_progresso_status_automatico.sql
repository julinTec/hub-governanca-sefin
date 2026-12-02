-- OKRs: progresso e status automaticos a partir das acoes (02/12/2026)
--
-- Antes: update_kr_percentual() so contava acoes "Concluído" (acao em
-- andamento valia 0, e acoes canceladas pesavam no total), e o status do KR
-- e do objetivo nunca mudava sozinho.
--
-- Agora (mesma regra do Dashboard Gerencial):
--   progresso do KR = (concluidas + 0,5 x em andamento) / acoes validas x 100
--                     (acoes canceladas ficam fora da conta)
--   status do KR:
--     - todas as acoes validas concluidas  -> 'Concluído' (progresso 100%)
--     - estava 'Concluído' e alguma acao reabriu -> 'Em andamento'
--     - estava 'A iniciar' e alguma acao andou   -> 'Em andamento'
--     - KR cancelado nao e tocado
--   status do objetivo:
--     - todos os KRs ativos (nao cancelados) concluidos -> 'Concluído'
--     - estava 'Concluído' e algum KR ativo reabriu     -> 'Em andamento'
-- Vale para qualquer origem da mudanca (tela de OKRs, Acoes por Data,
-- importacao de planilha, MCP), porque roda no banco.

CREATE OR REPLACE FUNCTION public.okr_status_norm(s text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT lower(trim(translate(coalesce(s, ''),
    'ÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç',
    'AAAAEEIOOOUCaaaaeeiooouc')))
$$;

-- Recalcula o status do objetivo a partir dos KRs ativos.
CREATE OR REPLACE FUNCTION public.okr_recalcular_objetivo(p_objetivo_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  ativos integer;
  concluidos integer;
BEGIN
  IF p_objetivo_id IS NULL THEN
    RETURN;
  END IF;

  SELECT COUNT(*),
         COUNT(*) FILTER (WHERE public.okr_status_norm(status) = 'concluido')
    INTO ativos, concluidos
    FROM public.okr_key_results
   WHERE objetivo_id = p_objetivo_id
     AND cancelado_em IS NULL
     AND public.okr_status_norm(status) <> 'cancelado';

  IF ativos > 0 AND concluidos = ativos THEN
    UPDATE public.okr_objetivos
       SET status = 'Concluído'
     WHERE id = p_objetivo_id
       AND public.okr_status_norm(status) <> 'concluido';
  ELSE
    UPDATE public.okr_objetivos
       SET status = 'Em andamento'
     WHERE id = p_objetivo_id
       AND public.okr_status_norm(status) = 'concluido';
  END IF;
END;
$$;

-- Recalcula progresso e status do KR a partir das acoes.
CREATE OR REPLACE FUNCTION public.okr_recalcular_kr(p_kr_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  validas integer;
  concluidas integer;
  andamento integer;
  pct numeric;
  status_atual text;
  cancelado boolean;
BEGIN
  IF p_kr_id IS NULL THEN
    RETURN;
  END IF;

  SELECT public.okr_status_norm(status), (cancelado_em IS NOT NULL OR public.okr_status_norm(status) = 'cancelado')
    INTO status_atual, cancelado
    FROM public.okr_key_results
   WHERE id = p_kr_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COUNT(*) FILTER (WHERE public.okr_status_norm(status) <> 'cancelado'),
         COUNT(*) FILTER (WHERE public.okr_status_norm(status) = 'concluido'),
         COUNT(*) FILTER (WHERE public.okr_status_norm(status) = 'em andamento')
    INTO validas, concluidas, andamento
    FROM public.okr_acoes
   WHERE key_result_id = p_kr_id;

  pct := CASE WHEN validas > 0
              THEN round(((concluidas + andamento * 0.5) / validas::numeric) * 100, 2)
              ELSE 0 END;

  UPDATE public.okr_key_results
     SET percentual = pct
   WHERE id = p_kr_id
     AND percentual IS DISTINCT FROM pct;

  IF cancelado THEN
    RETURN;
  END IF;

  IF validas > 0 AND concluidas = validas THEN
    UPDATE public.okr_key_results
       SET status = 'Concluído'
     WHERE id = p_kr_id
       AND public.okr_status_norm(status) <> 'concluido';
  ELSIF status_atual = 'concluido' THEN
    UPDATE public.okr_key_results
       SET status = 'Em andamento'
     WHERE id = p_kr_id;
  ELSIF status_atual IN ('a iniciar', 'nao iniciado', '') AND (concluidas + andamento) > 0 THEN
    UPDATE public.okr_key_results
       SET status = 'Em andamento'
     WHERE id = p_kr_id;
  END IF;
END;
$$;

-- Gatilho das acoes: substitui o antigo update_kr_percentual().
CREATE OR REPLACE FUNCTION public.update_kr_percentual()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.okr_recalcular_kr(OLD.key_result_id);
    RETURN OLD;
  END IF;

  PERFORM public.okr_recalcular_kr(NEW.key_result_id);
  -- acao movida de um KR para outro: recalcula o antigo tambem
  IF TG_OP = 'UPDATE' AND OLD.key_result_id IS DISTINCT FROM NEW.key_result_id THEN
    PERFORM public.okr_recalcular_kr(OLD.key_result_id);
  END IF;
  RETURN NEW;
END;
$$;
-- o gatilho update_kr_percentual_on_acao_change (AFTER INSERT/UPDATE/DELETE
-- em okr_acoes) ja existe e passa a usar a funcao acima.

-- Gatilho dos KRs: mudanca de status (manual, automatica, cancelamento),
-- KR novo ou excluido -> recalcula o objetivo.
CREATE OR REPLACE FUNCTION public.okr_kr_status_objetivo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.okr_recalcular_objetivo(OLD.objetivo_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT'
     OR OLD.status IS DISTINCT FROM NEW.status
     OR OLD.cancelado_em IS DISTINCT FROM NEW.cancelado_em
     OR OLD.objetivo_id IS DISTINCT FROM NEW.objetivo_id THEN
    PERFORM public.okr_recalcular_objetivo(NEW.objetivo_id);
    IF TG_OP = 'UPDATE' AND OLD.objetivo_id IS DISTINCT FROM NEW.objetivo_id THEN
      PERFORM public.okr_recalcular_objetivo(OLD.objetivo_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS okr_kr_status_objetivo_trg ON public.okr_key_results;
CREATE TRIGGER okr_kr_status_objetivo_trg
  AFTER INSERT OR UPDATE OR DELETE ON public.okr_key_results
  FOR EACH ROW
  EXECUTE FUNCTION public.okr_kr_status_objetivo();

-- Recalcula tudo uma vez com a regra nova (KRs, e por tabela os objetivos).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM public.okr_key_results LOOP
    PERFORM public.okr_recalcular_kr(r.id);
  END LOOP;
  FOR r IN SELECT id FROM public.okr_objetivos LOOP
    PERFORM public.okr_recalcular_objetivo(r.id);
  END LOOP;
END;
$$;
