#!/usr/bin/env bash
# Construye la VISTA PREVIA de NEXA Hotel en modo DEMOSTRACIÓN: datos ficticios, sin Supabase, sin config.js ni claves, sin conexión a producción.
# Uso: bash hotel/vista-previa/construir.sh <carpeta-salida>
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${1:?carpeta de salida}"; rm -rf "$OUT"; mkdir -p "$OUT/apple"
python3 - "$OUT/index.html" <<'PY'
import sys
s = open('nexa/hotel.html', encoding='utf-8').read()
a = '<script src="config.js"></script><script src="supabase.js"></script>'
assert s.count(a) == 1, 'no se encontró la carga de config.js/supabase.js'
s = s.replace(a, '<script>window.HOT_DEMO=1</script>').replace('<head>', '<head><meta name="robots" content="noindex,nofollow">', 1)
open(sys.argv[1], 'w', encoding='utf-8').write(s)
PY
cp nexa/apple/hotel.css nexa/apple/nexa-apple-v48.css nexa/apple/nexa-apple-fijo.css nexa/apple/InterVariable.woff2 "$OUT/apple/"
cp nexa/apple-touch-icon.png nexa/icon-192.png "$OUT/"
printf '/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n' > "$OUT/_headers"
# guardas: nada de Supabase ni claves en lo publicado
if grep -rIl -E 'supabase\.co|PA_CONFIG *=|eyJhbGci|service_role' "$OUT"; then echo "PROHIBIDO: la vista previa contiene referencias a Supabase o claves"; exit 1; fi
grep -q 'window.HOT_DEMO=1' "$OUT/index.html" || { echo "PROHIBIDO: falta el modo demostración"; exit 1; }
[ ! -e "$OUT/config.js" ] && [ ! -e "$OUT/supabase.js" ] || { echo "PROHIBIDO: config.js o supabase.js en la vista previa"; exit 1; }
echo "Vista previa construida en $OUT ($(find "$OUT" -type f | wc -l) archivos, modo demostración)."
