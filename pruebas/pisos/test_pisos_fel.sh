#!/usr/bin/env bash
# NEXA Pisos · PI01 + función pisos-fel de punta a punta con PostgreSQL REAL (CORE + PI00 + PI01) y Digifact TEST / WhatsApp SIMULADOS:
# factura de pruebas de una venta, consulta de NIT, PDF, envío por WhatsApp, permisos por rol y aislamiento por empresa. Nunca llama a Digifact ni a Meta.
set -euo pipefail
cd "$(dirname "$0")/../.."
DENO=${DENO:-$(command -v deno || echo /tmp/denoi/node_modules/.bin/deno)}
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/pisfel-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/pisos_pi00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga PI00"; }
OUT=$(Q -At -f supabase/auto/pisos_pi01_fel_pruebas.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "PI01 no carga"; }
echo "$OUT" | grep -q '"empresas_habilitadas": 0' || fallo "PI01 sin empresas con Pisos no debía habilitar ninguna: $OUT"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "create table t.pis_ids (clave text primary key, id text); grant select on t.pis_ids to public"
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','vende@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pisos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/s.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; x text; s1 bigint; p1 bigint; a1 bigint; r jsonb; v1 bigint; v2 bigint; v3 bigint; v4 bigint; v5 bigint; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('El Punto','El Punto SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otra','Otra SA','2000002-2','otro@t.co');
  foreach x in array array['dueno@t.co','otro@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pisos'); perform api.pla_modulo_activar_manual(e2,'pisos');
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
  perform api.invitacion_crear(e1,'vende@t.co','[{"modulo":"pisos","codigo":"vendedor"}]'::jsonb); perform api.invitacion_crear(e1,'bodega@t.co','[{"modulo":"pisos","codigo":"bodega"}]'::jsonb);
  foreach x in array array['vende@t.co','bodega@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
  perform t.como('dueno@t.co'); perform pis.cargar_ejemplo(e1);
  select id into s1 from pis.ubicaciones where empresa_id = e1 and codigo = 'S1';
  select id into p1 from pis.productos where empresa_id = e1 and codigo = 'PO-6060-CAR'; select id into a1 from pis.productos where empresa_id = e1 and codigo = 'A1';
  perform t.como('vende@t.co');
  r := pis.vender(e1, s1, 'venta', format('[{"producto":%s,"unidades":4,"origenes":[]}]', p1)::jsonb, format('[{"producto":%s,"unidades":3}]', a1)::jsonb, '{"nit":"1234567","nombre":"Constructora X"}'::jsonb, 'Efectivo', 'F', 5, 'Andrea'); v1 := (r->>'id')::bigint;
  r := pis.vender(e1, s1, 'venta', format('[{"producto":%s,"unidades":2,"origenes":[]}]', p1)::jsonb, '[]'::jsonb, '{}'::jsonb, 'Tarjeta', 'F', 0, 'Andrea'); v2 := (r->>'id')::bigint;
  r := pis.vender(e1, s1, 'venta', format('[{"producto":%s,"unidades":1,"origenes":[]}]', p1)::jsonb, '[]'::jsonb, '{}'::jsonb, 'Efectivo', 'F', 0, 'Andrea'); v3 := (r->>'id')::bigint;
  r := pis.vender(e1, s1, 'venta', format('[{"producto":%s,"unidades":1,"origenes":[]}]', p1)::jsonb, '[]'::jsonb, '{}'::jsonb, 'Efectivo', 'F', 0, 'Andrea'); v4 := (r->>'id')::bigint;
  r := pis.vender(e1, s1, 'venta', format('[{"producto":%s,"unidades":1,"origenes":[]}]', p1)::jsonb, '[]'::jsonb, '{}'::jsonb, 'Efectivo', 'R', 0, 'Andrea'); v5 := (r->>'id')::bigint;
  reset role; insert into t.pis_ids values ('e1', e1), ('e2', e2), ('v1', v1), ('v2', v2), ('v3', v3), ('v4', v4), ('v5', v5), ('p1', p1), ('a1', a1);
end $$;
SQL
Q -f $D/s.sql >/dev/null 2>$D/err.txt || { grep ERROR -A3 $D/err.txt | head -5; fallo "datos de prueba"; }
[ "$(Q -At -c 'select count(*) from pis.fel_habilitadas')" = 2 ] || fallo "activar Pisos no habilitó la factura de pruebas"
Q -c "delete from pis.fel_habilitadas where empresa_id = (select id::uuid from t.pis_ids where clave = 'e2')" >/dev/null
OUT=$(Q -At -f supabase/auto/pisos_pi01_fel_pruebas.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "PI01 no es idempotente"; }
echo "$OUT" | grep -q '"empresas_habilitadas": 2' || fallo "PI01 debía habilitar las empresas con Pisos activo: $OUT"
Q -c "delete from pis.fel_habilitadas where empresa_id = (select id::uuid from t.pis_ids where clave = 'e2')" >/dev/null
[ "$(Q -At -c "select has_function_privilege('authenticated','pis.fel_marcar(bigint,text,text)','execute')")" = f ] || fallo "authenticated puede marcar facturas"
ok "PI01 carga, es idempotente, habilita al activar el módulo y fel_marcar es solo del servidor ($OUT)"
cd pruebas/pisos && PIS_FEL_PG="postgres://postgres@127.0.0.1:$PORT/r" "$DENO" test -A pisos_fel_test.ts
