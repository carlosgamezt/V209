-- M-Z · Logotipo por empresa (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización).
-- UNA fila por empresa (`empresa_logotipo`) con el binario, su SHA-256 y una versión: no hay copias ni historial de binarios (el rastro de quién subió/quitó qué queda en la auditoría, sin el contenido).
-- El logotipo se usa en la pantalla (vista previa del documento, Configuración) y en el correo de la factura (imagen en línea con CID, leída de aquí una sola vez por hash; ver src/correo/servicio.ts).
-- Orden en la cadena completa: DESPUÉS de M-X y ANTES de M-A/M-I (M-I genera `fel_ses_logotipo_*`, M-K `fel_ses_sys_logotipo_*` y M-N `api.logotipo_*` a partir de lo que aquí se crea). Sin dependencias de Supabase Auth (como M-X): se carga igual en PGlite.
-- Aditiva, idempotente (create if not exists / create or replace), RLS por empresa, funciones SECURITY DEFINER con search_path vacío y privilegios explícitos:
--   · `fel_op_logotipo_*` (PERSONA: p_actor/p_empresa; permiso verificado DENTRO de la función): solo service_role aquí; M-I les genera `fel_ses_logotipo_*` (identidad de sesión) y M-N `api.logotipo_*` (aal2 en `guardar` y `quitar`: ver nota al final).
--   · `fel_sys_logotipo_*` (SISTEMA: la empresa llega ya verificada): solo nexa_sys; M-K les genera los envoltorios `fel_ses_sys_logotipo_*` (solo nexa_app).
-- Seguridad del archivo (defensa en profundidad): el SERVIDOR valida y LIMPIA la imagen (src/logotipo.ts: firma binaria, estructura, sin metadatos, sin datos añadidos, sin SVG) y aquí la base vuelve a exigir lo esencial
-- aunque quien llame sea una conexión comprometida: tipo permitido (png/jpeg/webp), firma binaria, tamaño ≤ 256 KB, dimensiones, hash coincidente y ausencia de marcado activo (<script, <svg, <html, <iframe, <object, <embed, <?xml, <!doctype, javascript:).
-- Permiso NUEVO (los existentes no cambian): `empresa.logotipo` → propietario y administrador. Leer el logotipo exige `empresa.ver` (todos los roles). Plataforma accede por el acceso excepcional existente (M-C).

insert into public.permisos_catalogo (codigo, descripcion) values
  ('empresa.logotipo', 'Subir, reemplazar y quitar el logotipo de la empresa')
on conflict (codigo) do nothing;
insert into public.rol_permisos (rol, permiso)
select r.rol, 'empresa.logotipo' from (values ('propietario'), ('administrador')) r(rol)
on conflict do nothing;

-- ¿Es un logotipo aceptable? (se usa en la restricción de la tabla Y en la función: una sola definición). Inmutable: solo mira los bytes y los datos declarados.
create or replace function public.fel_logotipo_valido(p_mime text, p_contenido bytea, p_ancho integer, p_alto integer) returns boolean language sql immutable set search_path = '' as $$
  select case   -- CASE y no AND: PostgreSQL no garantiza el orden de evaluación del AND y get_byte falla fuera de rango
    when p_contenido is null or p_mime is null or p_ancho is null or p_alto is null or octet_length(p_contenido) not between 67 and 262144 or p_ancho not between 32 and 2000 or p_alto not between 32 and 2000 then false
    when encode(p_contenido, 'escape') ~* '<(script|svg|html|iframe|object|embed|\?xml|!doctype)|javascript:' then false
    when p_mime = 'image/png'  then substring(p_contenido from 1 for 8) = '\x89504e470d0a1a0a'::bytea and substring(p_contenido from 13 for 4) = '\x49484452'::bytea
                         and get_byte(p_contenido, 16) * 16777216 + get_byte(p_contenido, 17) * 65536 + get_byte(p_contenido, 18) * 256 + get_byte(p_contenido, 19) = p_ancho
                         and get_byte(p_contenido, 20) * 16777216 + get_byte(p_contenido, 21) * 65536 + get_byte(p_contenido, 22) * 256 + get_byte(p_contenido, 23) = p_alto
    when p_mime = 'image/jpeg' then substring(p_contenido from 1 for 3) = '\xffd8ff'::bytea
    when p_mime = 'image/webp' then substring(p_contenido from 1 for 4) = '\x52494646'::bytea and substring(p_contenido from 9 for 4) = '\x57454250'::bytea
    else false end
$$;

create table if not exists public.empresa_logotipo (
  empresa_id      uuid primary key references public.empresas (id),
  mime            text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  ancho           integer not null check (ancho between 32 and 2000),
  alto            integer not null check (alto between 32 and 2000),
  tamano          integer not null check (tamano between 67 and 262144),
  sha256          text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  version         integer not null default 1 check (version >= 1),
  contenido       bytea not null,
  actualizado_por uuid not null,
  actualizado_en  timestamptz not null default now(),
  check (sha256 = encode(sha256(contenido), 'hex') and tamano = octet_length(contenido)),
  check (public.fel_logotipo_valido(mime, contenido, ancho, alto))
);
-- el contenido solo cambia por la función (que sube la versión): un UPDATE directo no puede dejar la misma imagen con otra versión ni cambiar de empresa
create or replace function public.fel_logotipo_guardia() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.empresa_id is distinct from old.empresa_id then raise exception 'FEL_APPEND_ONLY: el logotipo no cambia de empresa'; end if;
  if new.sha256 = old.sha256 then raise exception 'FEL_REGLA: el logotipo no cambió'; end if;
  if new.version <> old.version + 1 then raise exception 'FEL_REGLA: la versión del logotipo sube de uno en uno'; end if;
  return new;
end $$;
revoke all on function public.fel_logotipo_guardia() from public, anon, authenticated, service_role;
drop trigger if exists logotipo_guardia on public.empresa_logotipo;
create trigger logotipo_guardia before update on public.empresa_logotipo for each row execute function public.fel_logotipo_guardia();
alter table public.empresa_logotipo enable row level security;
revoke all on public.empresa_logotipo from public, anon, authenticated;
grant select (empresa_id, mime, ancho, alto, tamano, sha256, version, actualizado_en) on public.empresa_logotipo to authenticated;   -- sin los bytes ni quién lo subió: los bytes salen solo por las funciones
drop policy if exists logotipo_leer on public.empresa_logotipo;
create policy logotipo_leer on public.empresa_logotipo for select to authenticated using (public.fel_tiene_permiso(empresa_id, 'empresa.ver'));   -- solo su empresa; nadie escribe por tabla

-- ============================================================ SISTEMA (solo nexa_sys): la empresa llega ya verificada
create or replace function public.fel_sys_logotipo_meta(p_empresa uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('existe', true, 'mime', l.mime, 'ancho', l.ancho, 'alto', l.alto, 'tamano', l.tamano, 'sha256', l.sha256, 'version', l.version, 'actualizado_en', l.actualizado_en)
                     from public.empresa_logotipo l where l.empresa_id = p_empresa), jsonb_build_object('existe', false))
$$;
-- El binario (base64, sin saltos de línea) SOLO si el hash pedido es el vigente: quien ya lo tiene en caché no lo vuelve a bajar, y un hash viejo no devuelve nada.
create or replace function public.fel_sys_logotipo_contenido(p_empresa uuid, p_sha256 text) returns jsonb language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('sha256', l.sha256, 'mime', l.mime, 'tamano', l.tamano, 'base64', replace(encode(l.contenido, 'base64'), E'\n', ''))
            from public.empresa_logotipo l where l.empresa_id = p_empresa and l.sha256 = lower(btrim(p_sha256)))
$$;
revoke all on function public.fel_sys_logotipo_meta(uuid), public.fel_sys_logotipo_contenido(uuid, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then
    grant execute on function public.fel_sys_logotipo_meta(uuid), public.fel_sys_logotipo_contenido(uuid, text) to nexa_sys;
  end if;
end $$;

-- ============================================================ PERSONA (permiso verificado dentro; empresa de la sesión vía M-I/M-N)
create or replace function public.fel_op_logotipo_meta(p_actor uuid, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'empresa.ver');
  return public.fel_sys_logotipo_meta(p_empresa) || jsonb_build_object('puede_administrar', 'empresa.logotipo' = any (public.fel_permisos_efectivos(p_empresa, p_actor)));
end $$;
create or replace function public.fel_op_logotipo_leer(p_actor uuid, p_empresa uuid, p_sha256 text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'empresa.ver');
  return public.fel_sys_logotipo_contenido(p_empresa, p_sha256);
end $$;
-- Subir o reemplazar. El servidor ya validó y limpió la imagen; la base la vuelve a comprobar. Si la imagen es idéntica (mismo hash) no hay cambio, ni versión nueva, ni auditoría.
create or replace function public.fel_op_logotipo_guardar(p_actor uuid, p_empresa uuid, p_mime text, p_ancho integer, p_alto integer, p_base64 text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_bytes bytea; v_sha text; v_ant record; v_ver integer; v_existia boolean;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'empresa.logotipo');
  if p_base64 is null or length(p_base64) < 8 or length(p_base64) > 360000 then raise exception 'FEL_REGLA: el logotipo no es válido o supera 256 KB'; end if;
  begin v_bytes := decode(p_base64, 'base64'); exception when others then raise exception 'FEL_REGLA: el contenido del logotipo no es válido'; end;
  if not public.fel_logotipo_valido(p_mime, v_bytes, p_ancho, p_alto) then raise exception 'FEL_REGLA: el logotipo no es una imagen PNG, JPEG o WebP válida de 32 a 2000 píxeles y hasta 256 KB'; end if;
  v_sha := encode(sha256(v_bytes), 'hex');
  perform pg_advisory_xact_lock(hashtextextended('empresa_logotipo:' || p_empresa::text, 0));   -- dos subidas simultáneas no se pisan: una gana y la otra reemplaza
  select * into v_ant from public.empresa_logotipo where empresa_id = p_empresa; v_existia := found;
  if v_existia and v_ant.sha256 = v_sha then return public.fel_sys_logotipo_meta(p_empresa) || jsonb_build_object('sin_cambios', true); end if;
  if v_existia then
    update public.empresa_logotipo set mime = p_mime, ancho = p_ancho, alto = p_alto, tamano = octet_length(v_bytes), sha256 = v_sha, contenido = v_bytes, version = v_ant.version + 1, actualizado_por = p_actor, actualizado_en = now() where empresa_id = p_empresa returning version into v_ver;
  else
    insert into public.empresa_logotipo (empresa_id, mime, ancho, alto, tamano, sha256, contenido, actualizado_por) values (p_empresa, p_mime, p_ancho, p_alto, octet_length(v_bytes), v_sha, v_bytes, p_actor) returning version into v_ver;
  end if;
  perform public.fel_auditar(p_empresa, p_actor, case when v_existia then 'empresa.logotipo_reemplazado' else 'empresa.logotipo_subido' end, 'empresa_logotipo', p_empresa::text,
    jsonb_build_object('mime', p_mime, 'ancho', p_ancho, 'alto', p_alto, 'tamano', octet_length(v_bytes), 'sha256', left(v_sha, 16), 'version', v_ver));   -- nunca el contenido
  return public.fel_sys_logotipo_meta(p_empresa);
end $$;
create or replace function public.fel_op_logotipo_quitar(p_actor uuid, p_empresa uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_sha text; v_ver integer;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'empresa.logotipo');
  perform pg_advisory_xact_lock(hashtextextended('empresa_logotipo:' || p_empresa::text, 0));
  delete from public.empresa_logotipo where empresa_id = p_empresa returning sha256, version into v_sha, v_ver;   -- la empresa filtra: no se toca el de otra
  if v_sha is null then raise exception 'FEL_NO_ENCONTRADO: la empresa no tiene logotipo'; end if;
  perform public.fel_auditar(p_empresa, p_actor, 'empresa.logotipo_quitado', 'empresa_logotipo', p_empresa::text, jsonb_build_object('sha256', left(v_sha, 16), 'version', v_ver));
  return jsonb_build_object('existe', false);
end $$;
revoke all on function public.fel_logotipo_valido(text, bytea, integer, integer), public.fel_op_logotipo_meta(uuid, uuid), public.fel_op_logotipo_leer(uuid, uuid, text), public.fel_op_logotipo_guardar(uuid, uuid, text, integer, integer, text), public.fel_op_logotipo_quitar(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fel_logotipo_valido(text, bytea, integer, integer), public.fel_op_logotipo_meta(uuid, uuid), public.fel_op_logotipo_leer(uuid, uuid, text), public.fel_op_logotipo_guardar(uuid, uuid, text, integer, integer, text), public.fel_op_logotipo_quitar(uuid, uuid) to service_role;
-- NOTA para M-N: agregar 'logotipo_guardar' y 'logotipo_quitar' a su lista v_aal2 (operaciones sensibles: exigen MFA real).
