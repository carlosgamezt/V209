#!/usr/bin/env bash
# NEXA Pisos · PI03 (clientes guardados) con PostgreSQL REAL (CORE + PI00 + PI01 + PI02): catálogo de ejemplo y requerimientos de las demás sucursales
# solo en empresas con Pisos activo y sin productos; idempotente; el botón «Cargar datos de ejemplo» sigue igual; las funciones internas no las ejecuta ningún usuario.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/piscli-$$; PORT=$((59650 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/pisos_pi00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga PI00"; }
Q -f supabase/auto/pisos_pi01_fel_pruebas.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga PI01"; }
Q -f supabase/auto/pisos_pi03_clientes.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "PI03 no carga"; }
ok "PI03 carga"
Q -f pruebas/core/ayudantes.sql >/dev/null
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','vende@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pisos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || true
# e1 = empresa de Carlos con Pisos activo y vacía; e2 = empresa con Pisos y productos propios (no se toca); e3 = sin Pisos (no se toca)
Q >/dev/null 2>$D/err.txt <<'SQL' || { grep -v NOTICE $D/err.txt | head -5; fallo "no prepara empresas"; }
create table t.pd_ids (clave text primary key, id uuid); grant select on t.pd_ids to public;
do $$ declare e1 uuid; e2 uuid; e3 uuid; inv uuid; x text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('El Punto','El Punto SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otra','Otra SA','2000002-2','otro@t.co');
  e3 := api.pla_empresa_crear('Sin pisos','Sin pisos SA','3000003-3','vende@t.co');
  foreach x in array array['dueno@t.co','otro@t.co','vende@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pisos'); perform api.pla_modulo_activar_manual(e2,'pisos');
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
  insert into pis.productos (empresa_id, tipo, codigo, nombre, categoria, unidad, precio_unidad) values (e2, 'accesorio', 'MIO', 'Producto propio', 'Accesorio', 'pieza', 10);
  reset role; insert into t.pd_ids values ('e1', e1), ('e2', e2), ('e3', e3);
end $$;
SQL
ok "empresas preparadas"

Q >/dev/null 2>$D/err.txt <<'SQL' || { grep -v NOTICE $D/err.txt | head -5; fallo "no prepara ventas"; }
do $$ declare e1 uuid := (select id from t.pd_ids where clave='e1'); inv uuid; x text; s1 bigint; a1 bigint; r jsonb; begin
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
  perform api.invitacion_crear(e1,'bodega@t.co','[{"modulo":"pisos","codigo":"bodega"}]'::jsonb);
  reset role; select id into inv from core.invitaciones where email='bodega@t.co'; perform t.como('bodega@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('dueno@t.co'); perform pis.cargar_ejemplo(e1);
  select id into s1 from pis.ubicaciones where empresa_id=e1 and codigo='S1'; select id into a1 from pis.productos where empresa_id=e1 and codigo='A1';
  r := pis.vender(e1, s1, 'venta', '[]'::jsonb, format('[{"producto":%s,"unidades":1}]', a1)::jsonb, '{"nit":"1234567","nombre":"Constructora X","tel":"5555 1234"}'::jsonb, 'Efectivo', 'F', 0, 'Ana');
  r := pis.vender(e1, s1, 'venta', '[]'::jsonb, format('[{"producto":%s,"unidades":1}]', a1)::jsonb, '{"nit":"1234567","nombre":"Constructora X, S.A."}'::jsonb, 'Tarjeta', 'R', 0, 'Ana');
  r := pis.vender(e1, s1, 'venta', '[]'::jsonb, format('[{"producto":%s,"unidades":1}]', a1)::jsonb, '{}'::jsonb, 'Efectivo', 'R', 0, 'Ana');
  r := pis.vender(e1, s1, 'cotizacion', '[]'::jsonb, format('[{"producto":%s,"unidades":1}]', a1)::jsonb, '{"nit":"7654321","nombre":"Maestro Y"}'::jsonb, '', '', 0, 'Ana');
  perform pis.cliente_tel((select max(id) from pis.ventas where empresa_id=e1 and cliente_nit='1234567'), '4444 9999');
end $$;
SQL
V() { Q -At -c "$1"; }; E1="(select id from t.pd_ids where clave='e1')"
[ "$(V "select count(*) from pis.clientes where empresa_id=$E1")" = 2 ] && ok "2 clientes guardados (CF no se guarda)" || fallo "clientes: $(V "select count(*) from pis.clientes")"
[ "$(V "select nombre||'|'||tel||'|'||compras from pis.clientes where empresa_id=$E1 and nit='1234567'")" = "Constructora X, S.A.|4444 9999|2" ] && ok "nombre más reciente, teléfono del WhatsApp y 2 compras" || fallo "cliente 1234567: $(V "select nombre||'|'||tel||'|'||compras from pis.clientes where nit='1234567'")"
[ "$(V "select compras from pis.clientes where empresa_id=$E1 and nit='7654321'")" = 0 ] && ok "la cotización guarda el cliente sin contar compra" || fallo "cotización"
L() { Q -At -c "begin; select t.como('$1'); $2; rollback;" 2>&1 | tail -1; }
LE() { Q -At -c "begin; select t.como('$1'); $2; rollback;" 2>&1 || true; }
[ "$(L dueno@t.co "select count(*) from pis.clientes")" = 2 ] && ok "el gerente ve sus clientes" || fallo "gerente no ve"
[ "$(L bodega@t.co "select count(*) from pis.clientes")" = 0 ] && ok "bodega no ve clientes" || fallo "bodega ve clientes"
[ "$(L otro@t.co "select count(*) from pis.clientes")" = 0 ] && ok "otra empresa no ve los clientes" || fallo "otra empresa ve"
LE dueno@t.co "insert into pis.clientes (empresa_id, nit, nombre) values ($E1, '999', 'X')" | grep -q PISOS_DIRECTO && ok "no se escribe directo (PISOS_DIRECTO)" || fallo "insert directo"
LE dueno@t.co "select pis.cliente_guardar()" | grep -qi "permission denied" && ok "cliente_guardar no la ejecuta ningún usuario" || fallo "cliente_guardar ejecutable"
LE bodega@t.co "select pis.cliente_tel((select min(id) from pis.ventas), '5555 1234')" | grep -qE "PISOS_PERMISO|PISOS_VENTA" && ok "bodega no cambia teléfonos" || fallo "bodega cliente_tel"
Q -f supabase/auto/pisos_pi03_clientes.sql >/dev/null 2>$D/err.txt && [ "$(V "select count(*) from pis.clientes")" = 2 ] && ok "PI03 dos veces = mismo resultado" || fallo "PI03 no idempotente"
echo "NEXA PISOS CLIENTES OK"
