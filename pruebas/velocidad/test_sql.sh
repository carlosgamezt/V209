#!/usr/bin/env bash
# Prueba LOCAL de supabase/auto/pa_velocidad.sql: idempotencia, permisos, quién escribe y quién lee, tamaño, interruptor y reversión.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/vel-pg-$$; PORT=$((58100 + RANDOM % 150))
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q -f pruebas/egress/rls_real/01_esquema_y_ayudantes.sql >/dev/null
Q <<'SQL'
create schema if not exists core; create schema if not exists api; grant usage on schema api to authenticated; revoke all on schema core from public;
create table core.plataforma_admins (user_id uuid primary key, activo boolean not null default true);
insert into core.plataforma_admins values ('00000000-0000-0000-0000-00000000000a', true), ('00000000-0000-0000-0000-00000000000e', false);
insert into public.pa_profiles (auth_id, user_id, role, region, branch) values
 ('00000000-0000-0000-0000-00000000000a', 'carlos', 'admin', null, null),
 ('00000000-0000-0000-0000-00000000000b', 'suc214', 'sucursal', '2', 'HUEHUE 214'),
 ('00000000-0000-0000-0000-00000000000c', 'sup2', 'supervisor', '2', null);
SQL

COMO() { Q -At -c "set role authenticated; select set_config('request.jwt.claim.sub', '$1', false); $2" | tail -1; }
Q -f supabase/auto/pa_velocidad.sql >/dev/null && ok "se aplica" || fallo "paso anterior"
Q -f supabase/auto/pa_velocidad.sql >/dev/null && ok "es idempotente (segunda vez sin error)" || fallo "paso anterior"
DAT='{"v":"v735","m":{"dash|c|4g|0":[0,3,1,0,0,0,0,0,0,0,0],"abrir|c|4g|0":[0,0,0,0,0,1,2,1,0,0,0]}}'
[ "$(COMO 00000000-0000-0000-0000-00000000000b "select api.pa_velocidad_registrar(current_date - 1, '$DAT')->>'ok'")" = true ] && ok "la sucursal registra su resumen" || fallo "paso anterior"
COMO 00000000-0000-0000-0000-00000000000b "select api.pa_velocidad_registrar(current_date - 1, '$DAT')" >/dev/null && [ "$(Q -At -c "select count(*) from pa_vel.resumen")" = 1 ] && ok "una sola fila por usuario y día (repetir actualiza)" || fallo "paso anterior"
[ "$(Q -At -c "select rol||'/'||region||'/'||sucursal||'/'||version from pa_vel.resumen")" = "sucursal/2/HUEHUE 214/v735" ] && ok "rol, región y sucursal los pone el servidor" || fallo "paso anterior"
if COMO 00000000-0000-0000-0000-00000000000b "select api.pa_velocidad_listar(30)" >/dev/null 2>&1; then fallo "la sucursal pudo leer"; else ok "la sucursal NO puede leer"; fi
if COMO 00000000-0000-0000-0000-00000000000c "select api.pa_velocidad_listar(30)" >/dev/null 2>&1; then fallo "el supervisor pudo leer"; else ok "el supervisor NO puede leer"; fi
if COMO 00000000-0000-0000-0000-00000000000e "select api.pa_velocidad_listar(30)" >/dev/null 2>&1; then fallo "admin de plataforma inactivo pudo leer"; else ok "un administrador de plataforma inactivo NO puede leer"; fi
[ "$(COMO 00000000-0000-0000-0000-00000000000a "select jsonb_array_length(api.pa_velocidad_listar(30)->'filas')")" = 1 ] && ok "el creador lee los resúmenes" || fallo "paso anterior"
if COMO 00000000-0000-0000-0000-00000000000b "select count(*) from pa_vel.resumen" >/dev/null 2>&1; then fallo "tabla accesible directo"; else ok "la tabla no se puede leer directo"; fi
if COMO 00000000-0000-0000-0000-00000000000d "select api.pa_velocidad_registrar(current_date, '$DAT')" >/dev/null 2>&1; then fallo "sin perfil registró"; else ok "sin perfil de Planes no registra"; fi
if Q -At -c "set role anon; select api.pa_velocidad_registrar(current_date, '$DAT')" >/dev/null 2>&1; then fallo "anon registró"; else ok "anon no puede usarla"; fi
if COMO 00000000-0000-0000-0000-00000000000b "select api.pa_velocidad_registrar(current_date - 30, '$DAT')" >/dev/null 2>&1; then fallo "aceptó día viejo"; else ok "rechaza días de hace más de 8 días"; fi
BIG=$(python3 -c "import json;print(json.dumps({'v':'x','m':{('k%d'%i):list(range(30)) for i in range(400)}}))")
if COMO 00000000-0000-0000-0000-00000000000b "select api.pa_velocidad_registrar(current_date, '$BIG')" >/dev/null 2>&1; then fallo "aceptó un resumen enorme"; else ok "rechaza resúmenes de más de 16 KB"; fi
if COMO 00000000-0000-0000-0000-00000000000b "select api.pa_velocidad_activar(false)" >/dev/null 2>&1; then fallo "la sucursal apagó"; else ok "solo el creador puede apagar"; fi
COMO 00000000-0000-0000-0000-00000000000a "select api.pa_velocidad_activar(false)" >/dev/null
[ "$(COMO 00000000-0000-0000-0000-00000000000c "select api.pa_velocidad_registrar(current_date, '$DAT')->>'activo'")" = false ] && [ "$(Q -At -c "select count(*) from pa_vel.resumen")" = 1 ] && ok "apagado: responde activo:false y no guarda" || fallo "paso anterior"
COMO 00000000-0000-0000-0000-00000000000a "select api.pa_velocidad_activar(true)" >/dev/null
Q -c "insert into pa_vel.resumen (dia, auth_id, datos) values (current_date - 120, '00000000-0000-0000-0000-00000000000c', '{\"m\":{}}')"
COMO 00000000-0000-0000-0000-00000000000c "select api.pa_velocidad_registrar(current_date, '$DAT')" >/dev/null
[ "$(Q -At -c "select count(*) from pa_vel.resumen where dia < current_date - 90")" = 0 ] && ok "borra lo de más de 90 días" || fallo "paso anterior"
Q -f supabase/auto/pa_velocidad.sql >/dev/null && [ "$(Q -At -c "select count(*) from pa_vel.resumen")" = 2 ] && ok "volver a correrla conserva los datos" || fallo "paso anterior"
H=$(Q -At -c "select md5(string_agg(t::text,'')) from public.pa_profiles t")
Q -f supabase/propuestas/velocidad/reversion_pa_velocidad.sql >/dev/null && [ "$(Q -At -c "select count(*) from pa_vel.resumen_respaldo")" = 2 ] && [ "$(Q -At -c "select count(*) from pg_proc where proname like 'pa_velocidad_%'")" = 0 ] && ok "reversión: quita las funciones y deja respaldo" || fallo "paso anterior"
[ "$(Q -At -c "select md5(string_agg(t::text,'')) from public.pa_profiles t")" = "$H" ] && ok "pa_profiles intacto" || fallo "paso anterior"
Q -f supabase/auto/pa_velocidad.sql >/dev/null && ok "se puede volver a aplicar tras la reversión" || fallo "paso anterior"
echo "TODO OK"
