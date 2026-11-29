#!/usr/bin/env bash
# NEXA Hotel base (H00) sobre CORE: activación con aprovisionamiento automático e idempotente, RLS por permiso y empresa, aislamiento entre módulos, revocación inmediata y fin del módulo.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel-$$; PORT=$((59650 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f hotel/migraciones/H00_esquema_base.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga H00"; }; Q -f hotel/migraciones/H00_esquema_base.sql >/dev/null 2>$D/err.txt || fallo "H00 no es idempotente"; ok "H00 (esquema hot) carga y es idempotente sobre CORE"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','recep@t.co'),('00000000-0000-0000-0000-0000000000b3','limp@t.co'),('00000000-0000-0000-0000-0000000000b4','otro@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < hotel/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; n int; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Hotel Uno','Uno SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Hotel Dos','Dos SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'hotel'); perform api.pla_modulo_activar_manual(e2,'hotel'); perform api.pla_modulo_activar_manual(e1,'hotel');
  perform t.ok(t.q(format('select count(*) from hot.config where empresa_id in (%L, %L)', e1, e2)) = '2', 'activar el módulo prepara su configuración por empresa; repetirlo no duplica');
  perform t.como('dueno@t.co'); perform api.invitacion_crear(e1,'recep@t.co','[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb); perform api.invitacion_crear(e1,'limp@t.co','[{"modulo":"hotel","codigo":"limpieza"}]'::jsonb);
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"}]'::jsonb);
  reset role; select id into inv from core.invitaciones where email='recep@t.co'; perform t.como('recep@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='limp@t.co'; perform t.como('limp@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('dueno@t.co'); insert into hot.habitaciones (empresa_id, codigo, tipo) values (e1,'101','doble'),(e1,'102','sencilla');
  perform t.ok((select count(*) from hot.habitaciones) = 2, 'administrador de hotel: crea y ve las habitaciones de su empresa');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, codigo) values (%L, ''X'')', e2), 'row-level security'), 'no crea habitaciones en la empresa de otra persona');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, codigo) values (%L, ''101'')', e1), 'duplicate key'), 'el código de habitación es único por empresa');
  perform t.como('recep@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 2, 'recepción ve las habitaciones');
  update hot.habitaciones set estado = 'ocupada' where codigo = '101'; perform t.ok((select estado from hot.habitaciones where codigo='101') = 'ocupada', 'recepción cambia el estado (check-in)');
  perform t.ok(t.falla('update hot.habitaciones set tipo = ''suite'' where codigo = ''101''', 'HOTEL_SIN_PERMISO'), 'recepción no cambia el tipo de habitación (no tiene habitaciones.gestionar)');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, codigo) values (%L, ''X'')', e1), 'row-level security'), 'recepción no crea habitaciones');
  perform t.como('dueno@t.co'); update hot.habitaciones set tipo = 'suite' where codigo = '102'; perform t.ok((select tipo from hot.habitaciones where codigo='102') = 'suite', 'el administrador sí cambia el tipo de habitación');
  perform t.como('limp@t.co'); update hot.habitaciones set estado = 'limpieza' where codigo = '101'; perform t.ok((select estado from hot.habitaciones where codigo='101') = 'limpieza', 'limpieza cambia el estado a limpieza');
  perform t.como('otro@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 0, 'la otra empresa no ve ninguna habitación (aislamiento multiempresa)');
  perform t.como('dueno@t.co'); perform api.miembro_estado(e1,'00000000-0000-0000-0000-0000000000b2','suspendida'); perform t.como('recep@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 0, 'al suspender a la persona se corta el acceso al instante');
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_desactivar(e1,'hotel'); perform t.como('dueno@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 0, 'al desactivar el módulo la empresa deja de ver sus datos');
  reset role; perform t.ok((select count(*) from hot.habitaciones) = 2, 'y los datos se conservan intactos');
  perform t.como(null,'aal1',null,'anon'); perform t.ok(t.falla('select * from hot.habitaciones', 'permission denied'), 'anon no accede al esquema del hotel');
end $$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "pruebas del módulo Hotel"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed "s/^.*NOTICE:  //"; ok "módulo Hotel base: $(grep -c "NOTICE:  OK" $D/e.txt) comprobaciones"
echo "HOTEL BASE OK"
