#!/usr/bin/env bash
# NEXA Pisos · interfaz REAL (nexa/pisos.html) contra PostgreSQL LOCAL con CORE + PI00 + PI01 a través del PostgREST mínimo: gerente, vendedor y bodega con la RLS real.
# La función pisos-fel (factura de PRUEBAS, NIT/DPI, WhatsApp) se simula aquí; su lógica se prueba con PostgreSQL real en test_pisos_fel.sh. Nunca toca producción.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/pisui-$$; PORT=$((59550 + RANDOM % 90)); API=$((18300 + RANDOM % 200)); WEB=$((18500 + RANDOM % 200)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
PIDS=""; trap 'kill $PIDS 2>/dev/null || true; su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>&1; done
Q -f supabase/auto/pisos_pi00_base.sql >/dev/null 2>&1; Q -f supabase/auto/pisos_pi01_fel_pruebas.sql >/dev/null 2>&1; Q -f supabase/auto/pisos_pi03_clientes.sql >/dev/null 2>&1; Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','vende@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
Q >/dev/null <<'SQL'
do $$ declare e1 uuid; inv uuid; x text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('El Punto de la Cerámica','El Punto SA','1000001-1','dueno@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pisos');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
  perform api.invitacion_crear(e1,'vende@t.co','[{"modulo":"pisos","codigo":"vendedor"}]'::jsonb); perform api.invitacion_crear(e1,'bodega@t.co','[{"modulo":"pisos","codigo":"bodega"}]'::jsonb);
  foreach x in array array['vende@t.co','bodega@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
end $$;
SQL
[ "$(Q -At -c 'select count(*) from pis.fel_habilitadas')" = 1 ] || { echo "FALLO activar Pisos no habilitó la factura de pruebas"; exit 1; }
node pruebas/restaurante/interfaz/mini_postgrest.cjs $API $PORT r >$D/api.log 2>&1 & PIDS="$PIDS $!"
(cd nexa && python3 -m http.server $WEB >/dev/null 2>&1) & PIDS="$PIDS $!"
sleep 1.5
node pruebas/pisos/interfaz/flujo_real.cjs http://localhost:$WEB http://localhost:$API ${CAPTURAS:-} || { grep -v " ok$" $D/api.log | head -12; echo "FALLO interfaz de NEXA Pisos"; exit 1; }
N=$(Q -At -c "select count(*) filter (where tipo='venta')||' ventas, '||count(*) filter (where documento='F')||' con factura, '||(select count(*) from pis.traslados)||' traslados, '||(select count(*) from pis.cierres)||' cierre' from pis.ventas")
echo "OK    en la base local: $N"
echo "NEXA PISOS INTERFAZ OK"
