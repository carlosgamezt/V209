#!/usr/bin/env bash
# Prueba LOCAL (SIMULADA) de supabase/propuestas/horas_extras/horas_extras.sql sobre la réplica con las políticas reales de pa_docs.
# Comprueba: idempotencia, GRANT, alcance por rol (RLS), cálculo de horas, flujo sucursal → supervisor → Operaciones, sin borrado y reversión.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/he-pg-$$; PORT=$((58500 + RANDOM % 200)); R=pruebas/egress/rls_real; S=supabase/propuestas/horas_extras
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
Q -f supabase/auto/ausencias_stg.sql >/dev/null 2>&1
# visualizador revisor (vis) y visualizador común (vis2)
Q -c "insert into public.zz_u values ('vis2','00000000-0000-0000-0000-0000000000c1'); insert into public.pa_profiles (auth_id,user_id,role) values ('00000000-0000-0000-0000-0000000000c1','vis2','visualizador')"
H0=$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")
Q -f $S/horas_extras.sql >/dev/null 2>&1 && Q -f $S/horas_extras.sql >/dev/null 2>&1 && ok "horas_extras.sql se aplica dos veces sin error (idempotente)"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "no modifica pa_docs"
[ "$(Q -c "select count(*) from pg_policies where tablename = 'pa_docs'")" = 8 ] && ok "las 8 políticas de pa_docs siguen iguales"
[ "$(Q -c "select count(*) from pg_proc where (proname like 'he\_%' or proname like 'pa\_mov%' or proname like 'pa\_suc%') and prosecdef")" = 0 ] && ok "todas las funciones nuevas son SECURITY INVOKER"
[ "$(Q -c "select count(*) from pg_class where relname in ('he_categorias','he_revisores','he_periodos','he_dias','he_consolidado','pa_suc_pref','pa_mov','he_almuerzo') and relrowsecurity")" = 8 ] && ok "RLS activa en las 8 tablas"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where (table_name like 'he\_%' or table_name in ('pa_mov','pa_suc_pref')) and grantee in ('anon','PUBLIC')")" = 0 ] && ok "anon sin privilegios"
[ "$(Q -c "select count(distinct table_name) from information_schema.role_table_grants where table_name in ('he_categorias','he_revisores','he_periodos','he_dias','he_consolidado','he_resumen','he_dias_v') and grantee = 'authenticated' and privilege_type = 'SELECT'")" = 7 ] && ok "GRANT de lectura explícito en las 7 (tablas y vistas)"
[ "$(Q -c "select count(*) from information_schema.role_table_grants where table_name like 'he\_%' and grantee = 'authenticated' and privilege_type = 'DELETE'")" = 1 ] && ok "solo he_dias admite borrar (y solo en borrador)"
[ "$(Q -c "select count(*) from pg_class where relname in ('he_resumen','he_dias_v') and reloptions::text = '{security_invoker=true}'")" = 2 ] && ok "las vistas he_resumen y he_dias_v son security_invoker"
[ "$(Q -c "select count(*) from public.he_categorias")" = 8 ] && ok "8 categorías cargadas"
# personal
AS sup1 "insert into public.pa_vac_col (region,branch,suc_cod,codigo,nombre,puesto) values ('1','b11','1','A1','Ana Uno','PILOTO'),('1','b11','1','B1','Beto Dos','AUXILIAR'),('1','b12','2','C1','Caro Tres','AUXILIAR')" >/dev/null
AS supx "insert into public.pa_vac_col (region,branch,codigo,nombre) values ('2','b21','E2','Eva Dos')" >/dev/null
cid() { Q -c "select id from public.pa_vac_col where codigo = '$1'"; }; A=$(cid A1); B=$(cid B1); C=$(cid C1); E=$(cid E2)
# periodo
r=$(AS suc11 "insert into public.he_periodos (region,branch,anio,mes,estado) values ('1','b11',2026,11,'aprobado') returning estado||'|'||creado_por"); [ "$r" = "borrador|suc11" ] && ok "la sucursal abre su mes; siempre empieza en borrador ($r)" || fallo "periodo: $r"
r=$(AS suc11 "insert into public.he_periodos (region,branch,anio,mes) values ('1','b12',2026,11)"); [[ "$r" == ERR* ]] && ok "la sucursal no abre el mes de otra sucursal" || fallo "otra suc: $r"
AS sup1 "insert into public.he_periodos (region,branch,anio,mes) values ('1','b12',2026,11)" >/dev/null
P=$(Q -c "select id from public.he_periodos where branch='b11'"); P2=$(Q -c "select id from public.he_periodos where branch='b12'")
# días y cálculo
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,mad_desde,mad_hasta,alm_desde,alm_hasta,noc_desde,noc_hasta,categorias) values ($P,'9','x',$A,'zz','zz','2026-11-02','05:00','07:00','13:00','13:30','18:00','21:00','{1,2}') returning horas||'|'||h_mad||'|'||region||branch||'|'||codigo||'|'||nombre||'|'||cardinality(categorias)")
[ "$r" = "5.50|2.00|1b11|A1|Ana Uno|0" ] && ok "horas calculadas en el servidor (2 + 0.5 + 3 = 5.5); región, código y nombre del servidor; la sucursal no pone categorías ($r)" || fallo "día: $r"
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,noc_desde,noc_hasta) values ($P,'1','b11',$A,'x','xx','2026-11-03','22:00','24:00') returning horas"); [ "$r" = "2.00" ] && ok "«hasta 24:00» se acepta (cruza medianoche en dos días)" || fallo "24: $r"
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,noc_desde,noc_hasta) values ($P,'1','b11',$A,'x','xx','2026-11-04','22:00','01:00')"); [[ "$r" == *"Hasta debe ser mayor"* ]] && ok "rechaza hasta menor que desde" || fallo "hasta<desde: $r"
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,alm_desde) values ($P,'1','b11',$A,'x','xx','2026-11-05','13:00')"); [[ "$r" == *"desde y hasta"* ]] && ok "rechaza un tramo incompleto" || fallo "incompleto: $r"
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,alm_desde,alm_hasta) values ($P,'1','b11',$A,'x','xx','2026-10-31','13:00','13:30')"); [[ "$r" == *"mes del periodo"* ]] && ok "rechaza una fecha fuera del mes" || fallo "fecha: $r"
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,alm_desde,alm_hasta) values ($P,'1','b11',$E,'x','xx','2026-11-06','13:00','13:30')"); [[ "$r" == ERR* ]] && ok "no registra a un colaborador de otra región" || fallo "col otra región: $r"
AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,alm_desde,alm_hasta) values ($P,'1','b11',$B,'x','xx','2026-11-02','13:00','13:30'),($P,'1','b11',$B,'x','xx','2026-11-09','13:00','13:30')" >/dev/null
r=$(AS suc11 "delete from public.he_dias where periodo_id=$P and col_id=$B and fecha='2026-11-09' returning id"); [ -n "$r" ] && [[ "$r" != ERR* ]] && ok "en borrador la sucursal puede borrar un día"
[ "$(AS suc21 "select count(*) from public.he_dias")" = 0 ] && [ "$(AS suc21 "select count(*) from public.he_periodos")" = 0 ] && ok "otra sucursal no ve nada"
[ "$(AS vis2 "select count(*) from public.he_dias")" = 3 ] && [ "$(AS admin "select count(*) from public.he_dias")" = 3 ] && ok "admin y visualizador leen todo"
r=$(AS vis2 "update public.he_dias set categorias='{1}' returning id"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "el visualizador no modifica días"
for u in analista gerencia com1 inv_todo sinperfil; do [ "$(AS $u "select count(*) from public.he_dias")" = 0 ] || fallo "$u ve días"; done; ok "analista, gerencia, comodín, inventarios y sin perfil no ven horas extras"
r=$(AS sup1 "update public.he_dias set categorias='{1}' where periodo_id=$P"); [[ "$r" == *"mes enviado"* ]] && ok "el supervisor no marca categorías antes de que la sucursal envíe" || fallo "sup antes: $r"
# enviar
r=$(AS suc11 "update public.he_periodos set estado='aprobado' where id=$P"); [[ "$r" == ERR* ]] && ok "la sucursal no puede aprobarse" || fallo "suc aprueba: $r"
r=$(AS suc11 "update public.he_periodos set estado='enviado' where id=$P returning estado||'|'||enviado_por||'|'||(enviado_at is not null)"); [ "$r" = "enviado|suc11|true" ] && ok "la sucursal envía; quién y cuándo los pone el servidor" || fallo "enviar: $r"
r=$(AS suc11 "update public.he_dias set alm_hasta='14:00' where periodo_id=$P"); [[ "$r" == *"ya fue enviado"* ]] && ok "enviado, la sucursal ya no edita" || fallo "edita enviado: $r"
r=$(AS suc11 "delete from public.he_dias where periodo_id=$P returning id"); [ -z "$r" ] && ok "enviado, no se borra nada (0 filas)" || fallo "borra enviado: $r"
# supervisor
r=$(AS sup1 "update public.he_dias set categorias='{2,1,1}', alm_hasta='15:00', justificacion='x' where periodo_id=$P and fecha='2026-11-02' and codigo='A1' returning array_to_string(categorias,'')||'|'||horas||'|'||coalesce(justificacion,'-')"); [ "$r" = "12|5.50|-" ] && ok "el supervisor marca categorías (sin repetir, en orden) y no cambia horas ni justificación ($r)" || fallo "sup cat: $r"
r=$(AS sup1 "update public.he_dias set categorias='{9}' where periodo_id=$P and codigo='A1' and fecha='2026-11-03'"); [[ "$r" == *"no válida"* ]] && ok "rechaza categorías fuera del catálogo" || fallo "cat 9: $r"
r=$(AS sup1 "update public.he_dias set categorias='{7}' where periodo_id=$P and codigo='A1' and fecha='2026-11-03' returning 1"); [ "$r" = 1 ] && ok "«Faltó todo el día» también se marca"
r=$(AS sup1 "select h_reportadas||'|'||h_descontadas||'|'||h_autorizadas||'|'||factor from public.he_resumen where periodo_id=$P and codigo='A1'"); [ "$r" = "7.50|1.5|6.00|0.8000" ] && ok "resumen: 3 códigos × 0.5 = 1.5 descontadas, 6 autorizadas, factor 0.80 ($r)" || fallo "resumen: $r"
r=$(AS sup1 "update public.he_dias set categorias='{1,2,3,4,5,6,7,8}' where periodo_id=$P and codigo='B1' returning 1"); r=$(AS sup1 "select h_descontadas||'|'||h_autorizadas from public.he_resumen where periodo_id=$P and codigo='B1'"); [ "$r" = "0.50|0.00" ] && ok "lo descontado nunca pasa de lo reportado ($r)" || fallo "tope: $r"
r=$(AS sup1 "update public.he_periodos set estado='devuelto' where id=$P"); [[ "$r" == *"nota"* ]] && ok "devolver necesita nota" || fallo "devolver sin nota: $r"
r=$(AS sup1 "update public.he_periodos set estado='devuelto', nota_super='Falta justificar' where id=$P returning estado"); [ "$r" = "devuelto" ] && ok "el supervisor devuelve con nota"
r=$(AS suc11 "update public.he_dias set justificacion='Descarga' where periodo_id=$P and codigo='A1' and fecha='2026-11-02' returning justificacion||'|'||array_to_string(categorias,'')"); [ "$r" = "Descarga|12" ] && ok "devuelto, la sucursal corrige y no toca las categorías ($r)" || fallo "corrige: $r"
AS suc11 "update public.he_periodos set estado='enviado' where id=$P" >/dev/null
r=$(AS supx "update public.he_periodos set estado='aprobado' where id=$P returning 1"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "un supervisor con región 1 solo en «ver» no aprueba"
r=$(AS sup1 "update public.he_periodos set estado='aprobado' where id=$P returning estado||'|'||aprobado_por"); [ "$r" = "aprobado|sup1" ] && ok "el supervisor aprueba ($r)"
# consolidado
AS sup1 "insert into public.he_consolidado (region,anio,mes,sup_at) values ('1',2026,11,now())" >/dev/null
K=$(Q -c "select id from public.he_consolidado"); [ "$(Q -c "select coalesce(sup_por,'-') from public.he_consolidado")" = "-" ] && ok "al crear el consolidado nadie queda marcado"
r=$(AS sup1 "update public.he_consolidado set sup_at=now() where id=$K"); [[ "$r" == *"Faltan 1"* ]] && ok "el supervisor no marca revisado si falta aprobar una sucursal" || fallo "faltan: $r"
r=$(AS vis "update public.he_consolidado set ops_at=now() where id=$K"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "Operaciones sin estar en revisores no puede marcar"
Q -c "insert into public.he_revisores (user_id,nombre) values ('vis','Revisora')" >/dev/null
r=$(AS vis "update public.he_consolidado set ops_at=now() where id=$K"); [[ "$r" == *"Primero revisa el supervisor"* ]] && ok "Operaciones no marca antes que el supervisor" || fallo "ops antes: $r"
AS sup1 "update public.he_periodos set estado='enviado' where id=$P2" >/dev/null 2>&1 || true
Q -c "update public.he_periodos set estado='aprobado' where id=$P2" >/dev/null
r=$(AS sup1 "update public.he_consolidado set sup_at=now(), sup_por='otro' where id=$K returning sup_por"); [ "$r" = "sup1" ] && ok "con todo aprobado el supervisor marca revisado; el nombre lo pone el servidor"
r=$(AS sup1 "update public.he_periodos set estado='en_revision' where id=$P"); [[ "$r" == *"no se reabre"* ]] && ok "revisado el consolidado, ya no se reabre una sucursal" || fallo "reabrir: $r"
r=$(AS vis2 "update public.he_consolidado set ops_at=now() where id=$K returning 1"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "un visualizador que no es revisor no marca"
r=$(AS sup1 "update public.he_consolidado set ops_at=now() where id=$K"); [[ "$r" == *"Solo Operaciones"* ]] && ok "el supervisor no marca el paso de Operaciones" || fallo "sup ops: $r"
r=$(AS vis "update public.he_consolidado set ops_at=now() where id=$K returning ops_por||'|'||sup_por"); [ "$r" = "vis|sup1" ] && ok "Operaciones (visualizador revisor) marca revisado ($r)" || fallo "ops: $r"
r=$(AS sup1 "update public.he_consolidado set sup_at=null where id=$K"); [[ "$r" == *"Operaciones ya revisó"* ]] && ok "ya revisado por Operaciones, el supervisor no lo desmarca" || fallo "desmarcar: $r"
r=$(AS vis "insert into public.he_revisores (user_id) values ('vis2')"); [[ "$r" == ERR* ]] && ok "solo el administrador agrega revisores" || fallo "rev: $r"
r=$(AS sup1 "update public.he_categorias set descripcion='x' returning 1"); [ -z "$r" ] && ok "solo el administrador cambia el catálogo"
# diciembre programado
AS suc11 "insert into public.he_periodos (region,branch,anio,mes) values ('1','b11',2026,12)" >/dev/null; PD=$(Q -c "select id from public.he_periodos where mes=12")
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,alm_desde,alm_hasta) values ($PD,'1','b11',$A,'x','xx','2026-12-20','13:00','13:30'),($PD,'1','b11',$A,'x','xx','2026-12-21','13:00','13:30') returning programado" | tr '\n' ,); [ "$r" = "f,t," ] && ok "diciembre: del 21 en adelante queda «programado» (lo pone el servidor)" || fallo "dic: $r"
# almuerzo automático + ausencias (enero 2027: 1 ene asueto)
AS suc11 "insert into public.he_periodos (region,branch,anio,mes) values ('1','b11',2027,1)" >/dev/null; PJ=$(Q -c "select id from public.he_periodos where anio=2027 and mes=1")
Q -c "update public.pa_vac_col set ingreso='2027-01-18' where codigo='B1'" >/dev/null
r=$(AS sup1 "select public.he_llenar_almuerzo($PJ)"); [[ "$r" == ERR* ]] && ok "el supervisor no llena almuerzos (lo hace la sucursal)" || fallo "sup llena: $r"
r=$(AS suc11 "select public.he_llenar_almuerzo($PJ)"); [ "$r" = 30 ] && ok "almuerzo automático: 20 días hábiles de enero (sin el 1, asueto) + 10 desde el ingreso del 18 = $r filas" || fallo "llenar: $r"
r=$(AS suc11 "select public.he_llenar_almuerzo($PJ)"); [ "$r" = 0 ] && ok "volver a llenar no duplica (0)"
[ "$(AS suc11 "select count(*) from public.he_dias where periodo_id=$PJ and extract(isodow from fecha) in (6,7)")" = 0 ] && ok "sin sábados ni domingos"
[ "$(AS suc11 "select count(*) from public.he_dias where periodo_id=$PJ and codigo='C1'")" = 0 ] && ok "solo colaboradores de su sucursal (no los de b12)"
[ "$(AS suc11 "select distinct alm_desde||'-'||alm_hasta||'-'||horas from public.he_dias where periodo_id=$PJ")" = "13:00:00-13:30:00-0.50" ] && ok "cada día queda 13:00–13:30 = 0.5 h"
[ "$(Q -c "select he_asueto('2027-03-25')||'|'||he_asueto('2027-03-26')")" = "Jueves Santo|Viernes Santo" ] && ok "Semana Santa calculada (2027: 25 y 26 de marzo)"
Q -c "insert into public.pa_aus (col_id,region,branch,codigo,nombre,k,ini,fin,t,j,estado) values ($A,'1','b11','A1','Ana Uno','P','2027-01-05','2027-01-05','d','Cita médica','aut'),($A,'1','b11','A1','Ana Uno','AI','2027-01-07','2027-01-07','d',null,'rep'),($A,'1','b11','A1','Ana Uno','E','2027-01-08','2027-01-08','m','Dolor de cabeza','rep'),($A,'1','b11','A1','Ana Uno','P','2027-01-11','2027-01-11','d','Rechazado','rch')" >/dev/null
Q -c "insert into public.pa_vac (col_id,region,branch,anio,estado,ini,fin,goce,cobro) values ($A,'1','b11',2027,'con','2027-01-25','2027-01-29',5,10)" >/dev/null 2>&1 || Q -c "alter table public.pa_vac disable trigger user; insert into public.pa_vac (col_id,region,branch,anio,estado,ini,fin,goce,cobro) values ($A,'1','b11',2027,'con','2027-01-25','2027-01-29',5,10); alter table public.pa_vac enable trigger user" >/dev/null
r=$(AS suc11 "select string_agg(extract(day from fecha)||'='||horas_ef||':'||coalesce(aus_obs,'-'), ' ; ' order by fecha) from public.he_dias_v where periodo_id=$PJ and codigo='A1' and fecha in ('2027-01-05','2027-01-07','2027-01-08','2027-01-11','2027-01-25')")
[ "$r" = "5=0:Permiso: Cita médica ; 7=0:Ausencia injustificada ; 8=0.50:Enfermedad (medio día): Dolor de cabeza ; 11=0.50:- ; 25=0:Vacaciones" ] && ok "permiso y ausencia de día completo y vacaciones = 0 h con observación; medio día solo observación; rechazado no cuenta" || fallo "ausencias: $r"
r=$(AS suc11 "select h_almuerzo||'|'||dias_ausente from public.he_resumen where periodo_id=$PJ and codigo='A1'"); [ "$r" = "6.50|7" ] && ok "resumen de A1: 20 días − 7 ausentes (permiso, AI, 5 de vacaciones) = 13 × 0.5 = 6.5 h ($r)" || fallo "resumen aus: $r"
[ "$(AS sup1 "select count(*) from public.he_dias_v where periodo_id=$PJ and aus_obs is not null")" = 8 ] && ok "el supervisor ve las mismas 8 observaciones (permiso, AI, medio día y 5 de vacaciones)" || fallo "sup obs"
[ "$(AS suc21 "select count(*) from public.he_dias_v")" = 0 ] && ok "otra sucursal no ve nada en la vista"
# altas, bajas y código temporal
r=$(AS suc11 "insert into public.pa_suc_pref (region,branch,prefijo) values ('1','b11','SJ')"); [[ "$r" == ERR* ]] && ok "la sucursal no define el prefijo" || fallo "suc pref: $r"
AS sup1 "insert into public.pa_suc_pref (region,branch,prefijo) values ('1','b11','sj')" >/dev/null
[ "$(Q -c "select prefijo from public.pa_suc_pref where branch='b11'")" = "SJ" ] && ok "el supervisor define el prefijo (SJ, en mayúsculas)"
r=$(AS suc11 "insert into public.pa_mov (tipo,region,branch,nombre,puesto,fecha,estado) values ('alta','1','b11','Nuevo Uno','AUXILIAR',current_date,'val') returning estado||'|'||coalesce(cod_tmp,'-')||'|'||coalesce(col_id::text,'-')"); [ "$r" = "sol|-|-" ] && ok "la sucursal solo SOLICITA el alta (sin código ni colaborador todavía)" || fallo "suc alta: $r"
r=$(AS suc11 "insert into public.pa_mov (tipo,region,branch,nombre,fecha) values ('alta','1','b12','Otra Suc',current_date)"); [[ "$r" == ERR* ]] && ok "la sucursal no solicita altas de otra sucursal" || fallo "alta otra: $r"
M1=$(Q -c "select id from public.pa_mov where nombre='Nuevo Uno'")
r=$(AS suc11 "update public.pa_mov set estado='val' where id=$M1 returning 1"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "la sucursal no se valida a sí misma"
r=$(AS sup1 "update public.pa_mov set estado='val' where id=$M1 returning estado||'|'||cod_tmp||'|'||(vence = (fecha + interval '2 months')::date)||'|'||validado_por"); [ "$r" = "val|SJ1|true|sup1" ] && ok "el supervisor valida: código temporal SJ1, vence en 2 meses ($r)" || fallo "validar: $r"
N1=$(Q -c "select col_id from public.pa_mov where id=$M1"); [ "$(Q -c "select codigo||'|'||nombre||'|'||activo from public.pa_vac_col where id=$N1")" = "SJ1|Nuevo Uno|true" ] && ok "queda creado en el personal (pa_vac_col) con SJ1" || fallo "pa_vac_col SJ1"
r=$(AS sup1 "insert into public.pa_mov (tipo,region,branch,nombre,fecha) values ('alta','1','b11','Nuevo Dos',current_date) returning estado||'|'||cod_tmp"); [ "$r" = "val|SJ2" ] && ok "el supervisor registra directo sin pedir autorización (SJ2 correlativo)" || fallo "sup alta: $r"
r=$(AS sup1 "insert into public.pa_mov (tipo,region,branch,nombre,fecha) values ('alta','1','b12','Sin Prefijo',current_date)"); [[ "$r" == *"Falta el prefijo"* ]] && ok "sin prefijo de la sucursal no se da de alta" || fallo "sin pref: $r"
AS suc11 "insert into public.pa_mov (tipo,region,branch,nombre,fecha) values ('alta','1','b11','Rechazable',current_date)" >/dev/null; MR=$(Q -c "select id from public.pa_mov where nombre='Rechazable'")
r=$(AS sup1 "update public.pa_mov set estado='rch' where id=$MR"); [[ "$r" == *"motivo"* ]] && ok "rechazar necesita motivo" || fallo "rch: $r"
r=$(AS sup1 "update public.pa_mov set estado='rch', motivo_rch='Duplicado' where id=$MR returning estado"); [ "$r" = "rch" ] && ok "el supervisor rechaza con motivo"
# código oficial: horas extras siguen al colaborador
AS suc11 "insert into public.he_periodos (region,branch,anio,mes) values ('1','b11',2027,2)" >/dev/null; PF=$(Q -c "select id from public.he_periodos where anio=2027 and mes=2")
AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,alm_desde,alm_hasta) values ($PF,'1','b11',$N1,'x','xx','2027-02-01','13:00','13:30')" >/dev/null
r=$(AS sup1 "update public.pa_mov set cod_ofi=' 10999 ' where id=$M1 returning cod_ofi||'|'||cod_tmp||'|'||ofi_por"); [ "$r" = "10999|SJ1|sup1" ] && ok "el supervisor escribe el código oficial; el temporal queda guardado ($r)" || fallo "ofi: $r"
[ "$(Q -c "select codigo from public.pa_vac_col where id=$N1")" = 10999 ] && ok "el código cambia en el personal"
AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,alm_desde,alm_hasta) values ($PF,'1','b11',$N1,'x','xx','2027-02-02','13:00','13:30')" >/dev/null
r=$(AS suc11 "select count(*)||'|'||max(codigo)||'|'||max(h_reportadas) from public.he_resumen where periodo_id=$PF and col_id=$N1"); [ "$r" = "1|10999|1.00" ] && ok "el resumen del mes no se parte al cambiar de código ($r)" || fallo "resumen cod: $r"
r=$(AS sup1 "update public.pa_mov set cod_ofi='11000' where id=$M1"); [[ "$r" == *"ya fue asignado"* ]] && ok "el código oficial se escribe una sola vez" || fallo "ofi 2: $r"
r=$(AS sup1 "update public.pa_mov set nombre='Cambiado' where id=$M1 returning nombre"); [ "$r" = "Nuevo Uno" ] && ok "validada, no se cambian sus datos"
# horario de almuerzo por colaborador
r=$(AS suc11 "select public.he_cambiar_almuerzo($N1,'12:00','12:30')"); [ "$r" = 2 ] && ok "la sucursal define el horario de almuerzo del colaborador y se aplica a sus 2 días del mes abierto" || fallo "cambiar alm: $r"
[ "$(AS suc11 "select distinct alm_desde||'-'||alm_hasta from public.he_dias where col_id=$N1")" = "12:00:00-12:30:00" ] && ok "los días quedan con 12:00–12:30"
r=$(AS suc11 "select public.he_cambiar_almuerzo($C,'12:00','12:30')"); [[ "$r" == ERR* ]] && ok "la sucursal no cambia el horario de otra sucursal" || fallo "alm otra: $r"
r=$(AS suc11 "select public.he_cambiar_almuerzo($N1,'13:00','12:00')"); [[ "$r" == ERR* ]] && ok "rechaza un horario con hasta antes de desde"
AS suc11 "update public.he_periodos set estado='enviado' where id=$PF" >/dev/null
r=$(AS sup1 "select public.he_cambiar_almuerzo($N1,'13:00','14:00')"); [ "$r" = 0 ] && [ "$(AS sup1 "select distinct alm_desde from public.he_dias where col_id=$N1")" = "12:00:00" ] && ok "el supervisor cambia el horario, pero un mes ya enviado no se toca" || fallo "enviado: $r"
AS suc11 "insert into public.he_periodos (region,branch,anio,mes) values ('1','b11',2027,3)" >/dev/null; PM=$(Q -c "select id from public.he_periodos where anio=2027 and mes=3")
AS suc11 "select public.he_llenar_almuerzo($PM)" >/dev/null
[ "$(AS suc11 "select distinct alm_desde||'-'||alm_hasta from public.he_dias where periodo_id=$PM and col_id=$N1")" = "13:00:00-14:00:00" ] && ok "el mes siguiente se llena solo con el horario nuevo (13:00–14:00)" || fallo "mes sig"
[ "$(AS suc11 "select distinct alm_desde||'-'||alm_hasta from public.he_dias where periodo_id=$PM and col_id=$B")" = "13:00:00-13:30:00" ] && ok "sin horario definido queda 13:00–13:30"
# baja
r=$(AS suc11 "insert into public.pa_mov (tipo,region,branch,col_id,nombre,fecha,motivo) values ('baja','1','b11',$A,'x','2027-01-20','Reestructuración') returning estado||'|'||nombre"); [ "$r" = "sol|Ana Uno" ] && ok "la sucursal solicita una baja por Reestructuración ($r)" || fallo "baja: $r"
r=$(AS suc11 "insert into public.pa_mov (tipo,region,branch,col_id,nombre,fecha,motivo) values ('baja','1','b11',$A,'x','2027-01-20','Inventado')"); [[ "$r" == ERR* ]] && ok "motivo de baja fuera de la lista se rechaza"
r=$(AS suc11 "insert into public.pa_mov (tipo,region,branch,col_id,nombre,fecha,motivo) values ('baja','1','b11',$C,'x','2027-01-20','Renuncia')"); [[ "$r" == ERR* ]] && ok "la sucursal no da de baja a alguien de otra sucursal" || fallo "baja otra: $r"
MB=$(Q -c "select id from public.pa_mov where tipo='baja'")
r=$(AS sup1 "update public.pa_mov set estado='val' where id=$MB returning estado"); [ "$r" = "val" ] && [ "$(Q -c "select activo from public.pa_vac_col where id=$A")" = f ] && ok "el supervisor valida la baja: el colaborador queda inactivo"
r=$(AS sup1 "insert into public.pa_mov (tipo,region,branch,col_id,nombre,fecha,motivo) values ('baja','1','b11',$A,'x','2027-01-21','Renuncia')"); [[ "$r" == *"ya está de baja"* ]] && ok "no se da de baja dos veces"
Q -c "delete from public.he_dias where periodo_id=$PJ and col_id=$A" >/dev/null
r=$(AS suc11 "select public.he_llenar_almuerzo($PJ)"); [ "$(AS suc11 "select max(fecha) from public.he_dias where periodo_id=$PJ and col_id=$A")" = "2027-01-20" ] && ok "con baja el 20 de enero, el almuerzo automático llega hasta el 20" || fallo "baja almuerzo: $r"
# solo se reportan horas desde el ingreso y hasta la baja
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,noc_desde,noc_hasta) values ($PJ,'1','b11',$B,'x','x','2027-01-15','18:00','20:00')"); [[ "$r" == *"ingresó el 18/01/2027"* ]] && ok "no se reportan horas antes de la fecha de ingreso" || fallo "antes ingreso: $r"
r=$(AS suc11 "insert into public.he_dias (periodo_id,region,branch,col_id,codigo,nombre,fecha,noc_desde,noc_hasta) values ($PJ,'1','b11',$A,'x','x','2027-01-25','18:00','20:00')"); [[ "$r" == *"está de baja"* ]] && ok "no se reportan horas después de la baja" || fallo "post baja: $r"
r=$(AS suc11 "update public.he_dias set noc_desde='18:00',noc_hasta='20:00' where periodo_id=$PJ and col_id=$A and fecha='2027-01-19' returning horas"); [ "$r" = "2.50" ] && ok "hasta el último día laborado sí se reporta ($r h)" || fallo "pre baja: $r"
r=$(AS suc11 "select aus_obs||'|'||horas_ef from public.he_dias_v where periodo_id=$PM and col_id=$A limit 1"); [ "$r" = "Dado de baja|0" ] && ok "días que ya existían después de la baja quedan como «Dado de baja» y no suman ($r)" || fallo "obs baja: $r"
[ "$(AS suc21 "select count(*) from public.pa_mov")" = 0 ] && [ "$(AS vis2 "select count(*) from public.pa_mov")" = 4 ] && ok "otra sucursal no ve movimientos; visualizador ve todo"
r=$(AS vis2 "update public.pa_mov set obs='x' returning 1"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "el visualizador no cambia movimientos"
# reversión
ND=$(Q -c "select count(*) from public.he_dias")
# asuetos generales y feriados por sucursal
[ "$(Q -c "select count(*) from public.he_festivos where region is null and extract(year from fecha)=2027")" = 11 ] && ok "asuetos generales de 2027 cargados (11, con Semana Santa)" || fallo "asuetos 2027"
r=$(AS suc11 "insert into public.he_festivos (fecha,nombre,region,branch) values ('2027-04-15','Feria','1','b11')"); [[ "$r" == ERR* ]] && ok "la sucursal no agrega feriados" || fallo "suc feriado: $r"
r=$(AS sup1 "insert into public.he_festivos (fecha,nombre,region,branch) values ('2027-04-15','Feria patronal','1','b11') returning region"); [ "$r" = 1 ] && ok "el supervisor agrega un feriado solo para su sucursal" || fallo "sup feriado: $r"
r=$(AS supx "insert into public.he_festivos (fecha,nombre,region,branch) values ('2027-04-16','X','1','b11')"); [[ "$r" == ERR* ]] && ok "un supervisor que solo ve la región 1 no le pone feriados" || fallo "supx: $r"
r=$(AS sup1 "update public.he_festivos set nombre='Día del Trabajo (asueto)' where fecha='2027-05-01' and region is null returning 1"); [ "$r" = 1 ] && ok "el asueto general se puede editar" || fallo "edit asueto: $r"
r=$(AS suc11 "update public.he_festivos set activo=false where fecha='2027-05-01' and region is null returning 1"); [ -z "$r" ] || [[ "$r" == ERR* ]] && ok "la sucursal no cambia asuetos"
AS suc11 "insert into public.he_periodos (region,branch,anio,mes) values ('1','b11',2027,4)" >/dev/null; PA=$(Q -c "select id from public.he_periodos where anio=2027 and mes=4")
AS suc11 "select public.he_llenar_almuerzo($PA)" >/dev/null
[ "$(AS suc11 "select count(*) from public.he_dias where periodo_id=$PA and fecha='2027-04-15'")" = 0 ] && [ "$(AS suc11 "select count(*) from public.he_dias where periodo_id=$PA and fecha='2027-04-14'")" -gt 0 ] && ok "el día del feriado de la sucursal no se llena con almuerzo" || fallo "feriado llenar"
[ "$(AS suc11 "select he_festivo('2027-04-15','1','b11')||' / '||coalesce(he_festivo('2027-04-15','1','b12'),'-')")" = "Feriado: Feria patronal / -" ] && ok "el feriado aplica solo a esa sucursal"
AS sup1 "insert into public.he_festivos (fecha,nombre,region,branch) values ('2027-04-14','Feriado tarde','1','b11')" >/dev/null
r=$(AS suc11 "select public.he_quitar_almuerzo_festivo($PA)"); [ "$r" -gt 0 ] && [ "$(AS suc11 "select count(*) from public.he_dias where periodo_id=$PA and fecha='2027-04-14' and alm_desde is not null")" = 0 ] && ok "feriado agregado después: al abrir el mes se quita el almuerzo automático de ese día ($r)" || fallo "quitar: $r"
Q -f $S/reversion_horas_extras.sql >/dev/null 2>&1
[ "$(Q -c "select count(*) from pg_class where relname in ('he_dias','he_periodos','he_consolidado','he_categorias','he_revisores','he_resumen')")" = 0 ] && ok "la reversión quita tablas y vista"
[ "$(Q -c "select count(*) from public.$(Q -c "select relname from pg_class where relname like 'he_dias_respaldo_%'")")" = "$ND" ] && ok "el respaldo conserva los $ND días"
[ "$(Q -c "select md5(string_agg(col||id||data::text, '' order by col, id)) from public.pa_docs")" = "$H0" ] && ok "pa_docs intacto al final"
echo "== $N comprobaciones OK =="
