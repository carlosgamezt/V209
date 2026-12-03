#!/usr/bin/env bash
# NEXA Hotel H10: propietario/administrador del hotel dan de alta módulos de SUS hoteles; hoteles siguen solo para el creador; recepción no; otra empresa no; reversión vuelve a H07.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel10-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H10_modulos_administrador; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H10_modulos_administrador.sql >/dev/null 2>$D/err.txt || fallo "H10 no es idempotente"; ok "H00 a H07 + H10 cargan sobre CORE y H10 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'),('00000000-0000-0000-0000-0000000000b6','caja@t.co'),('00000000-0000-0000-0000-0000000000b9','limp@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; h1 bigint; h2 bigint; m bigint; c text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Del Río PR','Del Río SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro Hotel','Otro SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb);
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b4','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  reset role; select id into inv from core.invitaciones where email='recep@t.co'; perform t.como('recep@t.co'); perform api.invitacion_aceptar(inv);
  reset role; insert into hot.hoteles (empresa_id, nombre) values (e1,'HOTEL 2') returning id into h1; insert into hot.hoteles (empresa_id, nombre) values (e2,'Ajeno') returning id into h2;
  perform t.como('dueno@t.co');
  insert into hot.modulos (empresa_id, hotel_id, nombre) values (e1,h1,'Edificio principal') returning id into m;
  perform t.ok(m is not null, 'el propietario/administrador del hotel da de alta un módulo en SU hotel');
  perform t.ok(t.falla(format('insert into hot.hoteles (empresa_id, nombre) values (%L, ''Otro más'')', e1), 'row-level security'), 'pero NO puede dar de alta hoteles (sigue siendo solo del creador)');
  perform t.ok(t.falla(format('insert into hot.modulos (empresa_id, hotel_id, nombre) values (%L, %s, ''Intruso'')', e2, h2), 'row-level security'), 'no puede crear módulos en un hotel de otra empresa');
  perform t.ok(t.falla(format('insert into hot.modulos (empresa_id, hotel_id, nombre) values (%L, %s, ''Cruzado'')', e1, h2), 'foreign key') or t.falla(format('insert into hot.modulos (empresa_id, hotel_id, nombre) values (%L, %s, ''Cruzado'')', e1, h2), 'violates'), 'ni colgar un módulo de su empresa en un hotel ajeno (llave empresa+hotel)');
  perform t.como('recep@t.co');
  perform t.ok(t.falla(format('insert into hot.modulos (empresa_id, hotel_id, nombre) values (%L, %s, ''Recep'')', e1, h1), 'row-level security'), 'recepción no da de alta módulos');
  perform t.como('plat@t.co','aal2');
  perform t.ok(t.falla(format('insert into hot.hoteles (empresa_id, nombre) values (%L, ''Creador'')', e1), 'xx_nunca') = false, 'el creador sigue dando de alta hoteles');
  reset role;
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas H10"; }
grep "NOTICE:  OK" $D/e.txt | sed 's/.*NOTICE:  //'
Q -f hotel/migraciones/H10_reversion.sql >/dev/null 2>$D/err.txt || fallo "reversión H10"
[ "$(Q -At -c "select count(*) from pg_policies where schemaname='hot' and policyname='modulos_ins' and with_check like '%es_creador()%'")" = 1 ] && ok "reversión H10: el alta de módulos vuelve a ser solo del creador; módulos creados se conservan ($(Q -At -c 'select count(*) from hot.modulos'))" || fallo "reversión H10"
Q -f hotel/migraciones/H10_modulos_administrador.sql >/dev/null && ok "H10 se vuelve a aplicar"
echo "HOTEL H10 OK"
