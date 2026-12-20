#!/usr/bin/env bash
# NEXA Hotel H21 (auditoría de operación): canal ampliado, hora estimada de llegada, cierre del día (quién lo crea, quién lo ve, no se cambia ni se borra), reversión que conserva todo.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel21-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H09_fel_pruebas H18_nit_nombre H20_factura_por_pago H21_auditoria_operacion; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H21_auditoria_operacion.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H21 no es idempotente"; }; ok "H00 a H21 cargan sobre CORE y H21 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b9','limp@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; m1 bigint; td bigint; r101 bigint; hu bigint; rv bigint; rv2 bigint; c text; j jsonb; h2 bigint; d date := current_date; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Del Río PR','Del Río SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro Hotel','Otro SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"hotel","codigo":"cajero"}]'::jsonb); perform api.invitacion_crear(e1,'limp@t.co','[{"modulo":"hotel","codigo":"limpieza"}]'::jsonb);
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b4','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  foreach c in array array['recep@t.co','caja@t.co','limp@t.co'] loop reset role; select id into inv from core.invitaciones where email=c; perform t.como(c); perform api.invitacion_aceptar(inv); end loop;
  reset role; insert into hot.hoteles (empresa_id, nombre) values (e1,'Del Río') returning id into h1; insert into hot.modulos (empresa_id, hotel_id, nombre) values (e1,h1,'Edificio') returning id into m1;
  perform t.como('dueno@t.co');
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'doble','Doble',2,480) returning id into td;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'101',h1,m1,1,td) returning id into r101;
  insert into hot.huespedes (empresa_id, nombre, nit, nit_nombre, correo, doc_num) values (e1,'Ana Prueba','1234567','EMPRESA DE PRUEBA, S.A.','f@t.co','0000000000101') returning id into hu;
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu,r101,d,d+2,2,1440) returning id into rv;
  perform hot.hacer_checkin(rv);
  -- canal y hora de llegada
  perform t.como('recep@t.co');
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje, origen, hora_llegada) values (e1,h1,hu,r101,d+10,d+11,1,960,'whatsapp','15:30') returning id into rv2;
  perform t.ok((select origen from hot.reservas where id = rv2) = 'whatsapp', 'recepción guarda una reserva que llegó por WhatsApp');
  perform t.ok((select hora_llegada from hot.reservas where id = rv2) = '15:30'::time, 'y su hora estimada de llegada');
  update hot.reservas set origen = 'booking', hora_llegada = '20:00' where id = rv2;
  perform t.ok((select origen || ' ' || hora_llegada::text from hot.reservas where id = rv2) = 'booking 20:00:00', 'recepción puede cambiar canal y hora de llegada');
  perform t.ok(t.falla(format('update hot.reservas set origen = ''inventado'' where id = %s', rv2), 'check constraint'), 'un canal desconocido se rechaza');
  perform t.ok((select origen from hot.reservas where id = rv) = 'directa', 'las reservas existentes conservan su canal (directa por omisión)');
  -- cierre del día
  perform t.ok(t.falla(format('insert into hot.cierres_dia (empresa_id, hotel_id, fecha, resumen) values (%L,%s,%L,''{}'')', e1, h1, d), 'row-level security'), 'recepción no cierra el día');
  perform t.ok((select count(*) from hot.cierres_dia) = 0, 'ni lo ve');
  perform t.como('caja@t.co');
  insert into hot.cierres_dia (empresa_id, hotel_id, fecha, resumen) values (e1, h1, d, '{"ocupacion":50,"ingreso":1440}');
  perform t.ok((select count(*) from hot.cierres_dia where fecha = d) = 1, 'el cajero (caja.operar) cierra el día');
  perform t.ok((select cerrado_por from hot.cierres_dia where fecha = d) = '00000000-0000-0000-0000-0000000000b6', 'queda quién lo cerró');
  perform t.ok(t.falla(format('insert into hot.cierres_dia (empresa_id, hotel_id, fecha) values (%L,%s,%L)', e1, h1, d), 'duplicate key'), 'un solo cierre por hotel y día');
  perform t.ok(t.falla(format('insert into hot.cierres_dia (empresa_id, hotel_id, fecha, cerrado_por) values (%L,%s,%L,%L)', e1, h1, d-1, '00000000-0000-0000-0000-0000000000b1'), 'row-level security'), 'no se puede cerrar a nombre de otra persona');
  perform t.ok(t.falla('update hot.cierres_dia set notas = ''x''', 'permission denied'), 'un cierre no se cambia');
  perform t.ok(t.falla('delete from hot.cierres_dia', 'permission denied'), 'ni se borra');
  perform t.como('dueno@t.co');
  insert into hot.cierres_dia (empresa_id, hotel_id, fecha) values (e1, h1, d-1);
  perform t.ok((select count(*) from hot.cierres_dia) = 2, 'el administrador cierra y ve los cierres de su hotel');
  perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.cierres_dia) = 0, 'limpieza no ve los cierres');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.cierres_dia) = 0, 'otra empresa no ve los cierres');
  reset role; insert into hot.hoteles (empresa_id, nombre) values (e2,'Otro') returning id into h2;
  perform t.como('otro@t.co');
  perform t.ok(t.falla(format('insert into hot.cierres_dia (empresa_id, hotel_id, fecha) values (%L,%s,%L)', e1, h1, d-2), 'row-level security'), 'otra empresa no cierra el día de este hotel');
  insert into hot.cierres_dia (empresa_id, hotel_id, fecha) values (e2, h2, d);
  perform t.ok((select count(*) from hot.cierres_dia) = 1, 'cada empresa ve solo sus cierres');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H21"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; grep -q "NOTICE:  FALLO" $D/e.txt && fallo "hay comprobaciones en FALLO"
Q -f hotel/migraciones/H21_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H21"; }
[ "$(Q -At -c "select count(*) from hot.cierres_dia")" = 3 ] || fallo "la reversión perdió cierres"
[ "$(Q -At -c "select count(*) from hot.reservas where origen = 'booking' and hora_llegada is not null")" = 1 ] || fallo "la reversión perdió canal u hora"
[ "$(Q -At -c "select count(*) from pg_constraint where conname = 'reservas_origen_ck'")" = 1 ] || fallo "la reversión quitó el canal ampliado aunque hay una reserva de Booking"
[ "$(Q -At -c "select has_table_privilege('authenticated','hot.cierres_dia','INSERT')")" = f ] || fallo "la reversión no quitó el permiso de cerrar el día"
ok "la reversión conserva cierres, canal y hora, y no rompe la reserva de Booking"
Q -c "update hot.reservas set origen = 'telefono' where origen = 'booking'" >/dev/null; Q -f hotel/migraciones/H21_reversion.sql >/dev/null
[ "$(Q -At -c "select count(*) from pg_constraint where conname = 'reservas_origen_check'")" = 1 ] || fallo "sin canales nuevos la reversión no volvió a la regla anterior"; ok "sin canales nuevos la reversión vuelve a la regla anterior"
Q -f hotel/migraciones/H21_auditoria_operacion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H21 no vuelve a aplicarse tras la reversión"; }; ok "H21 se vuelve a aplicar después de revertir"
echo "HOTEL H21 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
