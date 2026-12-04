-- Reversión de M-Z19: vuelve el límite mensual al comportamiento de M-Z16 (bloquea al llegar, solo certificadas) y RECI a «no certificable en TEST».
-- LAXA: CONSERVA la columna empresa_limites.bloquear (el modo elegido en CORE no se pierde; M-Z16 la ignora). Las funciones vuelven EXACTAMENTE a su texto de M-Z16.
do $$ begin if to_regclass('public.empresa_limites') is null then raise exception 'reversión de M-Z19: falta M-Z16'; end if; end $$;
create or replace function public.fel__uso_mes(p_empresa uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'usadas', (select count(*) from public.digifact_operaciones o where o.empresa_id = p_empresa and o.estado in ('certificada', 'enviando', 'desconocida') and o.creada_ms >= public.fel__inicio_mes_gt_ms()),
    'limite', (select l.certificaciones_mes from public.empresa_limites l where l.empresa_id = p_empresa),
    'definido', exists (select 1 from public.empresa_limites l where l.empresa_id = p_empresa and l.certificaciones_mes is not null))
$$;
create or replace function public.fel__limite_guardia() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_lim integer; v_usadas bigint;
begin
  if not (old.estado = 'preparada' and new.estado = 'enviando') then return new; end if;
  select l.certificaciones_mes into v_lim from public.empresa_limites l where l.empresa_id = new.empresa_id;
  if v_lim is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('fel_limite_mes:' || new.empresa_id::text, 0));   -- dos certificaciones a la vez de la misma empresa se cuentan una tras otra
  select count(*) into v_usadas from public.digifact_operaciones o where o.empresa_id = new.empresa_id and o.id <> new.id and o.estado in ('certificada', 'enviando', 'desconocida') and o.creada_ms >= public.fel__inicio_mes_gt_ms();
  if v_usadas >= v_lim then
    raise exception 'FEL_LIMITE_MENSUAL: Tu empresa llegó al límite de % documentos certificados de este mes. No se envió nada a Digifact. Para ampliarlo, contacta a NEXA.', v_lim using errcode = 'P0001';
  end if;
  return new;
end $$;
create or replace function public.fel_sys_limite_verificar(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u jsonb := public.fel__uso_mes(p_empresa);
begin
  if (u ->> 'limite') is not null and (u ->> 'usadas')::bigint >= (u ->> 'limite')::bigint then
    raise exception 'FEL_LIMITE_MENSUAL: Tu empresa llegó al límite de % documentos certificados de este mes. No se envió nada a Digifact. Para ampliarlo, contacta a NEXA.', u ->> 'limite' using errcode = 'P0001';
  end if;
  return u;
end $$;
create or replace function public.fel_sys_limites_aplicar(p_core_empresa uuid, p_valor jsonb, p_origen text default 'core') returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_antes integer; v_existia boolean; v_nuevo integer; n numeric;
begin
  if p_origen is distinct from 'core' then raise exception 'FEL_REGLA: origen no válido'; end if;
  if not exists (select 1 from public.empresas where id = p_core_empresa) then return jsonb_build_object('existe', false); end if;
  if p_valor is null or jsonb_typeof(p_valor) = 'null' then v_nuevo := null;
  elsif jsonb_typeof(p_valor) = 'number' then
    n := (p_valor #>> '{}')::numeric;
    if n <> trunc(n) or n < 0 or n > 100000000 then raise exception 'FEL_REGLA: límite no válido'; end if;
    v_nuevo := n::integer;
  else raise exception 'FEL_REGLA: límite no válido'; end if;
  select certificaciones_mes, true into v_antes, v_existia from public.empresa_limites where empresa_id = p_core_empresa for update;
  if coalesce(v_existia, false) and v_antes is not distinct from v_nuevo then return jsonb_build_object('existe', true, 'cambio', false, 'limite', v_nuevo); end if;
  if not coalesce(v_existia, false) and v_nuevo is null then return jsonb_build_object('existe', true, 'cambio', false, 'limite', null); end if;
  if v_nuevo is null then delete from public.empresa_limites where empresa_id = p_core_empresa;
  else insert into public.empresa_limites (empresa_id, certificaciones_mes, origen, actualizado_en) values (p_core_empresa, v_nuevo, 'core', now())
       on conflict (empresa_id) do update set certificaciones_mes = excluded.certificaciones_mes, origen = 'core', actualizado_en = now(); end if;
  perform public.fel_auditar(p_core_empresa, null, 'limite.aplicado', 'empresa_limites', p_core_empresa::text, jsonb_build_object('antes', v_antes, 'despues', v_nuevo), 'core');
  return jsonb_build_object('existe', true, 'cambio', true, 'limite', v_nuevo);
end $$;
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fel_tipos_dte' and column_name = 'certificacion_test') then
    execute 'alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar';
    execute 'update public.fel_tipos_dte set certificacion_test = false where codigo = ''RECI'' and certificacion_test and not certificacion_habilitada';
    execute 'alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar';
  end if;
end $$;
do $$ declare f text; begin
  foreach f in array array['public.fel__uso_mes(uuid)', 'public.fel__limite_guardia()', 'public.fel_sys_limite_verificar(uuid)', 'public.fel_sys_limites_aplicar(uuid,jsonb,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
