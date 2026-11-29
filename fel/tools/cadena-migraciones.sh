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
case "$MODO" in aplicar|revertir|todo|core) ;; *) fallo "modo desconocido: $MODO";; esac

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
  prueba "cierre local de R3" "PRUEBAS DE CIERRE LOCAL DE R3 OK" PSQL $c -f $D/prueba-cierre-r3.sql || return 1
}
cp_M_E() { con_copia cp_e regresion_rol_app; }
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
