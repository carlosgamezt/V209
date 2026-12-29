#!/usr/bin/env bash
# NEXA Hotel: supabase/auto/hotel_h00_h05.sql EXACTAMENTE como se publicará, ejecutado como el rol «postgres» de Supabase (sin superusuario) sobre la réplica de NEXA
# (políticas RLS reales de Planes de Acción) con CORE tal como está en producción (fase 0, admin maestro, panel maestro, privilegios mínimos, sin exposición automática).
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hot-auto-$$; PORT=$((59700 + RANDOM % 250)); R=pruebas/egress/rls_real; A=supabase/auto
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
ok "CORE como en producción: fase 0, administrador maestro, panel maestro, privilegios mínimos y sin exposición automática"
Q -c "begin; select public.zz_matriz('pre'); commit;" >/dev/null
# --- mutación: una migración que deje una tabla sin RLS se deshace entera ---
python3 - $A/hotel_h00_h05.sql $D/mut.sql <<'PY'
import sys; s = open(sys.argv[1]).read(); k = "-- ====== H05_tarifas_reportes ======"
assert k in s; open(sys.argv[2], 'w').write(s.replace(k, "alter table hot.habitaciones disable row level security;\n" + k, 1))
PY
if S -d nexa -At -f $D/mut.sql >/dev/null 2>$D/err.txt; then fallo "debía deshacerse una tabla de hot sin RLS"; fi
grep -q "DESHECHO" $D/err.txt && [ -z "$(Q -At -c "select 1 from pg_namespace where nspname='hot'")" ] && ok "mutación: una tabla de hot sin RLS deshace TODO (no queda ni el esquema hot)" || { head -3 $D/err.txt; fallo "la mutación no se deshizo"; }
# --- archivo real ---
S -d nexa -At -f $A/hotel_h00_h05.sql >$D/hot.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h00_h05"; }
grep -q '"verificacion_ok": "true"' $D/hot.txt && ok "hotel_h00_h05 instalado: $(grep -o '"tablas_hot": [0-9]*' $D/hot.txt), $(grep -o '"funciones_hot": [0-9]*' $D/hot.txt); verificación de CORE en ok y public sin cambios" || { cat $D/hot.txt; fallo "resultado de hotel_h00_h05"; }
S -d nexa -At -f $A/hotel_h00_h05.sql >/dev/null 2>$D/err.txt && ok "hotel_h00_h05: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h00_h05"; }
Q -c "begin; select public.zz_matriz('post'); commit;" >/dev/null
[ "$(Q -At -c "select count(*) filter (where a.filas is distinct from b.filas) || '/' || count(*) from public.zz_res a join public.zz_res b on a.u=b.u and a.plan=b.plan where a.fase='pre' and b.fase='post'")" = "0/144" ] && ok "Planes de Acción intacto: la matriz RLS de NEXA (144 casos) no cambia" || fallo "cambió lo que ve NEXA"
# --- activación como en producción: el maestro registra el manifiesto y activa Hotel para una empresa ---
Q -f pruebas/core/ayudantes.sql >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
OUT=$(Q -At 2>&1 <<SQL
\set ON_ERROR_STOP 1
do \$t\$ declare e uuid; u uuid; begin
  perform t.como('admin@planes.sistegua.test','aal2'); perform api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb);
  e := api.pla_empresa_crear('Hotel Prueba','Hotel Prueba SA','9999999-9','admin@planes.sistegua.test');
  perform api.pla_modulo_activar_manual(e,'hotel');
  reset role; perform t.ok((select count(*) from hot.config where empresa_id = e) = 1, 'al activar Hotel, CORE aprovisiona la empresa (hot.config)');
  select auth_id into u from public.pa_profiles where user_id <> 'admin' order by auth_id limit 1;
  perform t.como((select email from auth.users where id = u)); perform t.ok((select count(*) from hot.config) = 0 and (select count(*) from hot.reservas) = 0, 'una persona de NEXA sin Hotel no ve nada de hot');
  perform t.como(null,'aal1',null,'anon'); perform t.ok(t.falla('select 1 from hot.reservas', 'permission denied'), 'anon no accede a hot');
end \$t\$;
SQL
) || { echo "$OUT" | grep -E "ERROR|FALLO" | head -4; fallo "activación"; }
echo "$OUT" | grep -o "NOTICE:  OK.*" | sed 's/NOTICE:  //'
V=$(S -d nexa -At -f supabase/consultas/hotel_verificar.sql); echo "$V" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['esquema_hot'] and d['tablas_sin_rls']==[] and d['anon_en_tablas']==0 and d['anon_ejecuta_funciones']==0 and d['anon_usa_esquema'] is False and d['funciones_definer']==['huespedes_nombres'] and d['modulo_registrado'] and d['empresas_con_hotel_activo']==1, d" && ok "consulta de solo lectura supabase/consultas/hotel_verificar.sql: todo en orden" || fallo "consulta de verificación"
# --- H06: importación del creador (archivo incremental exacto) ---
S -d nexa -At -f $A/hotel_h06_importacion.sql >$D/h6.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h06_importacion"; }
grep -q '"funcion": true' $D/h6.txt && grep -q '"anon_ejecuta": false' $D/h6.txt && grep -q '"verificacion_ok": "true"' $D/h6.txt && ok "hotel_h06_importacion: instalado con verificación y prueba con persona real (rechazada)" || { cat $D/h6.txt; fallo "resultado de hotel_h06_importacion"; }
S -d nexa -At -f $A/hotel_h06_importacion.sql >/dev/null 2>$D/err.txt && ok "hotel_h06_importacion: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h06_importacion"; }
V=$(S -d nexa -At -f supabase/consultas/hotel_verificar.sql); echo "$V" | python3 -c "import json,sys; d=json.load(sys.stdin); assert sorted(d['funciones_definer'])==['huespedes_nombres','importar_hotel'] and d['anon_ejecuta_funciones']==0, d" && ok "consulta de verificación tras H06: solo huespedes_nombres e importar_hotel son SECURITY DEFINER; anon 0"
# --- H07: solo el creador da de alta hoteles y módulos ---
S -d nexa -At -f $A/hotel_h07_creador_hoteles.sql >$D/h7.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h07_creador_hoteles"; }
grep -q '"funcion": true' $D/h7.txt && grep -q '"anon_ejecuta": false' $D/h7.txt && grep -q '"politicas_creador": 2' $D/h7.txt && grep -q '"verificacion_ok": "true"' $D/h7.txt && ok "hotel_h07_creador_hoteles: instalado con verificación y prueba con persona real (no puede dar de alta hoteles)" || { cat $D/h7.txt; fallo "resultado de hotel_h07_creador_hoteles"; }
S -d nexa -At -f $A/hotel_h07_creador_hoteles.sql >/dev/null 2>$D/err.txt && ok "hotel_h07_creador_hoteles: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h07"; }
# --- H09: factura FEL de pruebas (Digifact TEST) ---
S -d nexa -At -f $A/hotel_h09_fel_pruebas.sql >$D/h9.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h09_fel_pruebas"; }
grep -q '"funcion": true' $D/h9.txt && grep -q '"tablas_fel": 4' $D/h9.txt && grep -q '"verificacion_ok": "true"' $D/h9.txt && ok "hotel_h09_fel_pruebas: instalado con verificación (4 tablas fel_ con RLS, sin escritura para authenticated)" || { cat $D/h9.txt; fallo "resultado de hotel_h09_fel_pruebas"; }
S -d nexa -At -f $A/hotel_h09_fel_pruebas.sql >/dev/null 2>$D/err.txt && ok "hotel_h09_fel_pruebas: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h09"; }
# --- H08: cobro en el check-in ---
S -d nexa -At -f $A/hotel_h08_cobro_checkin.sql >$D/h8.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h08_cobro_checkin"; }
grep -q '"funciones": 2' $D/h8.txt && grep -q '"columnas": 6' $D/h8.txt && grep -q '"verificacion_ok": "true"' $D/h8.txt && ok "hotel_h08_cobro_checkin: instalado con verificación (políticas RLS y recibos existentes idénticos)" || { cat $D/h8.txt; fallo "resultado de hotel_h08_cobro_checkin"; }
S -d nexa -At -f $A/hotel_h08_cobro_checkin.sql >/dev/null 2>$D/err.txt && ok "hotel_h08_cobro_checkin: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h08"; }
V=$(S -d nexa -At -f supabase/consultas/hotel_verificar.sql); echo "$V" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['anon_ejecuta_funciones']==0 and d['tablas_sin_rls']==[], d" && ok "consulta de verificación tras H08: anon 0, todas las tablas con RLS"
# --- H10: propietario/administrador dan de alta módulos; hoteles solo el creador ---
S -d nexa -At -f $A/hotel_h10_modulos_administrador.sql >$D/h10.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h10_modulos_administrador"; }
grep -q '"hoteles_solo_creador": 1' $D/h10.txt && grep -q '"modulos_administrador": 1' $D/h10.txt && grep -q '"verificacion_ok": "true"' $D/h10.txt && ok "hotel_h10_modulos_administrador: instalado con verificación (hoteles siguen solo del creador)" || { cat $D/h10.txt; fallo "resultado de hotel_h10"; }
S -d nexa -At -f $A/hotel_h10_modulos_administrador.sql >/dev/null 2>$D/err.txt && ok "hotel_h10_modulos_administrador: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h10"; }
S -d nexa -At -f $A/hotel_h11_habitaciones_del_rio.sql >$D/h11.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h11_habitaciones_del_rio"; }
grep -q '"verificacion_ok": "true"' $D/h11.txt && ok "hotel_h11_habitaciones_del_rio: instalado con verificación (sin la empresa Hotel Del Río PR no carga nada)" || { cat $D/h11.txt; fallo "verificación de hotel_h11"; }
S -d nexa -At -f $A/hotel_h11_habitaciones_del_rio.sql >/dev/null 2>$D/err.txt && ok "hotel_h11_habitaciones_del_rio: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h11"; }
S -d nexa -At -f $A/hotel_h12_hoteles_administrador.sql >$D/h12.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h12_hoteles_administrador"; }
grep -q '"hoteles_administrador": 1' $D/h12.txt && grep -q '"funciones_pin": 5' $D/h12.txt && grep -q '"verificacion_ok": "true"' $D/h12.txt && ok "hotel_h12_hoteles_administrador: instalado con verificación (alta de hoteles para el administrador; quitar con PIN)" || { cat $D/h12.txt; fallo "verificación de hotel_h12"; }
S -d nexa -At -f $A/hotel_h12_hoteles_administrador.sql >/dev/null 2>$D/err.txt && ok "hotel_h12_hoteles_administrador: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h12"; }
S -d nexa -At -f $A/hotel_h13_pin_creador_presencial.sql >$D/h13.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h13_pin_creador_presencial"; }
grep -q '"pin_presencial": true' $D/h13.txt && grep -q '"verificacion_ok": "true"' $D/h13.txt && ok "hotel_h13_pin_creador_presencial: instalado con verificación" || { cat $D/h13.txt; fallo "verificación de hotel_h13"; }
S -d nexa -At -f $A/hotel_h13_pin_creador_presencial.sql >/dev/null 2>$D/err.txt && ok "hotel_h13_pin_creador_presencial: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h13"; }
S -d nexa -At -f $A/hotel_h14_niveles_del_rio.sql >$D/h14.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h14_niveles_del_rio"; }
grep -q '"verificacion_ok": "true"' $D/h14.txt && ok "hotel_h14_niveles_del_rio: instalado con verificación" || { cat $D/h14.txt; fallo "verificación hotel_h14"; }
S -d nexa -At -f $A/hotel_h14_niveles_del_rio.sql >/dev/null 2>$D/err.txt && ok "hotel_h14_niveles_del_rio: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h14"; }
S -d nexa -At -f $A/hotel_h15_precio_una_persona.sql >$D/h15.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h15_precio_una_persona"; }
grep -q '"columna": 1' $D/h15.txt && grep -q '"verificacion_ok": "true"' $D/h15.txt && ok "hotel_h15_precio_una_persona: instalado con verificación" || { cat $D/h15.txt; fallo "verificación hotel_h15"; }
S -d nexa -At -f $A/hotel_h15_precio_una_persona.sql >/dev/null 2>$D/err.txt && ok "hotel_h15_precio_una_persona: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h15"; }
S -d nexa -At -f $A/hotel_h16_reserva_grupo.sql >$D/h16.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h16_reserva_grupo"; }
grep -q '"columnas": 3' $D/h16.txt && grep -q '"funcion": 1' $D/h16.txt && grep -q '"verificacion_ok": "true"' $D/h16.txt && ok "hotel_h16_reserva_grupo: instalado con verificación" || { cat $D/h16.txt; fallo "verificación hotel_h16"; }
S -d nexa -At -f $A/hotel_h16_reserva_grupo.sql >/dev/null 2>$D/err.txt && ok "hotel_h16_reserva_grupo: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h16"; }
S -d nexa -At -f $A/hotel_h17_fel_contexto_hotel.sql >$D/h17.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h17_fel_contexto_hotel"; }
grep -q '"funcion": true' $D/h17.txt && grep -q '"verificacion_ok": "true"' $D/h17.txt && ok "hotel_h17_fel_contexto_hotel: instalado con verificación (SECURITY INVOKER, sin anon)" || { cat $D/h17.txt; fallo "verificación hotel_h17"; }
S -d nexa -At -f $A/hotel_h17_fel_contexto_hotel.sql >/dev/null 2>$D/err.txt && ok "hotel_h17_fel_contexto_hotel: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h17"; }
S -d nexa -At -f $A/hotel_h18_nit_nombre.sql >$D/h18.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h18_nit_nombre"; }
grep -q '"columna": 1' $D/h18.txt && grep -q '"verificacion_ok": "true"' $D/h18.txt && ok "hotel_h18_nit_nombre: instalado con verificación" || { cat $D/h18.txt; fallo "verificación hotel_h18"; }
S -d nexa -At -f $A/hotel_h18_nit_nombre.sql >/dev/null 2>$D/err.txt && ok "hotel_h18_nit_nombre: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h18"; }
S -d nexa -At -f $A/hotel_h19_dpi_checkin.sql >$D/h19.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h19_dpi_checkin"; }
grep -q '"columna": 1' $D/h19.txt && grep -q '"hoteles_con_dpi": 0' $D/h19.txt && grep -q '"verificacion_ok": "true"' $D/h19.txt && ok "hotel_h19_dpi_checkin: instalado con verificación (apagado en todos los hoteles)" || { cat $D/h19.txt; fallo "verificación hotel_h19"; }
S -d nexa -At -f $A/hotel_h19_dpi_checkin.sql >/dev/null 2>$D/err.txt && ok "hotel_h19_dpi_checkin: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h19"; }
S -d nexa -At -f $A/hotel_h20_factura_por_pago.sql >$D/h20.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h20_factura_por_pago"; }
grep -q '"verificacion_ok": "true"' $D/h20.txt && ok "hotel_h20_factura_por_pago: instalado con verificación" || { cat $D/h20.txt; fallo "verificación hotel_h20"; }
S -d nexa -At -f $A/hotel_h21_auditoria_operacion.sql >$D/h21.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h21_auditoria_operacion"; }
grep -q '"hora_llegada": 1' $D/h21.txt && grep -q '"cierres": 0' $D/h21.txt && grep -q '"verificacion_ok": "true"' $D/h21.txt && ok "hotel_h21_auditoria_operacion: instalado con verificación (reservas sin cambios)" || { cat $D/h21.txt; fallo "verificación hotel_h21"; }
S -d nexa -At -f $A/hotel_h21_auditoria_operacion.sql >/dev/null 2>$D/err.txt && ok "hotel_h21_auditoria_operacion: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h21"; }
S -d nexa -At -f $A/hotel_h22_demo_visitas.sql >$D/h22.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h22_demo_visitas"; }
grep -q '"visitas": 0' $D/h22.txt && grep -q '"verificacion_ok": "true"' $D/h22.txt && ok "hotel_h22_demo_visitas: instalado con verificación (reservas sin cambios)" || { cat $D/h22.txt; fallo "verificación de hotel_h22"; }
S -d nexa -At -f $A/hotel_h22_demo_visitas.sql >/dev/null 2>$D/err.txt && ok "hotel_h22_demo_visitas: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h22"; }
S -d nexa -At -f $A/hotel_h23_factura_whatsapp.sql >$D/h23.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h23_factura_whatsapp"; }
grep -q '"envios": 0' $D/h23.txt && grep -q '"verificacion_ok": "true"' $D/h23.txt && ok "hotel_h23_factura_whatsapp: instalado con verificación (reservas y facturas sin cambios)" || { cat $D/h23.txt; fallo "verificación de hotel_h23"; }
S -d nexa -At -f $A/hotel_h23_factura_whatsapp.sql >/dev/null 2>$D/err.txt && ok "hotel_h23_factura_whatsapp: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h23"; }
S -d nexa -At -f $A/hotel_h24_auditoria_casos.sql >$D/h24.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h24_auditoria_casos"; }
grep -q '"verificacion_ok": "true"' $D/h24.txt && ok "hotel_h24_auditoria_casos: instalado con verificación (reservas y totales sin cambios)" || { cat $D/h24.txt; fallo "verificación de hotel_h24"; }
S -d nexa -At -f $A/hotel_h24_auditoria_casos.sql >/dev/null 2>$D/err.txt && ok "hotel_h24_auditoria_casos: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h24"; }
S -d nexa -At -f $A/hotel_h25_aviso_simultaneo.sql >$D/h25.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h25_aviso_simultaneo"; }
grep -q '"verificacion_ok": "true"' $D/h25.txt && ok "hotel_h25_aviso_simultaneo: instalado con verificación" || { cat $D/h25.txt; fallo "verificación de hotel_h25"; }
S -d nexa -At -f $A/hotel_h25_aviso_simultaneo.sql >/dev/null 2>$D/err.txt && ok "hotel_h25_aviso_simultaneo: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h25"; }
S -d nexa -At -f $A/hotel_h26_factura_programada.sql >$D/h26.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h26_factura_programada"; }
grep -q '"programadas": 0' $D/h26.txt && grep -q '"verificacion_ok": "true"' $D/h26.txt && ok "hotel_h26_factura_programada: instalado con verificación (nada programado: la opción nace apagada)" || { cat $D/h26.txt; fallo "verificación de hotel_h26"; }
S -d nexa -At -f $A/hotel_h26_factura_programada.sql >/dev/null 2>$D/err.txt && ok "hotel_h26_factura_programada: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h26"; }
S -d nexa -At -f $A/hotel_h27_factura_por_defecto.sql >$D/h27.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala hotel_h27_factura_por_defecto"; }
grep -q '"verificacion_ok": "true"' $D/h27.txt && ok "hotel_h27_factura_por_defecto: instalado con verificación (reservas y facturas sin cambios)" || { cat $D/h27.txt; fallo "verificación de hotel_h27"; }
S -d nexa -At -f $A/hotel_h27_factura_por_defecto.sql >/dev/null 2>$D/err.txt && ok "hotel_h27_factura_por_defecto: repetirlo es seguro" || { head -4 $D/err.txt; fallo "idempotencia de hotel_h27"; }
S -d nexa -At -c "select hot.provisionar_empresa('77777777-7777-7777-7777-777777777777')" >/dev/null
[ "$(S -d nexa -At -c "select (select count(*) from hot.fel_habilitadas where empresa_id = '77777777-7777-7777-7777-777777777777') || '|' || (select count(*) from hot.config where empresa_id = '77777777-7777-7777-7777-777777777777')")" = "1|1" ] && ok "H27: una empresa nueva queda con factura de pruebas y configuración" || fallo "H27: empresa nueva sin factura"
S -d nexa -c "delete from hot.config where empresa_id = '77777777-7777-7777-7777-777777777777'" >/dev/null
# --- reversión (en orden inverso: H08 se aplica después de H09) ---
for r in H27 H26 H23 H21 H20 H19 H18 H17 H16 H15 H14 H13 H12 H11 H10 H08 H09 H07 H06 H05 H04 H03 H02; do S -d nexa -f hotel/migraciones/${r}_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión $r"; }; done
ok "reversión H21→H02 sobre la réplica de producción (con respaldo)"
S -d nexa -At -f $A/hotel_h00_h05.sql >/dev/null 2>$D/err.txt && ok "se vuelve a publicar después de revertir" || { grep -v NOTICE $D/err.txt | head -8; fallo "reaplicar tras revertir"; }
echo "HOTEL AUTO OK"
