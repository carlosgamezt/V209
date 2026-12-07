#!/usr/bin/env bash
# NEXA Hotel H20 (una factura por cada pago): varias facturas por reserva (parte), guardián, datos de facturación para caja (nit solo con caja.cobrar), reversión que conserva todo.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel20-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H09_fel_pruebas H18_nit_nombre H20_factura_por_pago; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H20_factura_por_pago.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H20 no es idempotente"; }; ok "H00 a H20 cargan sobre CORE y H20 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b9','limp@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; m1 bigint; td bigint; r101 bigint; hu bigint; rv bigint; rv2 bigint; c text; j jsonb; doc uuid; op1 uuid := gen_random_uuid(); op2 uuid := gen_random_uuid(); op3 uuid := gen_random_uuid(); d date := current_date; begin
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
  -- varias facturas por reserva (lo hace la función del servidor con su conexión)
  reset role;
  insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, concepto, parte) values (e1, h1, rv, '{"tipoId":"CF","id":"CF","nombre":"Consumidor Final"}', '[{"descripcion":"Hospedaje 1 noche"}]', 480, 'Hospedaje 1 noche · hasta la noche del 06/12', 1) returning id into doc;
  insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, concepto, parte) values (e1, h1, rv, '{"tipoId":"CF","id":"CF","nombre":"Consumidor Final"}', '[{"descripcion":"Hospedaje 2 noches"}]', 960, 'Hospedaje 2 noches', 2);
  perform t.ok((select count(*) from hot.fel_documentos where reserva_id = rv) = 2, 'una reserva puede tener varias facturas (una por cada pago)');
  perform t.ok(t.falla(format('insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, parte) values (%L,%s,%s,''{"tipoId":"CF"}'',''[{}]'',1,2)', e1, h1, rv), 'duplicate key'), 'no se repite la misma parte de una reserva');
  perform t.ok(t.falla(format('insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, parte) values (%L,%s,%s,''{"tipoId":"CF"}'',''[{}]'',1,0)', e1, h1, rv), 'check constraint'), 'la parte va de 1 a 99');
  perform t.ok(t.falla(format('update hot.fel_documentos set parte = 5 where id = %L', doc), 'no cambia de reserva'), 'una factura no cambia de parte');
  insert into hot.fel_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id)
    values (op1, e1, doc, gen_random_uuid(), repeat('a', 64), 'h', '2026-12-06T10:00:00-06:00', 1, '480.000000', 'preparada', 1, 1, '00000000-0000-0000-0000-0000000000b1');
  update hot.fel_operaciones set estado = 'enviando' where id = op1;
  perform t.ok(t.falla(format('update hot.fel_documentos set concepto = ''otro'' where id = %L', doc), 'ya se envió'), 'el concepto no cambia una vez enviada a Digifact');
  perform t.como('dueno@t.co');
  perform t.ok(t.falla(format('insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, parte) values (%L,%s,%s,''{"tipoId":"CF"}'',''[{}]'',1,3)', e1, h1, rv), 'permission denied'), 'las personas siguen sin poder escribir facturas directamente');
  perform t.ok((select count(*) from hot.fel_documentos) = 2, 'el administrador ve las dos facturas de la estadía');
  -- datos de facturación del huésped para caja
  perform t.como('caja@t.co');
  perform t.ok(t.falla('select nombre from hot.huespedes', 'permission denied') or (select count(*) from hot.huespedes) = 0, 'el cajero sigue sin leer la ficha completa del huésped');
  select to_jsonb(x) into j from hot.huespedes_nombres(array[hu]) x;
  perform t.ok(j->>'nombre' = 'Ana Prueba' and j->>'nit' = '1234567' and j->>'nit_nombre' = 'EMPRESA DE PRUEBA, S.A.' and j->>'correo' = 'f@t.co', 'el cajero recibe NIT, nombre del NIT y correo para facturar (ya no sale Consumidor final)');
  perform t.ok(not (j ? 'doc_num') and not (j ? 'telefono'), 'pero no el documento ni el teléfono del huésped');
  perform t.como('recep@t.co'); perform t.ok((select count(*) from hot.huespedes_nombres(array[hu])) = 0, 'sin permiso de caja no recibe nada');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.huespedes_nombres(array[hu])) = 0, 'otra empresa no recibe nada');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H20"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; grep -q "NOTICE:  FALLO" $D/e.txt && fallo "hay comprobaciones en FALLO"
Q -f hotel/migraciones/H20_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H20"; }
[ "$(Q -At -c "select count(*) from hot.fel_documentos")" = 2 ] || fallo "la reversión perdió facturas"
[ "$(Q -At -c "select pg_get_function_result('hot.huespedes_nombres(bigint[])'::regprocedure)")" = "TABLE(id bigint, nombre text)" ] || fallo "la reversión no devolvió huespedes_nombres a solo el nombre"
ok "la reversión conserva las dos facturas y vuelve huespedes_nombres a solo el nombre"
Q -f hotel/migraciones/H20_factura_por_pago.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H20 no vuelve a aplicarse tras la reversión"; }; ok "H20 se vuelve a aplicar después de revertir"
echo "HOTEL H20 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
