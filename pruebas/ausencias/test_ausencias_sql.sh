#!/usr/bin/env bash
# Prueba LOCAL (SIMULADA) de supabase/auto/ausencias_stg.sql sobre la réplica con las políticas reales de pa_docs, sus ayudantes y Vacaciones STG.
# Comprueba: idempotencia, alcance por rol (RLS), flujo reportar / solicitar → autorizar o rechazar, «No se ha presentado» → motivo o AI,
# correcciones con motivo e historial, foto de constancia, correos por región, sin borrado y reversión sin pérdida.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/aus-pg-$$; PORT=$((58500 + RANDOM % 200)); R=pruebas/egress/rls_real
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
Q -f supabase/auto/vacaciones_stg.sql >/dev/null 2>&1
H0=$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")
PV=$(Q -c "select count(*) from pg_policies where tablename in ('pa_vac','pa_vac_col')")
Q -f supabase/auto/ausencias_stg.sql >/dev/null 2>&1 && Q -f supabase/auto/ausencias_stg.sql >/dev/null 2>&1 && ok "ausencias_stg.sql se aplica dos veces sin error (idempotente)"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "no modifica pa_docs"
[ "$(Q -c "select count(*) from pg_policies where tablename = 'pa_docs'")" = 8 ] && ok "las 8 políticas de pa_docs siguen iguales"
[ "$(Q -c "select count(*) from pg_policies where tablename in ('pa_vac','pa_vac_col')")" = "$PV" ] && ok "las políticas de Vacaciones STG siguen iguales ($PV)"
[ "$(Q -c "select count(*) from pg_proc where proname in ('pa_aus_guard','pa_aus_foto_guard','pa_aus_cfg_guard') and not prosecdef")" = 3 ] && ok "los tres disparadores son SECURITY INVOKER"
[ "$(Q -c "select count(*) from pg_class where relname in ('pa_aus','pa_aus_foto','pa_aus_cfg') and relrowsecurity")" = 3 ] && ok "RLS activa en las tres tablas"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name in ('pa_aus','pa_aus_foto','pa_aus_cfg') and grantee = 'anon'")" = 0 ] && ok "anon sin privilegios"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name in ('pa_aus','pa_aus_foto','pa_aus_cfg') and grantee = 'authenticated' and privilege_type = 'DELETE'")" = 0 ] && ok "nadie puede borrar (sin DELETE)"
# personal de ejemplo (Vacaciones STG)
AS sup1 "insert into public.pa_vac_col (region,branch,suc_cod,codigo,nombre,puesto) values ('1','b11','1','A1','ANA UNO','VENDEDOR'),('1','b11','1','B1','BETO DOS','BODEGUERO'),('1','b12','1','C1','CARLA TRES','CAJERA')" >/dev/null
AS supx "insert into public.pa_vac_col (region,branch,suc_cod,codigo,nombre,puesto) values ('2','b21','2','E2','EVA CUATRO','VENDEDORA')" >/dev/null
cid() { Q -c "select id from public.pa_vac_col where codigo = '$1'"; }; A=$(cid A1); B=$(cid B1); C=$(cid C1); E=$(cid E2)
ins() { AS "$1" "insert into public.pa_aus (col_id,region,branch,k,ini,fin,t,h,sab,j,estado) values ($2) returning $3"; }
# sucursal reporta
r=$(ins suc11 "$A,'9','x','E','2026-12-07','2026-12-07','d',null,false,'Fiebre','aut'" "id||'|'||estado||'|'||region||branch||'|'||codigo||'|'||nombre||'|'||creado_por||'|'||creado_rol"); RE=${r%%|*}
[ "${r#*|}" = "rep|1b11|A1|ANA UNO|suc11|sucursal" ] && ok "la sucursal reporta: estado «reportada»; región, sucursal, código y nombre los pone el servidor (${r#*|})" || fallo "reporte: $r"
r=$(ins suc11 "$C,'1','b12','E','2026-12-07','2026-12-07','d',null,false,'x','rep'" "id"); [[ "$r" == ERR* ]] && ok "la sucursal no reporta personal de otra sucursal" || fallo "ajeno: $r"
r=$(ins suc11 "$A,'1','b11','SR','2026-12-07','2026-12-08','d',null,false,'x','rep'" "id"); [[ "$r" == *"solo el supervisor"* ]] && ok "la sucursal no registra Suspensión RR. HH." || fallo "SR: $r"
r=$(ins suc11 "$A,'1','b11','P','2026-12-07','2026-12-07','d',null,false,'x','rep'" "id"); [[ "$r" == ERR* ]] && ok "la sucursal no elige «Permiso autorizado»" || fallo "P: $r"
r=$(ins suc11 "$A,'1','b11','V','2026-12-07','2026-12-07','d',null,false,'x','rep'" "id"); [[ "$r" == ERR* ]] && ok "Vacaciones no se guardan aquí (salen de Vacaciones STG)" || fallo "V: $r"
r=$(ins suc11 "$A,'1','b11','OT','2026-12-11','2026-12-11','d',null,false,null,'rep'" "id"); [[ "$r" == *"motivo"* ]] && ok "«Otros» sin motivo no se guarda" || fallo "OT sin motivo: $r"
r=$(ins suc11 "$A,'1','b11','OT','2026-12-11','2026-12-11','d',null,false,'Trámite en el RENAP','rep'" "id||'|'||k||'|'||estado"); RO=${r%%|*}
[ "${r#*|}" = "OT|sol" ] && ok "«Otros» con motivo queda «por autorizar» aunque la sucursal diga otra cosa" || fallo "OT: $r"
r=$(ins suc11 "$B,'1','b11','M','2026-12-14','2026-12-19','d',null,false,'Su boda','rep'" "id||'|'||estado"); RM=${r%%|*}; [ "${r#*|}" = "sol" ] && ok "Matrimonio siempre va a autorizar"
r=$(ins suc11 "$B,'1','b11','IGSS','2026-12-10','2026-12-10','d',null,false,'Cita de control','sol'" "estado"); [ "$r" = "sol" ] && ok "Cita IGSS se puede solicitar"
r=$(ins suc11 "$B,'1','b11','IGSS','2026-12-07','2026-12-07','h','08:00–09:00 (1 h)',false,'Cita','rep'" "id||'|'||estado||'|'||t||'|'||h"); RI=${r%%|*}; [ "${r#*|}" = "rep|h|08:00–09:00 (1 h)" ] && ok "Cita IGSS por horas se reporta con sus horas"
r=$(ins suc11 "$A,'1','b11','P','2026-12-12','2026-12-12','m',null,false,'x','rep'" "id"); [[ "$r" == ERR* ]] || fallo "P sucursal"
r=$(ins suc11 "$A,'1','b11','E','2026-12-12','2026-12-12','m',null,false,'Medio día sábado','rep'" "sab"); [ "$r" = "t" ] && ok "sábado con medio día = día completo (sab=true lo calcula el servidor)" || fallo "sab: $r"
r=$(ins suc11 "$A,'1','b11','E','2026-12-11','2026-12-11','m',null,true,'Viernes medio día','rep'" "sab"); [ "$r" = "f" ] && ok "un viernes con medio día no cuenta como completo aunque el cliente lo marque" || fallo "sab vie: $r"
r=$(ins suc11 "$A,'1','b11','NP','2026-12-09','2026-12-09','d',null,false,'No llegó ni avisó','rep'" "id||'|'||estado"); RN=${r%%|*}; [ "${r#*|}" = "cst" ] && ok "«No se ha presentado» queda «esperando motivo»" || fallo "NP: $r"
r=$(ins suc11 "$B,'1','b11','NP','2026-12-09','2026-12-09','d',null,false,'No llegó','rep'" "id"); RN2=$r
# sucursal: no cambia lo ya reportado, solo anota el correo
r=$(AS suc11 "update public.pa_aus set k='AI', ini='2026-12-01', mail_at=now() where id=$RE returning k||'|'||ini||'|'||(mail_at is not null)"); [ "$r" = "E|2026-12-07|true" ] && ok "la sucursal no cambia un reporte ya hecho; sí anota que abrió el correo" || fallo "suc upd: $r"
r=$(AS suc11 "update public.pa_aus set estado='aut' where id=$RO returning estado"); [ "$r" = "sol" ] && ok "la sucursal no se autoriza sola" || fallo "autoauto: $r"
# esperando motivo → motivo
r=$(AS suc11 "update public.pa_aus set k='E', estado='rep', j='Fiebre, fue al centro de salud' where id=$RN"); [[ "$r" == *"foto"* ]] && ok "Enfermedad desde «No se ha presentado» pide la foto de la constancia" || fallo "sin foto: $r"
r=$(AS suc11 "update public.pa_aus set k='P', estado='rep', j=null where id=$RN"); [[ "$r" == *"motivo"* ]] && ok "sin motivo escrito no se cambia (salvo Ausencia injustificada)" || fallo "sin motivo: $r"
r=$(AS suc11 "update public.pa_aus set k='V', estado='rep', j='x' where id=$RN"); [[ "$r" == ERR* ]] && ok "solo se pasa a E, IGSS, SUS, P/Otros o AI" || fallo "V desde NP: $r"
FOTO="data:image/jpeg;base64,$(head -c 3000 /dev/urandom | base64 -w0)"
r=$(AS suc21 "insert into public.pa_aus_foto (aus_id,data) values ($RN,'$FOTO') returning aus_id"); [[ "$r" == ERR* ]] && ok "otra sucursal no puede subir fotos a este reporte" || fallo "foto ajena: $r"
r=$(AS suc11 "insert into public.pa_aus_foto (aus_id,data) values ($RN,'data:text/html;base64,AAAA') returning aus_id"); [[ "$r" == ERR* ]] && ok "solo se aceptan fotos JPEG" || fallo "html: $r"
r=$(AS suc11 "insert into public.pa_aus_foto (aus_id,data,creado_por) values ($RN,'$FOTO','otro') returning creado_por"); [ "$r" = "suc11" ] && ok "la sucursal sube la foto; el autor lo pone el servidor"
r=$(AS suc11 "update public.pa_aus set k='E', estado='rep', foto=true, ini='2026-11-01', j='Fiebre, fue al centro de salud' where id=$RN returning k||'|'||estado||'|'||foto||'|'||ini||'|'||jsonb_array_length(hist)||'|'||(hist->0->>'ev')||'|'||(hist->0->>'de')||'|'||(hist->0->>'por')")
[ "$r" = "E|rep|true|2026-12-09|1|motivo|NP|suc11" ] && ok "con foto y motivo pasa a Enfermedad; las fechas no cambian; queda en el historial ($r)" || fallo "motivo: $r"
r=$(AS suc11 "update public.pa_aus set k='AI', estado='rep' where id=$RN2 returning k||'|'||estado||'|'||(hist->0->>'ev')"); [ "$r" = "AI|rep|sin_motivo" ] && ok "sin motivo pasa a Ausencia injustificada" || fallo "AI: $r"
[ "$(AS suc21 "select count(*) from public.pa_aus_foto")" = 0 ] && [ "$(AS suc11 "select count(*) from public.pa_aus_foto")" = 1 ] && [ "$(AS vis "select count(*) from public.pa_aus_foto")" = 1 ] && ok "la foto la ve solo quien ve el reporte"
# supervisor
r=$(AS sup1 "update public.pa_aus set estado='rch' where id=$RO"); [[ "$r" == *"rechazo"* ]] && ok "rechazar pide motivo" || fallo "rch sin motivo: $r"
r=$(AS sup1 "update public.pa_aus set estado='aut' where id=$RO returning k||'|'||estado||'|'||(hist->0->>'ev')||'|'||(hist->0->>'de')||'>'||(hist->0->>'a')"); [ "$r" = "P|aut|autorizada|OT>P" ] && ok "el supervisor autoriza un «Otros» y queda como Permiso autorizado (P) ($r)" || fallo "aut: $r"
r=$(AS sup1 "update public.pa_aus set estado='rch', mot='Ese día hay inventario' where id=$RM returning estado||'|'||mot"); [ "$r" = "rch|Ese día hay inventario" ] && ok "el supervisor rechaza con motivo"
r=$(AS sup1 "update public.pa_aus set k='AI', t='d' where id=$RI"); [[ "$r" == *"corrección"* ]] && ok "corregir pide motivo" || fallo "corr sin motivo: $r"
r=$(AS sup1 "update public.pa_aus set k='AI', t='d', mot='Estuvo en el IGSS de 8 a 9 y ya no regresó' where id=$RI returning k||'|'||t||'|'||coalesce(h,'-')||'|'||(hist->-1->>'ev')||'|'||(hist->-1->>'de')||'/'||(hist->-1->>'dt')||'>'||(hist->-1->>'a')||'/'||(hist->-1->>'at2')||'|'||(hist->-1->>'por')")
[ "$r" = "AI|d|-|correccion|IGSS/h>AI/d|sup1" ] && ok "CORRECCIÓN: Cita IGSS 1 h → Ausencia injustificada día completo, con historial ($r)" || fallo "corr: $r"
r=$(AS sup1 "update public.pa_aus set k='NP', mot='x' where id=$RE"); [[ "$r" == ERR* ]] && ok "no se corrige hacia «No se ha presentado»" || fallo "NP corr: $r"
r=$(ins sup1 "$A,'1','b11','SR','2026-12-08','2026-12-09','d',null,false,'Suspensión disciplinaria','rep'" "estado"); [ "$r" = "rep" ] && ok "el supervisor registra Suspensión RR. HH."
r=$(ins sup1 "$A,'1','b11','OT','2026-12-18','2026-12-18','d',null,false,'Trámite','sol'" "k||'|'||estado"); [ "$r" = "P|aut" ] && ok "lo que pide el supervisor queda autorizado (Otros → P)"
r=$(ins sup1 "$E,'2','b21','E','2026-12-07','2026-12-07','d',null,false,'x','rep'" "id"); [[ "$r" == ERR* ]] && ok "el supervisor no reporta en otra región" || fallo "sup otra región: $r"
r=$(AS supx "update public.pa_aus set mot='x', k='AI' where id=$RE returning id"); [ -z "$r" ] && ok "supervisor con «ver» en la región 1 no modifica" || fallo "supx: $r"
[ "$(AS supx "select count(*) from public.pa_aus where region='1'")" -gt 0 ] && ok "supervisor con «ver» sí consulta esa región"
# lectura por rol
NT=$(Q -c "select count(*) from public.pa_aus")
[ "$(AS vis "select count(*) from public.pa_aus")" = "$NT" ] && [ "$(AS admin "select count(*) from public.pa_aus")" = "$NT" ] && ok "RR. HH. (visualizador) y admin ven todo ($NT)"
r=$(AS vis "update public.pa_aus set k='AI', mot='x' where id=$RE returning id"); [ -z "$r" ] && ok "el visualizador (RR. HH.) solo consulta" || fallo "vis: $r"
r=$(ins vis "$A,'1','b11','E','2026-12-07','2026-12-07','d',null,false,'x','rep'" "id"); [[ "$r" == ERR* ]] && ok "el visualizador no reporta" || fallo "vis ins: $r"
[ "$(AS suc21 "select count(*) from public.pa_aus")" = 0 ] && ok "otra sucursal no ve nada de la sucursal b11"
for u in com1 analista gerencia inv_todo sinperfil; do [ "$(AS $u "select count(*) from public.pa_aus")" = 0 ] || fallo "$u ve ausencias"; done; ok "comodín, analista, gerencia, inventarios y usuarios sin perfil no ven nada"
r=$(ins com1 "$A,'1','b11','E','2026-12-07','2026-12-07','d',null,false,'x','rep'" "id"); [[ "$r" == ERR* ]] && ok "el comodín no reporta" || fallo "com: $r"
# correos
r=$(AS sup1 "insert into public.pa_aus_cfg (region,para,cc,suc) values ('1','rrhh@ejemplo.com','sup@ejemplo.com','{\"1\":\"s1@ejemplo.com\"}') returning actualizado_por"); [ "$r" = "sup1" ] && ok "el supervisor define los correos de su región"
r=$(AS sup1 "insert into public.pa_aus_cfg (region,para) values ('2','x@ejemplo.com')"); [[ "$r" == ERR* ]] && ok "no define correos de otra región" || fallo "cfg r2: $r"
r=$(AS suc11 "update public.pa_aus_cfg set para='yo@ejemplo.com' returning para"); [ -z "$r" ] && [ "$(AS suc11 "select para from public.pa_aus_cfg")" = "rrhh@ejemplo.com" ] && ok "la sucursal lee los correos de su región pero no los cambia" || fallo "suc cfg: $r"
r=$(AS admin "delete from public.pa_aus where id=$RE"); [[ "$r" == ERR* ]] && ok "ni el admin puede borrar" || fallo "delete: $r"
# reversión sin pérdida
NA=$(Q -c "select count(*) from public.pa_aus"); NF=$(Q -c "select count(*) from public.pa_aus_foto")
Q -f supabase/propuestas/ausencias/reversion_ausencias.sql >/dev/null 2>&1
[ "$(Q -c "select count(*) from pg_class where relname in ('pa_aus','pa_aus_foto','pa_aus_cfg')")" = 0 ] && ok "la reversión quita las tablas"
[ "$(Q -c "select count(*) from public.$(Q -c "select relname from pg_class where relname like 'pa_aus_respaldo_%'")")" = "$NA" ] && [ "$(Q -c "select count(*) from public.$(Q -c "select relname from pg_class where relname like 'pa_aus_foto_respaldo_%'")")" = "$NF" ] && ok "los respaldos conservan $NA reportes y $NF fotos"
[ "$(Q -c "select count(*) from public.pa_vac_col")" = 4 ] && ok "el personal de Vacaciones STG sigue intacto"
Q -f supabase/auto/ausencias_stg.sql >/dev/null 2>&1 && ok "se puede volver a aplicar después de revertir"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "pa_docs intacta al final"
echo "PRUEBAS AUSENCIAS SQL OK ($N)"
