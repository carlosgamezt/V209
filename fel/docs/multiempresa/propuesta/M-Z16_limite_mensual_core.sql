-- M-Z16 · LÍMITE MENSUAL de documentos certificados por empresa, definido en NEXA CORE (C20) y obedecido aquí. PROPUESTA (local; se aplica a nexa-fel-test solo con autorización).
-- Decisión de Carlos (3-dic-2026): cuenta SOLO lo certificado, por mes calendario en hora de Guatemala; aviso al 80 % y bloqueo al 100 %, ANTES de enviar nada a Digifact.
-- (1) public.empresa_limites: el último valor recibido de CORE por empresa (fila ausente = sin límite; certificaciones_mes null = sin límite explícito). RLS activa y sin privilegios para nadie más que el dueño: solo se lee y escribe por las funciones de abajo.
-- (2) Guardia en la BASE (disparador sobre digifact_operaciones, preparada → enviando): con el límite alcanzado la operación NO pasa a «enviando», así que el motor no llama a Digifact, venga la petición de donde venga.
--     Cuentan las operaciones certificadas del mes y las que están en vuelo (enviando/desconocida), para que dos certificaciones a la vez no rebasen el tope. Las rechazadas y las no enviadas no cuentan.
-- (3) fel_sys_uso_mes / fel_sys_limite_verificar (la empresa llega YA verificada por el servidor, como las fel_sys_* de M-V1): uso para el aviso del 80 % y comprobación previa (mensaje claro sin consultar a Digifact).
-- (4) fel_sys_limites_aplicar: el trabajador de CORE copia el valor de CORE (evento limites_cambiados / suscripcion_cambiada / aprovisionamiento). Auditado con origen «core». Si CORE no responde, se conserva el último valor.
-- (5) public.core_eventos_cursor + fel_sys_cursor_core_leer/guardar: el trabajador lee los eventos de CORE desde su propio cursor (solo avanza).
-- SECURITY DEFINER justificado: la tabla no es legible por los roles de la aplicación; cada función se limita a la empresa recibida y devuelve solo números. Aditiva e idempotente. Reversión: reversion-M-Z16.sql.
do $$ begin
  if to_regclass('public.digifact_operaciones') is null or to_regprocedure('public.fel_auditar(uuid,uuid,text,text,text,jsonb,text)') is null then raise exception 'M-Z16 requiere la migración 29 (digifact_operaciones) y fel_auditar'; end if;
end $$;
create table if not exists public.empresa_limites (
  empresa_id uuid primary key references public.empresas (id),
  certificaciones_mes integer check (certificaciones_mes is null or certificaciones_mes >= 0),
  origen text not null default 'core' check (origen in ('core')),
  actualizado_en timestamptz not null default now()
);
alter table public.empresa_limites enable row level security;
revoke all on public.empresa_limites from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'revoke all on public.empresa_limites from service_role'; end if; end $$;

-- Inicio del mes calendario en hora de Guatemala (UTC−6, sin horario de verano) como milisegundos de época, la unidad de digifact_operaciones.creada_ms.
create or replace function public.fel__inicio_mes_gt_ms(p_ahora timestamptz default clock_timestamp()) returns bigint language sql stable set search_path = '' as $$
  select (extract(epoch from (date_trunc('month', p_ahora at time zone 'America/Guatemala') at time zone 'America/Guatemala')) * 1000)::bigint
$$;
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
drop trigger if exists digifact_op_limite_mensual on public.digifact_operaciones;
create trigger digifact_op_limite_mensual before update of estado on public.digifact_operaciones for each row execute function public.fel__limite_guardia();

-- servicios del sistema (empresa ya verificada por el servidor)
create or replace function public.fel_sys_uso_mes(p_empresa uuid) returns jsonb language sql stable security definer set search_path = '' as $$ select public.fel__uso_mes(p_empresa) $$;
create or replace function public.fel_sys_limite_verificar(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u jsonb := public.fel__uso_mes(p_empresa);
begin
  if (u ->> 'limite') is not null and (u ->> 'usadas')::bigint >= (u ->> 'limite')::bigint then
    raise exception 'FEL_LIMITE_MENSUAL: Tu empresa llegó al límite de % documentos certificados de este mes. No se envió nada a Digifact. Para ampliarlo, contacta a NEXA.', u ->> 'limite' using errcode = 'P0001';
  end if;
  return u;
end $$;
-- p_core_empresa (no «p_empresa»): así M-K nunca le genera un envoltorio de sesión; solo lo ejecuta el trabajador de CORE (nexa_sys). p_valor: número (tope) o null (sin límite). La fila desaparece con null: sin límite = sin fila (la ausencia nunca bloquea).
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

-- (5) Cursor de eventos de CORE del trabajador (el último evento ya procesado; CORE no guarda el de lectura para el módulo). Una sola fila por módulo; solo avanza.
create table if not exists public.core_eventos_cursor (modulo text primary key check (modulo = 'fel'), ultimo_id bigint not null default 0 check (ultimo_id >= 0), actualizado_en timestamptz not null default now());
alter table public.core_eventos_cursor enable row level security;
revoke all on public.core_eventos_cursor from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'revoke all on public.core_eventos_cursor from service_role'; end if; end $$;
create or replace function public.fel_sys_cursor_core_leer() returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select c.ultimo_id from public.core_eventos_cursor c where c.modulo = 'fel'), 0)
$$;
create or replace function public.fel_sys_cursor_core_guardar(p_hasta bigint) returns bigint language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  if p_hasta is null or p_hasta < 0 then raise exception 'FEL_REGLA: cursor no válido'; end if;
  insert into public.core_eventos_cursor (modulo, ultimo_id) values ('fel', p_hasta)
    on conflict (modulo) do update set ultimo_id = greatest(public.core_eventos_cursor.ultimo_id, excluded.ultimo_id), actualizado_en = now()
    returning ultimo_id into v;
  return v;
end $$;

-- privilegios: internas → nadie; fel_sys_* → service_role y nexa_sys (los servicios del sistema), como M-V1
do $$ declare f text; begin
  foreach f in array array['public.fel__inicio_mes_gt_ms(timestamptz)', 'public.fel__uso_mes(uuid)', 'public.fel__limite_guardia()', 'public.fel_sys_uso_mes(uuid)', 'public.fel_sys_limite_verificar(uuid)', 'public.fel_sys_limites_aplicar(uuid,jsonb,text)', 'public.fel_sys_cursor_core_leer()', 'public.fel_sys_cursor_core_guardar(bigint)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('revoke all on function %s from service_role', f); end if;
  end loop;
  foreach f in array array['public.fel_sys_uso_mes(uuid)', 'public.fel_sys_limite_verificar(uuid)', 'public.fel_sys_limites_aplicar(uuid,jsonb,text)', 'public.fel_sys_cursor_core_leer()', 'public.fel_sys_cursor_core_guardar(bigint)'] loop
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
    if exists (select 1 from pg_roles where rolname = 'nexa_sys') then execute format('grant execute on function %s to nexa_sys', f); end if;
  end loop;
end $$;
