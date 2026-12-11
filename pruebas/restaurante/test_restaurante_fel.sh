#!/usr/bin/env bash
# NEXA Restaurantes · R03 + función restaurante-fel de punta a punta con PostgreSQL REAL (CORE + R00 + R03) y Digifact TEST / WhatsApp SIMULADOS:
# factura de pruebas de un cobro, consulta de NIT, PDF, envío por WhatsApp, permisos por rol y aislamiento por empresa. Nunca llama a Digifact ni a Meta.
set -euo pipefail
cd "$(dirname "$0")/../.."
DENO=${DENO:-$(command -v deno || echo /tmp/denoi/node_modules/.bin/deno)}
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/resfel-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/restaurante_r00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R00"; }
Q -f supabase/auto/restaurante_r03_fel_pruebas.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "R03 no carga sin Los Fratelli"; }
Q -f supabase/auto/restaurante_r05_limpiar_opcional.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R05"; }
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "create table t.res_ids (clave text primary key, id text); grant select on t.res_ids to public"
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b5','caja@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/s.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; x text; m1 bigint; pp bigint; pl bigint; c1 bigint; c2 bigint; c3 bigint; p4 bigint; r jsonb; p1 bigint; p2 bigint; p3 bigint; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Los Fratelli','Fratelli SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro','Otro SA','2000002-2','otro@t.co');
  foreach x in array array['dueno@t.co','otro@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante');
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"restaurante","codigo":"cajero"}]'::jsonb);
  foreach x in array array['mesero@t.co','caja@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform t.como('dueno@t.co');
  insert into res.mesas (empresa_id, codigo) values (e1,'M1') returning id into m1;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Pizza de pepperoni','Pizzas',85,'cocina') returning id into pp;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Limonada','Bebidas',15,'barra') returning id into pl;
  perform t.como('mesero@t.co');
  c1 := res.abrir_cuenta(e1, m1, 2, 'Luis');
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c1, pp, 1), (e1, c1, pp, 1), (e1, c1, pl, 3);
  perform res.enviar(c1);
  c2 := res.abrir_cuenta(e1, null, 1, 'Luis');
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c2, pp, 1), (e1, c2, pl, 1);
  perform res.enviar(c2);
  c3 := res.abrir_cuenta(e1, null, 1, 'Luis'); insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c3, pl, 2); perform res.enviar(c3);
  perform t.como('caja@t.co');
  insert into res.turnos (empresa_id, fondo, abierto_por_nombre) values (e1, 500, 'Ana');
  r := res.cobrar(c1, null, 215, 0, 'efectivo', '{}', 'CF', null, 'Ana'); p1 := (r->>'pago')::bigint;
  r := res.cobrar(c2, null, 50, 5, 'tarjeta', '{}', 'CF', null, 'Ana'); p2 := (r->>'pago')::bigint;
  r := res.cobrar(c2, null, 50, 0, 'efectivo', '{}', 'CF', null, 'Ana'); p3 := (r->>'pago')::bigint;
  r := res.cobrar(c3, null, 30, 0, 'efectivo', '{}', 'CF', null, 'Ana'); p4 := (r->>'pago')::bigint;
  reset role; insert into t.res_ids values ('e1', e1), ('e2', e2), ('p1', p1), ('p2', p2), ('p3', p3), ('p4', p4);
end $$;
SQL
Q -f $D/s.sql >/dev/null 2>$D/err.txt || { grep ERROR -A3 $D/err.txt | head -5; fallo "datos de prueba"; }
OUT=$(Q -At -f supabase/auto/restaurante_r03_fel_pruebas.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "R03 con Los Fratelli"; }
echo "$OUT" | grep -q '"empresas_habilitadas": 1' || fallo "R03 no habilitó a Los Fratelli: $OUT"
Q -At -f supabase/auto/restaurante_r03_fel_pruebas.sql >/dev/null 2>$D/err.txt || fallo "R03 no es idempotente"
[ "$(Q -At -c 'select count(*) from res.fel_habilitadas')" = 1 ] || fallo "R03 duplicó la empresa habilitada"
[ "$(Q -At -c "select estado from res.mesas where codigo = 'M1'")" = libre ] || fallo "R05: con «Por limpiar» apagado la mesa debía quedar libre"; ok "R05: «Por limpiar» apagado por omisión, la mesa queda libre al cobrar"
ok "R03 carga sin y con Los Fratelli, es idempotente y solo habilita esa empresa ($OUT)"
Q -c "update res.config set datos = datos || '{\"propina_fel\": false}'::jsonb where empresa_id = (select empresa_id from res.config limit 1)" >/dev/null
O7=$(Q -At -f supabase/auto/restaurante_r07_propina_en_factura.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R07"; }
echo "$O7" | grep -q '"propina_en_factura_por_omision": true' && [ "$(Q -At -c "select count(*) from res.config where datos ->> 'propina_fel' = 'false'")" = 0 ] || fallo "R07: la propina debía quedar en la factura: $O7"
Q -c "update res.config set datos = datos || '{\"propina_fel\": false}'::jsonb where empresa_id = (select empresa_id from res.config limit 1)" >/dev/null
Q -At -f supabase/auto/restaurante_r07_propina_en_factura.sql >/dev/null 2>$D/err.txt || fallo "R07 no es idempotente"
[ "$(Q -At -c "select count(*) from res.config where datos ->> 'propina_fel' = 'false'")" = 1 ] || fallo "R07 repetido no debe pisar a quien la apagó después"
Q -c "update res.config set datos = datos - 'propina_fel'" >/dev/null
ok "R07: propina en la factura por omisión; los restaurantes existentes quedan encendidos una sola vez ($O7)"
cd pruebas/restaurante && RES_FEL_PG="postgres://postgres@127.0.0.1:$PORT/r" "$DENO" test -A restaurante_fel_test.ts
