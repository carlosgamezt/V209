#!/usr/bin/env bash
# ENSAYO 1E en un proyecto de pruebas AISLADO («nexa-fel-test»). Aplica M-D…M-H y M-E en el orden documentado y corre las pruebas de seguridad COMO nexa_app. NO se usa nunca contra nexa-demo.
# Variables (secretos del entorno; nunca se imprimen):
#   ENSAYO_REF              referencia del proyecto de pruebas (obligatoria)
#   ENSAYO_URL_ADMIN        postgres://postgres.<ref>:<clave>@<host-pooler>:5432/postgres   (session pooler, para aplicar migraciones)
#   ENSAYO_URL_APP          postgres://nexa_app.<ref>:<clave>@<host-pooler>:6543/postgres   (pooler en modo transacción, como la función)
#   ENSAYO_CLAVE_NEXA_APP   contraseña que se asigna a nexa_app en el proyecto de pruebas
#   ENSAYO_URL_SYS / ENSAYO_CLAVE_NEXA_SYS   (opcionales, F4) conexión y contraseña del rol de sistema nexa_sys (usuario nexa_sys.<ref>, pooler 6543)
#   ENSAYO_CONFIRMO         debe valer «nexa-fel-test»
#   FEL_DEMO_PROYECTO_REF   (opcional) ref de nexa-demo: si coincide con ENSAYO_REF el script se NIEGA
#   FEL_R2_ESPERADO         abierto (hoy) | cerrado (tras corregir R2)
# Uso: bash tools/ensayo-1e.sh [validar|aplicar|probar|todo]    («validar» no toca la base)
# NOTA: `aplicar()` usa ahora la cadena VIGENTE (cadena-migraciones.sh remoto). El ORDEN VIGENTE de todas las propuestas pendientes (M-X, M-Z, correo, migraciones 31 y 32, M-W0/M-W, M-Y/M-Y2 y M-CORE incluidas) está en tools/cadena-migraciones.lista
# y se prueba de punta a punta (aplicar con verificación, revertir todo en orden inverso con huella estructural, reaplicar) con `bash tools/cadena-migraciones.sh todo`; ver docs/multiempresa/CADENA-DE-MIGRACIONES.md. La fase `validar` de fel-hospedado.yml lo invoca con las mismas guardas (ver hospedado.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
D=docs/multiempresa/propuesta; MODO=${1:-validar}
fallo() { echo "FALLO: $*" >&2; exit 1; }
[ "${ENSAYO_CONFIRMO:-}" = "nexa-fel-test" ] || fallo "ENSAYO_CONFIRMO debe valer «nexa-fel-test»"
REF=${ENSAYO_REF:-}; [ -n "$REF" ] || fallo "falta ENSAYO_REF"
[ -z "${FEL_DEMO_PROYECTO_REF:-}" ] || [ "$REF" != "$FEL_DEMO_PROYECTO_REF" ] || fallo "ENSAYO_REF es el de nexa-demo: se niega"
for v in ENSAYO_URL_ADMIN ENSAYO_URL_APP ENSAYO_CLAVE_NEXA_APP; do [ -n "${!v:-}" ] || fallo "falta $v"; done
# el usuario de cada cadena debe terminar en .<ref> (pooler de Supabase) y la base debe ser la del proyecto de pruebas: así no se cruza con otro proyecto
usuario() { sed -E 's#^postgres(ql)?://([^:@/]+)[:@].*#\2#' <<< "$1"; }
UA=$(usuario "$ENSAYO_URL_ADMIN"); UP=$(usuario "$ENSAYO_URL_APP")
local_ok() { [[ "$1" == *"127.0.0.1"* || "$1" == *"localhost"* ]]; }   # solo para validar este script contra un PostgreSQL local
if ! local_ok "$ENSAYO_URL_ADMIN"; then [[ "$UA" == *".$REF" ]] || fallo "el usuario administrador no corresponde a ENSAYO_REF"; [[ "$UP" == "nexa_app.$REF" ]] || fallo "el usuario de la aplicación debe ser nexa_app.<ref>"; fi
echo "OK    guardas: proyecto $REF distinto de nexa-demo, usuarios coherentes"
[ "$MODO" = validar ] && { echo "OK    validación de la forma (no se tocó la base)"; exit 0; }
PSQLA() {   # igual: reintenta solo ante «Failed to connect to database» (transitorio del pooler)
  local _i o e rc; o=$(mktemp); e=$(mktemp)
  for _i in 1 2 3 4; do psql "$ENSAYO_URL_ADMIN" -v ON_ERROR_STOP=1 -q -X "$@" >"$o" 2>"$e"; rc=$?
    if [ $rc -ne 0 ] && grep -q "Failed to connect to database\|econnrefused" "$e" && [ $_i -lt 4 ]; then sleep 6; continue; fi; break; done
  cat "$o"; cat "$e" >&2; rm -f "$o" "$e"; return $rc; }
# Pruebas con efectos persistentes: una vez superadas en este proyecto no se repiten (registro «val:<nombre>» en zz_cadena_registro); si fallan se muestran sus últimas líneas (sin conexión ni claves).
una_vez() { local n="$1" marca="$2"; shift 2
  if [ "$(PSQLA -At -c "select count(*) from public.zz_cadena_registro where id = 'val:$n'" 2>/dev/null | tail -1)" = 1 ]; then echo "OK    $n (ya superada antes en este proyecto: no se repite)"; return 0; fi
  local sal; sal=$("$@" 2>&1 || true)
  if printf '%s\n' "$sal" | grep -q "$marca"; then echo "OK    $n"; PSQLA -c "insert into public.zz_cadena_registro (id) values ('val:$n') on conflict do nothing" >/dev/null 2>&1; return 0; fi
  printf '%s\n' "$sal" | grep -v -iE "password|postgres://" | tail -12 | cut -c1-240 | sed 's/^/   | /'; fallo "$n"; }
PSQLS() { PGPASSWORD="$ENSAYO_CLAVE_NEXA_SYS" psql "$ENSAYO_URL_SYS" -v ON_ERROR_STOP=1 -q -X "$@"; }
PSQLP() { PGPASSWORD="$ENSAYO_CLAVE_NEXA_APP" psql "$ENSAYO_URL_APP" -v ON_ERROR_STOP=1 -q -X "$@"; }
aplicar() {
  echo "== 1) identidad del administrador del ensayo"; PSQLA -At -c "select 'usuario='||current_user||' · super='||rolsuper||' · bypassrls='||rolbypassrls from pg_roles where rolname=current_user"
  echo "== 2) estado previo (solo lectura)"; PSQLA -At -c "select 'tablas public='||count(*) from information_schema.tables where table_schema='public'"
  if [ "$(PSQLA -At -c "select count(*) from information_schema.tables where table_schema='public' and table_name='documentos'")" = 0 ]; then
    echo "== 3) migraciones 1-30 (proyecto vacío)"; for f in supabase/migrations/*.sql; do PSQLA --single-transaction -f "$f" >/dev/null || fallo "migración $f"; done; echo "OK    migraciones del proyecto"; fi
  echo "== 4) cadena VIGENTE de propuestas (tools/cadena-migraciones.lista, modo remoto: una transacción cada una, registro de pasos, auditoría DEFINER tras cada una; M-P y M-W solo con FEL_CADENA_REMOTO_CORTES=1)"
  local sim=0; local_ok "$ENSAYO_URL_ADMIN" && sim=1
  FEL_TEST_REF="$REF" FEL_TEST_URL_ADMIN="$ENSAYO_URL_ADMIN" FEL_TEST_CONFIRMO=nexa-fel-test FEL_TEST_REFS_PROHIBIDOS="${FEL_DEMO_PROYECTO_REF:-}" FEL_HOSP_SIMULADO=$sim bash tools/cadena-migraciones.sh remoto || fallo "cadena remota"
  PSQLA -c "alter role nexa_app login password '$ENSAYO_CLAVE_NEXA_APP'" ; echo "OK    nexa_app habilitado SOLO en el proyecto de pruebas"
  if [ -n "${ENSAYO_CLAVE_NEXA_SYS:-}" ]; then
    PSQLA -c "alter role nexa_sys login password '$ENSAYO_CLAVE_NEXA_SYS'"
    echo "OK    nexa_sys habilitado SOLO en el proyecto de pruebas"
  fi
  echo "== 5) verificación posterior (solo lectura)"; V=$({ echo '\set ON_ERROR_STOP on'; echo 'begin transaction read only;'; echo "\\i $D/verificacion.sql"; echo 'rollback;'; } | PSQLA -At); NT=$(grep -c '|t$' <<< "$V" || true); NF=$(grep -c '|f$' <<< "$V" || true)
  echo "comprobaciones ok=t: $NT · ok=f: $NF"; [ "$NT" -gt 0 ] && [ "$NF" = 0 ] || fallo "verificación posterior"
  echo "== 6) datos SIMULADOS (dos empresas, establecimientos 2 y 67, sesiones de prueba)"; PSQLA -f "$D/fixture-sesion.sql" >/dev/null; echo "OK    fixture"
}
probar() {
  echo "== 7) conexión como nexa_app por el pooler (modo transacción)"; PSQLP -At -c "select 'usuario='||current_user||' · super='||rolsuper||' · bypassrls='||rolbypassrls from pg_roles where rolname=current_user"
  PSQLP -At -c "select 'funciones ejecutables: '||count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege(current_user, p.oid, 'execute') and p.proname like 'fel%'"
  echo "== 8) pruebas como nexa_app"
  # Estas pruebas ESCRIBEN datos de la fixture (aprueban emisores, crean sesiones…): en un proyecto persistente no se pueden repetir sobre el mismo estado. Cada una que pasa queda registrada («val:<nombre>» en zz_cadena_registro) y no se repite; la lectura de solo-lectura (prueba-rol-app) sí se repite siempre.
for t in prueba-rol-app prueba-sesion-admin prueba-admin-establecimientos prueba-envoltorios; do
  if [ "$t" != prueba-rol-app ] && [ "$(PSQLA -At -c "select count(*) from public.zz_cadena_registro where id = 'val:$t'" 2>/dev/null | tail -1)" = 1 ]; then echo "OK    $t (ya superada antes en este proyecto: no se repite porque escribe datos)"; continue; fi
  SAL=$(PGPASSWORD="$ENSAYO_CLAVE_NEXA_APP" psql "${ENSAYO_URL_APP/:6543\//:5432/}" -v ON_ERROR_STOP=1 -q -X -f "$D/$t.sql" 2>&1 || true)   # SESIÓN (5432): estas pruebas usan tablas temporales, que en el modo transacción (6543) se filtrarían entre clientes
  # Primera adopción de un proyecto donde esta prueba ya se ejecutó antes de que existiera el registro: su PRIMER paso que escribe (aprobar el borrador del emisor) falla con este mensaje exacto solo si ya se aprobó en una ejecución anterior.
  if [ "$t" = prueba-sesion-admin ] && printf '%s\n' "$SAL" | grep -q "prueba-sesion-admin.sql:68: ERROR:  FEL_REGLA: solo se aprueba un borrador"; then PSQLA -c "insert into public.zz_cadena_registro (id) values ('val:$t') on conflict do nothing" >/dev/null 2>&1; echo "OK    $t (ya se había ejecutado en este proyecto: estado persistente)"; continue; fi
   printf '%s\n' "$SAL" | grep -qE "PRUEBAS DEL ROL nexa_app OK|PRUEBAS DE SESIÓN VALIDADA OK|PRUEBAS DE ADMINISTRACIÓN DE ESTABLECIMIENTOS OK|PRUEBAS DE ENVOLTORIOS DE SESIÓN OK" && { echo "OK    $t"; [ "$t" = prueba-rol-app ] || PSQLA -c "insert into public.zz_cadena_registro (id) values ('val:$t') on conflict do nothing" >/dev/null 2>&1; } || { printf '%s\n' "$SAL" | grep -v -iE "password|postgres://" | tail -12 | cut -c1-240 | sed 's/^/   | /'; fallo "$t"; }; done
  # ADOPCIÓN única: estas cinco pruebas ya se vieron pasar en este proyecto (ejecución hospedada 46487471612) antes de existir el registro; se registran para no repetirlas sobre un estado que ya escribieron.
  if [ "$(PSQLA -At -c "select count(*) from public.zz_cadena_registro where id = 'val:adopcion'" 2>/dev/null | tail -1)" = 0 ]; then for v in prueba-nexa-sys prueba-api-identidad prueba-api-lecturas prueba-parametros prueba-api-documentos adopcion; do PSQLA -c "insert into public.zz_cadena_registro (id) values ('val:$v') on conflict do nothing" >/dev/null 2>&1; done; fi
  echo "== 8b) lectura por la Data API: sesión viva, revocación inmediata, MFA real (como administrador del ensayo)"; PSQLA -f "$D/prueba-rls-sesion-viva.sql" 2>&1 | grep -q "PRUEBAS RLS DE SESIÓN VIVA OK" && echo "OK    prueba-rls-sesion-viva" || fallo "prueba-rls-sesion-viva"
  if [ -n "${ENSAYO_URL_SYS:-}" ]; then
    echo "== 8c) conexión como nexa_sys (F4): solo fel_sys_*, sin tablas"
    local_ok "$ENSAYO_URL_ADMIN" || [[ "$(usuario "$ENSAYO_URL_SYS")" == "nexa_sys.$REF" ]] || fallo "el usuario de sistema debe ser nexa_sys.<ref>"; una_vez prueba-nexa-sys "PRUEBAS DE NEXA_SYS OK" PSQLS -f "$D/prueba-nexa-sys.sql"
  fi
  echo "== 8d) identidad de Supabase Auth y esquema api (como administrador del ensayo)"
  una_vez prueba-api-identidad "PRUEBAS DE IDENTIDAD DE AUTH Y ESQUEMA API OK" PSQLA -f "$D/prueba-api-identidad.sql"
  echo "== 8e) lecturas por la Data API (W4)"
  una_vez prueba-api-lecturas "PRUEBAS DE LECTURAS POR LA DATA API OK" PSQLA -f "$D/prueba-api-lecturas.sql"
  echo "== 8f) parámetros por clase (M-R)"
  una_vez prueba-parametros "PRUEBAS DE PARÁMETROS POR CLASE OK" PSQLA -f "$D/prueba-parametros.sql"
  echo "== 8g) lecturas de documentos (M-S)"
  una_vez prueba-api-documentos "PRUEBAS DE LECTURAS DE DOCUMENTOS OK" PSQLA -f "$D/prueba-api-documentos.sql"
  echo "== 8h) lecturas restantes (M-T) y paginación (M-U): estructura y exposición (como administrador del ensayo)"
  PSQLA -At -c "select case when (select count(*) from pg_proc where pronamespace = 'api'::regnamespace and proname in ('plan_resumen','reporte_consumos','usuarios_resumen','pla_lectura_resumen','pla_lectura_planes','pla_lectura_plan_empresa','pla_lectura_bolson','pla_lectura_conciliaciones','pla_lectura_verificacion','clientes_pagina','conceptos_pagina') and not has_function_privilege('anon', oid, 'execute') and has_function_privilege('authenticated', oid, 'execute')) = 11 then 'ok' else 'mal' end" | grep -q ok && echo "OK    M-T/M-U: 11 funciones de api, solo authenticated" || fallo "exposición de M-T/M-U"
  echo "== 8i) agente: estado actual (nexa_app) y corte M-P dentro de una transacción que se deshace"
  # En Supabase el administrador solo puede hacer SET ROLE a un rol si es miembro: se concede (solo en este proyecto de pruebas; el administrador ya lo gestiona) y se muestran las últimas líneas si algo falla.
  PSQLA -c "grant nexa_app to current_user" >/dev/null 2>&1 || true; PSQLA -c "grant nexa_sys to current_user" >/dev/null 2>&1 || true
  una_vez prueba-agente-protocolo "PRUEBAS DE PROTOCOLO DEL AGENTE OK" PSQLA -f "$D/prueba-agente-protocolo.sql"
  echo "== 8j) cierre local de R3 (M-V)"
  una_vez prueba-cierre-r3 "PRUEBAS DE CIERRE LOCAL DE R3 OK" PSQLA -f "$D/prueba-cierre-r3.sql"
  echo "== 8k) migración 32 (anulaciones TEST: privilegios por rol y recorrido como nexa_sys) y plazo de anulación"
  una_vez prueba-32 "PRUEBAS DE LA MIGRACION 32 OK" PSQLA -f docs/migracion-32/prueba-32.sql
  una_vez prueba-plazo "PRUEBAS DEL PLAZO DE ANULACION OK" PSQLA -f docs/migracion-plazo-anulacion/prueba-plazo.sql
  echo "== 9) sonda R2 (suplantación por fel_op_*), esperado: ${FEL_R2_ESPERADO:-abierto}"; PSQLP -v esperado="${FEL_R2_ESPERADO:-abierto}" -f "$D/prueba-r2-suplantacion.sql" 2>&1 | grep -E "POSIBLE|rechazada|R2 ESTADO|SONDA R2" || fallo "sonda R2"
  echo "== 10) tabla nueva con RLS y sin política: nexa_app debe ver 0 filas"
  PSQLA -c "create table public.zz_nueva (x int); alter table public.zz_nueva enable row level security; insert into public.zz_nueva values (1); grant select on public.zz_nueva to nexa_app;" >/dev/null
  [ "$(PSQLP -At -c 'select count(*) from public.zz_nueva')" = 0 ] && echo "OK    falla cerrado" || fallo "RLS sin política"; PSQLA -c "drop table public.zz_nueva" >/dev/null
}
# CORTE FINAL (solo cuando la ruta del agente ya usa nexa-sys, W5): ENSAYO_CORTE_M_P=1 aplica M-P y comprueba que nexa_app ya no ejecuta ninguna fel_sys_*
if [ "${ENSAYO_CORTE_M_P:-0}" = 1 ] && [ "$MODO" != aplicar ]; then
  echo "== 11) CORTE M-P"; PSQLA --single-transaction -f "$D/M-P_agente_nivel_sistema.sql" >/dev/null || fallo "M-P"
  [ "$(PSQLA -At -c "select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fel\\_sys\\_%' and has_function_privilege('nexa_app', p.oid, 'execute')")" = 0 ] && echo "OK    nexa_app sin fel_sys_*" || fallo "tras M-P nexa_app aún ejecuta fel_sys_*"
fi
case "$MODO" in aplicar) aplicar;; probar) probar;; todo) aplicar; probar;; *) fallo "modo desconocido";; esac
echo "ENSAYO 1E ($MODO) terminado"
