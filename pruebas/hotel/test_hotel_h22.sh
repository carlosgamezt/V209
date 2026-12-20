#!/usr/bin/env bash
# NEXA Hotel H22 (registro de uso del enlace de demostración): registra pantallas/acciones/segundos con topes, nadie lo lee ni escribe desde la Data API, solo el creador lo lista; la reversión conserva los datos.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/hotel22-$$; PORT=$((59650 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database h"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d h -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
for h in H00_esquema_base H01_estructura_fisica H02_reservas H03_estadias H04_caja H05_tarifas_reportes H06_importacion H07_creador_hoteles H09_fel_pruebas H18_nit_nombre H20_factura_por_pago H21_auditoria_operacion H22_demo_visitas; do Q -f hotel/migraciones/$h.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $h"; }; done
Q -f hotel/migraciones/H22_demo_visitas.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "H22 no es idempotente"; }; ok "H00 a H22 cargan sobre CORE y H22 es idempotente"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','normal@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
V=11111111-1111-1111-1111-111111111111
R=$(Q -At -c "select hot.demo_registrar('$V','delrio','celular',30,'[{\"t\":\"v\",\"n\":\"inicio\",\"m\":0},{\"t\":\"v\",\"n\":\"caja\",\"m\":1},{\"t\":\"a\",\"n\":\"paso:in\",\"m\":1},{\"t\":\"v\",\"n\":\"inicio\",\"m\":2},{\"t\":\"x\",\"n\":\"malo\"},{\"t\":\"a\",\"n\":\"<script>\"}]'::jsonb)")
[ "$(echo "$R" | python3 -c 'import json,sys;print(json.load(sys.stdin)["eventos"])')" = 4 ] || fallo "registrar: $R"
[ "$(Q -At -c "select concat_ws('|', pantallas->>'inicio', pantallas->>'caja', acciones->>'paso:in', jsonb_array_length(recorrido), dispositivo) from hot.demo_visitas where id='$V'")" = "2|1|1|4|celular" ] || fallo "conteos"
ok "registra pantallas y acciones con su conteo y recorrido; descarta tipos y nombres no válidos"
Q -At -c "select hot.demo_registrar('$V','delrio','celular',99999,'[]'::jsonb)" >/dev/null
[ "$(Q -At -c "select segundos <= 61 from hot.demo_visitas where id='$V'")" = t ] || fallo "los segundos superan el tiempo real"; ok "los segundos activos no superan el tiempo real transcurrido"
E61=$(python3 -c 'import json;print(json.dumps([{"t":"v","n":"inicio"}]*61))')
[ "$(Q -At -c "select hot.demo_registrar('$V','delrio','pc',1,'$E61'::jsonb)->>'error'")" = datos ] || fallo "más de 60 eventos por lote"
[ "$(Q -At -c "select hot.demo_registrar(gen_random_uuid(),'Del Rio!','pc',1,'[]'::jsonb)->>'error'")" = datos ] || fallo "enlace no válido"
ok "rechaza lotes de más de 60 eventos y enlaces con caracteres no permitidos"
Q -c "update hot.demo_visitas set eventos = 3000 where id='$V'" >/dev/null
[ "$(Q -At -c "select hot.demo_registrar('$V','delrio','pc',1,'[{\"t\":\"v\",\"n\":\"caja\"}]'::jsonb)->>'error'")" = limite ] || fallo "tope por visita"; Q -c "update hot.demo_visitas set eventos = 4 where id='$V'" >/dev/null
Q -c "insert into hot.demo_visitas (id, enlace) select gen_random_uuid(), 'carga' from generate_series(1,1999)" >/dev/null
[ "$(Q -At -c "select hot.demo_registrar(gen_random_uuid(),'otro','pc',1,'[]'::jsonb)->>'error'")" = limite ] || fallo "tope diario"
[ "$(Q -At -c "select hot.demo_registrar('$V','delrio','pc',1,'[{\"t\":\"v\",\"n\":\"caja\"}]'::jsonb)->>'ok'")" = true ] || fallo "una visita ya abierta sigue registrando con el tope diario"
Q -c "delete from hot.demo_visitas where enlace = 'carga'" >/dev/null; ok "topes: 3000 eventos por visita y 2000 visitas nuevas por día (las abiertas siguen)"
cat > $D/t.sql <<SQL
\set ON_ERROR_STOP 1
do \$\$ declare j jsonb; begin
  perform t.como('normal@t.co');
  begin perform count(*) from hot.demo_visitas; raise exception 'X1'; exception when insufficient_privilege then null; end;
  begin perform hot.demo_registrar('$V','delrio','pc',1,'[]'::jsonb); raise exception 'X2'; exception when insufficient_privilege then null; end;
  begin perform api.hotel_demo_visitas(30); raise exception 'X3'; exception when others then if sqlerrm <> 'HOTEL_DEMO_SOLO_CREADOR' then raise; end if; end;
  perform t.como('plat@t.co');
  begin perform count(*) from hot.demo_visitas; raise exception 'X4'; exception when insufficient_privilege then null; end;
  j := api.hotel_demo_visitas(30);
  perform t.ok(jsonb_array_length(j) = 1 and j->0->>'enlace' = 'delrio' and (j->0->'pantallas'->>'caja')::int = 2, 'el creador lista las visitas');
  reset role;
end \$\$;
SQL
Q -At -f $D/t.sql 2>$D/e.txt >/dev/null || { grep -E -A3 "ERROR" $D/e.txt | head -6; fallo "permisos H22"; }
ok "una persona con sesión no lee la tabla ni registra ni lista; el creador lista por la función (tampoco lee la tabla directo)"
Q -c "set role anon; select 1" >/dev/null 2>&1 && { Q -c "set role anon; select api.hotel_demo_visitas(1)" >/dev/null 2>&1 && fallo "anon lista las visitas"; }; ok "anon no puede listar"
Q -f hotel/migraciones/H22_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión H22"; }
[ "$(Q -At -c "select count(*) from hot.demo_visitas")" = 1 ] && [ "$(Q -At -c "select count(*) from pg_proc where proname in ('demo_registrar','hotel_demo_visitas')")" = 0 ] || fallo "la reversión"
ok "la reversión quita las funciones y conserva las visitas"
Q -f hotel/migraciones/H22_demo_visitas.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "H22 no vuelve a aplicarse"; }; ok "H22 se vuelve a aplicar después de revertir"
echo "H22 OK"
