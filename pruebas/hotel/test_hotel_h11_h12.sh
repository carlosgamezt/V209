#!/usr/bin/env bash
# NEXA Hotel H11 + H12: carga de habitaciones de HOTEL 2 (Hotel Del Río PR) y hoteles para el administrador con quitar por PIN (fijo del creador o de un solo uso).
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel1112-$$; PORT=$((59650 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H10_modulos_administrador H11_habitaciones_del_rio H12_hoteles_administrador H14_niveles_del_rio H15_precio_una_persona H16_reserva_grupo H18_nit_nombre; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
[ "$(Q -At -c 'select count(*) from hot.respaldo_h11')" = 0 ] && ok "H11 sin la empresa Hotel Del Río PR no hace nada (otros entornos quedan igual)"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b9','limp@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; h2 bigint; h0 bigint; hx bigint; m1 bigint; m2 bigint; t1 bigint; t2 bigint; t3 bigint; r101 bigint; r201 bigint; hu bigint; j jsonb; pin text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Del Río PR','Del Río SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro Hotel','Otro SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb);
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b4','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  reset role; select id into inv from core.invitaciones where email='recep@t.co'; perform t.como('recep@t.co'); perform api.invitacion_aceptar(inv);
  -- estado como en producción (2026-12-03): HOTEL PRUEBA, HOTEL 2 (pisos y tipos de prueba, 101 y 201 con reservas), HOTEL 3
  reset role;
  insert into hot.hoteles (empresa_id, nombre) values (e1,'HOTEL PRUEBA') returning id into h0; insert into hot.hoteles (empresa_id, nombre) values (e1,'HOTEL 2') returning id into h1;
  insert into hot.hoteles (empresa_id, nombre) values (e1,'HOTEL 3'); insert into hot.hoteles (empresa_id, nombre) values (e2,'Ajeno') returning id into h2;
  insert into hot.modulos (empresa_id, hotel_id, nombre, niveles) values (e1,h1,'Piso 1',1) returning id into m1; insert into hot.modulos (empresa_id, hotel_id, nombre, niveles) values (e1,h1,'Piso 2',2) returning id into m2;
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'n1_1','N1_1',2,250) returning id into t1;
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'individual','Individual',2,0) returning id into t2;
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base) values (e1,h1,'individual_3','Individual',2,500) returning id into t3;
  insert into hot.habitaciones (empresa_id, hotel_id, modulo_id, nivel, codigo, tipo_id, tipo, capacidad, estado) values (e1,h1,m1,1,'101',t2,'individual',2,'ocupada') returning id into r101;
  insert into hot.habitaciones (empresa_id, hotel_id, modulo_id, nivel, codigo, tipo_id, tipo, capacidad) values (e1,h1,m2,2,'201',t1,'n1_1',2) returning id into r201;
  insert into hot.huespedes (empresa_id, nombre) values (e1,'Huésped') returning id into hu;
  insert into hot.reservas (empresa_id, hotel_id, codigo, huesped_id, habitacion_id, primera_noche, ultima_noche, estado) values (e1,h1,'R-1',hu,r101,current_date,current_date,'en_casa'),(e1,h1,'R-2',hu,r201,current_date+3,current_date+4,'confirmada');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "preparación"; }
Q -f hotel/migraciones/H11_habitaciones_del_rio.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H11 con datos"; }
H="(select id from hot.hoteles where nombre='HOTEL 2')"
[ "$(Q -At -c "select count(*) filter (where tipo='individual' and capacidad=1) || '/' || count(*) filter (where tipo='doble' and capacidad=2) || '/' || count(*) from hot.habitaciones where hotel_id=$H and activo")" = "8/4/12" ] && ok "HOTEL 2 queda con 12 habitaciones: 8 Individual y 4 Doble" || fallo "conteo de habitaciones: $(Q -At -c "select string_agg(codigo||':'||tipo||':'||capacidad, ' ' order by codigo) from hot.habitaciones where hotel_id=$H")"
[ "$(Q -At -c "select string_agg(codigo, ',' order by codigo) from hot.habitaciones where hotel_id=$H and tipo='doble'")" = "301,302,303,304" ] && ok "las 4 dobles son el nivel 3 (301 a 304)"
[ "$(Q -At -c "select string_agg(nivel::text || ':' || n, ',' order by nivel) from (select nivel, count(*) n from hot.habitaciones where hotel_id=$H and activo group by nivel) z")" = "1:4,2:4,3:4" ] && ok "3 niveles con 4 habitaciones cada uno" || fallo "niveles"
[ "$(Q -At -c "select string_agg(nombre||':'||capacidad||':'||precio_base, ',' order by nombre) from hot.tipos_habitacion where hotel_id=$H and activo")" = "Doble:2:250.00,Individual:1:125.00" ] && ok "tipos activos: Individual Q125 (1 persona) y Doble Q250 (2 personas)" || fallo "tipos: $(Q -At -c "select string_agg(nombre||':'||capacidad||':'||precio_base, ',') from hot.tipos_habitacion where hotel_id=$H and activo")"
[ "$(Q -At -c "select count(*) from hot.tipos_habitacion where hotel_id=$H and not activo")" = 2 ] && [ "$(Q -At -c "select count(*) from hot.modulos where hotel_id=$H and not activo")" = 2 ] && [ "$(Q -At -c "select nombre||':'||niveles from hot.modulos where hotel_id=$H and activo")" = "Edificio principal:3" ] && ok "tipos y pisos de prueba quedan inactivos (no se borran); módulo «Edificio principal» de 3 niveles"
[ "$(Q -At -c "select count(*) from hot.reservas r join hot.habitaciones x on x.id=r.habitacion_id where x.codigo in ('101','201') and x.hotel_id=$H")" = 2 ] && [ "$(Q -At -c "select estado from hot.habitaciones where hotel_id=$H and codigo='101'")" = ocupada ] && ok "101 y 201 conservan sus reservas y su estado (101 sigue ocupada)"
[ "$(Q -At -c "select count(*) from hot.habitaciones where hotel_id<>$H")" = 0 ] && ok "los demás hoteles (HOTEL PRUEBA, HOTEL 3, otra empresa) no cambian"
Q -c "begin; select t.como('dueno@t.co'); update hot.habitaciones set tipo_id=(select id from hot.tipos_habitacion where hotel_id=$H and codigo='doble'), tipo='doble', capacidad=2 where hotel_id=$H and codigo='104'; commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "el administrador no pudo cambiar el tipo de 104"; }
[ "$(Q -At -c "select tipo||':'||capacidad from hot.habitaciones where hotel_id=$H and codigo='104'")" = "doble:2" ] && ok "el administrador cambia una habitación de Individual a Doble (como en la app)"
Q -f hotel/migraciones/H11_habitaciones_del_rio.sql >/dev/null 2>$D/err.txt || fallo "H11 segunda vez"
[ "$(Q -At -c "select tipo from hot.habitaciones where hotel_id=$H and codigo='104'")" = doble ] && [ "$(Q -At -c "select count(*) from hot.habitaciones where hotel_id=$H")" = 12 ] && ok "H11 aplicado otra vez no deshace cambios posteriores del hotel (104 sigue Doble) ni duplica"
[ "$(Q -At -c 'select count(*) from hot.respaldo_h14')" = 0 ] || fallo "H14 sin H11 no debe tocar nada"
# ---- H14: subir un nivel (1–3 → 2–4) ----
Q -f hotel/migraciones/H14_niveles_del_rio.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H14"; }
[ "$(Q -At -c "select string_agg(nivel::text || ':' || n, ',' order by nivel) from (select nivel, count(*) n from hot.habitaciones where hotel_id=$H and activo group by nivel) z")" = "2:4,3:4,4:4" ] && ok "H14: las habitaciones quedan en los niveles 2, 3 y 4" || fallo "H14 niveles"
[ "$(Q -At -c "select niveles from hot.modulos where hotel_id=$H and nombre='Edificio principal'")" = 4 ] && [ "$(Q -At -c "select string_agg(codigo||':'||nivel, ',' order by codigo) from hot.habitaciones where hotel_id=$H and codigo in ('101','304')")" = "101:2,304:4" ] && ok "H14: el módulo tiene 4 niveles y los códigos no cambian (101 en nivel 2, 304 en nivel 4)" || fallo "H14 módulo/códigos"
[ "$(Q -At -c "select count(*) from hot.reservas r join hot.habitaciones x on x.id=r.habitacion_id where x.codigo in ('101','201') and x.hotel_id=$H")" = 2 ] && [ "$(Q -At -c "select count(*) from pg_trigger where tgname='habitaciones_proteger' and tgenabled='O'")" = 1 ] && ok "H14: las reservas siguen en sus habitaciones y la protección queda activa" || fallo "H14 reservas/disparador"
Q -f hotel/migraciones/H14_niveles_del_rio.sql >/dev/null 2>$D/err.txt || fallo "H14 segunda vez"
[ "$(Q -At -c "select max(nivel) from hot.habitaciones where hotel_id=$H and activo")" = 4 ] && ok "H14 aplicado otra vez no sube otro nivel" || fallo "H14 doble"
Q -f hotel/migraciones/H14_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H14"; }
[ "$(Q -At -c "select string_agg(nivel::text || ':' || n, ',' order by nivel) from (select nivel, count(*) n from hot.habitaciones where hotel_id=$H and activo group by nivel) z")" = "1:4,2:4,3:4" ] && [ "$(Q -At -c "select niveles from hot.modulos where hotel_id=$H and nombre='Edificio principal'")" = 3 ] && ok "H14 reversión: vuelven los niveles 1, 2 y 3" || fallo "H14 reversión"
Q -f hotel/migraciones/H11_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H11"; }
[ "$(Q -At -c "select count(*) from hot.habitaciones where hotel_id=$H and activo")" = 2 ] && [ "$(Q -At -c "select modulo_id=(select id from hot.modulos where nombre='Piso 2') and tipo='n1_1' from hot.habitaciones where codigo='201' and hotel_id=$H")" = t ] && [ "$(Q -At -c "select count(*) from hot.habitaciones")" = 12 ] && ok "reversión H11: 101/201 vuelven a su piso y tipo; las nuevas quedan inactivas (no se borran)" || fallo "reversión: $(Q -At -c "select string_agg(codigo||':'||activo||':'||tipo, ' ' order by codigo) from hot.habitaciones")"
# ---- H15: precio con 1 persona ----
Q -c "begin; select t.como('dueno@t.co'); update hot.tipos_habitacion set precio_una_persona=150 where hotel_id=$H and codigo='doble'; commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H15: el administrador no pudo poner precio con 1 persona"; }
[ "$(Q -At -c "select precio_una_persona from hot.tipos_habitacion where hotel_id=$H and codigo='doble'")" = "150.00" ] && ok "H15: el administrador pone el precio con 1 persona de la Doble" || fallo "H15 precio"
Q -c "begin; select t.como('recep@t.co'); update hot.tipos_habitacion set precio_una_persona=1 where hotel_id=$H and codigo='doble'; commit;" >/dev/null 2>&1 || true
[ "$(Q -At -c "select precio_una_persona from hot.tipos_habitacion where hotel_id=$H and codigo='doble'")" = "150.00" ] && ok "H15: recepción no puede cambiarlo" || fallo "H15 recepción cambió el precio"
Q -c "update hot.tipos_habitacion set precio_una_persona=-1 where codigo='doble'" >/dev/null 2>&1 && fallo "H15 aceptó precio negativo" || ok "H15: no acepta precios negativos"
Q -f hotel/migraciones/H15_reversion.sql >/dev/null && Q -f hotel/migraciones/H15_precio_una_persona.sql >/dev/null && [ "$(Q -At -c "select precio_una_persona from hot.tipos_habitacion where hotel_id=$H and codigo='doble'")" = "150.00" ] && ok "H15: revertir y reaplicar conserva el precio guardado" || fallo "H15 reversión"
# ---- H16: reservación de grupo ----
G=$(Q -At -c "begin; select t.como('dueno@t.co'); select hot.nuevo_grupo(); commit;" 2>$D/err.txt | grep '^G-'); [[ "$G" =~ ^G-[0-9]{4}$ ]] && ok "H16: el administrador obtiene un código de grupo ($G)" || { head -3 $D/err.txt; fallo "H16 código de grupo"; }
Q -c "begin; select t.como('dueno@t.co'); insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, grupo, ocupante) select x.empresa_id, x.hotel_id, (select id from hot.huespedes where empresa_id=x.empresa_id limit 1), x.id, '2027-05-01', '2027-05-03', 1, '$G', case when x.codigo='101' then 'Ana López' end from hot.habitaciones x where x.hotel_id=$H and x.codigo in ('101','201') and x.activo; commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H16: no se creó el grupo"; }
[ "$(Q -At -c "select count(*)||':'||count(ocupante) from hot.reservas where grupo='$G'")" = "2:1" ] && ok "H16: dos habitaciones en una sola reservación de grupo, una con nombre propio" || fallo "H16 grupo: $(Q -At -c "select count(*) from hot.reservas where grupo='$G'")"
Q -c "begin; select t.como('dueno@t.co'); update hot.reservas set ocupante='Luis Pérez' where grupo='$G' and ocupante is null; commit;" >/dev/null 2>$D/err.txt && [ "$(Q -At -c "select string_agg(ocupante, ',' order by ocupante) from hot.reservas where grupo='$G'")" = "Ana López,Luis Pérez" ] && ok "H16: se cambia el nombre de cada habitación del grupo" || { head -3 $D/err.txt; fallo "H16 cambiar nombre"; }
Q -c "begin; select t.como('recep@t.co'); update hot.reservas set ocupante_doc='DPI 1234' where grupo='$G' and ocupante='Ana López'; commit;" >/dev/null 2>$D/err.txt && [ "$(Q -At -c "select ocupante_doc from hot.reservas where ocupante='Ana López'")" = "DPI 1234" ] && ok "H16: recepción guarda el documento del ocupante en el check-in" || { head -3 $D/err.txt; fallo "H16 documento"; }
Q -c "begin; select t.como('dueno@t.co'); update hot.reservas set grupo='G-9999' where grupo='$G'; commit;" >/dev/null 2>&1 && fallo "H16: se pudo cambiar el grupo" || ok "H16: el código de grupo no se puede cambiar desde la app"
Q -c "begin; select t.como('dueno@t.co'); update hot.reservas set huesped_id=huesped_id where grupo='$G'; commit;" >/dev/null 2>&1 && fallo "H16 abrió huesped_id" || ok "H16: no amplía permisos (huesped_id sigue sin editarse)"
Q -c "begin; select t.como('otro@t.co'); select count(*) from hot.reservas where grupo='$G'; commit;" 2>/dev/null | grep -qx ' *0' && ok "H16: otra empresa no ve el grupo" || fallo "H16 RLS"
Q -c "update hot.reservas set ocupante='  ' where grupo='$G'" >/dev/null 2>&1 && fallo "H16 aceptó nombre vacío" || ok "H16: no acepta nombres vacíos (vacío = a nombre del encargado)"
Q -c "begin; set local role anon; select hot.nuevo_grupo(); commit;" >/dev/null 2>&1 && fallo "H16: anon generó código" || ok "H16: anon no genera códigos de grupo"
Q -f hotel/migraciones/H16_reversion.sql >/dev/null && [ "$(Q -At -c "select count(*) from hot.reservas where grupo='$G' and ocupante is not null")" = 2 ] && Q -f hotel/migraciones/H16_reserva_grupo.sql >/dev/null && Q -f hotel/migraciones/H16_reserva_grupo.sql >/dev/null && ok "H16: revertir conserva los grupos y nombres; reaplicar dos veces es seguro" || fallo "H16 reversión"
# ---- H18: nombre del NIT del huésped ----
Q -c "begin; select t.como('recep@t.co'); update hot.huespedes set nit='4389174', nit_nombre='EMPRESA DE PRUEBA, S.A.' where true; commit;" >/dev/null 2>$D/err.txt && [ "$(Q -At -c "select count(*) from hot.huespedes where nit_nombre='EMPRESA DE PRUEBA, S.A.'")" -ge 1 ] && ok "H18: recepción guarda el nombre del NIT del huésped" || { head -3 $D/err.txt; Q -At -c "select count(*), string_agg(empresa_id::text,',') from hot.huespedes"; fallo "H18 guardar"; }
Q -c "begin; select t.como('otro@t.co'); update hot.huespedes set nit_nombre='X' where nit_nombre is not null; commit;" >/dev/null 2>&1; [ "$(Q -At -c "select count(*) from hot.huespedes where nit_nombre='X'")" = 0 ] && ok "H18: otra empresa no lo cambia" || fallo "H18 RLS"
Q -c "update hot.huespedes set nit_nombre='  ' where nit_nombre is not null" >/dev/null 2>&1 && fallo "H18 aceptó vacío" || ok "H18: no acepta un nombre vacío"
Q -f hotel/migraciones/H18_reversion.sql >/dev/null && [ "$(Q -At -c "select count(*) from hot.huespedes where nit_nombre is not null")" -ge 1 ] && Q -f hotel/migraciones/H18_nit_nombre.sql >/dev/null 2>&1 && Q -f hotel/migraciones/H18_nit_nombre.sql >/dev/null 2>&1 && ok "H18: revertir conserva los nombres; reaplicar es seguro" || fallo "H18 reversión"
# ---- H12 ----
cat > $D/t2.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; h1 bigint; h3 bigint; h2 bigint; hn bigint; j jsonb; pin text; begin
  select id into e1 from core.empresas where nombre_comercial='Hotel Del Río PR'; select id into e2 from core.empresas where nombre_comercial='Otro Hotel';
  select id into h1 from hot.hoteles where nombre='HOTEL 2'; select id into h3 from hot.hoteles where nombre='HOTEL 3'; select id into h2 from hot.hoteles where nombre='Ajeno';
  perform t.como('dueno@t.co');
  insert into hot.hoteles (empresa_id, nombre) values (e1,'Hotel Nuevo') returning id into hn; perform t.ok(hn is not null, 'H12: el propietario/administrador da de alta un hotel en SU empresa');
  perform t.ok(t.falla(format('insert into hot.hoteles (empresa_id, nombre) values (%L, ''Intruso'')', e2), 'row-level security'), 'H12: no puede dar de alta hoteles en otra empresa');
  update hot.hoteles set nombre='Hotel Del Río Centro' where id=hn; perform t.ok((select nombre from hot.hoteles where id=hn)='Hotel Del Río Centro', 'H12: el nombre del hotel se puede cambiar');
  perform t.ok(t.falla(format('update hot.hoteles set activo=false where id=%s', h3), 'HOTEL_PIN'), 'H12: no puede quitar un hotel directo (sin PIN)');
  perform t.ok(t.falla(format('select hot.pin_quitar_generar(%s, ''123456'')', h3), 'solo el creador'), 'H12: el administrador no puede generar PIN');
  perform t.ok(t.falla(format('select hot.pin_creador_fijar(''739251'')'), 'solo el creador'), 'H12: el administrador no tiene PIN de creador');
  perform t.ok(t.falla('select * from hot.pines_quitar', 'permission denied') and t.falla('select * from hot.pin_creador', 'permission denied'), 'H12: nadie lee las tablas de PIN (solo huellas, sin acceso)');
  perform t.ok(t.falla(format('select hot.hotel_quitar(%s, ''123456'')', h3), 'no hay un PIN vigente'), 'H12: sin PIN generado no se puede quitar');
  perform t.como('plat@t.co','aal2');
  perform t.ok(t.falla(format('select hot.pin_quitar_generar(%s, ''739251'')', h3), 'configura tu PIN'), 'H12: el creador primero configura su PIN');
  perform t.ok(t.falla('select hot.pin_creador_fijar(''111111'')', 'menos obvio') and t.falla('select hot.pin_creador_fijar(''123456'')', 'menos obvio') and t.falla('select hot.pin_creador_fijar(''12a4'')', '6 a 8'), 'H12: rechaza PIN obvios o mal formados');
  perform t.ok((hot.pin_creador_fijar('739251') ->> 'ok')::boolean, 'H12: el creador configura su PIN fijo');
  perform t.ok((hot.pin_creador_estado() ->> 'configurado')::boolean, 'H12: el estado dice que ya está configurado (sin revelar el PIN)');
  perform t.ok((hot.pin_creador_fijar('846302', '000000') ->> 'ok')::boolean is false and (hot.pin_creador_fijar('846302', '739251') ->> 'ok')::boolean, 'H12: para cambiarlo pide el PIN actual');
  perform t.ok((hot.pin_quitar_generar(h3, '739251') ->> 'ok')::boolean is false, 'H12: con el PIN viejo ya no genera');
  j := hot.pin_quitar_generar(h3, '846302'); pin := j ->> 'pin'; perform t.ok(pin ~ '^[0-9]{6}$', 'H12: con su PIN genera un PIN de un solo uso de 6 dígitos');
  reset role; perform t.ok((select count(*) from hot.pines_quitar where huella like '%' || pin || '%') = 0, 'H12: el PIN no se guarda en claro');
  perform t.como('otro@t.co'); perform t.ok(t.falla(format('select hot.hotel_quitar(%s, %L)', h3, pin), 'no administras'), 'H12: el PIN no sirve a otra empresa');
  perform t.como('recep@t.co'); perform t.ok(t.falla(format('select hot.hotel_quitar(%s, %L)', h3, pin), 'no administras'), 'H12: recepción no quita hoteles aunque tenga el PIN');
  perform t.como('dueno@t.co');
  perform t.ok(t.falla(format('select hot.hotel_quitar(%s, %L)', hn, pin), 'no hay un PIN vigente'), 'H12: el PIN es solo para el hotel para el que se generó');
  perform t.ok((hot.hotel_quitar(h3, '000000') ->> 'ok')::boolean is false, 'H12: PIN equivocado no quita y cuenta el intento');
  j := hot.hotel_quitar(h3, pin); perform t.ok((j ->> 'ok')::boolean and not (select activo from hot.hoteles where id=h3) and (select count(*) from hot.hoteles where id=h3) = 1, 'H12: con el PIN correcto el hotel queda inactivo (no se borra)');
  reset role; update hot.hoteles set activo=true where id=h3; perform t.como('dueno@t.co');
  perform t.ok(t.falla(format('select hot.hotel_quitar(%s, %L)', h3, pin), 'no hay un PIN vigente'), 'H12: el PIN sirve una sola vez');
  perform t.como('plat@t.co','aal2'); j := hot.pin_quitar_generar(h3, '846302'); pin := j ->> 'pin';
  perform t.como('dueno@t.co'); for i in 1..5 loop perform hot.hotel_quitar(h3, '000000'); end loop;
  perform t.ok(t.falla(format('select hot.hotel_quitar(%s, %L)', h3, pin), 'no hay un PIN vigente'), 'H12: 5 intentos fallidos anulan el PIN');
  perform t.como('plat@t.co','aal2');
  perform t.ok((hot.hotel_quitar(h3, '000000') ->> 'ok')::boolean is false, 'H12: el creador con PIN equivocado no quita');
  j := hot.hotel_quitar(h3, '846302'); reset role; perform t.ok((j ->> 'ok')::boolean and not (select activo from hot.hoteles where id=h3), 'H12: el creador quita un hotel con su PIN fijo'); perform t.como('plat@t.co','aal2');
  for i in 1..5 loop perform hot.hotel_quitar(hn, '000000'); end loop;
  perform t.ok(t.falla(format('select hot.hotel_quitar(%s, ''846302'')', hn), 'bloqueado'), 'H12: 5 fallos bloquean el PIN de creador 15 minutos');
  reset role;
end $$;
SQL
Q -At -f $D/t2.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR|FALLO" $D/e.txt | head -6; fallo "pruebas H12"; }
grep "NOTICE:  OK" $D/e.txt | sed 's/.*NOTICE:  //'
Q -f hotel/migraciones/H12_hoteles_administrador.sql >/dev/null 2>$D/err.txt || fallo "H12 no es idempotente"; ok "H12 es idempotente"
# ---- H13: el PIN fijo del creador también sirve escrito en la sesión del cliente ----
Q -f hotel/migraciones/H13_pin_creador_presencial.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga H13"; }
cat > $D/t3.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; h0 bigint; hn bigint; j jsonb; pin text; begin
  update hot.pin_creador set intentos = 0, bloqueado_hasta = null; update hot.hoteles set activo = true where nombre in ('HOTEL PRUEBA','Hotel Del Río Centro');
  select id into h0 from hot.hoteles where nombre='HOTEL PRUEBA'; select id into hn from hot.hoteles where nombre='Hotel Del Río Centro';
  perform t.como('dueno@t.co');
  j := hot.hotel_quitar(h0, '111222'); perform t.ok((j ->> 'ok')::boolean is false, 'H13: un PIN cualquiera no quita el hotel');
  perform t.ok(t.falla('select hot.pin_creador_presencial(''846302'')', 'permission denied'), 'H13: el cliente no puede probar el PIN del creador directamente');
  j := hot.hotel_quitar(h0, '846302'); reset role;
  perform t.ok((j ->> 'ok')::boolean and (j ->> 'con') = 'pin_creador_presencial' and not (select activo from hot.hoteles where id=h0), 'H13: el PIN fijo del creador escrito en la sesión del cliente quita el hotel (sin PIN de un solo uso)');
  perform t.ok((select intentos from hot.pin_creador limit 1) = 0, 'H13: al acertar se reinician los intentos del PIN del creador');
  perform t.como('recep@t.co'); perform t.ok(t.falla(format('select hot.hotel_quitar(%s, ''846302'')', hn), 'no administras'), 'H13: recepción no quita hoteles ni con el PIN del creador');
  perform t.como('dueno@t.co'); for i in 1..5 loop perform hot.hotel_quitar(hn, '000000'); end loop;
  j := hot.hotel_quitar(hn, '846302'); reset role;
  perform t.ok((j ->> 'ok')::boolean is false and (select activo from hot.hoteles where id=hn), 'H13: 5 fallos desde la sesión del cliente bloquean el PIN del creador 15 minutos');
  perform t.como('plat@t.co','aal2'); perform t.ok(t.falla(format('select hot.pin_quitar_generar(%s, ''846302'')', hn), 'bloqueado'), 'H13: el bloqueo también aplica al creador (no genera PIN mientras dura)'); reset role;
  -- PIN de 4 dígitos
  update hot.pin_creador set intentos = 0, bloqueado_hasta = null;
  perform t.como('plat@t.co','aal2');
  perform t.ok(t.falla('select hot.pin_creador_fijar(''739251'', ''846302'')', '4 dígitos') and t.falla('select hot.pin_creador_fijar(''1234'', ''846302'')', 'menos obvio') and t.falla('select hot.pin_creador_fijar(''7777'', ''846302'')', 'menos obvio'), 'H13: el PIN del creador es de 4 dígitos y no obvio');
  perform t.ok((hot.pin_creador_fijar('5927', '846302') ->> 'ok')::boolean, 'H13: el creador cambia su PIN a 4 dígitos');
  j := hot.pin_quitar_generar(hn, '5927'); pin := j ->> 'pin'; perform t.ok(pin ~ '^[0-9]{4}$', 'H13: el PIN temporal es de 4 dígitos');
  perform t.como('dueno@t.co'); j := hot.hotel_quitar(hn, pin); reset role; perform t.ok((j ->> 'ok')::boolean and not (select activo from hot.hoteles where id=hn), 'H13: el cliente quita con el PIN temporal de 4 dígitos');
  update hot.hoteles set activo = true where id = hn;
  perform t.como('dueno@t.co'); j := hot.hotel_quitar(hn, '5927'); reset role; perform t.ok((j ->> 'ok')::boolean, 'H13: el PIN de 4 dígitos del creador también sirve en la sesión del cliente');
  update hot.hoteles set activo = true where id = hn; update hot.pin_creador set intentos = 14, bloqueado_hasta = null;
  perform t.como('dueno@t.co'); perform hot.hotel_quitar(hn, '0000'); reset role;
  perform t.ok((select bloqueado_hasta > now() + interval '23 hours' from hot.pin_creador limit 1), 'H13: 15 fallos sin acertar bloquean el PIN del creador 24 horas');
end $$;
SQL
Q -At -f $D/t3.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR|FALLO" $D/e.txt | head -6; fallo "pruebas H13"; }
grep "NOTICE:  OK" $D/e.txt | sed 's/.*NOTICE:  //'
Q -f hotel/migraciones/H13_pin_creador_presencial.sql >/dev/null && ok "H13 es idempotente"
Q -f hotel/migraciones/H13_reversion.sql >/dev/null 2>$D/err.txt || fallo "reversión H13"
[ "$(Q -At -c "select count(*) from pg_proc where proname='pin_creador_presencial'")" = 0 ] && ok "reversión H13: vuelve el hotel_quitar de H12"
Q -f hotel/migraciones/H13_pin_creador_presencial.sql >/dev/null && ok "H13 se vuelve a aplicar"
Q -f hotel/migraciones/H13_reversion.sql >/dev/null; Q -f hotel/migraciones/H12_reversion.sql >/dev/null 2>$D/err.txt || fallo "reversión H12"
[ "$(Q -At -c "select count(*) from pg_policies where schemaname='hot' and policyname='hoteles_ins' and with_check like '%es_creador()%'")" = 1 ] && [ "$(Q -At -c "select count(*) from pg_proc where proname in ('hotel_quitar','pin_quitar_generar','pin_creador_fijar')")" = 0 ] && ok "reversión H12: el alta de hoteles vuelve a ser solo del creador; hoteles y huellas se conservan ($(Q -At -c 'select count(*) from hot.hoteles') hoteles)"
Q -f hotel/migraciones/H12_hoteles_administrador.sql >/dev/null && ok "H12 se vuelve a aplicar"
echo "HOTEL H11 H12 OK"
