// Validación y limpieza del logotipo (src/logotipo.ts): firma binaria, estructura, metadatos, políglotas, SVG, tamaño y dimensiones. Sin red ni base de datos: bytes de prueba generados con Pillow (tests/fixtures_logotipo.ts).
// Uso: deno test -A tests/logotipo_test.ts
import assert from "node:assert/strict";
import { validarLogotipo, ErrorLogo, crc32, LOGO_MAX_BYTES } from "../src/logotipo.ts";
import { fx } from "./fixtures_logotipo.ts";

const txt = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const rechaza = async (b: Uint8Array, tipo: string | null, codigo: string, nota = "") => {
  const e = await validarLogotipo(b, tipo).then(() => null, (x) => x);
  assert.ok(e instanceof ErrorLogo, `debía rechazarse ${nota}`); assert.equal((e as ErrorLogo).codigo, codigo, `${nota}: ${(e as ErrorLogo).message}`); assert.ok((e as ErrorLogo).message.length > 10 && !/[<>]/.test((e as ErrorLogo).message) || codigo !== "x", "mensaje legible");
  return e as ErrorLogo;
};
const png = "image/png", jpg = "image/jpeg", webp = "image/webp";
/** reconstruye un PNG a partir de bloques (con CRC correcto) para fabricar casos hostiles */
function bloquePng(tipo: string, datos: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(tipo), o = new Uint8Array(12 + datos.length), v = new DataView(o.buffer); v.setUint32(0, datos.length); o.set(t, 4); o.set(datos, 8);
  v.setUint32(8 + datos.length, crc32(o.subarray(4, 8 + datos.length))); return o;
}
const unir = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((a, x) => a + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
/** PNG limpio → lista de bloques [tipo, bytes completos] */
function bloques(b: Uint8Array): [string, Uint8Array][] { const v = new DataView(b.buffer, b.byteOffset); const r: [string, Uint8Array][] = []; let p = 8; while (p < b.length) { const l = v.getUint32(p); r.push([txt(b.subarray(p + 4, p + 8)), b.subarray(p, p + 12 + l)]); p += 12 + l; } return r; }
const SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

Deno.test("logotipo: PNG, JPEG y WebP válidos se aceptan y se informa tipo, dimensiones y hash (SHA-256 del archivo limpio)", async () => {
  for (const [n, tipo, w, h] of [["PNG_LIMPIO_64x48", png, 64, 48], ["PNG_ALFA_64x48", png, 64, 48], ["JPEG_LIMPIO_64x48", jpg, 64, 48], ["JPEG_PROGRESIVO", jpg, 64, 48], ["JPEG_GRIS", jpg, 64, 48], ["WEBP_VP8_64x48", webp, 64, 48], ["WEBP_VP8L_ALFA", webp, 64, 48]] as const) {
    const r = await validarLogotipo(fx(n), tipo); assert.equal(r.mime, tipo, n); assert.equal(r.ancho, w, n); assert.equal(r.alto, h, n);
    assert.equal(r.sha256, [...new Uint8Array(await crypto.subtle.digest("SHA-256", r.bytes as unknown as BufferSource))].map((x) => x.toString(16).padStart(2, "0")).join(""), `${n}: el hash es el del archivo que se guarda`);
    assert.ok(r.bytes.length <= LOGO_MAX_BYTES);
  }
  // un archivo ya limpio sale idéntico (la limpieza es idempotente: el mismo archivo = el mismo hash = sin versión nueva)
  for (const [n, tipo] of [["PNG_LIMPIO_64x48", png], ["JPEG_LIMPIO_64x48", jpg], ["WEBP_VP8_64x48", webp]] as const) { const a = await validarLogotipo(fx(n), tipo), b = await validarLogotipo(a.bytes, tipo); assert.equal(b.sha256, a.sha256, `${n}: idempotente`); assert.deepEqual(b.descartado, [], `${n}: lo limpio no descarta nada`); }
});

Deno.test("logotipo: SVG rechazado en todas sus formas (con script, con eventos, con BOM, con espacios, declarado como PNG o con tipo de imagen válido)", async () => {
  const svgs = ['<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><script>alert(1)</script></svg>', '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" width="64" height="64"/>', '   \n\t<svg width="64" height="64"></svg>', '<!DOCTYPE svg PUBLIC "x"><svg/>', '<html><script>alert(1)</script></html>'];
  const enc = new TextEncoder();
  for (const s of svgs) for (const tipo of ["image/svg+xml", png, jpg, "text/html", "application/octet-stream", "text/xml"]) await rechaza(enc.encode(s), tipo, "svg_no_permitido", `${s.slice(0, 20)} como ${tipo}`);
  await rechaza(unir(new Uint8Array([0xef, 0xbb, 0xbf]), enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), png, "svg_no_permitido", "con BOM UTF-8");
  await rechaza(unir(new Uint8Array([0xff, 0xfe]), enc.encode("<\0s\0v\0g\0>\0")), png, "svg_no_permitido", "UTF-16");
  await rechaza(fx("PNG_LIMPIO_64x48"), "image/svg+xml", "svg_no_permitido", "PNG real declarado como SVG: se rechaza por el tipo declarado");
  await rechaza(unir(enc.encode("<svg>"), new Uint8Array(400)), png, "svg_no_permitido", "relleno binario tras <svg");
});

Deno.test("logotipo: firma falsa, tipo declarado distinto, formatos no permitidos y archivos vacíos o enormes", async () => {
  await rechaza(new Uint8Array(0), png, "vacio");
  await rechaza(new TextEncoder().encode("hola, esto es texto plano ".repeat(10)), png, "formato_no_admitido", "texto con extensión de imagen");
  await rechaza(unir(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), new Uint8Array(200)), png, "formato_no_admitido", "firma PNG incompleta (4 de 8 bytes)");
  await rechaza(fx("GIF_64x48"), "image/gif", "formato_no_admitido", "GIF");
  await rechaza(fx("GIF_64x48"), png, "formato_no_admitido", "GIF declarado como PNG");
  await rechaza(new TextEncoder().encode("%PDF-1.7\n" + "x".repeat(300)), png, "formato_no_admitido", "PDF");
  await rechaza(unir(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), new Uint8Array(300)), png, "formato_no_admitido", "ejecutable");
  await rechaza(fx("PNG_LIMPIO_64x48"), jpg, "tipo_distinto", "PNG declarado como JPEG");
  await rechaza(fx("JPEG_LIMPIO_64x48"), png, "tipo_distinto", "JPEG declarado como PNG");
  await rechaza(fx("WEBP_VP8_64x48"), jpg, "tipo_distinto", "WebP declarado como JPEG");
  await rechaza(fx("PNG_LIMPIO_64x48"), "application/octet-stream", "tipo_no_admitido");
  await rechaza(fx("PNG_LIMPIO_64x48"), null, "tipo_no_admitido");
  await rechaza(fx("PNG_LIMPIO_64x48"), "image/png-evil", "tipo_no_admitido");
  assert.equal((await validarLogotipo(fx("PNG_LIMPIO_64x48"), "IMAGE/PNG; charset=binary")).mime, png, "el tipo declarado se normaliza (mayúsculas y parámetros)");
  const grande = unir(fx("PNG_LIMPIO_64x48"), new Uint8Array(LOGO_MAX_BYTES));   // pasa de 256 KB: se rechaza ANTES de analizar
  const e = await rechaza(grande, png, "demasiado_grande"); assert.equal(e.status, 413);
  const justo = new Uint8Array(LOGO_MAX_BYTES); justo.set(SIG); const j = await validarLogotipo(justo, png).then(() => "ok", (x: ErrorLogo) => x.codigo); assert.notEqual(j, "demasiado_grande", "256 KB exactos no se rechazan por tamaño (sí por estar dañado)");
});

Deno.test("logotipo: PNG políglota o con carga oculta — datos tras IEND, tEXt/iTXt/eXIf con script — se LIMPIAN (no se guardan) y el resultado sigue siendo un PNG válido", async () => {
  const limpio = fx("PNG_LIMPIO_64x48");
  // 1) datos añadidos tras IEND (HTML, script, otro archivo)
  const tras = unir(limpio, new TextEncoder().encode("<html><script>alert(document.cookie)</script></html>"));
  const r1 = await validarLogotipo(tras, png); assert.deepEqual([...r1.bytes], [...limpio], "lo añadido tras IEND se descarta y queda el PNG limpio"); assert.ok(r1.descartado.includes("datos_despues_del_final"));
  const r1b = await validarLogotipo(unir(limpio, fx("PNG_ALFA_64x48")), png); assert.deepEqual([...r1b.bytes], [...limpio], "un segundo PNG pegado detrás se descarta");
  // 2) metadatos con script
  const conMeta = fx("PNG_CON_METADATOS"); assert.ok(/<script>/.test(txt(conMeta)) && /<svg onload/.test(txt(conMeta)), "el fixture sí trae el texto peligroso");
  const r2 = await validarLogotipo(conMeta, png); assert.ok(!/<script|<svg|onload|alert/.test(txt(r2.bytes)), "ningún texto peligroso sobrevive"); assert.ok(r2.descartado.includes("tEXt") || r2.descartado.includes("iTXt"), `descartó: ${r2.descartado}`);
  assert.ok(r2.bytes.length < conMeta.length, "el archivo limpio pesa menos");
  const r2b = await validarLogotipo(r2.bytes, png); assert.equal(r2b.sha256, r2.sha256, "limpiar lo limpio no cambia nada");
  const r3 = await validarLogotipo(fx("PNG_CON_EXIF"), png); assert.ok(r3.descartado.includes("eXIf") && !/camara-secreta/.test(txt(r3.bytes)), `EXIF descartado: ${r3.descartado}`);
  // 3) bloque ancilar desconocido con script en medio
  const b = bloques(limpio), conExtra = unir(SIG, b[0][1], bloquePng("zzXt", new TextEncoder().encode("<script>x</script>")), ...b.slice(1).map((x) => x[1]));
  const r4 = await validarLogotipo(conExtra, png); assert.ok(!/<script/.test(txt(r4.bytes)) && r4.descartado.includes("zzXt"), "bloque ancilar desconocido: se descarta");
  // 4) bloque crítico desconocido: no se puede interpretar → rechazo
  await rechaza(unir(SIG, b[0][1], bloquePng("ZZZZ", new Uint8Array(4)), ...b.slice(1).map((x) => x[1])), png, "png_no_admitido", "bloque crítico desconocido");
});

Deno.test("logotipo: PNG dañado o malicioso — CRC malo, truncado, sin IEND, IHDR corrupto, entrelazado, IDAT falso, bomba de descompresión, dimensiones inconsistentes", async () => {
  const limpio = fx("PNG_LIMPIO_64x48"), b = bloques(limpio);
  const crcMalo = limpio.slice(); crcMalo[crcMalo.length - 20] ^= 0xff; await rechaza(crcMalo, png, "png_dañado", "CRC");
  await rechaza(limpio.subarray(0, limpio.length - 30), png, "png_truncado", "truncado");
  await rechaza(unir(...[SIG, ...b.slice(0, -1).map((x) => x[1])]), png, "png_truncado", "sin IEND");
  await rechaza(unir(SIG, ...b.slice(1).map((x) => x[1])), png, "png_invalido", "sin IHDR");
  const ihdr = (mod: (d: Uint8Array) => void) => { const d = b[0][1].slice(8, 21); mod(d); return unir(SIG, bloquePng("IHDR", d), ...b.slice(1).map((x) => x[1])); };
  await rechaza(ihdr((d) => { d[12] = 1; }), png, "png_entrelazado", "entrelazado Adam7");
  await rechaza(ihdr((d) => { d[8] = 7; }), png, "png_invalido", "profundidad 7");
  await rechaza(ihdr((d) => { d[9] = 5; }), png, "png_invalido", "tipo de color 5");
  await rechaza(ihdr((d) => { d[11] = 1; }), png, "png_invalido", "método de compresión");
  await rechaza(ihdr((d) => { new DataView(d.buffer).setUint32(0, 65); }), png, "png_dañado", "el IDAT no corresponde a las dimensiones declaradas (65 ≠ 64)");
  await rechaza(ihdr((d) => { new DataView(d.buffer).setUint32(0, 0); }), png, "dimensiones_invalidas", "ancho 0");
  const idatFalso = unir(SIG, b[0][1], bloquePng("IDAT", new TextEncoder().encode("<script>alert(1)</script>".repeat(4))), bloquePng("IEND", new Uint8Array(0)));
  await rechaza(idatFalso, png, "png_dañado", "IDAT que no es zlib (carga oculta)");
  const idatCorto = unir(SIG, b[0][1], bloquePng("IDAT", new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])), bloquePng("IEND", new Uint8Array(0)));
  await rechaza(idatCorto, png, "png_dañado", "zlib válido pero vacío: faltan datos de imagen");
  // bomba: 2000×2000 RGBA de ceros comprimida en pocos KB → se rechaza por las dimensiones ANTES de inflar
  const bombaDims = ihdr((d) => { const v = new DataView(d.buffer); v.setUint32(0, 20000); v.setUint32(4, 20000); }); await rechaza(bombaDims, png, "dimensiones_invalidas", "20000×20000 declarado");
  // IDAT que infla MÁS de lo esperado (relleno de ceros): se corta y se rechaza
  const cs = new CompressionStream("deflate"), w = cs.writable.getWriter(); w.write(new Uint8Array(5_000_000)); w.close(); const z = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const hdr = b[0][1].slice(8, 21); const dd = new DataView(hdr.buffer); dd.setUint32(0, 32); dd.setUint32(4, 32);
  const bomba = unir(SIG, bloquePng("IHDR", hdr), bloquePng("IDAT", z), bloquePng("IEND", new Uint8Array(0))); assert.ok(bomba.length < LOGO_MAX_BYTES, `la bomba cabe en el límite (${bomba.length} B)`);
  const t0 = performance.now(); await rechaza(bomba, png, "png_dañado", "IDAT que infla más de lo declarado"); assert.ok(performance.now() - t0 < 3000, "se corta rápido (sin inflar los 5 MB enteros de más)");
  await rechaza(fx("PNG_16x16"), png, "dimensiones_invalidas", "16×16"); await rechaza(fx("PNG_2001x40"), png, "dimensiones_invalidas", "2001 de ancho");
  const al = await rechaza(fx("PNG_400x40_ALARGADO_10a1"), png, "dimensiones_invalidas", "10:1"); assert.match(al.message, /alargada/);
});

Deno.test("logotipo: JPEG — EXIF/GPS, ICC, comentarios, miniatura y datos tras EOI se descartan; CMYK, truncado y marcadores inválidos se rechazan", async () => {
  const conExif = fx("JPEG_CON_EXIF_COMENTARIO"); assert.ok(/MarcaSecreta/.test(txt(conExif)) && /<script>/.test(txt(conExif)), "el fixture trae EXIF y comentario con script");
  const r = await validarLogotipo(conExif, jpg); assert.ok(!/MarcaSecreta|ModeloSecreto|<script|Exif|JFIF|ICC_PROFILE/.test(txt(r.bytes)), "sin EXIF, comentario, JFIF ni ICC"); assert.ok(r.descartado.includes("APP1") && r.descartado.includes("COM"), `descartó: ${r.descartado}`);
  assert.deepEqual([...r.bytes.subarray(0, 2)], [0xff, 0xd8]); assert.deepEqual([...r.bytes.subarray(-2)], [0xff, 0xd9]); assert.ok(r.bytes.length < conExif.length);
  const tras = unir(fx("JPEG_LIMPIO_64x48"), new TextEncoder().encode("<script>alert(1)</script>PK\x03\x04")); const r2 = await validarLogotipo(tras, jpg); assert.ok(!/<script|PK/.test(txt(r2.bytes)) && r2.descartado.includes("datos_despues_del_final"), "datos tras EOI (zip/script): fuera");
  await rechaza(fx("JPEG_CMYK"), jpg, "jpeg_cmyk");
  const l = fx("JPEG_LIMPIO_64x48"); await rechaza(l.subarray(0, l.length - 40), jpg, "jpeg_truncado", "sin EOI");
  await rechaza(unir(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), jpg, "jpeg_invalido", "sin imagen"); await rechaza(unir(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), new Uint8Array(100)), jpg, "jpeg_invalido", "JPEG vacío");
  const raro = l.slice(); raro[2] = 0x00; await rechaza(raro, jpg, "formato_no_admitido", "firma corrompida");
  const conExt = unir(l.subarray(0, 2), new Uint8Array([0xff, 0xf0, 0x00, 0x04, 0x00, 0x00]), l.subarray(2)); await rechaza(conExt, jpg, "jpeg_no_admitido", "marcador de extensión");
  await rechaza(unir(l.subarray(0, 2), new Uint8Array([0xff, 0xfe, 0x00, 0x02, 0x41, 0x42]), l.subarray(2)), jpg, "jpeg_invalido", "basura entre marcadores");
});

Deno.test("logotipo: WebP — EXIF/XMP/ICC se descartan y los indicadores de VP8X se apagan; animado, truncado y RIFF ajeno se rechazan", async () => {
  const conMeta = fx("WEBP_CON_METADATOS"); assert.ok(/EXIF/.test(txt(conMeta)) && /XMP /.test(txt(conMeta)) && /<script>/.test(txt(conMeta)), "el fixture trae EXIF y XMP con script");
  const r = await validarLogotipo(conMeta, webp); assert.ok(!/EXIF|XMP |ICCP|<script|MarcaSecreta/.test(txt(r.bytes)), "sin EXIF, XMP ni ICC"); assert.ok(r.descartado.includes("EXIF") && r.descartado.includes("XMP"), `descartó: ${r.descartado}`);
  assert.equal(txt(r.bytes.subarray(0, 4)), "RIFF"); assert.equal(txt(r.bytes.subarray(8, 12)), "WEBP"); assert.equal(new DataView(r.bytes.buffer, r.bytes.byteOffset).getUint32(4, true), r.bytes.length - 8, "el tamaño RIFF se recalculó");
  if (txt(r.bytes.subarray(12, 16)) === "VP8X") assert.equal(r.bytes[20] & 0x2e, 0, "ICC, EXIF, XMP y animación apagados en VP8X");
  await rechaza(fx("WEBP_ANIMADO"), webp, "webp_animado");
  const v = fx("WEBP_VP8_64x48"); await rechaza(v.subarray(0, v.length - 50), webp, "webp_truncado");
  const avi = v.slice(); avi.set(new TextEncoder().encode("AVI "), 8); await rechaza(avi, webp, "formato_no_admitido", "RIFF que no es WebP");
  const tras = unir(v, new TextEncoder().encode("<script>x</script>")); const rt = await validarLogotipo(tras, webp); assert.ok(!/<script/.test(txt(rt.bytes)) && rt.descartado.includes("datos_despues_del_final"), "datos tras el RIFF: fuera");
  assert.equal(txt(v.subarray(12, 16)), "VP8 ", "el fixture es un WebP simple con pérdida"); const mal = v.slice(); mal[23] = 0x00; await rechaza(mal, webp, "webp_invalido", "cabecera VP8 corrupta (código de inicio)");
});

Deno.test("logotipo: el resultado nunca contiene marcado activo (la base lo vuelve a exigir) y se puede validar otra vez sin cambios", async () => {
  for (const n of ["PNG_CON_METADATOS", "PNG_CON_EXIF", "JPEG_CON_EXIF_COMENTARIO", "WEBP_CON_METADATOS"]) {
    const tipo = n.startsWith("PNG") ? png : n.startsWith("JPEG") ? jpg : webp, r = await validarLogotipo(fx(n), tipo);
    assert.ok(!/<(script|svg|html|iframe|object|embed|\?xml|!doctype)|javascript:/i.test(txt(r.bytes)), `${n}: sin marcado activo tras limpiar`);
    assert.equal((await validarLogotipo(r.bytes, tipo)).sha256, r.sha256, `${n}: estable`);
  }
});
