// Rutas del LOGOTIPO de la empresa. Empresa y persona salen SIEMPRE de la sesión (nunca de lo que mande el navegador); el permiso se exige aquí Y otra vez dentro de la base (fel_op_logotipo_*).
//   GET  /api/empresa/logotipo/estado    metadatos (existe, hash, versión, tamaño, si puede administrar). Cualquier rol con `empresa.ver`.
//   GET  /api/empresa/logotipo           la imagen, con ETag (= SHA-256 del archivo) y Cache-Control. Con If-None-Match vigente responde 304 SIN leer el binario de la base (solo los metadatos, unas decenas de bytes).
//                                        Con `?v=<hash vigente>` el navegador la guarda como inmutable; con otro valor (o sin él) revalida con el ETag. Nunca se sirve con un tipo distinto del validado.
//   POST /api/empresa/logotipo           subir o reemplazar (cuerpo = los bytes de la imagen; Content-Type = png|jpeg|webp). Permiso `empresa.logotipo`, cabecera `x-demo: 1`, límite de tasa por persona,
//                                        validación y limpieza en el servidor (src/logotipo.ts) y de nuevo en la base. SVG y todo lo que no sea PNG/JPEG/WebP se rechaza.
//   POST /api/empresa/logotipo/quitar    (o DELETE /api/empresa/logotipo) quitar. Mismas exigencias.
// El intermediario de la nube solo deja pasar GET y POST (por eso «quitar» también existe como POST) y limita el cuerpo a 300 KB: el logotipo viaja en bruto, sin base64, para que quepan los 256 KB.
import type { BdDemo } from "./bd.ts";
import { crearLimitador } from "./receptor_nit.ts";
import { aBase64, deBase64, ErrorLogo, LOGO_MAX_BYTES, validarLogotipo } from "./logotipo.ts";

export const PERMISO_LOGOTIPO = "empresa.logotipo";
export interface CtxLogotipo { req: Request; m: string; ruta: string; a: { id: string }; empresa: string; json: (x: unknown, s?: number) => Response; permisos: () => Promise<string[]> }
export interface MetaLogotipo { existe: boolean; mime?: string; ancho?: number; alto?: number; tamano?: number; sha256?: string; version?: number; actualizado_en?: string; puede_administrar?: boolean }

const limAdmin = new WeakMap<object, (k: string) => boolean>();   // cambios por minuto y por persona (por base)
export const _configLogotipo = { cambiosPorMinuto: 6 };   // solo las pruebas lo cambian (el valor vale al crear el limitador de esa base)
const SHA = /^[0-9a-f]{64}$/;
// Imágenes ya leídas de la base (contenido por hash: no cambia nunca, así que no hace falta invalidar; solo se acota el tamaño). Una instancia nueva empieza vacía; es una optimización, no un dato.
const MAX_CACHE = 8;
const cache = new Map<string, Uint8Array>();
const guardarCache = (k: string, b: Uint8Array) => { cache.delete(k); cache.set(k, b); while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!); };
export const _cacheLogotipo = { get tamano() { return cache.size; }, vaciar() { cache.clear(); } };   // solo para pruebas

const coincide = (cab: string | null, etag: string): boolean => !!cab && (cab.trim() === "*" || cab.split(",").some((x) => x.trim().replace(/^W\//, "") === etag));
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const cabecerasImagen = (etag: string, cacheControl: string, mime?: string): Record<string, string> => ({
  etag, "cache-control": cacheControl, "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin", vary: "Cookie",
  "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'none'; sandbox",   // si alguien abre la dirección directamente, el navegador no ejecuta nada
  ...(mime ? { "content-type": mime, "content-disposition": `inline; filename="logotipo.${EXT[mime] ?? "bin"}"` } : {}) });

/** Lee el cuerpo hasta `max` bytes; si lo supera corta y devuelve null (no se baja un cuerpo enorme a memoria). */
async function leerAcotado(req: Request, max: number): Promise<Uint8Array | null> {
  const largo = Number(req.headers.get("content-length") ?? "0"); if (largo > max) return null;
  if (!req.body) return new Uint8Array(0);
  const r = req.body.getReader(), partes: Uint8Array[] = []; let total = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; total += value.length; if (total > max) { await r.cancel().catch(() => {}); return null; } partes.push(value); }
  const o = new Uint8Array(total); let i = 0; for (const p of partes) { o.set(p, i); i += p.length; } return o;
}

/** Atiende las rutas del logotipo. Devuelve null si la ruta no es de este módulo. */
export async function rutasLogotipo(c: CtxLogotipo, bd: BdDemo): Promise<Response | null> {
  const r = /^\/api\/empresa\/logotipo(?:\/(estado|quitar))?$/.exec(c.ruta); if (!r) return null;
  const sub = r[1], { m } = c, p = { p_actor: c.a.id, p_empresa: c.empresa };
  const err = (codigo: string, mensaje: string, s: number, extra: Record<string, string> = {}) => { const x = c.json({ codigo, mensaje }, s); for (const [k, v] of Object.entries(extra)) x.headers.set(k, v); return x; };
  try {
    const permisos = await c.permisos();
    if (m === "GET" && (sub === "estado" || !sub)) {
      if (!permisos.includes("empresa.ver")) return err("no_autorizado", "No tienes permiso para ver los datos de la empresa.", 403);
      const meta = await bd.rpc("fel_op_logotipo_meta", p) as MetaLogotipo;   // pequeño: sin el binario
      if (sub === "estado") return c.json(meta);
      if (!meta?.existe || !meta.sha256 || !SHA.test(meta.sha256)) return err("sin_logotipo", "La empresa no tiene logotipo.", 404);
      const etag = `"${meta.sha256}"`, v = new URL(c.req.url).searchParams.get("v");
      const control = v === meta.sha256 ? "private, max-age=31536000, immutable" : "private, max-age=0, must-revalidate";   // la dirección con el hash vigente nunca cambia de contenido
      if (coincide(c.req.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers: cabecerasImagen(etag, control) });   // no se lee el binario
      const clave = `${c.empresa}:${meta.sha256}`; let bytes = cache.get(clave);
      if (bytes) guardarCache(clave, bytes);
      else {
        const l = await bd.rpc("fel_op_logotipo_leer", { ...p, p_sha256: meta.sha256 }) as { base64?: string } | null;
        if (!l?.base64) return err("sin_logotipo", "La empresa no tiene logotipo.", 404);   // cambió entre las dos lecturas: el navegador lo pedirá otra vez
        bytes = deBase64(l.base64);
        if ([...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource))].map((x) => x.toString(16).padStart(2, "0")).join("") !== meta.sha256) return err("logotipo_alterado", "El logotipo guardado no coincide con su huella.", 500);
        guardarCache(clave, bytes);
      }
      return new Response(bytes as unknown as BodyInit, { status: 200, headers: { ...cabecerasImagen(etag, control, meta.mime), "content-length": String(bytes.length) } });
    }
    const escribe = (m === "POST" && (!sub || sub === "quitar")) || (m === "DELETE" && !sub);
    if (!escribe) return err("metodo_no_permitido", "Método no permitido.", 405);
    if (c.req.headers.get("x-demo") !== "1") return err("no_autorizado", "Falta la cabecera de la aplicación.", 403);   // cabecera propia: una página ajena no puede iniciar esta petición
    if (!permisos.includes(PERMISO_LOGOTIPO)) return err("no_autorizado", "No tienes permiso para administrar el logotipo de la empresa.", 403);
    if (!limAdmin.has(bd)) limAdmin.set(bd, crearLimitador(_configLogotipo.cambiosPorMinuto));
    if (!limAdmin.get(bd)!(`logo:${c.a.id}`)) return err("demasiadas_solicitudes", "Demasiados cambios seguidos. Intenta de nuevo en un minuto.", 429, { "retry-after": "60" });
    if (m === "DELETE" || sub === "quitar") return c.json(await bd.rpc("fel_op_logotipo_quitar", p));
    const cuerpo = await leerAcotado(c.req, LOGO_MAX_BYTES); if (!cuerpo) return err("demasiado_grande", `El logotipo pesa más de ${LOGO_MAX_BYTES / 1024} KB. Reduce su tamaño y vuelve a intentarlo.`, 413);
    const v = await validarLogotipo(cuerpo, c.req.headers.get("content-type"));   // firma binaria, estructura, limpieza, tamaño y dimensiones
    const meta = await bd.rpc("fel_op_logotipo_guardar", { ...p, p_mime: v.mime, p_ancho: v.ancho, p_alto: v.alto, p_base64: aBase64(v.bytes) }) as MetaLogotipo & { sin_cambios?: boolean };
    return c.json({ ...meta, descartado: v.descartado }, meta.sin_cambios ? 200 : 201);
  } catch (e) {
    if (e instanceof ErrorLogo) return err(e.codigo, e.message, e.status);
    throw e;
  }
}
