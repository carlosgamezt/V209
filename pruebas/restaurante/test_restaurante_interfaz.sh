#!/usr/bin/env bash
# NEXA Mesa · interfaz real (nexa/restaurante.html) contra PostgreSQL LOCAL con CORE + R00 a través de un PostgREST mínimo: 4 personas, RLS real. Nunca toca producción.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/resui-$$; PORT=$((59850 + RANDOM % 90)); API=$((18700 + RANDOM % 200)); WEB=$((18900 + RANDOM % 200)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
PIDS=""; trap 'kill $PIDS 2>/dev/null || true; su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>&1; done
Q -f restaurante/migraciones/R00_base.sql >/dev/null 2>&1; Q -f supabase/auto/restaurante_r05_limpiar_opcional.sql >/dev/null 2>&1; for r in r03_fel_pruebas r07_propina_en_factura r08_historial_anulacion_cierre; do Q -f supabase/auto/restaurante_$r.sql >/dev/null 2>&1 || { echo "FALLO cargando $r"; exit 1; }; done; Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b3','cocina@t.co'),('00000000-0000-0000-0000-0000000000b5','caja@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null
Q >/dev/null <<'SQL'
do $$ declare e1 uuid; inv uuid; x text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Restaurante El Portal','Portal SA','1000001-1','dueno@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb); perform api.invitacion_crear(e1,'cocina@t.co','[{"modulo":"restaurante","codigo":"cocina"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"restaurante","codigo":"cajero"}]'::jsonb);
  foreach x in array array['mesero@t.co','cocina@t.co','caja@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
end $$;
SQL
Q -f supabase/auto/core_accesos_gerente.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; echo "FALLO: no carga C26"; exit 1; }
Q -f supabase/auto/core_accesos_encargado.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; echo "FALLO: no carga C27"; exit 1; }
Q -f supabase/auto/core_accesos_encargado_limite.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; echo "FALLO: no carga C28"; exit 1; }
Q -f supabase/auto/core_mi_nombre.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; echo "FALLO: no carga C25 core_mi_nombre"; exit 1; }
Q -f supabase/auto/restaurante_r12_inventario.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -3; echo "FALLO: no carga R12"; exit 1; }
# v630: dueño, cocina y caja ya tienen nombre; el mesero entra con su usuario (nombre = usuario) y escribe el suyo en la pantalla
Q -c "update core.perfiles p set nombre = v.n from (values ('dueno@t.co','Dueño Portal'),('cocina@t.co','Cocina Uno'),('caja@t.co','Ana Caja')) v(e,n), auth.users u where u.email = v.e and p.user_id = u.id" >/dev/null
Q -c "insert into res.config (empresa_id, datos) select id, '{\"propina\":10,\"cocina\":[10,15],\"barra\":[4,7],\"logo\":\"logos/la-casa-del-marisco.png\"}' from core.empresas where nombre_comercial = 'Restaurante El Portal' on conflict (empresa_id) do update set datos = excluded.datos" >/dev/null
# el PostgREST mínimo usa psql como «postgres» por el socket local
MP_LOG=1 node pruebas/restaurante/interfaz/mini_postgrest.cjs $API $PORT r >$D/api.log 2>&1 & PIDS="$PIDS $!"
(cd nexa && python3 -m http.server $WEB >/dev/null 2>&1) & PIDS="$PIDS $!"
sleep 1.5
node pruebas/restaurante/interfaz/flujo_real.cjs http://localhost:$WEB http://localhost:$API || { cp $D/api.log /tmp/claude-0/-home-user/4830596a-3f77-583a-b29a-1bd17fb8bf24/scratchpad/ui/api.log; grep -v " ok$" $D/api.log | head -8; echo "FALLO interfaz de NEXA Mesa"; exit 1; }
N=$(Q -At -c "select count(*)||' pagos, '||(select count(*) from res.cuentas where estado='cerrada')||' cuenta cerrada, '||(select count(*) from res.turnos where cerrado_en is not null)||' turno cerrado' from res.pagos")
echo "OK    en la base local: $N"
INV=$(Q -At -c "select (select existencia from res.insumos where nombre='Carne de res')||'|'||(select string_agg(tipo,',' order by id) from res.inv_movimientos)||'|'||(select count(*) from res.recetas)")
[ "$INV" = "17.500|compra,ajuste,merma|1" ] && echo "OK    v670 inventario en la base: 20 lb comprados, conteo 18, merma 0.5 → 17.5 lb ($INV)" || { echo "FALLO inventario en la base: $INV"; exit 1; }
echo "NEXA MESA INTERFAZ OK"
