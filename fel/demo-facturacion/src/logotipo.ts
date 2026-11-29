// Validación y LIMPIEZA del logotipo de una empresa. Todo lo que sube una persona es hostil hasta que se demuestre lo contrario: aquí no se confía en la extensión, en el Content-Type ni en lo que diga el navegador.
// Formatos: PNG, JPEG y WebP (estáticos). SVG se RECHAZA (puede llevar <script>, enlaces externos y eventos: riesgo XSS). GIF, AVIF, BMP, HTML, PDF… no se admiten.
// Qué se comprueba (de forma estructural; no se decodifica la imagen):
//   · firma binaria (magic bytes) y que coincida EXACTAMENTE con el Content-Type declarado;
//   · estructura completa del contenedor (PNG: bloques con CRC y la compresión del IDAT; JPEG: marcadores y que termine con EOI; WebP: RIFF coherente), sin PNG entrelazado, sin JPEG CMYK/aritmético, sin WebP animado;
//   · tamaño ≤ 256 KB (se comprueba ANTES de analizar), 32–2000 píxeles por lado y relación ≤ 8:1;
//   · la imagen se RECONSTRUYE con solo lo necesario: se descartan metadatos (EXIF/GPS, XMP, ICC, comentarios, texto PNG, miniaturas) y todo dato añadido tras el final (políglotas); lo que se guarda es lo reconstruido y lo que
//     se informa a la persona es qué se descartó. La base vuelve a exigir lo esencial (M-Z): firma, tamaño, dimensiones, hash y ausencia de marcado activo.
// Sin dependencias; usa solo Web APIs (crypto.subtle, DecompressionStream).
export const LOGO_MAX_BYTES = 262144;
export const LOGO_MIN_LADO = 32, LOGO_MAX_LADO = 2000, LOGO_MAX_RELACION = 8;
export type MimeLogo = "image/png" | "image/jpeg" | "image/webp";
export const MIMES_LOGO: readonly MimeLogo[] = ["image/png", "image/jpeg", "image/webp"];

export class ErrorLogo extends Error { constructor(public codigo: string, mensaje: string, public status = 400) { super(mensaje); } }
export interface LogoValido { mime: MimeLogo; ancho: number; alto: number; bytes: Uint8Array; sha256: string; /** qué se descartó al limpiar (nombres de bloques, no contenido) */ descartado: string[] }

function mal(codigo: string, msg: string, status = 400): never { throw new ErrorLogo(codigo, msg, status); }
const asc = (b: Uint8Array) => String.fromCharCode(...b);
const TABLA_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = (b: Uint8Array): number => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLA_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unir = (partes: Uint8Array[]): Uint8Array => { const o = new Uint8Array(partes.reduce((a, p) => a + p.length, 0)); let i = 0; for (const p of partes) { o.set(p, i); i += p.length; } return o; };

/** Dimensiones aceptables (se llama TAN PRONTO como se leen, antes de descomprimir nada: una imagen enorme comprimida en pocos KB no se infla). */
function revisarDims(ancho: number, alto: number): void {
  if (ancho < LOGO_MIN_LADO || alto < LOGO_MIN_LADO || ancho > LOGO_MAX_LADO || alto > LOGO_MAX_LADO) mal("dimensiones_invalidas", `La imagen debe medir entre ${LOGO_MIN_LADO} y ${LOGO_MAX_LADO} píxeles por lado (la tuya mide ${ancho}×${alto}).`);
  if (Math.max(ancho / alto, alto / ancho) > LOGO_MAX_RELACION) mal("dimensiones_invalidas", `La imagen es demasiado alargada (máximo ${LOGO_MAX_RELACION}:1; la tuya mide ${ancho}×${alto}).`);
}
// ------------------------------------------------------------------------------------------------------------ PNG
const CANALES: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PROFUNDIDADES: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
// bloques que se CONSERVAN: los críticos y los que cambian cómo se ve (transparencia y color básico). Todo lo demás (tEXt, iTXt, zTXt, eXIf, tIME, iCCP, pHYs, desconocidos…) se descarta.
const PNG_CONSERVA = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "sRGB"]);
async function contarInflado(partes: Uint8Array[], esperado: number): Promise<number | null> {
  try {
    const ds = new DecompressionStream("deflate"), w = ds.writable.getWriter(), r = ds.readable.getReader();
    const escribir = (async () => { try { for (const p of partes) await w.write(p as Uint8Array<ArrayBuffer>); await w.close(); } catch { /* el lector ya cortó o el flujo es inválido */ } })();
    let total = 0;
    for (;;) { const { done, value } = await r.read(); if (done) break; total += value.length; if (total > esperado) { await r.cancel().catch(() => {}); break; } }   // tope: una bomba de descompresión se corta al pasar lo esperado
    await escribir; return total;
  } catch { return null; }
}
async function png(b: Uint8Array): Promise<{ ancho: number; alto: number; bytes: Uint8Array; descartado: string[] }> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), partes: Uint8Array[] = [b.subarray(0, 8)], descartado = new Set<string>(), idat: Uint8Array[] = [];
  let p = 8, ihdr: { w: number; h: number; prof: number; tipo: number } | null = null, plte = false, hayIdat = false, idatCerrado = false, fin = false, n = 0;
  while (p < b.length && !fin) {
    if (p + 12 > b.length) mal("png_truncado", "El PNG está incompleto o dañado.");
    const len = v.getUint32(p), tipo = asc(b.subarray(p + 4, p + 8)); if (!/^[A-Za-z]{4}$/.test(tipo)) mal("png_invalido", "El PNG está dañado (bloque no válido).");
    if (len > b.length || p + 12 + len > b.length) mal("png_truncado", "El PNG está incompleto o dañado.");
    const datos = b.subarray(p + 8, p + 8 + len);
    if (crc32(b.subarray(p + 4, p + 8 + len)) !== v.getUint32(p + 8 + len)) mal("png_dañado", "El PNG está dañado (la suma de verificación de un bloque no coincide).");
    if (n === 0 && tipo !== "IHDR") mal("png_invalido", "El PNG está dañado (falta el encabezado).");
    if (tipo === "IHDR") {
      if (n !== 0 || len !== 13) mal("png_invalido", "El PNG está dañado (encabezado no válido).");
      const dv = new DataView(datos.buffer, datos.byteOffset, 13), w = dv.getUint32(0), h = dv.getUint32(4), prof = datos[8], tipoColor = datos[9];
      if (!PROFUNDIDADES[tipoColor]?.includes(prof)) mal("png_invalido", "El PNG usa un formato de color no válido.");
      if (datos[10] !== 0 || datos[11] !== 0) mal("png_invalido", "El PNG está dañado (compresión no válida).");
      if (datos[12] !== 0) mal("png_entrelazado", "El PNG es entrelazado: guárdalo sin entrelazado (no progresivo).");
      revisarDims(w, h); ihdr = { w, h, prof, tipo: tipoColor };
    } else if (!PNG_CONSERVA.has(tipo)) {
      if (tipo.charCodeAt(0) < 97) mal("png_no_admitido", `El PNG usa un bloque crítico desconocido (${tipo}).`);   // mayúscula inicial = crítico: sin él la imagen no se puede interpretar
      descartado.add(tipo);
    }
    if (tipo === "PLTE") { if (hayIdat || plte || !ihdr || len === 0 || len % 3 !== 0 || len > 3 * 2 ** ihdr.prof || ihdr.tipo === 0 || ihdr.tipo === 4) mal("png_invalido", "El PNG está dañado (paleta no válida)."); plte = true; }
    if (tipo === "tRNS" && hayIdat) mal("png_invalido", "El PNG está dañado (orden de bloques no válido).");
    if (tipo === "IDAT") { if (idatCerrado) mal("png_invalido", "El PNG está dañado (datos de imagen discontinuos)."); hayIdat = true; idat.push(datos); } else if (hayIdat) idatCerrado = true;
    if (tipo === "IEND") { if (len !== 0 || !hayIdat) mal("png_invalido", "El PNG está dañado (final no válido)."); fin = true; }
    if (PNG_CONSERVA.has(tipo)) partes.push(b.subarray(p, p + 12 + len));
    p += 12 + len; n++;
  }
  if (!fin || !ihdr) mal("png_truncado", "El PNG está incompleto o dañado (sin final).");
  if (ihdr.tipo === 3 && !plte) mal("png_invalido", "El PNG está dañado (falta la paleta).");
  if (p < b.length) descartado.add("datos_despues_del_final");   // bytes tras IEND: típico de los archivos políglotas o con carga oculta
  const fila = Math.ceil((ihdr.w * CANALES[ihdr.tipo] * ihdr.prof) / 8), esperado = ihdr.h * (fila + 1);
  const real = await contarInflado(idat, esperado); if (real === null || real !== esperado) mal("png_dañado", "El PNG está dañado (los datos de la imagen no son válidos).");
  return { ancho: ihdr.w, alto: ihdr.h, bytes: unir(partes), descartado: [...descartado] };
}

// ------------------------------------------------------------------------------------------------------------ JPEG
function jpeg(b: Uint8Array): { ancho: number; alto: number; bytes: Uint8Array; descartado: string[] } {
  const partes: Uint8Array[] = [new Uint8Array([0xff, 0xd8])], descartado = new Set<string>();
  let p = 2, sof: { w: number; h: number } | null = null, scans = 0, eoi = false;
  while (p < b.length && !eoi) {
    if (b[p] !== 0xff) mal("jpeg_invalido", "El JPEG está dañado.");
    while (b[p] === 0xff) p++;   // bytes de relleno
    const m = b[p++]; if (m === undefined) mal("jpeg_truncado", "El JPEG está incompleto.");
    const ini = p - 2;
    if (m === 0xd9) { eoi = true; break; }
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) mal("jpeg_invalido", "El JPEG está dañado (marcador inesperado).");
    if (p + 2 > b.length) mal("jpeg_truncado", "El JPEG está incompleto.");
    const largo = (b[p] << 8) | b[p + 1]; if (largo < 2 || p + largo > b.length) mal("jpeg_truncado", "El JPEG está incompleto.");
    const fin = p + largo;
    if (m === 0xdb || m === 0xc4 || m === 0xdd) partes.push(b.subarray(ini, fin));
    else if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      if (sof || largo < 11 || b[p + 2] !== 8) mal("jpeg_invalido", "El JPEG está dañado o usa una precisión no admitida.");
      const nc = b[p + 7]; if (nc === 4) mal("jpeg_cmyk", "El JPEG está en CMYK: expórtalo en RGB."); if (nc !== 1 && nc !== 3) mal("jpeg_no_admitido", "El JPEG usa un número de canales no admitido.");
      sof = { h: (b[p + 3] << 8) | b[p + 4], w: (b[p + 5] << 8) | b[p + 6] }; partes.push(b.subarray(ini, fin));
    } else if ((m >= 0xc3 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) || m === 0xc8 || m === 0xcc || m === 0xdc || m === 0xde || m === 0xdf) mal("jpeg_no_admitido", "El JPEG usa un tipo de compresión no admitido (aritmética, sin pérdida o jerárquica).");
    else if (m === 0xda) {   // SOS: cabecera + datos entropía hasta el siguiente marcador real
      if (!sof) mal("jpeg_invalido", "El JPEG está dañado (datos antes del encabezado).");
      let q = fin; for (;;) { if (q >= b.length - 1) mal("jpeg_truncado", "El JPEG está incompleto."); if (b[q] === 0xff) { const s = b[q + 1]; if (s === 0x00 || (s >= 0xd0 && s <= 0xd7)) q += 2; else if (s === 0xff) q += 1; else break; } else q++; }
      partes.push(b.subarray(ini, q)); scans++; p = q; continue;
    } else if (m === 0xee && largo === 14 && asc(b.subarray(p + 2, p + 7)) === "Adobe") partes.push(b.subarray(ini, fin));   // APP14 Adobe: define cómo se interpretan los colores
    else if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) descartado.add(m === 0xfe ? "COM" : `APP${m - 0xe0}`);   // EXIF/GPS (APP1), ICC (APP2), JFIF y miniaturas (APP0), comentarios…
    else mal("jpeg_no_admitido", "El JPEG contiene un marcador no admitido.");
    p = fin;
  }
  if (!eoi) mal("jpeg_truncado", "El JPEG está incompleto (sin final).");
  if (!sof || !scans) mal("jpeg_invalido", "El JPEG está dañado (sin datos de imagen).");
  if (p + 1 < b.length) descartado.add("datos_despues_del_final");
  partes.push(new Uint8Array([0xff, 0xd9]));
  return { ancho: sof.w, alto: sof.h, bytes: unir(partes), descartado: [...descartado] };
}

// ------------------------------------------------------------------------------------------------------------ WebP
const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
function webp(b: Uint8Array): { ancho: number; alto: number; bytes: Uint8Array; descartado: string[] } {
  const riff = u32le(b, 4); if (riff + 8 > b.length || riff < 12) mal("webp_truncado", "El WebP está incompleto o dañado.");
  const fin = riff + 8, descartado = new Set<string>(); if (fin < b.length) descartado.add("datos_despues_del_final");
  let p = 12, vp8x: Uint8Array | null = null, alpha: Uint8Array | null = null, imagen: { tipo: string; datos: Uint8Array } | null = null, dim: { w: number; h: number } | null = null;
  while (p + 8 <= fin) {
    const tipo = asc(b.subarray(p, p + 4)), len = u32le(b, p + 4), ini = p + 8, fdatos = ini + len; if (fdatos > fin) mal("webp_truncado", "El WebP está incompleto o dañado.");
    const datos = b.subarray(ini, fdatos), relleno = len & 1;
    if (tipo === "VP8X") { if (p !== 12 || len !== 10 || vp8x) mal("webp_invalido", "El WebP está dañado (encabezado extendido no válido)."); if (datos[0] & 0x02) mal("webp_animado", "El WebP es animado: usa una imagen estática."); vp8x = datos; }
    else if (tipo === "ANIM" || tipo === "ANMF") mal("webp_animado", "El WebP es animado: usa una imagen estática.");
    else if (tipo === "ALPH") { if (imagen || alpha) mal("webp_invalido", "El WebP está dañado (orden de bloques no válido)."); alpha = b.subarray(p, fdatos + relleno); }
    else if (tipo === "VP8 " || tipo === "VP8L") {
      if (imagen) mal("webp_invalido", "El WebP está dañado (varias imágenes)."); imagen = { tipo, datos: b.subarray(p, fdatos + relleno) };
      if (tipo === "VP8L") { if (len < 5 || datos[0] !== 0x2f) mal("webp_invalido", "El WebP está dañado (cabecera sin pérdida no válida)."); dim = { w: 1 + (((datos[2] & 0x3f) << 8) | datos[1]), h: 1 + (((datos[4] & 0x0f) << 10) | (datos[3] << 2) | ((datos[2] & 0xc0) >> 6)) }; }
      else { if (len < 10 || (datos[0] & 1) !== 0 || datos[3] !== 0x9d || datos[4] !== 0x01 || datos[5] !== 0x2a) mal("webp_invalido", "El WebP está dañado (cabecera con pérdida no válida)."); dim = { w: (datos[6] | (datos[7] << 8)) & 0x3fff, h: (datos[8] | (datos[9] << 8)) & 0x3fff }; }
    } else descartado.add(tipo === "EXIF" || tipo === "XMP " || tipo === "ICCP" ? tipo.trim() : "bloque_desconocido");   // EXIF/XMP/ICC y cualquier bloque ajeno
    p = fdatos + relleno;
  }
  if (!imagen || !dim) mal("webp_invalido", "El WebP está dañado (sin datos de imagen).");
  if (vp8x) { const w = 1 + u24le(vp8x, 4), h = 1 + u24le(vp8x, 7); if (w !== dim.w || h !== dim.h) mal("webp_invalido", "El WebP está dañado (las dimensiones no coinciden)."); }
  if (alpha && imagen.tipo === "VP8L") mal("webp_invalido", "El WebP está dañado (canal alfa duplicado).");
  const cab = new Uint8Array(12); cab.set([0x52, 0x49, 0x46, 0x46], 0); cab.set([0x57, 0x45, 0x42, 0x50], 8);
  const cuerpo: Uint8Array[] = [];
  if (vp8x) { const x = new Uint8Array(18); x.set([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0], 0); x[8] = vp8x[0] & 0x10; x.set(vp8x.subarray(4, 10), 12); cuerpo.push(x); if (vp8x[0] & 0x2c) descartado.add("metadatos_de_VP8X"); }   // se conserva solo el indicador de alfa; ICC, EXIF y XMP se apagan
  if (alpha) cuerpo.push(alpha); cuerpo.push(imagen.datos);
  const tam = 4 + cuerpo.reduce((a, c) => a + c.length, 0); new DataView(cab.buffer).setUint32(4, tam, true);
  return { ancho: dim.w, alto: dim.h, bytes: unir([cab, ...cuerpo]), descartado: [...descartado] };
}

// ------------------------------------------------------------------------------------------------------------ entrada
const esPng = (b: Uint8Array) => b.length >= 8 && b[0] === 0x89 && asc(b.subarray(1, 4)) === "PNG" && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
const esJpeg = (b: Uint8Array) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const esWebp = (b: Uint8Array) => b.length >= 12 && asc(b.subarray(0, 4)) === "RIFF" && asc(b.subarray(8, 12)) === "WEBP";
/** ¿Parece texto/marcado (SVG, XML, HTML)? Mira el inicio sin BOM ni espacios. */
function pareceMarcado(b: Uint8Array): boolean {
  let i = 0; if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3; else if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return true;   // BOM UTF-16: texto
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  const ini = asc(b.subarray(i, i + 600)).toLowerCase(); return b[i] === 0x3c || /<svg|<\?xml|<!doctype|<html|<script/.test(ini);
}

/** Valida y limpia el archivo subido. `tipoDeclarado` = Content-Type de la petición (debe coincidir con la firma binaria). Lanza `ErrorLogo` con un mensaje para la persona. */
export async function validarLogotipo(entrada: Uint8Array, tipoDeclarado: string | null | undefined): Promise<LogoValido> {
  if (entrada.length === 0) mal("vacio", "El archivo está vacío.");
  if (entrada.length > LOGO_MAX_BYTES) mal("demasiado_grande", `El logotipo pesa más de ${LOGO_MAX_BYTES / 1024} KB. Reduce su tamaño y vuelve a intentarlo.`, 413);
  const declarado = String(tipoDeclarado ?? "").split(";")[0].trim().toLowerCase();
  if (declarado === "image/svg+xml" || declarado === "text/xml" || declarado === "application/xml" || declarado === "text/html" || (!esPng(entrada) && !esJpeg(entrada) && !esWebp(entrada) && pareceMarcado(entrada)))
    mal("svg_no_permitido", "No se admiten archivos SVG ni de texto por seguridad. Usa un logotipo en PNG, JPEG o WebP.", 415);
  const mime: MimeLogo | null = esPng(entrada) ? "image/png" : esJpeg(entrada) ? "image/jpeg" : esWebp(entrada) ? "image/webp" : null;
  if (!mime) mal("formato_no_admitido", "El archivo no es una imagen PNG, JPEG o WebP.", 415);
  if (!MIMES_LOGO.includes(declarado as MimeLogo)) mal("tipo_no_admitido", "El tipo de archivo no es PNG, JPEG ni WebP.", 415);
  if (declarado !== mime) mal("tipo_distinto", "El contenido del archivo no corresponde a su tipo declarado.", 415);
  const r = mime === "image/png" ? await png(entrada) : mime === "image/jpeg" ? jpeg(entrada) : webp(entrada);
  revisarDims(r.ancho, r.alto);
  if (r.bytes.length > LOGO_MAX_BYTES) mal("demasiado_grande", `El logotipo pesa más de ${LOGO_MAX_BYTES / 1024} KB.`, 413);
  return { mime, ancho: r.ancho, alto: r.alto, bytes: r.bytes, sha256: hex(await crypto.subtle.digest("SHA-256", r.bytes as unknown as BufferSource)), descartado: r.descartado };
}

export const aBase64 = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export const deBase64 = (t: string): Uint8Array => { const s = atob(t); const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; };
