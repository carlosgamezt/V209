#!/usr/bin/env bash
# NEXA Hotel H26 (factura programada): programación automática al día de salida, quién programa o quita, guardia (el resultado lo escribe solo el servidor), «listas» espera saldo en cero,
# contexto del servidor (quién certifica y receptor del huésped) y reversión que conserva todo.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel26-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H08_cobro_checkin H09_fel_pruebas H18_nit_nombre H20_factura_por_pago H21_auditoria_operacion H23_factura_whatsapp H24_auditoria_casos H25_aviso_simultaneo H26_factura_programada; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H26_factura_programada.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H26 no es idempotente"; }; ok "H00 a H26 cargan sobre CORE y H26 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b9','limp@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; m1 bigint; td bigint; r101 bigint; r102 bigint; hu bigint; hu2 bigint; rv bigint; rv2 bigint; rv3 bigint; pid bigint; c text; j jsonb; d date := (now() at time zone 'America/Guatemala')::date; begin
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
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'102',h1,m1,1,td) returning id into r102;
  insert into hot.huespedes (empresa_id, nombre, nit, nit_nombre, correo, telefono) values (e1,'Ana Prueba','4512387-1','EMPRESA DE PRUEBA, S.A.','f@t.co','4226 5795') returning id into hu;
  insert into hot.huespedes (empresa_id, nombre) values (e1,'Luis Sin Nit') returning id into hu2;
  insert into hot.politicas (empresa_id, hotel_id) values (e1, h1) on conflict do nothing;
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu,r101,d,d+1,2,960) returning id into rv;
  reset role; perform t.ok(not exists (select 1 from hot.fel_programadas), 'con la opción apagada (por omisión) no se programa nada');
  perform t.ok(not (select fac_programada from hot.politicas where hotel_id = h1), 'Certificación programada apagada por omisión');
  perform t.como('recep@t.co'); update hot.politicas set fac_programada = true where hotel_id = h1;
  reset role; perform t.ok(not (select fac_programada from hot.politicas where hotel_id = h1), 'recepción no enciende la opción (sigue apagada)');
  perform t.como('dueno@t.co'); update hot.politicas set fac_programada = true where hotel_id = h1;
  reset role;
  perform t.ok((select fac_prog_por from hot.politicas where hotel_id = h1) = '00000000-0000-0000-0000-0000000000b1', 'se anota quién encendió la opción');
  perform t.ok((select cuando from hot.fel_programadas where reserva_id = rv) = (((d + 2) + time '12:00') at time zone 'America/Guatemala'), 'al encender, la reserva confirmada queda para el día de salida a las 12:00 de Guatemala');
  perform t.como('recep@t.co');
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu2,r102,d,d,1,480) returning id into rv2;
  reset role; perform t.ok((select cuando from hot.fel_programadas where reserva_id = rv2) = (((d + 1) + time '12:00') at time zone 'America/Guatemala'), 'una reserva nueva se programa sola al día de salida (aunque la haga recepción)');
  perform t.como('recep@t.co'); update hot.reservas set ultima_noche = d + 3 where id = rv;
  reset role; perform t.ok((select cuando from hot.fel_programadas where reserva_id = rv) = (((d + 4) + time '12:00') at time zone 'America/Guatemala'), 'al ampliar la estadía se mueve la hora programada');
  -- recepción cambia la hora a mano
  perform t.como('recep@t.co'); update hot.fel_programadas set cuando = now() + interval '2 hours', manual = true where reserva_id = rv;
  reset role; perform t.ok((select manual and programado_por = '00000000-0000-0000-0000-0000000000b2' from hot.fel_programadas where reserva_id = rv), 'recepción cambia la hora (queda manual y a su nombre)');
  perform t.como('recep@t.co'); update hot.reservas set ultima_noche = d + 2 where id = rv;
  reset role; perform t.ok((select cuando > now() + interval '1 hour' and cuando < now() + interval '3 hours' from hot.fel_programadas where reserva_id = rv), 'una hora cambiada a mano no se mueve al cambiar la estadía');
  perform t.como('recep@t.co');
  perform t.ok(t.falla(format('update hot.fel_programadas set estado = %L where reserva_id = %s', 'certificada', rv), 'solo se puede programar'), 'una persona no puede marcar «certificada»');
  perform t.ok(t.falla(format('update hot.fel_programadas set reserva_id = %s where reserva_id = %s', rv2, rv), ''), 'ni cambiar la reserva');
  perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.fel_programadas) = 0, 'limpieza no ve las programadas');
  update hot.fel_programadas set cuando = now() where reserva_id = rv;
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.fel_programadas) = 0, 'otra empresa no ve las programadas');
  update hot.fel_programadas set cuando = now() where reserva_id = rv;
  reset role; perform t.ok((select manual from hot.fel_programadas where reserva_id = rv), 'otra empresa no cambia la hora');
  perform t.como('caja@t.co'); perform t.ok((select count(*) from hot.fel_programadas) = 2, 'caja ve las programadas');
  -- listas: hora pasada + en casa + saldo cero
  perform t.como('recep@t.co'); update hot.fel_programadas set cuando = now() - interval '1 minute' where reserva_id = rv;
  reset role; perform t.ok(not exists (select 1 from hot.fel_programadas_listas()), 'confirmada (sin check-in) aún no se certifica');
  update hot.reservas set estado = 'en_casa' where id = rv;
  perform t.ok(not exists (select 1 from hot.fel_programadas_listas()), 'en casa con saldo pendiente: espera a que pague');
  perform t.como('caja@t.co'); insert into hot.cajas (empresa_id, hotel_id, fondo) values (e1,h1,0); insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, monto) values (e1, h1, rv, 'pago', 960); reset role;
  perform t.ok((select array_agg(x) from hot.fel_programadas_listas() x) = (select array_agg(id) from hot.fel_programadas where reserva_id = rv), 'pagada y con la hora pasada: lista para certificar');
  perform t.como('dueno@t.co'); update hot.politicas set fac_programada = false where hotel_id = h1; reset role;
  perform t.ok(not exists (select 1 from hot.fel_programadas_listas()), 'con la opción apagada no se certifica nada');
  perform t.como('dueno@t.co'); update hot.politicas set fac_programada = true where hotel_id = h1; reset role;
  -- contexto del servidor
  select id into pid from hot.fel_programadas where reserva_id = rv;
  j := hot.fel_programada_contexto(pid);
  perform t.ok(j #>> '{ctx,actor}' = '00000000-0000-0000-0000-0000000000b1', 'recepción no cobra: certifica a nombre de quien encendió la opción (el dueño)');
  perform t.ok(j -> 'receptor' = '{"tipoId":"NIT","id":"45123871","nombre":"EMPRESA DE PRUEBA, S.A."}'::jsonb, 'receptor desde el huésped (NIT sin guion y nombre de SAT)');
  perform t.ok(j ->> 'whatsapp' = '4226 5795', 'WhatsApp al teléfono del huésped');
  perform t.ok((j #>> '{ctx,cargos}')::numeric = 960 and (j #>> '{ctx,saldo}')::numeric = 0, 'cargos y saldo de la cuenta');
  update hot.politicas set fac_prog_whatsapp = false where hotel_id = h1;
  perform t.ok(hot.fel_programada_contexto(pid) ->> 'whatsapp' is null, 'con WhatsApp apagado en el hotel no se envía');
  update hot.politicas set fac_prog_whatsapp = true where hotel_id = h1; update hot.reservas set fac_whatsapp = false where id = rv;
  perform t.ok(hot.fel_programada_contexto(pid) ->> 'whatsapp' is null, 'ni si la reserva dice «sin WhatsApp»');
  update hot.reservas set fac_whatsapp = null where id = rv;
  select id into pid from hot.fel_programadas where reserva_id = rv2;
  perform t.ok(hot.fel_programada_contexto(pid) -> 'receptor' = '{"tipoId":"CF","id":"CF","nombre":"Consumidor Final"}'::jsonb and hot.fel_programada_contexto(pid) ->> 'whatsapp' is null, 'sin NIT: Consumidor Final; sin teléfono: sin WhatsApp');
  -- el servidor escribe el resultado; después nadie la cambia
  select id into pid from hot.fel_programadas where reserva_id = rv;
  update hot.fel_programadas set estado = 'certificada', resultado = '{"numero":"1"}' where id = pid;
  perform t.como('dueno@t.co');
  perform t.ok(t.falla(format('update hot.fel_programadas set cuando = now() where id = %s', pid), 'ya se certificó'), 'una certificada no se vuelve a programar');
  -- salida antes de lo previsto: se certifica ya
  reset role; update hot.reservas set estado = 'en_casa' where id = rv2; update hot.reservas set estado = 'salida' where id = rv2;
  perform t.ok((select cuando <= now() from hot.fel_programadas where reserva_id = rv2), 'al hacer check-out antes, la factura pasa a «ahora»');
  -- cancelar quita la programada
  perform t.como('recep@t.co');
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu2,r102,d+10,d+11,1,960) returning id into rv3;
  reset role; update hot.reservas set estado = 'cancelada', motivo = 'prueba' where id = rv3;
  perform t.ok((select estado from hot.fel_programadas where reserva_id = rv3) = 'quitada', 'una reserva cancelada queda «quitada»');
  -- recepción la quita y la vuelve a programar
  perform t.como('recep@t.co'); update hot.fel_programadas set estado = 'quitada' where reserva_id = rv2;
  reset role; perform t.ok((select estado from hot.fel_programadas where reserva_id = rv2) = 'quitada', 'recepción quita la programada');
  perform t.ok(not has_function_privilege('authenticated', 'hot.fel_programadas_listas()', 'execute') and not has_function_privilege('authenticated', 'hot.fel_programada_contexto(bigint)', 'execute'), 'listas y contexto solo los ejecuta el servidor');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H26"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; grep -q "NOTICE:  FALLO" $D/e.txt && fallo "hay comprobaciones en FALLO"
N=$(Q -At -c "select count(*) from hot.fel_programadas")
Q -f hotel/migraciones/H26_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H26"; }
[ "$(Q -At -c "select count(*) from hot.fel_programadas")" = "$N" ] || fallo "la reversión perdió programadas"
[ "$(Q -At -c "select has_column_privilege('authenticated','hot.politicas','fac_programada','UPDATE')")" = f ] || fallo "la reversión no quitó el permiso"
ok "la reversión conserva las programadas y retira los permisos"
Q -f hotel/migraciones/H26_factura_programada.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H26 no vuelve a aplicarse tras la reversión"; }; ok "H26 se vuelve a aplicar después de revertir"
# tarea del servidor (pg_cron y pg_net simulados): toma la URL de las tareas de recordatorios y solo llama si hay algo listo
Q -c "create schema if not exists cron; create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text); create function cron.schedule(n text, h text, c text) returns bigint language sql as \$f\$ insert into cron.job (jobname, schedule, command) values (n, h, c) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid \$f\$; create function cron.unschedule(i bigint) returns boolean language sql as \$f\$ delete from cron.job where jobid = i returning true \$f\$;
  create schema if not exists net; create table net.llamadas (url text); create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as \$f\$ insert into net.llamadas values (url) returning 1::bigint \$f\$;
  create table if not exists public.nexa_cron_secret (id int primary key, valor text); insert into public.nexa_cron_secret values (1, 'x') on conflict do nothing;
  insert into cron.job (jobname, schedule, command) values ('rec', '0 14 * * *', \$c\$select net.http_post(url := 'https://abc.supabase.co/functions/v1/recordatorios-de-nexa', headers := '{}'::jsonb, body := '{}'::jsonb)\$c\$)" >/dev/null
Q -f hotel/migraciones/H26_factura_programada.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H26 con pg_cron"; }
[ "$(Q -At -c "select schedule from cron.job where jobname = 'hotel-fel-programada'")" = "* * * * *" ] || fallo "no se programó la tarea"
Q -At -c "select command from cron.job where jobname = 'hotel-fel-programada'" | grep -q "https://abc.supabase.co/functions/v1/hotel-fel-programada" || fallo "URL de la tarea"
Q -c "do \$d\$ begin execute (select command from cron.job where jobname = 'hotel-fel-programada'); end \$d\$" >/dev/null
N1=$(Q -At -c "select count(*) from net.llamadas"); [ "$N1" = 0 ] || fallo "llamó a la función sin nada listo"
Q -c "update hot.fel_programadas set estado = 'programada', cuando = now() - interval '1 minute' where estado = 'certificada'; do \$d\$ begin execute (select command from cron.job where jobname = 'hotel-fel-programada'); end \$d\$" >/dev/null
[ "$(Q -At -c "select count(*) from net.llamadas")" = 1 ] || fallo "no llamó con algo listo"
ok "la tarea cada minuto solo llama a la función cuando hay algo listo"
Q -f hotel/migraciones/H26_reversion.sql >/dev/null && [ "$(Q -At -c "select count(*) from cron.job where jobname = 'hotel-fel-programada'")" = 0 ] || fallo "la reversión no apagó la tarea"; ok "la reversión apaga la tarea"
Q -f hotel/migraciones/H26_factura_programada.sql >/dev/null
echo "HOTEL H26 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
