#!/usr/bin/env bash
# Mutaciones MANUALES de lo crítico del correo y del logotipo: cada una introduce un defecto realista en una COPIA del árbol (nunca en el real), ejecuta la prueba que debe detectarlo y exige que FALLE.
# Si una prueba pasa con el defecto presente, la mutación «sobrevive» y el script termina con error (la prueba no protege lo que dice proteger).
# Uso: bash fel/tools/mutaciones-correo.sh [filtro]      (sin red, sin base real; usa Deno y PostgreSQL en memoria; tarda unos minutos)
set -uo pipefail
RAIZ=$(cd "$(dirname "$0")/../.." && pwd); COPIA=${FEL_MUT_DIR:-/tmp/fel-mutaciones-$$}; FILTRO=${1:-}
rm -rf "$COPIA"; mkdir -p "$COPIA"; (cd "$RAIZ" && tar --exclude=.git --exclude=node_modules -cf - .) | tar -xf - -C "$COPIA"
trap 'rm -rf "$COPIA"' EXIT
APP="$COPIA/fel/demo-facturacion"; detectadas=0; sobreviven=0; total=0
# mutar <id> <archivo relativo a la raíz> <texto exacto a reemplazar> <texto nuevo> <archivo de prueba Deno relativo a demo-facturacion> <qué defecto es>
mutar() {
  local id=$1 arch=$2 viejo=$3 nuevo=$4 prueba=$5 desc=$6
  [ -n "$FILTRO" ] && [[ "$id $desc" != *$FILTRO* ]] && return 0
  total=$((total + 1)); local ruta="$COPIA/$arch"; cp "$ruta" "$ruta.orig"
  if ! VIEJO="$viejo" NUEVO="$nuevo" python3 - "$ruta" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p, encoding="utf-8").read(); v, n = os.environ["VIEJO"], os.environ["NUEVO"]
if s.count(v) != 1: sys.exit(f"el texto a mutar aparece {s.count(v)} veces (debe ser 1)")
open(p, "w", encoding="utf-8").write(s.replace(v, n))
PY
  then echo "ERROR $id: no se pudo aplicar la mutación en $arch"; mv "$ruta.orig" "$ruta"; sobreviven=$((sobreviven + 1)); return 0; fi
  local salida; salida=$(cd "$APP" && deno test -A "$prueba" 2>&1); local rc=$?
  mv "$ruta.orig" "$ruta"
  if [ $rc -ne 0 ]; then detectadas=$((detectadas + 1)); printf 'DETECTADA   %-4s %s\n' "$id" "$desc"; else sobreviven=$((sobreviven + 1)); printf 'SOBREVIVE   %-4s %s  (prueba: %s)\n' "$id" "$desc" "$prueba"; fi
}
L=fel/demo-facturacion/src/logotipo.ts; AL=fel/demo-facturacion/src/api_logotipo.ts; PL=fel/demo-facturacion/src/correo/plantilla.ts; SV=fel/demo-facturacion/src/correo/servicio.ts; DE=fel/demo-facturacion/src/correo/destinatarios.ts
WH=fel/demo-facturacion/src/correo/webhook_resend.ts; SY=fel/demo-facturacion/src/sistema.ts; PV=fel/demo-facturacion/src/correo/proveedor.ts; PX=fel/demo-facturacion/nube/proxy.ts; AC=fel/demo-facturacion/src/api_correo.ts

mutar M01 $L 'if (declarado !== mime) mal("tipo_distinto"' 'if (false) mal("tipo_distinto"' tests/logotipo_test.ts "se acepta un archivo cuyo tipo declarado no coincide con su firma binaria"
mutar M02 $L 'declarado === "image/svg+xml" ||' 'false ||' tests/logotipo_test.ts "un archivo declarado como SVG ya no se rechaza como SVG"
mutar M03 $L 'if (entrada.length > LOGO_MAX_BYTES) mal("demasiado_grande"' 'if (entrada.length > LOGO_MAX_BYTES * 100) mal("demasiado_grande"' tests/logotipo_test.ts "el límite de 256 KB deja de aplicarse"
mutar M04 $L 'const PNG_CONSERVA = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "sRGB"]);' 'const PNG_CONSERVA = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "sRGB", "tEXt", "iTXt", "eXIf"]);' tests/logotipo_test.ts "los metadatos y textos de un PNG (con <script>) se conservan"
mutar M05 $L 'return { ancho: ihdr.w, alto: ihdr.h, bytes: unir(partes), descartado: [...descartado] };' 'return { ancho: ihdr.w, alto: ihdr.h, bytes: b, descartado: [...descartado] };' tests/logotipo_test.ts "el PNG se guarda tal cual llegó (sin limpiar datos tras IEND ni metadatos)"
mutar M06 $L 'const real = await contarInflado(idat, esperado); if (real === null || real !== esperado) mal(' 'const real = await contarInflado(idat, esperado); if (false) mal(' tests/logotipo_test.ts "no se comprueba que el IDAT sea una imagen real (carga oculta / bomba)"
mutar M07 $L 'revisarDims(w, h); ihdr = { w, h, prof, tipo: tipoColor };' 'ihdr = { w, h, prof, tipo: tipoColor };' tests/logotipo_test.ts "las dimensiones se revisan después de descomprimir (una bomba se infla antes de rechazarse)"
mutar M09 $AL 'if (!permisos.includes(PERMISO_LOGOTIPO)) return err("no_autorizado", "No tienes permiso para administrar el logotipo de la empresa.", 403);' '' tests/logotipo_api_test.ts "el servidor deja de exigir el permiso de administrar el logotipo (solo quedaría la base)"
mutar M10 $AL 'p = { p_actor: c.a.id, p_empresa: c.empresa };' 'p = { p_actor: c.a.id, p_empresa: new URL(c.req.url).searchParams.get("empresa") ?? c.empresa };' tests/logotipo_api_test.ts "la empresa del logotipo se toma de la URL en vez de la sesión"
mutar M11 $AL 'if (coincide(c.req.headers.get("if-none-match"), etag)) return' 'if (false && coincide(c.req.headers.get("if-none-match"), etag)) return' tests/logotipo_api_test.ts "no se responde 304 (se vuelve a leer y enviar el binario)"
mutar M12 $AL 'const control = v === meta.sha256 ?' 'const control = v ?' tests/logotipo_api_test.ts "una dirección con un hash viejo se marca como inmutable"
mutar M13 $AL 'if (c.req.headers.get("x-demo") !== "1") return err("no_autorizado", "Falta la cabecera de la aplicación.", 403);' '' tests/logotipo_api_test.ts "se acepta subir o quitar sin la cabecera anti-CSRF"
mutar M14 $AL 'if (!limAdmin.get(bd)!(`logo:${c.a.id}`)) return' 'if (false) return' tests/logotipo_api_test.ts "no hay límite de tasa en subir y quitar"
mutar M15 $PX 'const guardable = req.method === "GET" &&' 'const guardable = !(req.method === "POST") || req.method === "GET" &&' tests/logotipo_api_test.ts "el intermediario deja de forzar no-store en todo lo que no es la imagen del logotipo"
V16=$(cat <<'EOF'
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g,
EOF
); N16=$(cat <<'EOF'
export const esc = (s: unknown) => String(s ?? "").replace(/[&"']/g,
EOF
)
mutar M16 $PL "$V16" "$N16" tests/correo_integral_test.ts "la plantilla deja de escapar < y > en los datos variables"
mutar M17 $PL 'const logo = d.logo && RE_CID.test(d.logo.cid) &&' 'const logo = d.logo &&' tests/correo_integral_test.ts "el CID del logotipo no se valida (inyección de atributos)"
mutar M18 $PL '\u202a-\u202e\u2060-\u2069' '\u2060-\u2069' tests/correo_integral_test.ts "el asunto y los nombres admiten marcas de dirección (U+202E) que invierten el texto"
mutar M19 $SV 'hasta: Date.now() + VIGENCIA_MEMORIA_MS' 'hasta: Date.now() + 1e15' tests/correo_integral_test.ts "los adjuntos en memoria nunca vencen"
mutar M20 $SV 'if (!bytes.length || hex(await crypto.subtle.digest("SHA-256", bytes)) !== a.sha256) { if (!tipos.includes(t)) continue;' 'if (false) { if (!tipos.includes(t)) continue;' tests/correo_integral_test.ts "se envía un adjunto que no coincide con su huella"
mutar M21 $SV 'const k = `${empresa}:${m.sha256}`; let e = this.#logos.get(k);' 'const k = `${empresa}:${m.sha256}`; let e = undefined as EntradaLogo | undefined;' tests/correo_integral_test.ts "el logotipo se vuelve a leer de la base en cada envío"
mutar M22 $DE 'export const normalizarAmbiente = (x: unknown): Ambiente => (x === "PRODUCCION" ? "PRODUCCION" : "TEST");' 'export const normalizarAmbiente = (x: unknown): Ambiente => "PRODUCCION";' tests/correo_integral_test.ts "el ambiente falla ABIERTO (todo es producción y no rige la lista de pruebas)"
mutar M23 $WH 'return cab.firma.split(" ").some(' 'return true || cab.firma.split(" ").some(' tests/correo_integral_test.ts "el webhook acepta cualquier firma"
mutar M24 $SY 'export const RUTA_WEBHOOK_CORREO = /^(?:' 'export const RUTA_WEBHOOK_CORREO = /(?:' tests/correo_integral_test.ts "la ruta del webhook deja de estar anclada"
mutar M25 $PV 'return campos.every((c) => !SIN_SALTOS.test(String(c)))' 'return campos.every((c) => true)' tests/correo_integral_test.ts "un asunto o destinatario con saltos de línea llega al proveedor (inyección de cabeceras)"
mutar M26 $AC 'const validos = unicos.filter((v) => entradaListaValida(v))' 'const validos = unicos' tests/correo_integral_test.ts "la importación de destinatarios deja pasar elementos sin validar al servidor"
V27=$(cat <<'EOF'
perform public.fel__exigir_permiso(p_actor, p_empresa, 'empresa.logotipo');
  if p_base64 is null
EOF
); N27=$(cat <<'EOF'
perform public.fel__exigir_permiso(p_actor, p_empresa, 'empresa.ver');
  if p_base64 is null
EOF
)
mutar M27 fel/docs/multiempresa/propuesta/M-Z_logotipo_empresa.sql "$V27" "$N27" tests/logotipo_api_test.ts "la base deja que cualquiera con empresa.ver suba el logotipo"
V28=$(cat <<'EOF'
when encode(p_contenido, 'escape') ~* '<(script|svg|html|iframe|object|embed|\?xml|!doctype)|javascript:' then false
EOF
); N28=$(cat <<'EOF'
when false then false
EOF
)
mutar M28 fel/docs/multiempresa/propuesta/M-Z_logotipo_empresa.sql "$V28" "$N28" tests/logotipo_api_test.ts "la base deja de rechazar marcado activo dentro de la imagen (solo quedaría el servidor)"
echo "----"; echo "mutaciones: $total · detectadas: $detectadas · sobreviven: $sobreviven"
[ "$sobreviven" -eq 0 ]
