#!/usr/bin/env bash
# NEXA Hotel H23 (factura por WhatsApp): preferencia por reserva (quién la cambia) y registro de envíos (solo lo escribe el servidor; lo ve quien ve facturas; no se cambia ni se borra), reversión que conserva todo.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel23-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H09_fel_pruebas H18_nit_nombre H20_factura_por_pago H21_auditoria_operacion H23_factura_whatsapp; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H23_factura_whatsapp.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H23 no es idempotente"; }; ok "H00 a H23 cargan sobre CORE y H23 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b9','limp@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare doc uuid; e1 uuid; e2 uuid; inv uuid; h1 bigint; m1 bigint; td bigint; r101 bigint; hu bigint; rv bigint; rv2 bigint; c text; j jsonb; h2 bigint; d date := current_date; begin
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
  -- interruptor Limpieza (hot.politicas.limpieza, por omisión encendido)
  insert into hot.politicas (empresa_id, hotel_id) values (e1, h1) on conflict do nothing;
  perform t.ok((select limpieza from hot.politicas where hotel_id = h1), 'Limpieza encendida por omisión');
  update hot.politicas set limpieza = false where hotel_id = h1;
  perform t.ok(not (select limpieza from hot.politicas where hotel_id = h1), 'el dueño apaga Limpieza');
  reset role; update hot.habitaciones set estado = 'limpieza' where id = r101;
  perform t.ok((select estado from hot.habitaciones where id = r101) = 'disponible', 'con Limpieza apagada la habitación no queda «limpieza» (queda Disponible)');
  update hot.politicas set limpieza = true where hotel_id = h1; update hot.habitaciones set estado = 'limpieza' where id = r101;
  perform t.ok((select estado from hot.habitaciones where id = r101) = 'limpieza', 'con Limpieza encendida sí pasa a «limpieza»');
  perform t.como('dueno@t.co'); update hot.politicas set limpieza = false where hotel_id = h1;
  reset role; perform t.ok((select estado from hot.habitaciones where id = r101) = 'disponible', 'al apagar Limpieza se liberan las que estaban por limpiar');
  perform t.como('dueno@t.co');
  perform t.como('otro@t.co'); update hot.politicas set limpieza = true where hotel_id = h1;
  reset role; perform t.ok(not (select limpieza from hot.politicas where hotel_id = h1), 'otra empresa no cambia Limpieza');
  perform t.como('dueno@t.co');
  -- preferencia de WhatsApp por reserva
  perform t.como('recep@t.co');
  update hot.reservas set fac_whatsapp = true where id = rv;
  perform t.ok((select fac_whatsapp from hot.reservas where id = rv), 'recepción marca «enviar factura por WhatsApp» en una estadía en casa');
  perform t.como('limp@t.co');
  perform t.ok((select count(*) from hot.reservas where id = rv) = 0, 'limpieza no ve la reserva (ni su preferencia)');
  perform t.como('otro@t.co');
  update hot.reservas set fac_whatsapp = false where id = rv;
  reset role; perform t.ok((select fac_whatsapp from hot.reservas where id = rv), 'otra empresa no cambia la preferencia');
  -- registro de envíos: solo el servidor
  insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, parte) values (e1, h1, rv, '{"tipoId":"CF","id":"CF","nombre":"Consumidor Final"}', '[{"tipo":"Servicio","descripcion":"Hospedaje","cantidad":"1","precioUnitario":"100","descuento":"0"}]', 100, 1) returning id into doc;
  insert into hot.fel_envios (empresa_id, reserva_id, documento_id, telefono, estado, automatico) values (e1, rv, doc, '50240112233', 'aceptado', true);
  perform t.ok(t.falla('insert into hot.fel_envios (empresa_id, reserva_id, documento_id, telefono, estado) values (''00000000-0000-0000-0000-000000000000'',1,''00000000-0000-0000-0000-000000000000'',''123'',''aceptado'')', 'check constraint'), 'el teléfono se valida (8 a 15 dígitos)');
  perform t.ok(t.falla('update hot.fel_envios set estado = ''fallido''', 'no se cambia'), 'un envío registrado no se cambia (ni el servidor)');
  perform t.ok(t.falla('delete from hot.fel_envios', 'no se cambia'), 'ni se borra');
  perform t.como('caja@t.co');
  perform t.ok((select count(*) from hot.fel_envios) = 1, 'el cajero ve el envío (ve las facturas)');
  perform t.ok(t.falla(format('insert into hot.fel_envios (empresa_id, reserva_id, documento_id, telefono, estado) values (%L,%s,%L,''50240112233'',''aceptado'')', e1, rv, doc), 'permission denied'), 'una persona no puede registrar envíos (solo el servidor)');
  perform t.como('recep@t.co'); perform t.ok((select count(*) from hot.fel_envios) = 1, 'recepción ve el envío');
  perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.fel_envios) = 0, 'limpieza no ve los envíos');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.fel_envios) = 0, 'otra empresa no ve los envíos');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H23"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; grep -q "NOTICE:  FALLO" $D/e.txt && fallo "hay comprobaciones en FALLO"
Q -f hotel/migraciones/H23_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H23"; }
[ "$(Q -At -c "select count(*) from hot.fel_envios")" = 1 ] || fallo "la reversión perdió envíos"
[ "$(Q -At -c "select count(*) from hot.reservas where fac_whatsapp")" = 1 ] || fallo "la reversión perdió la preferencia"
[ "$(Q -At -c "select has_table_privilege('authenticated','hot.fel_envios','SELECT')")" = f ] || fallo "la reversión no quitó la lectura"
ok "la reversión conserva envíos y preferencias"
Q -f hotel/migraciones/H23_factura_whatsapp.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H23 no vuelve a aplicarse tras la reversión"; }; ok "H23 se vuelve a aplicar después de revertir"
echo "HOTEL H23 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
