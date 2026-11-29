#!/usr/bin/env bash
# Construye fel/dist-navegador/: la demostración SIMULADA de NEXA FEL que corre ENTERA en el navegador (Web Worker + PGlite), sin servidor y sin Supabase.
# NO sube nada y no usa credenciales. Requiere node ≥ 18 y red SOLO para `npm ci` (esbuild, PGlite 0.2.17, buffer: versiones fijas en package-lock.json).
#   bash fel/tools/construir-demo-navegador.sh            construye
#   bash fel/tools/construir-demo-navegador.sh --probar   construye y ejecuta la prueba de navegador (Playwright + servidor estático sin backend; ≈ 6 min por la espera del límite de correo)
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"; NAV="$RAIZ/demo-facturacion/navegador"
command -v node >/dev/null || { echo "Falta node (≥ 18)." >&2; exit 1; }
cd "$NAV"
if [ ! -d node_modules/esbuild ] || [ ! -d node_modules/@electric-sql/pglite ]; then npm ci --no-audit --no-fund --ignore-scripts; fi
node build.mjs
if [ "${1:-}" = "--probar" ]; then
  export FEL_DIST="$RAIZ/dist-navegador"
  # Playwright: el del proyecto de pruebas si existe; si no, el global
  [ -z "${NODE_PATH:-}" ] && for d in /opt/node-tools/node_modules /usr/local/lib/node_modules_global /usr/lib/node_modules; do [ -d "$d/playwright" ] && export NODE_PATH="$d" && break; done
  node pruebas/e2e_navegador.cjs
fi
