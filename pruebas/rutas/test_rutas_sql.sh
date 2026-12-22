#!/usr/bin/env bash
# Prueba LOCAL (SIMULADA) de supabase/auto/rutas_supervisores.sql sobre la réplica con las políticas reales de pa_docs y sus ayudantes.
# Comprueba: idempotencia, cada quien solo lo suyo (RLS), sellos del servidor, validaciones, sin borrado y reversión sin pérdida.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/rut-pg-$$; PORT=$((58400 + RANDOM % 200)); R=pruebas/egress/rls_real
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X -At "$@"; }
N=0; ok() { N=$((N+1)); echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
uid() { Q -c "select uid from public.zz_u where u = '$1'"; }
AS() { local u=$1; shift; local id; id=$(uid "$u"); { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X -At -c "set role authenticated" -c "select set_config('request.jwt.claim.sub','$id',false)" -c "$*" 2>&1 || true; } | sed 1d | sed 's/^psql:.*ERROR:  /ERR: /' ; }
Q -f $R/01_esquema_y_ayudantes.sql >/dev/null; Q -f $R/02_politicas_reales_pa_docs.sql >/dev/null; Q -f $R/03_datos.sql >/dev/null 2>&1
Q -c "create role service_role nologin bypassrls" >/dev/null 2>&1 || true
Q -c "insert into public.pa_docs (col,id,data) values ('users','sup1','{\"name\":\"Supervisor Uno\"}'),('users','supx','{\"name\":\"Supervisor Dos\"}') on conflict do nothing" >/dev/null
H0=$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")
Q -f supabase/auto/rutas_supervisores.sql >/dev/null 2>&1 && Q -f supabase/auto/rutas_supervisores.sql >/dev/null 2>&1 && ok "rutas_supervisores.sql se aplica dos veces sin error (idempotente)"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "no modifica pa_docs"
[ "$(Q -c "select count(*) from pg_policies where tablename = 'pa_docs'")" = 8 ] && ok "las 8 políticas de pa_docs siguen iguales"
[ "$(Q -c "select prosecdef from pg_proc where proname = 'pa_rutas_guard'")" = f ] && ok "el disparador es SECURITY INVOKER"
[ "$(Q -c "select relrowsecurity from pg_class where relname = 'pa_rutas'")" = t ] && ok "RLS activa en pa_rutas"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name = 'pa_rutas' and grantee = 'anon'")" = 0 ] && ok "anon sin privilegios"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name = 'pa_rutas' and grantee = 'authenticated' and privilege_type = 'DELETE'")" = 0 ] && ok "nadie puede borrar (sin DELETE)"
F='[{"l":"Nebaj","d":{"1":"act","2":"act","24":"asu"},"obs":""},{"l":"Quiché","d":{"7":"vac"},"obs":"Comité"}]'
r=$(AS sup1 "insert into public.pa_rutas (user_id,region,mes,filas,montos,total) values ('otro','9','2026-12','$F','{\"1\":2000,\"8\":2500.5}',1) returning user_id||'|'||region||'|'||user_name||'|'||total")
[ "$r" = "sup1|1|Supervisor Uno|4500.50" ] && ok "el supervisor guarda su mes; autor, región, nombre y total los pone el servidor ($r)" || fallo "insert sup1: $r"
r=$(AS supx "insert into public.pa_rutas (mes,filas,montos) values ('2026-12','[{\"l\":\"Xela\",\"d\":{\"3\":\"act\"}}]','{}') returning user_id||'|'||region"); [ "$r" = "supx|2" ] && ok "otro supervisor guarda el suyo ($r)" || fallo "insert supx: $r"
r=$(AS admin "insert into public.pa_rutas (mes,region,filas,montos) values ('2026-12','2','[]','{\"1\":100}') returning user_id||'|'||region"); [ "$r" = "admin|2" ] && ok "el administrador que también supervisa arma lo suyo (región elegida porque su perfil no tiene) ($r)" || fallo "insert admin: $r"
r=$(AS sup1 "insert into public.pa_rutas (mes,filas,montos) values ('2026-12','[]','{}')"); [[ "$r" == ERR* ]] && ok "un mes por persona (no se duplica)" || fallo "duplicado: $r"
[ "$(AS sup1 "select count(*) from public.pa_rutas")" = 1 ] && ok "supervisor 1 ve solo lo suyo (1 de 3)"
[ "$(AS supx "select string_agg(user_id, ',') from public.pa_rutas")" = supx ] && ok "supervisor 2 ve solo lo suyo"
[ "$(AS admin "select string_agg(user_id, ',') from public.pa_rutas")" = admin ] && ok "el administrador tampoco ve las proyecciones de otros"
for u in vis com1 analista gerencia inv_todo suc11 sinperfil; do [ "$(AS $u "select count(*) from public.pa_rutas")" = 0 ] || fallo "$u ve proyecciones"; done; ok "visualizador, comodín, analista, gerencia, inventarios, sucursal y sin perfil no ven nada"
r=$(AS suc11 "insert into public.pa_rutas (mes,filas,montos) values ('2026-11','[]','{}')"); [[ "$r" == ERR* ]] && ok "una sucursal no puede crear proyecciones" || fallo "suc: $r"
r=$(AS supx "update public.pa_rutas set montos='{\"1\":1}' where user_id='sup1' returning id"); [ -z "$r" ] && ok "un supervisor no puede cambiar la proyección de otro (0 filas)" || fallo "ajeno: $r"
r=$(AS sup1 "update public.pa_rutas set mes='2027-01', user_id='supx', region='5', montos='{\"1\":3000}' where mes='2026-12' returning mes||'|'||user_id||'|'||region||'|'||total"); [ "$r" = "2026-12|sup1|1|3000.00" ] && ok "al guardar no cambian mes, autor ni región; el total se recalcula ($r)" || fallo "update: $r"
for bad in '[{"l":"","d":{}}]' '[{"l":"X","d":{"32":"act"}}]' '[{"l":"X","d":{"3":"zzz"}}]' '{"l":"X"}'; do r=$(AS sup1 "update public.pa_rutas set filas='$bad' where mes='2026-12'"); [[ "$r" == ERR* ]] || fallo "aceptó filas $bad"; done; ok "rechaza lugares vacíos, días fuera de 1–31 y tipos de día desconocidos"
for bad in '{"1":"x"}' '{"1":-5}' '{"40":10}'; do r=$(AS sup1 "update public.pa_rutas set montos='$bad' where mes='2026-12'"); [[ "$r" == ERR* ]] || fallo "aceptó montos $bad"; done; ok "rechaza montos no numéricos, negativos o semanas inválidas"
r=$(AS sup1 "insert into public.pa_rutas (mes,filas,montos) values ('2026-13','[]','{}')"); [[ "$r" == ERR* ]] && ok "rechaza meses inválidos" || fallo "mes: $r"
r=$(AS sup1 "delete from public.pa_rutas where user_id='sup1'"); [[ "$r" == ERR* || -z "$r" ]] && [ "$(Q -c "select count(*) from public.pa_rutas")" = 3 ] && ok "nadie puede borrar" || fallo "delete: $r"
Q -f supabase/auto/rutas_borrador.sql >/dev/null 2>&1 && Q -f supabase/auto/rutas_borrador.sql >/dev/null 2>&1 && ok "rutas_borrador.sql se aplica dos veces sin error"
r=$(AS sup1 "update public.pa_rutas set borrador='{\"filas\":[],\"montos\":{\"1\":5}}', borrador_at=now() where mes='2026-12' returning total||'|'||(borrador->'montos'->>'1')"); [ "$r" = "3000.00|5" ] && ok "el supervisor guarda su borrador sin cambiar lo guardado ($r)" || fallo "borrador: $r"
r=$(AS supx "update public.pa_rutas set borrador='{}' where user_id='sup1' returning id"); [ -z "$r" ] && ok "nadie toca el borrador de otro" || fallo "borrador ajeno: $r"
[ "$(AS supx "select count(*) from public.pa_rutas where borrador is not null")" = 0 ] && ok "nadie ve el borrador de otro"
r=$(AS sup1 "update public.pa_rutas set borrador='[1]' where mes='2026-12'"); [[ "$r" == ERR* ]] && ok "rechaza borradores que no son objeto" || fallo "borrador lista: $r"
POL=$(Q -c "select md5(string_agg(policyname||cmd||coalesce(qual,'')||coalesce(with_check,''), '' order by policyname)) from pg_policies where tablename='pa_rutas'")
Q -f supabase/auto/rutas_admin_region.sql >/dev/null 2>&1 && Q -f supabase/auto/rutas_admin_region.sql >/dev/null 2>&1 && ok "rutas_admin_region.sql se aplica dos veces sin error"
[ "$(Q -c "select md5(string_agg(policyname||cmd||coalesce(qual,'')||coalesce(with_check,''), '' order by policyname)) from pg_policies where tablename='pa_rutas'")" = "$POL" ] && ok "las políticas de pa_rutas no cambian" || fallo "cambiaron las políticas"
r=$(AS admin "select user_name||'|'||total from public.pa_rutas_region('1','2025-12')"); [ "$r" = "Supervisor Uno|3000.00" ] && ok "el administrador consulta las rutas de la Región 1 ($r)" || fallo "admin región: $r"
[ "$(AS admin "select string_agg(user_id, ',') from public.pa_rutas")" = admin ] && ok "la tabla directa le sigue dando solo lo suyo (no se mezcla)" || fallo "tabla admin"
for u in sup1 supx vis com1 analista gerencia inv_todo suc11 sinperfil; do [ "$(AS $u "select count(*) from public.pa_rutas_region('1','2025-12')")" = 0 ] || fallo "$u consulta otra región"; done; ok "supervisores y demás roles no obtienen nada de la función"
[ "$(Q -c "select has_function_privilege('anon','public.pa_rutas_region(text,text)','execute')")" = f ] && ok "sin sesión no se puede llamar la función" || fallo "anon ejecuta"
Q -c "drop function public.pa_rutas_region(text,text)"
Q -f supabase/propuestas/rutas/reversion_rutas.sql >/dev/null 2>&1
[ "$(Q -c "select count(*) from pg_class where relname = 'pa_rutas'")" = 0 ] && [ "$(Q -c "select count(*) from pg_class where relname like 'pa_rutas_respaldo_%'")" = 1 ] && ok "la reversión quita la tabla y deja el respaldo"
T=$(Q -c "select relname from pg_class where relname like 'pa_rutas_respaldo_%'"); [ "$(Q -c "select count(*) from public.$T")" = 3 ] && ok "el respaldo conserva las 3 proyecciones"
Q -f supabase/auto/rutas_supervisores.sql >/dev/null 2>&1 && ok "se puede volver a aplicar después de revertir"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "pa_docs intacta al final"
echo "Total: $N comprobaciones en verde"
