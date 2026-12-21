#!/usr/bin/env bash
# NEXA POS P03–P04 sobre CORE (PostgreSQL local efímero, nunca producción): turnos y cierre de caja, clave del encargado, anular con clave, devolución parcial, precio por mayor, descuento con tope, reporte, conteo y contexto de factura.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/pos-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database p"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d p -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
MIG="P00_catalogo_inventario P01_ventas_credito P02_avisos P03_caja_control P04_fel_pruebas"
for r in 1 2; do for h in $MIG; do Q -f pos/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h (vuelta $r)"; }; done; done; ok "P00 a P04 cargan sobre CORE y son idempotentes"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','caja@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b5','lector@t.co'),('00000000-0000-0000-0000-0000000000b6','cobros@t.co'),('00000000-0000-0000-0000-0000000000b7','enc@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }; ok "CORE acepta el manifiesto de POS"
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; c text; tda bigint; tdb bigint; cat bigint; prv bigint; arroz bigint; aceite bigint; gas bigint; cli bigint; cli2 bigint; j jsonb; v1 bigint; cr1 bigint; ab bigint; x bigint; n numeric; tr bigint; v2 bigint; v3 bigint; i int; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Tienda Uno','Uno SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Tienda Dos','Dos SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pos'); perform api.pla_modulo_activar_manual(e2,'pos');
  reset role; perform t.ok((select count(*) from pos.config) = 2 and (select count(*) from pos.tiendas where nombre = 'Tienda principal') = 2, 'al activar POS, CORE aprovisiona la configuración y una tienda por empresa');
  perform t.como('dueno@t.co');
  perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"pos","codigo":"cajero"}]'::jsonb); perform api.invitacion_crear(e1,'bodega@t.co','[{"modulo":"pos","codigo":"bodega"}]'::jsonb);
  perform api.invitacion_crear(e1,'lector@t.co','[{"modulo":"pos","codigo":"lector"}]'::jsonb); perform api.invitacion_crear(e1,'cobros@t.co','[{"modulo":"pos","codigo":"cobros"}]'::jsonb); perform api.invitacion_crear(e1,'enc@t.co','[{"modulo":"pos","codigo":"encargado"}]'::jsonb);
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"pos","codigo":"administrador"}]'::jsonb);
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b4','[{"modulo":"core","codigo":"propietario"},{"modulo":"pos","codigo":"administrador"}]'::jsonb);
  foreach c in array array['caja@t.co','bodega@t.co','lector@t.co','cobros@t.co','enc@t.co'] loop reset role; select id into inv from core.invitaciones where email=c; perform t.como(c); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('dueno@t.co');
  select id into tda from pos.tiendas where empresa_id = e1;
  insert into pos.categorias (empresa_id, nombre) values (e1,'Abarrotes') returning id into cat;
  insert into pos.productos (empresa_id, codigo, nombre, categoria_id, costo, precio, precio_mayor, cantidad_mayor) values (e1,'750100001','Arroz 1 lb',cat,4.90,6.50,6.00,12) returning id into arroz;
  insert into pos.productos (empresa_id, codigo, nombre, categoria_id, costo, precio) values (e1,'750200002','Gaseosa 2.5 L',cat,13.50,18) returning id into gas;
  perform t.como('bodega@t.co');
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, referencia) values (e1,tda,arroz,'inicial',100,4.90,'Conteo'),(e1,tda,gas,'compra',30,13.50,'FAC 1');
  -- turnos
  perform t.como('caja@t.co');
  perform set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"email":"caja@t.co"}')::text, true);   -- como el JWT real de Supabase (trae el correo)
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[{"metodo":"Efectivo","monto":10}]''::jsonb)', tda, arroz), 'POS_TURNO'), 'sin turno abierto no se vende (exigir_turno por omisión)');
  j := pos.abrir_turno(tda, 500); tr := (j ->> 'turno_id')::bigint;
  perform t.ok((j ->> 'fondo')::numeric = 500 and (j ->> 'efectivo_esperado')::numeric = 500 and j ->> 'usuario' = 'caja', 'abrir turno con fondo Q500: esperado Q500, nombre del cajero del correo');
  perform t.ok((pos.abrir_turno(tda, 999) ->> 'turno_id')::bigint = tr, 'abrir otra vez devuelve el mismo turno (uno abierto por cajero y tienda)');
  perform t.ok(t.falla(format('update pos.turnos set fondo = 1 where id = %s', tr), 'permission denied'), 'el fondo no se cambia a mano');
  perform t.ok(t.falla(format('update pos.turnos set estado = ''cerrado'' where id = %s', tr), 'POS_HISTORIAL'), 'el turno se cierra solo con la función');
  -- venta con precio por mayor y descuento
  j := pos.vender(tda, format('[{"producto_id":%s,"cantidad":12},{"producto_id":%s,"cantidad":2,"descuento":5}]', arroz, gas)::jsonb, '[{"metodo":"Efectivo","monto":200}]'::jsonb); v1 := (j ->> 'venta_id')::bigint;
  perform t.ok((j ->> 'total')::numeric = 106.20 and (j ->> 'cambio')::numeric = 93.80 and (j ->> 'turno_id')::bigint = tr, 'venta: 12 arroz por mayor a Q6.00 + 2 gaseosas con 5 % = Q106.20, cambio Q93.80, ligada al turno');
  perform t.ok((select precio from pos.venta_lineas where venta_id = v1 and producto_id = arroz) = 6.00 and (select precio_lista from pos.venta_lineas where venta_id = v1 and producto_id = arroz) = 6.50, 'la línea guarda el precio por mayor aplicado y el de lista');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1,"descuento":6}]''::jsonb, ''[{"metodo":"Efectivo","monto":20}]''::jsonb)', tda, gas), 'POS_DESCUENTO'), 'el cajero no pasa de su tope de descuento (5 %)');
  j := pos.vender(tda, format('[{"producto_id":%s,"cantidad":1}]', gas)::jsonb, '[{"metodo":"Tarjeta","monto":18,"boleta":"482913"}]'::jsonb); v2 := (j ->> 'venta_id')::bigint;
  j := pos.turno_resumen(tr);
  perform t.ok((j ->> 'efectivo_esperado')::numeric = 606.20 and (j ->> 'ventas')::int = 2 and (select (m ->> 'neto')::numeric from jsonb_array_elements(j -> 'metodos') m where m ->> 'metodo' = 'Tarjeta') = 18, 'resumen del turno: esperado Q500 + Q106.20 = Q606.20; tarjeta Q18');
  -- anular con clave
  perform t.ok(t.falla(format('select pos.anular_venta(%s, ''x'')', v2), 'POS_SIN_PERMISO'), 'el cajero no anula sin clave (como antes)');
  j := pos.anular_con_clave(v2, 'Cliente se arrepintió', '4821');
  perform t.ok((j ->> 'ok')::boolean is false and j ->> 'error' like 'POS_CLAVE:%', 'sin clave del encargado registrada, ninguna clave sirve');
  perform t.ok(t.falla(format('select pos.fijar_clave(%L, ''4821'')', e1), 'POS_SIN_PERMISO'), 'el cajero no puede fijar una clave de autorización');
  perform t.como('enc@t.co');
  perform t.ok(t.falla(format('select pos.fijar_clave(%L, ''1234'')', e1), 'POS_CLAVE') and t.falla(format('select pos.fijar_clave(%L, ''77'')', e1), 'POS_CLAVE'), 'clave débil o corta: rechazada');
  perform pos.fijar_clave(e1, '4821'); perform t.ok(pos.tiene_clave(e1), 'el encargado fija su clave de 4 números');
  perform t.ok(t.falla('select hash from pos.claves', 'permission denied') and t.falla('select sal from pos.claves', 'permission denied'), 'ni el mismo encargado puede leer el hash o la sal');
  perform t.como('caja@t.co');
  perform t.ok(t.falla('select count(*) from pos.claves where false', 'x') is false and (select count(*) from pos.claves) = 0, 'el cajero no ve claves de otros');
  perform t.ok(t.falla('select count(*) from pos.clave_intentos', 'permission denied'), 'nadie lee los intentos de clave');
  j := pos.anular_con_clave(v2, 'Cliente se arrepintió', '4821');
  perform t.ok((j ->> 'ok')::boolean and (j ->> 'autorizado_por')::uuid = '00000000-0000-0000-0000-0000000000b7' and (select estado from pos.ventas where id = v2) = 'anulada', 'el cajero anula con la clave del encargado; queda quién autorizó');
  perform t.ok((select anulada_por from pos.ventas where id = v2) = '00000000-0000-0000-0000-0000000000b2' and (select autorizado_por from pos.ventas where id = v2) = '00000000-0000-0000-0000-0000000000b7', 'queda quién pidió (cajero) y quién autorizó (encargado)');
  perform t.ok((select cantidad from pos.existencias where tienda_id = tda and producto_id = gas) = 28, 'la anulación devolvió la gaseosa al inventario');
  -- devolución parcial
  select id into x from pos.venta_lineas where venta_id = v1 and producto_id = gas;
  j := pos.devolver(v1, format('[{"linea_id":%s,"cantidad":1}]', x)::jsonb, 'Botella dañada', '0000');
  perform t.ok((j ->> 'ok')::boolean is false, 'devolver con clave equivocada: no pasa');
  j := pos.devolver(v1, format('[{"linea_id":%s,"cantidad":1}]', x)::jsonb, 'Botella dañada', '4821');
  perform t.ok((j ->> 'ok')::boolean and (j ->> 'total')::numeric = 17.10 and j ->> 'numero' like 'D-%', 'devolución parcial de 1 gaseosa: Q17.10 (con el 5 % que tuvo)');
  perform t.ok((select cantidad from pos.existencias where tienda_id = tda and producto_id = gas) = 29 and (select devuelto from pos.ventas where id = v1) = 17.10, 'la gaseosa volvió al inventario y la venta marca Q17.10 devueltos');
  perform t.ok(t.falla(format('select pos.devolver(%s, ''[{"linea_id":%s,"cantidad":2}]''::jsonb, ''otra'', ''4821'')', v1, x), 'solo quedan 1'), 'no se devuelve más de lo vendido');
  perform t.ok(t.falla(format('select pos.anular_con_clave(%s, ''x'', ''4821'')', v1), 'ya tiene devoluciones'), 'una venta con devoluciones ya no se anula entera');
  perform t.ok((pos.turno_resumen(tr) ->> 'efectivo_esperado')::numeric = 589.10, 'el esperado del turno baja con la devolución en efectivo (Q606.20 − Q17.10)');
  -- intentos fallidos: 5 en 15 minutos bloquean
  for i in 1..5 loop j := pos.devolver(v1, format('[{"linea_id":%s,"cantidad":1}]', x)::jsonb, 'x', '9999'); end loop;
  j := pos.devolver(v1, format('[{"linea_id":%s,"cantidad":1}]', x)::jsonb, 'otra', '4821');
  perform t.ok((j ->> 'error') like 'POS_CLAVE_BLOQUEADA%', 'tras 5 claves equivocadas, aunque la siguiente sea correcta queda bloqueado 15 minutos');
  -- cierre
  perform t.ok(t.falla(format('select pos.cerrar_turno(%s, ''{"100":5}''::jsonb)', tr), 'POS_NOTA'), 'si no cuadra, el cierre exige nota');
  perform t.ok(t.falla(format('select pos.cerrar_turno(%s, ''{"300":1}''::jsonb)', tr), 'denominación'), 'solo billetes y monedas de Guatemala');
  j := pos.cerrar_turno(tr, '{"200":2,"100":1,"50":1,"20":1,"10":1,"5":1,"1":4,"0.10":1}'::jsonb, 'Falta un centavo... no: sobra');
  perform t.ok(j ->> 'estado' = 'cerrado' and (j ->> 'contado')::numeric = 589.10 and (j ->> 'diferencia')::numeric = 0, 'cierre: contado Q589.10 = esperado, diferencia 0');
  perform t.ok(t.falla(format('select pos.cerrar_turno(%s, ''{"100":1}''::jsonb, ''x'')', tr), 'ya está cerrado'), 'un turno cerrado no se vuelve a cerrar');
  -- reporte
  perform t.ok(t.falla(format('select pos.reporte_ventas(%s, pos.hoy(), pos.hoy())', tda), 'x') is false, 'el cajero (ventas.ver) puede ver el reporte');
  j := pos.reporte_ventas(tda, pos.hoy() - 7, pos.hoy());
  perform t.ok((j ->> 'ventas')::int = 1 and (j ->> 'vendido')::numeric = 89.10 and (j ->> 'anuladas')::int = 1 and (j ->> 'devuelto')::numeric = 17.10, 'reporte: 1 venta válida, Q106.20 − Q17.10 devueltos = Q89.10, 1 anulada');
  perform t.ok((j ->> 'ganancia')::numeric = 89.10 - (12 * 4.90 + 1 * 13.50), 'ganancia bruta = vendido − costo (12 arroz y 1 gaseosa que se quedó)');
  perform t.ok(jsonb_array_length(j -> 'top') = 2 and (j -> 'por_cajero' -> 0 ->> 'cajero') = 'caja', 'más vendidos y ventas por cajero (nombre del turno)');
  perform t.ok(t.falla(format('select pos.reporte_ventas(%s, pos.hoy() - 400, pos.hoy())', tda), 'POS_RANGO'), 'el rango máximo es un año');
  -- conteo
  perform t.ok(t.falla(format('select pos.ajustar_conteo(%s, ''[{"producto_id":%s,"contado":80}]''::jsonb, ''Conteo'')', tda, arroz), 'POS_SIN_PERMISO'), 'el cajero no ajusta inventario por conteo');
  perform t.como('bodega@t.co');
  j := pos.ajustar_conteo(tda, format('[{"producto_id":%s,"contado":80},{"producto_id":%s,"contado":29}]', arroz, gas)::jsonb, 'Conteo 21-dic');
  perform t.ok((j ->> 'ajustados')::int = 1 and (j ->> 'faltante')::numeric = 39.20 and (select cantidad from pos.existencias where tienda_id = tda and producto_id = arroz) = 80, 'conteo: arroz 88 → 80 (faltan 8 = Q39.20), la gaseosa cuadra; un solo ajuste');
  -- otra empresa
  perform t.como('otro@t.co');
  perform t.ok((select count(*) from pos.turnos) = 0 and (select count(*) from pos.devoluciones) = 0, 'otra empresa no ve turnos ni devoluciones ajenas');
  j := pos.autoriza_clave(e1, '4821'); perform t.ok((j ->> 'ok')::boolean is false and j ->> 'error' like 'POS_SIN_PERMISO%', 'quien no vende en la empresa no puede probar claves');
  -- factura: contexto
  perform t.como('caja@t.co');
  j := pos.abrir_turno(tda, 0);
  j := pos.vender(tda, format('[{"producto_id":%s,"cantidad":2,"descuento":5}]', gas)::jsonb, '[{"metodo":"Efectivo","monto":34.20}]'::jsonb); v3 := (j ->> 'venta_id')::bigint;
  j := pos.fel_contexto(v3);
  perform t.ok((j ->> 'puede_certificar')::boolean and j -> 'lineas' -> 0 ->> 'precioUnitario' = '18.00' and j -> 'lineas' -> 0 ->> 'descuento' = '1.80' and (j ->> 'total')::numeric = 34.20, 'contexto de factura: 2 × Q18.00 con Q1.80 de descuento = Q34.20');
  perform t.ok(t.falla(format('select pos.fel_contexto(%s)', v1), 'devoluciones'), 'una venta con devoluciones no se factura después');
  perform t.ok(t.falla(format('select pos.fel_marcar(%s, ''ABCD1234'', ''12345'')', v3), 'permission denied'), 'la app no marca facturas (solo el servidor)');
  perform t.ok(t.falla('select count(*) from pos.fel_operaciones', 'permission denied') and t.falla('select count(*) from pos.fel_habilitadas', 'permission denied'), 'las tablas internas de la factura no son legibles');
  reset role; perform t.ok((select count(*) from pos.fel_habilitadas) = 2, 'las 2 empresas con POS activo quedaron habilitadas para factura de PRUEBAS');
end $$;
SQL
Q -f $D/t.sql > $D/e.txt 2>&1 || { grep "NOTICE:  OK" $D/e.txt | tail -2; grep -E "FALLO|ERROR|CONTEXT|DBG" $D/e.txt | head -5; fallo "pruebas de P03–P04"; }
grep "NOTICE:  OK" $D/e.txt | sed 's/.*NOTICE:  //' | head -200
R=$(Q -At -c "select (select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='pos' and c.relkind='r' and not c.relrowsecurity) || ':' || (select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='pos' and p.prosecdef) || ':' || (select string_agg(p.proname, ',') from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='pos' and p.prosecdef)")
[ "$R" = "0:1:autoriza_clave" ] || fallo "seguridad del esquema (sin RLS:definer:cuál) = $R"; ok "todas las tablas con RLS; una sola función SECURITY DEFINER (autoriza_clave)"
V=$(Q -At -c "select count(*) from pos.turnos")
Q -f pos/migraciones/P_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión"; }
S=$(Q -At -c "select nspname from pg_namespace where nspname like 'pos_respaldo_%'")
[ "$(Q -At -c "select count(*) from $S.turnos")" = "$V" ] && [ "$(Q -At -c "select has_function_privilege('authenticated','$S.autoriza_clave(uuid,text)','execute')")" = "f" ] || fallo "la reversión perdió turnos o dejó la función de clave ejecutable"
ok "reversión: el esquema pasa a respaldo con sus turnos y la clave deja de poder probarse"
echo "POS P03–P04 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
