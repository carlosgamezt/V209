// Envío de facturas certificadas por WhatsApp (Cloud API de Meta). API real en el mismo proceso, PostgreSQL en memoria (PGlite) con las migraciones + la PROPUESTA del historial (docs/migracion-whatsapp),
// proveedor SIMULADO (no sale nada a la red) y, para el adaptador de Meta, un «fetch» falso. Ninguna prueba envía mensajes reales ni usa credenciales.
// Uso: deno test -A tests/whatsapp_test.ts
import assert from "node:assert/strict";
import { montar, type J } from "./ayudas_receptor.ts";
import type { BdDemo } from "../src/bd.ts";
import { MetaWhatsApp, WhatsAppSimulado } from "../src/whatsapp/proveedor.ts";
import { crearWhatsAppDesdeEntorno, listaTelefonos } from "../src/whatsapp/entorno.ts";
import { enmascararTelefono, normalizarTelefono, MAX_REENVIOS_POR_DOCUMENTO_DIA } from "../src/whatsapp/servicio.ts";
import { firmaMeta, manejarWebhookMeta, verificarFirmaMeta } from "../src/whatsapp/webhook_meta.ts";

export const SQL_WHATSAPP = new URL("../../docs/migracion-whatsapp/20261207000100_fel_whatsapp_envios.sql", import.meta.url);
export const SQL_WHATSAPP_DIGIFACT = new URL("../../docs/migracion-whatsapp/20261207000200_fel_whatsapp_digifact.sql", import.meta.url);
export const SQL_WHATSAPP_TIPOS = new URL("../../docs/migracion-whatsapp/20261208000100_fel_whatsapp_tipos.sql", import.meta.url);
export const SQL_WHATSAPP_CERTIFICACION = new URL("../../docs/migracion-whatsapp/20261207000300_fel_whatsapp_certificacion.sql", import.meta.url);
export const aplicarWhatsApp = async (bd: BdDemo) => { if (bd.tipo === "pglite") { await bd.db!.exec(await Deno.readTextFile(SQL_WHATSAPP)); await bd.db!.exec(await Deno.readTextFile(SQL_WHATSAPP_DIGIFACT)); await bd.db!.exec(await Deno.readTextFile(SQL_WHATSAPP_CERTIFICACION)); await bd.db!.exec(await Deno.readTextFile(SQL_WHATSAPP_TIPOS)); } };

type Cli = Awaited<ReturnType<Awaited<ReturnType<typeof montar>>["Cli"]["prototype"]["entrar"]>>;
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
async function borrador(ana: Cli) {
  const est = (await ana.llamar("GET", "/api/estado")).json, cli = est.clientes.find((c: J) => c.nombre.startsWith("Comercial") || c.nombre.startsWith("Distribuidora")), es = est.establecimientos[0];
  const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: hoy(), lineas: [{ descripcion: "Habitación doble", cantidad: "2", precio_unitario: "450" }] });
  assert.equal(d.status, 200, d.texto);
  assert.equal((await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200);
  return d.json.documento.id as string;
}
async function documento(ana: Cli, clave: string, extra: J = {}) {
  const id = await borrador(ana);
  const c = await ana.llamar("POST", `/api/documentos/${id}/certificar`, { proveedor: "digifact", escenario: "exito", clave, ...extra });
  assert.equal(c.status, 200, c.texto); assert.equal(c.json.documento.estado_fiscal, "certificado");
  return id;
}
async function entorno(env: Record<string, string> = { FEL_WHATSAPP: "simulado" }, limites = { empresa: 1000, persona: 1000 }) {
  const prov = new WhatsAppSimulado(), tareas: Promise<unknown>[] = [];
  const w = await montar(async (bd) => { await aplicarWhatsApp(bd); return { whatsapp: crearWhatsAppDesdeEntorno((k) => env[k], bd, { proveedor: prov, limites, programar: (p) => tareas.push(p) }).servicio }; });
  return { ...w, prov, tareas };
}
const enviar = (c: Cli, id: string, cuerpo: J) => c.llamar("POST", `/api/documentos/${id}/whatsapp`, cuerpo);
const TEL = "5922 6023", E164 = "50259226023";
const opts = { sanitizeOps: false, sanitizeResources: false };

Deno.test({ name: "whatsapp: envío manual con el PDF certificado íntegro, plantilla con 5 datos, historial y auditoría con el teléfono enmascarado", ...opts, fn: async () => {
  const { bd, Cli, prov } = await entorno({ FEL_WHATSAPP: "simulado", FEL_WHATSAPP_PLANTILLA: "factura_emitida" }); const ana = await new Cli("ana").entrar(), pedro = await new Cli("pedro").entrar();
  const id = await documento(ana, "clave-cert-wa-0001");
  const est = (await ana.llamar("GET", "/api/whatsapp/estado")).json; assert.equal(est.habilitado, true); assert.equal(est.puedeEnviar, true); assert.equal(est.proveedor, "simulado");
  const r = await enviar(ana, id, { telefono: TEL, clave: "wa-envio-0001" }); assert.equal(r.status, 201, r.texto);
  assert.equal(r.json.envio.estado, "aceptado"); assert.equal(r.json.envio.telefono, E164); assert.equal(r.json.repetido, false);
  assert.equal(prov.enviados.length, 1); const m = prov.enviados[0];
  assert.equal(m.telefono, E164); assert.equal(m.plantilla?.nombre, "factura_emitida"); assert.equal(m.plantilla?.parametros.length, 5); assert.match(m.plantilla!.parametros[4], /^Q 900\.00$/);
  assert.match(m.pdf.nombre, /^FACTURA-NEXA-.+-PRUEBA\.pdf$/, "en pruebas el nombre del PDF lo dice");
  const pdfNexa = new TextDecoder("latin1").decode(m.pdf.contenido);   // el PDF con formato de NEXA (Carlos 7-dic), no el del certificador
  assert.ok(pdfNexa.startsWith("%PDF-"), "es un PDF"); const [cert] = await bd.filas<{ contenido: Uint8Array }>("select a.contenido from public.artefactos_documento a join public.operaciones_fiscales o on o.id = a.operacion_id where a.documento_id = $1 and a.tipo = 'pdf' and o.tipo = 'certificacion'", [id]);
  assert.notDeepEqual([...m.pdf.contenido], [...cert.contenido], "no es el PDF del certificador");
  assert.equal((await ana.llamar("GET", `/api/documentos/${id}/pdf-demo?formato=carta`)).status, 200, "«PDF de NEXA» sigue funcionando");
  for (const c of [ana, pedro]) { const h = await c.llamar("GET", `/api/documentos/${id}/whatsapp`); assert.equal(h.status, 200); assert.equal(h.json.envios.length, 1); }
  assert.equal((await enviar(pedro, id, { telefono: TEL, clave: "wa-envio-lector" })).status, 403, "el lector no envía");
  const aud = await bd.filas<{ accion: string; datos: J }>("select accion, datos from public.auditoria where accion like 'whatsapp.%' and entidad_id = $1", [id]);
  assert.equal(aud.length, 1); assert.equal(aud[0].accion, "whatsapp.aceptado"); assert.equal(aud[0].datos.telefono, enmascararTelefono(E164)); assert.ok(!JSON.stringify(aud[0].datos).includes("59226023"));
}});

Deno.test({ name: "whatsapp: sin duplicados — misma clave = misma respuesta; otro envío al mismo teléfono exige reenviar; tope de reenvíos; reglas de la factura y del teléfono", ...opts, fn: async () => {
  const { bd, Cli, prov } = await entorno(); const ana = await new Cli("ana").entrar();
  const id = await documento(ana, "clave-cert-wa-0002");
  assert.equal((await enviar(ana, id, { telefono: TEL, clave: "wa-dup-0001" })).status, 201);
  const otra = await enviar(ana, id, { telefono: TEL, clave: "wa-dup-0001" }); assert.equal(otra.status, 200); assert.equal(otra.json.repetido, true);
  const nueva = await enviar(ana, id, { telefono: "+502 5922-6023", clave: "wa-dup-0002" }); assert.equal(nueva.status, 409); assert.equal(nueva.json.codigo, "ya_enviado");
  assert.equal(prov.enviados.length, 1, "un solo mensaje real");
  for (let i = 0; i < MAX_REENVIOS_POR_DOCUMENTO_DIA; i++) assert.equal((await enviar(ana, id, { telefono: TEL, clave: `wa-reenvio-${i}aa`, reenvio: true })).status, 201);
  const tope = await enviar(ana, id, { telefono: TEL, clave: "wa-reenvio-xxx", reenvio: true }); assert.equal(tope.status, 429); assert.equal(tope.json.codigo, "limite_reenvios");
  const sinCert = await borrador(ana);
  assert.equal((await enviar(ana, sinCert, { telefono: TEL, clave: "wa-nocert-001" })).json.codigo, "no_certificada");
  assert.equal((await enviar(ana, sinCert, { telefono: TEL, clave: "wa-reenv-0001", reenvio: true })).status, 409);
  const id2 = await documento(ana, "clave-cert-wa-0003");
  assert.equal((await enviar(ana, id2, { telefono: "12ab", clave: "wa-tel-malo-1" })).json.codigo, "telefono_invalido");
  { const g = await enviar(ana, id2, { clave: "wa-guardado-1" }); assert.equal(g.status, 201, g.texto); assert.match(g.json.envio.telefono, /^[1-9][0-9]{7,14}$/, "sin teléfono escrito se usa el guardado del cliente"); }
  await bd.ejecutar("update public.clientes set telefono = null"); const id3 = await documento(ana, "clave-cert-wa-0005");
  assert.equal((await enviar(ana, id3, { clave: "wa-sin-tel-01" })).json.codigo, "sin_telefono");
  assert.equal((await enviar(ana, id2, { telefono: TEL, clave: "x" })).json.codigo, "entrada_invalida");
}});

Deno.test({ name: "whatsapp: el proveedor rechaza o falla → queda en el historial; un fallido se retoma con su misma clave", ...opts, fn: async () => {
  const { Cli, prov } = await entorno(); const ana = await new Cli("ana").entrar(); const id = await documento(ana, "clave-cert-wa-0004");
  prov.siguiente = { estado: "rechazado", codigo: "no_tiene_whatsapp" };
  const r = await enviar(ana, id, { telefono: TEL, clave: "wa-rech-00001" }); assert.equal(r.status, 201); assert.equal(r.json.envio.estado, "rechazado"); assert.equal(r.json.envio.error_codigo, "no_tiene_whatsapp");
  prov.siguiente = { estado: "fallido", codigo: "tiempo_agotado" };
  const f = await enviar(ana, id, { telefono: "55551234", clave: "wa-fall-00001" }); assert.equal(f.json.envio.estado, "fallido");
  const f2 = await enviar(ana, id, { telefono: "55551234", clave: "wa-fall-00001" }); assert.equal(f2.json.envio.estado, "aceptado", "reintento seguro con la misma clave"); assert.equal(f2.json.envio.id, f.json.envio.id);
}});

Deno.test({ name: "whatsapp automático: apagado por defecto; con el interruptor y la casilla se envía en segundo plano al certificar; un fallo no afecta la certificación", ...opts, fn: async () => {
  { const { Cli, prov, tareas } = await entorno(); const ana = await new Cli("ana").entrar();
    await documento(ana, "clave-cert-wa-auto1", { enviar_whatsapp: true, telefono: TEL }); await Promise.all(tareas); assert.equal(prov.enviados.length, 0, "sin FEL_WHATSAPP_AUTOMATICO no sale nada"); }
  const { bd, Cli, prov, tareas } = await entorno({ FEL_WHATSAPP: "simulado", FEL_WHATSAPP_AUTOMATICO: "habilitado" }); const ana = await new Cli("ana").entrar();
  assert.equal((await ana.llamar("GET", "/api/whatsapp/estado")).json.automatico, true);
  await documento(ana, "clave-cert-wa-auto2", { telefono: TEL }); await Promise.all(tareas); assert.equal(prov.enviados.length, 0, "sin la casilla no se envía");
  const id = await documento(ana, "clave-cert-wa-auto3", { enviar_whatsapp: true, telefono: TEL }); assert.equal(tareas.length, 1, "el envío quedó programado"); await Promise.all(tareas);
  assert.equal(prov.enviados.length, 1); const h = (await ana.llamar("GET", `/api/documentos/${id}/whatsapp`)).json.envios; assert.equal(h[0].origen, "automatico"); assert.equal(h[0].estado, "aceptado");
  // un fallo (teléfono inválido) no afecta: la factura queda certificada y el motivo en la auditoría
  const id2 = await documento(ana, "clave-cert-wa-auto4", { enviar_whatsapp: true, telefono: "abc" }); await Promise.all(tareas);
  const [a] = await bd.filas<{ datos: J }>("select datos from public.auditoria where accion = 'whatsapp.no_enviado' and entidad_id = $1", [id2]); assert.equal(a.datos.codigo, "telefono_invalido");
}});

Deno.test({ name: "whatsapp: adaptador de Meta — sube el PDF y envía la plantilla con el PDF de encabezado; errores traducidos sin texto de Meta; el token no aparece", ...opts, fn: async () => {
  const TOKEN = "EAAG" + "x".repeat(60), llamadas: { url: string; auth: string; cuerpo: unknown }[] = [];
  let modo: "ok" | "sinwa" | "tasa" = "ok";
  const f: typeof fetch = async (u, init) => {
    const url = String(u), auth = new Headers(init?.headers).get("authorization") ?? "";
    llamadas.push({ url, auth, cuerpo: init?.body instanceof FormData ? Object.fromEntries([...init.body.keys()].map((k) => [k, true])) : JSON.parse(String(init?.body)) });
    if (url.endsWith("/media")) return new Response(JSON.stringify({ id: "1234567890" }), { status: 200 });
    if (modo === "sinwa") return new Response(JSON.stringify({ error: { code: 131026, message: "Message undeliverable for +50212345678" } }), { status: 400 });
    if (modo === "tasa") return new Response(JSON.stringify({ error: { code: 130429 } }), { status: 429 });
    return new Response(JSON.stringify({ messages: [{ id: "wamid.HBgLNTAyNTkyMjYwMjMVAgARGBI" }] }), { status: 200 });
  };
  const meta = new MetaWhatsApp({ token: TOKEN, numeroId: "1563355206852882", fetchImpl: f });
  const msg = { telefono: E164, pdf: { nombre: "Factura_A-1.pdf", contenido: new Uint8Array([37, 80, 68, 70]) }, plantilla: { nombre: "factura_emitida", idioma: "es", parametros: ["Juan", "Hotel Del Río", "A", "1", "Q 1.00"] }, leyenda: "x", clave: "k-00000001" };
  const r = await meta.enviar(msg); assert.deepEqual(r, { estado: "aceptado", mensajeId: "wamid.HBgLNTAyNTkyMjYwMjMVAgARGBI" });
  assert.match(llamadas[0].url, /graph\.facebook\.com\/v25\.0\/1563355206852882\/media$/); assert.equal(llamadas[0].auth, `Bearer ${TOKEN}`);
  const c = llamadas[1].cuerpo as J; assert.equal(c.type, "template"); assert.equal(c.to, E164); assert.equal(c.template.components[0].parameters[0].document.id, "1234567890"); assert.equal(c.template.components[1].parameters.length, 5);
  modo = "sinwa"; const r2 = await meta.enviar(msg); assert.deepEqual(r2, { estado: "rechazado", codigo: "no_tiene_whatsapp" }); assert.ok(!JSON.stringify(r2).includes("+502"));
  modo = "tasa"; assert.deepEqual(await meta.enviar(msg), { estado: "fallido", codigo: "limite_de_tasa" });
  modo = "ok"; const libre = await meta.enviar({ ...msg, plantilla: undefined, leyenda: "Su factura" }); assert.equal(libre.estado, "aceptado"); assert.equal((llamadas.at(-1)!.cuerpo as J).type, "document");
  assert.equal((await meta.enviar({ ...msg, telefono: "+502" })).estado, "rechazado", "teléfono mal formado no sale");
  assert.equal((await meta.enviar({ ...msg, plantilla: { ...msg.plantilla, parametros: ["con\nsalto", "b", "c", "d", "e"] } })).estado, "rechazado", "Meta no admite saltos en parámetros");
  assert.throws(() => new MetaWhatsApp({ token: "corto", numeroId: "1" }), (e: Error) => !e.message.includes("corto"));
}});

Deno.test({ name: "whatsapp: configuración del entorno — falla cerrado, lista de teléfonos en pruebas, producción explícita", ...opts, fn: async () => {
  const bd = {} as BdDemo, env = (o: Record<string, string>) => (k: string) => o[k];
  assert.equal(crearWhatsAppDesdeEntorno(env({}), bd).servicio, undefined);
  assert.match(crearWhatsAppDesdeEntorno(env({ FEL_WHATSAPP: "habilitado" }), bd).motivo, /FEL_WHATSAPP_TELEFONOS/);
  assert.match(crearWhatsAppDesdeEntorno(env({ FEL_WHATSAPP: "habilitado", FEL_WHATSAPP_TELEFONOS: "59226023" }), bd).motivo, /FEL_WHATSAPP_TOKEN/);
  const malo = crearWhatsAppDesdeEntorno(env({ FEL_WHATSAPP: "habilitado", FEL_WHATSAPP_TELEFONOS: "59226023", FEL_WHATSAPP_TOKEN: "secreto-corto", FEL_WHATSAPP_NUMERO_ID: "1563355206852882" }), bd);
  assert.equal(malo.servicio, undefined); assert.ok(!malo.motivo.includes("secreto-corto"));
  const ok = crearWhatsAppDesdeEntorno(env({ FEL_WHATSAPP: "habilitado", FEL_WHATSAPP_TELEFONOS: "59226023", FEL_WHATSAPP_TOKEN: "EAAG" + "y".repeat(60), FEL_WHATSAPP_NUMERO_ID: "1563355206852882" }), bd);
  assert.ok(ok.servicio); assert.equal(ok.servicio!.ambiente, "PRUEBAS"); assert.equal(ok.servicio!.automatico, false, "automático apagado por defecto");
  assert.equal(listaTelefonos("59226023, +1 555 140 0104")!("50259226023"), true); assert.equal(listaTelefonos("59226023")!("50255551234"), false); assert.equal(listaTelefonos("abc"), null);
  assert.equal(normalizarTelefono("5922-6023"), "50259226023"); assert.equal(normalizarTelefono("+1 (555) 140-0104"), "15551400104"); assert.equal(normalizarTelefono("0050259226023"), "50259226023"); assert.equal(normalizarTelefono("123"), null); assert.equal(normalizarTelefono("5922x6023"), null);
}});

Deno.test({ name: "whatsapp: webhook de Meta — verificación GET, firma obligatoria, estados que solo avanzan, idempotente y sin mensajes de clientes", ...opts, fn: async () => {
  const { bd, Cli, prov } = await entorno(); const ana = await new Cli("ana").entrar(); const id = await documento(ana, "clave-cert-wa-hook");
  // el simulado no recibe estados: se marca como si fuera de Meta para probar la función de la base
  const r = await enviar(ana, id, { telefono: TEL, clave: "wa-hook-00001" }); const mid = "wamid.PRUEBA" + r.json.envio.id.slice(0, 8);
  await bd.ejecutar("alter table public.envios_whatsapp disable trigger envios_whatsapp_guardia"); await bd.ejecutar("update public.envios_whatsapp set proveedor = 'meta', proveedor_mensaje_id = $1 where id = $2", [mid, r.json.envio.id]); await bd.ejecutar("alter table public.envios_whatsapp enable trigger envios_whatsapp_guardia");
  const SECRETO = "secreto-de-la-app-meta-123", VERIF = "token-verificacion-nexa";
  const rpc = (fn: string, a: Record<string, unknown>) => bd.rpc(fn, a);
  const hook = (req: Request) => manejarWebhookMeta(req, { secretoApp: SECRETO, tokenVerificacion: VERIF, rpc });
  assert.equal((await hook(new Request(`http://x/api/whatsapp/webhook/meta?hub.mode=subscribe&hub.verify_token=${VERIF}&hub.challenge=12345`))).status, 200);
  assert.equal((await hook(new Request(`http://x/api/whatsapp/webhook/meta?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=12345`))).status, 403);
  const evento = (status: string, extra: J = {}) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: mid, status, timestamp: String(Math.floor(Date.now() / 1000)), ...extra }], messages: [{ from: "50259226023", text: { body: "hola" } }] } }] }] });
  const post = async (cuerpo: string, firma?: string) => (await hook(new Request("http://x/api/whatsapp/webhook/meta", { method: "POST", body: cuerpo, headers: { "x-hub-signature-256": firma ?? await firmaMeta(SECRETO, cuerpo) } }))).json();
  assert.equal((await hook(new Request("http://x/", { method: "POST", body: evento("delivered"), headers: { "x-hub-signature-256": "sha256=" + "0".repeat(64) } }))).status, 401, "sin firma válida no entra");
  assert.equal(await verificarFirmaMeta(SECRETO, await firmaMeta(SECRETO, "abc"), "abc"), true);
  const estado = async () => (await ana.llamar("GET", `/api/documentos/${id}/whatsapp`)).json.envios[0].estado;
  assert.equal((await post(evento("delivered"))).aplicados, 1); assert.equal(await estado(), "entregado");
  assert.equal((await post(evento("sent"))).aplicados, 0, "no retrocede"); assert.equal(await estado(), "entregado");
  assert.equal((await post(evento("read"))).aplicados, 1); assert.equal(await estado(), "leido");
  assert.equal((await post(evento("read"))).aplicados, 0, "idempotente");
  assert.equal((await post(evento("failed", { errors: [{ code: 131026 }] }))).aplicados, 0, "un leído no pasa a fallido");
  assert.equal(prov.enviados.length, 1);
  const cuerpoTexto = JSON.stringify((await bd.filas("select * from public.envios_whatsapp")));
  assert.ok(!cuerpoTexto.includes("hola"), "los mensajes de los clientes no se guardan");
}});

Deno.test({ name: "whatsapp: al ANULAR una factura ya enviada se avisa al mismo teléfono con la plantilla de anulación (una sola vez); sin envío previo no se avisa", ...opts, fn: async () => {
  const { bd, Cli, prov, tareas } = await entorno({ FEL_WHATSAPP: "simulado", FEL_WHATSAPP_PLANTILLA: "factura_emitida", FEL_WHATSAPP_PLANTILLA_ANULACION: "factura_anulada" }); const ana = await new Cli("ana").entrar();
  const id = await documento(ana, "clave-cert-wa-anul1"), otro = await documento(ana, "clave-cert-wa-anul2");
  assert.equal((await enviar(ana, id, { telefono: TEL, clave: "wa-anul-0001" })).status, 201);
  for (const x of [id, otro]) { const r = await ana.llamar("POST", `/api/documentos/${x}/anular`, { confirmacion: "ANULAR", motivo: "Prueba de aviso", clave: `anul-wa-${x}`.slice(0, 60), escenario: "exito" }); assert.equal(r.status, 200, r.texto); }
  await Promise.all(tareas);
  const avisos = prov.enviados.filter((m) => m.plantilla?.nombre === "factura_anulada"); assert.equal(avisos.length, 1, "solo la factura que ya había salido");
  assert.equal(avisos[0].telefono, E164); assert.match(avisos[0].pdf.nombre, /^FACTURA-ANULADA-NEXA-/); assert.ok(new TextDecoder("latin1").decode(avisos[0].pdf.contenido).startsWith("%PDF-"));
  const filas = await bd.filas<{ origen: string; estado: string }>("select origen, estado from public.envios_whatsapp where documento_id = $1 order by creado_en", [id]);
  assert.deepEqual(filas.map((f) => f.origen), ["manual", "anulacion"]); assert.equal(filas[1].estado, "aceptado");
  assert.equal((await enviar(ana, id, { telefono: TEL, clave: "wa-anul-0002" })).status, 409, "una factura anulada no se envía como factura");
}});

Deno.test("whatsapp: webhook de Meta — los estados de mensajes desconocidos se reenvían UNA vez, con el cuerpo y la firma intactos", async () => {
  const SECRETO = "secreto-de-la-app-meta-123", VERIF = "token-verificacion-nexa";
  const conocidos = new Set(["wamid.AQUI"]);
  const rpc = (_fn: string, a: Record<string, unknown>) => Promise.resolve(conocidos.has(String(a.p_mensaje_id)) ? { aplicado: true } : { aplicado: false, motivo: "desconocido" });
  const llamadas: { url: string; cuerpo: string; firma: string | null; marca: string | null }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => { const hd = new Headers(init.headers); llamadas.push({ url, cuerpo: String(init.body), firma: hd.get("x-hub-signature-256"), marca: hd.get("x-nexa-reenviado") }); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
  const DEST = "https://otro.example/functions/v1/nexa-sys/api/whatsapp/webhook/meta";
  const hook = (req: Request) => manejarWebhookMeta(req, { secretoApp: SECRETO, tokenVerificacion: VERIF, rpc, reenviarA: DEST, fetchImpl });
  const ev = (id: string) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{ id, status: "delivered", timestamp: "1796700000" }] } }] }] });
  const post = async (cuerpo: string, extra: Record<string, string> = {}) => (await hook(new Request("http://x/api/whatsapp/webhook/meta", { method: "POST", body: cuerpo, headers: { "x-hub-signature-256": await firmaMeta(SECRETO, cuerpo), ...extra } }))).json();
  // conocido: se aplica aquí y no se reenvía
  assert.deepEqual(await post(ev("wamid.AQUI")), { ok: true, estados: 1, aplicados: 1 }); assert.equal(llamadas.length, 0);
  // desconocido: se reenvía con el mismo cuerpo y la misma firma, marcado
  const c = ev("wamid.DEL-OTRO"); const r = await post(c);
  assert.equal(r.desconocidos, 1); assert.equal(r.reenviado, true); assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].url, DEST); assert.equal(llamadas[0].cuerpo, c); assert.equal(llamadas[0].firma, await firmaMeta(SECRETO, c)); assert.equal(llamadas[0].marca, "1");
  // lo que ya llegó reenviado no se vuelve a reenviar (un solo salto, sin bucles)
  await post(c, { "x-nexa-reenviado": "1" }); assert.equal(llamadas.length, 1);
  // firma inválida: ni se aplica ni se reenvía
  const malo = await hook(new Request("http://x/api/whatsapp/webhook/meta", { method: "POST", body: c, headers: { "x-hub-signature-256": "sha256=" + "0".repeat(64) } }));
  assert.equal(malo.status, 401); assert.equal(llamadas.length, 1);
});
