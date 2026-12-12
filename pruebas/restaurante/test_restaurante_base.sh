#!/usr/bin/env bash
# NEXA Mesa (módulo «restaurante», esquema res) sobre CORE: activación, RLS por permiso y estación, precios desde la carta, flujo mesero → cocina/barra → caja, anulación con motivo, turno y aislamiento.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/res-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f restaurante/migraciones/R00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R00"; }
Q -f restaurante/migraciones/R00_base.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "R00 no es idempotente"; }
Q -f supabase/auto/restaurante_r05_limpiar_opcional.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R05"; }; ok "R00 (esquema res) carga y es idempotente sobre CORE"
Q -f pruebas/core/ayudantes.sql >/dev/null
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b3','cocina@t.co'),('00000000-0000-0000-0000-0000000000b4','barra@t.co'),('00000000-0000-0000-0000-0000000000b5','caja@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; m1 bigint; m2 bigint; pc bigint; pb bigint; pa bigint; pd bigint; c1 bigint; c2 bigint; kc bigint; kb bigint; l1 bigint; l2 bigint; l3 bigint; tu bigint; r jsonb; n int; x text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('El Portal','Portal SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro','Otro SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante'); perform api.pla_modulo_activar_manual(e1,'restaurante');
  perform t.ok(t.q(format('select count(*) from res.config where empresa_id in (%L, %L)', e1, e2)) = '2', 'activar el módulo prepara la configuración; repetirlo no duplica');
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb); perform api.invitacion_crear(e1,'cocina@t.co','[{"modulo":"restaurante","codigo":"cocina"}]'::jsonb);
  perform api.invitacion_crear(e1,'barra@t.co','[{"modulo":"restaurante","codigo":"bartender"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"restaurante","codigo":"cajero"}]'::jsonb);
  foreach x in array array['mesero@t.co','cocina@t.co','barra@t.co','caja@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  -- carta y mesas
  perform t.como('dueno@t.co');
  insert into res.mesas (empresa_id, codigo, zona, sillas) values (e1,'M1','Salón',4) returning id into m1; insert into res.mesas (empresa_id, codigo, zona, sillas, redonda) values (e1,'T1','Terraza',2,true) returning id into m2;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion, modificadores) values (e1,'Churrasco','Platos fuertes',95,'cocina','[["Término","Medio","Tres cuartos"]]') returning id into pc;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Limonada','Bebidas',18,'barra') returning id into pb;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Agua pura','Bebidas',10,null) returning id into pa;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Flan','Postres',22,'cocina') returning id into pd;
  perform t.ok((select count(*) from res.productos) = 4 and (select count(*) from res.mesas) = 2, 'el administrador crea carta y mesas');
  perform t.ok(t.falla(format('insert into res.productos (empresa_id, nombre, precio) values (%L,''X'',1)', e2), 'row-level security'), 'no crea carta en otra empresa');
  -- mesero
  perform t.como('mesero@t.co');
  perform t.ok(t.falla(format('insert into res.productos (empresa_id, nombre, precio) values (%L,''X'',1)', e1), 'row-level security'), 'el mesero no cambia la carta');
  c1 := res.abrir_cuenta(e1, m1, 3, 'Luis');
  perform t.ok((select estado from res.mesas where id = m1) = 'ocupada' and (select cuenta_id from res.mesas where id = m1) = c1, 'abrir la mesa crea la cuenta y la marca ocupada');
  perform t.ok(res.abrir_cuenta(e1, m1, 3, 'Luis') = c1, 'abrir de nuevo una mesa ocupada devuelve la misma cuenta');
  perform t.ok(t.falla(format('insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad, precio) values (%L,%s,%s,1,1)', e1, c1, pc), 'permission denied'), 'el cliente no puede poner el precio');
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad, modificadores, asiento) values (e1, c1, pc, 2, 'Medio', 1) returning id into l1;
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad, asiento) values (e1, c1, pb, 3, 2) returning id into l2;
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c1, pa, 1) returning id into l3;
  perform t.ok((select precio from res.lineas where id = l1) = 95 and (select estacion from res.lineas where id = l2) = 'barra', 'precio, nombre y estación salen de la carta');
  perform t.ok(t.falla(format('update res.lineas set precio = 1 where id = %s', l1), 'permission denied'), 'el mesero no cambia precios');
  update res.lineas set cantidad = 1 where id = l1; perform t.ok((select cantidad from res.lineas where id = l1) = 1, 'antes de enviar se puede corregir la cantidad');
  update res.lineas set cantidad = 2 where id = l1;
  r := res.enviar(c1);
  perform t.ok(r = '{"cocina":1,"barra":1,"directo":1}'::jsonb, 'enviar parte la comanda: comida a cocina, bebida a barra, el agua va directa (' || r::text || ')');
  select id into kc from res.comandas where cuenta_id = c1 and estacion = 'cocina'; select id into kb from res.comandas where cuenta_id = c1 and estacion = 'barra';
  perform t.ok(t.falla(format('update res.lineas set cantidad = 5 where id = %s', l1), 'MESA_ENVIADO'), 'lo enviado ya no se edita');
  perform t.ok(t.falla(format('delete from res.lineas where id = %s', l1), 'MESA_ENVIADO'), 'lo enviado no se borra');
  perform t.ok(t.falla(format('update res.lineas set estado = ''listo'' where id = %s', l1), 'MESA_SIN_PERMISO'), 'el mesero no marca listo');
  perform t.ok(t.falla(format('update res.lineas set estado = ''anulado'', motivo = ''error'' where id = %s', l1), 'MESA_SIN_PERMISO'), 'el mesero no anula lo enviado (requiere al encargado)');
  perform t.ok(t.falla(format('select res.comanda_estado(%s, ''lista'')', kc), 'MESA_'), 'el mesero no despacha comandas');
  -- cocina
  perform t.como('cocina@t.co');
  perform t.ok((select count(*) from res.comandas) = 1 and (select count(*) from res.lineas) = 1, 'cocina solo ve su comanda y sus platos');
  perform t.ok((select count(*) from res.cuentas) = 0 and (select count(*) from res.pagos) = 0, 'cocina no ve cuentas ni pagos');
  update res.lineas set hecho = true where id = l1; perform t.ok((select hecho from res.lineas where id = l1), 'cocina tacha un plato');
  perform res.comanda_estado(kc, 'preparando'); perform res.comanda_estado(kc, 'lista');
  perform t.ok((select estado from res.lineas where id = l1) = 'listo' and (select lista_en from res.comandas where id = kc) is not null, 'cocina marca la comanda lista y sus platos quedan listos');
  perform t.ok(t.falla(format('select res.comanda_estado(%s, ''lista'')', kb), 'MESA_'), 'cocina no despacha la comanda de barra');
  update res.productos set agotado = true where id = pd; perform t.ok((select agotado from res.productos where id = pd), 'cocina marca un plato agotado');
  perform t.ok(t.falla(format('update res.productos set agotado = true where id = %s', pb), 'MESA_SIN_PERMISO'), 'cocina no marca agotadas las bebidas');
  perform t.ok(t.falla(format('update res.productos set precio = 1 where id = %s', pc), 'MESA_SIN_PERMISO'), 'cocina no cambia precios');
  -- barra
  perform t.como('barra@t.co'); perform t.ok((select count(*) from res.comandas) = 1 and (select estacion from res.comandas limit 1) = 'barra', 'barra solo ve su comanda');
  perform res.comanda_estado(kb, 'lista'); perform t.ok((select estado from res.lineas where id = l2) = 'listo', 'barra marca las bebidas listas');
  perform res.comanda_estado(kb, 'preparando'); perform t.ok((select estado from res.lineas where id = l2) = 'enviado', 'recuperar devuelve la comanda a preparación');
  perform res.comanda_estado(kb, 'lista');
  -- mesero: agotado y servido
  perform t.como('mesero@t.co');
  perform t.ok(t.falla(format('insert into res.lineas (empresa_id, cuenta_id, producto_id) values (%L,%s,%s)', e1, c1, pd), 'MESA_AGOTADO'), 'el mesero ya no puede pedir lo agotado');
  update res.lineas set estado = 'servido' where id = l1; perform t.ok((select estado from res.lineas where id = l1) = 'servido', 'el mesero marca servido');
  insert into res.lineas (empresa_id, cuenta_id, producto_id) values (e1, c1, pb) returning id into n; delete from res.lineas where id = n; perform t.ok(not exists (select 1 from res.lineas where id = n), 'lo que no se ha enviado se quita sin más');
  insert into res.lineas (empresa_id, cuenta_id, producto_id) values (e1, c1, pc) returning id into n; perform res.enviar(c1);
  -- encargado anula
  perform t.como('dueno@t.co');
  perform t.ok(t.falla(format('update res.lineas set estado = ''anulado'' where id = %s', n), 'MESA_MOTIVO'), 'anular exige motivo');
  update res.lineas set estado = 'anulado', motivo = 'El cliente cambió de opinión' where id = n;
  perform t.ok((select anulado_por from res.lineas where id = n) = '00000000-0000-0000-0000-0000000000b1', 'el encargado anula con motivo y queda quién lo hizo');
  -- caja
  perform t.como('caja@t.co');
  perform t.ok(res.saldo(c1) = 2*95 + 3*18 + 10, 'el saldo suma lo enviado y no lo anulado');
  perform t.ok(t.falla(format('select res.cobrar(%s, null, 50, 0, ''efectivo'', ''{}'', ''CF'', null, ''Ana'')', c1), 'MESA_TURNO'), 'sin turno abierto no se cobra');
  insert into res.turnos (empresa_id, fondo, abierto_por_nombre) values (e1, 500, 'Ana') returning id into tu;
  perform t.ok(t.falla(format('insert into res.turnos (empresa_id, fondo) values (%L, 1)', e1), 'duplicate key'), 'solo un turno abierto por empresa');
  perform t.ok(t.falla(format('select res.cobrar(%s, array[%s], null, 999, ''tarjeta'', ''{}'', ''CF'', null, ''Ana'')', c1, l1), 'MESA_PROPINA'), 'una propina desproporcionada se rechaza');
  perform t.ok(t.falla(format('select res.cobrar(%s, array[%s], null, 0, ''efectivo'', ''{"recibido":100}'', ''CF'', null, ''Ana'')', c1, l1), 'MESA_PAGO'), 'el efectivo recibido debe alcanzar');
  r := res.cobrar(c1, array[l1], null, 19, 'tarjeta', '{"autorizacion":"123456"}', '1234567-8', 'Distribuidora La Ceiba', 'Ana');
  perform t.ok((r ->> 'consumo')::numeric = 190 and (r ->> 'saldo')::numeric = 64 and not (r ->> 'cerrada')::boolean, 'cobro por producto: paga el churrasco, queda el resto (' || r::text || ')');
  perform t.ok(t.falla(format('select res.cobrar(%s, array[%s], null, 0, ''tarjeta'', ''{}'', ''CF'', null, ''Ana'')', c1, l1), 'MESA_DATOS'), 'no se cobra dos veces la misma línea');
  -- factura FEL del cobro: se anota serie y número una sola vez
  x := (r ->> 'pago');
  perform t.ok(t.falla(format('select res.pago_fel(%s, ''ab'', ''12'')', x), 'check constraint'), 'FEL: serie o número con formato inválido se rechaza');
  perform t.ok(t.falla(format('update res.pagos set consumo = 1 where id = %s', x), 'permission denied'), 'FEL: caja no puede cambiar el monto de un cobro');
  r := res.pago_fel(x::bigint, 'cdf0a574', '1211190196');
  perform t.ok(r ->> 'fel_serie' = 'CDF0A574' and (select fel_numero from res.pagos where id = x::bigint) = '1211190196' and (select fel_por from res.pagos where id = x::bigint) is not null, 'FEL: se anota serie y número del cobro (' || r::text || ')');
  perform t.ok(t.falla(format('select res.pago_fel(%s, ''OTRA1234'', ''99999'')', x), 'MESA_FACTURADO'), 'FEL: una factura anotada no se sobrescribe');
  perform t.ok(t.falla(format('select res.cobrar(%s, null, 64, 6.4, ''mixto'', ''{"efectivo":20,"tarjeta":20}'', ''CF'', null, ''Ana'')', c1), 'MESA_PAGO'), 'el pago mixto debe sumar el total');
  r := res.cobrar(c1, null, 32, 3.2, 'efectivo', '{"recibido":50}', 'CF', null, 'Ana');
  perform t.ok((r ->> 'saldo')::numeric = 32, 'partes iguales: primera mitad');
  reset role; update res.config set datos = datos || '{"limpiar":true}' where empresa_id = e1; perform t.como('caja@t.co');   -- R05: «Por limpiar» activado en este restaurante
  r := res.cobrar(c1, null, 32, 3.2, 'mixto', '{"efectivo":15.2,"tarjeta":20}', 'CF', null, 'Ana');
  perform t.ok((r ->> 'cerrada')::boolean and (select estado from res.cuentas where id = c1) = 'cerrada', 'al saldar, la cuenta se cierra');
  perform t.ok((select estado from res.mesas where id = m1) = 'limpiar' and (select cuenta_id from res.mesas where id = m1) is null, 'y la mesa pasa a por limpiar');
  perform t.ok(t.falla(format('select res.cobrar(%s, null, 1, 0, ''efectivo'', ''{}'', ''CF'', null, ''Ana'')', c1), 'MESA_CERRADA'), 'una cuenta cobrada no se vuelve a cobrar');
  perform t.ok(t.falla(format('update res.lineas set estado = ''anulado'', motivo = ''xxx'' where id = %s', l2), 'MESA_PAGADO'), 'una línea cobrada ya no se anula');
  perform t.ok(t.falla(format('insert into res.productos (empresa_id, nombre, precio) values (%L,''X'',1)', e1), 'row-level security'), 'caja no cambia la carta');
  update res.mesas set estado = 'libre' where id = m1; perform t.ok((select estado from res.mesas where id = m1) = 'libre', 'la mesa limpia vuelve a estar libre');
  perform t.ok(t.falla(format('update res.mesas set sillas = 10 where id = %s', m1), 'MESA_SIN_PERMISO'), 'caja no cambia las sillas de la mesa');
  r := res.turno_cerrar(tu, 600);
  perform t.ok((r ->> 'consumo')::numeric = 254 and (r ->> 'propinas')::numeric = 25.4 and (r ->> 'efectivo')::numeric = 50.4 and (r ->> 'tarjeta')::numeric = 229 and (r ->> 'esperado')::numeric = 550.4 and (r ->> 'diferencia')::numeric = 49.6, 'cierre de turno: totales por forma de pago, propinas y diferencia (' || r::text || ')');
  perform t.ok(t.falla(format('select res.turno_cerrar(%s, 1)', tu), 'MESA_TURNO'), 'un turno cerrado no se vuelve a cerrar');
  -- para llevar, mesero y lecturas
  perform t.como('mesero@t.co'); c2 := res.abrir_cuenta(e1, null, 1, 'Mostrador', 'Para llevar 1'); perform t.ok((select etiqueta from res.cuentas where id = c2) = 'Para llevar 1', 'cuenta para llevar sin mesa');
  perform t.ok(t.falla(format('update res.cuentas set estado = ''cerrada'' where id = %s', c2), 'MESA_SIN_PERMISO'), 'el mesero no cierra cuentas');
  perform t.ok((select count(*) from res.pagos) = 0, 'el mesero no ve los pagos');
  perform t.ok(t.falla('select res.pago_fel((select max(id) from res.pagos), ''SERIE123'', ''12345'')', 'MESA_PERMISO'), 'FEL: el mesero no anota facturas');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from res.mesas) + (select count(*) from res.productos) + (select count(*) from res.cuentas) + (select count(*) from res.lineas) = 0, 'la otra empresa no ve nada (aislamiento)');
  perform t.como('dueno@t.co'); perform api.miembro_estado(e1,'00000000-0000-0000-0000-0000000000b2','suspendida'); perform t.como('mesero@t.co'); perform t.ok((select count(*) from res.mesas) = 0, 'al suspender al mesero pierde el acceso al instante');
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_desactivar(e1,'restaurante'); perform t.como('dueno@t.co'); perform t.ok((select count(*) from res.productos) = 0, 'al desactivar el módulo la empresa deja de ver sus datos');
  reset role; perform t.ok((select count(*) from res.productos) = 4, 'y los datos se conservan');
  perform t.como(null,'aal1',null,'anon'); perform t.ok(t.falla('select * from res.mesas', 'permission denied'), 'anon no accede al esquema res');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E "NOTICE:  OK" $D/e.txt | sed "s/^.*NOTICE:  //" | tail -3; grep -E -A3 "ERROR" $D/e.txt | head -8; fallo "pruebas de NEXA Mesa"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; ok "NEXA Mesa base: $(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones"
# seguridad del esquema
Q -At -c "select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='res' and c.relkind='r' and not c.relrowsecurity" | grep -qx 0 && ok "todas las tablas de res tienen RLS" || fallo "tabla de res sin RLS"
Q -At -c "select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='res' and (p.prosecdef or has_function_privilege('anon',p.oid,'execute'))" | grep -qx 0 && ok "res: ninguna función SECURITY DEFINER ni ejecutable por anon" || fallo "función insegura en res"
echo "NEXA MESA BASE OK"
