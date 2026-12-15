#!/usr/bin/env bash
# NEXA Hotel H24 (auditoría por casos): fecha del hotel en su zona, llegada tardía sin cobrar noches perdidas, consumos con la fecha del hotel, no se cancela a quien está en casa; reversión.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel24-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H09_fel_pruebas H08_cobro_checkin H18_nit_nombre H20_factura_por_pago H21_auditoria_operacion H23_factura_whatsapp H24_auditoria_casos; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H24_auditoria_casos.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H24 no es idempotente"; }; ok "H00 a H24 cargan sobre CORE y H24 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b9','limp@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; m1 bigint; td bigint; r101 bigint; r102 bigint; r103 bigint; hu bigint; rv bigint; rv2 bigint; rv3 bigint; c text; hoy date; ev jsonb; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Del Río PR','Del Río SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro Hotel','Otro SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"hotel","codigo":"cajero"}]'::jsonb); perform api.invitacion_crear(e1,'limp@t.co','[{"modulo":"hotel","codigo":"limpieza"}]'::jsonb);
  foreach c in array array['recep@t.co','caja@t.co','limp@t.co'] loop reset role; select id into inv from core.invitaciones where email=c; perform t.como(c); perform api.invitacion_aceptar(inv); end loop;
  reset role; insert into hot.hoteles (empresa_id, nombre) values (e1,'Del Río') returning id into h1; insert into hot.modulos (empresa_id, hotel_id, nombre) values (e1,h1,'Edificio') returning id into m1;
  perform t.como('dueno@t.co');
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'doble','Doble',2,250) returning id into td;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'101',h1,m1,1,td) returning id into r101;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'102',h1,m1,1,td) returning id into r102;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'103',h1,m1,1,td) returning id into r103;
  insert into hot.huespedes (empresa_id, nombre) values (e1,'Ana Prueba') returning id into hu;
  insert into hot.politicas (empresa_id, hotel_id) values (e1, h1) on conflict do nothing;
  -- 1) fecha del hotel
  hoy := hot.hoy(h1);
  perform t.ok(hoy = (now() at time zone 'America/Guatemala')::date, 'hot.hoy = fecha de Guatemala (no la del servidor en UTC)');
  update hot.politicas set zona = 'Pacific/Kiritimati' where hotel_id = h1;
  perform t.ok(hot.hoy(h1) = (now() at time zone 'Pacific/Kiritimati')::date, 'hot.hoy sigue la zona del hotel');
  hoy := hot.hoy(h1);
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu,r101,hoy,hoy,1,250) returning id into rv;
  perform t.como('recep@t.co'); perform hot.hacer_checkin(rv);
  perform t.ok((select estado from hot.reservas where id = rv) = 'en_casa', 'check-in de 1 noche con la fecha del hotel (antes fallaba de noche: «la reserva ya terminó»)');
  perform t.ok(t.falla(format('update hot.reservas set estado = %L, motivo = %L where id = %s', 'cancelada', 'prueba', rv), 'ya está en casa'), 'a quien está en casa no se le cancela');
  perform t.ok(t.falla(format('update hot.reservas set estado = %L, motivo = %L where id = %s', 'no_show', 'prueba', rv), 'ya está en casa'), 'ni se marca no show');
  insert into hot.consumos (empresa_id, reserva_id, concepto, monto) values (e1, rv, 'Minibar', 25);
  perform t.ok((select fecha from hot.consumos where reserva_id = rv) = hoy, 'el consumo queda con la fecha del hotel');
  -- 2) llegada tardía: debía llegar hace 2 noches, 4 noches por Q1,000 → quedan 2 noches por Q500
  perform t.como('dueno@t.co');
  update hot.politicas set zona = 'America/Guatemala' where hotel_id = h1; hoy := hot.hoy(h1);
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje, estado) values (e1,h1,hu,r102,hoy-2,hoy+1,1,1000,'confirmada') returning id into rv2;
  perform t.como('recep@t.co'); perform hot.hacer_checkin(rv2);
  perform t.ok((select primera_noche from hot.reservas where id = rv2) = hoy and (select total_hospedaje from hot.reservas where id = rv2) = 500, 'llega 2 noches tarde: se anulan y no se cobran (Q1,000 → Q500)');
  select detalle into ev from hot.eventos where reserva_id = rv2 and tipo = 'checkin';
  perform t.ok((ev ->> 'noches_anuladas')::int = 2 and (ev ->> 'total_antes')::numeric = 1000, 'la bitácora guarda las noches anuladas y el total anterior');
  -- 3) llegada a tiempo: no cambia nada
  perform t.como('dueno@t.co');
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje, estado) values (e1,h1,hu,r103,hoy,hoy+1,1,500,'confirmada') returning id into rv3;
  perform t.como('recep@t.co'); perform hot.hacer_checkin(rv3);
  perform t.ok((select total_hospedaje from hot.reservas where id = rv3) = 500 and (select primera_noche from hot.reservas where id = rv3) = hoy, 'si llega a tiempo, el total no cambia');
  -- 5) sobrante: pagó 2 noches y usa 1 → se cobra solo lo usado y se devuelve el sobrante (no más)
  perform t.como('dueno@t.co'); insert into hot.cajas (empresa_id, hotel_id, fondo) values (e1, h1, 0);
  insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto, concepto) values (e1, h1, (select id from hot.cajas where hotel_id = h1 and cerrada_en is null), rv3, 'pago', 'Efectivo', 500, 'Pago 2 noches');
  update hot.reservas set ultima_noche = primera_noche, total_hospedaje = 250 where id = rv3;
  perform t.ok(t.falla(format('insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto, concepto) values (%L, %s, (select id from hot.cajas where hotel_id = %s and cerrada_en is null), %s, %L, %L, 251, %L)', e1, h1, h1, rv3, 'devolucion', 'Efectivo', 'x'), 'sobrante'), 'no se devuelve más que el sobrante');
  insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto, concepto) values (e1, h1, (select id from hot.cajas where hotel_id = h1 and cerrada_en is null), rv3, 'devolucion', 'Efectivo', 250, 'Devolución del sobrante');
  perform t.ok((select saldo from hot.cuenta(rv3)) = 0, 'se devuelve el sobrante de una estadía en casa y la cuenta queda en cero');
  perform hot.hacer_checkout(rv3);
  perform t.ok((select estado from hot.reservas where id = rv3) = 'salida', 'y el check-out cierra');
  -- 4) reglas que siguen igual
  perform t.ok(t.falla(format('select hot.hacer_checkin(%s)', rv2), 'la reserva está'), 'no se repite el check-in');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.reservas where id = rv2) = 0, 'otra empresa no ve la reserva');
  perform t.como('limp@t.co'); perform t.ok(t.falla(format('select hot.hacer_checkin(%s)', rv2), ''), 'limpieza no hace check-in');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H24"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; grep -q "NOTICE:  FALLO" $D/e.txt && fallo "hay comprobaciones en FALLO"
Q -f hotel/migraciones/H24_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H24"; }
[ "$(Q -At -c "select count(*) from hot.reservas")" = 3 ] || fallo "la reversión perdió reservas"
[ "$(Q -At -c "select total_hospedaje from hot.reservas where primera_noche < ultima_noche order by id limit 1")" = 500.00 ] || fallo "la reversión cambió el total ajustado"
[ "$(Q -At -c "select to_regprocedure('hot.hoy(bigint)') is null")" = t ] || fallo "la reversión no retiró hot.hoy"
ok "la reversión conserva los datos y vuelve a las funciones anteriores"
Q -f hotel/migraciones/H24_auditoria_casos.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H24 no vuelve a aplicarse tras la reversión"; }; ok "H24 se vuelve a aplicar después de revertir"
echo "HOTEL H24 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
