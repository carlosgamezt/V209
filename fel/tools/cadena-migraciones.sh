#!/usr/bin/env bash
# CADENA ÚNICA Y ORDENADA de migraciones de NEXA FEL (las que se aplicarían en `nexa-fel-test`), probada en un PostgreSQL TEMPORAL local (no toca ningún proyecto de Supabase, ni red, ni credenciales):
# aplica todas las propuestas pendientes en EL ORDEN de tools/cadena-migraciones.lista (una transacción cada una), con verificación entre una y otra (invariantes SECURITY DEFINER, huella estructural, verificaciones de solo lectura y
# las pruebas de cada punto de control) y luego prueba la REVERSIÓN INVERSA COMPLETA: tras cada reversión «estricta» la huella estructural debe ser IGUAL a la del paso anterior; al final, igual a la de las migraciones base.
# Los pasos opcionales cuyo archivo aún no existe (otro trabajo en curso) se OMITEN con aviso y entran en su punto cuando existan.
#   bash tools/cadena-migraciones.sh tabla      → imprime la TABLA DE DEPENDENCIAS (Markdown) y el orden de reversión
#   bash tools/cadena-migraciones.sh validar    → comprueba la lista (archivos, orden de dependencias, cobertura de reversiones); no usa base de datos
#   bash tools/cadena-migraciones.sh aplicar    → aplica toda la cadena con verificación y puntos de control (por omisión también prueba revertir y reaplicar: modo `todo`)
#   bash tools/cadena-migraciones.sh todo       → aplicar, revertir TODO en orden inverso con huella estricta, reaplicar
#   bash tools/cadena-migraciones.sh core       → atajo: la cadena sin pruebas y solo las pruebas de M-CORE
# Variables: FEL_CADENA_PARAR_EN=<id> (aplica hasta ese paso y termina) · FEL_CADENA_SIN_PRUEBAS=1 (solo invariantes y huellas, sin los puntos de control) · FEL_CADENA_SIN_MP=1 (omite el corte M-P) · FEL_PGBIN, FEL_PGPORT.
set -uo pipefail
cd "$(dirname "$0")/.."
LISTA=${FEL_CADENA_LISTA:-tools/cadena-migraciones.lista}; MODO=${1:-todo}; D=docs/multiempresa/propuesta
fallo() { echo "FALLO: $*" >&2; exit 1; }
ok() { echo "OK    $*"; }

# ---------------------------------------------------------------- lectura de la lista
declare -a P_ORD P_ID P_ARCH P_REQ P_OPC P_FLAGS P_NOTA R_ID R_ARCH R_CUBRE R_MODO R_NOTA
while IFS='|' read -r tipo a b c d e f g; do
  case "$tipo" in
    P) P_ORD+=("$a"); P_ID+=("$b"); P_ARCH+=("$c"); P_REQ+=("$d"); P_OPC+=("$e"); P_FLAGS+=("$f"); P_NOTA+=("$g");;
    R) R_ID+=("$a"); R_ARCH+=("$b"); R_CUBRE+=("$c"); R_MODO+=("$d"); R_NOTA+=("$e");;
  esac
done < <(grep -E '^[PR]\|' "$LISTA")
[ "${#P_ID[@]}" -gt 0 ] || fallo "lista vacía: $LISTA"
indice_paso() { local i; for i in "${!P_ID[@]}"; do [ "${P_ID[$i]}" = "$1" ] && { echo "$i"; return 0; }; done; return 1; }
existe() { compgen -G "$1" >/dev/null; }

# ---------------------------------------------------------------- modo tabla
if [ "$MODO" = tabla ]; then
  echo "| # | Paso | Archivo | Requiere | Reversión | Notas |"; echo "|---|---|---|---|---|---|"
  for i in "${!P_ID[@]}"; do
    id=${P_ID[$i]}; rev="—"
    for r in "${!R_ID[@]}"; do for c in ${R_CUBRE[$r]//,/ }; do [ "$c" = "$id" ] && rev="\`$(basename "${R_ARCH[$r]}")\`"; done; done
    nota=${P_NOTA[$i]}; [ "${P_OPC[$i]}" = 1 ] && nota="(condicionado: se omite si el archivo no existe) $nota"; [ "${P_FLAGS[$i]}" != "-" ] && nota="[${P_FLAGS[$i]}] $nota"
    echo "| ${P_ORD[$i]} | **$id** | \`$(basename "${P_ARCH[$i]}")\` | ${P_REQ[$i]//,/, } | $rev | $nota |"
  done
  echo; echo "Orden de REVERSIÓN: $(for r in "${!R_ID[@]}"; do printf '%s → ' "${R_ID[$r]}"; done)base"
  exit 0
fi

# ---------------------------------------------------------------- modo validar (sin base de datos)
validar() {
  local mal=0 i j antes vistos=" " r c
  for i in "${!P_ID[@]}"; do
    id=${P_ID[$i]}
    if [ "$id" = base ]; then existe "${P_ARCH[$i]}" || { echo "FALTA: ${P_ARCH[$i]}"; mal=1; }
    elif [ ! -f "${P_ARCH[$i]}" ]; then if [ "${P_OPC[$i]}" = 1 ]; then echo "AVISO: $id aún no existe (${P_ARCH[$i]}): se omitirá y entrará en su punto cuando exista"; else echo "FALTA: ${P_ARCH[$i]}"; mal=1; fi; fi
    for j in ${P_REQ[$i]//,/ }; do [ "$j" = "-" ] && continue; case "$vistos" in *" $j "*) ;; *) echo "ORDEN: $id requiere $j, que va DESPUÉS o no existe"; mal=1;; esac; done
    vistos="$vistos$id "
  done
  for i in "${!P_ID[@]}"; do   # cobertura: todo paso (menos base) lo cubre una reversión, y toda reversión existe si su paso existe
    id=${P_ID[$i]}; [ "$id" = base ] && continue; cub=0
    for r in "${!R_ID[@]}"; do for c in ${R_CUBRE[$r]//,/ }; do [ "$c" = "$id" ] && cub=1; done; done
    [ "$cub" = 1 ] || { echo "SIN REVERSIÓN: $id"; mal=1; }
  done
  for r in "${!R_ID[@]}"; do for c in ${R_CUBRE[$r]//,/ }; do indice_paso "$c" >/dev/null || { echo "REVERSIÓN ${R_ID[$r]} cubre un paso desconocido: $c"; mal=1; }; done; [ -f "${R_ARCH[$r]}" ] || { local primero=${R_CUBRE[$r]%%,*}; j=$(indice_paso "$primero") && [ "${P_OPC[$j]}" = 1 ] || { echo "FALTA reversión: ${R_ARCH[$r]}"; mal=1; }; }; done
  [ "$mal" = 0 ] && ok "lista válida: ${#P_ID[@]} pasos, orden de dependencias coherente, todas las reversiones cubiertas" || fallo "la lista tiene errores"
}
validar
[ "$MODO" = validar ] && exit 0
case "$MODO" in aplicar|revertir|todo|core|remoto) ;; *) fallo "modo desconocido: $MODO";; esac

# ---------------------------------------------------------------- modo REMOTO (proyecto de pruebas hospedado `nexa-fel-test`; sin PostgreSQL temporal)
# Aplica la MISMA lista, un paso por transacción, solo los pasos aún no registrados (tabla public.zz_cadena_registro, propia de este modo; la retira `retirar`), con los invariantes de SECURITY DEFINER tras cada paso.
# NO revierte ni corre los puntos de control (los corre ensayo-1e.sh probar / la fase «validar»). Guardas: las de tools/hospedado-comun.sh (ref fijo ≠ nexa-demo/prohibidos, usuario postgres.<ref>, session pooler); --simulado permite un PostgreSQL local.
#   FEL_TEST_REF, FEL_TEST_URL_ADMIN, FEL_TEST_CONFIRMO=nexa-fel-test (+ FEL_TEST_SEMILLA para las claves de nexa_app/nexa_sys, que se fijan al terminar). Los pasos «respaldo» (M-W) y «corte» (M-P) NO se aplican aquí salvo FEL_CADENA_REMOTO_CORTES=1 (con respaldo confirmado: M-W exige además FEL_CADENA_REMOTO_RESPALDO=confirmado).
if [ "$MODO" = remoto ]; then
  # FEL_DESTINO=produccion-core: el proyecto CORE (producción) con sus propias guardas (tools/produccion-comun.sh); solo desde la copia transformada (esquemas fel/fel_api)
  if [ "${FEL_DESTINO:-}" = produccion-core ]; then
    source tools/produccion-comun.sh; guardas_destino
    grep -q "^set search_path = fel" supabase/migrations/20261110000100_fel_base.sql || fallo "producción en CORE solo desde la copia transformada (tools/servidor-core.sh): se niega"
    RP() { python3 tools/psql_gestion.py "$@"; }; RPIN() { python3 tools/psql_gestion.py "$@"; }   # por la API de gestión (rol postgres), sin contraseña de la base
    RP -c "create schema if not exists fel" >/dev/null || fallo "no se pudo crear el esquema fel"   # el registro de la cadena vive en fel (en CORE no existe hasta la base)
  else source tools/hospedado-comun.sh; guardas_destino; URL_ADMIN=$FEL_TEST_URL_ADMIN
    RP() { psql "$URL_ADMIN" -v ON_ERROR_STOP=1 -q -X "$@"; }; RPIN() { psql "$URL_ADMIN" "$@"; }; fi
  RP -c "create table if not exists public.zz_cadena_registro (id text primary key, aplicado_en timestamptz not null default now()); alter table public.zz_cadena_registro enable row level security; revoke all on public.zz_cadena_registro from public, anon, authenticated" >/dev/null || fallo "no se pudo preparar el registro de la cadena"
  mkdir -p /tmp/fel-cadena-remoto-$$; trap 'rm -rf /tmp/fel-cadena-remoto-$$' EXIT; REMLOG=/tmp/fel-cadena-remoto-$$/log
  echo "== APLICAR REMOTO (${#P_ID[@]} pasos; una transacción cada uno; se omiten los ya registrados)"
  for i in "${!P_ID[@]}"; do
    id=${P_ID[$i]}; arch=${P_ARCH[$i]}; flags=${P_FLAGS[$i]}
    if [ "$id" != base ] && [ ! -f "$arch" ]; then if [ "${P_OPC[$i]}" = 1 ]; then echo "OMITE $id (aún no existe)"; continue; fi; fallo "falta $arch"; fi
    if [ "$(RP -At -c "select count(*) from public.zz_cadena_registro where id = '$id'")" = 1 ]; then ok "$id ya aplicado (registrado)"; continue; fi
    if [[ "$flags" == *corte* || "$flags" == *respaldo* ]] && [ "${FEL_CADENA_REMOTO_CORTES:-0}" != 1 ]; then echo "OMITE $id ($flags: solo con FEL_CADENA_REMOTO_CORTES=1)"; continue; fi
    if [[ "$flags" == *politica* ]] && [ "${FEL_CADENA_REMOTO_POLITICA:-0}" != 1 ]; then echo "OMITE $id (política de autenticación: solo con FEL_CADENA_REMOTO_POLITICA=1, decisión del propietario tras revisar los resultados de seguridad)"; continue; fi
    extra=(); if [[ "$flags" == *respaldo* ]]; then [ "${FEL_CADENA_REMOTO_RESPALDO:-}" = confirmado ] || fallo "$id exige FEL_CADENA_REMOTO_RESPALDO=confirmado (respaldo previo)"; extra=(-v respaldo=confirmado); fi
    # producción (CORE): un paso aplicado cuyo registro se perdió (p. ej. 429 de la API de gestión entre aplicar y registrar) se ADOPTA solo si tools/adopcion/<id>.sql (solo lectura) confirma TODOS sus objetos; si no, se aplica como siempre
    if [ "${FEL_DESTINO:-}" = produccion-core ] && [ -f "tools/adopcion/$id.sql" ] && [ "$(RP -At -f "tools/adopcion/$id.sql" 2>"$REMLOG" | tail -1)" = true ]; then ok "$id ya estaba completo en el destino sin registro: adoptado (tools/adopcion/$id.sql)"
    elif [ "$id" = base ]; then
      if [ "$(RP -At -c "select count(*) from information_schema.tables where table_schema='public' and table_name='documentos'")" != 0 ]; then ok "base: el proyecto ya tiene las migraciones del proyecto (no se reaplican)"
      else for f in supabase/migrations/*.sql; do RP --single-transaction -f "$f" >/dev/null 2>"$REMLOG" || { grep -E "ERROR|FALLO" "$REMLOG" | head -3; fallo "migración $f"; }; done; ok "base aplicada (migraciones del proyecto)"; fi
    else apl="$arch"; if [ "${FEL_DESTINO:-}" = produccion-core ]; then apl=/tmp/fel-cadena-remoto-$$/paso.sql; { cat "$arch"; printf '\n;\ninsert into public.zz_cadena_registro (id) values (%s) on conflict (id) do nothing;\n' "'$id'"; } > "$apl"; fi   # en producción el registro viaja en la misma llamada que el paso (no se pierde entre ambos)
      RP --single-transaction "${extra[@]}" -f "$apl" >/dev/null 2>"$REMLOG" || { grep -E "ERROR|FALLO|PRECONDICI" "$REMLOG" | head -4; fallo "no se aplicó $id (el registro no cambió; corregir y repetir)"; }; ok "$id aplicado"; fi
    s=$(RP -A -t -f $D/auditoria-definer.sql 2>"$REMLOG") || { cat "$REMLOG"; fallo "auditoría DEFINER tras $id"; }
    grep -q "DEFINER sin search_path fijo: ninguna" <<< "$s" && grep -q "DEFINER con search_path no vacío: ninguna" <<< "$s" && grep -q "DEFINER ejecutables por anon/PUBLIC: ninguna" <<< "$s" || fallo "tras $id hay funciones SECURITY DEFINER sin search_path vacío o ejecutables por anon/PUBLIC"
    RP -c "insert into public.zz_cadena_registro (id) values ('$id') on conflict (id) do nothing" >/dev/null
    case "$id" in
      M-C) printf '%s\n' '\set ON_ERROR_STOP on' 'begin transaction read only;' "\\i $PWD/$D/verificacion.sql" 'rollback;' | RPIN -X -q -At 2>"$REMLOG" | grep -Eq '\|f *$' && fallo "verificacion.sql tiene filas ok = f" || ok "verificación de M-A…M-D (solo lectura)";;
    esac
  done
  if [ "${FEL_DESTINO:-}" = produccion-core ]; then fijar_claves_roles || fallo "no se fijaron las claves de nexa_app/nexa_sys"
  elif [ -n "${FEL_TEST_SEMILLA:-}" ]; then   # claves de los roles de la aplicación derivadas de la semilla (idempotente; sin imprimirlas)
    for r in nexa_app nexa_sys; do if [ "$(RP -At -c "select count(*) from pg_roles where rolname='$r'")" = 1 ]; then RP -c "alter role $r login password '$(derivar $r)'" >/dev/null && ok "$r habilitado con la clave derivada de la semilla"; fi; done; fi
  echo "CADENA REMOTA OK · pasos registrados: $(RP -At -c 'select count(*) from public.zz_cadena_registro')"; exit 0
fi

# ---------------------------------------------------------------- PostgreSQL temporal
PGBIN=${FEL_PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; DATA=/tmp/fel-cadena-pg-$$; PORT=${FEL_PGPORT:-$((57000 + RANDOM % 900))}; SOCK=/tmp; WORK=/tmp/fel-cadena-w-$$; LOG=$WORK/ultimo.log
as_pg() { if [ "$(id -u)" = 0 ]; then su pgtest -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
if [ "$(id -u)" = 0 ] && ! id pgtest >/dev/null 2>&1; then useradd -m pgtest; fi
mkdir -p "$WORK"; chmod 777 "$WORK"
as_pg "mkdir -p '$DATA' && '$PGBIN/initdb' -D '$DATA' -A trust -U postgres >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$DATA' -o '-p $PORT -k $SOCK -c listen_addresses=127.0.0.1 -c max_connections=100 -c fsync=off' -w -l '$DATA/log' start >/dev/null"
if [ "${FEL_CADENA_MANTENER:-0}" = 1 ]; then trap 'echo "MANTENIDO: PostgreSQL en el puerto '"$PORT"' (psql -h '"$SOCK"' -p '"$PORT"' -U postgres -d cadena); detener con: su pgtest -c \"'"$PGBIN"'/pg_ctl -D '"$DATA"' -m immediate stop\""' EXIT
else trap 'as_pg "'"$PGBIN"'/pg_ctl -D '"$DATA"' -m immediate stop >/dev/null" || true; rm -rf "'"$DATA"'" "'"$WORK"'"' EXIT; fi
PSQL() { "$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d "$1" -v ON_ERROR_STOP=1 -q -X "${@:2}"; }
PSQLAS() { local u=$1 db=$2; shift 2; "$PGBIN/psql" -h "$SOCK" -p "$PORT" -U "$u" -d "$db" -v ON_ERROR_STOP=1 -q -X "$@"; }
DB=cadena; PSQL postgres -c "create database $DB" >/dev/null
PSQL $DB -f tools/shim_supabase.sql >/dev/null || fallo "shim de Supabase"
declare -a APLICADOS=(); declare -A OMITIDO=()

huella() { PSQL $DB -f tools/cadena-huella.sql > "$WORK/h.$1" 2>"$LOG" || { cat "$LOG"; fallo "huella de $1"; }; }
comparar() { # $1 = huella esperada (paso), $2 = etiqueta
  if diff -q "$WORK/h.$1" "$WORK/h.actual" >/dev/null; then return 0; fi
  echo "   diferencias de huella respecto de «$1» ($2):"; diff "$WORK/h.$1" "$WORK/h.actual" | grep '^[<>]' | cut -c1-170 | head -14; return 1
}
gate_definer() {   # tres invariantes de SECURITY DEFINER (las mismas de test-rol-app.sh): todas con search_path vacío; nada ejecutable por anon/PUBLIC
  local s; s=$(PSQL $DB -A -t -f $D/auditoria-definer.sql 2>"$LOG") || { cat "$LOG"; return 1; }
  grep -q "DEFINER sin search_path fijo: ninguna" <<< "$s" && grep -q "DEFINER con search_path no vacío: ninguna" <<< "$s" && grep -q "DEFINER ejecutables por anon/PUBLIC: ninguna" <<< "$s" || { grep -E "DEFINER (sin|con|ejecutables por anon)" <<< "$s" | cut -c1-300; return 1; }
}
OKS="${WORK}/ok"; : > "$OKS"
prueba() { # $1 = descripción, $2 = patrón de éxito, resto = comando (la salida se busca)
  local desc=$1 pat=$2; shift 2
  if "$@" >"$WORK/p.out" 2>&1 && grep -q -- "$pat" "$WORK/p.out"; then ok "$desc"; echo "$desc" >> "$OKS"; else echo "FALLO prueba: $desc"; grep -E "ERROR|ESPERABA|DETAIL|CONTEXT|FALLO|assert" "$WORK/p.out" | head -5 | cut -c1-240; return 1; fi
}
con_copia() { # $1 = nombre de la copia, $2... = función a ejecutar con la base copiada (con la fixture de personas/sesiones aplicada)
  local c=$1; shift
  PSQL postgres -c "create database $c template $DB" >/dev/null || fallo "no se pudo copiar la base"
  PSQL $c -f $D/fixture-sesion.sql >/dev/null 2>"$LOG" || { cat "$LOG"; fallo "fixture de sesiones en la copia $c"; }
  "$@" "$c"; local rc=$?; PSQL postgres -c "drop database $c" >/dev/null; return $rc
}

# ---------------------------------------------------------------- puntos de control (pruebas de cada tramo; las mismas que ya existían, ahora con TODA la cadena anterior presente)
cp_M_V() { FEL_CADENA_SIN_PRUEBAS=${FEL_CADENA_SIN_PRUEBAS:-0}
  prueba "M-A…M-V: pruebas funcionales multiempresa (permisos, aislamiento, RLS, secretos, acceso excepcional)" "PRUEBAS MULTIEMPRESA OK" PSQL $DB -f $D/prueba-multiempresa.sql || return 1
  prueba "M-F…M-H: establecimiento por usuario" "PRUEBAS ESTABLECIMIENTOS OK" PSQL $DB -f $D/prueba-establecimientos.sql || return 1
}
regresion_rol_app() { local c=$1
  PSQL postgres -c "alter role nexa_app login password 'prueba-local'" >/dev/null; PSQL postgres -c "alter role nexa_sys login password 'prueba-sys'" >/dev/null
  prueba "como nexa_app: rol restringido" "PRUEBAS DEL ROL nexa_app OK" PSQLAS nexa_app $c -f $D/prueba-rol-app.sql || return 1
  prueba "como nexa_app: sesión validada (suplantación, MFA, establecimientos, maestro)" "PRUEBAS DE SESIÓN VALIDADA OK" PSQLAS nexa_app $c -f $D/prueba-sesion-admin.sql || return 1
  prueba "como nexa_app: administración de establecimientos" "PRUEBAS DE ADMINISTRACIÓN DE ESTABLECIMIENTOS OK" PSQLAS nexa_app $c -f $D/prueba-admin-establecimientos.sql || return 1
  prueba "como nexa_app: envoltorios fel_ses_*" "PRUEBAS DE ENVOLTORIOS DE SESIÓN OK" PSQLAS nexa_app $c -f $D/prueba-envoltorios.sql || return 1
  prueba "como nexa_sys: solo fel_sys_*, sin tablas" "PRUEBAS DE NEXA_SYS OK" PSQLAS nexa_sys $c -f $D/prueba-nexa-sys.sql || return 1
  prueba "RLS de sesión viva (Data API)" "PRUEBAS RLS DE SESIÓN VIVA OK" PSQL $c -f $D/prueba-rls-sesion-viva.sql || return 1
  prueba "identidad de Auth y esquema api" "PRUEBAS DE IDENTIDAD DE AUTH Y ESQUEMA API OK" PSQL $c -f $D/prueba-api-identidad.sql || return 1
  prueba "lecturas por la Data API" "PRUEBAS DE LECTURAS POR LA DATA API OK" PSQL $c -f $D/prueba-api-lecturas.sql || return 1
  prueba "parámetros por clase" "PRUEBAS DE PARÁMETROS POR CLASE OK" PSQL $c -f $D/prueba-parametros.sql || return 1
  prueba "lecturas de documentos" "PRUEBAS DE LECTURAS DE DOCUMENTOS OK" PSQL $c -f $D/prueba-api-documentos.sql || return 1
  prueba "catálogo de prueba (20 conceptos, buscador, lector, RLS, idempotencia y retiro)" "PRUEBAS DEL CATÁLOGO DE PRUEBA OK" PSQL $c -f $D/prueba-catalogo-prueba.sql || return 1
  prueba "cierre local de R3" "PRUEBAS DE CIERRE LOCAL DE R3 OK" PSQL $c -f $D/prueba-cierre-r3.sql || return 1
  prueba "M-X: destinatarios de prueba, proveedor por empresa, estado de entrega" "PRUEBAS DE CORREO DESTINATARIOS OK" PSQL $c -f $D/prueba-correo-destinatarios.sql || return 1
  prueba "M-X2: consentimiento declarado en TEST (vigencia, baja, topes por día, aislamiento, auditoría)" "PRUEBAS DE CORREO CONSENTIMIENTO OK" PSQL $c -f $D/prueba-correo-consentimiento.sql || return 1
}
cp_M_E() { con_copia cp_e regresion_rol_app; }
# migración 32 (anulaciones de Digifact TEST) y plazo de anulación: DESPUÉS de M-E (los roles ya existen). La 32 se prueba sobre una copia con la fixture (privilegios por rol y recorrido como nexa_sys); el plazo, sobre la base de la cadena.
regresion_32() { prueba "mig32: privilegios por rol (nexa_sys ejecuta, nexa_app solo lee) y recorrido como nexa_sys (iniciar, doble inicio, cerrar, otra empresa)" "PRUEBAS DE LA MIGRACION 32 OK" PSQL "$1" -f docs/migracion-32/prueba-32.sql; }
cp_mig32() { con_copia cp_32 regresion_32 || return 1
  prueba "plazo de anulación: cinco parámetros internos, idempotente, sin salir a la Data API" "PRUEBAS DEL PLAZO DE ANULACION OK" PSQL $DB -f docs/migracion-plazo-anulacion/prueba-plazo.sql; }
regresion_w0() { prueba "api.mi_persona (M-W0)" "PRUEBAS DE api.mi_persona OK" PSQL "$1" -f $D/prueba-persona-auth.sql; }
cp_M_W0() { con_copia cp_w0 regresion_w0; }
# ---- BASE PARALELA CON DATOS desde M-W: la cadena principal no tiene datos (para que las reversiones se comparen por huella); M-W y lo que le sigue se prueban además CON la fixture de personas, empresas y sesiones aplicada ANTES de M-W
DATOS=datos; DATOS_ACTIVA=0
datos_crear() { PSQL postgres -c "drop database if exists $DATOS" >/dev/null; PSQL postgres -c "create database $DATOS template $DB" >/dev/null || fallo "no se pudo copiar la base"; PSQL $DATOS -f $D/fixture-sesion.sql >/dev/null 2>"$LOG" || { cat "$LOG"; fallo "fixture de sesiones en la base con datos"; }; DATOS_ACTIVA=1; }
datos_aplicar() { local id=$1 arch=$2 flags=$3 extra=(); [[ "$flags" == *respaldo* ]] && extra=(-v respaldo=confirmado); PSQL $DATOS --single-transaction "${extra[@]}" -f "$arch" >/dev/null 2>"$LOG" || { grep -E "ERROR|FALLO" "$LOG" | head -3; fallo "no se aplicó $id en la base CON DATOS"; }; }
guarda_respaldo_w() { if PSQL $DATOS --single-transaction -f $D/M-W_retiro_login_demo.sql >/dev/null 2>"$LOG"; then echo "FALLO: M-W se aplicó sin confirmar el respaldo"; return 1; fi; grep -q "falta -v respaldo=confirmado" "$LOG" && ok "M-W se niega sin -v respaldo=confirmado (con datos) y no cambia nada" || { cat "$LOG"; return 1; }; }
cp_M_W() {   # sobre la base CON DATOS, ya con M-W aplicada
  prueba "M-W con datos: tablas y envoltorios retirados, token propio rechazado, Auth intacto" "PRUEBAS DEL RETIRO DE LA SESIÓN PROPIA (M-W) OK" PSQL $DATOS -f $D/prueba-retiro-login-demo.sql || return 1
  prueba "tras M-W (con datos): identidad de Auth y esquema api" "PRUEBAS DE IDENTIDAD DE AUTH Y ESQUEMA API OK" PSQL $DATOS -f $D/prueba-api-identidad.sql || return 1
  prueba "tras M-W (con datos): lecturas por la Data API" "PRUEBAS DE LECTURAS POR LA DATA API OK" PSQL $DATOS -f $D/prueba-api-lecturas.sql || return 1
}
cp_M_CORE() {
  prueba "M-CORE: sesión de CORE = sesión real de Auth + arrendamiento, vínculos, apagado, privilegios (cadena sin datos)" "PRUEBAS DE M-CORE OK" PSQL $DB -f $D/prueba-core.sql || return 1
  prueba "M-CORE como nexa_app (conexión real): solo las fel_core_*, ninguna tabla" "PRUEBAS DE M-CORE COMO NEXA_APP OK" PSQLAS nexa_app $DB -f $D/prueba-core-roles.sql || return 1
  prueba "M-CORE como nexa_sys (conexión real): solo las fel_sys_core_*" "PRUEBAS DE M-CORE COMO NEXA_SYS OK" PSQLAS nexa_sys $DB -f $D/prueba-core-roles.sql || return 1
  if [ "$DATOS_ACTIVA" = 1 ]; then   # y CON datos (empresas, personas y sesiones previas de la fixture)
    prueba "M-CORE con datos existentes: pruebas de la base" "PRUEBAS DE M-CORE OK" PSQL $DATOS -f $D/prueba-core.sql || return 1
    prueba "tras M-CORE (con datos): api.mi_persona sigue en verde" "PRUEBAS DE api.mi_persona OK" PSQL $DATOS -f $D/prueba-persona-auth.sql || return 1
    prueba "tras M-CORE (con datos): identidad de Auth y esquema api" "PRUEBAS DE IDENTIDAD DE AUTH Y ESQUEMA API OK" PSQL $DATOS -f $D/prueba-api-identidad.sql || return 1
    prueba "tras M-CORE (con datos): lecturas por la Data API" "PRUEBAS DE LECTURAS POR LA DATA API OK" PSQL $DATOS -f $D/prueba-api-lecturas.sql || return 1
    prueba "tras M-CORE (con datos): RLS y sesión viva siguen cerrando (api.mi_persona con sesión revocada)" "PRUEBAS DE api.mi_persona OK" PSQL $DATOS -f $D/prueba-persona-auth.sql || return 1
  fi
}
diag_rol_app() {   # recuento INFORMATIVO de lo que nexa_app puede ejecutar (para distinguir envoltorios generados de funciones sueltas)
  PSQL $DB -At -c "select 'RECUENTO nexa_app: total=' || count(*) || ' ses=' || count(*) filter (where proname like 'fel\_ses\_%') || ' pla=' || count(*) filter (where proname like 'fel\_pla\_%') || ' adm=' || count(*) filter (where proname like 'fel\_adm\_%') || ' sys=' || count(*) filter (where proname like 'fel\_sys\_%') || ' otras=' || count(*) filter (where proname not like 'fel\_ses\_%' and proname not like 'fel\_pla\_%' and proname not like 'fel\_adm\_%' and proname not like 'fel\_sys\_%') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype and p.prokind = 'f' and has_function_privilege('nexa_app', p.oid, 'execute')"
}
verif_solo_lectura() { local f=$1; printf '%s\n' '\set ON_ERROR_STOP on' 'begin transaction read only;' "\\i $f" 'rollback;' > "$WORK/v.sql"; local s; s=$(PSQL $DB -f "$WORK/v.sql" 2>"$LOG") || { cat "$LOG"; return 1; }; ! grep -Eq '\| +f *$' <<< "$s"; }

# ---- M-Z2 (nivel de autenticación) y M-Z3 (dispositivos): pruebas SQL en copia con fixture, NINGUNA política RLS cambia, solo las funciones previstas cambian, y MUTACIONES de las defensas (cada una debe romper la prueba)
con_copia_datos() {   # como con_copia, pero desde la base paralela CON DATOS (tras M-W la fixture ya no puede aplicarse sobre la cadena sin datos: demo_credenciales se retiró)
  local c=$1; shift; PSQL postgres -c "create database $c template $DATOS" >/dev/null || fallo "no se pudo copiar la base con datos"
  "$@" "$c"; local rc=$?; PSQL postgres -c "drop database $c" >/dev/null; return $rc; }
regresion_nivel() { prueba "M-Z2: nivel de autenticación (apagado = como antes; emisor aal1 solo certifica; reforzada por código de correo NO es aal2; plataforma y aal2 real intactos)" "PRUEBAS DE NIVEL DE AUTENTICACIÓN (M-Z2) OK" PSQL "$1" -f $D/prueba-nivel-autenticacion.sql; }
mutacion_nivel() {   # $1 = nombre; $2 = archivo SQL con la función mutada; $3 = copia (la añade con_copia). La prueba DEBE fallar
  PSQL "$3" -f "$2" >/dev/null 2>"$LOG" || { cat "$LOG"; return 1; }
  if PSQL "$3" -f $D/prueba-nivel-autenticacion.sql >"$WORK/mut.out" 2>&1 && grep -q "PRUEBAS DE NIVEL DE AUTENTICACIÓN (M-Z2) OK" "$WORK/mut.out"; then echo "FALLO: la mutación «$1» NO fue detectada por la prueba"; return 1; fi
  ok "mutación detectada: $1"; }
mutaciones_nivel() {
  python3 - "$D/M-Z2_nivel_autenticacion.sql" "$D/reversion-M-Z2.sql" "$WORK" <<'PY' || return 1
import re, sys
src = open(sys.argv[1]).read(); rev = open(sys.argv[3 - 1]).read(); w = sys.argv[3]
bloque = src[src.index("create or replace function public.fel__reforzada()"):src.index("revoke all on function public.fel__reforzada()")]
muts = {
 "el emisor-aal1 vale para CUALQUIER rol": lambda b: b.replace("and v_rol = 'emisor' then return; end if;", "then return; end if;", 1),
 "se quita la exclusión del emisor en las operaciones sin_emisor_aal1": lambda b: b.replace("if v_emisor and public.fel__rol_en_empresa() = 'emisor' then raise exception", "if false then raise exception", 1),
 "la ventana del código de correo se ignora": lambda b: re.sub(r"and to_timestamp\(\(a ->> 'timestamp'\)::bigint\) >  now\(\) - make_interval\(mins => least\(greatest\(coalesce\(public\.fel__parametro\('auth_reforzada_ventana_min'\), 10\), 1\), 60\)::int\)", "and true", b, count=1),
 "la reforzada acepta el método password": lambda b: b.replace("a ->> 'method' = 'otp'", "a ->> 'method' in ('otp', 'password')", 1),
 "la reforzada no exige sesión viva": lambda b: b.replace("and public.fel__sesion_viva()\n     and exists", "and exists", 1),
 "el emisor obtiene la verificación reforzada": lambda b: b.replace("v_rol in ('propietario', 'administrador') and public.fel__reforzada()", "v_rol in ('propietario', 'administrador', 'emisor') and public.fel__reforzada()", 1),
 "la clase aal2 acepta la reforzada": lambda b: b.replace("if p_clase <> 'aal2' and (v_emisor or v_refz) then", "if (v_emisor or v_refz) then", 1),
 "las clases administrativas aceptan al emisor": lambda b: b.replace("if p_clase = 'fiscal_emision' and v_emisor and v_rol = 'emisor' then return; end if;", "if v_emisor and v_rol = 'emisor' then return; end if;", 1),
}
for i, (n, f) in enumerate(muts.items()):
    m = f(bloque)
    if m == bloque: sys.exit("la mutación no se aplicó: " + n)
    open(f"{w}/mut{i}.sql", "w").write("\\set ON_ERROR_STOP on\n" + m + "\n"); open(f"{w}/mut{i}.nom", "w").write(n)
# mutación de la política de MFA: vuelve la función de M-Y2 (el emisor con fiscal.certificar quedaría obligado a inscribir TOTP)
f = re.search(r"do \$m\$ begin.*?end \$m\$;", rev, re.S).group(0)
open(f"{w}/mut{len(muts)}.sql", "w").write("\\set ON_ERROR_STOP on\n" + f + "\n"); open(f"{w}/mut{len(muts)}.nom", "w").write("la política de MFA obliga al emisor con fiscal.certificar")
print(len(muts) + 1)
PY
  local n i; n=$(ls "$WORK"/mut*.sql | wc -l)
  for i in $(seq 0 $((n - 1))); do con_copia_datos cp_mut mutacion_nivel "$(cat "$WORK/mut$i.nom")" "$WORK/mut$i.sql" || return 1; done; }
cp_M_Z2() {
  [ "$DATOS_ACTIVA" = 1 ] || fallo "M-Z2 se prueba sobre la base con datos (tras M-W)"
  regresion_nivel $DATOS || return 1
  # ninguna política RLS cambia: las líneas P| de la huella son IDÉNTICAS a las de antes de M-Z2
  local previo=${APLICADOS[$((${#APLICADOS[@]} - 2))]}
  if diff <(grep '^P|' "$WORK/h.$previo") <(grep '^P|' "$WORK/h.M-Z2") >/dev/null && diff <(grep '^T|' "$WORK/h.$previo") <(grep '^T|' "$WORK/h.M-Z2") >/dev/null; then ok "M-Z2 NO cambia ninguna política RLS ni tabla (líneas P| y T| de la huella idénticas)"; else echo "FALLO: M-Z2 cambió políticas o tablas"; diff <(grep -E '^[PT]\|' "$WORK/h.$previo") <(grep -E '^[PT]\|' "$WORK/h.M-Z2") | head -5; return 1; fi
  # solo cambian las funciones previstas: los envoltorios reclasificados, la política de MFA y lo nuevo
  local cambiadas; cambiadas=$(diff <(grep '^F|' "$WORK/h.$previo") <(grep '^F|' "$WORK/h.M-Z2") | grep '^[<>]' | cut -d'|' -f2 | sed 's/(.*//' | sort -u | tr '\n' ' ')
  local inesperadas=""; for f in $cambiadas; do case "$f" in api.certificacion_iniciar|api.certificacion_solicitar|api.correo_consentir|api.operacion_desconocida|api.operacion_resolver|api.nivel_autenticacion|public.fel__rol_exige_mfa|public.fel__reforzada|public.fel__rol_en_empresa|public.fel__exigir_nivel) ;; api.miembro_actualizar|api.invitacion_registrar|api.invitacion_revocar|api.invitacion_registrar_est|api.empresa_datos_guardar|api.establecimiento_guardar|api.establecimiento_nombre|api.tipos_empresa_guardar|api.asignar|api.asignacion_revocar|api.supervisor|api.borrador_trasladar|api.correo_destinatario_agregar|api.correo_destinatario_baja|api.correo_destinatario_quitar|api.correo_config_guardar|api.correo_destinatarios_importar|api.logotipo_guardar|api.logotipo_quitar) ;; *) inesperadas="$inesperadas $f";; esac; done
  [ -z "$inesperadas" ] && ok "M-Z2 solo cambia las funciones previstas (reclasificadas: emisión, administrativas y marcas; política de MFA; nuevas)" || { echo "FALLO: funciones cambiadas que M-Z2 no debía tocar:$inesperadas"; return 1; }
  mutaciones_nivel || return 1
  regresion_post_nivel $DATOS; }
# (las pruebas de correo M-X/M-X2 y de logotipo usan los envoltorios con token que M-W retira: corren en su punto de la cadena, ANTES de M-W, y aceptan fel__exigir_aal2 o fel__exigir_nivel)
regresion_post_nivel() { prueba "tras M-Z2: identidad de Auth y esquema api siguen en verde" "PRUEBAS DE IDENTIDAD DE AUTH Y ESQUEMA API OK" PSQL "$1" -f $D/prueba-api-identidad.sql || return 1
  prueba "tras M-Z2: parámetros por clase (los nuevos son internos: no salen de la base)" "PRUEBAS DE PARÁMETROS POR CLASE OK" PSQL "$1" -f $D/prueba-parametros.sql || return 1
  if [ -f $D/prueba-cuentas-auth.sql ]; then prueba "tras M-Z2: política de MFA e invitaciones (M-Y2)" "CUENTAS CON SUPABASE AUTH (M-Y2) OK" PSQL "$1" -f $D/prueba-cuentas-auth.sql || return 1; fi; }
regresion_dispositivos() { prueba "M-Z3: dispositivos reconocidos (registro con verificación reciente, caducidad, límite, revocación propia y de administrador, sesiones, aislamiento) " "PRUEBAS DE DISPOSITIVOS RECONOCIDOS (M-Z3) OK" PSQL "$1" -f $D/prueba-dispositivos.sql; }
cp_M_Z3() { regresion_dispositivos $DATOS || return 1
  local previo=${APLICADOS[$((${#APLICADOS[@]} - 2))]}
  local nuevas; nuevas=$(diff <(grep '^P|' "$WORK/h.$previo") <(grep '^P|' "$WORK/h.M-Z3") | grep '^<' | wc -l)
  [ "$nuevas" = 0 ] && ok "M-Z3 no quita ni cambia ninguna política existente (solo agrega las de su tabla)" || { echo "FALLO: M-Z3 modificó políticas existentes"; return 1; }; }

regresion_limites() { prueba "M-Z4: límites del correo de autenticación (espera creciente, topes por persona y proyecto, alerta al 80 %, bloqueo seguro, aislamiento, sin ampliaciones automáticas)" "PRUEBAS DE LÍMITES DEL CORREO DE AUTENTICACIÓN (M-Z4) OK" PSQL "$1" -f $D/prueba-auth-correos.sql; }
mutacion_limites() {   # la prueba de límites DEBE fallar con la función mutada
  PSQL "$3" -f "$2" >/dev/null 2>"$LOG" || { cat "$LOG"; return 1; }
  if PSQL "$3" -f $D/prueba-auth-correos.sql >"$WORK/zmut4.out" 2>&1 && grep -q "PRUEBAS DE LÍMITES DEL CORREO DE AUTENTICACIÓN (M-Z4) OK" "$WORK/zmut4.out"; then echo "FALLO: la mutación «$1» NO fue detectada por la prueba de límites"; return 1; fi
  ok "mutación detectada (M-Z4): $1"; }
mutaciones_limites() {
  python3 - "$D/M-Z4_limites_correo_autenticacion.sql" "$WORK" <<'PY' || return 1
import sys
src = open(sys.argv[1]).read(); w = sys.argv[2]
bloque = src[src.index("create or replace function api.auth_correo_reservar"):src.index("-- para el `tick` de nexa-sys")]
muts = {
 "el tope diario del proyecto no se aplica": lambda b: b.replace("if n_t >= v_dt then", "if false then", 1),
 "el tope por hora de la persona no se aplica": lambda b: b.replace("if n_h >= v_hp then", "if false then", 1),
 "la espera creciente no se aplica": lambda b: b.replace("if now() < v_hasta then", "if false then", 1),
 "la alerta del 80 % no se audita": lambda b: b.replace("if v_alerta and not exists", "if false and not exists", 1),
 "la empresa ve las cifras del proyecto": lambda b: b.replace("|| case when v_plat then", "|| case when true then", 1),
 "el estado lo ve quien no tiene permiso": lambda b: b.replace("if not v_plat and not public.fel_tiene_permiso(v_e, 'usuarios.gestionar') then", "if false then", 1),
 "el tipo de correo no se valida": lambda b: b.replace("if p_tipo is distinct from 'codigo_reforzada' then", "if false then", 1),
}
for i, (n, f) in enumerate(muts.items()):
    m = f(bloque)
    if m == bloque: sys.exit("la mutación no se aplicó: " + n)
    open(f"{w}/zmut4_{i}.sql", "w").write("\\set ON_ERROR_STOP on\n" + m + "\n"); open(f"{w}/zmut4_{i}.nom", "w").write(n)
print(len(muts))
PY
  local n i; n=$(ls "$WORK"/zmut4_*.sql | wc -l)
  for i in $(seq 0 $((n - 1))); do con_copia_datos cp_mutz4 mutacion_limites "$(cat "$WORK/zmut4_$i.nom")" "$WORK/zmut4_$i.sql" || return 1; done; }
cp_M_Z8() { prueba "M-Z8: índices del flujo (existen y las lecturas devuelven lo mismo)" "PRUEBAS DE M-Z8 (ÍNDICES DEL FLUJO) OK" PSQL $DATOS -f $D/prueba-indices-flujo.sql || return 1
  local previo=${APLICADOS[$((${#APLICADOS[@]} - 2))]}
  [ "$(diff <(grep -E '^[PT]\|' "$WORK/h.$previo") <(grep -E '^[PT]\|' "$WORK/h.M-Z8") | grep -c '^[<>]')" = 0 ] && ok "M-Z8 no cambia ninguna política ni tabla (solo índices)" || { echo "FALLO: M-Z8 cambió políticas o tablas"; return 1; }; }
cp_M_Z9() { prueba "M-Z9: idempotencia por solicitud (mismo contenido, contenido distinto, otra persona, sin huecos, privilegios)" "PRUEBAS DE M-Z9 (IDEMPOTENCIA POR SOLICITUD) OK" PSQL $DATOS -f $D/prueba-idempotencia-solicitud.sql || return 1
  concurrencia_solicitud || return 1; }
# dos SESIONES REALES a la vez con el mismo identificador: la segunda espera al índice único, recupera el documento de la primera y NO crea otro
concurrencia_solicitud() {
  local f a e c s h; f=$(PSQL $DATOS -At -c "select m.user_id || '|' || m.empresa_id || '|' || coalesce((select id::text from public.clientes c where c.empresa_id = m.empresa_id limit 1), '') from public.miembros m join public.rol_permisos rp on rp.rol = m.rol and rp.permiso = 'borradores.crear' where m.activo limit 1" | head -1)
  a=${f%%|*}; e=${f#*|}; e=${e%%|*}; c=${f##*|}; s=$(cat /proc/sys/kernel/random/uuid); h=$(printf 'c%.0s' $(seq 64))
  cat > "$WORK/carrera.sql" <<SQL
select public.fel_op_documento_guardar_solicitud('$a', '$e', '$s', '$h', null, current_date, 'carrera', jsonb_build_array(jsonb_build_object('orden', 1, 'descripcion', 'Servicio', 'cantidad', 1, 'precio_unitario', 10)), 10, 0, 10, '{"oficial":false}'::jsonb, 'CF', 'CF', 'CARRERA $s') ->> 'repetida';
SQL
  { echo "begin;"; cat "$WORK/carrera.sql"; echo "select pg_sleep(3);"; echo "commit;"; } > "$WORK/carrera.A.sql"
  ( PSQL $DATOS -At -f "$WORK/carrera.A.sql" > "$WORK/carrera.A" 2>&1 ) & local pa=$!
  sleep 1; local t0=$SECONDS; PSQL $DATOS -At -f "$WORK/carrera.sql" > "$WORK/carrera.B" 2>&1; local dt=$((SECONDS - t0)); wait $pa
  local n; n=$(PSQL $DATOS -At -c "select count(*) from public.documentos where empresa_id = '$e' and solicitud_id = '$s'")
   local k; k=$(PSQL $DATOS -At -c "select count(*) from public.clientes where empresa_id = '$e' and nombre = 'CARRERA $s'")
  if [ "$n" = 1 ] && [ "$k" = 1 ] && grep -q '^false$' "$WORK/carrera.A" && grep -q '^true$' "$WORK/carrera.B" && [ "$dt" -ge 1 ]; then ok "concurrencia real: la segunda sesión esperó al índice único (${dt} s), recuperó el documento de la primera y hay UN solo documento"; echo "prueba de concurrencia M-Z9" >> "$OKS"
  else echo "FALLO concurrencia: documentos=$n A=$(tr '\n' ' ' < "$WORK/carrera.A") B=$(tr '\n' ' ' < "$WORK/carrera.B") espera=${dt}s"; return 1; fi; }
cp_M_Z10() { prueba "M-Z10: api.documento_guardar_solicitud existe, solo la ejecuta authenticated y no recibe actor ni empresa" "PRUEBAS DE M-Z10 OK" PSQL $DATOS -f $D/prueba-api-guardar-solicitud.sql || return 1; }
cp_M_Z11() { prueba "M-Z11: api.estado_basico (solo establecimientos y parámetros, idénticos a estado_catalogos; solo authenticated; SECURITY INVOKER)" "PRUEBAS DE M-Z11 OK" PSQL $DATOS -f $D/prueba-api-estado-basico.sql || return 1; }
cp_M_Z12() { prueba "M-Z12: canal real de la certificación (ayudante DEFINER acotado a la empresa de la sesión; listado INVOKER)" "PRUEBAS DE M-Z12 OK" PSQL $DATOS -f $D/prueba-canal-certificacion.sql || return 1; }
cp_M_Z13() { prueba "M-Z13: el ayudante del canal exige permiso y alcance de documentos (solo authenticated; DEFINER con search_path fijo)" "PRUEBAS DE M-Z13 OK" PSQL $DATOS -f $D/prueba-canal-alcance.sql || return 1; prueba "M-Z13 con datos aislados: personas, empresas, establecimientos y permisos distintos; acceso directo al ayudante" "PRUEBAS DE M-Z13 CON DATOS OK" PSQL $DATOS -f $D/prueba-canal-alcance-datos.sql || return 1; }
cp_M_Z14() { prueba "M-Z14: registro de proveedor y ambiente por operación (restricciones, inmutabilidad, relleno solo con evidencia, ayudante)" "PRUEBAS DE M-Z14 OK" PSQL $DATOS -f $D/prueba-ambiente-operacion.sql || return 1; }
cp_M_Z15() { prueba "M-Z15: proveedor y ambiente obligatorios (NOT NULL, valores válidos, nexa_app sin UPDATE de esas columnas)" "PRUEBAS DE M-Z15 OK" PSQL $DATOS -f $D/prueba-ambiente-obligatorio.sql || return 1; }
cp_M_Z16() { prueba "M-Z16: límite mensual de CORE (bloquea preparada→enviando en el tope; solo certificadas del mes GT y en vuelo; sin límite no bloquea; superficie cerrada)" "PRUEBAS DE M-Z16 OK" PSQL $DATOS -f $D/prueba-limite-mensual.sql || return 1; }
cp_M_Z17() { prueba "M-Z17: nexa_app lee los tipos certificables en TEST (FACT y NCRE); authenticated y anon sin acceso" "PRUEBAS DE M-Z17 OK" PSQL $DATOS -f $D/prueba-tipos-test-lectura.sql || return 1; }
cp_M_Z18() { prueba "M-Z18: no se anula con nota vigente o en vuelo; una nota no se envía si su origen ya no está vigente" "PRUEBAS DE M-Z18 OK" PSQL $DATOS -f $D/prueba-notas-anulacion.sql || return 1; }
cp_M_Z19() { prueba "M-Z19: control de facturación (sin bloqueo por omisión, bloqueo opcional, anulaciones cuentan, exceso) y RECI certificable en TEST" "PRUEBAS DE M-Z19 OK" PSQL $DATOS -f $D/prueba-control-facturacion.sql || return 1; }
cp_M_Z21() { prueba "M-Z21: NDEB certificable en TEST (nunca «de verdad»); los pendientes siguen bloqueados" "PRUEBAS DE M-Z21 OK" PSQL $DATOS -f $D/prueba-nota-debito-test.sql || return 1; }
cp_M_Z22() { prueba "M-Z22: FPEQ certificable en TEST (nunca «de verdad»); FCAM y FESP siguen bloqueados" "PRUEBAS DE M-Z22 OK" PSQL $DATOS -f $D/prueba-pequeno-contribuyente-test.sql || return 1; }
cp_M_Z24() { prueba "M-Z24: FPEQ certificable de verdad (solo FACT y FPEQ); los demás no cambian" "PRUEBAS DE M-Z24 OK" PSQL $DATOS -f $D/prueba-pequeno-contribuyente-real.sql || return 1; }
cp_M_Z26() { prueba "M-Z26: cada estado de WhatsApp guarda su hora; historial con horas; tabla cerrada" "PRUEBAS DE M-Z26 OK" PSQL $DATOS -f $D/prueba-whatsapp-horas-estado.sql || return 1; }
cp_M_Z28() { prueba "M-Z28: registro de revisiones solo insertar y cerrado; funciones acotadas" "PRUEBAS DE M-Z28 OK" PSQL $DATOS -f $D/prueba-marcar-revisada.sql || return 1; }
cp_M_Z27() { prueba "M-Z27: ayudante «revisar» cerrado y usado por el listado" "PRUEBAS DE M-Z27 OK" PSQL $DATOS -f $D/prueba-revisar-dudosas.sql || return 1; }
cp_M_Z6() { prueba "M-Z6: el emisor tiene exactamente los permisos del ciclo y ninguno de administración" "PRUEBAS DE M-Z6 OK" PSQL $DATOS -f $D/prueba-emisor-ciclo.sql || return 1; }
cp_M_Z7() { prueba "M-Z7: nexa_app lee el catálogo de tipos (solo SELECT, política propia, RLS activa)" "PRUEBAS DE M-Z7 OK" PSQL $DATOS -f $D/prueba-catalogo-tipos.sql || return 1; }
cp_M_Z25() { prueba "M-Z25: authenticated usa el esquema de datos; nada abierto a anon" "PRUEBAS DE M-Z25 OK" PSQL $DATOS -f $D/prueba-uso-esquema.sql || return 1; }
cp_M_Z23() { prueba "M-Z23: candado de producción (empresa habilitada por la plataforma y tipo habilitado de verdad; TEST igual)" "PRUEBAS DE M-Z23 OK" PSQL $DATOS -f $D/prueba-candado-produccion.sql || return 1; }
cp_M_Z20() { prueba "M-Z20: el recibo se revisa sin el tipo de Digifact; con tipo, solo valores válidos" "PRUEBAS DE M-Z20 OK" PSQL $DATOS -f $D/prueba-recibo-sin-tipo.sql || return 1; }
cp_M_Z4() { regresion_limites $DATOS || return 1
  mutaciones_limites || return 1
  local previo=${APLICADOS[$((${#APLICADOS[@]} - 2))]}
  local quitadas; quitadas=$(diff <(grep '^P|' "$WORK/h.$previo") <(grep '^P|' "$WORK/h.M-Z4") | grep '^<' | wc -l)
  [ "$quitadas" = 0 ] && ok "M-Z4 no quita ni cambia ninguna política existente (su tabla no lleva políticas: todo por funciones)" || { echo "FALLO: M-Z4 modificó políticas existentes"; return 1; }; }

# ---------------------------------------------------------------- APLICAR
# Desde M-W se mantiene además una base paralela CON DATOS (fixture aplicada antes de M-W): recibe los mismos pasos y las mismas pruebas de regresión.
aplicar_cadena() {
  local i id arch flags extra f cp
  APLICADOS=(); OMITIDO=(); DATOS_ACTIVA=0; PSQL postgres -c "drop database if exists $DATOS" >/dev/null
  echo "== APLICAR la cadena (${#P_ID[@]} pasos en orden; una transacción cada uno)"
  for i in "${!P_ID[@]}"; do
    id=${P_ID[$i]}; arch=${P_ARCH[$i]}; flags=${P_FLAGS[$i]}
    if [ "$id" != base ] && [ ! -f "$arch" ]; then
      if [ "${P_OPC[$i]}" = 1 ]; then echo "OMITE $id (aún no existe: $arch)"; OMITIDO[$id]=1; continue; fi; fallo "falta $arch"; fi
    if [[ "$flags" == *corte* && "${FEL_CADENA_SIN_MP:-0}" = 1 ]]; then echo "OMITE $id (FEL_CADENA_SIN_MP=1)"; OMITIDO[$id]=1; continue; fi
    if [ "$id" = M-W ]; then datos_crear; [ "${FEL_CADENA_SIN_PRUEBAS:-0}" = 1 ] || guarda_respaldo_w || fallo "guarda de respaldo de M-W"; fi
    if [ "$id" = base ] && [ -f "$WORK/base.hecha" ]; then APLICADOS+=("$id"); ok "base ya aplicada (no se revierte: es la línea de partida)"; continue; fi
    if [ "$id" = base ]; then for f in supabase/migrations/*.sql; do PSQL $DB --single-transaction -f "$f" >/dev/null 2>"$LOG" || { cat "$LOG"; fallo "migración $f"; }; done; : > "$WORK/base.hecha"
    else extra=(); [[ "$flags" == *respaldo* ]] && extra=(-v respaldo=confirmado)
      PSQL $DB --single-transaction "${extra[@]}" -f "$arch" >/dev/null 2>"$LOG" || { grep -E "ERROR|FALLO|PRECONDICI" "$LOG" | head -4; fallo "no se aplicó $id"; }
    fi
    APLICADOS+=("$id"); huella "$id"
    gate_definer || fallo "tras $id: hay funciones SECURITY DEFINER sin search_path vacío o ejecutables por anon/PUBLIC"
    ok "$id aplicado · invariantes SECURITY DEFINER · huella estructural registrada ($(wc -l < "$WORK/h.$id") objetos)"
    [ "$id" = M-C ] && { verif_solo_lectura "$PWD/$D/verificacion.sql" && ok "verificación posterior de M-A…M-D (solo lectura): todas las filas ok" || fallo "verificacion.sql tiene filas ok = f"; }
    [ "$id" = correo ] && { verif_solo_lectura "$PWD/docs/migracion-correo/verificacion-correo.sql" && ok "verificación del correo (solo lectura)" || fallo "verificacion-correo.sql"; }
    [ "$id" = mig31 ] && { verif_solo_lectura "$PWD/docs/migracion-31/verificacion-31.sql" && ok "verificación de la migración 31 (solo lectura)" || fallo "verificacion-31.sql"; }
    [ "$id" = M-E ] && diag_rol_app
    [ -n "${FEL_CADENA_PARAR_EN:-}" ] && [ "$id" = "$FEL_CADENA_PARAR_EN" ] && { echo "PARADA tras $id (FEL_CADENA_PARAR_EN)"; return 0; }
    if [ "$DATOS_ACTIVA" = 1 ] && [ "$id" != base ]; then datos_aplicar "$id" "$arch" "$flags"; fi   # la base paralela con datos recibe el mismo paso (M-W y lo siguiente)
    if [ "${FEL_CADENA_SIN_PRUEBAS:-0}" != 1 ]; then cp="cp_${id//-/_}"; if declare -F "$cp" >/dev/null; then "$cp" || fallo "punto de control de $id"; fi; fi
  done
}

# ---------------------------------------------------------------- REVERTIR (inversa completa)
revertir_cadena() {
  local r cub id previo idx k mal=0 rc
  echo "== REVERTIR en orden inverso (huella estricta tras cada paso reversible; al final, igual a «base»)"
  PSQL postgres -c "drop database if exists $DATOS" >/dev/null; DATOS_ACTIVA=0   # los roles (nexa_app, nexa_sys) son del clúster: la base paralela con datos debe desaparecer antes de poder retirarlos
  for r in "${!R_ID[@]}"; do
    local aplicados_cub=() primero=""
    for id in ${R_CUBRE[$r]//,/ }; do [ -n "${OMITIDO[$id]:-}" ] && continue; for k in "${APLICADOS[@]}"; do [ "$k" = "$id" ] && { aplicados_cub+=("$id"); [ -z "$primero" ] && primero=$id; }; done; done
    [ "${#aplicados_cub[@]}" = 0 ] && { echo "OMITE reversión ${R_ID[$r]} (el paso no se aplicó)"; continue; }
    PSQL $DB -f "${R_ARCH[$r]}" >/dev/null 2>"$LOG" || { grep -E "ERROR|FALLO|REVERSI|DETAIL" "$LOG" | head -4; fallo "falló la reversión ${R_ID[$r]}"; }
    huella actual
    if [ "${R_MODO[$r]}" = estricta ]; then
      previo=""; for k in "${!APLICADOS[@]}"; do [ "${APLICADOS[$k]}" = "$primero" ] && { [ "$k" -gt 0 ] && previo=${APLICADOS[$((k - 1))]}; }; done
      if comparar "$previo" "tras revertir ${R_ID[$r]}"; then ok "reversión ${R_ID[$r]}: la huella queda IGUAL a la anterior a «$primero» (tras «$previo»)"; else echo "FALLO reversión ${R_ID[$r]}: no deja la estructura anterior"; mal=1; fi
    else ok "reversión ${R_ID[$r]} aplicada"; fi
    gate_definer || { echo "FALLO: tras revertir ${R_ID[$r]} quedan funciones DEFINER sin search_path vacío o ejecutables por anon/PUBLIC"; mal=1; }
  done
  huella actual
  if comparar base "estado final"; then ok "cadena completamente revertida: la huella estructural es IGUAL a la de las migraciones base"; else echo "FALLO: tras revertir todo, la estructura difiere de «base»"; mal=1; fi
  [ "$mal" = 0 ] || fallo "la reversión inversa completa NO es exacta (ver diferencias arriba)"
}

# ---------------------------------------------------------------- ejecución
case "$MODO" in
  aplicar) aplicar_cadena;;
  core) FEL_CADENA_SIN_PRUEBAS=1 aplicar_cadena; cp_M_CORE;;   # solo la cadena y las pruebas de M-CORE (iteración rápida)
  revertir) fallo "«revertir» solo se ejecuta tras aplicar: usa «todo»";;
  todo) aplicar_cadena; revertir_cadena; echo "== REAPLICAR (se puede volver a aplicar tras revertir)"; aplicar_cadena; ok "la cadena completa se reaplica limpia tras revertirla";;
esac
echo "CADENA DE MIGRACIONES ($MODO) OK · pruebas ejecutadas: $(wc -l < "$OKS")"
