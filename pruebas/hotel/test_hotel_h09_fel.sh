#!/usr/bin/env bash
# NEXA Hotel H09 (factura FEL de PRUEBAS con Digifact TEST): contexto de facturación por permiso real, RLS de lectura, sin escritura para authenticated/anon,
# una sola operación que bloquea por documento, transiciones válidas, lo certificado inmutable, solo ambiente test, reversión que conserva el historial.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel09-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H09_fel_pruebas; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H09_fel_pruebas.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H09 no es idempotente"; }; ok "H00 a H09 cargan sobre CORE y H09 es idempotente"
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
  insert into hot.huespedes (empresa_id, nombre, nit) values (e1,'Ana Prueba','1234567') returning id into hu;
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu,r101,d,d+2,2,1440) returning id into rv;
  perform hot.hacer_checkin(rv);
  insert into hot.consumos (empresa_id, reserva_id, concepto, monto) values (e1, rv, 'Desayuno', 85), (e1, rv, 'Lavandería', 40);
  update hot.consumos set anulado = true, motivo_anulacion = 'error' where concepto = 'Lavandería';
  -- contexto de facturación
  j := hot.fel_contexto(rv);
  perform t.ok((j->>'cargos')::numeric = 1525 and jsonb_array_length(j->'lineas') = 2, 'el contexto trae la cuenta: hospedaje + consumos vigentes (el anulado no se factura)');
  perform t.ok(j->'lineas'->0->>'descripcion' like 'Hospedaje habitación 101 · 3 noches%' and j->'lineas'->0->>'precioUnitario' = '1440.00' and j->'lineas'->1->>'precioUnitario' = '85.00', 'líneas listas para el motor de FEL (descripción, importes con 2 decimales)');
  perform t.ok((j->>'puede_certificar')::boolean and (j->>'actor')::uuid = '00000000-0000-0000-0000-0000000000b1', 'el administrador del hotel puede certificar; el actor es la persona de la sesión');
  perform t.como('caja@t.co'); j := hot.fel_contexto(rv);
  perform t.ok((j->>'puede_certificar')::boolean and (j->>'cargos')::numeric = 1525, 'el cajero (caja.cobrar) obtiene la misma cuenta y puede certificar');
  perform t.como('recep@t.co'); j := hot.fel_contexto(rv);
  perform t.ok(not (j->>'puede_certificar')::boolean and (j->>'puede_ver')::boolean, 'recepción ve la cuenta pero NO puede certificar (no tiene caja.cobrar)');
  perform t.como('limp@t.co'); perform t.ok(t.falla(format('select hot.fel_contexto(%s)', rv), 'HOTEL_NO_EXISTE'), 'limpieza no ve la reserva');
  perform t.como('otro@t.co'); perform t.ok(t.falla(format('select hot.fel_contexto(%s)', rv), 'HOTEL_NO_EXISTE'), 'otra empresa no ve la reserva (aislamiento)');
  perform t.como('dueno@t.co');
  perform t.ok(t.falla(format('insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total) values (%L,%s,%s,''{"tipoId":"CF"}'',''[{}]'',1)', e1, h1, rv), 'permission denied'), 'una persona no puede escribir documentos fiscales directamente (solo la función del servidor)');
  perform t.ok(t.falla('update hot.fel_operaciones set estado = ''certificada''', 'permission denied'), 'ni marcar operaciones como certificadas');
  perform t.ok(t.falla('select * from hot.fel_artefactos', 'permission denied') and t.falla('select * from hot.fel_bitacora', 'permission denied'), 'archivos XML/PDF y bitácora solo por la función');
  -- lo que hace la función del servidor (conexión propia de la base)
  reset role;
  insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, creado_por) values (e1, h1, rv, '{"tipoId":"CF","id":"CF","nombre":"Consumidor Final"}', (hot.fel_contexto(rv))->'lineas', 1525, '00000000-0000-0000-0000-0000000000b1') returning id into doc;
  perform t.ok(t.falla(format('insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total) values (%L,%s,%s,''{"tipoId":"CF"}'',''[{}]'',1)', e1, h1, rv), 'duplicate key'), 'un solo documento fiscal por reserva');
  perform t.ok(t.falla(format('insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, ambiente) values (%L,%s,%s,''{"tipoId":"CF"}'',''[{}]'',1,''produccion'')', e1, h1, rv), 'check constraint'), 'solo ambiente test: producción no existe en esta fase');
  insert into hot.fel_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id)
    values (op1, e1, doc, gen_random_uuid(), repeat('a', 64), 'h', '2026-12-03T10:00:00-06:00', 1, '1525.000000', 'preparada', 1, 1, '00000000-0000-0000-0000-0000000000b1'),
           (op2, e1, doc, gen_random_uuid(), repeat('b', 64), 'h', '2026-12-03T10:00:00-06:00', 1, '1525.000000', 'preparada', 1, 1, '00000000-0000-0000-0000-0000000000b1');
  perform t.ok(t.falla(format('insert into hot.fel_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, ambiente) values (gen_random_uuid(), %L, %L, gen_random_uuid(), %L, ''h'', ''x'', 1, ''1'', ''preparada'', 1, 1, %L, ''produccion'')', e1, doc, repeat('c',64), '00000000-0000-0000-0000-0000000000b1'), 'check constraint'), 'operaciones solo en ambiente test');
  perform t.ok(t.falla(format('update hot.fel_operaciones set estado = ''certificada'' where id = %L', op1), 'transición no válida'), 'no se salta del estado preparada a certificada sin enviar');
  update hot.fel_operaciones set estado = 'enviando' where id = op1;
  perform t.ok(t.falla(format('update hot.fel_operaciones set estado = ''enviando'' where id = %L', op2), 'fel_op_una_que_bloquea_uq'), 'mientras una operación se envía, otra del mismo documento no puede enviarse (un DTE, un envío)');
  perform t.ok(t.falla(format('update hot.fel_documentos set total = 1 where id = %L', doc), 'ya se envió'), 'el documento no cambia una vez enviado a Digifact');
  update hot.fel_operaciones set estado = 'certificada', resultado = '{"autorizacion":"AAAA-1111","serie":"S1","numero":"123"}' where id = op1;
  update hot.fel_documentos set estado_fiscal = 'certificado', autorizacion = 'AAAA-1111', serie = 'S1', numero = '123' where id = doc;
  perform t.ok(t.falla(format('update hot.fel_operaciones set estado = ''desconocida'' where id = %L', op1), 'ya está cerrada'), 'una operación certificada queda cerrada');
  perform t.ok(t.falla(format('update hot.fel_documentos set receptor = ''{"tipoId":"CF"}'' where id = %L', doc), 'certificado no cambia'), 'un documento certificado no cambia');
  perform t.ok(t.falla(format('delete from hot.fel_documentos where id = %L', doc), 'no se borran') and t.falla(format('delete from hot.fel_operaciones where id = %L', op2), 'no se borran'), 'nada fiscal se borra');
  perform t.ok(t.falla(format('update hot.fel_operaciones set hash = %L where id = %L', repeat('d',64), op2), 'no cambian'), 'el contenido preparado de una operación no se altera');
  insert into hot.fel_artefactos (empresa_id, documento_id, operacion_id, tipo, nombre, mime, sha256, tamano, contenido) values (e1, doc, op1, 'pdf', 'f.pdf', 'application/pdf', repeat('e',64), 4, '\x25504446');
  perform t.ok(t.falla(format('update hot.fel_artefactos set nombre = ''x'' where operacion_id = %L', op1), 'solo inserción') and t.falla('delete from hot.fel_bitacora', 'solo inserción') is not null, 'los XML/PDF guardados son de solo inserción');
  perform t.ok(t.falla(format('insert into hot.fel_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, resultado) values (%L, %L, %L, gen_random_uuid(), %L, ''h'', ''x'', 1, ''1'', ''certificada'', 1, 1, %L, ''{"autorizacion":"AAAA-1111"}'')', op3, e1, doc, repeat('f',64), '00000000-0000-0000-0000-0000000000b1'), 'duplicate key'), 'una autorización de Digifact pertenece a un solo documento');
  -- lectura por RLS
  perform t.como('dueno@t.co'); perform t.ok((select count(*) from hot.fel_documentos) = 1 and (select count(*) from hot.fel_operaciones) = 2, 'el administrador ve el documento y sus operaciones');
  perform t.como('caja@t.co'); perform t.ok((select serie || '-' || numero from hot.fel_documentos) = 'S1-123', 'el cajero ve serie y número certificados');
  perform t.como('limp@t.co'); perform t.ok((select count(*) from hot.fel_documentos) = 0, 'limpieza no ve documentos fiscales');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.fel_documentos) = 0 and (select count(*) from hot.fel_operaciones) = 0, 'otra empresa no ve nada fiscal');
  perform t.como(null,'aal1',null,'anon'); perform t.ok(t.falla('select * from hot.fel_documentos', 'permission denied') and t.falla('select hot.fel_contexto(1)', 'permission denied'), 'anon no accede');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H09"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; grep -q "NOTICE:  FALLO" $D/e.txt && fallo "hay comprobaciones en FALLO"
N=$(Q -At -c "select count(*) from hot.fel_documentos")/$(Q -At -c "select count(*) from hot.fel_operaciones")
Q -f hotel/migraciones/H09_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H09"; }
[ "$(Q -At -c "select count(*) from hot.fel_documentos")/$(Q -At -c "select count(*) from hot.fel_operaciones")" = "$N" ] && [ "$(Q -At -c "select to_regprocedure('hot.fel_contexto(bigint)') is null")" = "t" ] || fallo "la reversión perdió datos o no retiró la función"
Q -f hotel/migraciones/H09_fel_pruebas.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no se reaplica H09"; }; ok "reversión H09 conserva el historial fiscal ($N) y H09 se vuelve a aplicar"
echo "HOTEL H09 OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
