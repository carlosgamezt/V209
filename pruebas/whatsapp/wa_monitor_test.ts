// deno-lint-ignore-file no-explicit-any
// Pruebas de las funciones wa-monitor y wa-webhook (W01) contra PostgreSQL REAL y una Graph API de Meta SIMULADA. Lo arranca test_wa_monitor.sh. Nunca llama a Meta.
import postgres from "npm:postgres@3.4.5";
import { assert, assertEquals } from "jsr:@std/assert@1";
import { manejar, pdfPrueba, type Deps } from "../../supabase/functions/wa-monitor/handler.ts";
import { metaDesdeEntorno } from "../../supabase/functions/wa-monitor/meta.ts";
import { firmaMeta, tokenVerificacion } from "../../supabase/functions/wa-monitor/firma.ts";
import { manejarWebhook, type DepsW } from "../../supabase/functions/wa-webhook/webhook.ts";

const sql = postgres(Deno.env.get("WAMON_PG")!, { max: 3, prepare: false, onnotice: () => {} });
const filas = ((q: string, p?: unknown[]) => sql.unsafe(q, (p ?? []) as any)) as any;
const TOKEN = "EAAG" + "x".repeat(60), SECRETO = "clave-de-la-app-de-meta-123", PROPIO = "https://core.example.co/functions/v1/wa-webhook", APP_CB = "https://felt.example.co/functions/v1/nexa-sys/api/whatsapp/webhook/meta";
const ENV: Record<string, string> = { FEL_WHATSAPP: "habilitado", FEL_WHATSAPP_TOKEN: TOKEN, FEL_WHATSAPP_NUMERO_ID: "111222333", FEL_WHATSAPP_PLANTILLA: "factura_emitida", FEL_WHATSAPP_TELEFONOS: "42265795" };

// ---- Meta simulada
const sim = { override: "", llamadas: [] as { m: string; p: string; h: Record<string, string>; b: unknown }[], plantillas: [
  { name: "factura_emitida", status: "APPROVED", category: "UTILITY", language: "es", quality_score: { score: "GREEN" }, components: [{ type: "HEADER", format: "DOCUMENT" }, { type: "BODY", text: "Hola {{1}} {{2}} {{3}} {{4}} {{5}}" }] },
  { name: "factura_nexa_texto", status: "PENDING", category: "UTILITY", language: "es", components: [{ type: "BODY", text: "Hola {{1}}" }] },
] as any[] };
const fetchMeta: typeof fetch = async (input, init) => {
  const u = new URL(String(input)), h = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  const b = init?.body; sim.llamadas.push({ m: init?.method ?? "GET", p: u.pathname + u.search, h, b });
  const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  if (!String(h.authorization ?? "").endsWith(TOKEN)) return json({ error: { code: 190, message: "token" } }, 401);
  const p = u.pathname.replace(/^\/v25\.0\//, "");
  if (p === "111222333" && init?.method === "GET") {
    if (u.searchParams.get("fields") === "webhook_configuration") return json({ webhook_configuration: { application: APP_CB, ...(sim.override ? { phone_number: sim.override } : {}) } });
    return json({ display_phone_number: "+502 4593 6224", verified_name: "Nexa FEL", quality_rating: "GREEN", messaging_limit_tier: "TIER_250", throughput: { level: "STANDARD" }, status: "CONNECTED" });
  }
  if (p === "111222333" && init?.method === "POST") { const j = JSON.parse(String(b)); sim.override = j.webhook_configuration.override_callback_uri; return json({ success: true }); }
  if (p === "1649460140199193/message_templates" && init?.method === "GET") { const n = u.searchParams.get("name"); return json({ data: n ? sim.plantillas.filter((x) => x.name === n) : sim.plantillas }); }
  if (p === "1649460140199193/message_templates" && init?.method === "POST") { const j = JSON.parse(String(b)); sim.plantillas.push({ ...j, status: "PENDING" }); return json({ id: "9", status: "PENDING", category: "UTILITY" }); }
  if (p === "2197436094141235/uploads") return json({ id: "upload:abc123" });
  if (p === "upload:abc123") return h.authorization?.startsWith("OAuth ") && h.file_offset === "0" ? json({ h: "4::aGFuZGxl" }) : json({ error: { code: 1 } }, 400);
  if (p === "111222333/media") return json({ id: "555666" });
  if (p === "111222333/messages") return json({ messaging_product: "whatsapp", messages: [{ id: "wamid.PRUEBA" + sim.llamadas.length, message_status: "accepted" }] });
  return json({ error: { code: 100, message: "ruta " + p } }, 404);
};
const deps = (creador = true): Deps => ({
  permitido: async () => { if (!creador) throw new Error("WA_MONITOR_SOLO_CREADOR"); return "00000000-0000-0000-0000-0000000000a1"; },
  filas, meta: () => metaDesdeEntorno((k) => ENV[k], fetchMeta), webhookPropio: PROPIO, tokenVerificacion: () => tokenVerificacion(SECRETO),
});
const llamar = (b: unknown, d = deps()) => manejar("Bearer x.y.z", JSON.stringify(b), d);

Deno.test("solo el creador; sin sesión 401", async () => {
  assertEquals((await manejar(null, "{}", deps())).status, 401);
  const r = await llamar({ accion: "estado" }, deps(false)); assertEquals(r.status, 403);
});

Deno.test("estado: número, plantillas y monitoreo en vivo desde Meta", async () => {
  const r = await llamar({ accion: "estado" }); assertEquals(r.status, 200);
  const j = r.json as any;
  assertEquals(j.numero.fin, "6224"); assertEquals(j.numero.calidad, "GREEN"); assertEquals(j.plantillas.length, 2);
  assertEquals(j.plantillas[0].pdf, true); assertEquals(j.plantillas[0].variables, 5); assertEquals(j.monitoreo.conectado, false); assertEquals(j.monitoreo.reenvio, true);
  assertEquals(j.secretoApp, true); assert(!JSON.stringify(j).includes(TOKEN), "el token no sale");
});

Deno.test("historial: guarda la primera foto y solo los cambios de categoría/estado/calidad", async () => {
  await llamar({ accion: "estado" });
  const n0 = (await sql`select count(*)::int n from wamon.plantillas_eventos where campo = 'foto'`)[0].n; assertEquals(n0, 2, "primera vez de cada plantilla");
  sim.plantillas[0].category = "MARKETING"; await llamar({ accion: "estado" }); sim.plantillas[0].category = "UTILITY";
  const c = await sql`select evento from wamon.plantillas_eventos where campo = 'foto' and plantilla = 'factura_emitida' order by id desc limit 1`;
  assertEquals(c[0].evento, "categoría UTILITY → MARKETING");
  assertEquals((await sql`select count(*)::int n from wamon.plantillas_eventos where campo = 'foto'`)[0].n, 3, "sin cambios no guarda");
});

Deno.test("crear plantilla con PDF sube el ejemplo (OAuth) y la manda como UTILIDAD", async () => {
  assertEquals((await llamar({ accion: "crear", nombre: "Mala-Nombre" })).status, 400);
  const r = await llamar({ accion: "crear", nombre: "factura_nexa_pdf", pdf: true }); assertEquals(r.status, 200, JSON.stringify(r.json));
  const c = sim.llamadas.find((x) => x.m === "POST" && x.p.endsWith("/message_templates"))!; const j = JSON.parse(String(c.b));
  assertEquals(j.category, "UTILITY"); assertEquals(j.components[0].format, "DOCUMENT"); assertEquals(j.components[0].example.header_handle[0], "4::aGFuZGxl");
  assertEquals(j.components[1].example.body_text[0].length, 5);
  assert(!/promo|descuento|oferta|compra|https?:/i.test(j.components[1].text + j.components[2].text), "texto de utilidad, sin promoción ni enlaces");
  assertEquals((await sql`select count(*)::int n from wamon.plantillas_eventos where campo = 'creada'`)[0].n, 1);
});

Deno.test("probar: rechaza no aprobada y teléfono no autorizado; mide y guarda", async () => {
  assertEquals((await llamar({ accion: "probar", plantilla: "factura_nexa_texto", telefono: "42265795" })).status, 409);
  assertEquals((await llamar({ accion: "probar", plantilla: "factura_emitida", telefono: "55554444" })).status, 400);
  const r = await llamar({ accion: "probar", plantilla: "factura_emitida", telefono: "4226 5795" }); assertEquals(r.status, 200, JSON.stringify(r.json));
  const j = r.json as any; assert(typeof j.msPdf === "number" && typeof j.msMensaje === "number"); assertEquals(j.estadoEnvio, "accepted");
  const e = (await sql`select * from wamon.envios`)[0]; assertEquals(e.telefono_fin, "5795"); assertEquals(e.con_pdf, true); assertEquals(e.plantilla, "factura_emitida");
  const msg = JSON.parse(String(sim.llamadas.at(-1)!.b)); assertEquals(msg.template.components[1].parameters.length, 5);
});

Deno.test("pdf de prueba es un PDF válido", () => { const s = new TextDecoder().decode(pdfPrueba("x")); assert(s.startsWith("%PDF-1.4") && s.trimEnd().endsWith("%%EOF")); });

Deno.test("webhook: firma, guarda tiempos y categoría, reenvía igual a NEXA FEL", async () => {
  const reenviados: { url: string; cuerpo: string; firma: string }[] = []; const pend: Promise<unknown>[] = [];
  const dw: DepsW = { secretoApp: SECRETO, filas, reenvioUrl: async () => APP_CB, reenviar: async (url, cuerpo, firma) => { reenviados.push({ url, cuerpo, firma }); }, enSegundoPlano: (p) => { pend.push(p); } };
  const vt = (await tokenVerificacion(SECRETO))!;
  assertEquals(await (await manejarWebhook(new Request(`${PROPIO}?hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=abc`), dw)).text(), "abc");
  assertEquals((await manejarWebhook(new Request(`${PROPIO}?hub.mode=subscribe&hub.verify_token=malo&hub.challenge=abc`), dw)).status, 403);
  const mid = (await sql`select mensaje_id from wamon.envios limit 1`)[0].mensaje_id, t0 = Math.floor(Date.now() / 1000);
  // también una factura REAL de FEL STG (otra app) para el cruce por id del mensaje
  const [doc] = await sql`insert into felstg.fel_documentos (empresa_id, ref, receptor, lineas, total) values (gen_random_uuid(), 'refprueba01', '{"tipoId":"CF","id":"CF","nombre":"x"}', '[{"a":1}]', 1) returning id, empresa_id`;
  await sql`insert into felstg.fel_envios (empresa_id, documento_id, telefono, estado, mensaje_id, creado_en) values (${doc.empresa_id}, ${doc.id}, '50242265795', 'aceptado', 'wamid.REAL1', now() - interval '60 seconds')`;
  const cuerpo = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [
    { id: mid, status: "sent", timestamp: String(t0 + 55), pricing: { billable: true, category: "utility" } },
    { id: mid, status: "delivered", timestamp: String(t0 + 57) },
    { id: "wamid.REAL1", status: "sent", timestamp: String(t0), pricing: { billable: true, category: "marketing" } },
    { id: "wamid.REAL1", status: "failed", timestamp: String(t0), errors: [{ code: 131049 }] },
    { id: "x y", status: "sent", timestamp: "1" }] } }, { field: "message_template_status_update", value: { event: "APPROVED", message_template_name: "factura_nexa_pdf", reason: "NONE" } }] }] });
  assertEquals((await manejarWebhook(new Request(PROPIO, { method: "POST", body: cuerpo, headers: { "x-hub-signature-256": "sha256=" + "0".repeat(64) } }), dw)).status, 401);
  assertEquals(reenviados.length, 0, "sin firma válida no se reenvía");
  const firma = await firmaMeta(SECRETO, cuerpo);
  const r = await manejarWebhook(new Request(PROPIO, { method: "POST", body: cuerpo, headers: { "x-hub-signature-256": firma } }), dw); await Promise.all(pend);
  assertEquals(r.status, 200); assertEquals((await r.json()).guardados, 5);
  assertEquals(reenviados.length, 1); assertEquals(reenviados[0].url, APP_CB); assertEquals(reenviados[0].cuerpo, cuerpo); assertEquals(reenviados[0].firma, firma);
  // repetido (Meta reintenta): no duplica
  await manejarWebhook(new Request(PROPIO, { method: "POST", body: cuerpo, headers: { "x-hub-signature-256": firma } }), dw); await Promise.all(pend);
  assertEquals((await sql`select count(*)::int n from wamon.estados`)[0].n, 4);
  const est = (await llamar({ accion: "estado" })).json as any;
  const p = est.pruebas[0]; assertEquals(p.est.sent.cat, "utility"); assert(p.est.delivered);
  const real = est.reales.find((x: any) => x.mensaje_id === "wamid.REAL1"); assertEquals(real.app, "FEL STG"); assertEquals(real.est.sent.cat, "marketing"); assertEquals(real.est.failed.err, "meta_131049");
  assertEquals(est.avisos.find((a: any) => a.plantilla === "factura_nexa_pdf").evento, "APPROVED");
  assertEquals((await manejarWebhook(new Request(PROPIO, { method: "POST", body: "{}" }), { ...dw, secretoApp: undefined })).status, 503);
});

Deno.test("conectar pone el webhook propio en el número y desconectar lo quita", async () => {
  const sinClave = { ...deps(), tokenVerificacion: async () => null };
  assertEquals((await llamar({ accion: "conectar" }, sinClave)).status, 409);
  assertEquals((await llamar({ accion: "conectar" })).status, 200); assertEquals(sim.override, PROPIO);
  const c = JSON.parse(String(sim.llamadas.at(-1)!.b)); assertEquals(c.webhook_configuration.verify_token, await tokenVerificacion(SECRETO));
  assertEquals(((await llamar({ accion: "estado" })).json as any).monitoreo.conectado, true);
  sim.override = "https://otro.example/x"; assertEquals((await llamar({ accion: "conectar" })).status, 409, "no pisa otro override");
  assertEquals((await llamar({ accion: "desconectar" })).status, 200); assertEquals(sim.override, "");
  await sql.end();
});
