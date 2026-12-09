#!/usr/bin/env bash
# Construye la VISTA PREVIA (ENLACE DE DEMOSTRACIÓN) de NEXA Hotel desde nexa/hotel.html: datos ficticios con la estructura de Hotel Del Río, sin sesión, sin config.js ni claves.
# Único contacto con un servidor: el registro de uso (función hotel-demo, solo su dirección pública; sin claves). Sin REG_URL (o REG_URL=no) se construye sin registro.
# Uso: bash hotel/vista-previa/construir.sh <carpeta-salida>
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${1:?carpeta de salida}"; rm -rf "$OUT"; mkdir -p "$OUT/apple" "$OUT/marcas/hotel-del-rio"
BASE="$(sed -n "s/^ *url: *'\(https:\/\/[a-z0-9]\{20\}\.supabase\.co\)'.*/\1/p" nexa/config.js | head -1)"
REG="${REG_URL:-$BASE/functions/v1/hotel-demo}"; [ "$REG" = no ] && REG=""
[ -z "$REG" ] || [[ "$REG" =~ ^(https://[a-z0-9]{20}\.supabase\.co|http://127\.0\.0\.1:[0-9]{2,5})/functions/v1/hotel-demo$ ]] || { echo "PROHIBIDO: dirección de registro no válida"; exit 1; }
python3 - "$OUT/index.html" "$REG" <<'PY'
import sys, json
s = open('nexa/hotel.html', encoding='utf-8').read()
a = '<script src="config.js"></script><script src="supabase.js"></script>'
assert s.count(a) == 1, 'no se encontró la carga de config.js/supabase.js'
reg = sys.argv[2]
s = s.replace(a, '<script>window.HOT_DEMO=1' + (';window.HOT_DEMO_REG=' + json.dumps(reg) if reg else '') + '</script><script src="demo-rio.js"></script>')
b = 'function semilla(){'
assert s.count(b) == 1, 'no se encontró semilla()'
s = s.replace(b, b + 'if(window.semillaRio)return window.semillaRio();')
assert s.count('</body></html>') == 1
s = s.replace('</body></html>', ('<script src="registro.js"></script>' if reg else '') + '<script src="recibo-whatsapp.js"></script><script src="paseo.js"></script><script src="bienvenida.js"></script></body></html>')
s = s.replace('<title>NEXA Hotel</title>', '<title>Demostración · Nexa Hotel</title>').replace('<head>', '<head><meta name="robots" content="noindex,nofollow">', 1)
open(sys.argv[1], 'w', encoding='utf-8').write(s)
PY
cp hotel/vista-previa/demo-rio.js hotel/vista-previa/bienvenida.js hotel/vista-previa/recibo-whatsapp.js hotel/vista-previa/paseo.js "$OUT/"; [ -z "$REG" ] || cp hotel/vista-previa/registro.js "$OUT/"
cp nexa/apple/hotel.css nexa/apple/nexa-apple-v48.css nexa/apple/nexa-apple-fijo.css nexa/apple/InterVariable.woff2 nexa/apple/tema.js nexa/apple/oscuro-hotel.css "$OUT/apple/"
cp nexa/marcas/hotel-del-rio/logo.svg nexa/marcas/hotel-del-rio/icono.svg "$OUT/marcas/hotel-del-rio/"
cp nexa/apple-touch-icon.png nexa/icon-192.png "$OUT/"
printf '/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n' > "$OUT/_headers"
# guardas: ninguna clave ni configuración de NEXA; la única dirección de Supabase permitida es la de la función hotel-demo
if grep -rIl -E 'eyJhbGci|service_role|sb_secret|sb_publishable|PA_CONFIG *=' "$OUT"; then echo "PROHIBIDO: la vista previa contiene claves o configuración de NEXA"; exit 1; fi
if grep -rIoh -E 'https://[a-z0-9.-]*supabase\.co[^"'"'"' ]*' "$OUT" | grep -v -E '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/hotel-demo$' | grep -q .; then echo "PROHIBIDO: otra dirección de Supabase en la vista previa"; exit 1; fi
grep -q 'window.HOT_DEMO=1' "$OUT/index.html" || { echo "PROHIBIDO: falta el modo demostración"; exit 1; }
[ ! -e "$OUT/config.js" ] && [ ! -e "$OUT/supabase.js" ] || { echo "PROHIBIDO: config.js o supabase.js en la vista previa"; exit 1; }
echo "Vista previa construida en $OUT ($(find "$OUT" -type f | wc -l) archivos, modo demostración, registro: ${REG:+activo}${REG:-apagado})."
