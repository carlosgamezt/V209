-- M-X2 · CONSENTIMIENTO DECLARADO en TEST para los destinatarios del correo de facturas (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización). ADITIVA: requiere M-X; va DESPUÉS de M-X y ANTES de M-I (M-I genera fel_ses_correo_*, M-K fel_ses_sys_*, M-N api.*).
-- Sustituye la necesidad de que un administrador cargue cada destinatario: en TEST, quien certifica (fiscal.certificar) DECLARA que el titular del correo aceptó recibir un documento de PRUEBA y queda registrado con vigencia (parámetro de la plataforma, 30 días por omisión).
-- Reutiliza la tabla de M-X (baja lógica): las filas dadas de alta por el administrador siguen valiendo sin vencimiento (compatibilidad); las filas de consentimiento llevan consentimiento_en/por, vence_en y la versión del texto aceptado.
-- La dirección se guarda EN CLARO (igual que M-X: Digifact la necesita completa para enviar y la regla compara el correo exacto; migrar a huella exigiría cambiar M-X y su lista administrable). Fuera de la tabla (auditoría, contadores, respuestas) solo viaja ENMASCARADA o como HUELLA SHA-256.
-- Topes de TEST (3 por destinatario y 20 por empresa al día, día de Guatemala) con contadores en `correo_test_solicitudes` (solo huella + máscara; sin RLS de lectura: ninguna persona la lee). En PRODUCCION nada de esto se consulta (lo decide la regla en el servidor).
-- Bajas: una dirección exacta dada de baja (Configuración → Quitar, con motivo opcional) queda BLOQUEADA aunque haya tenido consentimiento; solo una nueva confirmación explícita (reactivar) la levanta.
alter table public.correo_destinatarios_prueba add column if not exists consentimiento_en timestamptz;
alter table public.correo_destinatarios_prueba add column if not exists consentimiento_por uuid;
alter table public.correo_destinatarios_prueba add column if not exists vence_en timestamptz;
alter table public.correo_destinatarios_prueba add column if not exists texto_version text check (texto_version is null or length(texto_version) between 1 and 20);
alter table public.correo_destinatarios_prueba add column if not exists baja_motivo text check (baja_motivo is null or length(baja_motivo) <= 200);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'correo_dest_consentimiento_chk') then
    alter table public.correo_destinatarios_prueba add constraint correo_dest_consentimiento_chk check ((consentimiento_en is null) = (consentimiento_por is null) and (consentimiento_en is null) = (vence_en is null) and (consentimiento_en is null or (left(destinatario, 1) <> '@' and vence_en > consentimiento_en)));   -- el consentimiento es de UNA dirección exacta, nunca de un dominio
  end if;
end $$;
create table if not exists public.correo_test_solicitudes (
  id         uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id),
  huella     text not null check (huella ~ '^[0-9a-f]{64}$'),
  mascara    text not null check (length(mascara) between 5 and 120),
  estado     text not null default 'reservado' check (estado in ('reservado', 'aceptado', 'liberado')),   -- reservado: en curso · aceptado: la solicitud a Digifact salió · liberado: no salió (no cuenta)
  creado_en  timestamptz not null,
  cerrado_en timestamptz
);
create index if not exists correo_test_solicitudes_empresa_idx on public.correo_test_solicitudes (empresa_id, creado_en);
create index if not exists correo_test_solicitudes_huella_idx on public.correo_test_solicitudes (empresa_id, huella, creado_en);
alter table public.correo_test_solicitudes enable row level security;
revoke all on public.correo_test_solicitudes from public, anon, authenticated;   -- sin políticas: solo las funciones DEFINER la tocan

-- ============================================================ SISTEMA (solo nexa_sys): la empresa llega ya verificada
-- Estado de una dirección en TEST: permitido (lista del administrador o consentimiento vigente) | vencido | baja | consentimiento_requerido.
create or replace function public.fel_sys_correo_test_estado(p_empresa uuid, p_correo text, p_ahora timestamptz) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_c text := lower(btrim(coalesce(p_correo, ''))); v_r public.correo_destinatarios_prueba;
begin
  select * into v_r from public.correo_destinatarios_prueba where empresa_id = p_empresa and destinatario = v_c and activo;
  if found then
    if v_r.consentimiento_en is null then return jsonb_build_object('estado', 'permitido', 'origen', 'lista'); end if;
    if v_r.vence_en > p_ahora then return jsonb_build_object('estado', 'permitido', 'origen', 'consentimiento', 'vence_en', v_r.vence_en); end if;
    return jsonb_build_object('estado', 'vencido', 'vencio_en', v_r.vence_en);
  end if;
  if exists (select 1 from public.correo_destinatarios_prueba where empresa_id = p_empresa and destinatario = v_c and not activo) then return jsonb_build_object('estado', 'baja'); end if;   -- la baja manda sobre un dominio autorizado
  if exists (select 1 from public.correo_destinatarios_prueba d where d.empresa_id = p_empresa and d.activo and left(d.destinatario, 1) = '@' and d.destinatario = substr(v_c, position('@' in v_c)) and position('@' in v_c) > 1) then return jsonb_build_object('estado', 'permitido', 'origen', 'lista'); end if;
  return jsonb_build_object('estado', 'consentimiento_requerido');
end $$;
-- Reserva ATÓMICA de una solicitud de correo en TEST (tope por destinatario y por empresa en el día de Guatemala que empieza en p_desde). Una empresa a la vez: las simultáneas no rebasan el tope.
create or replace function public.fel_sys_correo_test_reservar(p_empresa uuid, p_correo text, p_ahora timestamptz, p_desde timestamptz, p_tope_dest integer, p_tope_emp integer) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c text := lower(btrim(coalesce(p_correo, ''))); v_h text; v_nd integer; v_ne integer; v_id uuid;
begin
  if v_c = '' or p_tope_dest < 1 or p_tope_emp < 1 then raise exception 'FEL_REGLA: parámetros no válidos'; end if;
  perform pg_advisory_xact_lock(hashtextextended('correo_test:' || p_empresa::text, 0));
  v_h := encode(sha256(convert_to(v_c, 'UTF8')), 'hex');
  select count(*) filter (where huella = v_h), count(*) into v_nd, v_ne from public.correo_test_solicitudes where empresa_id = p_empresa and estado in ('reservado', 'aceptado') and creado_en >= p_desde;
  if v_nd >= p_tope_dest then return jsonb_build_object('ok', false, 'motivo', 'tope_destinatario_dia', 'usado', v_nd, 'tope', p_tope_dest); end if;
  if v_ne >= p_tope_emp then return jsonb_build_object('ok', false, 'motivo', 'tope_empresa_dia', 'usado', v_ne, 'tope', p_tope_emp); end if;
  insert into public.correo_test_solicitudes (empresa_id, huella, mascara, creado_en) values (p_empresa, v_h, left(v_c, 1) || '***' || substr(v_c, position('@' in v_c)), p_ahora) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'huella', v_h);
end $$;
create or replace function public.fel_sys_correo_test_cerrar(p_empresa uuid, p_id uuid, p_estado text, p_ahora timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_estado not in ('aceptado', 'liberado') then raise exception 'FEL_REGLA: estado no válido'; end if;
  update public.correo_test_solicitudes set estado = p_estado, cerrado_en = p_ahora where id = p_id and empresa_id = p_empresa and estado = 'reservado';   -- la empresa filtra; solo se cierra lo reservado
  return jsonb_build_object('ok', found);
end $$;
revoke all on function public.fel_sys_correo_test_estado(uuid, text, timestamptz), public.fel_sys_correo_test_reservar(uuid, text, timestamptz, timestamptz, integer, integer), public.fel_sys_correo_test_cerrar(uuid, uuid, text, timestamptz) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then
    grant execute on function public.fel_sys_correo_test_estado(uuid, text, timestamptz), public.fel_sys_correo_test_reservar(uuid, text, timestamptz, timestamptz, integer, integer), public.fel_sys_correo_test_cerrar(uuid, uuid, text, timestamptz) to nexa_sys;
  end if;
end $$;

-- ============================================================ PERSONA (permiso verificado dentro; empresa de la sesión vía M-I/M-N)
-- Consentimiento declarado: cualquier persona con fiscal.certificar (la misma que certifica con correo), sin administrador.
create or replace function public.fel_op_correo_consentir(p_actor uuid, p_empresa uuid, p_destinatario text, p_ahora timestamptz, p_vigencia_dias integer, p_texto_version text, p_reactivar boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_d text := lower(btrim(coalesce(p_destinatario, ''))); v_r public.correo_destinatarios_prueba; v_id uuid; v_baja boolean; v_vence timestamptz; v_h text;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'fiscal.certificar');
  if v_d = '' or length(v_d) > 50 or v_d !~ '^[^[:space:][:cntrl:]@<>,;''"()\[\]\\]{1,40}@[a-z0-9.-]{1,40}\.[a-z]{2,10}$' or v_d ~ '\.\.' or v_d ~ '[^!-~]' then raise exception 'FEL_REGLA: escribe un correo válido (hasta 50 caracteres)'; end if;
  if p_vigencia_dias is null or p_vigencia_dias not between 1 and 365 then raise exception 'FEL_REGLA: vigencia no válida'; end if;
  if p_texto_version is null or p_texto_version !~ '^[A-Za-z0-9._-]{1,20}$' or p_ahora is null then raise exception 'FEL_REGLA: datos del consentimiento no válidos'; end if;
  perform pg_advisory_xact_lock(hashtextextended('correo_dest_prueba:' || p_empresa::text, 0));
  v_h := encode(sha256(convert_to(v_d, 'UTF8')), 'hex'); v_vence := p_ahora + make_interval(days => p_vigencia_dias);
  select * into v_r from public.correo_destinatarios_prueba where empresa_id = p_empresa and destinatario = v_d and activo for update;
  if found then
    if v_r.consentimiento_en is null then return jsonb_build_object('ok', true, 'estado', 'lista', 'vence_en', null); end if;   -- ya autorizado por el administrador: no se convierte en uno que vence
    update public.correo_destinatarios_prueba set consentimiento_en = p_ahora, consentimiento_por = p_actor, vence_en = v_vence, texto_version = p_texto_version where id = v_r.id; v_id := v_r.id; v_baja := false;
  else
    v_baja := exists (select 1 from public.correo_destinatarios_prueba where empresa_id = p_empresa and destinatario = v_d and not activo);
    if v_baja and p_reactivar is not true then return jsonb_build_object('ok', false, 'motivo', 'baja'); end if;   -- dada de baja: solo una confirmación explícita posterior la levanta
    if (select count(*) from public.correo_destinatarios_prueba where empresa_id = p_empresa and activo and consentimiento_en is not null) >= 500 then raise exception 'FEL_REGLA: demasiados consentimientos vigentes en la empresa (500)'; end if;
    insert into public.correo_destinatarios_prueba (empresa_id, destinatario, agregado_por, agregado_en, consentimiento_en, consentimiento_por, vence_en, texto_version) values (p_empresa, v_d, p_actor, p_ahora, p_ahora, p_actor, v_vence, p_texto_version) returning id into v_id;
  end if;
  perform public.fel_auditar(p_empresa, p_actor, 'correo.consentimiento_registrado', 'correo_destinatario_prueba', v_id::text, jsonb_build_object('huella', v_h, 'destinatario', left(v_d, 1) || '***' || substr(v_d, position('@' in v_d)), 'texto_version', p_texto_version, 'vigencia_dias', p_vigencia_dias, 'reactivado', v_baja));
  return jsonb_build_object('ok', true, 'estado', 'vigente', 'vence_en', v_vence, 'reactivado', v_baja);
end $$;
-- Baja (supresión) con motivo opcional: el administrador de la lista. La dirección queda bloqueada en TEST aunque haya tenido consentimiento.
create or replace function public.fel_op_correo_destinatario_baja(p_actor uuid, p_empresa uuid, p_id uuid, p_motivo text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_d text; v_m text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  if v_m is not null and (length(v_m) > 200 or v_m ~ '[[:cntrl:]]') then raise exception 'FEL_REGLA: el motivo admite hasta 200 caracteres sin saltos de línea'; end if;
  update public.correo_destinatarios_prueba set activo = false, baja_por = p_actor, baja_en = now(), baja_motivo = v_m where id = p_id and empresa_id = p_empresa and activo returning destinatario into v_d;   -- la empresa filtra: no se toca la de otra
  if v_d is null then raise exception 'FEL_NO_ENCONTRADO: destinatario no encontrado'; end if;
  perform public.fel_auditar(p_empresa, p_actor, 'correo.destinatario_prueba_baja', 'correo_destinatario_prueba', p_id::text, jsonb_build_object('tipo', case when left(v_d, 1) = '@' then 'dominio' else 'correo' end, 'destinatario', case when left(v_d, 1) = '@' then v_d else left(v_d, 1) || '***' || substr(v_d, position('@' in v_d)) end, 'huella', case when left(v_d, 1) = '@' then null else encode(sha256(convert_to(v_d, 'UTF8')), 'hex') end, 'con_motivo', v_m is not null));
  return jsonb_build_object('ok', true);
end $$;
-- Las dos funciones de M-X que cambian (misma firma): la lista muestra también cuándo consintió y cuándo vence; el tope de 50 cuenta SOLO las altas del administrador (los consentimientos no lo agotan).
create or replace function public.fel_op_correo_destinatarios_listar(p_actor uuid, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  return jsonb_build_object('maximo', 50, 'destinatarios', coalesce((select jsonb_agg(to_jsonb(t) order by t.agregado_en desc, t.id) from (
    select d.id, d.destinatario, d.agregado_en, d.consentimiento_en, d.vence_en, coalesce((select p.nombre from public.perfiles p where p.user_id = d.agregado_por), (select u.email::text from auth.users u where u.id = d.agregado_por)) as agregado_por_nombre from public.correo_destinatarios_prueba d where d.empresa_id = p_empresa and d.activo) t), '[]'::jsonb));   -- el nombre de la persona o, si aún no tiene perfil, su correo de acceso (lo ve solo quien administra la lista)
end $$;
create or replace function public.fel_op_correo_destinatario_agregar(p_actor uuid, p_empresa uuid, p_destinatario text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_d text := lower(btrim(coalesce(p_destinatario, ''))); v_id uuid;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  if v_d = '' or length(v_d) > 254 or not (v_d ~ '^[^[:space:][:cntrl:]@<>,;''"()\[\]\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$' or v_d ~ '^@[a-z0-9.-]{1,190}\.[a-z]{2,24}$') or v_d ~ '\.\.' then raise exception 'FEL_REGLA: escribe un correo válido o un dominio con @ (por ejemplo @empresa.com)'; end if;
  perform pg_advisory_xact_lock(hashtextextended('correo_dest_prueba:' || p_empresa::text, 0));   -- el tope de 50 no se rebasa con altas simultáneas
  if exists (select 1 from public.correo_destinatarios_prueba where empresa_id = p_empresa and activo and destinatario = v_d) then raise exception 'FEL_REGLA: ese destinatario ya está en la lista'; end if;
  if (select count(*) from public.correo_destinatarios_prueba where empresa_id = p_empresa and activo and consentimiento_en is null) >= 50 then raise exception 'FEL_REGLA: la lista admite hasta 50 destinatarios de prueba: quita alguno antes de agregar otro'; end if;
  insert into public.correo_destinatarios_prueba (empresa_id, destinatario, agregado_por) values (p_empresa, v_d, p_actor) returning id into v_id;
  perform public.fel_auditar(p_empresa, p_actor, 'correo.destinatario_prueba_agregado', 'correo_destinatario_prueba', v_id::text, jsonb_build_object('tipo', case when left(v_d, 1) = '@' then 'dominio' else 'correo' end, 'destinatario', case when left(v_d, 1) = '@' then v_d else left(v_d, 1) || '***' || substr(v_d, position('@' in v_d)) end));
  return jsonb_build_object('id', v_id);
end $$;
revoke all on function public.fel_op_correo_consentir(uuid, uuid, text, timestamptz, integer, text, boolean), public.fel_op_correo_destinatario_baja(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fel_op_correo_consentir(uuid, uuid, text, timestamptz, integer, text, boolean), public.fel_op_correo_destinatario_baja(uuid, uuid, uuid, text) to service_role;
-- NOTA para M-N: agregar 'correo_consentir' y 'correo_destinatario_baja' a su lista v_aal2 (operaciones que escriben: exigen MFA real, como certificar).
