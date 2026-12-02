#!/usr/bin/env bash
# NEXA Hotel H01 a H05 (estructura, reservas, estadías, caja, tarifas y reportes) sobre H00 y CORE: jerarquía, RLS por permiso y empresa, sin dobles reservas, historial inmutable, disponibilidad y reversión.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel12-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f hotel/migraciones/H00_esquema_base.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga H00"; }; Q -f hotel/migraciones/H00_esquema_base.sql >/dev/null 2>$D/err.txt || fallo "H00 no es idempotente"; ok "H00 (esquema hot) carga y es idempotente sobre CORE"
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "$h no es idempotente"; }; done; ok "H00 a H05 cargan sobre CORE y son idempotentes"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b3','limp@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b5','lector@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b7','audit@t.co'),('00000000-0000-0000-0000-0000000000b8','gerente@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; h2 bigint; hx bigint; m1 bigint; m2 bigint; td bigint; ti bigint; tx bigint; r101 bigint; r102 bigint; r201 bigint; hu bigint; rv bigint; rv2 bigint; d date := current_date + 10; c text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Uno','Uno SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Hotel Dos','Dos SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel');
  perform t.como('dueno@t.co'); perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb); perform api.invitacion_crear(e1,'limp@t.co','[{"modulo":"hotel","codigo":"limpieza"}]'::jsonb); perform api.invitacion_crear(e1,'lector@t.co','[{"modulo":"hotel","codigo":"lector"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"hotel","codigo":"cajero"}]'::jsonb); perform api.invitacion_crear(e1,'audit@t.co','[{"modulo":"hotel","codigo":"auditor"}]'::jsonb); perform api.invitacion_crear(e1,'gerente@t.co','[{"modulo":"hotel","codigo":"gerente"}]'::jsonb);
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b4','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  foreach c in array array['recep@t.co','limp@t.co','lector@t.co','caja@t.co','audit@t.co','gerente@t.co'] loop reset role; select id into inv from core.invitaciones where email=c; perform t.como(c); perform api.invitacion_aceptar(inv); end loop;
  -- H01: estructura física
  perform t.como('dueno@t.co');
  insert into hot.hoteles (empresa_id, nombre) values (e1,'Las Palmas') returning id into h1; insert into hot.hoteles (empresa_id, nombre) values (e1,'Montaña') returning id into h2;
  insert into hot.modulos (empresa_id, hotel_id, nombre, niveles) values (e1,h1,'Torre A',2) returning id into m1; insert into hot.modulos (empresa_id, hotel_id, nombre) values (e1,h2,'Cabañas') returning id into m2;
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'doble','Doble',2,480) returning id into td;
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'individual','Individual',1,350) returning id into ti;
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h2,'familiar','Familiar',5,780) returning id into tx;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'101',h1,m1,1,td) returning id into r101;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'102',h1,m1,1,ti) returning id into r102;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'101',h2,m2,1,tx) returning id into r201;
  perform t.ok((select count(*) from hot.habitaciones where codigo='101') = 2, 'dos hoteles de la misma empresa pueden tener su propia habitación 101');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, codigo, hotel_id) values (%L,''101'',%s)', e1, h1), 'duplicate key'), 'dentro del mismo hotel el código no se repite');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel) values (%L,''301'',%s,%s,3)', e1, h1, m1), 'HOTEL_JERARQUIA'), 'el nivel no puede superar los niveles del módulo');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id) values (%L,''X1'',%s,%s)', e1, h1, m2), 'HOTEL_JERARQUIA'), 'el módulo debe ser del mismo hotel');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, codigo, hotel_id, tipo_id) values (%L,''X2'',%s,%s)', e1, h1, tx), 'HOTEL_JERARQUIA'), 'el tipo de habitación debe ser del mismo hotel');
  perform t.ok(t.falla(format('delete from hot.hoteles where id=%s', h2), 'permission denied'), 'nadie borra hoteles (se desactivan)');
  perform t.como('recep@t.co'); perform t.ok((select count(*) from hot.hoteles) = 2 and (select count(*) from hot.tipos_habitacion) = 3, 'recepción ve hoteles y tipos');
  perform t.ok(t.falla(format('update hot.habitaciones set nivel = 2 where id = %s', r101), 'HOTEL_SIN_PERMISO'), 'recepción no cambia la ubicación de una habitación');
  perform t.ok(t.falla(format('insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre) values (%L,%s,''suite'',''Suite'')', e1, h1), 'row-level security'), 'recepción no crea tipos de habitación');
  perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.modulos) = 2, 'limpieza ve los módulos (para ubicar habitaciones)');
  update hot.habitaciones set estado = 'limpieza' where id = r102; update hot.habitaciones set estado = 'disponible' where id = r102; perform t.ok(true, 'limpieza sigue cambiando el estado con la validación de jerarquía activa');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.hoteles) = 0, 'otra empresa no ve los hoteles');
  insert into hot.hoteles (empresa_id, nombre) values (e2,'Ajeno') returning id into hx;
  perform t.ok(t.falla(format('insert into hot.modulos (empresa_id, hotel_id, nombre) values (%L,%s,''Intruso'')', e2, h1), 'foreign key'), 'no se enlaza un módulo al hotel de otra empresa');
  -- H02: huéspedes y reservas
  perform t.como('recep@t.co');
  insert into hot.huespedes (empresa_id, nombre, doc_tipo, doc_num) values (e1,'Ana Prueba','DPI','1234') returning id into hu;
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu,r101,d,d+2,2,1440) returning id into rv;
  perform t.ok((select codigo from hot.reservas where id=rv) ~ '^R-\d{5}$' and (select creado_por from hot.reservas where id=rv) = '00000000-0000-0000-0000-0000000000b2', 'recepción crea la reserva: código automático y autor registrado');
  perform t.ok(t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (%L,%s,%s,%s,%L,%L)', e1, h1, hu, r101, d+2, d+3), 'reservas_sin_traslape'), 'no se puede reservar una noche ya tomada (última noche de otra reserva)');
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (e1,h1,hu,r101,d+3,d+4) returning id into rv2;
  perform t.ok(rv2 is not null, 'el día de salida (última noche + 1) ya se puede vender: noches inclusivas');
  perform t.ok(t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos) values (%L,%s,%s,%s,%L,%L,2)', e1, h1, hu, r102, d, d), 'HOTEL_CAPACIDAD'), 'no se reserva más personas que la capacidad del tipo');
  perform t.ok(t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (%L,%s,%s,%s,%L,%L)', e1, h1, hu, r201, d, d), 'HOTEL_JERARQUIA'), 'la habitación debe ser del hotel de la reserva');
  perform t.ok(t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (%L,%s,%s,%s,%L,%L)', e1, h1, hu, r102, d+1, d), 'check constraint'), 'la última noche no puede ser antes de la primera');
  perform t.ok((select count(*) from hot.habitaciones_libres(h1, d, d+2, 1)) = 1 and (select codigo from hot.habitaciones_libres(h1, d, d+2, 1)) = '102', 'disponibilidad: del rango solo queda libre la 102');
  perform t.ok((select count(*) from hot.habitaciones_libres(h1, d+5, d+6, 2)) = 1, 'disponibilidad: filtra por capacidad (2 personas → solo la doble)');
  perform t.ok(t.falla(format('update hot.reservas set estado=''cancelada'' where id=%s', rv2), 'HOTEL_MOTIVO'), 'cancelar exige motivo');
  update hot.reservas set estado='cancelada', motivo='Cambio de planes' where id=rv2;
  perform t.ok((select count(*) from hot.habitaciones_libres(h1, d+3, d+4, 2)) = 1, 'al cancelar, las noches vuelven a estar libres');
  perform t.ok(t.falla(format('update hot.reservas set estado=''confirmada'' where id=%s', rv2), 'HOTEL_HISTORIAL'), 'una reserva cancelada no se reactiva ni se modifica (historial)');
  perform t.ok(t.falla(format('delete from hot.reservas where id=%s', rv), 'permission denied'), 'las reservas no se borran');
  update hot.reservas set estado='en_casa' where id=rv; perform t.ok((select estado from hot.reservas where id=rv)='en_casa', 'recepción hace el check-in (checkin.operar)');
  perform t.como('lector@t.co'); perform t.ok((select count(*) from hot.reservas) = 2, 'el lector ve las reservas');
  perform t.ok(t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (%L,%s,%s,%s,%L,%L)', e1, h1, hu, r102, d+20, d+20), 'row-level security'), 'el lector no crea reservas');
  perform t.ok(t.falla(format('update hot.reservas set notas=''x'' where id=%s', rv), 'HOTEL_SIN_PERMISO') or (select notas from hot.reservas where id=rv) is null, 'el lector no modifica reservas');
  perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.reservas) = 0 and (select count(*) from hot.huespedes) = 0, 'limpieza no ve reservas ni datos de huéspedes');
  -- matriz aprobada (2-dic-2026): gerente, cajero y auditor
  perform t.como('gerente@t.co'); perform t.ok((select count(*) from hot.reservas) = 2, 'gerente ve las reservas');
  perform t.ok(t.falla(format('insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre) values (%L,%s,''g'',''G'')', e1, h1), 'row-level security'), 'gerente solo ve habitaciones, tipos y tarifas (no los modifica)');
  perform t.como('caja@t.co'); perform t.ok((select count(*) from hot.huespedes) = 0, 'cajero no ve los datos personales completos del huésped (la vista con solo el nombre llega con la caja)');
  perform t.como('audit@t.co'); perform t.ok((select count(*) from hot.reservas) = 2, 'auditor ve las reservas');
  perform t.ok(t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (%L,%s,%s,%s,%L,%L)', e1, h1, hu, r102, d+30, d+30), 'row-level security'), 'auditor no crea reservas');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.reservas) = 0 and (select count(*) from hot.huespedes) = 0, 'otra empresa no ve reservas ni huéspedes');
  perform t.ok(t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (%L,%s,%s,%s,%L,%L)', e2, hx, hu, r102, d, d), 'HOTEL_JERARQUIA') and t.falla(format('insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche) values (%L,%s,%s,(select id from hot.habitaciones limit 1),%L,%L)', e2, hx, hu, d, d), 'HOTEL_JERARQUIA'), 'no se reserva con el huésped o la habitación de otra empresa');
  -- H03: estadías
  perform t.como('recep@t.co');
  declare rh bigint; rf bigint; hu2 bigint; c1 bigint; begin
    insert into hot.huespedes (empresa_id, nombre) values (e1,'Bruno Hoy') returning id into hu2;
    insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos) values (e1,h1,hu2,r102,current_date,current_date+1,1) returning id into rh;
    insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos) values (e1,h1,hu2,r102,current_date+5,current_date+6,1) returning id into rf;
    perform t.ok(t.falla(format('select hot.hacer_checkin(%s)', rf), 'HOTEL_FECHA'), 'no se hace el check-in antes de la fecha de llegada');
    perform t.ok(t.falla(format('insert into hot.consumos (empresa_id, reserva_id, concepto, monto) values (%L,%s,''Minibar'',50)', e1, rh), 'HOTEL_ESTADIA'), 'no se cargan consumos a una reserva que no ha llegado');
    reset role; update hot.habitaciones set estado='limpieza' where id=r102; perform t.como('recep@t.co');
    perform t.ok(t.falla(format('select hot.hacer_checkin(%s)', rh), 'HOTEL_HABITACION_NO_LISTA'), 'no se entrega una habitación que no está limpia');
    perform t.como('limp@t.co'); update hot.habitaciones set estado='disponible' where id=r102;
    perform t.ok(t.falla(format('select hot.hacer_checkin(%s)', rh), 'HOTEL_NO_EXISTE'), 'limpieza no hace check-in (ni siquiera ve la reserva)');
    perform t.como('recep@t.co'); perform hot.hacer_checkin(rh);
    perform t.ok((select estado from hot.reservas where id=rh)='en_casa' and (select checkin_en from hot.reservas where id=rh) is not null and (select estado from hot.habitaciones where id=r102)='ocupada', 'check-in: reserva en casa con hora y habitación ocupada');
    insert into hot.consumos (empresa_id, reserva_id, concepto, monto) values (e1,rh,'Restaurante',145) returning id into c1;
    perform t.ok(t.falla(format('update hot.consumos set monto=1 where id=%s', c1), 'permission denied'), 'un consumo no se edita (ni el monto ni el concepto)');
    perform t.ok(t.falla(format('update hot.consumos set anulado=true where id=%s', c1), 'HOTEL_MOTIVO'), 'anular un consumo exige motivo');
    update hot.consumos set anulado=true, motivo_anulacion='Cargo duplicado' where id=c1;
    perform t.ok(t.falla(format('delete from hot.consumos where id=%s', c1), 'permission denied'), 'los consumos no se borran');
    perform t.ok(t.falla(format('select hot.trasladar(%s,%s,'''')', rh, r101), 'HOTEL_MOTIVO'), 'el traslado exige motivo');
    perform hot.trasladar(rh, r101, 'Ruido en el pasillo');
    perform t.ok((select habitacion_id from hot.reservas where id=rh)=r101 and (select estado from hot.habitaciones where id=r102)='limpieza' and (select estado from hot.habitaciones where id=r101)='ocupada', 'traslado: la estadía pasa a la 101, la 102 queda en limpieza');
    perform t.ok(t.falla(format('select hot.trasladar(%s,%s,''Volver'')', rh, r102), 'HOTEL_HABITACION_NO_LISTA'), 'no se traslada a una habitación sin limpiar');
    perform hot.hacer_checkout(rh);
    perform t.ok((select estado from hot.reservas where id=rh)='salida' and (select estado from hot.habitaciones where id=r101)='limpieza', 'check-out: reserva cerrada y habitación a limpieza');
    perform t.ok(t.falla(format('select hot.hacer_checkout(%s)', rh), 'HOTEL_ESTADO'), 'no se hace check-out dos veces');
    perform t.ok((select string_agg(tipo, ',' order by id) from hot.eventos where reserva_id=rh) = 'checkin,consumo,consumo_anulado,traslado,checkout', 'la bitácora registra check-in, consumo, anulación, traslado y check-out');
    perform t.ok(t.falla(format('insert into hot.eventos (empresa_id, reserva_id, tipo, por) values (%L,%s,''checkout'',''00000000-0000-0000-0000-0000000000b1'')', e1, rh), 'row-level security'), 'nadie escribe en la bitácora a nombre de otra persona');
    perform t.ok(t.falla('delete from hot.eventos', 'permission denied'), 'la bitácora no se borra');
    perform t.como('audit@t.co'); perform t.ok((select count(*) from hot.eventos where reserva_id=rh) = 5, 'el auditor ve la bitácora');
    perform t.como('caja@t.co'); perform t.ok((select count(*) from hot.consumos) = 1, 'el cajero ve los consumos (para cobrar)');
    perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.eventos) = 0 and (select count(*) from hot.consumos) = 0, 'limpieza no ve consumos ni bitácora');
  end;
  -- H04: caja
  declare rc bigint; ry bigint; re bigint; cj bigint; cj2 bigint; ma bigint; mp bigint; hu3 bigint; begin
    perform t.como('recep@t.co'); insert into hot.huespedes (empresa_id, nombre, doc_num) values (e1,'Clara Caja','9999') returning id into hu3;
    insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu3,r102,d+40,d+41,1,960) returning id into rc;
    perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (%L,%s,%s,''anticipo'',100)', e1, h1, rc), 'HOTEL_SIN_PERMISO'), 'recepción sin caja asignada no cobra');
    perform t.ok(t.falla(format('insert into hot.cajas (empresa_id, hotel_id, fondo) values (%L,%s,500)', e1, h1), 'HOTEL_SIN_PERMISO'), 'recepción no abre caja');
    perform t.como('caja@t.co');
    perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (%L,%s,%s,''anticipo'',100)', e1, h1, rc), 'HOTEL_CAJA_CERRADA'), 'sin caja abierta no se registra ningún cobro');
    insert into hot.cajas (empresa_id, hotel_id, fondo) values (e1,h1,500) returning id into cj;
    perform t.ok(t.falla(format('insert into hot.cajas (empresa_id, hotel_id, fondo) values (%L,%s,0)', e1, h1), 'duplicate key'), 'solo una caja abierta por hotel');
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1,h1,rc,'anticipo',300) returning id into ma;
    perform t.ok((select recibo from hot.movimientos where id=ma) ~ '^REC-\d{6}$' and (select caja_id from hot.movimientos where id=ma)=cj, 'el anticipo queda en la caja abierta con recibo automático');
    perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (%L,%s,%s,''anticipo'',800)', e1, h1, rc), 'HOTEL_MONTO'), 'no se cobra más que el saldo');
    perform t.ok((select count(*) from hot.huespedes) = 0 and (select nombre from hot.huespedes_nombres(array[hu3])) = 'Clara Caja', 'el cajero ve solo el nombre del huésped, no sus datos');
    perform t.ok((select saldo from hot.cuenta(rc)) = 660, 'estado de cuenta: 960 − 300 = 660');
    perform t.como('limp@t.co'); update hot.habitaciones set estado='disponible' where id=r101;
    perform t.como('recep@t.co'); insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu3,r101,current_date,current_date+1,1,1000) returning id into ry; perform hot.hacer_checkin(ry);
    perform t.como('caja@t.co');
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1,h1,ry,'deposito',500);
    perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (%L,%s,%s,''aplica_deposito'',600)', e1, h1, ry), 'HOTEL_MONTO'), 'no se aplica más depósito del que hay');
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1,h1,ry,'aplica_deposito',300);
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto, metodo) values (e1,h1,ry,'pago',700,'Efectivo') returning id into mp;
    perform t.ok((select saldo from hot.cuenta(ry)) = 0 and (select deposito_disponible from hot.cuenta(ry)) = 200, 'depósito aplicado al saldo: queda 200 de depósito y saldo cero');
    perform t.como('recep@t.co'); perform t.ok(t.falla(format('select hot.hacer_checkout(%s)', ry), 'HOTEL_DEPOSITO'), 'no se cierra la estadía con depósito pendiente');
    perform t.como('caja@t.co'); perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (%L,%s,%s,''devolucion_deposito'',300)', e1, h1, ry), 'HOTEL_MONTO'), 'no se devuelve más depósito del disponible');
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1,h1,ry,'devolucion_deposito',200);
    perform t.como('recep@t.co'); insert into hot.consumos (empresa_id, reserva_id, concepto, monto) values (e1,ry,'Minibar',40);
    perform t.ok(t.falla(format('select hot.hacer_checkout(%s)', ry), 'HOTEL_SALDO'), 'no se cierra la estadía con saldo pendiente');
    perform t.como('caja@t.co'); insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto, metodo) values (e1,h1,ry,'pago',40,'Tarjeta');
    perform t.como('recep@t.co'); perform hot.hacer_checkout(ry); perform t.ok((select estado from hot.reservas where id=ry)='salida', 'con saldo cero y depósito devuelto, el check-out se cierra');
    perform t.ok((select count(*) from hot.movimientos where id=ma and not anulado) = 1 and t.falla(format('update hot.movimientos set anulado=true, motivo_anulacion=''x'' where id=%s', ma), 'HOTEL_SIN_PERMISO') is not true, 'recepción no anula recibos');
    perform t.ok((select anulado from hot.movimientos where id=ma) = false, 'y el recibo sigue vigente');
    perform t.como('caja@t.co');
    perform t.ok(t.falla(format('update hot.movimientos set anulado=true where id=%s', ma), 'HOTEL_MOTIVO'), 'anular un recibo exige motivo');
    perform t.ok(t.falla(format('update hot.movimientos set monto=1 where id=%s', ma), 'permission denied'), 'un recibo no se edita');
    update hot.movimientos set anulado=true, motivo_anulacion='Error de captura' where id=ma;
    perform t.ok((select saldo from hot.cuenta(rc)) = 960, 'el recibo anulado deja de contar en el saldo');
    perform t.ok(t.falla(format('delete from hot.movimientos where id=%s', ma), 'permission denied'), 'los recibos no se borran');
    perform t.ok(t.falla(format('update hot.cajas set notas=''x'' where id=%s', cj), 'HOTEL_ARQUEO'), 'cerrar caja exige el efectivo contado');
    update hot.cajas set contado=1490 where id=cj;
    perform t.ok((select esperado from hot.cajas where id=cj)=1500 and (select diferencia from hot.cajas where id=cj)=-10, 'arqueo: fondo 500 + efectivo 1200 − devolución 200 = 1500 esperado; faltan 10 (la tarjeta y el depósito aplicado no cuentan como efectivo)');
    perform t.ok(t.falla(format('update hot.movimientos set anulado=true, motivo_anulacion=''tarde'' where id=%s', mp), 'HOTEL_CAJA_CERRADA'), 'no se anulan recibos de un turno cerrado');
    perform t.ok(t.falla(format('update hot.cajas set contado=1500 where id=%s', cj), 'HOTEL_HISTORIAL'), 'un turno cerrado no se modifica');
    insert into hot.cajas (empresa_id, hotel_id, fondo) values (e1,h1,0) returning id into cj2;
    perform t.como('recep@t.co'); insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu3,r102,d+50,d+50,1,480) returning id into re;
    perform t.como('caja@t.co'); insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1,h1,re,'anticipo',200);
    perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (%L,%s,%s,''devolucion'',200)', e1, h1, re), 'HOTEL_MONTO'), 'no se devuelve el anticipo de una reserva vigente');
    perform t.como('recep@t.co'); update hot.reservas set estado='cancelada', motivo='Cambio de planes' where id=re;
    perform t.como('caja@t.co'); perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (%L,%s,%s,''devolucion'',250)', e1, h1, re), 'HOTEL_MONTO'), 'no se devuelve más de lo pagado');
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1,h1,re,'devolucion',200); perform t.ok((select pagado from hot.cuenta(re)) = 0, 'devolución del anticipo de una reserva cancelada');
    perform t.como('audit@t.co'); perform t.ok((select count(*) from hot.cajas) = 2 and (select count(*) from hot.movimientos) = 8 and (select count(*) from hot.eventos where tipo in ('caja_abierta','caja_cerrada','movimiento','movimiento_anulado')) = 12, 'el auditor ve cajas, recibos y su bitácora');
    perform t.ok(t.falla(format('insert into hot.cajas (empresa_id, hotel_id) values (%L,%s)', e1, h2), 'HOTEL_SIN_PERMISO'), 'el auditor no opera la caja');
    perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.cajas) = 0 and (select count(*) from hot.movimientos) = 0, 'limpieza no ve la caja');
    perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.movimientos) = 0 and (select count(*) from hot.huespedes_nombres(array[hu3])) = 0, 'otra empresa no ve recibos ni nombres');
  end;
  -- H05: tarifas, políticas y reportes
  declare b date; ep1 bigint; ep2 bigint; ra bigint; tmp bigint; ops int; x record; j jsonb; neto numeric; begin
    b := d + 200; b := b + ((8 - extract(isodow from b)::int) % 7);
    perform t.como('dueno@t.co');
    insert into hot.politicas (empresa_id, hotel_id, finde_pct, larga_noches, larga_pct, anticipo_pct, texto_cancelacion) values (e1,h1,20,3,10,50,'Sin cargo hasta 48 horas antes');
    perform t.ok(t.falla(format('insert into hot.politicas (empresa_id, hotel_id) values (%L,%s)', e1, h1), 'politicas_hotel_id_key'), 'una sola política por hotel');
    perform t.ok(t.falla(format('update hot.politicas set zona=''Marte/Base'' where hotel_id=%s', h1), 'HOTEL_ZONA'), 'la zona horaria debe existir');
    perform t.ok(t.falla(format('update hot.politicas set hotel_id=%s where hotel_id=%s', h2, h1), 'permission denied'), 'el hotel de la política no cambia');
    insert into hot.temporadas (empresa_id, hotel_id, nombre, tipo, desde, hasta) values (e1,h1,'Alta',  'alta',b,b+1) returning id into tmp;
    perform t.ok(t.falla(format('insert into hot.temporadas (empresa_id, hotel_id, nombre, tipo, desde, hasta) values (%L,%s,''Otra'',''feriado'',%L,%L)', e1, h1, b+1, b+2), 'temporadas_sin_traslape'), 'dos temporadas activas no se traslapan');
    insert into hot.temporadas (empresa_id, hotel_id, nombre, tipo, desde, hasta) values (e1,h2,'Alta Montaña','alta',b+1,b+2);
    perform t.ok(true, 'otro hotel sí puede tener temporada en esas fechas');
    insert into hot.tarifas (empresa_id, hotel_id, tipo_id, temporada, precio) values (e1,h1,td,'alta',600),(e1,h1,td,'baja',500);
    perform t.ok(t.falla(format('insert into hot.tarifas (empresa_id, hotel_id, tipo_id, temporada, precio) values (%L,%s,%s,''alta'',1)', e1, h1, tx), 'HOTEL_JERARQUIA'), 'la tarifa es del hotel de su tipo');
    perform t.ok(t.falla(format('insert into hot.tarifas (empresa_id, hotel_id, tipo_id, temporada, precio) values (%L,%s,%s,''alta'',700)', e1, h1, td), 'tarifas_tipo_id_temporada_key'), 'una tarifa por tipo y temporada');
    perform t.ok(t.falla(format('delete from hot.tarifas where tipo_id=%s', td), 'permission denied'), 'las tarifas no se borran');
    j := hot.cotizar(td, b, b+4);
    perform t.ok((j->>'subtotal')::numeric = 2800 and (j->>'descuento')::numeric = 280 and (j->>'total')::numeric = 2520 and (j->>'anticipo')::numeric = 1260 and jsonb_array_length(j->'noches') = 5,
      'cotización: 2 noches alta 600 + 2 baja 500 + viernes 500×1.2 = 2800; −10 % por 5 noches = 2520; anticipo 50 % = 1260');
    perform t.ok((hot.cotizar(ti, b+2, b+2)->>'total')::numeric = 350, 'sin tarifa se usa el precio base del tipo');
    perform t.ok(t.falla(format('select hot.cotizar(%s, %L, %L)', td, b+3, b), 'HOTEL_FECHAS'), 'cotizar exige un rango válido');
    perform t.como('recep@t.co');
    perform t.ok((select count(*) from hot.tarifas) = 2 and (select count(*) from hot.temporadas) = 2 and (hot.cotizar(td, b, b)->>'total')::numeric = 600, 'recepción ve tarifas y cotiza');
    update hot.tarifas set precio = 1 where tipo_id = td; perform t.ok((select min(precio) from hot.tarifas) = 500, 'recepción no cambia tarifas');
    perform t.ok(t.falla(format('insert into hot.temporadas (empresa_id, hotel_id, nombre, tipo, desde, hasta) values (%L,%s,''X'',''alta'',%L,%L)', e1, h1, b+50, b+51), 'row-level security'), 'recepción no crea temporadas');
    perform t.como('gerente@t.co'); update hot.politicas set finde_pct = 0 where hotel_id = h1;
    perform t.ok((select finde_pct from hot.politicas where hotel_id=h1) = 20, 'el gerente ve pero no cambia políticas (matriz: tarifas «Ver»)');
    perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.tarifas) = 0 and (select count(*) from hot.politicas) = 0, 'limpieza no ve tarifas ni políticas');
    perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.tarifas) = 0 and t.falla(format('select hot.cotizar(%s, %L, %L)', td, b, b), 'HOTEL_NO_EXISTE'), 'otra empresa no ve tarifas ni cotiza');
    perform t.como('caja@t.co'); perform t.ok((select count(*) from hot.hoteles where id=h1) = 1 and (select count(*) from hot.habitaciones where hotel_id=h1) > 0 and (select count(*) from hot.reservas where hotel_id=h1) > 0 and (select count(*) from hot.huespedes) = 0,
      'el cajero ve el hotel y los códigos de habitación para sus recibos, sin datos del huésped');
    -- reportes
    perform t.como('dueno@t.co'); update hot.temporadas set activo = false where id = tmp;
    insert into hot.temporadas (empresa_id, hotel_id, nombre, tipo, desde, hasta) values (e1,h1,'Feriado','feriado',b+1,b+2); perform t.ok(true, 'una temporada desactivada libera sus fechas (no se borra)');
    insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'P1',h1,m1,2,td) returning id into ep1;
    insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'P2',h1,m1,2,td) returning id into ep2;
    select count(*) into ops from hot.habitaciones where hotel_id = h1 and activo and estado <> 'fuera_de_servicio';
    perform t.como('recep@t.co');
    insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, total_hospedaje) values (e1,h1,hu,ep1,b,b+1,1200),(e1,h1,hu,ep2,b+1,b+1,500);
    insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, total_hospedaje, estado) values (e1,h1,hu,ep2,b+3,b+3,500,'tentativa');
    insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, total_hospedaje, estado, motivo) values (e1,h1,hu,ep1,b+3,b+3,500,'cancelada','Cambio de planes');
    perform t.como('audit@t.co');
    select * into x from hot.reporte_resumen(h1, b, b+3);
    perform t.ok(x.noches_vendidas = 3 and x.capacidad = ops * 4 and x.hospedaje = 1700 and x.adr = 566.67 and x.revpar = round(1700.0 / (ops * 4), 2) and x.ocupacion = round(300.0 / (ops * 4), 1),
      format('resumen: 3 noches vendidas de %s, hospedaje 1700, ADR 566.67, RevPAR %s (tentativas y canceladas no cuentan)', ops * 4, round(1700.0 / (ops * 4), 2)));
    perform t.ok((select string_agg(vendidas::text, ',' order by dia) from hot.reporte_ocupacion(h1, b, b+3)) = '1,2,0,0', 'ocupación diaria 1, 2, 0, 0');
    perform t.ok((select noches from hot.reporte_por_tipo(h1, b, b+3) where tipo='Doble') = 3 and (select ingreso from hot.reporte_por_tipo(h1, b, b+3) where tipo='Doble') = 1700, 'ingresos por tipo: Doble, 3 noches, 1700');
    perform t.ok(t.falla(format('select * from hot.reporte_resumen(%s, %L, %L)', h1, b, b+400), 'HOTEL_FECHAS'), 'un reporte abarca como máximo un año');
    perform t.como('recep@t.co'); perform t.ok(t.falla(format('select * from hot.reporte_resumen(%s, %L, %L)', h1, b, b), 'HOTEL_SIN_PERMISO'), 'recepción no ve reportes');
    perform t.como('caja@t.co'); perform t.ok(t.falla(format('select * from hot.reporte_ocupacion(%s, %L, %L)', h1, b, b), 'HOTEL_SIN_PERMISO'), 'el cajero no ve reportes de ocupación');
    select coalesce(sum(case when tipo in ('anticipo','pago','deposito') then monto when tipo in ('devolucion','devolucion_deposito') then -monto else 0 end), 0) into neto from hot.movimientos where hotel_id = h1 and not anulado;
    perform t.ok((select sum(r.neto) from hot.reporte_caja(h1, current_date - 1, current_date + 1) r) = neto and (select sum(r.anulados) from hot.reporte_caja(h1, current_date - 1, current_date + 1) r) >= 1,
      format('reporte de caja del cajero: neto %s coincide con los recibos vigentes; los anulados se cuentan aparte', neto));
    perform t.como('recep@t.co'); perform t.ok(t.falla(format('select * from hot.reporte_caja(%s, %L, %L)', h1, b, b), 'HOTEL_SIN_PERMISO'), 'recepción no ve el reporte de caja');
    perform t.como('otro@t.co'); perform t.ok(t.falla(format('select * from hot.reporte_resumen(%s, %L, %L)', h1, b, b), 'HOTEL_SIN_PERMISO'), 'otra empresa no ve reportes de este hotel');
  end;
  perform t.como(null,'aal1',null,'anon'); perform t.ok(t.falla('select * from hot.reservas', 'permission denied'), 'anon no accede a reservas');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H01/H02"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"
N=$(Q -At -c "select count(*) from hot.habitaciones"); R=$(Q -At -c "select count(*) from hot.reservas")
Q -f hotel/migraciones/H05_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H05"; }
[ "$(Q -At -c "select count(*) from hot.respaldo_h05 where tabla='tarifas'")" = "2" ] || fallo "H05 no respaldó tarifas"; ok "reversión H05: tarifas, temporadas y políticas respaldadas"
Q -f hotel/migraciones/H04_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H04"; }
Q -f hotel/migraciones/H03_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H03"; }
Q -f hotel/migraciones/H02_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H02"; }
Q -f hotel/migraciones/H01_reversion.sql >/dev/null 2>$D/err.txt && fallo "H01 debía negarse a revertir con códigos repetidos entre hoteles" ; ok "la reversión de H01 se detiene si hay códigos repetidos entre hoteles (no rompe datos)"
Q -c "begin; select t.como('dueno@t.co'); update hot.habitaciones set codigo='C101' where codigo='101' and modulo_id=(select id from hot.modulos where nombre='Cabañas'); commit;" >/dev/null
Q -f hotel/migraciones/H01_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H01"; }
[ "$(Q -At -c "select count(*) from hot.habitaciones")" = "$N" ] && [ "$(Q -At -c "select count(*) from hot.respaldo_h02 where tabla='reservas'")" = "$R" ] || fallo "la reversión perdió datos"; ok "reversión H02 y H01: habitaciones intactas ($N) y reservas respaldadas ($R)"
for h in H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no se reaplica $h"; }; done; ok "H01 a H05 se vuelven a aplicar después de revertir"
echo "HOTEL H01–H05 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones de RLS y negocio)"
