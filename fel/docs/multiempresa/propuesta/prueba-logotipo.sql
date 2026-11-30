-- M-Z · prueba funcional local del logotipo por empresa: permiso por rol, una fila por empresa con hash y versión, reemplazo, mismo hash sin cambios, quitar, validación de firma/tipo/tamaño/dimensiones/marcado activo,
-- aislamiento entre empresas, RLS (solo su empresa y sin los bytes), guardia de la tabla, auditoría sin contenido y privilegios. Superusuario con `set role`; todo se deshace.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); end $$;
create or replace function pg_temp.como(p_uid text) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', '99000000-0000-0000-0000-' || right(p_uid, 12), 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
-- PNG sintético (la base NO descomprime: solo comprueba firma, IHDR y marcado; el servidor es quien valida la estructura completa). relleno = bytes del IDAT.
create or replace function pg_temp.png(p_w integer, p_h integer, p_relleno bytea default decode(repeat('ab', 60), 'hex')) returns bytea language sql as $$
  select '\x89504e470d0a1a0a0000000d49484452'::bytea || int4send(p_w) || int4send(p_h) || '\x0800000000'::bytea || '\x00000000'::bytea
         || int4send(octet_length(p_relleno)) || '\x49444154'::bytea || p_relleno || '\x00000000'::bytea || '\x0000000049454e44ae426082'::bytea $$;
create or replace function pg_temp.b64(p bytea) returns text language sql as $$ select replace(encode(p, 'base64'), E'\n', '') $$;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'prop@x.test'), ('00000000-0000-0000-0000-0000000000e2', 'adm@x.test'), ('00000000-0000-0000-0000-0000000000e3', 'emi@x.test'), ('00000000-0000-0000-0000-0000000000e4', 'lec@x.test'), ('00000000-0000-0000-0000-0000000000e5', 'propb@x.test'), ('00000000-0000-0000-0000-0000000000e6', 'sinm@x.test');
insert into public.perfiles (user_id, nombre) select id, 'Persona ' || right(id::text, 2) from auth.users where email like '%@x.test';
insert into public.empresas (id, nombre_comercial, razon_social, nit, regimen_id, estado)
select e.id, e.n, e.n || ' S.A.', e.nit, r.id, 'habilitada' from (values ('10000000-0000-0000-0000-0000000000a1'::uuid, 'Empresa A', '1111111-1'), ('10000000-0000-0000-0000-0000000000b1'::uuid, 'Empresa B', '2222222-2')) e(id, n, nit), public.regimenes_fiscales r where r.codigo = 'general';
insert into public.miembros (empresa_id, user_id, rol) values ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1', 'propietario'), ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e2', 'administrador'),
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e3', 'emisor'), ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e4', 'lector'), ('10000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e5', 'propietario');
insert into auth.sessions (id, user_id, aal) select ('99000000-0000-0000-0000-' || right(id::text, 12))::uuid, id, 'aal1' from auth.users where email like '%@x.test';
-- ===== permiso por rol =====
do $$ begin
  assert (select count(*) from public.rol_permisos where permiso = 'empresa.logotipo') = 2 and not exists (select 1 from public.rol_permisos where permiso = 'empresa.logotipo' and rol in ('emisor', 'lector')), 'solo propietario y administrador administran el logotipo';
  assert (select count(*) from public.rol_permisos where permiso = 'empresa.ver') >= 4, 'todos los roles leen (empresa.ver)';
end $$;
-- ===== la función de validez (sin tocar tablas) =====
do $$ begin
  assert public.fel_logotipo_valido('image/png', pg_temp.png(64, 48), 64, 48), 'PNG válido';
  assert not public.fel_logotipo_valido('image/png', pg_temp.png(64, 48), 48, 64), 'dimensiones declaradas distintas del IHDR';
  assert not public.fel_logotipo_valido('image/jpeg', pg_temp.png(64, 48), 64, 48), 'tipo declarado distinto de la firma binaria';
  assert not public.fel_logotipo_valido('image/png', pg_temp.png(16, 48), 16, 48) and not public.fel_logotipo_valido('image/png', pg_temp.png(2001, 48), 2001, 48), 'dimensiones fuera de 32–2000';
  assert not public.fel_logotipo_valido('image/png', decode(repeat('00', 66), 'hex'), 64, 48), 'demasiado pequeño / sin firma';
  assert not public.fel_logotipo_valido('image/png', null, 64, 48) and not public.fel_logotipo_valido(null, pg_temp.png(64, 48), 64, 48) and not public.fel_logotipo_valido('image/png', pg_temp.png(64, 48), null, 48), 'nulos';
  assert not public.fel_logotipo_valido('image/png', '\x89504e470d0a1a0a0000000d49484452'::bytea || decode(repeat('00', 70), 'hex'), 64, 48), 'IHDR truncado: no se lee fuera de rango, simplemente no es válido';
  assert not public.fel_logotipo_valido('image/svg+xml', convert_to('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><script>alert(1)</script></svg>' || repeat(' ', 80), 'UTF8'), 64, 64), 'SVG';
  assert not public.fel_logotipo_valido('image/png', pg_temp.png(64, 48, convert_to('<script>alert(1)</script>' || repeat('x', 40), 'UTF8')), 64, 48), 'PNG con script dentro (políglota)';
  assert not public.fel_logotipo_valido('image/png', pg_temp.png(64, 48, convert_to('<SVG onload=alert(1)>' || repeat('x', 40), 'UTF8')), 64, 48), 'PNG con <svg en mayúsculas';
  assert not public.fel_logotipo_valido('image/png', pg_temp.png(64, 48, convert_to('xxjavascript:alert(1)' || repeat('x', 40), 'UTF8')), 64, 48), 'javascript:';
  assert not public.fel_logotipo_valido('image/png', pg_temp.png(64, 48, decode(repeat('ab', 262144), 'hex')), 64, 48), 'más de 256 KB';
  assert public.fel_logotipo_valido('image/jpeg', '\xffd8ffe0'::bytea || decode(repeat('11', 100), 'hex'), 64, 64) and public.fel_logotipo_valido('image/webp', '\x52494646'::bytea || '\x00000000'::bytea || '\x57454250'::bytea || decode(repeat('22', 100), 'hex'), 64, 64), 'JPEG y WebP por firma binaria';
  assert not public.fel_logotipo_valido('image/webp', '\x52494646'::bytea || '\x00000000'::bytea || '\x41564920'::bytea || decode(repeat('22', 100), 'hex'), 64, 64), 'RIFF que no es WebP (AVI)';
  assert not public.fel_logotipo_valido('image/gif', '\x474946383961'::bytea || decode(repeat('00', 100), 'hex'), 64, 64), 'GIF no permitido';
end $$;
-- ===== subir, leer, reemplazar, mismo hash, quitar =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; adm uuid := '00000000-0000-0000-0000-0000000000e2'; m jsonb; l jsonb; v1 text; v2 text; img1 bytea := pg_temp.png(64, 48); img2 bytea := pg_temp.png(96, 64, decode(repeat('cd', 80), 'hex')); aud int;
begin
  m := public.fel_op_logotipo_meta(p, a); assert not (m ->> 'existe')::boolean and (m ->> 'puede_administrar')::boolean, 'sin logotipo todavía; el propietario puede administrar: ' || m::text;
  m := public.fel_op_logotipo_guardar(p, a, 'image/png', 64, 48, pg_temp.b64(img1)); v1 := m ->> 'sha256';
  assert (m ->> 'existe')::boolean and m ->> 'mime' = 'image/png' and (m ->> 'version')::int = 1 and (m ->> 'tamano')::int = octet_length(img1) and v1 = encode(sha256(img1), 'hex') and (m ->> 'ancho')::int = 64, 'subida: hash, versión 1 y tamaño: ' || m::text;
  assert (select count(*) from public.empresa_logotipo) = 1, 'una sola fila';
  assert (select contenido from public.empresa_logotipo where empresa_id = a) = img1, 'los bytes se guardan íntegros';
  l := public.fel_op_logotipo_leer(adm, a, v1); assert l ->> 'sha256' = v1 and l ->> 'base64' = pg_temp.b64(img1) and l ->> 'base64' !~ '[\r\n]', 'lectura por hash vigente (base64 sin saltos)';
  assert public.fel_op_logotipo_leer(adm, a, repeat('0', 64)) is null and public.fel_op_logotipo_leer(adm, a, 'x') is null, 'un hash que no es el vigente no devuelve el binario';
  assert public.fel_op_logotipo_leer(adm, a, upper(v1)) ->> 'sha256' = v1, 'el hash se compara sin distinguir mayúsculas';
  assert public.fel_sys_logotipo_meta(a) ->> 'sha256' = v1 and public.fel_sys_logotipo_contenido(a, v1) ->> 'base64' = pg_temp.b64(img1), 'funciones de sistema equivalentes';
  select count(*) into aud from public.auditoria where empresa_id = a and accion = 'empresa.logotipo_subido'; assert aud = 1, 'auditoría de la subida';
  assert not exists (select 1 from public.auditoria where accion like 'empresa.logotipo%' and (datos::text like '%' || v1 || '%' or datos::text like '%' || left(pg_temp.b64(img1), 30) || '%')), 'la auditoría lleva solo los 16 primeros caracteres del hash, nunca el contenido ni el hash completo';
  assert (select datos ->> 'sha256' from public.auditoria where accion = 'empresa.logotipo_subido' and empresa_id = a) = left(v1, 16), 'huella corta en la auditoría';
  -- mismo hash (incluso subido por otra persona): sin cambios, sin versión nueva, sin auditoría nueva
  m := public.fel_op_logotipo_guardar(adm, a, 'image/png', 64, 48, pg_temp.b64(img1)); assert (m ->> 'sin_cambios')::boolean and (m ->> 'version')::int = 1, 'misma imagen: sin cambios y versión 1';
  assert (select count(*) from public.auditoria where empresa_id = a and accion like 'empresa.logotipo%') = 1, 'sin auditoría nueva por una subida idéntica';
  assert (select actualizado_por from public.empresa_logotipo where empresa_id = a) = p, 'una subida idéntica no cambia quién lo subió';
  -- reemplazo: versión 2, nuevo hash, el anterior ya no se sirve (no se duplican binarios)
  m := public.fel_op_logotipo_guardar(adm, a, 'image/png', 96, 64, pg_temp.b64(img2)); v2 := m ->> 'sha256';
  assert (m ->> 'version')::int = 2 and v2 <> v1 and (m ->> 'ancho')::int = 96 and (select count(*) from public.empresa_logotipo) = 1, 'reemplazo: versión 2 y SIGUE habiendo una sola fila';
  assert public.fel_op_logotipo_leer(adm, a, v1) is null and public.fel_op_logotipo_leer(adm, a, v2) is not null, 'el hash anterior ya no devuelve nada';
  assert (select actualizado_por from public.empresa_logotipo where empresa_id = a) = adm, 'quién lo reemplazó';
  assert (select count(*) from public.auditoria where empresa_id = a and accion = 'empresa.logotipo_reemplazado') = 1, 'auditoría del reemplazo';
  assert (select sum(octet_length(contenido)) from public.empresa_logotipo) = octet_length(img2), 'no queda copia del binario anterior';
end $$;
-- ===== validación en la base (aunque el servidor ya validó) =====
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/svg+xml', 64, 64, 'PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+')$$, 'no es una imagen PNG, JPEG o WebP');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, pg_temp.b64(convert_to('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"></svg>' || repeat(' ', 60), 'UTF8')))$$, 'no es una imagen PNG, JPEG o WebP');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/jpeg', 64, 48, pg_temp.b64(pg_temp.png(64, 48)))$$, 'no es una imagen PNG, JPEG o WebP');   -- firma de PNG declarada como JPEG
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/png', 65, 48, pg_temp.b64(pg_temp.png(64, 48)))$$, 'no es una imagen PNG, JPEG o WebP');   -- dimensiones declaradas ≠ IHDR
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48, convert_to('<script>alert(1)</script>' || repeat('x', 40), 'UTF8'))))$$, 'no es una imagen PNG, JPEG o WebP');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, repeat('A', 360001))$$, 'supera 256 KB');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48, decode(repeat('ab', 262144), 'hex'))))$$, 'supera 256 KB|no es una imagen');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, '%%%no-es-base64%%%')$$, 'contenido del logotipo no es válido');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, null)$$, 'no es válido o supera');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'image/gif', 64, 48, pg_temp.b64(pg_temp.png(64, 48)))$$, 'no es una imagen PNG, JPEG o WebP');
do $$ begin assert (select version from public.empresa_logotipo where empresa_id = '10000000-0000-0000-0000-0000000000a1') = 2, 'ningún rechazo cambió el logotipo vigente'; end $$;
-- ===== restricciones de la TABLA (aunque alguien con la clave de servicio escribiera directo) =====
select pg_temp.espera($$insert into public.empresa_logotipo (empresa_id, mime, ancho, alto, tamano, sha256, contenido, actualizado_por) values ('10000000-0000-0000-0000-0000000000b1', 'image/png', 64, 48, 10, repeat('a', 64), '\x00'::bytea, '00000000-0000-0000-0000-0000000000e5')$$, 'check|violates');
select pg_temp.espera($$insert into public.empresa_logotipo (empresa_id, mime, ancho, alto, tamano, sha256, contenido, actualizado_por) select '10000000-0000-0000-0000-0000000000b1', 'image/png', 64, 48, octet_length(c), encode(sha256(c), 'hex'), c, '00000000-0000-0000-0000-0000000000e5' from (select pg_temp.png(64, 48, convert_to('<script>x</script>' || repeat('y', 50), 'UTF8')) c) t$$, 'check|violates');
select pg_temp.espera($$insert into public.empresa_logotipo (empresa_id, mime, ancho, alto, tamano, sha256, contenido, actualizado_por) select '10000000-0000-0000-0000-0000000000b1', 'image/png', 64, 48, octet_length(c), repeat('b', 64), c, '00000000-0000-0000-0000-0000000000e5' from (select pg_temp.png(64, 48) c) t$$, 'check|violates');   -- hash que no corresponde
select pg_temp.espera($$insert into public.empresa_logotipo (empresa_id, mime, ancho, alto, tamano, sha256, contenido, actualizado_por) select '10000000-0000-0000-0000-0000000000b1', 'image/svg+xml', 64, 48, octet_length(c), encode(sha256(c), 'hex'), c, '00000000-0000-0000-0000-0000000000e5' from (select pg_temp.png(64, 48) c) t$$, 'check|violates');
select pg_temp.espera($$update public.empresa_logotipo set version = 5 where empresa_id = '10000000-0000-0000-0000-0000000000a1'$$, 'no cambió');   -- mismo hash
select pg_temp.espera($$update public.empresa_logotipo set empresa_id = '10000000-0000-0000-0000-0000000000b1' where empresa_id = '10000000-0000-0000-0000-0000000000a1'$$, 'no cambia de empresa');
select pg_temp.espera($$update public.empresa_logotipo e set contenido = c, sha256 = encode(sha256(c), 'hex'), tamano = octet_length(c), version = 9 from (select pg_temp.png(64, 48, decode(repeat('ee', 70), 'hex')) c) t where e.empresa_id = '10000000-0000-0000-0000-0000000000a1'$$, 'de uno en uno');
-- ===== permisos y aislamiento entre empresas =====
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48)))$$, 'NO_AUTORIZADO');   -- emisor
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e4', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48)))$$, 'NO_AUTORIZADO');   -- lector
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e6', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48)))$$, 'NO_AUTORIZADO');   -- sin membresía
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48)))$$, 'NO_AUTORIZADO');   -- propietario de B en A
select pg_temp.espera($$select public.fel_op_logotipo_quitar('00000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_logotipo_quitar('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_logotipo_meta('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');   -- empresa ajena: ni siquiera los metadatos
select pg_temp.espera($$select public.fel_op_logotipo_leer('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1', repeat('a', 64))$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_logotipo_meta('00000000-0000-0000-0000-0000000000e6', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; b uuid := '10000000-0000-0000-0000-0000000000b1'; e3 uuid := '00000000-0000-0000-0000-0000000000e3'; e4 uuid := '00000000-0000-0000-0000-0000000000e4'; pb uuid := '00000000-0000-0000-0000-0000000000e5'; vA text; mB jsonb; mE jsonb;
begin
  vA := public.fel_sys_logotipo_meta(a) ->> 'sha256';
  mE := public.fel_op_logotipo_meta(e3, a); assert (mE ->> 'existe')::boolean and not (mE ->> 'puede_administrar')::boolean, 'el emisor lee los metadatos y NO puede administrar';
  assert public.fel_op_logotipo_leer(e4, a, vA) is not null, 'el lector (empresa.ver) lee el binario para mostrarlo';
  mB := public.fel_op_logotipo_meta(pb, b); assert not (mB ->> 'existe')::boolean, 'B no ve el logotipo de A';
  assert public.fel_sys_logotipo_contenido(b, vA) is null, 'el hash de A no devuelve nada pidiendo como B';
  mB := public.fel_op_logotipo_guardar(pb, b, 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48, decode(repeat('77', 60), 'hex'))));
  assert (mB ->> 'version')::int = 1 and (select count(*) from public.empresa_logotipo) = 2, 'B sube el suyo: dos filas, una por empresa';
  assert public.fel_sys_logotipo_meta(a) ->> 'sha256' = vA and (public.fel_sys_logotipo_meta(a) ->> 'version')::int = 2, 'el de A no cambió';
  perform public.fel_op_logotipo_quitar(pb, b); assert (select count(*) from public.empresa_logotipo where empresa_id = a) = 1 and (select count(*) from public.empresa_logotipo where empresa_id = b) = 0, 'quitar el de B no toca el de A';
  begin perform public.fel_op_logotipo_quitar(pb, b); assert false, 'quitar dos veces'; exception when others then assert sqlerrm like '%no tiene logotipo%', sqlerrm; end;
  perform public.fel_op_logotipo_guardar(pb, b, 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48, decode(repeat('77', 60), 'hex'))));   -- B vuelve a tener el suyo para la prueba de RLS
end $$;
-- ===== RLS por tabla (authenticated): solo su empresa, sin los bytes, nadie escribe =====
select pg_temp.como('00000000-0000-0000-0000-0000000000e3');   -- emisor de A (empresa.ver)
do $$ begin assert (select count(*) from public.empresa_logotipo) = 1 and (select empresa_id from public.empresa_logotipo) = '10000000-0000-0000-0000-0000000000a1', 'el emisor de A ve solo la fila de A'; end $$;
select pg_temp.espera($$select contenido from public.empresa_logotipo$$, 'permission denied');
select pg_temp.espera($$select actualizado_por from public.empresa_logotipo$$, 'permission denied');
select pg_temp.espera($$select * from public.empresa_logotipo$$, 'permission denied');
do $$ begin assert (select count(*) from (select sha256, version, mime, ancho, alto, tamano, actualizado_en from public.empresa_logotipo) t) = 1, 'los metadatos (columnas permitidas) sí'; end $$;
select pg_temp.espera($$insert into public.empresa_logotipo (empresa_id, mime, ancho, alto, tamano, sha256, contenido, actualizado_por) values ('10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, 1, repeat('a', 64), '\x00'::bytea, '00000000-0000-0000-0000-0000000000e3')$$, 'permission denied');
select pg_temp.espera($$update public.empresa_logotipo set version = 3$$, 'permission denied');
select pg_temp.espera($$delete from public.empresa_logotipo$$, 'permission denied');
select pg_temp.espera($$select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000a1', 'image/png', 64, 48, 'AAAA')$$, 'permission denied');   -- las fel_op_ no las ejecuta authenticated
select pg_temp.espera($$select public.fel_sys_logotipo_contenido('10000000-0000-0000-0000-0000000000a1', repeat('a', 64))$$, 'permission denied');   -- ni las fel_sys_
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e5');   -- propietario de B (tiene el suyo)
do $$ begin assert (select count(*) from public.empresa_logotipo) = 1 and (select empresa_id from public.empresa_logotipo) = '10000000-0000-0000-0000-0000000000b1', 'B ve solo el suyo, nada de A'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e6');   -- sin membresía
do $$ begin assert (select count(*) from public.empresa_logotipo) = 0, 'sin membresía no ve nada'; end $$;
select pg_temp.root(); select set_config('role', 'anon', true);
select pg_temp.espera($$select count(*) from public.empresa_logotipo$$, 'permission denied');
select pg_temp.root();
-- ===== quitar =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; adm uuid := '00000000-0000-0000-0000-0000000000e2'; m jsonb; v text;
begin
  v := public.fel_sys_logotipo_meta(a) ->> 'sha256';
  m := public.fel_op_logotipo_quitar(adm, a); assert not (m ->> 'existe')::boolean, 'quitado';
  assert not (public.fel_op_logotipo_meta(adm, a) ->> 'existe')::boolean and public.fel_op_logotipo_leer(adm, a, v) is null and (select count(*) from public.empresa_logotipo where empresa_id = a) = 0, 'ya no hay logotipo ni se lee por su hash';
  assert (select count(*) from public.auditoria where empresa_id = a and accion = 'empresa.logotipo_quitado' and datos ->> 'sha256' = left(v, 16) and (datos ->> 'version')::int = 2) = 1, 'auditoría de quitar';
  m := public.fel_op_logotipo_guardar(adm, a, 'image/png', 64, 48, pg_temp.b64(pg_temp.png(64, 48))); assert (m ->> 'version')::int = 1, 'se puede volver a subir (empieza en la versión 1)';
end $$;
-- ===== privilegios =====
do $$ declare f text; begin
  foreach f in array array['fel_sys_logotipo_meta(uuid)', 'fel_sys_logotipo_contenido(uuid,text)'] loop
    assert not (has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('public', 'public.' || f, 'execute')), f || ': ni anon, ni authenticated, ni PUBLIC';
    assert (select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where oid = ('public.' || f)::regprocedure), f || ': DEFINER con search_path vacío';
    if exists (select 1 from pg_roles where rolname = 'nexa_sys') then assert has_function_privilege('nexa_sys', 'public.' || f, 'execute'), f || ': nexa_sys sí'; end if;
    if exists (select 1 from pg_roles where rolname = 'nexa_app') then assert not has_function_privilege('nexa_app', 'public.' || f, 'execute'), f || ': nexa_app NO'; end if;
  end loop;
  foreach f in array array['fel_op_logotipo_meta(uuid,uuid)', 'fel_op_logotipo_leer(uuid,uuid,text)', 'fel_op_logotipo_guardar(uuid,uuid,text,integer,integer,text)', 'fel_op_logotipo_quitar(uuid,uuid)', 'fel_logotipo_valido(text,bytea,integer,integer)'] loop
    assert not (has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('public', 'public.' || f, 'execute')), f || ': ni anon, ni authenticated, ni PUBLIC';
    assert has_function_privilege('service_role', 'public.' || f, 'execute'), f || ': service_role sí';
  end loop;
  foreach f in array array['fel_op_logotipo_meta(uuid,uuid)', 'fel_op_logotipo_leer(uuid,uuid,text)', 'fel_op_logotipo_guardar(uuid,uuid,text,integer,integer,text)', 'fel_op_logotipo_quitar(uuid,uuid)'] loop
    assert (select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where oid = ('public.' || f)::regprocedure), f || ': DEFINER con search_path vacío';
  end loop;
  if to_regprocedure('public.fel__sesion_empresa(text)') is not null then
    assert to_regprocedure('public.fel_ses_logotipo_meta(text)') is not null and to_regprocedure('public.fel_ses_logotipo_leer(text,text)') is not null and to_regprocedure('public.fel_ses_logotipo_guardar(text,text,integer,integer,text)') is not null and to_regprocedure('public.fel_ses_logotipo_quitar(text)') is not null, 'envoltorios de sesión generados por M-I';
    assert to_regprocedure('public.fel_ses_sys_logotipo_meta(text)') is not null and to_regprocedure('public.fel_ses_sys_logotipo_contenido(text,text)') is not null, 'envoltorios de sistema por sesión generados por M-K';
  end if;
  if to_regnamespace('api') is not null then
    assert to_regprocedure('api.logotipo_meta()') is not null and to_regprocedure('api.logotipo_leer(text)') is not null and to_regprocedure('api.logotipo_guardar(text,integer,integer,text)') is not null and to_regprocedure('api.logotipo_quitar()') is not null, 'funciones api.* generadas por M-N';
    assert has_function_privilege('authenticated', 'api.logotipo_guardar(text,integer,integer,text)', 'execute') and not has_function_privilege('anon', 'api.logotipo_guardar(text,integer,integer,text)', 'execute'), 'api.*: authenticated sí, anon no';
    assert pg_get_functiondef('api.logotipo_guardar(text,integer,integer,text)'::regprocedure) ~ 'fel__exigir_(aal2|nivel)' and pg_get_functiondef('api.logotipo_quitar()'::regprocedure) ~ 'fel__exigir_(aal2|nivel)', 'subir y quitar exigen aal2 (MFA real)';
    assert pg_get_functiondef('api.logotipo_meta()'::regprocedure) !~ 'fel__exigir_(aal2|nivel)' and pg_get_functiondef('api.logotipo_leer(text)'::regprocedure) !~ 'fel__exigir_(aal2|nivel)', 'leer no exige aal2';
  end if;
end $$;
select 'PRUEBAS DE LOGOTIPO OK';
rollback;
