#!/usr/bin/env bash
# NEXA Hotel · v663 · factura programada (H26 + hotel-fel-programada) de punta a punta con PostgreSQL REAL (CORE + Hotel H00–H07 + H09) y un Digifact TEST SIMULADO (fetch falso):
# el motor de FEL copiado tal cual, el almacén de Hotel, permisos por rol, un solo envío, conciliación de un resultado incierto y descarga del PDF. Nunca llama a Digifact real.
set -euo pipefail
cd "$(dirname "$0")/../.."
DENO=${DENO:-$(command -v deno || echo /tmp/denoi/node_modules/.bin/deno)}
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotelprog-$$; PORT=$((59700 + RANDOM % 40)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H08_cobro_checkin H09_fel_pruebas H17_fel_contexto_hotel H18_nit_nombre H20_factura_por_pago H21_auditoria_operacion H23_factura_whatsapp H24_auditoria_casos H25_aviso_simultaneo H26_factura_programada; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/s.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; inv uuid; c text; h1 bigint; m1 bigint; td bigint; r1 bigint; r2 bigint; r3 bigint; cj bigint; hu bigint; hu2 bigint; v1 bigint; v2 bigint; v3 bigint; d date := (now() at time zone 'America/Guatemala')::date; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Del Río PR','Del Río SA','1000001-1','dueno@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"hotel","codigo":"cajero"}]'::jsonb);
  foreach c in array array['recep@t.co','caja@t.co'] loop reset role; select id into inv from core.invitaciones where email=c; perform t.como(c); perform api.invitacion_aceptar(inv); end loop;
  reset role; insert into hot.hoteles (empresa_id, nombre) values (e1,'Del Río') returning id into h1; insert into hot.modulos (empresa_id, hotel_id, nombre) values (e1,h1,'Edificio') returning id into m1;
  perform t.como('dueno@t.co');
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'doble','Doble',2,480) returning id into td;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'101',h1,m1,1,td) returning id into r1;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'102',h1,m1,1,td) returning id into r2;
  insert into hot.habitaciones (empresa_id, codigo, hotel_id, modulo_id, nivel, tipo_id) values (e1,'103',h1,m1,1,td) returning id into r3;
  insert into hot.huespedes (empresa_id, nombre, nit, nit_nombre, telefono) values (e1,'Carlos Prueba','4512387-1','CLIENTE DE PRUEBA, S.A.','4226 5795') returning id into hu;
  insert into hot.huespedes (empresa_id, nombre) values (e1,'Sin Teléfono') returning id into hu2;
  insert into hot.politicas (empresa_id, hotel_id, fac_programada) values (e1, h1, true);
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu,r1,d,d,2,480) returning id into v1;
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu2,r2,d,d,1,480) returning id into v2;
  insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje) values (e1,h1,hu2,r3,d,d,1,480) returning id into v3;
  perform hot.hacer_checkin(v1); perform hot.hacer_checkin(v2); perform hot.hacer_checkin(v3);
  insert into hot.cajas (empresa_id, hotel_id, fondo) values (e1,h1,0) returning id into cj;
  insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto) values (e1,h1,cj,v1,'pago','Efectivo',480),(e1,h1,cj,v2,'pago','Efectivo',480);
  perform t.como('recep@t.co'); update hot.fel_programadas set cuando = now() - interval '1 minute', manual = true where reserva_id in (v1, v2, v3);
  reset role; insert into t.ids values ('e1', e1);
end $$;
SQL
Q -f $D/s.sql >/dev/null 2>$D/err.txt || { grep ERROR -A3 $D/err.txt | head -5; fallo "datos de prueba"; }
echo "OK    base local lista (CORE + Hotel H00–H26, opción encendida, 3 estadías en casa con la hora pasada: 2 pagadas, 1 con saldo)"
cd pruebas/hotel && HOTEL_FEL_PG="postgres://postgres@127.0.0.1:$PORT/h" "$DENO" test -A hotel_fel_programada_test.ts
