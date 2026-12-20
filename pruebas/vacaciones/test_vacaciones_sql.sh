#!/usr/bin/env bash
# Prueba LOCAL (SIMULADA) de supabase/auto/vacaciones_stg.sql sobre la réplica con las políticas reales de pa_docs y sus ayudantes.
# Comprueba: idempotencia, alcance por rol (RLS), flujo propuesta → programada → confirmada, choques de comodines, sin borrado y reversión sin pérdida.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/vac-pg-$$; PORT=$((58300 + RANDOM % 200)); R=pruebas/egress/rls_real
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
H0=$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")
Q -f supabase/auto/vacaciones_stg.sql >/dev/null 2>&1 && Q -f supabase/auto/vacaciones_stg.sql >/dev/null 2>&1 && ok "vacaciones_stg.sql se aplica dos veces sin error (idempotente)"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "no modifica pa_docs"
[ "$(Q -c "select count(*) from pg_policies where tablename = 'pa_docs'")" = 8 ] && ok "las 8 políticas de pa_docs siguen iguales"
[ "$(Q -c "select count(*) from pg_proc where proname in ('pa_vac_guard','pa_vac_col_guard') and not prosecdef")" = 2 ] && ok "los dos disparadores son SECURITY INVOKER"
[ "$(Q -c "select count(*) from pg_class where relname in ('pa_vac','pa_vac_col') and relrowsecurity")" = 2 ] && ok "RLS activa en las dos tablas"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name in ('pa_vac','pa_vac_col') and grantee = 'anon'")" = 0 ] && ok "anon sin privilegios"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name in ('pa_vac','pa_vac_col') and grantee = 'authenticated' and privilege_type = 'DELETE'")" = 0 ] && ok "nadie puede borrar (sin DELETE)"
# personal
r=$(AS sup1 "insert into public.pa_vac_col (region,branch,suc_cod,codigo,nombre,puesto,ingreso,comodin,creado_por) values ('1','b11','1','A1','Ana Uno','AUXILIAR DE BODEGA','2020-07-06',false,'otro'),('1','b11','1','B1','Beto Dos','ENCARGADO FACTURADOR','2016-01-27',false,null),('1','b11','1','C1','Rudy Ajú','COMODÍN','2024-09-01',true,null),('1','b12','1','D1','Kevin Sis','COMODÍN','2024-04-10',true,null) returning creado_por" | sort -u)
[ "$r" = "sup1" ] && ok "el supervisor carga personal de su región; el autor lo pone el servidor"
r=$(AS sup1 "insert into public.pa_vac_col (region,branch,codigo,nombre) values ('2','b21','X','Otra Región')"); [[ "$r" == ERR* ]] && ok "el supervisor no carga personal de otra región" || fallo "sup1 región 2: $r"
r=$(AS supx "insert into public.pa_vac_col (region,branch,codigo,nombre,ingreso) values ('2','b21','E2','Eva Región Dos','2019-03-01') returning id"); [ -n "$r" ] && [[ "$r" != ERR* ]] && ok "el supervisor de la región 2 carga su personal"
r=$(AS suc11 "insert into public.pa_vac_col (region,branch,codigo,nombre) values ('1','b11','Z','Sucursal Intenta')"); [[ "$r" == ERR* ]] && ok "la sucursal no puede cargar personal" || fallo "suc11 col: $r"
r=$(AS sup1 "insert into public.pa_vac_col (region,branch,codigo,nombre) values ('1','b11','A1','Duplicado')"); [[ "$r" == ERR* ]] && ok "no se repite el código dentro de la región" || fallo "dup: $r"
id() { Q -c "select id from public.pa_vac_col where codigo = '$1'"; }; A=$(id A1); B=$(id B1); C=$(id C1); Dd=$(id D1); E=$(id E2)
[ "$(AS suc11 "select count(*) from public.pa_vac_col")" = 4 ] && ok "la sucursal ve su personal y los comodines de su región (4)" || fallo "suc11 ve personal"
[ "$(AS suc21 "select count(*) from public.pa_vac_col")" = 1 ] && ok "sucursal 2 solo ve su personal"
[ "$(AS com1 "select count(*) from public.pa_vac_col")" = 4 ] && ok "el comodín ve su región (solo lectura)"
[ "$(AS vis "select count(*) from public.pa_vac_col")" = 5 ] && [ "$(AS admin "select count(*) from public.pa_vac_col")" = 5 ] && ok "admin y visualizador ven todo"
for u in analista gerencia inv_todo sinperfil; do [ "$(AS $u "select count(*) from public.pa_vac_col")" = 0 ] || fallo "$u ve personal"; done; ok "analista, gerencia, inventarios y usuarios sin perfil no ven nada"
r=$(AS com1 "update public.pa_vac_col set nombre='X' where id=$A returning id"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "el comodín no modifica personal"
# flujo
r=$(AS suc11 "insert into public.pa_vac (col_id,region,branch,anio,estado,ini,fin,goce,cobro,cubre_com) values ($A,'9','x',2027,'con','2027-07-01','2027-07-17',15,0,$C) returning estado||'|'||coalesce(cubre_com::text,'-')||'|'||region||branch||'|'||creado_por")
[ "$r" = "prp|-|1b11|suc11" ] && ok "la sucursal solo PROPONE: estado prp, sin comodín, región y sucursal del colaborador ($r)" || fallo "propuesta: $r"
r=$(AS suc11 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro) values ($E,'2','b21',2027,'2027-03-01','2027-03-17',15,0)"); [[ "$r" == ERR* ]] && ok "la sucursal no programa personal de otra sucursal" || fallo "ajeno: $r"
r=$(AS suc11 "update public.pa_vac set ini='2027-07-05', fin='2027-07-21' where col_id=$A returning ini"); [ "$r" = "2027-07-05" ] && ok "mientras está propuesta, la sucursal puede corregir fechas"
VA=$(Q -c "select id from public.pa_vac where col_id=$A")
r=$(AS sup1 "update public.pa_vac set estado='pro', cubre_com=$C, cubre='lo que sea' where id=$VA returning estado||'|'||cubre"); [ "$r" = "pro|Comodín · Rudy Ajú" ] && ok "el supervisor programa y asigna comodín; el nombre lo pone el servidor ($r)" || fallo "programar: $r"
r=$(AS suc11 "update public.pa_vac set ini='2027-08-01', fin='2027-08-17' where id=$VA"); [[ "$r" == ERR* ]] && ok "ya programada, la sucursal no la cambia" || fallo "suc cambia: $r"
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro,cubre_com) values ($B,'1','b11',2027,'2027-07-15','2027-07-31',15,0,$C)"); [[ "$r" == *"ya cubre"* ]] && ok "CHOQUE: un comodín no puede cubrir dos lugares a la vez" || fallo "doble comodín: $r"
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro,cubre_com) values ($B,'1','b11',2027,'2027-07-15','2027-07-31',15,0,$Dd) returning cubre"); [ "$r" = "Comodín · Kevin Sis" ] && ok "con otro comodín libre sí se guarda"
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro,cubre_com) values ($E,'2','b21',2027,'2027-03-01','2027-03-17',15,0,$C)"); [[ "$r" == ERR* ]] && ok "un comodín no cubre fuera de su región" || fallo "comodín otra región: $r"
r=$(AS sup1 "update public.pa_vac set estado='con' where id=$VA"); [[ "$r" == ERR* ]] && ok "el supervisor no puede confirmar (solo RR. HH.)" || fallo "sup confirma: $r"
r=$(AS admin "update public.pa_vac set estado='con' where id=$VA returning estado||'|'||confirmado_por||'|'||(confirmado_at is not null)"); [ "$r" = "con|admin|true" ] && ok "RR. HH. (administrador) confirma; quién y cuándo los pone el servidor" || fallo "confirmar: $r"
r=$(AS sup1 "update public.pa_vac set ini='2027-07-06', fin='2027-07-22' where id=$VA returning estado||'|'||coalesce(confirmado_por,'-')"); [ "$r" = "pro|-" ] && ok "si el supervisor cambia una confirmada, vuelve a «programada» para que RR. HH. la revise" || fallo "reprogramar: $r"
# comodines y sus propias vacaciones
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro) values ($C,'1','b11',2027,'2027-07-10','2027-07-26',15,0)"); [[ "$r" == ERR* ]] && ok "CHOQUE: un comodín no sale de vacaciones mientras cubre a alguien" || fallo "com vac: $r"
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro) values ($C,'1','b11',2027,'2027-09-01','2027-09-17',15,0) returning estado"); [ "$r" = "pro" ] && ok "el comodín sale de vacaciones en fechas libres"
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro) values ($Dd,'1','b12',2027,'2027-09-10','2027-09-26',15,0)"); [[ "$r" == *"dos comodines"* ]] && ok "CHOQUE: dos comodines de la región no salen de vacaciones a la vez" || fallo "2 comodines: $r"
r=$(AS sup1 "update public.pa_vac set ini='2027-09-05', fin='2027-09-21', cubre_com=$C where col_id=$B"); [[ "$r" == *"de vacaciones"* ]] && ok "CHOQUE: no se asigna un comodín que está de vacaciones" || fallo "com en vac: $r"
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro) values ($A,'1','b11',2028,'2028-07-01','2028-07-17',14,0)"); [[ "$r" == ERR* ]] && ok "goce + cobro deben sumar 15" || fallo "15: $r"
r=$(AS sup1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro,cubre_com) values ($A,'1','b11',2028,'2028-07-01','2028-07-17',0,15,$C) returning coalesce(ini::text,'-')||coalesce(cubre_com::text,'-')"); [ "$r" = "--" ] && ok "cobro total: sin fechas ni comodín"
r=$(AS vis "update public.pa_vac set goce=1 where id=$VA returning id"); [ -z "$r" ] && ok "el visualizador no modifica (0 filas)" || fallo "vis: $r"
r=$(AS com1 "insert into public.pa_vac (col_id,region,branch,anio,ini,fin,goce,cobro) values ($A,'1','b11',2029,'2029-07-01','2029-07-17',15,0)"); [[ "$r" == ERR* ]] && ok "el comodín no programa" || fallo "com1: $r"
r=$(AS supx "update public.pa_vac set goce=10, cobro=5 where id=$VA returning id"); [ -z "$r" ] && ok "supervisor con «ver» en otra región no modifica" || fallo "supx: $r"
[ "$(AS suc21 "select count(*) from public.pa_vac")" = 0 ] && [ "$(AS suc11 "select count(*) from public.pa_vac")" = 4 ] && ok "cada sucursal ve solo sus programaciones"
r=$(AS admin "delete from public.pa_vac where id=$VA"); [[ "$r" == ERR* ]] && ok "ni el admin puede borrar" || fallo "delete: $r"
# reversión sin pérdida
NV=$(Q -c "select count(*) from public.pa_vac"); NC=$(Q -c "select count(*) from public.pa_vac_col")
Q -f supabase/propuestas/vacaciones/reversion_vacaciones.sql >/dev/null 2>&1
[ "$(Q -c "select count(*) from pg_class where relname in ('pa_vac','pa_vac_col')")" = 0 ] && ok "la reversión quita las tablas"
[ "$(Q -c "select count(*) from public.$(Q -c "select relname from pg_class where relname like 'pa_vac_respaldo_%'")")" = "$NV" ] && [ "$(Q -c "select count(*) from public.$(Q -c "select relname from pg_class where relname like 'pa_vac_col_respaldo_%'")")" = "$NC" ] && ok "los respaldos conservan $NC colaboradores y $NV programaciones"
Q -f supabase/auto/vacaciones_stg.sql >/dev/null 2>&1 && ok "se puede volver a aplicar después de revertir"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "pa_docs intacta al final"
echo "PRUEBAS VACACIONES SQL OK ($N)"
