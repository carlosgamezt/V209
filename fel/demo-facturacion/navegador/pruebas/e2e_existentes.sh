#!/usr/bin/env bash
# Ejecuta e2e EXISTENTES de fel/demo-facturacion/tests contra el dist-navegador servido por un servidor ESTATICO (FEL_DEMO_URL; sin backend), sin reescribirlos.
# Cada e2e arranca por omision su propio servidor Deno; con FEL_DEMO_URL usa la URL dada (parametro agregado a su arrancar(); sin la variable nada cambia).
# Limites conocidos (la base vive en CADA pestaña/contexto del navegador, no en un servidor compartido): los e2e que crean datos en un contexto y los leen en otro, que
# reinician el servidor entre vistas, que usan APIRequestContext (`c.request.post`) o que interceptan /api/ con page.route (el puente atiende /api/ dentro de la pagina: no hay red que interceptar) no son aplicables.
# Resultado medido (Chromium): e2e_identificacion PASA sin cambios. Probados y NO aplicables por diseño: e2e_receptor (page.route sobre /api/), e2e_movil (crea el documento en un contexto y lo abre en otro),
# e2e_paginacion (APIRequestContext → el servidor estático responde 501), e2e_correo_destinatarios (recarga la página tras iniciar sesión: en memoria se pierde la sesión; además page.route sobre /api/),
# e2e_fecha_emision y e2e_rediseno/e2e_vistas (fallan por lo anterior o por el diseño a 320 px con la tipografía real; ver README), e2e_tipos (no concluyó).
#   bash e2e_existentes.sh [e2e_identificacion e2e_vistas …]      (por omision: e2e_identificacion; los demas se pueden intentar pasandolos como argumentos)
set -uo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; DIST="${FEL_DIST:-$AQUI/../../../dist-navegador}"; TESTS="$AQUI/../../tests"
[ -z "${NODE_PATH:-}" ] && for d in /opt/node-tools/node_modules /usr/local/lib/node_modules_global /usr/lib/node_modules; do [ -d "$d/playwright" ] && export NODE_PATH="$d" && break; done
LISTA=("$@"); [ ${#LISTA[@]} -eq 0 ] && LISTA=(e2e_identificacion)
LOG="$(mktemp)"; python3 "$AQUI/../servir_estatico.py" "$DIST" 0 > "$LOG" & SRV=$!; trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 50); do grep -q ESCUCHANDO "$LOG" && break; sleep 0.2; done
export FEL_DEMO_URL="http://127.0.0.1:$(awk '/ESCUCHANDO/{print $2}' "$LOG")"
mal=0; for t in "${LISTA[@]}"; do
  if timeout "${FEL_E2E_TIMEOUT:-900}" node "$TESTS/$t.cjs" >"$LOG.$t" 2>&1; then echo "OK    $t"; else echo "FALLA $t  ($(tail -n 3 "$LOG.$t" | tr '\n' ' ' | cut -c1-240))"; mal=1; fi
done; exit $mal
