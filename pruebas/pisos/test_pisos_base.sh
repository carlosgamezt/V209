#!/usr/bin/env bash
# NEXA Pisos (módulo «pisos», esquema pis) sobre CORE: activación, roles, datos de ejemplo, venta por unidades con lotes y traslados, cotización con apartado,
# precios del servidor, escrituras solo por función, cierre del día, resumen del gerente y aislamiento entre empresas.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/pis-$$; PORT=$((59650 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f pisos/migraciones/PI00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -6; fallo "no carga PI00"; }
Q -f pisos/migraciones/PI00_base.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "PI00 no es idempotente"; }; ok "PI00 (esquema pis) carga y es idempotente sobre CORE"
Q -f pruebas/core/ayudantes.sql >/dev/null
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','vende@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'),('00000000-0000-0000-0000-0000000000b4','lector@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pisos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; s1 bigint; s2 bigint; b1 bigint; p1 bigint; pz int; a1 bigint; ex1 bigint; exb bigint; r jsonb; v1 bigint; c1 bigint; n int; x text; antes int; antesb int; tr bigint; ci bigint; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('El Punto','El Punto SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otra','Otra SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pisos'); perform api.pla_modulo_activar_manual(e2,'pisos'); perform api.pla_modulo_activar_manual(e1,'pisos');
  perform t.ok(t.q(format('select count(*) from pis.config where empresa_id in (%L, %L)', e1, e2)) = '2', 'activar el módulo prepara la configuración; repetirlo no duplica');
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
  perform api.invitacion_crear(e1,'vende@t.co','[{"modulo":"pisos","codigo":"vendedor"}]'::jsonb); perform api.invitacion_crear(e1,'bodega@t.co','[{"modulo":"pisos","codigo":"bodega"}]'::jsonb);
  perform api.invitacion_crear(e1,'lector@t.co','[{"modulo":"pisos","codigo":"lector"}]'::jsonb);
  foreach x in array array['vende@t.co','bodega@t.co','lector@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  -- datos de ejemplo
  perform t.como('vende@t.co'); perform t.ok(t.falla(format('select pis.cargar_ejemplo(%L)', e1), 'PISOS_PERMISO'), 'el vendedor no carga datos de ejemplo');
  perform t.como('dueno@t.co'); r := pis.cargar_ejemplo(e1);
  perform t.ok((select count(*) from pis.ubicaciones where empresa_id = e1) = 9 and (select count(*) from pis.productos where empresa_id = e1 and tipo = 'piso') = 9, 'el gerente carga Sucursal 1–5, Bodega 1–4 y 9 pisos (' || r::text || ')');
  perform t.ok(t.falla(format('select pis.cargar_ejemplo(%L)', e1), 'PISOS_EJEMPLO'), 'no carga el ejemplo dos veces');
  select id into s1 from pis.ubicaciones where empresa_id = e1 and codigo = 'S1'; select id into s2 from pis.ubicaciones where empresa_id = e1 and codigo = 'S2'; select id into b1 from pis.ubicaciones where empresa_id = e1 and codigo = 'B1';
  select id, piezas_caja into p1, pz from pis.productos where empresa_id = e1 and codigo = 'PO-6060-CAR'; select id into a1 from pis.productos where empresa_id = e1 and codigo = 'A1';
  perform t.ok((select precio_unidad from pis.productos where id = p1) = round(145 * 1.44 / 4, 2), 'el precio por unidad lo calcula el servidor desde el precio por m² (52.20)');
  select id, unidades into ex1, antes from pis.existencias where producto_id = p1 and ubicacion_id = s1 and lote = '2411'; select id, unidades into exb, antesb from pis.existencias where producto_id = p1 and ubicacion_id = b1 and lote = '2411';
  -- vender
  perform t.como('vende@t.co');
  perform t.ok(t.falla(format('update pis.existencias set unidades = 9999 where id = %s', ex1), 'PISOS_PERMISO'), 'el vendedor no cambia existencias a mano');
  perform t.ok(t.falla(format('insert into pis.ventas (empresa_id, ubicacion_id, tipo, numero, estado) values (%L,%s,''venta'',999,''cobrada'')', e1, s1), 'PISOS_DIRECTO'), 'una venta no se crea directo (solo con pis.vender)');
  perform t.ok(t.falla(format('select pis.vender(%L,%s,''venta'',''[{"producto":%s,"unidades":5,"origenes":[{"existencia":%s,"unidades":5}]}]'',''[]'',''{}'',''Efectivo'',''R'')', e1, b1, p1, ex1), 'PISOS_UBICACION'), 'no se vende desde una bodega');
  r := pis.vender(e1, s1, 'venta', format('[{"producto":%s,"unidades":%s,"origenes":[{"existencia":%s,"unidades":4},{"existencia":%s,"unidades":%s}]}]', p1, antes + 6, ex1, exb, antes + 2)::jsonb,
                  format('[{"producto":%s,"unidades":3}]', a1)::jsonb, '{"nit":"CF","nombre":"Juan"}'::jsonb, 'Efectivo', 'R', 0, 'Andrea');
  v1 := (r ->> 'id')::bigint;
  perform t.ok((select unidades from pis.existencias where id = ex1) = antes - 4 and (select unidades from pis.existencias where id = exb) = antesb - antes - 2, 'vender descuenta cada lote elegido (aquí y en bodega)');
  perform t.ok(jsonb_array_length(r -> 'traslados') = 1 and (select count(*) from pis.traslados where venta_id = v1 and origen_id = b1 and destino_id = s1) = 1, 'lo que viene de otra bodega crea un traslado a la sucursal');
  perform t.ok((r ->> 'recibo')::int = 1 and (r ->> 'numero')::int = 1, 'la venta lleva número y recibo correlativos');
  perform t.ok((select total from pis.ventas where id = v1) = round((antes + 6) * 52.20, 2) + 3 * 85, 'el total sale de los precios del servidor (' || (select total from pis.ventas where id = v1)::text || ')');
  perform t.ok((select unidades from pis.existencias where producto_id = a1 and ubicacion_id = s1) = 37, 'los accesorios salen de la sucursal que vende');
  perform t.ok(t.falla(format('select pis.vender(%L,%s,''venta'',''[{"producto":%s,"unidades":99999,"origenes":[{"existencia":%s,"unidades":99999}]}]'',''[]'',''{}'',''Efectivo'',''R'')', e1, s1, p1, ex1), 'PISOS_EXISTENCIA'), 'no se vende más de lo disponible');
  perform t.ok(t.falla(format('select pis.vender(%L,%s,''venta'',''[{"producto":%s,"unidades":1,"origenes":[]}]'',''[]'',''{}'',''Efectivo'',''R'',20)', e1, s1, p1), 'PISOS_DESCUENTO'), 'el vendedor no pasa del descuento máximo');
  -- cotización con apartado
  r := pis.vender(e1, s1, 'cotizacion', format('[{"producto":%s,"unidades":2,"origenes":[{"existencia":%s,"unidades":2}]}]', p1, ex1)::jsonb, '[]'::jsonb, '{"nombre":"Hotel"}'::jsonb, '', '', 0, 'Andrea', null, true);
  c1 := (r ->> 'id')::bigint;
  perform t.ok((select apartadas from pis.existencias where id = ex1) = 2 and (select vence from pis.ventas where id = c1) = pis.hoy() + 3, 'la cotización aparta las unidades por 3 días');
  r := pis.vender(e1, s1, 'venta', format('[{"producto":%s,"unidades":2,"origenes":[{"existencia":%s,"unidades":2}]}]', p1, ex1)::jsonb, '[]'::jsonb, '{"nit":"12345678","nombre":"Hotel"}'::jsonb, 'Tarjeta', 'F', 0, 'Andrea', c1);
  perform t.ok((select estado from pis.ventas where id = c1) = 'convertida' and (select apartadas from pis.existencias where id = ex1) = 0 and (select unidades from pis.existencias where id = ex1) = antes - 6, 'convertir la cotización libera el apartado y descuenta');
  perform t.ok((r ->> 'recibo') is null, 'la venta con factura no gasta número de recibo');
  -- bodega y traslados
  perform t.como('bodega@t.co');
  perform t.ok(t.falla(format('select pis.vender(%L,%s,''venta'',''[{"producto":%s,"unidades":1,"origenes":[]}]'',''[]'',''{}'',''Efectivo'',''R'')', e1, s1, p1), 'PISOS_PERMISO'), 'bodega no vende');
  perform t.ok((select count(*) from pis.ventas) = 0, 'bodega no ve las ventas');
  select id into tr from pis.traslados where venta_id = v1; perform pis.traslado_estado(tr, 'cam'); perform pis.traslado_estado(tr, 'rec');
  perform t.ok((select estado from pis.traslados where id = tr) = 'rec', 'bodega marca preparado y la sucursal recibido');
  perform t.ok(t.falla(format('select pis.traslado_estado(%s, ''prep'')', tr), 'PISOS_TRASLADO'), 'un traslado no regresa de estado');
  perform set_config('pis.op', '', true); perform t.ok(t.falla(format('update pis.traslados set estado = ''ent'' where id = %s', tr), 'PISOS_DIRECTO'), 'un traslado no cambia directo');
  r := pis.traslado_pedir(e1, s2, format('[{"existencia":%s,"unidades":%s}]', exb, pz * 2)::jsonb, 'Reposición');
  select id into tr from pis.traslados where numero = (r ->> 'numero')::int and empresa_id = e1; antes := (select unidades from pis.existencias where id = exb);
  perform pis.traslado_estado(tr, 'cam'); perform t.ok((select unidades from pis.existencias where id = exb) = antes - pz * 2, 'reposición: sale de bodega al cargar');
  perform pis.traslado_estado(tr, 'rec'); perform t.ok((select unidades from pis.existencias where producto_id = p1 and ubicacion_id = s2 and lote = '2411' and tono = 'A' and calibre = '1') >= pz * 2, 'y entra a la sucursal con el mismo lote, tono y calibre');
  -- cierre del día
  perform t.como('vende@t.co'); perform set_config('pis.op', '', true);
  perform t.ok(t.falla(format('select pis.cierre_cerrar(%L,%s,500,600)', e1, s1), 'PISOS_CIERRE'), 'si no cuadra pide una nota');
  r := pis.cierre_cerrar(e1, s1, 500, 500 + (select sum(total) from pis.ventas where empresa_id = e1 and ubicacion_id = s1 and pago = 'Efectivo' and tipo = 'venta'), '', 'Andrea');
  perform t.ok((r ->> 'ventas')::int = 2 and (r ->> 'diferencia')::numeric = 0, 'cierre: el servidor suma las ventas de hoy y cuadra (' || r::text || ')');
  perform t.ok((select (pagos ->> 'Tarjeta')::numeric from pis.cierres where id = (r ->> 'id')::bigint) > 0, 'el cierre guarda lo vendido por forma de pago');
  perform t.ok(t.falla(format('select pis.vender(%L,%s,''venta'',''[{"producto":%s,"unidades":1,"origenes":[]}]'',''[]'',''{}'',''Efectivo'',''R'')', e1, s1, p1), 'PISOS_CERRADO'), 'cerrado el día no se vende más en esa sucursal');
  perform t.ok(t.falla(format('select pis.cierre_cerrar(%L,%s,500,500,''x'')', e1, s1), 'ya est'), 'no se cierra dos veces el mismo día');
  perform t.ok(t.falla(format('select pis.cierre_reabrir(%s)', (r ->> 'id')::bigint), 'PISOS_PERMISO'), 'el vendedor no reabre el día');
  perform t.ok(t.falla(format('select pis.resumen(%L, pis.hoy() - 30, pis.hoy())', e1), 'PISOS_PERMISO'), 'el vendedor no ve el resumen del gerente');
  perform t.como('dueno@t.co'); perform pis.cierre_reabrir((r ->> 'id')::bigint);
  perform t.ok((select estado from pis.cierres where id = (r ->> 'id')::bigint) = 'reabierto', 'el gerente reabre el día y el cierre queda en la historia');
  r := pis.resumen(e1, pis.hoy() - 30, pis.hoy());
  perform t.ok(jsonb_array_length(r) >= 2 and (select sum((y ->> 't')::numeric) from jsonb_array_elements(r) y) = (select sum(total) from pis.ventas where empresa_id = e1 and tipo = 'venta'), 'el resumen del gerente cuadra con las ventas');
  perform t.ok(round((select sum((y ->> 'n')::numeric) from jsonb_array_elements(r) y)) = (select count(*) from pis.ventas where empresa_id = e1 and tipo = 'venta'), 'sumar n da el número exacto de ventas (aunque tengan varias líneas)');
  perform t.como('lector@t.co'); perform t.ok(jsonb_array_length(pis.resumen(e1, pis.hoy() - 30, pis.hoy())) >= 2, 'el lector ve el resumen');
  update pis.productos set precio_m2 = 1 where id = p1; perform t.ok((select precio_m2 from pis.productos where id = p1) = 145, 'el lector no cambia precios (la RLS no le deja tocar la fila)');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from pis.productos) + (select count(*) from pis.existencias) + (select count(*) from pis.ventas) + (select count(*) from pis.ubicaciones) = 0, 'la otra empresa no ve nada (aislamiento)');
  perform t.ok(t.falla(format('select pis.resumen(%L, pis.hoy(), pis.hoy())', e1), 'PISOS_PERMISO'), 'ni el resumen de otra empresa');
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_desactivar(e1,'pisos'); perform t.como('dueno@t.co'); perform t.ok((select count(*) from pis.productos) = 0, 'al desactivar el módulo la empresa deja de ver sus datos');
  reset role; perform t.ok((select count(*) from pis.productos where empresa_id = e1) = 15, 'y los datos se conservan');
  perform t.como(null,'aal1',null,'anon'); perform t.ok(t.falla('select * from pis.productos', 'permission denied'), 'anon no accede al esquema pis');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E "NOTICE:  OK" $D/e.txt | sed "s/^.*NOTICE:  //" | tail -3; grep -E -A3 "ERROR" $D/e.txt | head -8; fallo "pruebas de NEXA Pisos"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; ok "NEXA Pisos base: $(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones"
Q -At -c "select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='pis' and c.relkind='r' and not c.relrowsecurity" | grep -qx 0 && ok "todas las tablas de pis tienen RLS" || fallo "tabla de pis sin RLS"
Q -At -c "select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='pis' and (p.prosecdef or has_function_privilege('anon',p.oid,'execute'))" | grep -qx 0 && ok "pis: ninguna función SECURITY DEFINER ni ejecutable por anon" || fallo "función insegura en pis"
echo "NEXA PISOS BASE OK"
