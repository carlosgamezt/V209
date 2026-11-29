#!/usr/bin/env bash
# Integración PROGRESIVA de CORE sobre una réplica de NEXA con sus políticas RLS REALES (pruebas/egress/rls_real). Demuestra, con SQL local (nunca producción):
#  (1) aplicar CORE no cambia NADA de NEXA (catálogo del esquema public idéntico; matriz de escritura RLS idéntica);
#  (2) ensayo → espejo → sincronización → reversión de Operaciones no escribe en pa_* y es reversible;
#  (3) quitar CORE por completo deja NEXA exactamente como estaba.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/core-int-$$; PORT=$((58500 + RANDOM % 300)); R=pruebas/egress/rls_real; M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f $R/01_esquema_y_ayudantes.sql >/dev/null; Q -f $R/02_politicas_reales_pa_docs.sql >/dev/null; Q -f $R/03_datos.sql >/dev/null 2>&1; ok "réplica de NEXA con las 8 políticas reales de pa_docs y 12 perfiles"
Q -c "create role service_role nologin bypassrls" 2>/dev/null || true
HUELLA="select md5(string_agg(x, '|' order by x)) from (
 select 'T:'||c.relname||':'||c.relkind::text||':'||c.relrowsecurity||':'||c.relforcerowsecurity||':'||coalesce(c.relacl::text,'') as x from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname !~ '^zz_' and c.relkind in ('r','v','m','S')
 union all select 'C:'||c.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),'') from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where n.nspname='public' and c.relname !~ '^zz_' and c.relkind='r' and a.attnum>0 and not a.attisdropped
 union all select 'P:'||tablename::text||':'||policyname::text||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') from pg_policies where schemaname='public' and tablename !~ '^zz_'
 union all select 'F:'||p.oid::regprocedure||':'||md5(pg_get_functiondef(p.oid))||':'||coalesce(p.proacl::text,'') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname !~ '^zz_'
 union all select 'G:'||tgrelid::regclass::text||':'||tgname||':'||md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%' and tgrelid::regclass::text !~ 'zz_'
 union all select 'D:'||md5(coalesce((select string_agg(p::text||p.xmin::text, '|' order by p.auth_id) from public.pa_profiles p),'')) union all select 'D:'||md5(coalesce((select string_agg(d::text||d.xmin::text, '|' order by d.col,d.id) from public.pa_docs d),''))
) q"
H0=$(Q -At -c "$HUELLA"); Q -c "begin; select public.zz_matriz('pre'); commit;" >/dev/null; ok "huella de NEXA (esquema public, políticas, funciones, grants, filas y versiones) + matriz de escritura RLS ANTES de CORE"
# --- aplicar CORE sobre NEXA (shim solo aporta lo que Supabase ya tiene; se conserva el auth.uid() de la réplica) ---
Q -f pruebas/core/shim_supabase.sql >/dev/null; Q -c "create or replace function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid \$\$" >/dev/null
Q -c "insert into auth.users (id, email) select auth_id, user_id || '@planes.sistegua.test' from public.pa_profiles on conflict do nothing; insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ee', 'plataforma@t.co')" >/dev/null
MIGS="C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios"
for f in $MIGS; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $f sobre NEXA"; }; done; ok "las 12 migraciones de CORE se aplican sobre la réplica de NEXA sin error"
[ "$(Q -At -c "$HUELLA")" = "$H0" ] && ok "aplicar CORE NO modifica nada de NEXA (catálogo, políticas, funciones, permisos, datos y versiones de fila idénticos)" || fallo "CORE modificó el esquema public de NEXA"
Q -c "begin; select public.zz_matriz('post_core'); commit;" >/dev/null
CMP() { Q -At -c "select count(*) filter (where a.filas is distinct from b.filas) || '/' || count(*) from public.zz_res a join public.zz_res b on a.u=b.u and a.plan=b.plan where a.fase='pre' and b.fase='$1'"; }
[ "$(CMP post_core)" = "0/144" ] && ok "matriz de escritura RLS de NEXA idéntica tras aplicar CORE (144 combinaciones usuario × plan, 0 diferencias)" || fallo "la matriz RLS cambió"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000ee', 'maestro')"
Q -c "\\set m \`cat core/manifiestos/operaciones.json\`" 2>/dev/null || true
MO=$(tr -d '\n' < core/manifiestos/operaciones.json)
Q -c "begin; select t.como('plataforma@t.co', 'aal2'); select api.pla_modulo_registrar(\$j\$$MO\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el módulo operaciones"; }
# --- fases de integración ---
PROP=$(Q -At -c "select auth_id from public.pa_profiles where role='admin' limit 1")
echo "begin; select t.como('plataforma@t.co','aal2'); select api.pla_integrar_operaciones(false); commit;" | Q -At > $D/ens.txt 2>&1; grep -q "perfiles_en_nexa\": $(Q -At -c "select count(*) from public.pa_profiles")" $D/ens.txt && ok "fase 1 (ensayo): informa los perfiles de NEXA y no escribe nada" || { cat $D/ens.txt | head -5; fallo "ensayo"; }
[ "$(Q -At -c "select count(*) from core.integraciones")" = 0 ] || fallo "el ensayo escribió"
Q -At -c "begin; select t.como('plataforma@t.co','aal2'); select api.pla_integrar_operaciones(true, 'Empresa NEXA', '$PROP'); commit;" >$D/ap.txt 2>&1 || { cat $D/ap.txt | head -3; fallo "aplicar espejo"; }
NP=$(Q -At -c "select count(*) from public.pa_profiles")
[ "$(Q -At -c "select count(*) from core.membresias where origen='operaciones'")" = "$((NP-1))" ] && [ "$(Q -At -c "select count(*) from core.membresias")" = "$NP" ] && ok "fase 2 (espejo): $NP membresías (una por perfil de NEXA; el propietario es además administrador de Operaciones) con el rol y el alcance de cada uno" || fallo "el espejo no coincide con los perfiles de NEXA"
[ "$(Q -At -c "$HUELLA")" = "$H0" ] && ok "tras el espejo, NEXA sigue idéntico (solo se LEYÓ pa_profiles)" || fallo "el espejo modificó NEXA"
Q -At -c "begin; select t.como('plataforma@t.co','aal2'); select api.pla_sincronizar_operaciones(); commit;" >/dev/null 2>&1 && [ "$(Q -At -c "$HUELLA")" = "$H0" ] && ok "sincronización repetible sin tocar NEXA" || fallo "sincronización"
Q -c "begin; select public.zz_matriz('post_espejo'); commit;" >/dev/null
[ "$(CMP post_espejo)" = "0/144" ] && ok "con el espejo activo, las políticas RLS de NEXA siguen decidiendo exactamente igual (144 combinaciones, 0 diferencias)" || fallo "la matriz RLS cambió con el espejo"
Q -At -c "begin; select t.como('plataforma@t.co','aal2'); select api.pla_revertir_operaciones(); commit;" >/dev/null 2>&1 && [ "$(Q -At -c "select count(*) from core.membresias where origen='operaciones'")" = 0 ] && [ "$(Q -At -c "$HUELLA")" = "$H0" ] && ok "reversión de la integración: espejo retirado y NEXA intacto" || fallo "reversión de la integración"
# --- desactivar «Automatically expose new tables» (simulado con los privilegios por defecto de Supabase en public) ---
Q -c "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role; create table public.zz_nueva_on (id int)" >/dev/null
[ "$(Q -At -c "select has_table_privilege('anon', 'public.zz_nueva_on', 'select')")" = t ] && ok "con la opción ACTIVADA una tabla nueva queda accesible para anon y authenticated (comportamiento actual)" || fallo "simulación de la opción activada"
Q -c "alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role; create table public.zz_nueva_off (id int)" >/dev/null
[ "$(Q -At -c "select has_table_privilege('anon', 'public.zz_nueva_off', 'select') or has_table_privilege('authenticated', 'public.zz_nueva_off', 'select')")" = f ] && ok "con la opción DESACTIVADA una tabla nueva NO queda accesible hasta concederle permisos explícitos" || fallo "simulación de la opción desactivada"
[ "$(Q -At -c "$HUELLA")" = "$H0" ] && ok "desactivarla no cambia los permisos de NADA existente en NEXA (la huella de public incluye los permisos de cada tabla)" || fallo "cambiaron permisos existentes"
Q -c "begin; select public.zz_matriz('post_defaults'); commit;" >/dev/null
[ "$(CMP post_defaults)" = "0/144" ] && ok "las políticas RLS de NEXA siguen decidiendo igual con la opción desactivada (144 combinaciones, 0 diferencias)" || fallo "la matriz cambió al desactivar la exposición automática"
V=$(Q -At -f supabase/consultas/core_verificar_fase0.sql); echo "$V" | grep -q '"ok": true' && ok "CORE no depende de la exposición automática (sus permisos son explícitos): verificación de superficie ok" || fallo "CORE depende de los permisos por defecto"
Q -f $M/reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión completa de CORE"; }
[ "$(Q -At -c "$HUELLA")" = "$H0" ] && [ "$(Q -At -c "select count(*) from pg_namespace where nspname in ('core','api','core_sys','core_rls')")" = 0 ] && ok "retirar CORE por completo deja NEXA exactamente como estaba" || fallo "tras retirar CORE, NEXA difiere"
echo "INTEGRACION NEXA OK"
