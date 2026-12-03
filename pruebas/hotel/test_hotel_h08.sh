#!/usr/bin/env bash
# NEXA Hotel H08 (cobro en el check-in): métodos, pago mixto, boleta/fecha/verificación, check-in atómico con cobro, permisos por rol, compatibilidad con H04 y reversión que conserva datos.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel08-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b3','rcaja@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b7','audit@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
# datos y un recibo «antiguo» con las funciones de H04 (antes de H08)
cat > $D/base.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; m1 bigint; td bigint; hab bigint; hu bigint; rv bigint; c text; i int; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Uno','Uno SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Hotel Dos','Dos SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel'); reset role; insert into t.ids values ('e1', e1), ('e2', e2);
  perform t.como('dueno@t.co');
  perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb); perform api.invitacion_crear(e1,'rcaja@t.co','[{"modulo":"hotel","codigo":"recepcion_caja"}]'::jsonb);
  perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"hotel","codigo":"cajero"}]'::jsonb); perform api.invitacion_crear(e1,'audit@t.co','[{"modulo":"hotel","codigo":"auditor"}]'::jsonb);
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  foreach c in array array['recep@t.co','rcaja@t.co','caja@t.co','audit@t.co'] loop reset role; select id into inv from core.invitaciones where email=c; perform t.como(c); perform api.invitacion_aceptar(inv); end loop;
  reset role; insert into hot.hoteles (empresa_id, nombre) values (e1,'Del Río') returning id into h1;
  insert into hot.modulos (empresa_id, hotel_id, nombre, niveles) values (e1,h1,'Edificio',1) returning id into m1;
  perform t.como('dueno@t.co');
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'doble','Doble',2,500) returning id into td;
  for i in 1..9 loop insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'10'||i,h1,m1,1,td); end loop;
  perform t.como('caja@t.co'); insert into hot.cajas (empresa_id, hotel_id, fondo) values (e1,h1,300);
  perform t.como('recep@t.co');
  for i in 1..9 loop
    insert into hot.huespedes (empresa_id, nombre) values (e1,'Huésped '||i) returning id into hu;
    select id into hab from hot.habitaciones where codigo='10'||i;
    insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu,hab,current_date,current_date+1,1,1000);
  end loop;
  -- recibo antiguo (H04): transferencia sin boleta
  select id into rv from hot.reservas where habitacion_id=(select id from hot.habitaciones where codigo='109');
  perform hot.hacer_checkin(rv); perform t.como('caja@t.co');
  insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, metodo, monto) values (e1,h1,rv,'pago','Transferencia',100);
end $$;
SQL
Q -f $D/base.sql >/dev/null 2>$D/err.txt || { grep -A3 ERROR $D/err.txt | head -5; fallo "datos base"; }
Q -f hotel/migraciones/H08_cobro_checkin.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga H08"; }
Q -f hotel/migraciones/H08_cobro_checkin.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H08 no es idempotente"; }; ok "H08 carga sobre H00–H07 y es idempotente"
[ "$(Q -At -c "select count(*) from hot.movimientos where metodo='Transferencia' and boleta is null and verificado is null and not anulado")" = "1" ] || fallo "el recibo anterior cambió"; ok "los recibos anteriores a H08 quedan igual (sin boleta, verificación «no aplica»)"
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid := t.id('e1'); h1 bigint; r1 bigint; r2 bigint; r3 bigint; r4 bigint; r5 bigint; r6 bigint; r7 bigint; r8 bigint; r9 bigint; x jsonb; g uuid; mid bigint; hoy text := current_date::text; begin
  select id into h1 from hot.hoteles where nombre='Del Río';
  select r.id into r1 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='101';
  select r.id into r2 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='102';
  select r.id into r3 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='103';
  select r.id into r4 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='104';
  select r.id into r5 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='105';
  select r.id into r6 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='106';
  select r.id into r7 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='107';
  select r.id into r8 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='108';
  select r.id into r9 from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='109';

  -- recepción con caja: check-in con pago mixto (efectivo + transferencia + depósito bancario + tarjeta)
  perform t.como('rcaja@t.co');
  x := hot.checkin_con_cobro(r1, null, jsonb_build_array(
        jsonb_build_object('metodo','Efectivo','monto',300),
        jsonb_build_object('metodo','Transferencia','monto',250,'boleta',' TRX-7781 ','fecha_pago',hoy,'verificado',true),
        jsonb_build_object('metodo','Depósito bancario','monto',200,'boleta','B-55','fecha_pago',(current_date-2)::text),
        jsonb_build_object('metodo','Tarjeta','monto',250,'boleta','AUT123')), null);
  g := (x->>'grupo')::uuid;
  perform t.ok(jsonb_array_length(x->'recibos') = 4 and (x->>'saldo')::numeric = 0, 'check-in con pago mixto: 4 recibos y saldo cero');
  perform t.ok((select estado from hot.reservas where id=r1) = 'en_casa', 'la estadía queda en casa');
  perform t.ok((select count(*) from hot.movimientos where cobro_grupo=g and tipo='pago') = 4, 'las 4 líneas quedan agrupadas en un mismo cobro');
  perform t.ok((select boleta from hot.movimientos where cobro_grupo=g and metodo='Transferencia') = 'TRX-7781', 'la boleta se guarda sin espacios sobrantes');
  perform t.ok((select verificado and verificado_por='00000000-0000-0000-0000-0000000000b3' and verificado_en is not null from hot.movimientos where cobro_grupo=g and metodo='Transferencia'), 'transferencia marcada como verificada: queda quién y cuándo');
  perform t.ok((select verificado = false and verificado_por is null and fecha_pago = current_date-2 from hot.movimientos where cobro_grupo=g and metodo='Depósito bancario'), 'depósito bancario sin verificar: pendiente, con su fecha de pago');
  perform t.ok((select verificado is null and fecha_pago is null and boleta is null from hot.movimientos where cobro_grupo=g and metodo='Efectivo'), 'efectivo: sin boleta y sin verificación');
  perform t.ok((select verificado is null and boleta = 'AUT123' from hot.movimientos where cobro_grupo=g and metodo='Tarjeta'), 'tarjeta: autorización opcional y sin verificación bancaria');
  perform t.ok((select count(*) from hot.eventos where tipo='checkin' and reserva_id=r1) = 1 and (select count(*) from hot.eventos where tipo='movimiento' and reserva_id=r1 and detalle ? 'boleta') = 3, 'la bitácora registra el check-in y las boletas');

  -- reglas de boleta y fecha (el check-in no queda hecho si el cobro falla)
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r2, '[{"metodo":"Transferencia","monto":100}]'), 'HOTEL_BOLETA'), 'transferencia sin boleta: se rechaza');
  perform t.ok((select estado from hot.reservas where id=r2) = 'confirmada' or (select estado from hot.reservas where id=r2) = 'tentativa', 'si el cobro falla, el check-in no queda hecho');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r2, '[{"metodo":"Depósito bancario","monto":100,"boleta":"9"}]'), 'HOTEL_FECHA_PAGO'), 'depósito sin fecha del pago: se rechaza');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r2, json_build_array(json_build_object('metodo','Transferencia','monto',100,'boleta','9','fecha_pago',(current_date+1)::text))), 'futura'), 'fecha del pago futura: se rechaza');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r2, json_build_array(json_build_object('metodo','Transferencia','monto',100,'boleta','9','fecha_pago',(current_date-400)::text))), 'más de un año'), 'fecha del pago de hace más de un año: se rechaza');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r2, '[{"metodo":"Efectivo","monto":600},{"metodo":"Tarjeta","monto":600}]'), 'HOTEL_MONTO'), 'un pago mixto que supera el saldo se rechaza completo');
  perform t.ok((select count(*) from hot.movimientos where reserva_id=r2) = 0, 'del cobro rechazado no queda ninguna línea');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r2, '[{"metodo":"Depósito","monto":100}]'), 'HOTEL_METODO'), 'el método interno «Depósito» (aplicación de garantía) no se usa para cobrar');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r2, '[{"metodo":"Bitcoin","monto":100}]'), 'movimientos_metodo_check'), 'un método desconocido se rechaza');
  perform t.ok(t.falla(format('select hot.registrar_cobro(%s, %L::jsonb)', r2, (select jsonb_agg(jsonb_build_object('metodo','Efectivo','monto',1)) from generate_series(1,9))), 'hasta 8'), 'un cobro admite hasta 8 formas de pago');

  -- cobro parcial en el check-in, depósito de garantía por transferencia, el resto después
  x := hot.checkin_con_cobro(r2, null, '[{"metodo":"Efectivo","monto":400}]'::jsonb, jsonb_build_object('metodo','Transferencia','monto',150,'boleta','G-1','fecha_pago',hoy));
  perform t.ok((x->>'saldo')::numeric = 600 and jsonb_array_length(x->'recibos') = 2, 'cobro parcial (400) y depósito de garantía (150): saldo 600');
  perform t.ok((select deposito_disponible from hot.cuenta(r2)) = 150, 'el depósito no es pago: queda disponible');
  perform t.ok((select cobro_grupo is null and verificado = false from hot.movimientos where reserva_id=r2 and tipo='deposito'), 'el depósito va aparte del cobro y también se verifica');
  x := hot.registrar_cobro(r2, '[{"metodo":"Tarjeta","monto":600}]'::jsonb);
  perform t.ok((x->>'saldo')::numeric = 0, 'el resto se cobra durante la estadía con la misma función');

  -- sin cobro: check-in normal
  x := hot.checkin_con_cobro(r3);
  perform t.ok((x->'recibos') = '[]'::jsonb and (x->>'grupo') is null and (select estado from hot.reservas where id=r3) = 'en_casa', 'check-in sin cobro (se cobra después)');

  -- recepción sin caja: hace el check-in pero no cobra
  perform t.como('recep@t.co');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r4, '[{"metodo":"Efectivo","monto":100}]'), 'HOTEL_SIN_PERMISO'), 'recepción sin caja.cobrar no cobra en el check-in');
  perform t.ok((select estado from hot.reservas where id=r4) in ('confirmada','tentativa'), '…y el check-in tampoco queda a medias');
  perform hot.checkin_con_cobro(r4); perform t.ok((select estado from hot.reservas where id=r4) = 'en_casa', 'recepción sin caja.cobrar sí hace el check-in sin cobro');
  perform t.ok(t.falla(format('select hot.registrar_cobro(%s, %L::jsonb)', r4, '[{"metodo":"Efectivo","monto":10}]'), 'HOTEL_SIN_PERMISO'), 'recepción sin caja.cobrar no registra cobros');

  -- verificación posterior: solo quien tiene caja.anular; una vez verificado no se desmarca
  select id into mid from hot.movimientos where cobro_grupo=g and metodo='Depósito bancario';
  perform t.como('rcaja@t.co');
  perform t.ok(t.falla(format('update hot.movimientos set verificado=true where id=%s', mid), 'caja.anular') or (select verificado from hot.movimientos where id=mid) = false, 'recepción con caja no verifica después (requiere caja.anular)');
  perform t.ok((select verificado from hot.movimientos where id=mid) = false, '…y el pago sigue pendiente');
  perform t.como('audit@t.co');
  perform t.ok((select count(*) from hot.movimientos where verificado = false and not anulado) = 2, 'el auditor ve los pagos pendientes de verificar');
  update hot.movimientos set verificado=true where id=mid;
  perform t.ok((select verificado from hot.movimientos where id=mid) = false, 'el auditor no verifica pagos');
  perform t.como('caja@t.co');
  update hot.movimientos set verificado=true where id=mid;
  perform t.ok((select verificado and verificado_por='00000000-0000-0000-0000-0000000000b6' and verificado_en is not null from hot.movimientos where id=mid), 'el cajero verifica el depósito: queda quién y cuándo');
  perform t.como('dueno@t.co'); perform t.ok((select count(*) from hot.eventos where tipo='pago_verificado' and detalle->>'boleta'='B-55') = 1, 'la verificación queda en la bitácora'); perform t.como('caja@t.co');
  perform t.ok(t.falla(format('update hot.movimientos set verificado=false where id=%s', mid), 'no se desmarca'), 'un pago verificado no se desmarca');
  perform t.ok(t.falla(format('update hot.movimientos set boleta=''X'' where id=%s', mid), 'permission denied'), 'la boleta no se edita');
  perform t.ok(t.falla(format('update hot.movimientos set verificado=true where cobro_grupo=%L and metodo=''Efectivo''', g), 'no requiere verificación'), 'el efectivo no se «verifica»');
  perform t.ok(t.falla(format('update hot.movimientos set verificado_por=null where id=%s', mid), 'permission denied'), 'quién verificó no se cambia a mano');
  -- anular sigue igual (con motivo) y conserva la verificación
  update hot.movimientos set anulado=true, motivo_anulacion='Boleta duplicada' where id=mid;
  perform t.ok((select anulado and verificado from hot.movimientos where id=mid), 'anular un recibo verificado conserva el dato de verificación');
  perform t.ok((select saldo from hot.cuenta(r1)) = 200, 'al anular, el saldo vuelve a subir');

  -- compatibilidad: inserciones directas como las del cliente anterior
  insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1,h1,r1,'pago',50);
  perform t.ok((select verificado is null from hot.movimientos where reserva_id=r1 and monto=50), 'un cobro en efectivo sin los campos nuevos sigue funcionando');
  perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto, metodo) values (%L,%s,%s,''pago'',10,''Transferencia'')', e1, h1, r1), 'HOTEL_BOLETA'), 'una transferencia sin boleta ya no se acepta (también por inserción directa)');
  perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto, metodo, cobro_grupo) values (%L,%s,%s,''pago'',10,''Efectivo'',%L)', e1, h1, r3, g), 'misma reserva'), 'no se mezclan líneas de otra reserva en un cobro');
  -- otra empresa
  perform t.como('otro@t.co');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s)', r5), 'HOTEL_NO_EXISTE'), 'otra empresa no ve ni hace check-in de la reserva');
  perform t.ok(t.falla(format('select hot.registrar_cobro(%s, %L::jsonb)', r1, '[{"metodo":"Efectivo","monto":1}]'), 'HOTEL_NO_EXISTE'), 'otra empresa no cobra reservas ajenas');
  perform t.ok((select count(*) from hot.movimientos) = 0, 'otra empresa no ve recibos ni boletas');
  -- caja cerrada
  perform t.como('caja@t.co'); update hot.cajas set contado = 600 where hotel_id = h1 and cerrada_en is null;
  perform t.ok((select esperado from hot.cajas where hotel_id=h1 order by id desc limit 1) = 300 + 300 + 400 + 50, 'el arqueo solo cuenta el efectivo (fondo 300 + 300 + 400 + 50)');
  perform t.como('rcaja@t.co');
  perform t.ok(t.falla(format('select hot.checkin_con_cobro(%s, null, %L::jsonb)', r5, '[{"metodo":"Efectivo","monto":100}]'), 'HOTEL_CAJA_CERRADA'), 'con la caja cerrada no se cobra en el check-in');
  perform t.ok((select estado from hot.reservas where id=r5) in ('confirmada','tentativa'), '…y la reserva sigue sin check-in');
  -- verificar un pago de un turno ya cerrado sí se permite (la confirmación del banco puede llegar después)
  perform t.como('caja@t.co');
  update hot.movimientos set verificado=true where reserva_id=r2 and tipo='deposito';
  perform t.ok((select verificado from hot.movimientos where reserva_id=r2 and tipo='deposito'), 'un pago de un turno cerrado se puede verificar después');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; grep "NOTICE:  OK" $D/e.txt | tail -2; fallo "pruebas H08"; }
grep "NOTICE:  OK" $D/e.txt | sed 's/^.*NOTICE:  //'
# seguridad: funciones nuevas INVOKER, sin anon
[ "$(Q -At -c "select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='hot' and p.proname in ('registrar_cobro','checkin_con_cobro') and not p.prosecdef and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')")" = "2" ] || fallo "funciones nuevas"; ok "funciones nuevas SECURITY INVOKER, sin acceso para anon"
[ "$(Q -At -c "select count(*) from pg_policies where schemaname='hot' and tablename='movimientos'")" = "3" ] || fallo "políticas"; ok "no se crean ni cambian políticas RLS (movimientos sigue con 3)"
# reversión: conserva datos y vuelve a H04
MV=$(Q -At -c "select count(*) from hot.movimientos"); BV=$(Q -At -c "select count(*) from hot.movimientos where boleta is not null")
Q -f hotel/migraciones/H08_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H08"; }
[ "$(Q -At -c "select count(*) from hot.movimientos")" = "$MV" ] && [ "$(Q -At -c "select count(*) from hot.movimientos where boleta is not null")" = "$BV" ] && [ "$(Q -At -c "select count(*) from hot.respaldo_h08 where tabla='movimientos'")" -gt 0 ] || fallo "la reversión perdió datos"
[ "$(Q -At -c "select to_regprocedure('hot.registrar_cobro(bigint,jsonb,jsonb)') is null")" = "t" ] || fallo "reversión incompleta"
ok "reversión H08: $MV recibos intactos ($BV con boleta), respaldo hecho y funciones retiradas"
Q -c "begin; select t.como('caja@t.co'); insert into hot.cajas (empresa_id, hotel_id, fondo) select empresa_id, id, 0 from hot.hoteles where nombre='Del Río'; insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto, metodo) select r.empresa_id, r.hotel_id, r.id, 'pago', 5, 'Transferencia' from hot.reservas r join hot.habitaciones h on h.id=r.habitacion_id where h.codigo='109'; commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H04 tras revertir"; }; ok "tras revertir, la caja vuelve a las reglas de H04"
Q -f hotel/migraciones/H08_cobro_checkin.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no se reaplica H08"; }; ok "H08 se vuelve a aplicar después de revertir"
echo "HOTEL H08 OK ($(( $(grep -c "NOTICE:  OK" $D/e.txt) + 6 )) comprobaciones)"
