#!/usr/bin/env bash
# NEXA POS P00 a P02 sobre CORE (PostgreSQL local efímero, nunca producción): catálogo, kardex, mínimo y máximo, ventas con pago mixto y crédito, abonos, anulaciones, avisos, RLS por permiso y empresa, reversión sin pérdida.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/pos-$$; PORT=$((59650 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database p"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d p -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
MIG="P00_catalogo_inventario P01_ventas_credito P02_avisos"
for r in 1 2; do for h in $MIG; do Q -f pos/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h (vuelta $r)"; }; done; done; ok "P00 a P02 cargan sobre CORE y son idempotentes"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','caja@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b5','lector@t.co'),('00000000-0000-0000-0000-0000000000b6','cobros@t.co'),('00000000-0000-0000-0000-0000000000b7','enc@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }; ok "CORE acepta el manifiesto de POS"
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; c text; tda bigint; tdb bigint; cat bigint; prv bigint; arroz bigint; aceite bigint; gas bigint; cli bigint; cli2 bigint; j jsonb; v1 bigint; cr1 bigint; ab bigint; x record; n numeric; begin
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
  -- P00: catálogo
  perform t.como('dueno@t.co');
  select id into tda from pos.tiendas where empresa_id = e1; insert into pos.tiendas (empresa_id, nombre) values (e1,'Sucursal Norte') returning id into tdb;
  insert into pos.categorias (empresa_id, nombre) values (e1,'Abarrotes') returning id into cat; insert into pos.proveedores (empresa_id, nombre, dias_entrega) values (e1,'Distribuidora La Fe',3) returning id into prv;
  insert into pos.productos (empresa_id, codigo, nombre, unidad, categoria_id, proveedor_id, costo, precio) values (e1,'750100001','Arroz 1 lb','libra',cat,prv,4.90,6.50) returning id into arroz;
  insert into pos.productos (empresa_id, codigo, nombre, categoria_id, proveedor_id, costo, precio) values (e1,'750100004','Aceite 750 ml',cat,prv,15.80,19.50) returning id into aceite;
  insert into pos.productos (empresa_id, codigo, nombre, categoria_id, costo, precio, minimo_manual, maximo_manual) values (e1,'750200002','Gaseosa 2.5 L',cat,13.50,18,10,40) returning id into gas;
  perform t.ok(t.falla(format('insert into pos.productos (empresa_id, codigo, nombre, precio) values (%L,''750100001'',''Doble'',1)', e1), 'duplicate key'), 'el código de barras no se repite en la empresa');
  perform t.ok(t.falla(format('insert into pos.productos (empresa_id, codigo, nombre, precio, minimo_manual, maximo_manual) values (%L,''X1'',''Mal'',1,10,5)', e1), 'check'), 'el máximo manual no puede ser menor que el mínimo');
  perform t.ok(t.falla(format('delete from pos.productos where id=%s', arroz), 'permission denied'), 'nadie borra productos (se desactivan)');
  perform t.como('caja@t.co');
  perform t.ok((select count(*) from pos.productos) = 3, 'el cajero ve el catálogo');
  perform t.ok(t.falla(format('insert into pos.productos (empresa_id, codigo, nombre, precio) values (%L,''X2'',''X'',1)', e1), 'row-level security'), 'el cajero no crea productos');
  update pos.productos set precio = 0.01 where id = arroz; perform t.ok((select precio from pos.productos where id = arroz) = 6.50, 'el cajero no cambia precios');
  perform t.ok(t.falla(format('insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad) values (%L,%s,%s,''compra'',100)', e1, tda, arroz), 'POS_SIN_PERMISO'), 'el cajero no registra compras');
  -- kardex
  perform t.como('bodega@t.co');
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, referencia) values (e1,tda,arroz,'inicial',50,4.90,'Conteo'),(e1,tda,aceite,'compra',12,15.80,'FAC 123'),(e1,tda,gas,'compra',30,13.50,'FAC 124'),(e1,tdb,arroz,'compra',10,4.90,'FAC 125');
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, motivo) values (e1,tda,arroz,'merma',-2,'Bolsa rota');
  perform t.ok((select cantidad from pos.existencias where tienda_id = tda and producto_id = arroz) = 48 and (select cantidad from pos.existencias where tienda_id = tdb and producto_id = arroz) = 10, 'existencias por tienda = suma del kardex (50 − 2 de merma = 48; otra tienda 10)');
  perform t.ok(t.falla(format('insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad) values (%L,%s,%s,''ajuste'',-1)', e1, tda, arroz), 'POS_MOTIVO'), 'un ajuste requiere motivo');
  perform t.ok(t.falla(format('insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad) values (%L,%s,%s,''merma'',5)', e1, tda, arroz), 'POS_KARDEX'), 'una merma no suma');
  perform t.ok(t.falla(format('insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, venta_id) values (%L,%s,%s,''venta'',-5,1)', e1, tda, arroz), 'POS_KARDEX'), 'nadie registra salidas por venta a mano');
  perform t.ok(t.falla('update pos.kardex set cantidad = 1', 'permission denied') and t.falla('delete from pos.kardex', 'permission denied'), 'el kardex no se edita ni se borra');
  perform t.ok(t.falla('select count(*) from pos.ventas', 'permission denied') is false and (select count(*) from pos.ventas) = 0, 'bodega no ve ventas');
  -- P01: venta en efectivo con cambio
  perform t.como('caja@t.co');
  j := pos.vender(tda, format('[{"producto_id":%s,"cantidad":4},{"producto_id":%s,"cantidad":2}]', arroz, aceite)::jsonb, '[{"metodo":"Efectivo","monto":100}]'::jsonb);
  perform t.ok((j->>'total')::numeric = 65 and (j->>'cambio')::numeric = 35 and (j->>'numero') ~ '^V-\d{6}$' and (j->>'a_credito')::numeric = 0, 'venta en efectivo: 4×6.50 + 2×19.50 = Q65.00, recibe Q100, cambio Q35.00');
  v1 := (j->>'venta_id')::bigint;
  perform t.ok((select monto from pos.pagos where venta_id = v1) = 65 and (select recibido from pos.pagos where venta_id = v1) = 100, 'el pago en efectivo se registra por lo aplicado (Q65) y lo recibido (Q100)');
  perform t.ok((select cantidad from pos.existencias where tienda_id = tda and producto_id = arroz) = 44, 'la venta descuenta existencia (48 − 4)');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[{"metodo":"Tarjeta","monto":10}]''::jsonb)', tda, arroz), 'POS_PAGO'), 'tarjeta no puede exceder el total (solo el efectivo da cambio)');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[{"metodo":"Transferencia","monto":6.5}]''::jsonb)', tda, arroz), 'POS_BOLETA'), 'transferencia exige número de boleta');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[{"metodo":"Efectivo","monto":5}]''::jsonb)', tda, arroz), 'POS_CREDITO'), 'si falta dinero y no hay cliente con crédito, la venta no se registra');
  perform t.ok((select count(*) from pos.ventas) = 1, 'una venta rechazada no deja rastro (todo o nada)');
  perform t.ok(t.falla(format('insert into pos.ventas (empresa_id, tienda_id, total) values (%L,%s,1)', e1, tda), 'POS_HISTORIAL'), 'nadie crea ventas fuera de pos.vender');
  perform t.ok(t.falla(format('update pos.ventas set total = 1 where id = %s', v1), 'POS_HISTORIAL'), 'una venta no se edita');
  perform t.ok(t.falla(format('insert into pos.pagos (empresa_id, venta_id, metodo, monto) values (%L,%s,''Efectivo'',1)', e1, v1), 'POS_HISTORIAL'), 'nadie agrega pagos a mano');
  -- clientes y crédito
  insert into pos.clientes (empresa_id, nit, nombre, telefono) values (e1,'4589632-1','Tienda Doña Marta','55551234') returning id into cli;
  perform t.ok(t.falla(format('update pos.clientes set limite_credito = 3000 where id = %s', cli), 'POS_SIN_PERMISO'), 'el cajero no fija límites de crédito');
  perform t.ok(t.falla(format('insert into pos.clientes (empresa_id, nit, nombre, limite_credito) values (%L,''123'',''Yo'',9999)', e1), 'POS_SIN_PERMISO'), 'el cajero no crea clientes con crédito');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[]''::jsonb, %s)', tda, arroz, cli), 'no tiene crédito'), 'cliente sin límite no compra al crédito');
  perform t.como('enc@t.co'); update pos.clientes set limite_credito = 150, plazo_dias = 30 where id = cli;
  perform t.como('caja@t.co');
  j := pos.vender(tda, format('[{"producto_id":%s,"cantidad":4},{"producto_id":%s,"cantidad":2},{"producto_id":%s,"cantidad":3}]', arroz, aceite, gas)::jsonb,
                  '[{"metodo":"Efectivo","monto":50},{"metodo":"Tarjeta","monto":40,"boleta":"812345"}]'::jsonb, cli, 30);
  perform t.ok((j->>'total')::numeric = 119 and (j->>'a_credito')::numeric = 29 and (j->>'vence')::date = pos.hoy() + 30 and (j->>'credito') ~ '^CR-\d{5}$', 'pago mixto: Q119 = Q50 efectivo + Q40 tarjeta + Q29 a crédito de 30 días');
  cr1 := (j->>'credito_id')::bigint;
  perform t.ok((select count(*) from pos.pagos where venta_id = (j->>'venta_id')::bigint) = 2 and (select estado from pos.ventas where id = (j->>'venta_id')::bigint) = 'credito', 'se guardan las dos líneas de pago y la venta queda «a crédito»');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[]''::jsonb, %s, 20)', tda, arroz, cli), 'POS_PLAZO'), 'solo se aceptan los plazos configurados (8, 15, 30, 45, 60)');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":20}]''::jsonb, ''[]''::jsonb, %s)', tda, arroz, cli), 'POS_CREDITO_LIMITE'), 'el cajero no supera el límite (regla «autorizar»: Q29 + Q130 > Q150)');
  perform t.como('enc@t.co');
  j := pos.vender(tda, format('[{"producto_id":%s,"cantidad":20}]', arroz)::jsonb, '[]'::jsonb, cli);
  perform t.ok((j->>'aviso') = 'Supera el límite de crédito' and (j->>'a_credito')::numeric = 130, 'el encargado (credito.autorizar) sí autoriza superar el límite y queda anotado');
  perform t.como('dueno@t.co'); update pos.config set datos = jsonb_set(datos, '{limite}', '"bloquear"') where empresa_id = e1;
  perform t.como('enc@t.co'); perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[]''::jsonb, %s)', tda, arroz, cli), 'POS_CREDITO_LIMITE'), 'con la regla «bloquear» nadie supera el límite');
  perform t.como('enc@t.co'); update pos.config set datos = datos || '{"cobertura_dias":15,"seguridad_dias":2}' where empresa_id = e1;
  perform t.ok((select (datos->>'cobertura_dias')::int = 15 and (datos->>'seguridad_dias')::int = 2 from pos.config where empresa_id = e1), 'el encargado edita la cobertura (15 días) y los días de seguridad (2)');
  perform t.ok(t.falla(format('update pos.config set datos = jsonb_set(datos, ''{limite}'', ''"avisar"'') where empresa_id = %L', e1), 'POS_SIN_PERMISO'), 'el encargado no cambia las reglas de crédito');
  perform t.ok(t.falla(format('update pos.config set datos = datos || ''{"cobertura_dias":0}'' where empresa_id = %L', e1), 'POS_CONFIG'), 'la cobertura debe ser de 1 a 120 días');
  perform t.como('dueno@t.co'); update pos.config set datos = datos || '{"cobertura_dias":7,"seguridad_dias":3}' where empresa_id = e1;
  perform t.como('caja@t.co'); update pos.config set datos = '{}' where empresa_id = e1; perform t.ok((select datos->>'limite' from pos.config where empresa_id = e1) = 'bloquear', 'el cajero no cambia la configuración');
  -- abonos
  perform t.como('lector@t.co'); perform t.ok((select count(*) from pos.creditos_saldo) = 2, 'el lector ve los créditos');
  perform t.ok(t.falla(format('select pos.abonar(%s, ''[{"metodo":"Efectivo","monto":10}]''::jsonb)', cr1), 'POS_SIN_PERMISO'), 'el lector no registra abonos');
  perform t.como('cobros@t.co');
  perform t.ok(t.falla(format('select pos.abonar(%s, ''[{"metodo":"Efectivo","monto":30}]''::jsonb)', cr1), 'POS_ABONO'), 'un abono no supera el saldo');
  j := pos.abonar(cr1, '[{"metodo":"Efectivo","monto":9}]'::jsonb); ab := (j->>'abono_id')::bigint;
  perform t.ok((j->>'saldo')::numeric = 20 and (j->>'recibo') ~ '^AB-\d{6}$', 'abono parcial de Q9: saldo Q20 con recibo');
  j := pos.abonar(cr1, format('[{"metodo":"Transferencia","monto":20,"boleta":"004512","fecha_pago":"%s"}]', pos.hoy())::jsonb);
  perform t.ok((j->>'estado') = 'pagado' and (select estado from pos.creditos where id = cr1) = 'pagado' and (select verificado from pos.pagos where abono_id = (j->>'abono_id')::bigint) is false, 'el abono final cierra el crédito; la transferencia queda por verificar');
  perform t.ok(t.falla(format('select pos.abonar(%s, ''[{"metodo":"Efectivo","monto":1}]''::jsonb)', cr1), 'POS_CREDITO'), 'un crédito pagado no recibe más abonos');
  -- anulaciones
  perform t.como('caja@t.co'); perform t.ok(t.falla(format('select pos.anular_venta(%s, ''error'')', v1), 'POS_SIN_PERMISO'), 'el cajero no anula ventas');
  perform t.como('enc@t.co');
  perform t.ok(t.falla(format('select pos.anular_venta(%s, '''')', v1), 'POS_MOTIVO'), 'anular requiere motivo');
  perform pos.anular_venta(v1, 'Cliente devolvió todo');
  perform t.ok((select estado from pos.ventas where id = v1) = 'anulada' and (select anulada_por from pos.ventas where id = v1) = '00000000-0000-0000-0000-0000000000b7' and (select cantidad from pos.existencias where tienda_id = tda and producto_id = arroz) = 24, 'anular la venta devuelve el inventario (4 libras) y registra quién');
  perform t.ok(t.falla(format('select pos.anular_venta(%s, ''x'')', (select venta_id from pos.creditos where id = cr1)), 'abonos'), 'una venta con abonos vigentes no se anula');
  perform pos.anular_abono(ab, 'Se registró dos veces');
  perform t.ok((select estado from pos.creditos where id = cr1) = 'abierto' and (select saldo from pos.creditos_saldo where id = cr1) = 9, 'anular un abono reabre el crédito con su saldo');
  -- otra empresa
  perform t.como('otro@t.co');
  perform t.ok((select count(*) from pos.productos) = 0 and (select count(*) from pos.ventas) = 0 and (select count(*) from pos.creditos_saldo) = 0 and (select count(*) from pos.kardex) = 0, 'otra empresa no ve productos, ventas, créditos ni kardex');
  perform t.ok(t.falla(format('select pos.vender(%s, ''[{"producto_id":%s,"cantidad":1}]''::jsonb, ''[{"metodo":"Efectivo","monto":10}]''::jsonb)', tda, arroz), 'POS_TIENDA'), 'otra empresa no vende en una tienda ajena');
  -- mínimo y máximo: 30 gaseosas vendidas en 30 días = 1 diaria; mínimo manual 10 / máximo 40; arroz: venta diaria y entrega 3 + seguridad 3
  perform t.como('dueno@t.co');
  select * into x from pos.inventario_estado(tda) where producto_id = gas;
  perform t.ok(x.existencia = 27 and x.minimo = 10 and x.maximo = 40 and x.estado = 'bien', 'gaseosa: 27 entre mínimo 10 y máximo 40 (manuales)');
  select * into x from pos.inventario_estado(tda) where producto_id = arroz;
  n := round(24 / 30.0, 2);
  perform t.ok(x.venta_diaria = n and x.minimo = ceil(n * 6) and x.maximo = ceil(ceil(n * 6) + n * 7) and x.estado = 'sobre_maximo', format('arroz: venta diaria %s (24 netas en 30 días), mínimo %s, máximo %s, existencia 24 = sobre máximo', n, x.minimo, x.maximo));
  update pos.config set datos = jsonb_set(datos, '{cobertura_dias}', '30') where empresa_id = e1;
  select * into x from pos.inventario_estado(tda) where producto_id = aceite;
  perform t.ok(x.existencia = 10 and x.venta_diaria = 0.07 and x.minimo = 1 and x.maximo = 4 and x.estado = 'sobre_maximo', 'cubrir un mes: aceite vende 0.07 al día, mínimo 1, máximo 1 + 0.07 × 30 = 4');
  perform t.como('caja@t.co'); perform pos.vender(tda, format('[{"producto_id":%s,"cantidad":20}]', gas)::jsonb, '[{"metodo":"Efectivo","monto":360}]'::jsonb);
  perform t.como('dueno@t.co'); select * into x from pos.inventario_estado(tda) where producto_id = gas;
  perform t.ok(x.existencia = 7 and x.estado = 'pedir' and x.sugerido = 33, 'gaseosa baja a 7 (≤ mínimo 10): pedir 33 para llegar al máximo 40');
  perform t.ok((select count(*) from pos.avisos(e1) where tipo = 'inventario' and titulo = 'Pedir Gaseosa 2.5 L') = 2 and (select detalle from pos.avisos(e1) where clave = format('inv:%s:%s:%s', tda, gas, pos.hoy())) = 'Quedan 7, mínimo 10 · sugerido 33 · Tienda principal', 'la campana avisa la gaseosa bajo el mínimo en cada tienda (7 en la principal, 0 en la sucursal)');
  perform t.como('caja@t.co'); perform t.ok((select count(*) from pos.inventario_estado(tdb)) = 3, 'el cajero consulta el estado de inventario');
  perform t.como('cobros@t.co'); perform t.ok((select count(*) from pos.avisos(e1) where tipo = 'inventario') = 2, 'cobros también ve avisos de inventario (tiene catalogo.ver)');
end $$;
SQL
Q -f $D/t.sql > $D/e.txt 2>&1 || { grep "NOTICE:  OK" $D/e.txt | tail -2; grep -E "FALLO|ERROR|CONTEXT|DBG" $D/e.txt | head -5; fallo "pruebas de RLS y negocio"; }
grep "NOTICE:  OK" $D/e.txt | sed 's/.*NOTICE:  //' | head -200
# recordatorios de cobro: se simula un crédito vendido hace 15 días (30 de plazo) y otro vencido hace 7 (solo la fecha, como superusuario de la prueba)
Q -c "begin; set local pos.via = 'funcion'; update pos.creditos set fecha = pos.hoy() - 15, vence = pos.hoy() + 15 where numero = (select min(numero) from pos.creditos where estado = 'abierto'); update pos.creditos set fecha = pos.hoy() - 37, vence = pos.hoy() - 7 where numero = (select max(numero) from pos.creditos where estado = 'abierto'); commit;" >/dev/null
R=$(Q -At -c "begin; select t.como('cobros@t.co'); select string_agg(split_part(clave, ':', 3), ',' order by clave) from pos.avisos((select empresa_id from pos.tiendas limit 1)) where tipo = 'cobro'; rollback;" | tail -1)
[ "$R" = "d15,v7" ] || fallo "recordatorios esperados d15 y v7; salió: $R"; ok "campana: un aviso por crédito, el más reciente (a los 15 días de la venta; vencido hace 7 días)"
R=$(Q -At -c "begin; select t.como('cobros@t.co'); select string_agg(tipo || '@' || (fecha - pos.hoy()), ',') from pos.agenda_credito(pos.hoy(), pos.hoy() + 30, '{\"vencido_cada\":7}') where fecha <= pos.hoy() + 37; rollback;" | tail -1)
[ "$R" = "d15@15,a3@27,a2@28,d0@30,v7@37" ] || fallo "agenda de 30 días: $R"; ok "agenda de un crédito de 30 días: día 15, 27 (3 antes), 28 (2 antes), 30 (vence) y 37 (vencido)"
R=$(Q -At -c "begin; select t.como('cobros@t.co'); insert into pos.avisos_leidos (clave, empresa_id) select clave, (select empresa_id from pos.tiendas limit 1) from pos.avisos((select empresa_id from pos.tiendas limit 1)) where tipo = 'cobro' limit 1; select 'L' || count(*) filter (where leido) from pos.avisos((select empresa_id from pos.tiendas limit 1)); select t.como('enc@t.co'); select 'L' || count(*) filter (where leido) from pos.avisos((select empresa_id from pos.tiendas limit 1)); rollback;" | grep '^L' | tr '\n' ' ')
[ "$R" = "L1 L0 " ] || fallo "leídos por persona: $R"; ok "marcar leído es por persona (cobros lo leyó, el encargado lo sigue viendo nuevo)"
R=$(Q -At -c "begin; select t.como('otro@t.co'); select count(*) from pos.avisos((select empresa_id from pos.tiendas where nombre='Sucursal Norte')); rollback;" | tail -1)
[ "$R" = "0" ] || fallo "otra empresa ve avisos: $R"; ok "otra empresa no ve avisos ajenos"
# seguridad del esquema
R=$(Q -At -c "select (select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='pos' and c.relkind='r' and not c.relrowsecurity) || ':' || (select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname='pos' and a.grantee in (0::oid,'anon'::regrole::oid)) || ':' || (select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='pos' and has_function_privilege('anon',p.oid,'execute')) || ':' || (select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='pos' and p.prosecdef) || ':' || has_schema_privilege('anon','pos','usage')")
[ "$R" = "0:0:0:0:false" ] || fallo "seguridad del esquema pos (sin RLS:anon tablas:anon funciones:security definer:anon uso) = $R"; ok "todas las tablas con RLS; anon sin acceso a tablas, funciones ni esquema; 0 funciones SECURITY DEFINER"
# reversión sin pérdida y reaplicación
V=$(Q -At -c "select count(*) from pos.ventas"); K=$(Q -At -c "select count(*) from pos.kardex")
Q -f pos/migraciones/P_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión"; }
S=$(Q -At -c "select nspname from pg_namespace where nspname like 'pos_respaldo_%'")
[ "$(Q -At -c "select count(*) from $S.ventas")" = "$V" ] && [ "$(Q -At -c "select count(*) from $S.kardex")" = "$K" ] && [ "$(Q -At -c "select has_schema_privilege('authenticated','$S','usage')")" = "f" ] || fallo "la reversión perdió datos o dejó acceso"; ok "reversión: esquema respaldado con $V ventas y $K movimientos de kardex, sin acceso para usuarios"
for h in $MIG; do Q -f pos/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no se reaplica $h"; }; done; ok "P00 a P02 se vuelven a aplicar después de revertir"
echo "POS P00–P02 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones de RLS y negocio + esquema, avisos y reversión)"
