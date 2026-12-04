-- M-Z19 · CONTROL DE FACTURACIÓN (en vez de solo límite) y RECIBO certificable en Digifact TEST. PROPUESTA (local; se aplica a nexa-fel-test solo con autorización).
-- Decisión de Carlos (4-dic-2026): la cantidad asignada por CORE sirve para LLEVAR EL CONTROL (cuántos documentos se emiten y cuánto se pasan), NO bloquea ni avisa,
-- salvo que en CORE se elija «Bloquear al llegar» (bloquear_al_llegar = 1). Cuentan 1 cada documento certificado de cualquier tipo (factura, nota, recibo…) y 1 cada anulación.
-- (1) empresa_limites gana «bloquear» (por omisión false = solo control). Los valores ya recibidos quedan en solo control.
-- (2) fel__uso_mes: certificados + anulaciones del mes (hora de Guatemala), exceso sobre lo asignado y el modo. Las anulaciones NUNCA se bloquean (son obligación fiscal); solo cuentan.
-- (3) La guardia preparada → enviando y la verificación previa bloquean SOLO con bloquear = true.
-- (4) fel_sys_limites_aplicar acepta, además del número de siempre (= solo control), el objeto {"certificaciones_mes": n|null, "bloquear_al_llegar": 0|1} que manda CORE.
-- (5) RECI: certificacion_test = true (como la NCRE en la migración 31). Sigue exigiendo que la empresa lo habilite expresamente; las reglas del recibo de la migración 30 no cambian.
-- SECURITY DEFINER como en M-Z16 (misma justificación: tabla cerrada, cada función acotada a la empresa recibida, devuelve solo números). Aditiva e idempotente. Reversión: reversion-M-Z19.sql.
do $$ begin
  if to_regprocedure('public.fel__uso_mes(uuid)') is null or to_regclass('public.empresa_limites') is null then raise exception 'M-Z19 requiere M-Z16 (límite mensual)'; end if;
end $$;

alter table public.empresa_limites add column if not exists bloquear boolean not null default false;

create or replace function public.fel__uso_mes(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_desde bigint := public.fel__inicio_mes_gt_ms(); v_cert bigint; v_anul bigint := 0; v_lim integer; v_bloq boolean;
begin
  select count(*) into v_cert from public.digifact_operaciones o where o.empresa_id = p_empresa and o.estado in ('certificada', 'enviando', 'desconocida') and o.creada_ms >= v_desde;
  if to_regclass('public.digifact_anulaciones') is not null then   -- migración 32 (anulaciones de Digifact); sin ella no hay anulaciones que contar
    execute 'select count(*) from public.digifact_anulaciones a where a.empresa_id = $1 and a.estado in (''anulando'', ''anulada'', ''desconocida'') and a.creada_ms >= $2' into v_anul using p_empresa, v_desde;
  end if;
  select l.certificaciones_mes, l.bloquear into v_lim, v_bloq from public.empresa_limites l where l.empresa_id = p_empresa;
  return jsonb_build_object('usadas', v_cert + v_anul, 'certificados', v_cert, 'anulaciones', v_anul, 'limite', v_lim, 'definido', v_lim is not null,
    'bloquear', v_lim is not null and coalesce(v_bloq, false), 'exceso', case when v_lim is null then 0 else greatest(0, v_cert + v_anul - v_lim) end);
end $$;

create or replace function public.fel__limite_guardia() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_lim integer; v_bloq boolean; v_usadas bigint;
begin
  if not (old.estado = 'preparada' and new.estado = 'enviando') then return new; end if;
  select l.certificaciones_mes, l.bloquear into v_lim, v_bloq from public.empresa_limites l where l.empresa_id = new.empresa_id;
  if v_lim is null or not coalesce(v_bloq, false) then return new; end if;   -- solo control: nunca detiene
  perform pg_advisory_xact_lock(hashtextextended('fel_limite_mes:' || new.empresa_id::text, 0));   -- dos certificaciones a la vez de la misma empresa se cuentan una tras otra
  v_usadas := (public.fel__uso_mes(new.empresa_id) ->> 'usadas')::bigint;   -- esta operación aún está «preparada» en la tabla: no se cuenta a sí misma
  if v_usadas >= v_lim then
    raise exception 'FEL_LIMITE_MENSUAL: Tu empresa llegó al límite de % documentos de este mes. No se envió nada a Digifact. Para ampliarlo, contacta a NEXA.', v_lim using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function public.fel_sys_limite_verificar(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u jsonb := public.fel__uso_mes(p_empresa);
begin
  if (u ->> 'bloquear')::boolean and (u ->> 'usadas')::bigint >= (u ->> 'limite')::bigint then
    raise exception 'FEL_LIMITE_MENSUAL: Tu empresa llegó al límite de % documentos de este mes. No se envió nada a Digifact. Para ampliarlo, contacta a NEXA.', u ->> 'limite' using errcode = 'P0001';
  end if;
  return u;
end $$;

-- p_valor: número (cantidad asignada, solo control) | null (sin cantidad) | {"certificaciones_mes": número|null, "bloquear_al_llegar": 0|1}.
create or replace function public.fel_sys_limites_aplicar(p_core_empresa uuid, p_valor jsonb, p_origen text default 'core') returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_antes integer; v_bloq_antes boolean; v_existia boolean; v_nuevo integer; v_bloq boolean := false; v jsonb := p_valor; n numeric; b jsonb;
begin
  if p_origen is distinct from 'core' then raise exception 'FEL_REGLA: origen no válido'; end if;
  if not exists (select 1 from public.empresas where id = p_core_empresa) then return jsonb_build_object('existe', false); end if;
  if v is not null and jsonb_typeof(v) = 'object' then
    if exists (select 1 from jsonb_object_keys(v) k where k not in ('certificaciones_mes', 'bloquear_al_llegar')) then raise exception 'FEL_REGLA: límite no válido'; end if;
    b := v -> 'bloquear_al_llegar';
    if b is not null and jsonb_typeof(b) <> 'null' then
      if jsonb_typeof(b) <> 'number' or (b #>> '{}') not in ('0', '1') then raise exception 'FEL_REGLA: límite no válido'; end if;
      v_bloq := (b #>> '{}') = '1';
    end if;
    v := v -> 'certificaciones_mes';
  end if;
  if v is null or jsonb_typeof(v) = 'null' then v_nuevo := null;
  elsif jsonb_typeof(v) = 'number' then
    n := (v #>> '{}')::numeric;
    if n <> trunc(n) or n < 0 or n > 100000000 then raise exception 'FEL_REGLA: límite no válido'; end if;
    v_nuevo := n::integer;
  else raise exception 'FEL_REGLA: límite no válido'; end if;
  if v_nuevo is null then v_bloq := false; end if;   -- sin cantidad no hay nada que bloquear
  select certificaciones_mes, bloquear, true into v_antes, v_bloq_antes, v_existia from public.empresa_limites where empresa_id = p_core_empresa for update;
  if coalesce(v_existia, false) and v_antes is not distinct from v_nuevo and v_bloq_antes is not distinct from v_bloq then return jsonb_build_object('existe', true, 'cambio', false, 'limite', v_nuevo, 'bloquear', v_bloq); end if;
  if not coalesce(v_existia, false) and v_nuevo is null then return jsonb_build_object('existe', true, 'cambio', false, 'limite', null, 'bloquear', false); end if;
  if v_nuevo is null then delete from public.empresa_limites where empresa_id = p_core_empresa;
  else insert into public.empresa_limites (empresa_id, certificaciones_mes, bloquear, origen, actualizado_en) values (p_core_empresa, v_nuevo, v_bloq, 'core', now())
       on conflict (empresa_id) do update set certificaciones_mes = excluded.certificaciones_mes, bloquear = excluded.bloquear, origen = 'core', actualizado_en = now(); end if;
  perform public.fel_auditar(p_core_empresa, null, 'limite.aplicado', 'empresa_limites', p_core_empresa::text,
    jsonb_build_object('antes', v_antes, 'despues', v_nuevo, 'bloquear_antes', coalesce(v_bloq_antes, false), 'bloquear', v_bloq), 'core');
  return jsonb_build_object('existe', true, 'cambio', true, 'limite', v_nuevo, 'bloquear', v_bloq);
end $$;

-- (5) RECI certificable en Digifact TEST. El catálogo es inmutable para la aplicación; la migración apaga su protección solo dentro de esta transacción.
-- Sin la migración 31 (base en memoria de algunas pruebas) no hay certificación en TEST que habilitar: se omite.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fel_tipos_dte' and column_name = 'certificacion_test') then
    execute 'alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar';
    execute 'update public.fel_tipos_dte set certificacion_test = true where codigo = ''RECI'' and not certificacion_test';
    execute 'alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar';
  end if;
end $$;

-- privilegios: create or replace conserva los de M-Z16; se reafirman (internas → nadie).
do $$ declare f text; begin
  foreach f in array array['public.fel__uso_mes(uuid)', 'public.fel__limite_guardia()', 'public.fel_sys_limite_verificar(uuid)', 'public.fel_sys_limites_aplicar(uuid,jsonb,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
