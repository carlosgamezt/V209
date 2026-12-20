#!/usr/bin/env bash
# NEXA CORE C23 · el creador elige empresa al entrar a cada app: listado solo para el maestro, entrada como creador auditada, RLS intacta, idempotencia y reversión. Nunca toca producción.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/c23-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f restaurante/migraciones/R00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R00"; }
Q -f pruebas/core/ayudantes.sql >/dev/null
C23=supabase/auto/core_creador_empresas.sql
Q -At -f $C23 > $D/o.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga C23"; }
grep -q '"funciones": 2' $D/o.txt && grep -q '"anon_ejecuta": false' $D/o.txt && grep -q '"authenticated_ejecuta": true' $D/o.txt && ok "C23 carga: 2 funciones definer con search_path, sin anon ($(tr -d '\n' < $D/o.txt | cut -c1-120))" || { cat $D/o.txt; fallo "resumen C23"; }
Q -At -f $C23 >/dev/null 2>$D/err.txt && ok "C23 es idempotente" || { head -3 $D/err.txt; fallo "idempotencia"; }
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000a2','soporte@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000c1','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro'),('00000000-0000-0000-0000-0000000000a2','soporte')" >/dev/null 2>$D/err.txt || Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; e3 uuid; inv uuid; r jsonb; n int; aud int; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Los Fratelli','Fratelli SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('El Trigal','Trigal SA','2000002-2','otro@t.co');
  e3 := api.pla_empresa_crear('Sin restaurante','X SA','3000003-3','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co' and empresa_id=e1; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb);
  reset role; select id into inv from core.invitaciones where email='mesero@t.co'; perform t.como('mesero@t.co'); perform api.invitacion_aceptar(inv);
  -- quién puede pedir el listado
  perform t.ok(t.falla('select api.creador_empresas(''restaurante'')', 'CORE_PLATAFORMA_REQUERIDA'), 'el dueño de un restaurante NO ve el listado de empresas');
  perform t.como('mesero@t.co'); perform t.ok(t.falla('select api.creador_empresas(''restaurante'')', 'CORE_PLATAFORMA_REQUERIDA'), 'un mesero NO ve el listado');
  perform t.ok(t.falla(format('select api.creador_entrar(%L,''restaurante'')', e2), 'CORE_PLATAFORMA_REQUERIDA'), 'un mesero NO puede entrar como creador a otro restaurante');
  reset role; if exists (select 1 from core.plataforma_admins where nivel = 'soporte') then perform t.como('soporte@t.co','aal2'); perform t.ok(t.falla('select api.creador_empresas(''restaurante'')', 'CORE_PLATAFORMA_REQUERIDA'), 'un admin de plataforma que no es maestro tampoco'); end if;
  reset role; set local role anon; perform t.ok(t.falla('select api.creador_empresas(''restaurante'')', 'permission denied'), 'sin sesión (anon) no se puede ejecutar'); reset role;
  -- el creador
  perform t.como('plat@t.co','aal2');
  r := api.creador_empresas('restaurante');
  perform t.ok(jsonb_array_length(r) = 2, 'el creador ve las 2 empresas con Restaurantes (no la que no lo tiene): ' || r::text);
  perform t.ok((select (x->>'usuarios')::int from jsonb_array_elements(r) x where x->>'id' = e1::text) = 2 and (select (x->>'mio')::boolean from jsonb_array_elements(r) x where x->>'id' = e1::text) = false, 'cuenta 2 usuarios en Los Fratelli y marca que el creador aún no tiene rol');
  perform t.ok(t.falla('select api.creador_empresas(''core'')', 'CORE_MODULO_INEXISTENTE') and t.falla('select api.creador_empresas(''nada'')', 'CORE_MODULO_INEXISTENTE'), 'módulo inválido o core: rechazado');
  r := api.creador_entrar(e2, 'restaurante');
  perform t.ok(r->>'ya' = 'false' and r->>'rol' = 'restaurante.administrador', 'entrar como creador da el rol Administrador de Restaurantes: ' || r::text);
  perform t.ok(res.puede(e2, 'carta.editar') or res.puede(e2, 'caja.cobrar'), 'con ese rol la RLS normal le da permisos en El Trigal');
  insert into res.mesas (empresa_id, codigo, zona, sillas) values (e2,'M1','Salón',4);
  perform t.ok((select count(*) from res.mesas where empresa_id = e2) = 1, 'ya dentro puede trabajar en El Trigal (crea una mesa)');
  perform t.ok(t.falla(format('insert into res.mesas (empresa_id, codigo, zona, sillas) values (%L,''M9'',''S'',2)', e3), 'row-level security'), 'sigue sin poder escribir en una empresa a la que no entró');
  r := api.creador_entrar(e2, 'restaurante'); perform t.ok(r->>'ya' = 'true', 'entrar otra vez no duplica nada');
  perform t.ok((select (x->>'mio')::boolean from jsonb_array_elements(api.creador_empresas('restaurante')) x where x->>'id' = e2::text), 'el listado ya lo marca con «Tu acceso»');
  perform t.ok(t.falla(format('select api.creador_entrar(%L,''restaurante'')', e3), 'CORE_MODULO_NO_VIGENTE'), 'no entra a una app que la empresa no tiene activa');
  reset role; select count(*) into aud from core.auditoria where empresa_id = e2 and accion = 'creador_entro' and origen = 'plataforma' and actor_user_id = '00000000-0000-0000-0000-0000000000a1';
  perform t.ok(aud = 1, 'la entrada queda UNA vez en la bitácora de la empresa (auditoría)');
  update core.empresas set estado = 'suspendida' where id = e1;
  perform t.como('plat@t.co','aal2'); perform t.ok(t.falla(format('select api.creador_entrar(%L,''restaurante'')', e1), 'CORE_EMPRESA_INACTIVA'), 'no entra a una empresa suspendida');
  perform t.ok((select x->>'vigente' from jsonb_array_elements(api.creador_empresas('restaurante')) x where x->>'id' = e1::text) = 'false', 'la suspendida aparece como no disponible en el listado');
  -- membresía suspendida del creador: se reactiva y queda auditado
  reset role; update core.empresas set estado = 'activa' where id = e1; update core.membresias set estado = 'suspendida' where empresa_id = e2 and user_id = '00000000-0000-0000-0000-0000000000a1';
  perform t.como('plat@t.co','aal2'); r := api.creador_entrar(e2, 'restaurante'); perform t.ok(r->>'ya' = 'false', 'si su membresía estaba suspendida, la reactiva');
  reset role; perform t.ok((select count(*) from core.auditoria where empresa_id = e2 and accion = 'creador_entro') = 2, 'y la reactivación también queda en la bitácora');
end $$;
SQL
Q -f $D/t.sql > $D/raw.txt 2>&1 || true; grep -oE "(OK|FALLO) .*" $D/raw.txt | sed 's/ *$//' | tee $D/r.txt
[ "$(grep -c '^OK' $D/r.txt)" -ge 19 ] || fallo "faltan comprobaciones"
Q -At -f $M/reversion_C23.sql > $D/rv.txt && grep -q '"quedan": 0' $D/rv.txt && ok "reversión C23: las 2 funciones se borran" || fallo "reversión"
Q -At -f $C23 >/dev/null && ok "C23 se vuelve a aplicar después de la reversión"
echo "TODO OK"
