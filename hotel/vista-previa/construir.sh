#!/usr/bin/env bash
# Construye la VISTA PREVIA (ENLACE DE DEMOSTRACIÓN) de NEXA Hotel desde nexa/hotel.html: datos ficticios con la estructura de Hotel Del Río, sin sesión, sin config.js ni claves.
# Único contacto con un servidor: el registro de uso (función hotel-demo, solo su dirección pública; sin claves). Sin REG_URL (o REG_URL=no) se construye sin registro.
# Uso: [HOTEL_DEMO_CLIENTE=rio|gods] bash hotel/vista-previa/construir.sh <carpeta-salida>   (rio = Hotel Del Río, por omisión; gods = Hotel God's Blessing)
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${1:?carpeta de salida}"; rm -rf "$OUT"; mkdir -p "$OUT/apple" "$OUT/marcas/hotel-del-rio"
CLIENTE="${HOTEL_DEMO_CLIENTE:-rio}"
case "$CLIENTE" in
  rio)  DEMO_C='';;
  gods) DEMO_C='{"nombre":"Hotel God\u2019s Blessing","hotel":"HOTEL GOD\u2019S BLESSING","habs":12,"logo":"marcas/gods-blessing/logo.png","tipos":[{"id":"sencilla","nombre":"Sencilla","cap":1,"precio":175},{"id":"doble","nombre":"Doble","cap":2,"precio":275},{"id":"familiar","nombre":"Familiar","cap":4,"precio":400}],"tipoPiso":{"1":"sencilla","2":"doble","3":"familiar"}}'
        mkdir -p "$OUT/marcas/gods-blessing";;
  *) echo "PROHIBIDO: cliente de demostración desconocido ($CLIENTE)"; exit 1;;
esac
BASE="$(sed -n "s/^ *url: *'\(https:\/\/[a-z0-9]\{20\}\.supabase\.co\)'.*/\1/p" nexa/config.js | head -1)"
REG="${REG_URL:-$BASE/functions/v1/hotel-demo}"; [ "$REG" = no ] && REG=""
[ -z "$REG" ] || [[ "$REG" =~ ^(https://[a-z0-9]{20}\.supabase\.co|http://127\.0\.0\.1:[0-9]{2,5})/functions/v1/hotel-demo$ ]] || { echo "PROHIBIDO: dirección de registro no válida"; exit 1; }
python3 - "$OUT/index.html" "$REG" "$CLIENTE" "$DEMO_C" <<'PY'
import sys, json
s = open('nexa/hotel.html', encoding='utf-8').read()
a = '<script src="config.js"></script><script src="supabase.js"></script>'
assert s.count(a) == 1, 'no se encontró la carga de config.js/supabase.js'
reg = sys.argv[2]
cli, dc = sys.argv[3], sys.argv[4]
s = s.replace(a, '<script>window.HOT_DEMO=1' + (';window.HOT_DEMO_REG=' + json.dumps(reg) if reg else '') + (';window.DEMO_C=' + json.dumps(json.loads(dc), ensure_ascii=False) if dc else '') + '</script><script src="demo-rio.js"></script>')
if cli == 'gods':
    m = "const MARCAS=[{clave:'hoteldelrio',"
    assert s.count(m) == 1, 'no se encontró MARCAS'
    i = s.index(m); j = s.index('];', i)
    s = s[:i] + "const MARCAS=[{clave:'hotelgodsblessing',nombre:'Hotel God’s Blessing',logo:'marcas/gods-blessing/logo.png',icono:'marcas/gods-blessing/icono.png'}" + s[j:]
    s = s.replace('</head>', '<style>html[data-tema=oscuro] img#brandHotel,html[data-tema=oscuro] img#cabLogo{content:url(marcas/gods-blessing/logo-oscuro.png)}@media (max-width:700px){img#cabLogo,html[data-tema=oscuro] img#cabLogo{content:url(marcas/gods-blessing/marca.png)}}</style></head>', 1)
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
if [ "$CLIENTE" = gods ]; then rmdir "$OUT/marcas/hotel-del-rio"; cp hotel/vista-previa/marcas/gods-blessing/*.png "$OUT/marcas/gods-blessing/"; else cp nexa/marcas/hotel-del-rio/logo.svg nexa/marcas/hotel-del-rio/icono.svg "$OUT/marcas/hotel-del-rio/"; fi
cp nexa/apple-touch-icon.png nexa/icon-192.png "$OUT/"
printf '/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n' > "$OUT/_headers"
# guardas: ninguna clave ni configuración de NEXA; la única dirección de Supabase permitida es la de la función hotel-demo
if grep -rIl -E 'eyJhbGci|service_role|sb_secret|sb_publishable|PA_CONFIG *=' "$OUT"; then echo "PROHIBIDO: la vista previa contiene claves o configuración de NEXA"; exit 1; fi
if grep -rIoh -E 'https://[a-z0-9.-]*supabase\.co[^"'"'"' ]*' "$OUT" | grep -v -E '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/hotel-demo$' | grep -q .; then echo "PROHIBIDO: otra dirección de Supabase en la vista previa"; exit 1; fi
grep -q 'window.HOT_DEMO=1' "$OUT/index.html" || { echo "PROHIBIDO: falta el modo demostración"; exit 1; }
[ ! -e "$OUT/config.js" ] && [ ! -e "$OUT/supabase.js" ] || { echo "PROHIBIDO: config.js o supabase.js en la vista previa"; exit 1; }
echo "Vista previa ($CLIENTE) construida en $OUT ($(find "$OUT" -type f | wc -l) archivos, modo demostración, registro: ${REG:+activo}${REG:-apagado})."
