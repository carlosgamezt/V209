#!/usr/bin/env bash
# NEXA v616 · crear restaurante desde la app, unir en grupo y cambio del dueño (interfaz real nexa/restaurante.html + nx-empresas.js) contra PostgreSQL LOCAL con CORE + C23 + C24 + R00 vía PostgREST mínimo. Nunca toca producción.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/c24ui-$$; PORT=$((59850 + RANDOM % 90)); API=$((18700 + RANDOM % 200)); WEB=$((18900 + RANDOM % 200)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
PIDS=""; trap 'kill $PIDS 2>/dev/null || true; su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>&1; done
Q -f restaurante/migraciones/R00_base.sql >/dev/null 2>&1; Q -f pruebas/core/ayudantes.sql >/dev/null; Q -f supabase/auto/core_limites_modulos.sql >/dev/null 2>&1 || true; Q -f supabase/auto/core_mfa_pausa.sql >/dev/null; Q -f supabase/auto/core_creador_empresas.sql >/dev/null; Q -f supabase/auto/core_grupos_empresas.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b3','cocina@t.co'),('00000000-0000-0000-0000-0000000000b5','caja@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null
Q >/dev/null <<'SQL'
do $$ declare e1 uuid; e2 uuid; inv uuid; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Restaurante El Portal','Portal SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Pizzería El Trigal','Trigal SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
end $$;
SQL
# el PostgREST mínimo usa psql como «postgres» por el socket local
# v630 (C25): las cuentas de prueba ya tienen nombre propio (si no, Restaurantes pide «¿Cómo te llamas?» antes de entrar)
Q -f supabase/auto/core_mi_nombre.sql >/dev/null
Q -c "update core.perfiles p set nombre = initcap(split_part(u.email, '@', 1)) || ' Prueba' from auth.users u where u.id = p.user_id" >/dev/null
MP_LOG=1 node pruebas/restaurante/interfaz/mini_postgrest.cjs $API $PORT r >$D/api.log 2>&1 & PIDS="$PIDS $!"
(cd nexa && python3 -m http.server $WEB >/dev/null 2>&1) & PIDS="$PIDS $!"
sleep 1.5
QQ="$PGBIN/psql -h /tmp -p $PORT -U postgres -d r -q -X -At" node pruebas/creador/interfaz/grupos.cjs http://localhost:$WEB http://localhost:$API ${CAPTURAS:-} || { grep -v " ok$" $D/api.log | head -8; echo "FALLO interfaz crear/unir"; exit 1; }
G=$(Q -At -c "select count(*) from core.empresas e join core.grupos g on g.id = e.grupo_id where g.nombre = 'Grupo Portal'")
[ "$G" = 2 ] && echo "OK    en la base local: «Grupo Portal» quedó con 2 restaurantes" || { echo "FALLO grupo ($G)"; exit 1; }
N=$(Q -At -c "select count(*) from core.empresas e join core.empresa_modulos m on m.empresa_id = e.id and m.modulo = 'restaurante' and m.estado = 'activo' where e.nombre_comercial = 'Trattoria Fratelli' and e.nit is null")
[ "$N" = 1 ] && echo "OK    en la base local: Trattoria Fratelli existe, sin NIT y con Restaurantes activo" || { echo "FALLO empresa nueva ($N)"; exit 1; }
echo "CREAR Y UNIR INTERFAZ OK"
