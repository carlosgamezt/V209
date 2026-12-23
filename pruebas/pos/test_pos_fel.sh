#!/usr/bin/env bash
# NEXA POS · P04 + función pos-fel de punta a punta con PostgreSQL REAL (CORE + P00–P04) y Digifact TEST / WhatsApp SIMULADOS:
# factura de pruebas de una venta, consulta de NIT, PDF, envío por WhatsApp, permisos por rol y aislamiento por empresa. Nunca llama a Digifact ni a Meta.
set -euo pipefail
cd "$(dirname "$0")/../.."
DENO=${DENO:-$(command -v deno || echo /tmp/denoi/node_modules/.bin/deno)}
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/posfel-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in P00_catalogo_inventario P01_ventas_credito P02_avisos P03_caja_control; do Q -f pos/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
OUT=$(Q -At -f pos/migraciones/P04_fel_pruebas.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "P04 no carga"; }
echo "$OUT" | grep -q '"empresas_habilitadas": 0' || fallo "P04 sin empresas con POS no debía habilitar ninguna: $OUT"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "create table t.pos_ids (clave text primary key, id text); grant select on t.pos_ids to public"
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','vende@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/s.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; x text; td bigint; p1 bigint; p2 bigint; r jsonb; v1 bigint; v2 bigint; v3 bigint; v4 bigint; v5 bigint; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('La Esquina','La Esquina SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otra','Otra SA','2000002-2','otro@t.co');
  foreach x in array array['dueno@t.co','otro@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pos'); perform api.pla_modulo_activar_manual(e2,'pos');
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"pos","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'vende@t.co','[{"modulo":"pos","codigo":"cajero"}]'::jsonb); perform api.invitacion_crear(e1,'bodega@t.co','[{"modulo":"pos","codigo":"bodega"}]'::jsonb);
  foreach x in array array['vende@t.co','bodega@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"pos","codigo":"administrador"}]'::jsonb);
  perform t.como('dueno@t.co'); select id into td from pos.tiendas where empresa_id = e1;
  insert into pos.productos (empresa_id, codigo, nombre, costo, precio) values (e1,'750100001','Arroz 1 lb',4.90,6.50) returning id into p1;
  insert into pos.productos (empresa_id, codigo, nombre, costo, precio) values (e1,'750200002','Gaseosa 2.5 L',13.50,18) returning id into p2;
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit) values (e1,td,p1,'inicial',100,4.9),(e1,td,p2,'inicial',50,13.5);
  perform t.como('vende@t.co'); perform pos.abrir_turno(td, 100);
  r := pos.vender(td, format('[{"producto_id":%s,"cantidad":4},{"producto_id":%s,"cantidad":2,"descuento":5}]', p1, p2)::jsonb, '[{"metodo":"Efectivo","monto":100}]'::jsonb); v1 := (r->>'venta_id')::bigint;
  r := pos.vender(td, format('[{"producto_id":%s,"cantidad":1}]', p2)::jsonb, '[{"metodo":"Tarjeta","monto":18,"boleta":"1"}]'::jsonb); v2 := (r->>'venta_id')::bigint;
  r := pos.vender(td, format('[{"producto_id":%s,"cantidad":1}]', p1)::jsonb, '[{"metodo":"Efectivo","monto":6.5}]'::jsonb); v3 := (r->>'venta_id')::bigint;
  r := pos.vender(td, format('[{"producto_id":%s,"cantidad":2}]', p1)::jsonb, '[{"metodo":"Efectivo","monto":13}]'::jsonb); v4 := (r->>'venta_id')::bigint;
  r := pos.vender(td, format('[{"producto_id":%s,"cantidad":3}]', p1)::jsonb, '[{"metodo":"Efectivo","monto":19.5}]'::jsonb); v5 := (r->>'venta_id')::bigint;
  perform t.como('dueno@t.co'); perform pos.anular_venta(v5, 'Prueba anulada');
  reset role; insert into t.pos_ids values ('e1', e1), ('e2', e2), ('v1', v1), ('v2', v2), ('v3', v3), ('v4', v4), ('v5', v5);
end $$;
SQL
Q -f $D/s.sql >/dev/null 2>$D/err.txt || { grep ERROR -A3 $D/err.txt | head -5; fallo "datos de prueba"; }
[ "$(Q -At -c 'select count(*) from pos.fel_habilitadas')" = 2 ] || fallo "activar POS no habilitó la factura de pruebas"
Q -c "delete from pos.fel_habilitadas where empresa_id = (select id::uuid from t.pos_ids where clave = 'e2')" >/dev/null
OUT=$(Q -At -f pos/migraciones/P04_fel_pruebas.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "P04 no es idempotente"; }
echo "$OUT" | grep -q '"empresas_habilitadas": 2' || fallo "P04 debía habilitar las empresas con POS activo: $OUT"
Q -c "delete from pos.fel_habilitadas where empresa_id = (select id::uuid from t.pos_ids where clave = 'e2')" >/dev/null
[ "$(Q -At -c "select has_function_privilege('authenticated','pos.fel_marcar(bigint,text,text)','execute')")" = f ] || fallo "authenticated puede marcar facturas"
ok "P04 carga, es idempotente, habilita al activar el módulo y fel_marcar es solo del servidor ($OUT)"
cd pruebas/pos && POS_FEL_PG="postgres://postgres@127.0.0.1:$PORT/r" "$DENO" test -A pos_fel_test.ts
