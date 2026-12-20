#!/usr/bin/env bash
# NEXA CORE C26 · el gerente o dueño de un restaurante crea y administra SOLO los usuarios de operación de su restaurante. Nunca toca producción.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/c26-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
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
C26=supabase/auto/core_accesos_gerente.sql
Q -At -f $C26 > $D/o.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga C26"; }
grep -q '"funciones": 6' $D/o.txt && grep -q '"anon": false' $D/o.txt && ok "C26 carga: 6 funciones, sin anon ($(tr -d '\n' < $D/o.txt))" || { cat $D/o.txt; fallo "C26 salida"; }
Q -At -f $C26 >/dev/null 2>$D/err.txt && ok "C26 es idempotente" || { head -3 $D/err.txt; fallo "idempotencia"; }
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b3','gerente@t.co'),('00000000-0000-0000-0000-0000000000b4','gerente2@t.co'),('00000000-0000-0000-0000-0000000000b5','doble@t.co'),('00000000-0000-0000-0000-0000000000c1','otro@t.co'),('00000000-0000-0000-0000-0000000000d1','nuevo1@t.co'),('00000000-0000-0000-0000-0000000000d2','nuevo2@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; r jsonb; x text; g uuid := '00000000-0000-0000-0000-0000000000b3'; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('La Casa','Casa SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro','Otro SA','2000002-2','otro@t.co');
  perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante');
  foreach x in array array['dueno@t.co','otro@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb); perform api.invitacion_crear(e1,'gerente@t.co','[{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'gerente2@t.co','[{"modulo":"restaurante","codigo":"administrador"}]'::jsonb); perform api.invitacion_crear(e1,'doble@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb);
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000c1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e2,'doble@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb);
  foreach x in array array['mesero@t.co','gerente@t.co','gerente2@t.co','doble@t.co','doble@t.co'] loop reset role; select id into inv from core.invitaciones where email=x and aceptada_en is null limit 1; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  -- quién valida
  perform t.como('gerente@t.co'); perform t.ok(api.gerente_acceso_validar(e1, '[{"modulo":"restaurante","codigo":"mesero"}]') = g, 'el gerente de La Casa puede crear meseros');
  perform t.ok(t.falla(format('select api.gerente_acceso_validar(%L, ''[{"modulo":"restaurante","codigo":"administrador"}]'')', e1), 'CORE_ROL_NO_PERMITIDO'), 'el gerente NO puede crear otro gerente');
  perform t.ok(t.falla(format('select api.gerente_acceso_validar(%L, ''[{"modulo":"core","codigo":"propietario"}]'')', e1), 'CORE_ROL_NO_PERMITIDO'), 'el gerente NO puede crear propietarios');
  perform t.ok(t.falla(format('select api.gerente_acceso_validar(%L, ''[{"modulo":"restaurante","codigo":"mesero"}]'')', e2), 'CORE_GERENTE_REQUERIDO'), 'el gerente NO crea usuarios en otro restaurante');
  perform t.como('dueno@t.co'); perform t.ok(api.gerente_acceso_validar(e1, '[{"modulo":"restaurante","codigo":"cajero"}]') is not null, 'el dueño (propietario) también puede');
  perform t.como('mesero@t.co'); perform t.ok(t.falla(format('select api.gerente_acceso_validar(%L, ''[{"modulo":"restaurante","codigo":"mesero"}]'')', e1), 'CORE_GERENTE_REQUERIDO'), 'un mesero NO crea usuarios');
  perform t.ok(t.falla(format('select api.gerente_miembros(%L)', e1), 'CORE_GERENTE_REQUERIDO'), 'un mesero NO ve la lista de usuarios');
  perform t.como('gerente@t.co'); perform t.ok(jsonb_array_length(api.gerente_miembros(e1)) = 5, 'el gerente ve las 5 personas de su restaurante');
  perform t.ok(t.falla(format('select api.gerente_miembros(%L)', e2), 'CORE_GERENTE_REQUERIDO'), 'el gerente NO ve las personas de otro restaurante');
  perform t.ok(t.falla(format('select core.gerente_otorgar(%L,%L,%L,''[{"modulo":"restaurante","codigo":"mesero"}]'')', g, e1, '00000000-0000-0000-0000-0000000000d1'), 'permission denied'), 'una sesión NO puede llamar directo a core.gerente_otorgar (solo el servidor)');
  reset role; set local role anon; perform t.ok(t.falla(format('select api.gerente_miembros(%L)', e1), 'permission denied'), 'sin sesión (anon) no se ejecuta'); reset role;
  -- otorgar (lo llama core-accesos con la conexión del servidor)
  r := core.gerente_otorgar(g, e1, '00000000-0000-0000-0000-0000000000d1', '[{"modulo":"restaurante","codigo":"mesero"}]');
  perform t.ok(exists (select 1 from core.membresias where empresa_id = e1 and user_id = '00000000-0000-0000-0000-0000000000d1' and estado = 'activa'), 'el gerente crea el acceso de una cuenta NUEVA');
  perform t.ok(exists (select 1 from core.auditoria where empresa_id = e1 and accion = 'acceso_otorgado_gerente' and actor_user_id = g), 'queda en la bitácora con el gerente como autor');
  perform t.ok(t.falla(format('select core.gerente_otorgar(%L,%L,%L,''[{"modulo":"restaurante","codigo":"mesero"}]'')', g, e1, '00000000-0000-0000-0000-0000000000b2'), 'CORE_CUENTA_EXISTENTE'), 'NO da acceso a una cuenta que ya existe');
  perform t.ok(t.falla(format('select core.gerente_otorgar(%L,%L,%L,''[{"modulo":"restaurante","codigo":"mesero"}]'')', g, e1, '00000000-0000-0000-0000-0000000000a1'), 'CORE_CUENTA_EXISTENTE'), 'NO toca cuentas de plataforma');
  perform t.ok(t.falla(format('select core.gerente_otorgar(%L,%L,%L,''[{"modulo":"restaurante","codigo":"administrador"}]'')', g, e1, '00000000-0000-0000-0000-0000000000d2'), 'CORE_ROL_NO_PERMITIDO'), 'core.gerente_otorgar vuelve a negar el rol administrador');
  perform t.ok(t.falla(format('select core.gerente_otorgar(%L,%L,%L,''[{"modulo":"restaurante","codigo":"mesero"}]'')', '00000000-0000-0000-0000-0000000000b2', e1, '00000000-0000-0000-0000-0000000000d2'), 'CORE_GERENTE_REQUERIDO'), 'core.gerente_otorgar vuelve a comprobar que el actor es gerente');
  -- restablecer
  r := core.gerente_restablecer(g, e1, '00000000-0000-0000-0000-0000000000b2'); perform t.ok(r->>'ok' = 'true', 'el gerente pone nueva contraseña a un mesero de su restaurante');
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', g, e1, '00000000-0000-0000-0000-0000000000b1'), 'CORE_NO_PERMITIDO'), 'NO al dueño');
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', g, e1, '00000000-0000-0000-0000-0000000000b4'), 'CORE_NO_PERMITIDO'), 'NO a otro gerente');
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', g, e1, '00000000-0000-0000-0000-0000000000b5'), 'CORE_NO_PERMITIDO'), 'NO a quien también está en otro restaurante');
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', g, e1, g), 'CORE_PROPIA'), 'su propia contraseña la cambia en «Cambiar mi contraseña»');
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', g, e1, '00000000-0000-0000-0000-0000000000c1'), 'CORE_MIEMBRO_INEXISTENTE'), 'NO a alguien de otro restaurante');
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', g, e2, '00000000-0000-0000-0000-0000000000c1'), 'CORE_GERENTE_REQUERIDO'), 'NO en un restaurante donde no es gerente');
end $$;
SQL
Q -f $D/t.sql > $D/raw.txt 2>&1 || true; grep -oE "(OK|FALLO) .*" $D/raw.txt | sed 's/ *$//' | tee $D/r.txt
grep -q "^FALLO\|ERROR" $D/r.txt $D/raw.txt && { grep -E "ERROR|FALLO" $D/raw.txt | head -3; fallo "C26"; }
[ "$(grep -c '^OK' $D/r.txt)" -ge 24 ] || { tail -5 $D/raw.txt; fallo "faltan comprobaciones"; }
# C27 (12-dic): el ENCARGADO también administra usuarios; los límites de C26 siguen
C27=supabase/auto/core_accesos_encargado.sql
Q -At -f $C27 > $D/o27.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga C27"; }
grep -q '"encargado": true' $D/o27.txt && grep -q '"anon": false' $D/o27.txt && grep -q '"authenticated": false' $D/o27.txt && ok "C27 carga ($(tr -d '\n' < $D/o27.txt))" || { cat $D/o27.txt; fallo "C27 salida"; }
Q -At -f $C27 >/dev/null 2>$D/err.txt && ok "C27 es idempotente" || fallo "C27 idempotencia"
cat > $D/t27.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; m uuid := '00000000-0000-0000-0000-0000000000b2'; begin
  select id into e1 from core.empresas where nit = '1000001-1'; select id into e2 from core.empresas where nit = '2000002-2';
  perform t.como('mesero@t.co'); perform t.ok(t.falla(format('select api.gerente_acceso_validar(%L, ''[{"modulo":"restaurante","codigo":"mesero"}]'')', e1), 'CORE_GERENTE_REQUERIDO'), 'C27: un mesero sigue sin crear usuarios');
  reset role; perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1, m, '[{"modulo":"restaurante","codigo":"encargado"}]'::jsonb);
  perform t.como('mesero@t.co'); perform t.ok(api.gerente_acceso_validar(e1, '[{"modulo":"restaurante","codigo":"mesero"}]') = m, 'C27: el encargado crea meseros');
  perform t.ok(jsonb_array_length(api.gerente_miembros(e1)) >= 4, 'C27: el encargado ve los usuarios de su restaurante');
  perform t.ok(t.falla(format('select api.gerente_acceso_validar(%L, ''[{"modulo":"restaurante","codigo":"administrador"}]'')', e1), 'CORE_ROL_NO_PERMITIDO'), 'C27: el encargado NO crea gerentes');
  perform t.ok(t.falla(format('select api.gerente_acceso_validar(%L, ''[{"modulo":"restaurante","codigo":"mesero"}]'')', e2), 'CORE_GERENTE_REQUERIDO'), 'C27: el encargado NO crea en otro restaurante');
  reset role; perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', m, e1, '00000000-0000-0000-0000-0000000000b3'), 'CORE_'), 'C27: el encargado NO cambia la contraseña de un gerente');
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', m, e1, '00000000-0000-0000-0000-0000000000b1'), 'CORE_'), 'C27: el encargado NO cambia la contraseña del dueño');
end $$;
SQL
Q -f $D/t27.sql > $D/raw27.txt 2>&1 || true; grep -oE "(OK|FALLO) .*" $D/raw27.txt | sed 's/ *$//' | tee $D/r27.txt
grep -q "^FALLO\|ERROR" $D/r27.txt $D/raw27.txt && { grep -E "ERROR|FALLO" $D/raw27.txt | head -3; fallo "C27"; }
[ "$(grep -c '^OK' $D/r27.txt)" -ge 7 ] || { tail -5 $D/raw27.txt; fallo "faltan comprobaciones C27"; }
Q -At -f core/supabase/migraciones/reversion_C27.sql > $D/rv.txt 2>&1 && grep -q '"encargado": false' $D/rv.txt && ok "reversión C27: vuelve a C26 (sin encargado)" || { cat $D/rv.txt; fallo "reversión C27"; }
# C28 (12-dic): el encargado solo restablece meseros, cocina, barra y caja; gerente y dueño siguen igual
Q -At -f $C27 >/dev/null; C28=supabase/auto/core_accesos_encargado_limite.sql
Q -At -f $C28 > $D/o28.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga C28"; }
grep -q '"regla": true' $D/o28.txt && grep -q '"anon": false' $D/o28.txt && grep -q '"authenticated": false' $D/o28.txt && ok "C28 carga ($(tr -d '\n' < $D/o28.txt))" || { cat $D/o28.txt; fallo "C28 salida"; }
Q -At -f $C28 >/dev/null 2>$D/err.txt && ok "C28 es idempotente" || fallo "C28 idempotencia"
cat > $D/t28.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; m uuid := '00000000-0000-0000-0000-0000000000b2'; g uuid := '00000000-0000-0000-0000-0000000000b3'; x uuid := '00000000-0000-0000-0000-0000000000b4'; begin
  select id into e1 from core.empresas where nit = '1000001-1';
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1, x, '[{"modulo":"restaurante","codigo":"cocina"}]'::jsonb); reset role;
  perform t.ok((core.gerente_restablecer(m, e1, x) ->> 'ok')::boolean, 'C28: el encargado restablece a cocina');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1, x, '[{"modulo":"restaurante","codigo":"cajero"}]'::jsonb); reset role;
  perform t.ok((core.gerente_restablecer(m, e1, x) ->> 'ok')::boolean, 'C28: el encargado restablece a caja');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1, x, '[{"modulo":"restaurante","codigo":"encargado"}]'::jsonb); reset role;
  perform t.ok(t.falla(format('select core.gerente_restablecer(%L,%L,%L)', m, e1, x), 'CORE_NO_PERMITIDO'), 'C28: el encargado NO restablece a otro encargado');
  perform t.ok((core.gerente_restablecer(g, e1, x) ->> 'ok')::boolean, 'C28: el gerente sí restablece a un encargado');
  perform t.ok((core.gerente_restablecer(g, e1, m) ->> 'ok')::boolean, 'C28: el gerente restablece al encargado de turno');
end $$;
SQL
Q -f $D/t28.sql > $D/raw28.txt 2>&1 || true; grep -oE "(OK|FALLO) .*" $D/raw28.txt | sed 's/ *$//' | tee $D/r28.txt
grep -q "^FALLO\|ERROR" $D/r28.txt $D/raw28.txt && { grep -E "ERROR|FALLO" $D/raw28.txt | head -3; fallo "C28"; }
[ "$(grep -c '^OK' $D/r28.txt)" -ge 5 ] || { tail -5 $D/raw28.txt; fallo "faltan comprobaciones C28"; }
Q -At -f core/supabase/migraciones/reversion_C28.sql > $D/rv28.txt 2>&1 && grep -q '"regla": false' $D/rv28.txt && ok "reversión C28: vuelve a C26" || { cat $D/rv28.txt; fallo "reversión C28"; }
echo "TODO OK"
