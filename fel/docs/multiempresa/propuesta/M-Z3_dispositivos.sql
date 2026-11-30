-- M-Z3 · DISPOSITIVOS RECONOCIDOS y revocación de sesiones (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización). Requiere M-Z2. REVERSIBLE (reversion-M-Z3.sql).
-- Para qué: que un administrador NO tenga que pedir el código del correo en CADA ingreso desde un dispositivo ya verificado, y que las personas (y los administradores de su empresa) puedan REVOCAR dispositivos y sesiones.
-- Qué NO es: un sustituto de la autenticación. Un dispositivo reconocido solo permite al servidor OMITIR la verificación adicional del ingreso; JAMÁS cuenta como nivel reforzada ni aal2 (`fel__exigir_nivel` no lo mira): las operaciones sensibles siguen exigiendo
-- aal2 real o un código de correo reciente. Registrar un dispositivo exige, en el momento, aal2 real o una verificación reforzada vigente. Caduca (por omisión 90 días) y se revoca en cualquier momento.
-- Datos: solo la HUELLA SHA-256 (64 hex) de un identificador aleatorio que guarda el navegador; el valor nunca llega a la base. Sin IP ni agente de usuario; la etiqueta es un texto corto sin datos personales («Android · Chrome»).
-- Reutilizable por otros productos (HOTEL, POS, COLEGIOS, OPERACIONES, CORE): cada producto tiene SU proyecto de Supabase y aplica esta MISMA plantilla (mismos nombres de tabla y funciones, sin prefijo del producto); no hay tablas compartidas entre proyectos.
do $$ begin
  if to_regprocedure('public.fel__exigir_nivel(text)') is null or to_regprocedure('public.fel__reforzada()') is null then raise exception 'M-Z3 requiere M-Z2'; end if;
end $$;
insert into public.plataforma_parametros (clave, valor, descripcion) values
  ('auth_dispositivos_dias', 90, 'Días de vigencia de un dispositivo reconocido (de 1 a 365)'),
  ('auth_dispositivos_max',  5,  'Dispositivos reconocidos vigentes por persona (de 1 a 20)')
on conflict (clave) do nothing;
create table public.dispositivos_reconocidos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  empresa_id  uuid not null references public.empresas (id),
  huella      text not null check (huella ~ '^[0-9a-f]{64}$'),
  etiqueta    text check (etiqueta is null or (length(etiqueta) between 1 and 60 and etiqueta !~ '[<>@]')),
  creado_en   timestamptz not null default now(),
  ultimo_uso  timestamptz,
  caduca_en   timestamptz not null,
  revocado_en timestamptz,
  revocado_por uuid,
  unique (user_id, huella)
);
create index dispositivos_empresa_idx on public.dispositivos_reconocidos (empresa_id, user_id);
alter table public.dispositivos_reconocidos enable row level security;
revoke all on public.dispositivos_reconocidos from public, anon, authenticated;   -- solo las funciones DEFINER lo tocan; las políticas de abajo valen igual si algún día se abre una lectura
create policy dispositivos_propios on public.dispositivos_reconocidos for select to authenticated using (user_id = (select auth.uid()));
create policy dispositivos_empresa on public.dispositivos_reconocidos for select to authenticated using (public.fel_tiene_permiso(empresa_id, 'usuarios.gestionar'));
create policy sesion_viva on public.dispositivos_reconocidos as restrictive for select to authenticated using ((select public.fel__sesion_viva()));

-- ¿esta huella es de un dispositivo VIGENTE de la persona? (y apunta el uso, como mucho una vez por hora)
create or replace function api.dispositivo_comprobar(p_huella text) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); v_id uuid;
begin
  if v_u is null or not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  if p_huella is null or p_huella !~ '^[0-9a-f]{64}$' then return false; end if;
  select d.id into v_id from public.dispositivos_reconocidos d where d.user_id = v_u and d.huella = p_huella and d.revocado_en is null and d.caduca_en > now();
  if v_id is null then return false; end if;
  update public.dispositivos_reconocidos set ultimo_uso = now() where id = v_id and (ultimo_uso is null or ultimo_uso < now() - interval '1 hour');
  return true;
end $$;
-- registrar: SOLO tras aal2 real o verificación reforzada vigente (la que acaba de dar el código del correo)
create or replace function api.dispositivo_registrar(p_huella text, p_etiqueta text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; v_id uuid; v_dias int; v_max int;
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  if p_huella is null or p_huella !~ '^[0-9a-f]{64}$' then raise exception 'FEL_REGLA: huella de dispositivo no válida'; end if;
  if not (public.fel__aal2() or public.fel__reforzada()) then raise exception 'FEL_NO_AUTORIZADO: registrar un dispositivo exige una verificación reciente (código del correo o verificación en dos pasos)'; end if;
  v_dias := least(greatest(coalesce(public.fel__parametro('auth_dispositivos_dias'), 90), 1), 365)::int; v_max := least(greatest(coalesce(public.fel__parametro('auth_dispositivos_max'), 5), 1), 20)::int;
  if (select count(*) from public.dispositivos_reconocidos d where d.user_id = v_u and d.revocado_en is null and d.caduca_en > now() and d.huella <> p_huella) >= v_max then
    raise exception 'FEL_REGLA: ya tienes % dispositivos reconocidos; revoca alguno primero', v_max; end if;
  insert into public.dispositivos_reconocidos (user_id, empresa_id, huella, etiqueta, caduca_en) values (v_u, v_e, p_huella, nullif(btrim(p_etiqueta), ''), now() + make_interval(days => v_dias))
  on conflict (user_id, huella) do update set empresa_id = excluded.empresa_id, etiqueta = excluded.etiqueta, creado_en = now(), ultimo_uso = null, caduca_en = excluded.caduca_en, revocado_en = null, revocado_por = null
  returning id into v_id;
  perform public.fel_auditar(v_e, v_u, 'acceso.dispositivo_registrado', 'sesion', v_id::text, jsonb_build_object('motivo', 'verificacion_reciente'), 'acceso');
  return v_id;
end $$;
create or replace function api.dispositivos_listar() returns table (id uuid, etiqueta text, creado_en timestamptz, ultimo_uso timestamptz, caduca_en timestamptz, revocado_en timestamptz, vigente boolean) language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  return query select d.id, d.etiqueta, d.creado_en, d.ultimo_uso, d.caduca_en, d.revocado_en, (d.revocado_en is null and d.caduca_en > now()) from public.dispositivos_reconocidos d where d.user_id = auth.uid() order by d.creado_en desc;
end $$;
-- los de TODA la empresa: solo con `usuarios.gestionar` en la empresa de la sesión (la huella nunca sale)
create or replace function api.dispositivos_empresa_listar() returns table (id uuid, user_id uuid, nombre text, etiqueta text, creado_en timestamptz, ultimo_uso timestamptz, caduca_en timestamptz, revocado_en timestamptz, vigente boolean) language plpgsql stable security definer set search_path = '' as $$
declare v_e uuid;
begin
  select c.o_empresa into v_e from public.fel__ctx() c;
  if not public.fel_tiene_permiso(v_e, 'usuarios.gestionar') then raise exception 'FEL_NO_AUTORIZADO: sin permiso para ver los dispositivos de la empresa'; end if;
  return query select d.id, d.user_id, coalesce(nullif(pf.nombre, ''), 'sin nombre'), d.etiqueta, d.creado_en, d.ultimo_uso, d.caduca_en, d.revocado_en, (d.revocado_en is null and d.caduca_en > now())
    from public.dispositivos_reconocidos d left join public.perfiles pf on pf.user_id = d.user_id where d.empresa_id = v_e order by d.creado_en desc;
end $$;
-- revocar: la persona los SUYOS (en cualquier momento y con cualquier nivel: es una medida de protección); un administrador los de personas de SU empresa (nivel administrativo)
create or replace function api.dispositivo_revocar(p_id uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; d public.dispositivos_reconocidos;
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  select * into d from public.dispositivos_reconocidos x where x.id = p_id;
  if not found then raise exception 'FEL_NO_ENCONTRADO: ese dispositivo no existe'; end if;
  if d.user_id <> v_u then
    if d.empresa_id <> v_e or not public.fel_tiene_permiso(v_e, 'usuarios.gestionar') then raise exception 'FEL_NO_ENCONTRADO: ese dispositivo no existe'; end if;   -- ni confirma que existe
    perform public.fel__exigir_nivel('administrativa');
  end if;
  update public.dispositivos_reconocidos set revocado_en = coalesce(revocado_en, now()), revocado_por = coalesce(revocado_por, v_u) where id = p_id;
  perform public.fel_auditar(v_e, v_u, 'acceso.dispositivo_revocado', 'sesion', p_id::text, jsonb_build_object('motivo', case when d.user_id = v_u then 'propio' else 'administrador' end), 'acceso');
  return true;
end $$;
-- revocar TODAS las sesiones de una persona de la empresa (y, si se pide, sus dispositivos reconocidos). Solo si la cuenta pertenece a UNA sola empresa activa (la de quien revoca): con varias, lo decide la plataforma.
create or replace function api.sesiones_revocar(p_user uuid, p_dispositivos boolean default true) returns integer language plpgsql security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; n int;
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  if not public.fel_tiene_permiso(v_e, 'usuarios.gestionar') then raise exception 'FEL_NO_AUTORIZADO: sin permiso para gestionar usuarios'; end if;
  perform public.fel__exigir_nivel('administrativa');
  if p_user is null or not exists (select 1 from public.miembros m where m.user_id = p_user and m.empresa_id = v_e and m.activo) then raise exception 'FEL_NO_ENCONTRADO: esa persona no es miembro de la empresa'; end if;
  if exists (select 1 from public.miembros m where m.user_id = p_user and m.empresa_id <> v_e and m.activo) or public.fel_es_plataforma(p_user) then raise exception 'FEL_REGLA: esa cuenta pertenece a más de una empresa o a la plataforma: lo decide el administrador de la plataforma'; end if;
  delete from auth.sessions where user_id = p_user; get diagnostics n = row_count;   -- la sesión viva (M-L) deja de valer AL INSTANTE; los refresh tokens caen en cascada
  if coalesce(p_dispositivos, true) then update public.dispositivos_reconocidos set revocado_en = coalesce(revocado_en, now()), revocado_por = coalesce(revocado_por, v_u) where user_id = p_user and revocado_en is null; end if;
  perform public.fel_auditar(v_e, v_u, 'acceso.sesiones_revocadas', 'sesion', p_user::text, jsonb_build_object('motivo', 'administrador', 'estado', n::text), 'acceso');
  return n;
end $$;
revoke all on function api.dispositivo_comprobar(text), api.dispositivo_registrar(text, text), api.dispositivos_listar(), api.dispositivos_empresa_listar(), api.dispositivo_revocar(uuid), api.sesiones_revocar(uuid, boolean) from public, anon;
grant execute on function api.dispositivo_comprobar(text), api.dispositivo_registrar(text, text), api.dispositivos_listar(), api.dispositivos_empresa_listar(), api.dispositivo_revocar(uuid), api.sesiones_revocar(uuid, boolean) to authenticated;
