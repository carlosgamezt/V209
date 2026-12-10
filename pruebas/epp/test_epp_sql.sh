#!/usr/bin/env bash
# Prueba LOCAL (SIMULADA) de supabase/auto/epp_solicitudes.sql sobre la réplica con las políticas reales de pa_docs y sus ayudantes.
# Comprueba: idempotencia, alcance por rol (RLS), flujo de estados por rol, sellos del servidor, sin borrado y reversión sin pérdida.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/epp-pg-$$; PORT=$((58100 + RANDOM % 200)); R=pruebas/egress/rls_real
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X -At "$@"; }
N=0; ok() { N=$((N+1)); echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
uid() { Q -c "select uid from public.zz_u where u = '$1'"; }
# AS usuario sql → ejecuta como ese usuario autenticado; devuelve salida o «ERR: …»
AS() { local u=$1; shift; local id; id=$(uid "$u"); { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X -At -c "set role authenticated" -c "select set_config('request.jwt.claim.sub','$id',false)" -c "$*" 2>&1 || true; } | sed 1d | sed 's/^psql:.*ERROR:  /ERR: /' ; }
Q -f $R/01_esquema_y_ayudantes.sql >/dev/null; Q -f $R/02_politicas_reales_pa_docs.sql >/dev/null; Q -f $R/03_datos.sql >/dev/null 2>&1
Q -c "create role service_role nologin bypassrls" >/dev/null
H0=$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")
Q -f supabase/auto/epp_solicitudes.sql >/dev/null 2>&1 && Q -f supabase/auto/epp_solicitudes.sql >/dev/null 2>&1 && ok "epp_solicitudes.sql se aplica dos veces sin error (idempotente)"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "no modifica pa_docs"
[ "$(Q -c "select count(*) from pg_policies where tablename = 'pa_docs'")" = 8 ] && ok "las 8 políticas de pa_docs siguen iguales"
[ "$(Q -c "select prosecdef from pg_proc where proname = 'pa_epp_guard'")" = f ] && ok "el disparador es SECURITY INVOKER"
[ "$(Q -c "select relrowsecurity from pg_class where relname = 'pa_epp'")" = t ] && ok "RLS activa en pa_epp"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name = 'pa_epp' and grantee = 'anon'")" = 0 ] && ok "anon sin privilegios"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name = 'pa_epp' and grantee = 'authenticated' and privilege_type = 'DELETE'")" = 0 ] && ok "nadie puede borrar (sin DELETE)"
L='[{"c":"1102","n":"José","p":"AUXILIAR DE BODEGA","pr":"GUANTES","t":"M","q":2},{"c":"1102","n":"José","p":"AUXILIAR DE BODEGA","pr":"BOTAS","t":"41","q":1}]'
r=$(AS suc11 "insert into public.pa_epp (region,branch,suc_cod,estado,lineas,creado_por,aprobado_por) values ('1','b11','151','rec','$L','otro','x') returning id||'|'||estado||'|'||creado_por||'|'||coalesce(aprobado_por,'-')")
[ "$r" = "1|por|suc11|-" ] && ok "la sucursal crea su solicitud; el servidor fuerza estado «por aprobar», autor y sellos ($r)" || fallo "insert sucursal: $r"
r=$(AS suc11 "insert into public.pa_epp (region,branch,lineas) values ('2','b21','$L')"); [[ "$r" == ERR* ]] && ok "la sucursal no puede pedir a nombre de otra sucursal" || fallo "insert ajeno: $r"
r=$(AS suc11 "insert into public.pa_epp (region,branch,lineas) values ('1','b11','[{\"c\":\"1\",\"pr\":\"GUANTES\",\"q\":0}]')"); [[ "$r" == ERR* ]] && ok "rechaza cantidades fuera de 1–99" || fallo "q=0: $r"
r=$(AS suc11 "insert into public.pa_epp (region,branch,lineas) values ('1','b11','[]')"); [[ "$r" == ERR* ]] && ok "rechaza una solicitud sin equipo" || fallo "vacía: $r"
AS suc21 "insert into public.pa_epp (region,branch,lineas) values ('2','b21','$L')" >/dev/null
AS vis "select 1" >/dev/null
[ "$(AS suc11 "select count(*) from public.pa_epp")" = 1 ] && ok "sucursal 1 ve solo lo suyo (1 de 2)"
[ "$(AS suc21 "select count(*) from public.pa_epp where branch = 'b11'")" = 0 ] && ok "sucursal 2 no ve la solicitud de sucursal 1"
[ "$(AS sup1 "select string_agg(branch, ',') from public.pa_epp")" = b11 ] && ok "supervisor región 1 ve solo su región"
[ "$(AS supx "select count(*) from public.pa_epp")" = 2 ] && ok "supervisor región 2 con «ver» en región 1 ve ambas"
[ "$(AS admin "select count(*) from public.pa_epp")" = 2 ] && [ "$(AS vis "select count(*) from public.pa_epp")" = 2 ] && ok "admin y visualizador ven todo"
for u in com1 analista gerencia inv_todo sinperfil; do [ "$(AS $u "select count(*) from public.pa_epp")" = 0 ] || fallo "$u ve solicitudes"; done; ok "comodín, analista, gerencia, inventarios y usuarios sin perfil no ven nada"
r=$(AS vis "update public.pa_epp set estado='apr' where id=1 returning id"); [ -z "$r" ] && ok "visualizador no puede modificar (0 filas)" || fallo "vis update: $r"
r=$(AS supx "update public.pa_epp set estado='apr' where id=1 returning id"); [ -z "$r" ] && ok "supervisor en modo «ver» de otra región no puede aprobar" || fallo "supx: $r"
r=$(AS suc11 "update public.pa_epp set estado='apr' where id=1"); [[ "$r" == ERR* ]] && ok "la sucursal no puede aprobar su propia solicitud" || fallo "suc aprueba: $r"
r=$(AS suc11 "update public.pa_epp set lineas='[{\"c\":\"1102\",\"n\":\"José\",\"pr\":\"GUANTES\",\"t\":\"L\",\"q\":3}]', region='2', branch='b21' where id=1 returning region||branch||(lineas->0->>'t')"); [ "$r" = "1b11L" ] && ok "por aprobar, la sucursal puede corregir el equipo, pero no cambiar sucursal ni región ($r)" || fallo "edición: $r"
r=$(AS sup1 "update public.pa_epp set estado='rch' where id=1"); [[ "$r" == ERR* ]] && ok "rechazar exige motivo" || fallo "rch sin motivo: $r"
r=$(AS sup1 "update public.pa_epp set estado='apr', atiende='Roberto Carlos', aprobado_por='otro' where id=1 returning estado||'|'||aprobado_por||'|'||atiende||'|'||(aprobado_at is not null)"); [ "$r" = "apr|sup1|Roberto Carlos|true" ] && ok "el supervisor aprueba; quién y cuándo los pone el servidor ($r)" || fallo "aprobar: $r"
r=$(AS sup1 "update public.pa_epp set lineas='[{\"c\":\"1\",\"pr\":\"CASCO ROJO\",\"q\":9}]' where id=1"); [[ "$r" == ERR* ]] && ok "aprobada, ya no se cambia el equipo" || fallo "cambio tras aprobar: $r"
r=$(AS suc11 "update public.pa_epp set estado='env' where id=1"); [[ "$r" == ERR* ]] && ok "la sucursal no puede marcar enviado" || fallo "suc env: $r"
r=$(AS suc11 "update public.pa_epp set estado='rec' where id=1"); [[ "$r" == ERR* ]] && ok "no se puede saltar de «por enviar» a «recibida»" || fallo "salto: $r"
r=$(AS sup1 "update public.pa_epp set estado='env' where id=1 returning estado||'|'||enviado_por"); [ "$r" = "env|sup1" ] && ok "supervisor marca enviado" || fallo "env: $r"
r=$(AS suc11 "update public.pa_epp set estado='rec', atiende='yo' where id=1 returning estado||'|'||recibido_por||'|'||atiende"); [ "$r" = "rec|suc11|Roberto Carlos" ] && ok "la sucursal confirma recibido (no puede cambiar quién atiende)" || fallo "rec: $r"
r=$(AS admin "update public.pa_epp set estado='env' where id=1"); [[ "$r" == ERR* ]] && ok "una solicitud recibida queda cerrada (ni el admin la reabre)" || fallo "cerrada: $r"
r=$(AS admin "delete from public.pa_epp where id=1"); [[ "$r" == ERR* ]] && ok "ni el admin puede borrar" || fallo "delete: $r"
r=$(AS supx "update public.pa_epp set estado='rch', motivo='Ya se entregó' where branch='b21' returning estado||'|'||motivo"); [ "$r" = "rch|Ya se entregó" ] && ok "supervisor de la región 2 rechaza con motivo" || fallo "rch: $r"

# reversión sin pérdida
Q -f supabase/propuestas/epp/reversion_epp.sql >/dev/null 2>&1
[ "$(Q -c "select count(*) from pg_class where relname = 'pa_epp'")" = 0 ] && [ "$(Q -c "select count(*) from pg_class where relname like 'pa_epp_respaldo_%'")" = 1 ] && ok "la reversión quita la tabla y deja el respaldo"
T=$(Q -c "select relname from pg_class where relname like 'pa_epp_respaldo_%'"); [ "$(Q -c "select count(*) from public.$T")" = 2 ] && [ "$(AS admin "select count(*) from public.$T" | head -1)" != 2 ] && ok "el respaldo conserva las 2 solicitudes y la app no puede leerlo"
Q -f supabase/auto/epp_solicitudes.sql >/dev/null 2>&1 && ok "se puede volver a aplicar después de revertir"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "pa_docs intacta al final"
echo "PRUEBAS EPP SQL OK ($N)"
