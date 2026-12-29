#!/usr/bin/env bash
# NEXA Mesa: supabase/auto/restaurante_r00_base.sql EXACTAMENTE como se publicará, ejecutado como el rol «postgres» de Supabase (sin superusuario) sobre la réplica de NEXA
# (políticas RLS reales de Planes de Acción) con CORE tal como está en producción (fase 0, admin maestro, panel maestro, privilegios mínimos, sin exposición automática).
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/res-auto-$$; PORT=$((59700 + RANDOM % 250)); R=pruebas/egress/rls_real; A=supabase/auto
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U pgboot >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
P() { "$PGBIN/psql" -h /tmp -p $PORT -U pgboot -v ON_ERROR_STOP=1 -q -X "$@"; }            # superusuario de arranque (solo prepara la réplica)
S() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -X "$@"; }          # «postgres» de Supabase: sin superusuario
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
P -d postgres -c "create role postgres login createrole; create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role authenticator nologin noinherit; create role supabase_auth_admin nologin; grant anon, authenticated, service_role to postgres with set true, inherit true"
P -d postgres -c "create database nexa owner postgres"
Q() { P -d nexa "$@"; }
sed 's/^create role anon nologin; create role authenticated nologin;$//' $R/01_esquema_y_ayudantes.sql | Q >/dev/null; Q -f $R/02_politicas_reales_pa_docs.sql >/dev/null; Q -f $R/03_datos.sql >/dev/null 2>&1; Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1
Q >/dev/null <<'SQL'
create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
insert into auth.users (id, email) select auth_id, user_id || '@planes.sistegua.test' from public.pa_profiles on conflict do nothing;
do $$ declare r record; begin
  for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S') loop execute format('alter table %s owner to postgres', r.t); end loop;
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' loop execute format('alter function %s owner to postgres', r.f); end loop;
end $$;
alter schema public owner to postgres; alter table auth.users owner to supabase_auth_admin; alter table auth.sessions owner to supabase_auth_admin; alter table auth.mfa_factors owner to supabase_auth_admin; alter schema auth owner to supabase_auth_admin;
grant all on auth.users, auth.sessions, auth.mfa_factors to postgres; grant usage on schema auth to postgres, anon, authenticated; grant usage on type auth.aal_level to postgres;
grant all on all tables in schema public to anon, authenticated, service_role; grant all on all sequences in schema public to anon, authenticated, service_role; grant execute on all functions in schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role; alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role; alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
SQL
# funciones de NEXA con permisos restringidos a propósito (como nexa_push_pendientes: solo service_role; nexa_foto_acceso: solo authenticated) y una ejecutable por todos
Q -c "create function public.zz_solo_servicio() returns int language sql as 'select 1'; revoke all on function public.zz_solo_servicio() from public, anon, authenticated; grant execute on function public.zz_solo_servicio() to service_role; create function public.zz_solo_auth() returns int language sql as 'select 2'; revoke all on function public.zz_solo_auth() from public, anon, service_role; grant execute on function public.zz_solo_auth() to authenticated; alter function public.zz_solo_servicio() owner to postgres; alter function public.zz_solo_auth() owner to postgres" >/dev/null
P -d postgres -c "grant create on database nexa to postgres" >/dev/null
ok "réplica de NEXA (políticas reales, 11 perfiles) con el rol «postgres» sin superusuario y los permisos por defecto de Supabase"
for f in core_fase0; do S -d nexa -f $A/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se instala $f"; }; done
AID=$(Q -At -c "select auth_id from public.pa_profiles where user_id = 'admin'")
Q -c "alter table public.pa_profiles add column login text; update public.pa_profiles set login = 'carlosgamez' where user_id = 'admin'" >/dev/null
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$AID/g" $A/core_admin_maestro.sql | S -d nexa -At >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "admin maestro"; }
for f in core_panel_maestro core_privilegios_minimos core_sin_exposicion_automatica; do S -d nexa -At -f $A/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se instala $f"; }; done
Q -c "begin; select public.zz_matriz('pre'); commit;" >/dev/null
S -d nexa -c "create publication supabase_realtime" >/dev/null   # como en Supabase: la publicación existe y la administra postgres
F=$A/restaurante_r00_base.sql
# --- mutación: si una tabla de res queda sin RLS, todo se deshace ---
python3 - $F $D/mut.sql <<'PY'
import sys; s = open(sys.argv[1]).read(); k = "-- ====== catálogo de CORE"
assert k in s; open(sys.argv[2], 'w').write(s.replace(k, "alter table res.mesas disable row level security;\n" + k, 1))
PY
if S -d nexa -At -f $D/mut.sql >/dev/null 2>$D/err.txt; then fallo "debía deshacerse con una tabla de res sin RLS"; fi
grep -q "sin RLS" $D/err.txt || { head -3 $D/err.txt; fallo "motivo inesperado"; }
[ "$(Q -At -c "select count(*) from pg_namespace where nspname = 'res'")" = 0 ] && [ "$(Q -At -c "select count(*) from core.modulos where codigo = 'restaurante'")" = 0 ] || fallo "quedaron restos tras deshacer"
ok "mutación: una tabla de res sin RLS deshace todo (ni esquema ni catálogo)"
OUT=$(S -d nexa -At -f $F 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no se instala restaurante_r00_base"; }
echo "$OUT" | grep -q '"verificacion_ok": "true"\|"verificacion_ok":"true"' || { echo "$OUT" | tail -2; fallo "verificación de CORE"; }
echo "$OUT" | tail -1 | grep -q '"tablas_res": 8' || { echo "$OUT" | tail -1; fallo "tablas de res"; }
echo "$OUT" | tail -1 | grep -q '"roles_restaurante": 7' || { echo "$OUT" | tail -1; fallo "roles del módulo"; }
ok "instalado como postgres sin superusuario: $(echo "$OUT" | tail -1)"
Q -c "update core.roles set nombre = 'Mesero (editado)' where modulo = 'restaurante' and codigo = 'mesero' and empresa_id is null" >/dev/null
S -d nexa -At -f $F >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "repetir el archivo"; }
[ "$(Q -At -c "select nombre from core.roles where modulo = 'restaurante' and codigo = 'mesero' and empresa_id is null")" = "Mesero (editado)" ] || fallo "repetir el archivo pisó el catálogo"
ok "repetir el archivo no falla ni pisa cambios hechos después en el catálogo"
[ "$(Q -At -c "select string_agg(tablename, ',' order by tablename) from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'res'")" = "comandas,cuentas,lineas,mesas,productos" ] || fallo "Realtime: tablas publicadas"
ok "Realtime: se publican solo comandas, cuentas, líneas, mesas y productos (no pagos, turnos ni config), sin duplicar al repetir"
Q -c "begin; select public.zz_matriz('post'); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "las políticas reales de Planes de Acción cambiaron"; }
ok "Planes de Acción: la matriz de acceso con las políticas reales no cambia"
# --- datos, reversión y reinstalación ---
Q -c "insert into res.config (empresa_id) values ('11111111-1111-1111-1111-111111111111'); insert into res.productos (empresa_id, nombre, precio) values ('11111111-1111-1111-1111-111111111111','Pepián',75)" >/dev/null
S -d nexa -f restaurante/migraciones/R00_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión"; }
[ "$(Q -At -c "select count(*) from pg_namespace where nspname = 'res'")" = 0 ] && [ "$(Q -At -c "select nombre from res_respaldo_r00.productos")" = "Pepián" ] || fallo "la reversión debía conservar los datos en res_respaldo_r00"
[ "$(Q -At -c "select has_schema_privilege('authenticated','res_respaldo_r00','usage')")" = f ] || fallo "el respaldo no debe ser visible para la app"
[ "$(Q -At -c "select count(*) from pg_publication_tables where pubname = 'supabase_realtime'")" = 0 ] || fallo "la reversión debía quitar las tablas de Realtime"
ok "reversión: retira res (y sus tablas de Realtime) y conserva los datos en res_respaldo_r00, invisible para la app"
S -d nexa -At -f $F >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "reinstalar tras revertir"; }
ok "se puede volver a instalar después de revertir"
# --- R06: «La Casa del Marisco» como copia de Los Fratelli (empresa, módulos, creador, config + logo, mesas, carta, factura de pruebas) ---
for f in restaurante_r01_nombre restaurante_r03_fel_pruebas; do S -d nexa -At -f $A/$f.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no se instala $f"; }; done
Q >/dev/null <<SQL
do \$x\$ declare f uuid; begin
  insert into core.empresas (nombre_comercial, creado_por) values ('Los Fratelli', '$AID') returning id into f;
  insert into core.empresa_modulos (empresa_id, modulo, estado, origen, activado_en) values (f, 'restaurante', 'activo', 'manual', now());
  insert into core.membresias (empresa_id, user_id) values (f, '$AID'), (f, (select auth_id from public.pa_profiles where user_id <> 'admin' limit 1));
  insert into core.membresia_roles (empresa_id, user_id, rol_id) select f, '$AID', id from core.roles where empresa_id is null and modulo = 'restaurante' and codigo = 'administrador';
  insert into core.membresia_roles (empresa_id, user_id, rol_id) select f, (select auth_id from public.pa_profiles where user_id <> 'admin' limit 1), id from core.roles where empresa_id is null and modulo = 'restaurante' and codigo = 'mesero';
  insert into res.config (empresa_id, datos) values (f, '{"propina":12,"cocina":[10,15],"barra":[4,7],"whatsapp":true}');
  insert into res.mesas (empresa_id, codigo, zona) values (f, 'M1', 'Salón'), (f, 'T1', 'Terraza');
  insert into res.productos (empresa_id, nombre, precio) values (f, 'Pizza', 85);
  insert into res.fel_habilitadas (empresa_id, nota) values (f, 'prueba') on conflict do nothing;
end \$x\$;
SQL
F6=$A/restaurante_r06_la_casa_del_marisco.sql
O6=$(S -d nexa -At -f $F6 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no se instala R06"; }
echo "$O6" | tail -1 | python3 -c "
import sys,json; j=json.loads(sys.stdin.read()); print(j)
assert j['empresas']==1 and j['restaurante_vigente'] is True and j['modulos']==1 and j['miembros']==1 and j['productos']==250 and j['categorias']==21 and j['mesas']==2 and j['fel_pruebas']==1 and j['fratelli_productos']==1, j" || fallo "R06: resultado inesperado"
[ "$(Q -At -c "select c.datos->>'logo' || '|' || (c.datos->>'propina') || '|' || (c.datos->>'whatsapp') from res.config c join core.empresas e on e.id = c.empresa_id where e.nombre_comercial = 'La Casa del Marisco'")" = "logos/la-casa-del-marisco.png|12|true" ] || fallo "R06: config + logo"
[ "$(Q -At -c "select count(*) from core.membresia_roles mr join core.empresas e on e.id = mr.empresa_id where e.nombre_comercial = 'La Casa del Marisco' and mr.user_id = '$AID'")" = 1 ] || fallo "R06: el creador debía entrar con su rol de administrador"
[ "$(Q -At -c "select count(*) from res.config c join core.empresas e on e.id = c.empresa_id where e.nombre_comercial = 'Los Fratelli' and c.datos ? 'logo'")" = 0 ] || fallo "R06 tocó Los Fratelli"
[ "$(Q -At -c "select count(*) from core.auditoria a join core.empresas e on e.id = a.empresa_id where e.nombre_comercial = 'La Casa del Marisco' and a.accion = 'empresa_creada'")" = 1 ] || fallo "R06: auditoría"
S -d nexa -At -f $F6 >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "repetir R06"; }
[ "$(Q -At -c "select count(*) from core.empresas where nombre_comercial = 'La Casa del Marisco'")" = 1 ] && [ "$(Q -At -c "select count(*) from res.productos p join core.empresas e on e.id = p.empresa_id where e.nombre_comercial = 'La Casa del Marisco'")" = 250 ] || fallo "repetir R06 duplicó"
ok "R06: La Casa del Marisco creada como copia de Los Fratelli (solo el creador, 250 productos, 21 categorías, mesas, logo, factura de pruebas); repetir no duplica ni toca Los Fratelli"
F11=$A/restaurante_r11_restaurante_mayor.sql
M0=$(Q -At -c "select id from core.empresas where nombre_comercial = 'La Casa del Marisco'")
O11=$(S -d nexa -At -f $F11 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no se instala R11"; }
echo "$O11" | tail -1 | python3 -c "
import sys,json; j=json.loads(sys.stdin.read()); print(j)
assert j['mayor']==1 and j['marisco']==1 and j['marisco_vigente'] is True and j['marisco_miembros']==1 and j['marisco_productos']==250 and j['marisco_mesas']==2 and j['marisco_pagos']==0 and j['mayor_miembros']==1, j" || fallo "R11: resultado inesperado"
[ "$(Q -At -c "select nombre_comercial from core.empresas where id = '$M0'")" = "Restaurante Mayor" ] || fallo "R11: la empresa actual debía conservar su id con el nombre nuevo"
[ "$(Q -At -c "select count(*) from res.config where empresa_id = '$M0' and datos ? 'logo'")" = 0 ] || fallo "R11: Restaurante Mayor no debía llevar el logo del Marisco"
[ "$(Q -At -c "select c.datos->>'logo' || '|' || (c.datos->>'propina') from res.config c join core.empresas e on e.id = c.empresa_id where e.nombre_comercial = 'La Casa del Marisco'")" = "logos/la-casa-del-marisco.png|12" ] || fallo "R11: config + logo de la nueva"
[ "$(Q -At -c "select count(*) from core.membresia_roles mr join core.empresas e on e.id = mr.empresa_id where e.nombre_comercial = 'La Casa del Marisco' and mr.user_id = '$AID'")" = 1 ] || fallo "R11: el creador debía entrar con su rol"
[ "$(Q -At -c "select count(*) from core.auditoria where empresa_id = '$M0' and accion = 'empresa_renombrada'")" = 1 ] || fallo "R11: auditoría del renombre"
[ "$(Q -At -c "select count(*) from res.fel_habilitadas h join core.empresas e on e.id = h.empresa_id where e.nombre_comercial = 'La Casa del Marisco'")" = 1 ] || fallo "R11: factura de pruebas"
S -d nexa -At -f $F11 >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "repetir R11"; }
[ "$(Q -At -c "select count(*) from core.empresas where nombre_comercial in ('La Casa del Marisco','Restaurante Mayor')")" = 2 ] && [ "$(Q -At -c "select count(*) from res.productos p join core.empresas e on e.id = p.empresa_id where e.nombre_comercial = 'La Casa del Marisco'")" = 250 ] || fallo "repetir R11 duplicó"
[ "$(Q -At -c "select count(*) from res.productos p join core.empresas e on e.id = p.empresa_id where e.nombre_comercial = 'Los Fratelli'")" = 1 ] || fallo "R11 tocó Los Fratelli"
ok "R11: La Casa del Marisco actual pasa a Restaurante Mayor (mismo id, sin logo) y se crea una La Casa del Marisco nueva desde cero (solo el creador, 250 productos, mesas, logo, factura de pruebas); repetir no duplica"
# --- R13: restaurante nuevo con factura de pruebas y WhatsApp; los existentes no cambian ---
F13=$A/restaurante_r13_factura_por_defecto.sql; ANTES=$(Q -At -c "select md5(string_agg(empresa_id::text || datos::text, '|' order by empresa_id)) || (select count(*) from res.fel_habilitadas) from res.config")
S -d nexa -At -f $F13 >/dev/null 2>$D/err.txt && S -d nexa -At -f $F13 >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no se instala o no se repite R13"; }
VIEJO=$(Q -At -c "select empresa_id from res.config where empresa_id not in (select empresa_id from res.fel_habilitadas) limit 1"); [ -z "$VIEJO" ] || Q -At -c "select res.provisionar_empresa('$VIEJO')" >/dev/null
[ "$(Q -At -c "select md5(string_agg(empresa_id::text || datos::text, '|' order by empresa_id)) || (select count(*) from res.fel_habilitadas) from res.config")" = "$ANTES" ] || fallo "R13 cambió un restaurante existente"
N13=77777777-7777-7777-7777-777777777777; Q -At -c "select res.provisionar_empresa('$N13')" >/dev/null
[ "$(Q -At -c "select (datos->>'whatsapp') || '|' || (datos->>'propina') || '|' || (select count(*) from res.fel_habilitadas where empresa_id = '$N13') from res.config where empresa_id = '$N13'")" = "true|10|1" ] || fallo "R13: el restaurante nuevo debía nacer con factura y WhatsApp"
S -d nexa -f restaurante/migraciones/R13_reversion.sql >/dev/null 2>$D/err.txt || fallo "reversión R13"
ok "R13: un restaurante nuevo nace con factura de pruebas y WhatsApp automático; los existentes no cambian; repetible y reversible"
echo "NEXA MESA AUTO OK"
