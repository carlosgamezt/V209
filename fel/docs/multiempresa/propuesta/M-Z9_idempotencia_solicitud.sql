-- M-Z9 · IDEMPOTENCIA PERSISTENTE de «Guardar y certificar» (POST /api/documentos/guardar-certificar). PROPUESTA aplicada solo a nexa-fel-test.
-- Problema: la protección contra repeticiones vivía en la MEMORIA de una instancia de la función; otra instancia, un reinicio o dos solicitudes simultáneas podían crear OTRO documento (y certificarlo).
-- Solución mínima y aditiva: dos columnas nulas en `documentos` (identificador de la solicitud y huella SHA-256 de su contenido), un índice ÚNICO parcial por empresa y UNA función nueva `fel_op_documento_guardar_solicitud`
-- que, en una sola transacción, devuelve el documento ya creado por esa solicitud (marcado «repetida») o crea el borrador con la función de siempre. La función de siempre NO cambia (compatibilidad con los endpoints anteriores).
--   · mismo identificador + mismo contenido → el mismo documento (sin crear otro);  · mismo identificador + contenido distinto → FEL_CONFLICTO;  · otra persona → FEL_NO_AUTORIZADO;
--   · dos solicitudes simultáneas: el índice único serializa; la perdedora recupera el documento de la ganadora (su inserción se revierte, no consume número de borrador).
-- Si el receptor es nuevo, la función lo busca o lo crea en esa misma transacción (con el permiso clientes.escribir de siempre): una repetición no lo vuelve a crear.
-- Seguridad: SECURITY DEFINER con search_path vacío; solo EXECUTE para el envoltorio de sesión `fel_ses_documento_guardar_solicitud` (mismo patrón de M-I: actor y empresa salen de la sesión validada); la interna no se concede a nadie.
-- Sin cambios de RLS, políticas ni tablas nuevas. Reversión: reversion-M-Z9.sql (retira la función y su envoltorio; CONSERVA las columnas y los identificadores ya registrados).
do $$ begin
  if to_regclass('public.documentos') is null or to_regprocedure('public.fel_op_documento_guardar(uuid,uuid,uuid,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,integer)') is null then raise exception 'M-Z9 requiere las migraciones base de documentos'; end if;
end $$;
alter table public.documentos add column if not exists solicitud_id uuid;
alter table public.documentos add column if not exists solicitud_huella text;
create unique index if not exists documentos_solicitud_uk on public.documentos (empresa_id, solicitud_id) where solicitud_id is not null;

create or replace function public.fel_op_documento_guardar_solicitud(
  p_actor uuid, p_empresa uuid, p_solicitud uuid, p_huella text, p_cliente uuid, p_fecha date, p_observaciones text, p_lineas jsonb,
  p_subtotal numeric, p_descuento_total numeric, p_base numeric, p_calculo jsonb, p_cliente_tipo text default null, p_cliente_numero text default null, p_cliente_nombre text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.documentos; v_cli uuid := p_cliente; v_tipo text; v_num text;
begin
  if p_solicitud is null or p_huella is null or p_huella !~ '^[0-9a-f]{64}$' then raise exception 'FEL_REGLA: la solicitud no es válida'; end if;
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'borradores.crear');
  select * into v from public.documentos where empresa_id = p_empresa and solicitud_id = p_solicitud;
  if not found then
    begin   -- subtransacción: si pierde la carrera, TODO lo suyo (documento, líneas, número de borrador, auditoría) se revierte
      if v_cli is null and p_cliente_tipo is not null then   -- receptor NUEVO: se busca o se crea AQUÍ, en la misma transacción que el documento (una repetición no vuelve a crearlo)
        v_tipo := upper(btrim(p_cliente_tipo)); v_num := case when v_tipo = 'CF' then 'CF' else upper(btrim(p_cliente_numero)) end;
        select id into v_cli from public.clientes where empresa_id = p_empresa and tipo_identificacion = v_tipo and numero_identificacion = v_num and (v_tipo <> 'CF' or nombre = btrim(p_cliente_nombre)) limit 1;
        if v_cli is null then v_cli := (public.fel_op_cliente_guardar(p_actor, p_empresa, null, v_tipo, v_num, p_cliente_nombre, null, null, null, null)).id; end if;
      end if;
      v := public.fel_op_documento_guardar(p_actor, p_empresa, null, v_cli, p_fecha, p_observaciones, p_lineas, p_subtotal, p_descuento_total, p_base, p_calculo, null);
      update public.documentos set solicitud_id = p_solicitud, solicitud_huella = p_huella where id = v.id and empresa_id = p_empresa returning * into v;
      return jsonb_build_object('repetida', false, 'documento', to_jsonb(v));
    exception when unique_violation then
      select * into v from public.documentos where empresa_id = p_empresa and solicitud_id = p_solicitud;
      if not found then raise; end if;
    end;
  end if;
  if v.creado_por is distinct from p_actor then raise exception 'FEL_NO_AUTORIZADO: la solicitud pertenece a otra persona'; end if;
  if v.solicitud_huella is distinct from p_huella then raise exception 'FEL_CONFLICTO: el identificador de la solicitud ya se usó con otro contenido'; end if;
  return jsonb_build_object('repetida', true, 'documento', to_jsonb(v));
end $$;
do $$ declare r record; begin
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fel_op_documento_guardar_solicitud' loop
    execute format('revoke all on function %s from public', r.f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', r.f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', r.f); end if;
  end loop;
end $$;

-- Envoltorio de sesión (patrón de M-I): fel_ses_documento_guardar_solicitud(p_sesion, …). Solo si existe la identidad de sesión (en la cadena y en nexa-fel-test sí; en una base mínima de pruebas locales se omite).
do $$ declare v_args text; v_call text; r record; i int; w text := 'fel_ses_documento_guardar_solicitud'; begin
  if to_regprocedure('public.fel__sesion_empresa(text)') is null then raise notice 'M-Z9: sin fel__sesion_empresa; envoltorio omitido'; return; end if;
  select p.oid, p.proargnames, pg_get_function_arguments(p.oid) as args into r from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fel_op_documento_guardar_solicitud';
  v_args := regexp_replace(r.args, '^p_actor uuid, p_empresa uuid(, )?', ''); v_call := 'p_actor := u, p_empresa := e';
  for i in 3 .. array_length(r.proargnames, 1) loop v_call := v_call || format(', %I := %I', r.proargnames[i], r.proargnames[i]); end loop;
  execute format($fn$create or replace function public.%I(p_sesion text, %s) returns jsonb language plpgsql security definer set search_path = '' as $body$
    declare u uuid; e uuid;
    begin select o_user, o_empresa into u, e from public.fel__sesion_empresa(p_sesion); return public.fel_op_documento_guardar_solicitud(%s); end $body$ $fn$, w, v_args, v_call);
  execute format('revoke all on function public.%I(%s) from public', w, (select pg_get_function_identity_arguments(o.oid) from pg_proc o where o.proname = w and o.pronamespace = 'public'::regnamespace));
  if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function public.%I(%s) from anon', w, (select pg_get_function_identity_arguments(o.oid) from pg_proc o where o.proname = w and o.pronamespace = 'public'::regnamespace)); end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function public.%I(%s) from authenticated', w, (select pg_get_function_identity_arguments(o.oid) from pg_proc o where o.proname = w and o.pronamespace = 'public'::regnamespace)); end if;
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then execute format('grant execute on function public.%I(%s) to nexa_app', w, (select pg_get_function_identity_arguments(o.oid) from pg_proc o where o.proname = w and o.pronamespace = 'public'::regnamespace)); end if;
end $$;
