#!/bin/bash
# Comprueba que el modo oscuro esté completo y al día en TODAS las apps de nexa/:
# 1) cada app con apple/tema.js tiene su hoja oscura, 2) las hojas coinciden con las hojas claras actuales
# (si alguien cambió estilos sin regenerar, falla), 3) avisa de pantallas .html que aún no cargan tema.js.
set -e; cd "$(dirname "$0")/../.."
python3 pruebas/oscuro/generar_todo.py >/dev/null
if ! git diff --quiet -- 'nexa/apple/oscuro-*.css'; then
  echo "FALLO: las hojas oscuras no estaban al día. Ya se regeneraron: revisa y agrega nexa/apple/oscuro-*.css al commit."; git diff --stat -- 'nexa/apple/oscuro-*.css'; exit 1; fi
for f in nexa/*.html; do grep -q 'apple/tema.js' "$f" || echo "Aviso: $f no carga apple/tema.js (no tendrá modo oscuro)"; done
echo "OK: hojas oscuras al día"
