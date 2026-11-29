// Correo de facturas de PUNTA A PUNTA con proveedores SIMULADOS: una «API de Resend» simulada (fetch falso: idempotencia por clave, mensajes, pérdida de respuesta, fallos) detrás del proveedor real `ResendCorreo`,
// el servicio de correo con la regla única TEST/PRODUCCION, PostgreSQL en memoria con M-X y M-Z, y el webhook firmado por la ruta de `nexa-sys`. Nada sale a la red y no hay ninguna clave real.
// Cubre: personalización (logotipo en línea, nombre comercial, certificador, reply-to, escape), matriz de destinatarios (Gmail, Outlook, Yahoo, dominio empresarial, +subdirección) en TEST (con lista) y en PRODUCCION simulada (sin lista),
// envío automático por empresa, manual, reenvío con confirmación, corrección del destinatario sin tocar el documento fiscal, adjuntos sin re-descargas (memoria con invalidación), estados y webhook, reintentos sin duplicar,
// errores del proveedor sin efecto fiscal, exclusión mutua por empresa, idempotencia y concurrencia, y la gestión de destinatarios (importar, historial, permisos).
// Uso: deno test -A tests/correo_integral_test.ts
import assert from "node:assert/strict";
import { montar, type J } from "./ayudas_receptor.ts";
import { fx } from "./fixtures_logotipo.ts";
import type { BdDemo } from "../src/bd.ts";
import { crearCorreoDesdeEntorno } from "../src/correo/entorno.ts";
import { crearReglaDesdeEntorno, ReglaDestinatarios, type FuenteCorreo } from "../src/correo/destinatarios.ts";
import { CorreoSimulado, ResendCorreo, TAMANO_MAXIMO_ADJUNTOS, type MensajeCorreo } from "../src/correo/proveedor.ts";
import { etiquetaCertificador, plantillaFactura, ROTULO_PRUEBA, type DatosCorreo } from "../src/correo/plantilla.ts";
import { firmarSvix, manejarWebhookResend } from "../src/correo/webhook_resend.ts";
import { partirLista } from "../src/api_correo.ts";
import { crearManejadorSistema, RUTA_WEBHOOK_CORREO, type ResultadoTick } from "../src/sistema.ts";
import { FN_DELEGABLES } from "../src/delegacion_manejador.ts";
import { _cacheLogotipo } from "../src/api_logotipo.ts";
import { correoDemo } from "../src/usuarios_auth.ts";
import type { ServicioCorreo } from "../src/correo/servicio.ts";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { Sesiones } from "../src/sesiones.ts";
import { AlmacenPg } from "../src/almacen.ts";
import { PERSONAS, CLAVE_DEMO } from "../src/mundo_practico.ts";
import { activarEstablecimientosLocal } from "../src/demo_establecimientos.ts";
import { conIdentidadDeSesion } from "../src/identidad_sesion.ts";

const SQL_CORREO = new URL("../../docs/migracion-correo/20261121000100_fel_correo_envios.sql", import.meta.url);
const SQL_MX = new URL("../../docs/multiempresa/propuesta/M-X_correo_destinatarios_prueba.sql", import.meta.url);
/** El historial de envíos va ANTES que M-X (M-X agrega el estado «rebotado» y la columna de entrega solo si la tabla ya existe): igual que en la cadena real, se aplica la migración del correo y se vuelve a aplicar M-X (idempotente). */
const aplicarCorreo = async (bd: BdDemo) => { if (bd.tipo === "pglite") { await bd.db!.exec(await Deno.readTextFile(SQL_CORREO)); await bd.db!.exec(await Deno.readTextFile(SQL_MX)); } };
const CLAVE_API = "re_TestClaveFalsa123456789", WHSEC = "whsec_" + btoa("clave-de-firma-de-prueba-0123456789abcdef"), LIM = { empresa: 100000, persona: 100000 };
const GUATE = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
const txt = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const DESTINOS = { gmail: "persona.uno@gmail.com", outlook: "persona_dos@outlook.com", yahoo: "persona-tres@yahoo.com", empresa: "facturacion@mi-empresa-ejemplo.com.gt", subdir: "persona+facturas@gmail.com" } as const;

/** «API de Resend» simulada: valida la clave, deduplica por Idempotency-Key como la real, guarda cada mensaje, y permite fallar (con o sin haber creado el mensaje: «respuesta perdida»). */
class ApiResendSimulada {
  mensajes = new Map<string, { id: string; cuerpo: Record<string, any>; clave: string; estado: "accepted" | "delivered" | "bounced" }>(); porClave = new Map<string, string>(); urls: string[] = []; llamadas = 0; retardoMs = 0;
  /** respuestas forzadas para las próximas llamadas (se consumen): `perderRespuesta` crea el mensaje y luego corta la conexión */
  cola: { status?: number; cuerpo?: unknown; perderRespuesta?: boolean; error?: Error }[] = [];
  fetch: typeof fetch = async (url, init) => {
    this.llamadas++; this.urls.push(String(url)); const h = new Headers(init?.headers);
    if (this.retardoMs) await new Promise((r) => setTimeout(r, this.retardoMs));
    if (h.get("authorization") !== `Bearer ${CLAVE_API}`) return Response.json({ name: "missing_api_key", message: "API key is invalid" }, { status: 401 });
    const f = this.cola.shift(); if (f?.error) throw f.error;
    if (f && !f.perderRespuesta) return new Response(JSON.stringify(f.cuerpo ?? {}), { status: f.status ?? 500 });
    const clave = h.get("idempotency-key") ?? ""; const previo = this.porClave.get(clave); if (clave && previo) return Response.json({ id: previo });   // misma clave: el mismo mensaje, no otro
    const id = `re_msg_${this.mensajes.size + 1}_${crypto.randomUUID().slice(0, 6)}`; this.mensajes.set(id, { id, cuerpo: JSON.parse(String(init?.body)), clave, estado: "accepted" }); if (clave) this.porClave.set(clave, id);
    if (f?.perderRespuesta) throw new TypeError("connection reset");
    return Response.json({ id });
  };
  get lista() { return [...this.mensajes.values()]; }
}

type Cli = Awaited<ReturnType<Awaited<ReturnType<typeof montar>>["Cli"]["prototype"]["entrar"]>>;
const produccion = (base: FuenteCorreo): FuenteCorreo => ({ contexto: async (e) => { const c = await base.contexto(e); return c ? { ...c, ambiente: "PRODUCCION" } : null; }, permite: base.permite });
async function montarCorreo(o: { fuente?: (b: FuenteCorreo) => FuenteCorreo; env?: Record<string, string> } = {}) {
  const api = new ApiResendSimulada(); let svc!: ServicioCorreo, regla!: ReglaDestinatarios; const fallos = { logotipo: false };
  const w = await montar(async (bd) => {
    await aplicarCorreo(bd); const orig = bd.rpc; bd.rpc = async (fn, a) => { if (fallos.logotipo && fn.startsWith("fel_sys_logotipo")) throw new Error("falla simulada de la base"); return await orig(fn, a); };
    const env: Record<string, string> = { FEL_CORREO: "habilitado", FEL_CORREO_REMITENTE: "NEXA FEL <facturas@ejemplo.com>", RESEND_API_KEY: CLAVE_API, ...(o.env ?? {}) }, r0 = crearReglaDesdeEntorno((k) => env[k], bd);
    regla = o.fuente ? new ReglaDestinatarios({ fuente: o.fuente(r0.fuente!), listaEntorno: {} }) : r0;
    const c = crearCorreoDesdeEntorno((k) => env[k], bd, { fetchImpl: api.fetch, limites: LIM, regla }); assert.ok(c.servicio, c.motivo); svc = c.servicio!; return { correo: svc, reglaDestinatarios: regla };
  });
  const ana = await new w.Cli("ana").entrar(), luis = await new w.Cli("luis").entrar(), marta = await new w.Cli("marta").entrar(), sofia = await new w.Cli("sofia").entrar();
  const emp = async (c: Cli) => (await c.llamar("GET", "/api/estado")).json.empresa.id as string;
  /** documento certificado (certificador SIMULADO de Digifact) con su PDF y XML guardados */
  const documento = async (c: Cli, clave: string): Promise<string> => {
    const est = (await c.llamar("GET", "/api/estado")).json, cli = est.clientes.find((x: J) => x.nombre.startsWith("Comercial") || x.nombre.startsWith("Distribuidora") || x.nombre.startsWith("Cliente")) ?? est.clientes[0], es = est.establecimientos[0];
    const d = await c.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: GUATE(), lineas: [{ descripcion: "Servicio de prueba", cantidad: "2", precio_unitario: "1000" }] }); assert.equal(d.status, 200, d.texto);
    assert.equal((await c.llamar("POST", `/api/documentos/${d.json.documento.id}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200);
    const r = await c.llamar("POST", `/api/documentos/${d.json.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave }); assert.equal(r.status, 200, r.texto); return r.json.documento.id as string;
  };
  const enviar = (c: Cli, id: string, cuerpo: J) => c.llamar("POST", `/api/documentos/${id}/correo`, cuerpo);
  const k = (() => { let n = 0; return (p = "k") => `${p}-${String(++n).padStart(4, "0")}-${crypto.randomUUID().slice(0, 8)}`; })();
  const lista = async (c: Cli, texto: string) => c.llamar("POST", "/api/correo/destinatarios-prueba/importar", { texto });
  const config = (c: Cli, cuerpo: J) => c.llamar("POST", "/api/correo/configuracion", cuerpo);
  /** webhook de Resend firmado, entregado al MISMO manejador que usa la ruta de nexa-sys */
  const webhook = async (tipo: string, emailId: string, o: { firmar?: boolean; ts?: number } = {}) => {
    const cuerpo = JSON.stringify({ type: tipo, created_at: new Date().toISOString(), data: { email_id: emailId } }), id = `msg_${crypto.randomUUID()}`, ts = String(o.ts ?? Math.floor(Date.now() / 1000));
    return await manejarWebhookResend(new Request("http://x/api/correo/webhook/resend", { method: "POST", headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": o.firmar === false ? "v1,AAAA" : await firmarSvix(WHSEC, id, ts, cuerpo) }, body: cuerpo }), { secreto: WHSEC, rpc: (fn, a) => w.bd.rpc(fn, a) });
  };
  const estadoEnvio = async (id: string) => (await w.bd.filas<{ estado: string; proveedor_mensaje_id: string | null; destinatario: string }>("select estado, proveedor_mensaje_id, destinatario from public.envios_correo where id = $1", [id]))[0];
  const subirLogo = async (c: Cli, bytes: Uint8Array, tipo = "image/png") => { const r = await w.api(new Request("http://127.0.0.1/api/empresa/logotipo", { method: "POST", headers: { "x-demo": "1", "content-type": tipo, cookie: c.cookie }, body: bytes as unknown as BodyInit })); return { status: r.status, json: await r.json() as J }; };
  return { ...w, api, svc, regla, ana, luis, marta, sofia, emp, documento, enviar, k, lista, config, webhook, estadoEnvio, subirLogo, fallos };
}
const fila = async (bd: BdDemo, sql: string, p: unknown[] = []) => JSON.stringify(await bd.filas(sql, p));

// ============================================================================================================ A. personalización (plantilla)
const BASE: DatosCorreo = { emisor: "Tienda La Luna", receptor: "Cliente Prueba", serie: "ABC123", numero: "4567", fecha: "21/11/2026", total: "Q 1,234.50", adjuntos: ["F.pdf", "F.xml"], prueba: true, autorizacion: "11111111-2222-3333-4444-555555555555" };
const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contraste = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

Deno.test("correo plantilla: con logotipo (solo CID), sin logotipo, nombre largo, caracteres especiales, texto plano y accesibilidad", () => {
  const sin = plantillaFactura(BASE); assert.ok(!/<img|cid:|src=|url\(|@import|<link|https?:\/\/|data:/i.test(sin.html), "sin logotipo: ni imágenes ni recursos externos");
  const con = plantillaFactura({ ...BASE, logo: { cid: "logo-0123456789abcdef", ancho: 640, alto: 160 } });
  assert.equal([...con.html.matchAll(/<img\b/g)].length, 1, "una sola imagen"); assert.ok(con.html.includes('src="cid:logo-0123456789abcdef"')); assert.ok(!/https?:\/\/|data:|url\(|@import|<link/i.test(con.html), "ninguna URL externa ni data:");
  const m = /<img [^>]*width="(\d+)" height="(\d+)" alt="([^"]+)"/.exec(con.html)!; assert.ok(Number(m[1]) <= 200 && Number(m[2]) <= 56, `tamaño acotado: ${m[1]}×${m[2]}`); assert.equal(Number(m[1]) / Number(m[2]), 4, "se conserva la proporción"); assert.equal(m[3], "Logotipo de Tienda La Luna", "texto alternativo con el nombre comercial");
  assert.ok(plantillaFactura({ ...BASE, logo: { cid: "logo-1", ancho: 32, alto: 32 } }).html.includes('width="32" height="32"'), "una imagen pequeña no se agranda");
  // un CID que no es seguro se ignora (no se puede inyectar atributos ni apuntar a una URL)
  for (const cid of ['x" onerror="alert(1)', "http://evil.example/x.png", "a b", "a>b", "", "x".repeat(61), "../x", "javascript:1"]) assert.ok(!/<img/i.test(plantillaFactura({ ...BASE, logo: { cid, ancho: 64, alto: 64 } }).html), `CID inválido «${cid.slice(0, 20)}» ignorado`);
  assert.ok(!/<img/i.test(plantillaFactura({ ...BASE, logo: { cid: "ok", ancho: 0, alto: 10 } }).html), "dimensiones inválidas: sin imagen");
  // texto alternativo con comillas y etiquetas: escapado
  const raro = plantillaFactura({ ...BASE, emisor: 'Luna "S.A." <img src=x onerror=alert(1)>', logo: { cid: "logo-1", ancho: 64, alto: 64 } }); assert.ok(!/<img src=x/.test(raro.html) && raro.html.includes("&lt;img src=x onerror=alert(1)&gt;") && raro.html.includes("&quot;S.A.&quot;"), "el nombre se escapa también en el alt");
  assert.equal([...raro.html.matchAll(/<img\b/g)].length, 1, "el nombre no creó otra imagen");
  // nombre largo: se acota en el asunto y el encabezado; la maqueta puede partir palabras largas
  const largo = plantillaFactura({ ...BASE, emisor: "Corporación ".repeat(60), receptor: "Receptor".repeat(100) }); assert.ok(largo.asunto.length <= 140, `asunto acotado (${largo.asunto.length})`); assert.ok(/overflow-wrap:anywhere/.test(largo.html) && /word-break:break-word/.test(largo.html), "el encabezado parte palabras largas"); assert.ok(largo.html.length < 20000);
  const sinEspacios = plantillaFactura({ ...BASE, emisor: "X".repeat(400) }); assert.ok(sinEspacios.html.includes("X".repeat(80)) && !sinEspacios.html.includes("X".repeat(81)), "se corta a 80 caracteres");
  // caracteres especiales, saltos de línea, controles, marcas bidireccionales y emoji
  const esp = plantillaFactura({ ...BASE, emisor: "Ñandú & Hijos <b>\"ñ\"</b> 'q' 🌟", receptor: "Pérez\r\nBcc: robo@ejemplo.com\u202Efdp\u0000\u2028", serie: "A\nB", numero: "1\r2", total: "Q 1.00\n<x>" });
  assert.ok(!/[\r\n\u2028\u2029\u0000\u202E]/.test(esp.asunto), "asunto: una sola línea, sin controles ni marcas de dirección"); assert.ok(esp.html.includes("Ñandú &amp; Hijos &lt;b&gt;&quot;ñ&quot;&lt;/b&gt; &#39;q&#39; 🌟"), "caracteres especiales escapados y los acentos/emoji intactos");
  assert.ok(!/<b>|Bcc: robo/.test(esp.html.replace(/Bcc: robo@ejemplo\.com/, "")) || !/[\r\n]Bcc:/.test(esp.texto), "ninguna cabecera inyectada en el texto"); assert.ok(!/\u202E|\u0000/.test(esp.html + esp.texto), "ni marcas bidireccionales ni NUL en el cuerpo");
  assert.ok(!/<(script|img|svg|b|iframe)\b/i.test(plantillaFactura({ ...BASE, emisor: "<script>alert(1)</script>", receptor: "javascript:alert(1)", autorizacion: "<img src=x onerror=alert(1)>", fecha: "\"><script>", adjuntos: ["<svg/onload=alert(1)>.pdf"], certificadoPor: "<b>Digifact</b>" }).html), "ningún campo variable crea etiquetas (todo lo variable se escapa)");
  // certificador: solo con un certificador conocido; nunca se afirma una certificación real que fue simulada
  assert.ok(!/Certificado por/.test(sin.html + sin.texto), "sin dato: sin rótulo"); assert.equal(etiquetaCertificador("digifact", "pruebas"), "Digifact"); assert.equal(etiquetaCertificador("digifact", "produccion"), "Digifact"); assert.equal(etiquetaCertificador("digifact", "simulado"), "Digifact (simulación)");
  for (const [p, a] of [["mock", "simulado"], ["portal_playwright", "pruebas"], [null, null], [undefined, "pruebas"], ["certificador_b", "simulado"], ["DIGIFACT", "pruebas"]] as const) assert.equal(etiquetaCertificador(p, a), undefined, `${p} no muestra rótulo`);
  const cert = plantillaFactura({ ...BASE, certificadoPor: "Digifact" }); assert.ok(cert.html.includes("Certificado por") && cert.html.includes("Digifact") && cert.texto.includes("Certificado por: Digifact"));
  // rótulo de PRUEBA en TEST y no en producción; asunto
  assert.ok(sin.html.includes(ROTULO_PRUEBA) && sin.texto.includes(ROTULO_PRUEBA) && sin.asunto.startsWith("[PRUEBA] ")); const prod = plantillaFactura({ ...BASE, prueba: false }); assert.ok(!prod.html.includes(ROTULO_PRUEBA) && !prod.texto.includes(ROTULO_PRUEBA) && !/^\[PRUEBA\]/.test(prod.asunto) && !/ambiente de pruebas/.test(prod.html), "producción: sin rótulo de prueba");
  // dirección de respuesta: con una válida el pie invita a responder; una inválida se ignora
  const rp = plantillaFactura({ ...BASE, responderA: "facturas@tienda-luna.com" }); assert.ok(rp.html.includes("responde a este mensaje") && !/no respondas/.test(rp.html) && rp.texto.includes("responde a este mensaje"));
  for (const mala of ["a@x.com, b@x.com", "mal\r\nBcc: z@x.com", "sin-arroba", "<a@x.com>"]) assert.ok(/no respondas/.test(plantillaFactura({ ...BASE, responderA: mala }).html), `reply-to inválido «${mala.slice(0, 15)}» ignorado`);
  // texto plano completo y sin marcado
  for (const t of [sin.texto, con.texto, cert.texto]) { for (const dato of ["Tienda La Luna", "Cliente Prueba", "ABC123-4567", "21/11/2026", "Q 1,234.50", "11111111-2222-3333-4444-555555555555", "NEXA FEL"]) assert.ok(t.includes(dato), `el texto plano incluye «${dato}»`); assert.ok(!/<[a-z!\/][^>]*>|&[a-z]+;|&#\d+;/i.test(t), "el texto plano no lleva marcado ni entidades"); assert.ok(t.split("\n").every((l) => l.length < 200), "líneas razonables"); }
  // accesibilidad
  for (const h of [sin.html, con.html]) {
    assert.match(h, /<html lang="es">/); assert.match(h, /<title>[^<]+<\/title>/); assert.equal([...h.matchAll(/<h1\b/g)].length, 1, "un solo encabezado de nivel 1");
    const tablas = [...h.matchAll(/<table\b[^>]*>/g)].map((x) => x[0]).filter((x) => !/\[if mso\]/.test(x)); assert.ok(tablas.length >= 4 && tablas.every((t) => /role="presentation"/.test(t)), "tablas de maquetación con role=presentation");
    assert.ok([...h.matchAll(/<img\b[^>]*>/g)].every((i) => /\balt="[^"]+"/.test(i[0])), "toda imagen con texto alternativo"); assert.match(h, /name="viewport"/);
    const tam = [...h.matchAll(/font:(?:\d{3} )?(\d+(?:\.\d+)?)px/g)].map((x) => Number(x[1])).filter((n) => n > 1); assert.ok(tam.length > 5 && Math.min(...tam) >= 13, `texto de 13 px o más (mínimo ${Math.min(...tam)})`);
  }
  // contraste (WCAG AA 4,5:1 para texto normal; 3:1 para el total, que es texto grande)
  for (const [a, b, min, n] of [["#19191D", "#FFFFFF", 4.5, "texto"], ["#666876", "#FFFFFF", 4.5, "secundario en la tarjeta"], ["#666876", "#F4F5FB", 4.5, "secundario en el fondo"], ["#B35208", "#FFF4E8", 4.5, "rótulo de prueba"], ["#4654F5", "#F4F5FF", 3, "total (grande)"], ["#4654F5", "#F4F5FB", 3, "marca (grande)"]] as const) assert.ok(contraste(a, b) >= min, `contraste ${n}: ${contraste(a, b).toFixed(2)}`);
});

// ============================================================================================================ B. logotipo en el correo, sin descargas redundantes
Deno.test("correo + logotipo: imagen en línea (CID) con el logotipo de LA empresa, leído de la base una sola vez por hash, sin logotipo = correo normal, un fallo de la base no impide el envío", async () => {
  _cacheLogotipo.vaciar(); const { ana, sofia, api, svc, bd, documento, enviar, k, lista, config, subirLogo, fallos, emp } = await montarCorreo();
  await lista(ana, [DESTINOS.gmail, DESTINOS.outlook, DESTINOS.yahoo].join("\n")); assert.equal((await config(ana, { proveedor: "resend", reply_to: "Facturas@Tienda-Luna.com", automatico: false })).status, 200);
  const d1 = await documento(ana, "clave-logo-0001-aaaa");
  // 1) sin logotipo: correo normal (sin imagen en línea)
  assert.equal((await enviar(ana, d1, { destinatario: DESTINOS.gmail, clave: k() })).status, 201); const m0 = api.lista[0]; assert.ok(!/<img|cid:/.test(m0.cuerpo.html) && !m0.cuerpo.attachments.some((a: J) => a.content_id), "sin logotipo: sin imagen en línea"); assert.equal(svc.lecturas.logotipoContenido, 0);
  // 2) con logotipo
  const lg = await subirLogo(ana, fx("PNG_CON_METADATOS")); assert.equal(lg.status, 201); const hash = lg.json.sha256 as string;
  assert.equal((await enviar(ana, d1, { destinatario: DESTINOS.outlook, clave: k() })).status, 201); const m1 = api.lista[1], cuerpo = m1.cuerpo;
  const adj = cuerpo.attachments as J[], logo = adj.find((a) => a.content_id); assert.ok(logo, "el logotipo viaja como adjunto en línea"); assert.equal(logo.content_id, `logo-${hash.slice(0, 16)}`); assert.equal(logo.content_type, "image/png"); assert.equal(logo.filename, "logotipo.png");
  const bytes = Uint8Array.from(atob(logo.content), (c) => c.charCodeAt(0)); assert.equal([...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((x) => x.toString(16).padStart(2, "0")).join(""), hash, "los bytes enviados son EXACTAMENTE el logotipo guardado (limpio)"); assert.ok(!/<script|onload|alert/.test(txt(bytes)));
  assert.ok(cuerpo.html.includes(`src="cid:${logo.content_id}"`) && /alt="Logotipo de /.test(cuerpo.html)); assert.ok(!/https?:\/\/[^"' ]*\.(png|jpe?g|webp)|data:image/i.test(cuerpo.html), "nunca una URL externa ni data:");
  assert.equal(adj.filter((a) => !a.content_id).length, 1, "el PDF sigue siendo el único adjunto fiscal"); assert.deepEqual(cuerpo.reply_to, ["facturas@tienda-luna.com"], "dirección de respuesta de la empresa"); assert.ok(cuerpo.html.includes("responde a este mensaje") && cuerpo.text.includes("responde a este mensaje"));
  assert.match(cuerpo.html, /Certificado por[\s\S]*Digifact \(simulación\)/, "certificador SIMULADO rotulado como simulación"); assert.ok(cuerpo.text.includes("Certificado por: Digifact (simulación)"));
  assert.ok(cuerpo.html.includes(ROTULO_PRUEBA) && cuerpo.subject.startsWith("[PRUEBA] Factura "), "rótulo de prueba en TEST"); assert.equal(cuerpo.to.length, 1); assert.equal(cuerpo.to[0], DESTINOS.outlook); assert.equal(cuerpo.from, "NEXA FEL <facturas@ejemplo.com>");
  // 3) sin descargas redundantes: el binario se lee UNA vez; cada envío solo pregunta los metadatos
  const contenido0 = svc.lecturas.logotipoContenido, meta0 = svc.lecturas.logotipoMeta; assert.equal(contenido0, 1);
  const d2 = await documento(ana, "clave-logo-0002-aaaa"); for (const dest of [DESTINOS.gmail, DESTINOS.yahoo]) assert.equal((await enviar(ana, d2, { destinatario: dest, clave: k() })).status, 201);
  assert.equal(svc.lecturas.logotipoContenido, contenido0, "dos envíos más: el logotipo NO se volvió a leer"); assert.equal(svc.lecturas.logotipoMeta, meta0 + 2, "solo los metadatos (una lectura mínima por envío)"); assert.equal(svc.memoria.logotipos, 1);
  // 4) reemplazo: otro hash → otro CID y se lee de nuevo; quitar → sin imagen
  const lg2 = await subirLogo(ana, fx("JPEG_CON_EXIF_COMENTARIO"), "image/jpeg"); assert.equal(lg2.json.version, 2);
  assert.equal((await enviar(ana, d2, { destinatario: DESTINOS.outlook, clave: k() })).status, 201); const m4 = api.lista.at(-1)!.cuerpo.attachments.find((a: J) => a.content_id); assert.equal(m4.content_id, `logo-${String(lg2.json.sha256).slice(0, 16)}`); assert.equal(m4.content_type, "image/jpeg"); assert.equal(svc.lecturas.logotipoContenido, contenido0 + 1);
  assert.equal((await ana.llamar("POST", "/api/empresa/logotipo/quitar", {})).status, 200); const d3 = await documento(ana, "clave-logo-0003-aaaa"); assert.equal((await enviar(ana, d3, { destinatario: DESTINOS.gmail, clave: k() })).status, 201);
  const m5 = api.lista.at(-1)!.cuerpo; assert.ok(!/<img|cid:/.test(m5.html) && !m5.attachments.some((a: J) => a.content_id), "quitado: el correo vuelve a salir sin imagen");
  // 5) el logotipo de OTRA empresa nunca aparece en el correo de esta (la empresa sale de la sesión)
  assert.equal((await subirLogo(sofia, fx("WEBP_VP8_64x48"), "image/webp")).status, 201); const d4 = await documento(ana, "clave-logo-0004-aaaa"); assert.equal((await enviar(ana, d4, { destinatario: DESTINOS.gmail, clave: k() })).status, 201); assert.ok(!api.lista.at(-1)!.cuerpo.attachments.some((a: J) => a.content_id), "Ana (sin logotipo) no recibe el de Sofía");
  // 6) un fallo al leer el logotipo NO impide enviar la factura (sale sin imagen)
  await subirLogo(ana, fx("PNG_ALFA_64x48")); svc.vaciarMemoria(); fallos.logotipo = true; const d5 = await documento(ana, "clave-logo-0005-aaaa"); const r5 = await enviar(ana, d5, { destinatario: DESTINOS.gmail, clave: k() }); fallos.logotipo = false;
  assert.equal(r5.status, 201, r5.texto); assert.equal(r5.json.envio.estado, "aceptado"); assert.ok(!api.lista.at(-1)!.cuerpo.attachments.some((a: J) => a.content_id), "sin logotipo cuando la base falla, pero la factura sale");
  // 7) la clave de la API solo viaja en la cabecera hacia el único destino permitido; nunca en cuerpos, historial ni respuestas
  assert.ok(api.urls.every((u) => u === "https://api.resend.com/emails"), `un solo destino: ${[...new Set(api.urls)]}`);
  const todo = JSON.stringify(api.lista.map((m) => m.cuerpo)) + (await ana.llamar("GET", `/api/documentos/${d1}/correos`)).texto + JSON.stringify(await bd.filas("select * from public.auditoria where accion like 'correo.%'")); assert.ok(!todo.includes(CLAVE_API), "la clave no aparece en cuerpos, historial ni auditoría");
  assert.ok(emp);
});

// ============================================================================================================ C. matriz de destinatarios: TEST con lista y PRODUCCION sin lista
Deno.test("correo TEST: Gmail, Outlook, Yahoo, dominio empresarial y +subdirección salen SOLO si están en la lista de pruebas de la empresa; el resto se rechaza sin tocar al proveedor", async () => {
  const { ana, marta, api, bd, documento, enviar, k, lista } = await montarCorreo();
  const d = await documento(ana, "clave-matriz-0001-aaa");
  // sin lista: nada sale (falla cerrado) y el mensaje explica dónde agregar (a quien puede administrar)
  const sinLista = await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() }); assert.equal(sinLista.status, 409); assert.equal(sinLista.json.codigo, "consentimiento_requerido"); assert.match(sinLista.json.mensaje, /confirma que el titular/); assert.equal(api.llamadas, 0);
  const sinPermiso = await enviar(marta, d, { destinatario: DESTINOS.gmail, clave: k() }); assert.equal(sinPermiso.status, 409); assert.match(sinPermiso.json.mensaje, /confirma que el titular/); assert.ok(!sinPermiso.texto.includes("Configuración →"), "a nadie se le manda a una pantalla de administración");
  // la importan (uno por línea, mezclando separadores y un «Nombre <correo>»)
  const imp = await lista(ana, `${DESTINOS.gmail}\n${DESTINOS.outlook}; Pepe Yahoo <${DESTINOS.yahoo}>, @mi-empresa-ejemplo.com.gt\n${DESTINOS.subdir}`); assert.equal(imp.status, 201, imp.texto); assert.equal(imp.json.agregados, 5); assert.equal(imp.json.rechazados, 0);
  for (const dest of Object.values(DESTINOS)) { const r = await enviar(ana, d, { destinatario: dest, clave: k() }); assert.equal(r.status, 201, `${dest}: ${r.texto}`); assert.equal(r.json.envio.estado, "aceptado"); assert.equal(r.json.envio.proveedor, "resend"); }
  assert.equal(api.lista.length, 5, "un mensaje por destinatario"); assert.deepEqual(api.lista.map((m) => m.cuerpo.to), Object.values(DESTINOS).map((x) => [x]), "cada mensaje a UN solo destinatario"); assert.ok(api.lista.every((m) => m.cuerpo.subject.startsWith("[PRUEBA] ") && m.cuerpo.html.includes(ROTULO_PRUEBA) && m.cuerpo.text.includes(ROTULO_PRUEBA)));
  // cualquier otro usuario del dominio listado también (el @dominio cubre usuarios, no subdominios); mayúsculas y la subdirección + se comparan en minúsculas
  assert.equal((await enviar(ana, d, { destinatario: "Otra.Persona@Mi-Empresa-Ejemplo.com.GT", clave: k() })).status, 201);
  for (const no of ["desconocido@gmail.com", "x@sub.mi-empresa-ejemplo.com.gt", "persona+otra@gmail.com", "persona.uno@gmail.com.evil.example", "persona.uno@gmai1.com"]) { const antes: number = api.llamadas; const r = await enviar(ana, d, { destinatario: no, clave: k() }); assert.equal(r.status, 409, no); assert.equal(r.json.codigo, "consentimiento_requerido"); assert.equal(api.llamadas, antes, `${no}: el proveedor no recibió nada`); }
  // formatos inválidos (inyección de cabeceras, varios destinatarios, IDN, comillas): 400 antes de la lista
  for (const mal of ["a@x.com\r\nBcc: z@x.com", "uno@x.com,dos@x.com", "uno@x.com;dos@x.com", "a@bañera.com", '"a b"@x.com', "<a@x.com>", "a@x..com", "a@x.c"]) { const antes: number = api.llamadas; const r = await enviar(ana, d, { destinatario: mal, clave: k() }); assert.equal(r.status, 400, JSON.stringify(mal)); assert.equal(r.json.codigo, "correo_invalido"); assert.equal(api.llamadas, antes); }
  // quitar de la lista surte efecto en la SIGUIENTE petición
  const { destinatarios } = (await ana.llamar("GET", "/api/correo/destinatarios-prueba")).json; const gm = destinatarios.find((x: J) => x.destinatario === DESTINOS.gmail); const d2 = await documento(ana, "clave-matriz-0002-aaa");
  assert.equal((await enviar(ana, d2, { destinatario: DESTINOS.gmail, clave: k() })).status, 201); assert.equal((await ana.llamar("POST", `/api/correo/destinatarios-prueba/${gm.id}/baja`, {})).status, 200);
  const d3 = await documento(ana, "clave-matriz-0003-aaa"); assert.equal((await enviar(ana, d3, { destinatario: DESTINOS.gmail, clave: k() })).status, 409, "dado de baja: hay que confirmar de nuevo"); assert.equal((await enviar(ana, d3, { destinatario: DESTINOS.outlook, clave: k() })).status, 201, "los demás siguen");
  assert.equal((await bd.filas<{ n: number }>("select count(*)::int n from public.envios_correo where estado = 'aceptado'"))[0].n, api.lista.length);
});

Deno.test("correo PRODUCCIÓN simulada: cualquier correo válido sale SIN lista y sin rótulo de prueba; el formato, los permisos y los límites siguen rigiendo", async () => {
  const { ana, marta, api, documento, enviar, k, svc } = await montarCorreo({ fuente: produccion });
  assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.ambiente, "PRODUCCION"); const d = await documento(ana, "clave-prod-0001-aaaaa");
  for (const dest of [...Object.values(DESTINOS), "cliente.cualquiera@hotmail.com", "contabilidad@otra-empresa.org", "x@sub.dominio.com.gt"]) { const r = await enviar(ana, d, { destinatario: dest, clave: k() }); assert.equal(r.status, 201, `${dest}: ${r.texto}`); assert.equal(r.json.envio.estado, "aceptado"); }
  assert.equal(api.lista.length, 8); assert.ok(api.lista.every((m) => !m.cuerpo.subject.startsWith("[PRUEBA]") && !m.cuerpo.html.includes(ROTULO_PRUEBA) && !m.cuerpo.text.includes(ROTULO_PRUEBA) && !/ambiente de pruebas/.test(m.cuerpo.html)), "producción: sin rótulo de prueba");
  assert.ok(api.lista.every((m) => /Factura .+ de /.test(m.cuerpo.subject) && m.cuerpo.attachments.some((a: J) => a.filename.endsWith(".pdf")))); assert.equal((await ana.llamar("GET", "/api/correo/destinatarios-prueba")).status, 200, "la lista de pruebas existe pero no se usa");
  for (const mal of ["a@x.com\r\nBcc: z@x.com", "uno@x.com,dos@x.com", "a@bañera.com", "sin-arroba", "a@x..com"]) { const antes: number = api.llamadas; const r = await enviar(ana, d, { destinatario: mal, clave: k() }); assert.equal(r.status, 400, JSON.stringify(mal)); assert.equal(api.llamadas, antes); }
  assert.equal((await enviar(marta, await documento(ana, "clave-prod-0002-aaaaa"), { destinatario: "nuevo@gmail.com", clave: k(), reenvio: true, confirmacion: "REENVIAR" })).status, 403, "marta (emisora) no reenvía: el permiso rige también en producción");
  // un segundo envío al mismo destinatario sigue exigiendo el reenvío confirmado
  assert.equal((await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() })).status, 409); assert.equal((await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k(), reenvio: true })).status, 400); assert.equal((await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k(), reenvio: true, confirmacion: "REENVIAR" })).status, 201);
  assert.equal(svc.lecturas.artefactos, 1, "9 correos del mismo documento leyeron los artefactos UNA vez");
});

// ============================================================================================================ D. automático por empresa, manual, reenvío, corrección sin tocar lo fiscal
Deno.test("correo automático POR EMPRESA tras certificar: solo con el proveedor NEXA y el interruptor de ESA empresa; un destinatario no autorizado o un fallo no afectan lo fiscal", async () => {
  const { ana, sofia, api, bd, enviar, k, lista, config, documento } = await montarCorreo();
  const certificar = async (c: Cli, clave: string, enviarCorreo: boolean) => {
    const est = (await c.llamar("GET", "/api/estado")).json, cli = est.clientes[0], es = est.establecimientos[0];
    const d = await c.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: GUATE(), lineas: [{ descripcion: "Servicio", cantidad: "1", precio_unitario: "500" }] }); assert.equal(d.status, 200, d.texto);
    await c.llamar("POST", `/api/documentos/${d.json.documento.id}/estado`, { estado: "revisado", version: d.json.documento.version });
    const r = await c.llamar("POST", `/api/documentos/${d.json.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave, enviar_correo: enviarCorreo }); assert.equal(r.status, 200, r.texto); return { id: d.json.documento.id as string, r, email: cli.email as string | undefined };
  };
  // sin configuración de la empresa y sin FEL_CORREO_AUTOMATICO: nada sale aunque se pida
  const a0 = await certificar(ana, "clave-auto-i-0001-aaa", true); assert.equal(a0.r.json.correo_auto, null); assert.equal(api.llamadas, 0);
  const email = (await bd.filas<{ email: string }>("select c.email from public.clientes c join public.documentos d on d.cliente_id = c.id and d.empresa_id = c.empresa_id where d.id = $1", [a0.id]))[0].email; assert.ok(email);
  // proveedor «digifact» + automático: NEXA no envía (lo hace Digifact al certificar); «resend» sin automático: tampoco
  await lista(ana, email); assert.equal((await config(ana, { proveedor: "digifact", automatico: true })).status, 200); assert.equal((await certificar(ana, "clave-auto-i-0002-aaa", true)).r.json.correo_auto, null); assert.equal(api.llamadas, 0);
  assert.equal((await config(ana, { proveedor: "resend", automatico: false })).status, 200); assert.equal((await certificar(ana, "clave-auto-i-0003-aaa", true)).r.json.correo_auto, null); assert.equal(api.llamadas, 0);
  // «resend» + automático: sale al certificar, solo si la petición lo pide, con origen «automatico» y sin permisos de persona
  assert.equal((await config(ana, { proveedor: "resend", automatico: true })).status, 200); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.automatico, true);
  const sinPedir = await certificar(ana, "clave-auto-i-0004-aaa", false); assert.equal(sinPedir.r.json.correo_auto, null); assert.equal(api.llamadas, 0, "sin la casilla no se envía");
  const a = await certificar(ana, "clave-auto-i-0005-aaa", true); assert.equal(a.r.json.correo_auto.estado, "aceptado", JSON.stringify(a.r.json.correo_auto)); assert.equal(api.lista.length, 1); assert.deepEqual(api.lista[0].cuerpo.to, [email]);
  assert.equal((await ana.llamar("GET", `/api/documentos/${a.id}/correos`)).json.envios[0].origen, "automatico");
  // repetir la certificación (misma clave) no vuelve a enviar
  assert.equal((await ana.llamar("POST", `/api/documentos/${a.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave: "clave-auto-i-0005-aaa", enviar_correo: true })).status, 200); assert.equal(api.lista.length, 1, "sin duplicados");
  // OTRA empresa (Sofía) no tiene el automático encendido: nada sale para ella
  const antes = api.llamadas; assert.equal((await certificar(sofia, "clave-auto-i-0006-sof", true)).r.json.correo_auto, null); assert.equal(api.llamadas, antes, "el automático de Ana no es el de Sofía");
  // destinatario no autorizado (se quita de la lista): el documento certifica igual y se informa el motivo
  const { destinatarios } = (await ana.llamar("GET", "/api/correo/destinatarios-prueba")).json; await ana.llamar("POST", `/api/correo/destinatarios-prueba/${destinatarios[0].id}/baja`, {});
  const na = await certificar(ana, "clave-auto-i-0007-aaa", true); assert.equal(na.r.json.documento.estado_fiscal, "certificado"); assert.equal(na.r.json.correo_auto.error, "consentimiento_requerido", "dado de baja: hay que confirmar de nuevo"); assert.equal(api.lista.length, 1);
  // fallo del proveedor: certifica igual; el envío queda «fallido» y se puede reintentar sin duplicar
  await lista(ana, email); api.cola.push({ status: 500, cuerpo: { name: "internal_server_error" } }); const f = await certificar(ana, "clave-auto-i-0008-aaa", true); assert.equal(f.r.json.documento.estado_fiscal, "certificado"); assert.equal(f.r.json.correo_auto.estado, "fallido");
  assert.ok(documento);
});

Deno.test("correo manual, historial, reenvío con confirmación y CORRECCIÓN del destinatario sin tocar el documento fiscal; adjuntos leídos una vez (memoria con invalidación)", async () => {
  const { ana, api, svc, bd, documento, enviar, k, lista, webhook, estadoEnvio, emp } = await montarCorreo();
  await lista(ana, [DESTINOS.gmail, DESTINOS.outlook, DESTINOS.yahoo, "pesona@gmial.com", "persona@gmail.com"].join(",")); const d = await documento(ana, "clave-manual-0001-aaa"), E = await emp(ana);
  const op = (await bd.filas<{ id: string }>("select id from public.operaciones_fiscales where documento_id = $1 and estado = 'confirmada_exitosa'", [d]))[0].id;
  const fiscal = async () => [await fila(bd, "select * from public.documentos where id = $1", [d]), await fila(bd, "select * from public.operaciones_fiscales where documento_id = $1 order by id", [d]), await fila(bd, "select id, tipo, nombre, sha256, tamano from public.artefactos_documento where documento_id = $1 order by tipo", [d]), await fila(bd, "select c.* from public.clientes c join public.documentos x on x.cliente_id = c.id and x.empresa_id = c.empresa_id where x.id = $1", [d]), await fila(bd, "select id from public.eventos_proveedor where documento_id = $1 order by id", [d]).catch(() => "")];
  const ref = await fiscal();
  // envío manual: PDF por defecto; historial con proveedor, estado y origen
  const a = await enviar(ana, d, { destinatario: "pesona@gmial.com", clave: k() }); assert.equal(a.status, 201, a.texto); assert.equal(api.lista[0].cuerpo.attachments.length, 1); assert.equal(api.lista[0].cuerpo.attachments[0].filename.endsWith(".pdf"), true);
  assert.equal(svc.lecturas.artefactos, 1);
  // la dirección tenía un error de escritura y rebotó (webhook): se corrige el DESTINATARIO y se envía a la correcta; el documento no se toca
  const idA = a.json.envio.id, msgA = (await estadoEnvio(idA)).proveedor_mensaje_id!; assert.equal((await (await webhook("email.bounced", msgA)).json()).aplicado, true); assert.equal((await estadoEnvio(idA)).estado, "rebotado");
  const b = await enviar(ana, d, { destinatario: "persona@gmail.com", clave: k(), adjuntar_xml: true }); assert.equal(b.status, 201, b.texto); assert.equal(api.lista[1].cuerpo.attachments.length, 2, "con el interruptor, PDF + XML"); assert.deepEqual(api.lista[1].cuerpo.to, ["persona@gmail.com"]);
  assert.equal(svc.lecturas.artefactos, 1, "el XML ya estaba en memoria (se guardaron los dos al leer): no se volvió a bajar");
  assert.deepEqual(await fiscal(), ref, "documento, operaciones, artefactos, cliente y eventos IDÉNTICOS tras enviar y corregir el destinatario");
  const hist = (await ana.llamar("GET", `/api/documentos/${d}/correos`)).json.envios; assert.deepEqual(hist.map((x: J) => [x.destinatario, x.estado, x.origen, x.proveedor]).sort(), [["persona@gmail.com", "aceptado", "manual", "resend"], ["pesona@gmial.com", "rebotado", "manual", "resend"]].sort());
  assert.ok(hist.every((x: J) => !("contenido" in x) && !("proveedor_mensaje_id" in x)), "el historial no expone contenido ni identificadores del proveedor");
  // mismo destinatario otra vez: «ya enviado»; reenviar exige permiso, palabra y un envío previo aceptado
  const rep = await enviar(ana, d, { destinatario: "persona@gmail.com", clave: k() }); assert.equal(rep.status, 409); assert.equal(rep.json.codigo, "ya_enviado");
  assert.equal((await enviar(ana, d, { destinatario: "persona@gmail.com", clave: k(), reenvio: true })).json.codigo, "confirmacion_requerida"); assert.equal((await enviar(ana, d, { destinatario: "persona@gmail.com", clave: k(), reenvio: true, confirmacion: "reenviar" })).status, 400, "la palabra es REENVIAR");
  const re = await enviar(ana, d, { destinatario: "persona@gmail.com", clave: k(), reenvio: true, confirmacion: "REENVIAR" }); assert.equal(re.status, 201); assert.equal(re.json.envio.origen, "reenvio"); assert.equal(api.lista.length, 3);
  const sinPrevio = await documento(ana, "clave-manual-0002-aaa"); assert.equal((await enviar(ana, sinPrevio, { destinatario: DESTINOS.gmail, clave: k(), reenvio: true, confirmacion: "REENVIAR" })).json.codigo, "sin_envio_previo");
  // ---- memoria de adjuntos: cinco destinatarios del mismo documento, UNA lectura de artefactos
  const d2 = await documento(ana, "clave-manual-0003-aaa"), antes = svc.lecturas.artefactos; for (const dest of [DESTINOS.gmail, DESTINOS.outlook, DESTINOS.yahoo]) assert.equal((await enviar(ana, d2, { destinatario: dest, clave: k(), adjuntar_xml: dest === DESTINOS.yahoo })).status, 201);
  assert.equal(svc.lecturas.artefactos, antes + 1, "tres destinatarios, una lectura de artefactos (el XML también quedó en memoria)"); assert.ok(svc.memoria.adjuntos >= 4 && svc.memoria.bytesAdjuntos > 0);
  const pdfEnviado = Uint8Array.from(atob(api.lista.at(-1)!.cuerpo.attachments[0].content), (c) => c.charCodeAt(0)), pdfBd = (await bd.filas<{ sha256: string }>("select sha256 from public.artefactos_documento where documento_id = $1 and tipo = 'pdf'", [d2]))[0].sha256;
  assert.equal([...new Uint8Array(await crypto.subtle.digest("SHA-256", pdfEnviado))].map((x) => x.toString(16).padStart(2, "0")).join(""), pdfBd, "lo enviado desde la memoria es idéntico al certificado");
  // invalidación explícita → se vuelve a leer
  const op2 = (await bd.filas<{ id: string }>("select id from public.operaciones_fiscales where documento_id = $1 and estado = 'confirmada_exitosa'", [d2]))[0].id; svc.invalidarAdjuntos(E, op2); assert.equal(svc.memoria.adjuntos >= 1, true);
  const d2b = svc.lecturas.artefactos; await lista(ana, "cuarto@gmail.com"); assert.equal((await enviar(ana, d2, { destinatario: "cuarto@gmail.com", clave: k() })).status, 201); assert.equal(svc.lecturas.artefactos, d2b + 1, "tras invalidar se lee de nuevo");
  // vigencia: pasada la vigencia de la memoria se vuelve a leer
  const real = Date.now; try { Date.now = () => real() + 11 * 60_000; await lista(ana, "quinto@gmail.com"); const x = svc.lecturas.artefactos; assert.equal((await enviar(ana, d2, { destinatario: "quinto@gmail.com", clave: k() })).status, 201); assert.equal(svc.lecturas.artefactos, x + 1, "vencida la vigencia, se lee otra vez"); } finally { Date.now = real; }
  // un archivo que NO coincide con su huella no se envía ni se queda en memoria; al repararlo vuelve a funcionar
  const d3 = await documento(ana, "clave-manual-0004-aaa"); const orig = (await bd.filas<{ contenido: Uint8Array }>("select contenido from public.artefactos_documento where documento_id = $1 and tipo = 'pdf'", [d3]))[0].contenido;
  await bd.ejecutar("alter table public.artefactos_documento disable trigger user"); await bd.ejecutar("alter table public.artefactos_documento drop constraint artefactos_documento_check");   // solo en esta prueba: se simula un archivo alterado fuera de la aplicación
  await bd.ejecutar("update public.artefactos_documento set contenido = decode('25504446', 'hex') where documento_id = $1 and tipo = 'pdf'", [d3]);
  const alt = await enviar(ana, d3, { destinatario: DESTINOS.gmail, clave: k() }); const nAntes = api.lista.length; assert.equal(alt.status, 409); assert.equal(alt.json.codigo, "adjunto_alterado"); assert.equal(api.lista.length, nAntes, "no se envió");
  await bd.ejecutar("update public.artefactos_documento set contenido = $2 where documento_id = $1 and tipo = 'pdf'", [d3, orig]); await bd.ejecutar("alter table public.artefactos_documento add constraint artefactos_documento_check check (sha256 = encode(sha256(contenido), 'hex') and tamano = octet_length(contenido))"); await bd.ejecutar("alter table public.artefactos_documento enable trigger user");
  assert.equal((await enviar(ana, d3, { destinatario: DESTINOS.gmail, clave: k() })).status, 201, "reparado el archivo, se envía");
});

// ============================================================================================================ E. estados, webhook, reintentos, errores sin efecto fiscal
Deno.test("correo ESTADOS: solicitado (en curso) → aceptado → entregado | rebotado; rechazado y fallido; idempotente y sin retroceso; el proveedor simulado nunca se confirma por webhook", async () => {
  const { ana, api, bd, documento, enviar, k, lista, webhook, estadoEnvio } = await montarCorreo();
  await lista(ana, [DESTINOS.gmail, DESTINOS.outlook, DESTINOS.yahoo, DESTINOS.empresa].join(",")); const d = await documento(ana, "clave-estados-0001-aa");
  // SOLICITADO mientras el proveedor responde (se guarda ANTES de hablar con él)
  api.retardoMs = 250; const p = enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() }); let visto = ""; for (let i = 0; i < 30 && visto !== "solicitado"; i++) { await new Promise((r) => setTimeout(r, 20)); visto = (await bd.filas<{ estado: string }>("select estado from public.envios_correo where destinatario = $1", [DESTINOS.gmail]))[0]?.estado ?? ""; }
  assert.equal(visto, "solicitado", "mientras el proveedor responde, el envío ya está registrado como «solicitado»"); const r1 = await p; api.retardoMs = 0; assert.equal(r1.json.envio.estado, "aceptado");
  const id1 = r1.json.envio.id, msg1 = (await estadoEnvio(id1)).proveedor_mensaje_id!;
  // aceptado ≠ entregado: solo el webhook firmado lo confirma
  assert.equal((await webhook("email.delivered", msg1)).status, 200); assert.equal((await estadoEnvio(id1)).estado, "entregado"); assert.ok((await bd.filas<{ e: string }>("select entrega_en::text e from public.envios_correo where id = $1", [id1]))[0].e);
  assert.equal(((await (await webhook("email.delivered", msg1)).json()) as J).motivo, "repetido", "idempotente"); assert.equal(((await (await webhook("email.bounced", msg1)).json()) as J).motivo, "estado_final", "un evento tardío no retrocede un estado final"); assert.equal((await estadoEnvio(id1)).estado, "entregado");
  // rebotado
  const r2 = await enviar(ana, d, { destinatario: DESTINOS.outlook, clave: k() }); const msg2 = (await estadoEnvio(r2.json.envio.id)).proveedor_mensaje_id!; assert.equal(((await (await webhook("email.bounced", msg2)).json()) as J).aplicado, true); const rb = await estadoEnvio(r2.json.envio.id); assert.equal(rb.estado, "rebotado");
  assert.equal((await bd.filas<{ error_codigo: string }>("select error_codigo from public.envios_correo where id = $1", [r2.json.envio.id]))[0].error_codigo, "rebotado");
  assert.ok((await ana.llamar("GET", `/api/documentos/${d}/correos`)).json.envios.some((x: J) => x.estado === "rebotado" && x.error_codigo === "rebotado"));
  // eventos que no son de entrega y mensajes desconocidos: se reconocen y no cambian nada
  assert.equal(((await (await webhook("email.opened", msg1)).json()) as J).ignorado, true); assert.equal(((await (await webhook("email.delivered", "re_desconocido_999")).json()) as J).motivo, "desconocido");
  // rechazado por el proveedor (dominio no verificado) y fallido (5xx / respuesta perdida)
  api.cola.push({ status: 403, cuerpo: { name: "validation_error", message: "The yahoo.com domain is not verified. Please, add and verify your domain" } }); const rr = await enviar(ana, d, { destinatario: DESTINOS.yahoo, clave: k() }); assert.equal(rr.json.envio.estado, "rechazado"); assert.equal(rr.json.envio.error_codigo, "dominio_no_verificado");
  assert.ok(!rr.texto.includes("yahoo.com domain"), "el texto del proveedor no se reenvía");
  api.cola.push({ status: 503, cuerpo: {} }); const rf = await enviar(ana, d, { destinatario: DESTINOS.empresa, clave: k() }); assert.equal(rf.json.envio.estado, "fallido"); assert.equal(rf.json.envio.error_codigo, "http_503");
  // el proveedor SIMULADO (clase CorreoSimulado → proveedor «simulado») nunca se confirma por webhook
  const sim = await montarCorreo({ env: { FEL_CORREO: "simulado" } }); const ds = await sim.documento(sim.ana, "clave-estados-0002-aa"); const rs = await sim.enviar(sim.ana, ds, { destinatario: DESTINOS.gmail, clave: sim.k() }); assert.equal(rs.json.envio.proveedor, "simulado");
  const ms = (await sim.estadoEnvio(rs.json.envio.id)).proveedor_mensaje_id!; assert.equal(((await (await sim.webhook("email.delivered", ms)).json()) as J).motivo, "desconocido"); assert.equal((await sim.estadoEnvio(rs.json.envio.id)).estado, "aceptado", "queda «aceptado»: no se afirma una entrega que no existió");
  assert.ok(new CorreoSimulado().nombre === "simulado");
});

Deno.test("correo REINTENTOS: un envío fallido se retoma con la MISMA clave del proveedor — un solo mensaje real aunque la respuesta se haya perdido; sin duplicados", async () => {
  const { ana, api, bd, documento, enviar, k, lista } = await montarCorreo(); await lista(ana, `${DESTINOS.gmail},${DESTINOS.outlook}`); const d = await documento(ana, "clave-reint-0001-aaa");
  // el proveedor CREÓ el mensaje pero la respuesta se perdió (resultado incierto)
  api.cola.push({ perderRespuesta: true }); const a = await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() }); assert.equal(a.json.envio.estado, "fallido"); assert.equal(a.json.envio.error_codigo, "red"); assert.equal(api.lista.length, 1, "el mensaje sí existe en el proveedor");
  // la persona reintenta (otra clave de pantalla): se retoma el MISMO envío y el proveedor devuelve el mismo mensaje
  const b = await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() }); assert.equal(b.status, 201, b.texto); assert.equal(b.json.envio.id, a.json.envio.id, "se retoma el mismo envío"); assert.equal(b.json.envio.estado, "aceptado"); assert.equal(api.lista.length, 1, "UN solo mensaje en el proveedor: el reintento no duplicó");
  assert.equal(api.llamadas, 2); assert.equal(new Set(api.urls).size, 1); assert.equal((await bd.filas<{ n: number }>("select count(*)::int n from public.envios_correo where documento_id = $1", [d]))[0].n, 1, "una sola fila en el historial");
  assert.equal(api.lista[0].clave.startsWith((await ana.llamar("GET", "/api/estado")).json.empresa.id + ":"), true, "la clave de idempotencia lleva la empresa");
  // errores de red repetidos y luego éxito
  for (const e of [{ status: 429 }, { status: 500 }, { error: new DOMException("aborted", "AbortError") }] as const) { api.cola.push(e); const x = await enviar(ana, d, { destinatario: DESTINOS.outlook, clave: k() }); assert.equal(x.json.envio.estado, "fallido", JSON.stringify(e)); assert.ok(["http_429", "http_500", "tiempo_agotado"].includes(x.json.envio.error_codigo)); }
  const ok = await enviar(ana, d, { destinatario: DESTINOS.outlook, clave: k() }); assert.equal(ok.json.envio.estado, "aceptado"); assert.equal(api.lista.length, 2, "tres fallos y un éxito: dos mensajes en total (uno por destinatario)"); assert.equal((await bd.filas<{ n: number }>("select count(*)::int n from public.envios_correo where documento_id = $1", [d]))[0].n, 2);
  // un rechazo (4xx del proveedor) NO se «retoma»: es una decisión del proveedor; se puede enviar de nuevo (nueva fila) y el proveedor decide
  api.cola.push({ status: 422, cuerpo: { name: "validation_error" } }); await lista(ana, "x@gmail.com"); const rz = await enviar(ana, d, { destinatario: "x@gmail.com", clave: k() }); assert.equal(rz.json.envio.estado, "rechazado");
});

Deno.test("correo: un error del proveedor NUNCA cambia el estado fiscal (sin operaciones, artefactos ni eventos nuevos)", async () => {
  const { ana, api, bd, documento, enviar, k, lista } = await montarCorreo(); await lista(ana, DESTINOS.gmail); const d = await documento(ana, "clave-fiscal-0001-aaa");
  const ant = async () => [await fila(bd, "select * from public.documentos where id = $1", [d]), await fila(bd, "select * from public.operaciones_fiscales where documento_id = $1 order by id", [d]), await fila(bd, "select id, sha256 from public.artefactos_documento where documento_id = $1 order by id", [d])];
  const ref = await ant();
  for (const f of [{ status: 500 }, { status: 429 }, { status: 401, cuerpo: { name: "missing_api_key", message: "API key is invalid" } }, { status: 403, cuerpo: { name: "validation_error", message: "You can only send testing emails to your own email address" } }, { error: new TypeError("fetch failed") }, { status: 200, cuerpo: {} }, { status: 422, cuerpo: { name: "validation_error" } }] as const) {
    api.cola.push(f); const r = await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() }); assert.ok(["fallido", "rechazado"].includes(r.json.envio.estado), `${JSON.stringify(f)} → ${r.json.envio.estado}`);
    assert.deepEqual(await ant(), ref, `${JSON.stringify(f)}: el documento certificado no cambió`);
  }
  assert.equal((await bd.filas<{ e: string }>("select estado_fiscal e from public.documentos where id = $1", [d]))[0].e, "certificado");
  // el correo se puede enviar después con normalidad (el estado fiscal nunca se tocó)
  assert.equal((await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() })).json.envio.estado, "aceptado"); assert.deepEqual(await ant(), ref);
});

Deno.test("correo: idempotencia y concurrencia — la misma clave no envía dos veces y ocho envíos simultáneos al mismo destinatario producen UN solo mensaje", async () => {
  const { ana, api, bd, documento, enviar, k, lista } = await montarCorreo(); await lista(ana, `${DESTINOS.gmail},${DESTINOS.outlook}`); const d = await documento(ana, "clave-conc-0001-aaaa"); api.retardoMs = 30;
  const clave = k("misma"); const [a, b] = [await enviar(ana, d, { destinatario: DESTINOS.gmail, clave }), await enviar(ana, d, { destinatario: DESTINOS.gmail, clave })]; assert.equal(a.status, 201); assert.equal(b.status, 200); assert.equal(b.json.repetido, true); assert.equal(b.json.envio.id, a.json.envio.id); assert.equal(api.lista.length, 1);
  assert.equal((await enviar(ana, d, { destinatario: DESTINOS.outlook, clave })).json.codigo, "clave_en_uso", "una clave usada para otro destinatario se rechaza");
  const rs = await Promise.all(Array.from({ length: 8 }, () => enviar(ana, d, { destinatario: DESTINOS.outlook, clave: k() }))); assert.equal(rs.filter((r) => r.status === 201).length, 1, `una sola solicitud llegó al proveedor: ${rs.map((r) => r.status)}`); assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.status === 409 || r.status === 200));
  assert.equal(api.lista.length, 2, "dos destinatarios, dos mensajes: sin duplicados"); assert.equal((await bd.filas<{ n: number }>("select count(*)::int n from public.envios_correo where estado = 'aceptado'"))[0].n, 2);
  const mismaClave = k("conc"), rc = await Promise.all(Array.from({ length: 8 }, () => enviar(ana, d, { destinatario: "ocho@gmail.com", clave: mismaClave }))); await lista(ana, "ocho@gmail.com"); assert.ok(api.lista.filter((m) => m.cuerpo.to[0] === "ocho@gmail.com").length <= 1); assert.ok(rc.length === 8);
});

Deno.test("correo: exclusión mutua por empresa — con «digifact» o «ninguno» NEXA no envía; con «resend» sí; «ambos» exige confirmación; la elección de una empresa no afecta a la otra", async () => {
  const { ana, sofia, api, documento, enviar, k, lista, config } = await montarCorreo(); await lista(ana, DESTINOS.gmail); const dA = await documento(ana, "clave-excl-0001-aaaa"), dS = await documento(sofia, "clave-excl-0002-sof"); await lista(sofia, DESTINOS.gmail);
  assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.proveedorEmpresa, null, "sin elección guardada: rigen las variables de entorno antiguas");
  assert.equal((await config(ana, { proveedor: "digifact" })).status, 200); const e1 = await enviar(ana, dA, { destinatario: DESTINOS.gmail, clave: k() }); assert.equal(e1.status, 409); assert.equal(e1.json.codigo, "proveedor_no_habilitado"); assert.match(e1.json.mensaje, /Digifact/);
  assert.equal((await config(ana, { proveedor: "ninguno" })).status, 200); assert.equal((await enviar(ana, dA, { destinatario: DESTINOS.gmail, clave: k() })).json.codigo, "proveedor_no_habilitado"); assert.equal(api.llamadas, 0, "ningún correo salió");
  assert.equal((await config(sofia, { proveedor: "resend" })).status, 200); assert.equal((await enviar(sofia, dS, { destinatario: DESTINOS.gmail, clave: k() })).status, 201, "Sofía sí envía por NEXA"); assert.equal((await enviar(ana, dA, { destinatario: DESTINOS.gmail, clave: k() })).status, 409, "mientras Ana sigue en «ninguno»");
  assert.equal((await config(ana, { proveedor: "ambos" })).status >= 400, true, "«ambos» exige confirmación expresa"); assert.equal((await config(ana, { proveedor: "ambos", confirma_ambos: true })).status, 200);
  assert.equal((await config(ana, { proveedor: "resend" })).status, 200); assert.equal((await enviar(ana, dA, { destinatario: DESTINOS.gmail, clave: k() })).status, 201); assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.proveedorEmpresa, "resend");
  assert.equal((await config(await new (await montarCorreo()).Cli("marta").entrar(), { proveedor: "resend" })).status, 403, "marta (emisora) no configura el correo");
});

// ============================================================================================================ F. webhook por la ruta de nexa-sys (frontera de confianza)
Deno.test("webhook de Resend en nexa-sys: ruta anclada, firma Svix obligatoria, sin usar el secreto de sistema, replay y manipulación rechazados, y la frontera de confianza intacta", async () => {
  const { ana, api, bd, documento, enviar, k, lista, estadoEnvio } = await montarCorreo(); await lista(ana, `${DESTINOS.gmail},${DESTINOS.outlook}`); const d = await documento(ana, "clave-wh-0001-aaaaaa");
  const SYS = "secreto-de-sistema-para-pruebas-0123456789"; let llamadasSys = 0, funciones: string[] = [];
  const sysBd = { rpc: async (fn: string, a: Record<string, unknown>) => { llamadasSys++; funciones.push(fn); return await bd.rpc(fn, a); } } as unknown as BdDemo;
  const conteo: ResultadoTick = { ordenesVencidas: 0, bolsonRevisado: 0, operacionesPendientes: 0, fallidasManuales: 0, consumosIncoherentes: 0, saldosInconsistentes: 0, monederosInconsistentes: 0 };
  const h = crearManejadorSistema({ sys: () => sysBd, secreto: SYS, correoWebhook: (req) => manejarWebhookResend(req, { secreto: WHSEC, rpc: (fn, a) => sysBd.rpc(fn, a) }) }); void conteo;
  const r1 = await enviar(ana, d, { destinatario: DESTINOS.gmail, clave: k() }), msg = (await estadoEnvio(r1.json.envio.id)).proveedor_mensaje_id!;
  const llamar = async (ruta: string, o: { cuerpo?: string; id?: string; ts?: string; firma?: string; metodo?: string; cab?: Record<string, string> } = {}) => {
    const cuerpo = o.cuerpo ?? JSON.stringify({ type: "email.delivered", created_at: new Date().toISOString(), data: { email_id: msg } }), id = o.id ?? "msg_" + crypto.randomUUID(), ts = o.ts ?? String(Math.floor(Date.now() / 1000));
    return await h(new Request("http://x" + ruta, { method: o.metodo ?? "POST", headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": o.firma ?? await firmarSvix(WHSEC, id, ts, cuerpo), ...(o.cab ?? {}) }, body: o.metodo === "GET" ? undefined : cuerpo }));
  };
  assert.ok(RUTA_WEBHOOK_CORREO.test("/api/correo/webhook/resend") && RUTA_WEBHOOK_CORREO.test("/functions/v1/nexa-sys/api/correo/webhook/resend") && RUTA_WEBHOOK_CORREO.test("/nexa-sys/api/correo/webhook/resend"));
  for (const mala of ["/x/api/correo/webhook/resend", "/api/correo/webhook/resend/x", "/api/correo/webhook/resend/../tick", "/api/correo/webhook", "/api/correo/webhook/resendx", "//api/correo/webhook/resend"]) assert.ok(!RUTA_WEBHOOK_CORREO.test(mala), `ruta anclada: ${mala}`);
  // sin firma, firma falsa, firma de otro secreto, cuerpo manipulado, marca de tiempo vieja o futura: 401 y NADA llega a la base
  const cuerpoOk = JSON.stringify({ type: "email.delivered", created_at: new Date().toISOString(), data: { email_id: msg } }), idc = "msg_x", tsc = String(Math.floor(Date.now() / 1000)), firmaOk = await firmarSvix(WHSEC, idc, tsc, cuerpoOk);
  const otroSecreto = "whsec_" + btoa("otro-secreto-completamente-distinto-0123456789");
  for (const [n, o] of [["firma falsa", { cuerpo: cuerpoOk, id: idc, ts: tsc, firma: "v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" }], ["firma de otro secreto", { cuerpo: cuerpoOk, id: idc, ts: tsc, firma: await firmarSvix(otroSecreto, idc, tsc, cuerpoOk) }], ["cuerpo manipulado", { cuerpo: cuerpoOk.replace("email.delivered", "email.bounced"), id: idc, ts: tsc, firma: firmaOk }],
    ["id distinto", { cuerpo: cuerpoOk, id: "msg_y", ts: tsc, firma: firmaOk }], ["marca vieja (replay)", { cuerpo: cuerpoOk, id: idc, ts: String(Math.floor(Date.now() / 1000) - 3600), firma: await firmarSvix(WHSEC, idc, String(Math.floor(Date.now() / 1000) - 3600), cuerpoOk) }], ["marca futura", { cuerpo: cuerpoOk, id: idc, ts: String(Math.floor(Date.now() / 1000) + 3600), firma: await firmarSvix(WHSEC, idc, String(Math.floor(Date.now() / 1000) + 3600), cuerpoOk) }]] as const) {
    const r = await llamar("/api/correo/webhook/resend", o); assert.equal(r.status, 401, n); assert.equal(((await r.json()) as J).codigo, "firma_no_valida"); }
  const sinCab = await h(new Request("http://x/api/correo/webhook/resend", { method: "POST", body: cuerpoOk })); assert.equal(sinCab.status, 401); assert.equal(llamadasSys, 0, "ninguna petición sin firma válida tocó la base de sistema"); assert.equal((await estadoEnvio(r1.json.envio.id)).estado, "aceptado");
  // el secreto de SISTEMA no sustituye a la firma, y la firma no necesita el secreto de sistema
  assert.equal((await llamar("/api/correo/webhook/resend", { firma: "v1,AAAA", cab: { "x-nexa-sys-secreto": SYS, authorization: `Bearer ${SYS}` } })).status, 401, "con el secreto de sistema pero sin firma: no entra");
  const ok = await llamar("/api/correo/webhook/resend"); assert.equal(ok.status, 200, "con firma válida entra SIN el secreto de sistema"); assert.equal(((await ok.json()) as J).aplicado, true); assert.equal((await estadoEnvio(r1.json.envio.id)).estado, "entregado");
  assert.deepEqual([...new Set(funciones)], ["fel_sys_correo_entrega"], "la ÚNICA función de base que toca el webhook"); const ya = await llamar("/api/correo/webhook/resend"); assert.equal(((await ya.json()) as J).motivo, "repetido", "reintento de Resend: idempotente");
  // por prefijo de la función de Supabase
  const r2 = await enviar(ana, d, { destinatario: DESTINOS.outlook, clave: k() }); const msg2 = (await estadoEnvio(r2.json.envio.id)).proveedor_mensaje_id!;
  assert.equal((await llamar("/functions/v1/nexa-sys/api/correo/webhook/resend", { cuerpo: JSON.stringify({ type: "email.bounced", created_at: new Date().toISOString(), data: { email_id: msg2 } }) })).status, 200); assert.equal((await estadoEnvio(r2.json.envio.id)).estado, "rebotado");
  // métodos y cuerpos
  assert.equal((await llamar("/api/correo/webhook/resend", { metodo: "GET" })).status, 405); assert.equal((await llamar("/api/correo/webhook/resend", { cuerpo: "x".repeat(70_000) })).status, 413);
  const malCuerpo = "no es json", i3 = "msg_j", t3 = String(Math.floor(Date.now() / 1000)); assert.equal((await llamar("/api/correo/webhook/resend", { cuerpo: malCuerpo, id: i3, ts: t3 })).status, 400);
  assert.equal((await llamar("/api/correo/webhook/resend", { cuerpo: JSON.stringify({ type: "email.delivered", data: { email_id: "x'; drop table envios_correo; --" } }) })).status, 400, "identificador no válido: rechazado antes de la base");
  // sin la ruta configurada (sin RESEND_WEBHOOK_SECRET) la ruta NO existe en nexa-sys: cae en el control de siempre
  const sinRuta = crearManejadorSistema({ sys: () => sysBd, secreto: SYS }); const n = llamadasSys; const rr = await sinRuta(new Request("http://x/api/correo/webhook/resend", { method: "POST", body: cuerpoOk })); assert.ok(rr.status === 404 || rr.status === 401 || rr.status === 503, `sin ruta: ${rr.status}`); assert.equal(llamadasSys, n);
  assert.equal((await manejarWebhookResend(new Request("http://x", { method: "POST", body: cuerpoOk }), { secreto: undefined, rpc: async () => { throw new Error("no debía llamarse"); } })).status, 503, "sin secreto de firma configurado no se acepta nada");
  assert.ok(api.lista.length >= 2);
});

Deno.test("frontera de confianza del correo: lo delegable incluye contexto, destinatario y logotipo; el webhook NO es delegable ni lo ejecuta la función de usuarios; el manejador del webhook solo lo importa nexa-sys", async () => {
  for (const f of ["correo_contexto", "correo_dest_permite", "logotipo_meta", "logotipo_contenido", "doc_correo", "artefactos_op", "auditoria_contar", "op_certificada"]) assert.ok(FN_DELEGABLES.has(f), `nexa-sys acepta fel_sys_${f}`);
  for (const f of ["correo_entrega", "logotipo_guardar", "logotipo_quitar", "correo_destinatario_agregar", "correo_config_guardar"]) assert.ok(!FN_DELEGABLES.has(f), `fel_sys_${f} no es delegable por la sesión de una persona`);
  const RAIZ = new URL("../", import.meta.url).pathname;
  for (const f of ["src/api.ts", "src/api_practico.ts", "src/api_correo.ts", "src/api_logotipo.ts", "src/correo/servicio.ts", "src/correo/entorno.ts", "nube/funcion.ts", "servidor.ts"]) { const t = await Deno.readTextFile(RAIZ + f); assert.ok(!/webhook_resend|RESEND_WEBHOOK_SECRET|manejarWebhookResend|fel_sys_correo_entrega/.test(t), `${f} no conoce el webhook de entrega (solo nexa-sys)`); }
  const sis = await Deno.readTextFile(RAIZ + "nube/sistema.ts"); assert.match(sis, /RESEND_WEBHOOK_SECRET/); assert.match(sis, /manejarWebhookResend/);
});

// ============================================================================================================ G. gestión de destinatarios: importar varios, historial visible, permisos y mensajes
Deno.test("destinatarios de prueba: importar varios (mezcla de formatos, duplicados, inválidos, tope), quitar, historial visible con quién y cuándo, y permisos", async () => {
  const { ana, luis, marta, sofia, bd, lista } = await montarCorreo(); const LISTA = "/api/correo/destinatarios-prueba";
  assert.deepEqual(partirLista("a@x.com, b@x.com;c@x.com\nd@x.com\r\n  \n Pepe <e@x.com>;; @f.com\t g@x.com"), ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com", "@f.com", "g@x.com"], "separadores: coma, punto y coma, líneas, tabulador y «Nombre <correo>»");
  const r = await lista(ana, "Uno@Gmail.com\nuno@gmail.com\n@Empresa.com\nmalo\nx y@z.com\na@bañera.com\nuno@x.com,dos@x.com\n" + "q@x.com\r\nBcc: z@x.com"); assert.equal(r.status, 201, r.texto);
  assert.equal(r.json.agregados, 5, JSON.stringify(r.json)); assert.equal(r.json.duplicados_en_la_lista, 1, "el repetido dentro de la lista se cuenta aparte"); const ok = r.json.resultados.filter((x: J) => x.ok).map((x: J) => x.valor), mal = r.json.resultados.filter((x: J) => !x.ok);
  assert.deepEqual(ok.sort(), ["@empresa.com", "dos@x.com", "q@x.com", "uno@gmail.com", "uno@x.com"].sort(), "lo válido se agrega normalizado; una línea «a,b» son dos correos válidos"); assert.ok(mal.every((x: J) => typeof x.motivo === "string" && x.motivo.length > 5 && !/[\r\n]/.test(x.valor)), "cada rechazo trae su motivo y ningún salto de línea");
  assert.ok(mal.some((x: J) => /No es un correo válido/.test(x.motivo)), "motivo claro");
  assert.equal((await ana.llamar("GET", LISTA)).json.destinatarios.length, 5);
  const otra = await lista(ana, "uno@gmail.com\n@empresa.com"); assert.equal(otra.status, 200); assert.equal(otra.json.agregados, 0); assert.ok(otra.json.resultados.every((x: J) => /ya está/.test(x.motivo)), "los que ya estaban se rechazan con su motivo");
  // vacíos, demasiados y tipos raros
  assert.equal((await lista(ana, "   \n ,; ")).status, 400); assert.equal((await ana.llamar("POST", LISTA + "/importar", {})).status, 400); assert.equal((await ana.llamar("POST", LISTA + "/importar", { texto: 5 })).status, 400);
  assert.equal((await lista(ana, Array.from({ length: 101 }, (_, i) => `m${i}@lote.test`).join("\n"))).status, 400, "más de 100 a la vez");
  // tope de 50 por empresa: lo que no cabe se rechaza con motivo
  const lote = await lista(ana, Array.from({ length: 60 }, (_, i) => `t${i}@tope.test`).join("\n")); assert.equal(lote.json.agregados, 45, "caben 45 más hasta llegar a 50"); assert.equal(lote.json.rechazados, 15); assert.ok(lote.json.resultados.filter((x: J) => !x.ok).every((x: J) => /hasta 50/.test(x.motivo)));
  assert.equal((await ana.llamar("GET", LISTA)).json.destinatarios.length, 50);
  // quitar (POST …/baja) y volver a agregar; no se puede quitar el de otra empresa
  const d = (await ana.llamar("GET", LISTA)).json.destinatarios; const uno = d.find((x: J) => x.destinatario === "uno@gmail.com");
  assert.equal((await sofia.llamar("POST", `${LISTA}/${uno.id}/baja`, {})).status, 404, "Sofía es propietaria de SU empresa: el id de un destinatario de Ana no existe allí");
  assert.equal((await ana.llamar("POST", `${LISTA}/${uno.id}/baja`, {})).status, 200); assert.equal((await ana.llamar("GET", LISTA)).json.destinatarios.length, 49); assert.equal((await lista(ana, "uno@gmail.com")).json.agregados, 1, "se puede volver a agregar tras quitarlo");
  assert.ok(luis && marta && bd);
});

Deno.test("destinatarios de prueba: el historial muestra quién agregó y quién quitó y cuándo (incluso lo quitado); emisor y lector no ven ni importan; otra empresa no ve nada", async () => {
  const { ana, luis, marta, sofia, bd, lista } = await montarCorreo(); const LISTA = "/api/correo/destinatarios-prueba";
  assert.equal((await lista(ana, "a1@gmail.com\na2@gmail.com")).json.agregados, 2); assert.equal((await ana.llamar("POST", LISTA, { destinatario: "a3@gmail.com" })).status, 201); assert.equal((await luis.llamar("POST", LISTA, { destinatario: "l1@gmail.com" })).status, 201);
  const l = (await ana.llamar("GET", LISTA)).json.destinatarios; const a1 = l.find((x: J) => x.destinatario === "a1@gmail.com"); assert.equal((await luis.llamar("POST", `${LISTA}/${a1.id}/baja`, {})).status, 200, "Luis (administrador) quita lo que agregó Ana");
  const h = await ana.llamar("GET", LISTA + "/historial"); assert.equal(h.status, 200); const mv = h.json.movimientos as J[]; assert.equal(mv.length, 4, "los cuatro correos, incluido el quitado");
  const q = mv.find((x) => x.destinatario === "a1@gmail.com")!; assert.equal(q.activo, false); assert.equal(q.agregado_por_nombre, correoDemo("Ana Torres"), "quién lo agregó (sin perfil aún: su correo de acceso)"); assert.equal(q.baja_por_nombre, correoDemo("Luis Méndez"), "quién lo quitó"); assert.ok(q.agregado_en && q.baja_en);
  const v = mv.find((x) => x.destinatario === "l1@gmail.com")!; assert.equal(v.activo, true); assert.equal(v.agregado_por_nombre, correoDemo("Luis Méndez")); assert.equal(v.baja_en, null);
  // auditoría de la base: una por alta y por baja, con el correo enmascarado
  const aud = await bd.filas<{ accion: string; datos: J }>("select accion, datos from public.auditoria where accion like 'correo.destinatario%' order by id"); assert.ok(aud.filter((x) => x.accion === "correo.destinatario_prueba_agregado").length >= 4); assert.equal(aud.filter((x) => x.accion === "correo.destinatario_prueba_baja").length, 1);
  assert.ok(!aud.some((x) => /a1@gmail|a2@gmail|l1@gmail/.test(JSON.stringify(x.datos))), "la auditoría enmascara los correos");
  // permisos: emisor y lector no ven la lista, el historial ni importan
  for (const c of [marta]) { for (const [m, r, b] of [["GET", LISTA], ["GET", LISTA + "/historial"], ["POST", LISTA + "/importar", { texto: "x@gmail.com" }], ["POST", LISTA, { destinatario: "x@gmail.com" }]] as const) { const x = await c.llamar(m, r, b); assert.equal(x.status, 403, `${m} ${r}`); assert.equal(x.json.codigo, "no_autorizado"); } }
  // otra empresa: su lista y su historial son suyos (vacíos), y una baja con el id de Ana no existe para ella
  assert.deepEqual((await sofia.llamar("GET", LISTA)).json.destinatarios, []); assert.deepEqual((await sofia.llamar("GET", LISTA + "/historial")).json.movimientos, []);
  assert.equal((await sofia.llamar("POST", `${LISTA}/${a1.id}/baja`, {})).status, 404, "el id de otra empresa no existe"); assert.equal((await sofia.llamar("POST", `${LISTA}/${l.find((x: J) => x.destinatario === "a2@gmail.com").id}/baja`, {})).status, 404);
  assert.equal((await ana.llamar("GET", LISTA)).json.destinatarios.length, 3, "la lista de Ana no cambió");
  // límite de tasa de los cambios por persona (20/min): la importación cuenta como uno
  const x = await Promise.all(Array.from({ length: 25 }, (_, i) => luis.llamar("POST", LISTA, { destinatario: `lote${i}@gmail.com` }))); assert.ok(x.some((r) => r.status === 429), "pasado el límite se responde 429");
});

// ============================================================================================================ H. proveedor: cabeceras seguras e imágenes en línea
Deno.test("proveedor: saltos de línea o controles en de/para/asunto/archivo/CID, o varios destinatarios, se RECHAZAN sin llamar a la red (Resend y simulado); lo correcto sí sale con la imagen en línea", async () => {
  const api = new ApiResendSimulada(), resend = new ResendCorreo({ apiKey: CLAVE_API, fetchImpl: api.fetch }), sim = new CorreoSimulado();
  const base: MensajeCorreo = { de: "NEXA FEL <facturas@ejemplo.com>", para: "a@gmail.com", asunto: "Factura A-1", html: "<p>x</p>", texto: "x", clave: "emp:clave-123456", adjuntos: [{ nombre: "A-1.pdf", mime: "application/pdf", contenido: new Uint8Array([37, 80, 68, 70]) }] };
  const png = { cid: "logo-0123", nombre: "logotipo.png", mime: "image/png", contenido: new Uint8Array([1, 2, 3]) };
  const malos: Partial<MensajeCorreo>[] = [{ para: "a@gmail.com\r\nBcc: z@x.com" }, { para: "a@gmail.com, b@gmail.com" }, { para: "a@gmail.com;b@gmail.com" }, { para: "Pepe <a@gmail.com>" }, { asunto: "Factura\r\nBcc: z@x.com" }, { asunto: "Factura\nX" }, { asunto: "a\u0000b" }, { asunto: "a\u2028b" },
    { de: "NEXA <a@x.com>\r\nBcc: z@x.com" }, { adjuntos: [{ nombre: "x\r\n.pdf", mime: "application/pdf", contenido: new Uint8Array([1]) }] }, { incrustados: [{ ...png, cid: 'x" onerror="1' }] }, { incrustados: [{ ...png, cid: "a b" }] }, { incrustados: [{ ...png, nombre: "l\n.png" }] }];
  for (const [i, m] of malos.entries()) { const msg = { ...base, clave: `emp:clave-${i}-xxxxxx`, ...m }; assert.deepEqual(await resend.enviar(msg), { estado: "rechazado", codigo: "cabecera_invalida" }, `Resend ${i}`); assert.deepEqual(await sim.enviar(msg), { estado: "rechazado", codigo: "cabecera_invalida" }, `simulado ${i}`); }
  assert.equal(api.llamadas, 0, "ninguno llegó a la red"); assert.equal(sim.enviados.length, 0);
  // lo correcto sale; la imagen en línea viaja con su content_id y su tipo; el reply-to inválido simplemente se omite
  const ok = await resend.enviar({ ...base, clave: "emp:clave-ok-aaaaaa", incrustados: [png], responderA: "facturas@x.com" }); assert.equal(ok.estado, "aceptado"); const c = api.lista[0].cuerpo;
  assert.deepEqual(c.attachments.map((a: J) => [a.filename, a.content_id ?? null, a.content_type ?? null]), [["A-1.pdf", null, null], ["logotipo.png", "logo-0123", "image/png"]]); assert.deepEqual(c.reply_to, ["facturas@x.com"]); assert.equal((await sim.enviar({ ...base, incrustados: [png] })).estado, "aceptado");
  // el tope de tamaño cuenta también las imágenes en línea
  const grande = await resend.enviar({ ...base, clave: "emp:clave-grande-aa", incrustados: [{ ...png, contenido: new Uint8Array(TAMANO_MAXIMO_ADJUNTOS + 1) }] }); assert.deepEqual(grande, { estado: "rechazado", codigo: "adjuntos_demasiado_grandes" });
});

// ============================================================================================================ I. con IDENTIDAD DE SESIÓN (M-I, M-K): todo por los envoltorios fel_ses_*
Deno.test("logotipo y correo con IDENTIDAD DE SESIÓN: la API usa fel_ses_logotipo_* y fel_ses_correo_*, el correo lee el logotipo por fel_ses_sys_logotipo_*, y otra empresa no ve nada", async () => {
  _cacheLogotipo.vaciar(); const api = new ApiResendSimulada(); const bd = await crearBd(); await aplicarCorreo(bd); const mundo = await prepararBase(bd, { sembrar: true }); await activarEstablecimientosLocal(bd);
  const llamadas: string[] = []; const orig = bd.rpc; bd.rpc = async (fn, a) => { llamadas.push(fn); return await orig(fn, a); };
  const bdApp = conIdentidadDeSesion(bd), env: Record<string, string> = { FEL_CORREO: "habilitado", FEL_CORREO_REMITENTE: "NEXA FEL <facturas@ejemplo.com>", RESEND_API_KEY: CLAVE_API };
  const regla = crearReglaDesdeEntorno((k) => env[k], bdApp), c = crearCorreoDesdeEntorno((k) => env[k], bdApp, { fetchImpl: api.fetch, limites: LIM, regla }); assert.ok(c.servicio, c.motivo);
  const sesiones = new Sesiones(undefined, new AlmacenPg(bd)); sesiones.claveDemoPublica = CLAVE_DEMO; for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  const app = crearApi(bd, mundo, { sesiones, practico: true, identidadSesion: true, correo: c.servicio, reglaDestinatarios: regla });
  const cli = async (u: string) => { let cookie = ""; const llamar = async (m: string, ruta: string, cuerpo?: unknown, o: { tipo?: string; crudo?: Uint8Array } = {}) => { const r = await app(new Request("http://127.0.0.1" + ruta, { method: m, headers: { "x-demo": "1", "content-type": o.tipo ?? "application/json", ...(cookie ? { cookie } : {}) }, body: o.crudo ? (o.crudo as unknown as BodyInit) : cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })); const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0]; const b = new Uint8Array(await r.arrayBuffer()); let json: J = {}; try { json = JSON.parse(new TextDecoder().decode(b)); } catch { /* binario */ } return { status: r.status, json, b, h: r.headers, texto: new TextDecoder().decode(b) }; };
    assert.equal((await llamar("POST", "/api/sesion/entrar", { usuario: u, clave: CLAVE_DEMO })).status, 200); return { llamar }; };
  const ana = await cli("ana"), sofia = await cli("sofia"), marta = await cli("marta");
  // subir y leer: por envoltorios de sesión (la persona y la empresa salen de la sesión validada en la base)
  const png = fx("PNG_CON_METADATOS"), s = await ana.llamar("POST", "/api/empresa/logotipo", undefined, { tipo: "image/png", crudo: png }); assert.equal(s.status, 201, s.texto); assert.equal(s.json.version, 1);
  assert.ok(llamadas.includes("fel_ses_logotipo_guardar"), "subir pasó por el envoltorio de sesión"); assert.ok(!llamadas.includes("fel_op_logotipo_guardar"), "ninguna llamada directa a la función interna con persona y empresa por parámetro");
  const g = await ana.llamar("GET", "/api/empresa/logotipo"); assert.equal(g.status, 200); assert.equal(g.h.get("etag"), `"${s.json.sha256}"`); assert.ok(llamadas.includes("fel_ses_logotipo_meta") && llamadas.includes("fel_ses_logotipo_leer") && !llamadas.includes("fel_op_logotipo_meta") && !llamadas.includes("fel_op_logotipo_leer"));
  assert.equal((await marta.llamar("POST", "/api/empresa/logotipo", undefined, { tipo: "image/png", crudo: png })).status, 403, "la emisora no sube"); assert.equal((await marta.llamar("GET", "/api/empresa/logotipo")).status, 200, "pero lo ve");
  assert.equal((await sofia.llamar("GET", "/api/empresa/logotipo")).status, 404, "otra empresa: nada"); assert.equal((await sofia.llamar("GET", "/api/empresa/logotipo", undefined, {})).json.codigo, "sin_logotipo");
  // correo: destinatarios por fel_ses_correo_*, logotipo por fel_ses_sys_logotipo_* y documento certificado
  assert.equal((await ana.llamar("POST", "/api/correo/destinatarios-prueba/importar", { texto: "persona.uno@gmail.com" })).json.agregados, 1); assert.ok(llamadas.includes("fel_ses_correo_destinatarios_importar"));
  const est = (await ana.llamar("GET", "/api/estado")).json, d = await ana.llamar("POST", "/api/documentos", { cliente_id: est.clientes[0].id, establecimiento_id: est.establecimientos[0].id, fecha: GUATE(), lineas: [{ descripcion: "Servicio", cantidad: "1", precio_unitario: "100" }] }); assert.equal(d.status, 200, d.texto);
  await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/estado`, { estado: "revisado", version: d.json.documento.version }); const ce = await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave: "clave-ident-0001-aaa" }); assert.equal(ce.status, 200, ce.texto);
  const r = await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/correo`, { destinatario: "persona.uno@gmail.com", clave: "envio-ident-0001-aaa" }); assert.equal(r.status, 201, r.texto); assert.equal(r.json.envio.estado, "aceptado");
  const cuerpo = api.lista[0].cuerpo, logo = cuerpo.attachments.find((a: J) => a.content_id); assert.ok(logo, "el correo lleva el logotipo leído por la sesión de ESTA empresa"); assert.match(cuerpo.html, /Certificado por[\s\S]*Digifact \(simulación\)/);
  assert.ok(llamadas.includes("fel_ses_sys_logotipo_meta") && llamadas.includes("fel_ses_sys_logotipo_contenido") && llamadas.includes("fel_ses_sys_doc_correo"), "el servicio de correo leyó por los envoltorios de sistema por sesión"); assert.ok(!llamadas.includes("fel_sys_logotipo_meta") && !llamadas.includes("fel_sys_doc_correo"), "ninguna llamada directa a fel_sys_* con la empresa por parámetro");
});
