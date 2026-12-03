#!/usr/bin/env bash
# NEXA Hotel H06: alta de un hotel completo por el creador (importación desde la plantilla de Excel): solo plataforma maestro con aal2, módulo activo, prueba sin guardar, todo o nada, sin sobrescribir, auditoría y aislamiento.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel6-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones C16_invitaciones_propias; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H06_importacion; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga (o no es idempotente) $h"; }; done; ok "H00 a H06 cargan y H06 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b3','limp@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b5','lector@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b7','audit@t.co'),('00000000-0000-0000-0000-0000000000b8','gerente@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
create function t.esperar(p_sql text, p_frag text) returns boolean language plpgsql as $$ begin execute p_sql; return false; exception when others then return position(p_frag in sqlerrm) > 0; end $$;
grant execute on function t.esperar(text, text) to public;
do $$ declare e1 uuid; e2 uuid; e3 uuid; inv uuid; r jsonb; d jsonb; mal jsonb; n0 int; ok_ int;
begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Cliente Uno','Uno SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Cliente Dos','Dos SA','2000002-2','otro@t.co'); e3 := api.pla_empresa_crear('Sin Hotel','Tres SA','3000003-3','lector@t.co');
  perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  d := '{"hotel":{"nombre":"Hotel Importado","direccion":"Zona 1","zona":"America/Guatemala","checkin":"14:00","checkout":"11:00","iva":12,"turismo":10,"anticipo":25,"finde":10,"larga_noches":5,"larga_pct":8,"cancel_horas":24,"texto_cancelacion":"Sin cargo 24 h antes."},
    "modulos":[{"nombre":"Torre A","niveles":3},{"nombre":"Torre B","niveles":2}],
    "tipos":[{"codigo":"doble","nombre":"Doble","capacidad":2,"precio":450},{"codigo":"suite","nombre":"Suite","capacidad":4,"precio":950}],
    "habitaciones":[{"codigo":"101","modulo":"Torre A","nivel":1,"tipo":"doble"},{"codigo":"102","modulo":"torre a","nivel":1,"tipo":"DOBLE"},{"codigo":"301","modulo":"Torre A","nivel":3,"tipo":"suite","notas":"Vista"},{"codigo":"B201","modulo":"Torre B","nivel":2,"tipo":"suite"}],
    "tarifas":[{"tipo":"doble","baja":450,"alta":550,"feriado":650},{"tipo":"suite","baja":950,"alta":""}],
    "temporadas":[{"nombre":"Semana Santa","tipo":"alta","desde":"2027-03-21","hasta":"2027-03-28"},{"nombre":"Fin de año","tipo":"feriado","desde":"2026-12-24","hasta":"2027-01-01"}]}'::jsonb;
  -- quién puede
  perform t.como('dueno@t.co'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, d), 'CORE_PLATAFORMA_REQUERIDA'), 'el administrador del cliente no usa la importación del creador');
  perform t.como('plat@t.co','aal1'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, d), 'CORE_MFA_REQUERIDA'), 'el creador sin segundo factor (aal1) no importa');
  perform t.como('plat@t.co','aal2'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e3, d), 'no tiene el módulo Hotel activo'), 'una empresa sin Hotel activo no recibe importaciones');
  reset role; perform t.ok(not has_function_privilege('anon', 'hot.importar_hotel(uuid,jsonb,boolean)', 'execute'), 'anon no ejecuta la importación');
  -- prueba sin guardar
  perform t.como('plat@t.co','aal2'); r := hot.importar_hotel(e1, d);
  perform t.ok((r->>'guardado')::boolean = false and (r->>'habitaciones')::int = 4 and (r->>'modulos')::int = 2 and (r->>'tipos')::int = 2 and (r->>'tarifas')::int = 4 and (r->>'temporadas')::int = 2, 'prueba sin guardar: devuelve el resumen (2 módulos, 2 tipos, 4 habitaciones, 4 tarifas, 2 temporadas)');
  reset role; perform t.ok((select count(*) from hot.hoteles where empresa_id = e1) = 0, 'prueba sin guardar: no deja nada en la base');
  -- errores: todo o nada, con hoja y fila
  perform t.como('plat@t.co','aal2');
  mal := jsonb_set(d, '{habitaciones,3,nivel}', '5'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'solo tiene 2 niveles (hoja Habitaciones, fila 5)'), 'error de nivel: indica hoja y fila exactas');
  mal := jsonb_set(d, '{habitaciones,1,tipo}', '"triple"'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'el tipo «triple» no está en la hoja Tipos (hoja Habitaciones, fila 3)'), 'tipo inexistente: mensaje claro con fila');
  mal := jsonb_set(d, '{habitaciones,1,codigo}', '"101"'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'código o nombre repetido (hoja Habitaciones, fila 3)'), 'habitación repetida: se detecta');
  mal := jsonb_set(d, '{temporadas,1,desde}', '"2027-03-25"'); mal := jsonb_set(mal, '{temporadas,1,hasta}', '"2027-03-30"'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'temporadas que se traslapan (hoja Temporadas, fila 3)'), 'temporadas traslapadas: se detectan');
  mal := jsonb_set(d, '{tipos,0,capacidad}', '40'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'fuera de rango (hoja Tipos, fila 2)'), 'capacidad fuera de rango: se detecta');
  mal := jsonb_set(d, '{hotel,iva}', '"doce"'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'valor no válido'), 'valor no numérico en la hoja Hotel: se detecta');
  mal := jsonb_set(d, '{hotel,zona}', '"Marte/Olimpo"'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'zona horaria desconocida'), 'zona horaria inválida: se detecta');
  mal := d - 'habitaciones'; perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'Habitaciones está vacía'), 'sin habitaciones: se detiene');
  mal := jsonb_set(d, '{habitaciones,3,nivel}', '5'); perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, mal), 'niveles'), 'con guardar = true y un error tampoco guarda');
  reset role; perform t.ok((select count(*) from hot.hoteles where empresa_id = e1) = 0 and (select count(*) from hot.habitaciones where empresa_id = e1) = 0, 'tras los errores no quedó nada (todo o nada)');
  -- guardar
  perform t.como('plat@t.co','aal2'); r := hot.importar_hotel(e1, d, true);
  perform t.ok((r->>'guardado')::boolean and (r->>'hotel_id') is not null, 'guardar: crea el hotel completo');
  reset role;
  perform t.ok((select count(*) from hot.habitaciones h join hot.tipos_habitacion t on t.id = h.tipo_id where h.empresa_id = e1 and h.tipo = t.codigo and h.capacidad = t.capacidad) = 4, 'habitaciones con tipo y capacidad del tipo');
  perform t.ok((select hora_checkin = '14:00' and anticipo_pct = 25 and finde_pct = 10 and larga_noches = 5 and cancel_horas = 24 from hot.politicas where empresa_id = e1), 'política del hotel guardada con los valores de la hoja Hotel');
  perform t.ok((select count(*) from hot.tarifas where empresa_id = e1) = 4, 'tarifas: solo las celdas con valor');
  perform t.ok((select count(*) from core.auditoria where empresa_id = e1 and accion = 'hotel_importado' and origen = 'plataforma') = 1, 'la importación queda auditada a nombre del creador');
  -- el cliente lo ve y opera; otra empresa no
  perform t.como('dueno@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 4 and (select count(*) from hot.hoteles) = 1, 'el administrador del cliente ve su hotel importado');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.hoteles) = 0, 'otra empresa no ve el hotel importado');
  perform t.como('plat@t.co','aal2'); perform t.ok((select count(*) from hot.hoteles) = 0, 'el creador no lee datos del hotel del cliente con su rol de plataforma');
  -- no sobrescribe
  perform t.ok(t.esperar(format('select hot.importar_hotel(%L, %L::jsonb, true)', e1, jsonb_set(d, '{hotel,nombre}', '"hotel importado"')), 'ya existe el hotel'), 'no sobrescribe un hotel con el mismo nombre');
  r := hot.importar_hotel(e2, d, true); perform t.ok((r->>'guardado')::boolean, 'el mismo archivo se puede importar en otra empresa (aislado por empresa)');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR|FALLO" $D/e.txt | head -8; fallo "pruebas de importación"; }
grep -E "NOTICE:  OK" $D/e.txt | sed 's/^.*NOTICE:  //'
SALIDA=$D/datos.json node pruebas/hotel/interfaz/plantilla_importar.cjs >$D/pl.txt 2>&1 || { cat $D/pl.txt; fallo "lector de la plantilla en el panel"; }; ok "panel: la plantilla de Excel se lee en el navegador ($(grep -c '^OK' $D/pl.txt) comprobaciones)"
J=$(cat $D/datos.json); E1=$(Q -At -c "select id from core.empresas where nombre_comercial='Cliente Uno'"); R=$(Q -At -c "begin; select t.como('plat@t.co','aal2'); select hot.importar_hotel('$E1', \$j\$$J\$j\$::jsonb, true); commit;" 2>$D/err.txt) || { head -3 $D/err.txt; fallo "la plantilla real no se importa"; }
echo "$R" | grep -q '"habitaciones": 16' && [ "$(Q -At -c "select count(*) from hot.habitaciones h join hot.hoteles o on o.id=h.hotel_id where o.nombre='Hotel Ejemplo'")" = 16 ] && ok "la plantilla de ejemplo, leída por el panel, se importa completa (16 habitaciones, tarifas y temporadas)" || { echo "$R"; fallo "resultado de importar la plantilla"; }
Q -f hotel/migraciones/H06_reversion.sql >/dev/null && [ "$(Q -At -c "select count(*) from hot.hoteles")" = 3 ] && ok "reversión H06: retira la función y conserva los hoteles importados" || fallo "reversión H06"
Q -f hotel/migraciones/H06_importacion.sql >/dev/null && ok "H06 se vuelve a aplicar después de la reversión"
# --- H07: solo el creador da de alta hoteles y módulos; el administrador del hotel sigue con habitaciones y puede renombrar ---
Q -f hotel/migraciones/H07_creador_hoteles.sql >/dev/null && Q -f hotel/migraciones/H07_creador_hoteles.sql >/dev/null && ok "H07 carga y es idempotente" || fallo "H07 no carga"
cat > $D/h7.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; h bigint; m bigint; t bigint;
begin
  select id into e1 from core.empresas where nombre_comercial='Cliente Uno'; select id into h from hot.hoteles where empresa_id=e1 order by nombre limit 1;
  select id into m from hot.modulos where hotel_id=h limit 1; select id into t from hot.tipos_habitacion where empresa_id=e1 limit 1;
  perform t.como('dueno@t.co'); perform t.ok(not hot.es_creador(), 'el administrador del hotel no es creador');
  perform t.ok(t.esperar(format('insert into hot.hoteles (empresa_id, nombre) values (%L, %L)', e1, 'Hotel Nuevo'), 'row-level security'), 'el administrador del hotel ya no da de alta hoteles');
  perform t.ok(t.esperar(format('insert into hot.modulos (empresa_id, hotel_id, nombre, niveles) values (%L, %L, %L, 2)', e1, h, 'Torre Z'), 'row-level security'), 'el administrador del hotel ya no da de alta módulos');
  update hot.hoteles set nombre = nombre || ' ' where id = h; perform t.ok(found, 'el administrador del hotel sí puede renombrar su hotel');
  insert into hot.habitaciones (empresa_id, hotel_id, modulo_id, nivel, codigo, tipo_id, tipo, capacidad) values (e1, h, m, 1, 'H07X', t, 'doble', 2); perform t.ok(true, 'el administrador del hotel sigue dando de alta habitaciones');
  perform t.como('plat@t.co','aal1'); perform t.ok(hot.es_creador(), 'el creador sí es creador');
  reset role;
end $$;
SQL
Q -At -f $D/h7.sql 2>$D/e7.txt >/dev/null || { grep -E -A3 "ERROR|FALLO" $D/e7.txt | head -8; fallo "pruebas de H07"; }
grep -E "NOTICE:  OK" $D/e7.txt | sed 's/^.*NOTICE:  //'
Q -f hotel/migraciones/H07_reversion.sql >/dev/null && Q -f hotel/migraciones/H07_creador_hoteles.sql >/dev/null && ok "reversión H07 y se vuelve a aplicar" || fallo "reversión H07"
echo "HOTEL IMPORTAR OK ($(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones)"
