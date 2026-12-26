// Monitor de WhatsApp (W01, 19-dic-2026, pedido de Carlos): saber por qué Meta tarda ~1 minuto en enviar las facturas y tener el control de las plantillas nosotros mismos.
// Acciones (solo el creador; lo decide PostgreSQL con la sesión de quien llama: api.wa_monitor_permitido):
//   estado       → número (calidad, límite), plantillas con estado de revisión/categoría/calidad/motivo de rechazo (en vivo desde Meta), si el monitoreo de tiempos está conectado,
//                  últimas pruebas y últimas facturas reales con sus tiempos (pedido → aceptado → enviado → entregado → leído) y la categoría con la que Meta las cobró.
//   crear        → crea en Meta una plantilla nueva de UTILIDAD (con PDF o solo texto) para que pase a revisión.
//   probar       → manda una prueba con la plantilla elegida y mide cada paso.
//   conectar / desconectar → pone o quita el webhook propio en el NÚMERO (override de Meta). El webhook propio guarda los tiempos y REENVÍA todo al webhook de siempre
//                  (el de la app, que Meta nos dice), así NEXA FEL sigue recibiendo sus estados. Quitarlo deja todo como estaba.
import { errorMeta, type Meta } from "./meta.ts";

export type Filas = <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<T[]>;
export interface Deps {
  permitido(jwt: string): Promise<string>;               // devuelve el usuario; lanza si no es el creador
  filas: Filas;
  meta(): Meta | { motivo: string };
  webhookPropio: string;                                  // URL pública de wa-webhook
  tokenVerificacion(): Promise<string | null>;            // derivado de la clave de la app (null si falta)
}
export interface Salida { status: number; json: Record<string, unknown> }

// Texto de UTILIDAD (Meta): sobre UNA transacción que el cliente hizo, sin promociones, sin llamados a comprar, sin enlaces ni botones. El pie no promociona.
export const CUERPO = "Hola {{1}}, {{2}} certificó tu factura electrónica serie {{3}} número {{4}} por un total de {{5}}. Te la enviamos para tus registros.";
export const PIE = "Factura electrónica · Nexa FEL";
export const EJEMPLO = ["Juan Pérez", "Hotel Del Río", "A1B2C3D4", "123456789", "Q150.00"];
const RE_NOMBRE = /^[a-z][a-z0-9_]{2,59}$/;

/** PDF mínimo válido de una página con un texto (para pruebas y para el ejemplo de la plantilla). */
export function pdfPrueba(texto: string): Uint8Array {
  const t = texto.replace(/[()\\]/g, " ").replace(/[^\x20-\x7e]/g, "?").slice(0, 80);
  const stream = `BT /F1 18 Tf 60 760 Td (${t}) Tj ET`;
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let s = "%PDF-1.4\n"; const off: number[] = [];
  objs.forEach((o, i) => { off.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return new TextEncoder().encode(s);
}
export function telefonoE164(t: unknown): string | null {
  const d = String(t ?? "").replace(/\D/g, ""), n = d.length === 8 ? "502" + d : d;
  return /^[1-9][0-9]{7,14}$/.test(n) ? n : null;
}
const variables = (c: unknown): number => {
  const body = (Array.isArray(c) ? c : []).find((x) => (x as { type?: string })?.type === "BODY") as { text?: string } | undefined;
  return new Set(String(body?.text ?? "").match(/\{\{\d+\}\}/g) ?? []).size;
};
const conDocumento = (c: unknown) => (Array.isArray(c) ? c : []).some((x) => (x as { type?: string; format?: string })?.type === "HEADER" && (x as { format?: string }).format === "DOCUMENT");
const ORIGENES: [string, string][] = [["hot.fel_envios", "Hotel"], ["res.fel_envios", "Restaurantes"], ["pis.fel_envios", "Pisos"], ["felstg.fel_envios", "FEL STG"]];

async function subirEjemplo(m: Meta): Promise<string | { error: string }> {
  const pdf = pdfPrueba("Factura de ejemplo - Nexa");
  const s = await m.post(`${m.app}/uploads?file_name=ejemplo.pdf&file_length=${pdf.length}&file_type=application/pdf`, "", false);
  const id = String(s.j.id ?? ""); if (s.status !== 200 || !/^upload:/.test(id)) return { error: errorMeta(s) };
  const u = await m.subir(id, pdf);
  const h = String(u.j.h ?? ""); return h ? h : { error: errorMeta(u) };
}

/** Guarda un cambio cada vez que Meta cambia el estado, la categoría o la calidad de una plantilla (se compara con la última foto al abrir la pantalla). */
export async function fotoPlantillas(d: Deps, data: Record<string, unknown>[]): Promise<void> {
  const ult = new Map((await d.filas<{ plantilla: string; detalle: Record<string, string | null> }>(
    `select distinct on (plantilla) plantilla, detalle from wamon.plantillas_eventos where campo = 'foto' order by plantilla, id desc`)).map((r) => [r.plantilla, r.detalle]));
  const NOM: Record<string, string> = { estado: "estado", categoria: "categoría", calidad: "calidad" };
  for (const p of data.slice(0, 100)) {
    const nombre = String(p.name ?? "").slice(0, 512); if (!nombre) continue;
    const f = { estado: p.status == null ? null : String(p.status), categoria: p.category == null ? null : String(p.category), calidad: (p.quality_score as { score?: string } | undefined)?.score ?? null };
    const a = ult.get(nombre);
    const cambios = a ? (Object.keys(f) as (keyof typeof f)[]).filter((k) => (a[k] ?? null) !== f[k]).map((k) => `${NOM[k]} ${a[k] ?? "—"} → ${f[k] ?? "—"}`) : ["primera vez"];
    if (!cambios.length) continue;
    await d.filas(`insert into wamon.plantillas_eventos (campo, plantilla, evento, detalle) values ('foto', $1, $2, $3::text::jsonb)`, [nombre, cambios.join(" · ").slice(0, 60), JSON.stringify(f)]);
  }
}
async function estado(d: Deps, m: Meta | { motivo: string }): Promise<Record<string, unknown>> {
  const pruebas = await d.filas(`select e.mensaje_id, e.plantilla, e.con_pdf, e.pdf_kb, e.telefono_fin, e.ms_pdf, e.ms_mensaje, e.estado_envio, e.creado_en,
      (select jsonb_object_agg(s.evento, jsonb_build_object('t', s.ocurrido, 'r', s.recibido_en, 'cat', s.categoria, 'cob', s.cobrable, 'err', s.error)) from wamon.estados s where s.mensaje_id = e.mensaje_id) as est
    from wamon.envios e order by e.creado_en desc limit 30`);
  const hay = (await d.filas<{ t: string }>(`select t from unnest($1::text[]) t where to_regclass(t) is not null`, [ORIGENES.map((o) => o[0])])).map((r) => r.t);
  const union = ORIGENES.filter(([t]) => hay.includes(t)).map(([t, n]) => `select mensaje_id, '${n}'::text as app, creado_en from ${t} where mensaje_id in (select mensaje_id from m)`).join(" union all ");
  const reales = await d.filas(`with m as (select s.mensaje_id, max(s.recibido_en) as u from wamon.estados s where not exists (select 1 from wamon.envios e where e.mensaje_id = s.mensaje_id)
        group by 1 order by 2 desc limit 30)${union ? `, o as (${union})` : ""}
    select m.mensaje_id, ${union ? "o.app, o.creado_en" : "null::text as app, null::timestamptz as creado_en"},
      (select jsonb_object_agg(s.evento, jsonb_build_object('t', s.ocurrido, 'r', s.recibido_en, 'cat', s.categoria, 'cob', s.cobrable, 'err', s.error)) from wamon.estados s where s.mensaje_id = m.mensaje_id) as est
    from m ${union ? "left join o on o.mensaje_id = m.mensaje_id" : ""} order by m.u desc`);
  const avisos = await d.filas(`select campo, plantilla, evento, detalle, recibido_en from wamon.plantillas_eventos order by recibido_en desc limit 40`);
  const base: Record<string, unknown> = { pruebas, reales, avisos, secretoApp: (await d.tokenVerificacion()) !== null };
  if (!("get" in m)) return { ...base, whatsapp: false, motivo: m.motivo };
  const [num, pl, wh] = await Promise.all([
    m.get(`${m.numero}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,throughput,status,name_status`),
    m.get(`${m.waba}/message_templates?fields=name,status,category,previous_category,rejected_reason,quality_score,language,components&limit=100`),
    m.get(`${m.numero}?fields=webhook_configuration`)]);
  if (pl.status === 200) await fotoPlantillas(d, (pl.j.data ?? []) as Record<string, unknown>[]);
  const wc = (wh.j.webhook_configuration ?? {}) as { phone_number?: string; application?: string; whatsapp_business_account?: string };
  const n = num.j as Record<string, unknown>, tel = String(n.display_phone_number ?? "").replace(/\D/g, "");
  return { ...base, whatsapp: true, ambiente: m.prod ? "PRODUCCION" : "PRUEBAS", plantillaActual: m.plantillaActual,
    numero: num.status === 200 ? { fin: tel.slice(-4), nombre: n.verified_name ?? null, estadoNombre: n.name_status ?? null, calidad: n.quality_rating ?? null, limite: n.messaging_limit_tier ?? null,
      rendimiento: (n.throughput as { level?: string } | undefined)?.level ?? null, estado: n.status ?? null } : { error: errorMeta(num) },
    plantillas: pl.status === 200 ? ((pl.j.data ?? []) as Record<string, unknown>[]).map((p) => ({ nombre: p.name, estado: p.status, categoria: p.category, categoriaAnterior: p.previous_category ?? null,
      rechazo: p.rejected_reason && p.rejected_reason !== "NONE" ? p.rejected_reason : null, calidad: (p.quality_score as { score?: string } | undefined)?.score ?? null, idioma: p.language,
      variables: variables(p.components), pdf: conDocumento(p.components) })) : [], errorPlantillas: pl.status === 200 ? null : errorMeta(pl),
    monitoreo: wh.status === 200 ? { conectado: !!wc.phone_number && wc.phone_number === d.webhookPropio, otroOverride: !!wc.phone_number && wc.phone_number !== d.webhookPropio, reenvio: !!wc.application }
      : { error: errorMeta(wh) },
    ms: { numero: num.ms, plantillas: pl.ms } };
}

export async function manejar(auth: string | null, cuerpo: string, d: Deps): Promise<Salida> {
  const jwt = (auth ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
  let b: Record<string, unknown>; try { b = JSON.parse(cuerpo || "{}"); } catch { return { status: 400, json: { ok: false, error: "Solicitud no válida." } }; }
  const accion = String(b.accion ?? "");
  if (!["estado", "crear", "probar", "conectar", "desconectar"].includes(accion)) return { status: 400, json: { ok: false, error: "Acción no válida." } };
  let actor: string;
  try { actor = await d.permitido(jwt); }
  catch (e) { const s = String((e as Error)?.message ?? ""); return /JWT|sesi/i.test(s) ? { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } } : { status: 403, json: { ok: false, error: "Solo el creador de Nexa puede usar el monitor." } }; }
  const m = d.meta();
  if (accion === "estado") return { status: 200, json: { ok: true, ...(await estado(d, m)) } };
  if (!("get" in m)) return { status: 409, json: { ok: false, error: m.motivo } };

  if (accion === "crear") {
    const nombre = String(b.nombre ?? "").trim(), pdf = b.pdf === true;
    if (!RE_NOMBRE.test(nombre)) return { status: 400, json: { ok: false, error: "Nombre: minúsculas, números y _ (3 a 60), empezando con letra." } };
    const components: Record<string, unknown>[] = [];
    if (pdf) { const h = await subirEjemplo(m); if (typeof h !== "string") return { status: 502, json: { ok: false, error: "No se pudo subir el PDF de ejemplo. " + h.error } };
      components.push({ type: "HEADER", format: "DOCUMENT", example: { header_handle: [h] } }); }
    components.push({ type: "BODY", text: CUERPO, example: { body_text: [EJEMPLO] } }, { type: "FOOTER", text: PIE });
    const r = await m.post(`${m.waba}/message_templates`, JSON.stringify({ name: nombre, language: "es", category: "UTILITY", components }), true);
    if (r.status < 200 || r.status >= 300) return { status: 502, json: { ok: false, error: errorMeta(r) } };
    await d.filas(`insert into wamon.plantillas_eventos (campo, plantilla, evento, detalle) values ('creada', $1, $2, $3::text::jsonb)`, [nombre, String(r.j.status ?? ""), JSON.stringify({ categoria: r.j.category ?? null, pdf, ms: r.ms, por: actor })]);
    return { status: 200, json: { ok: true, nombre, estado: r.j.status ?? null, categoria: r.j.category ?? null, ms: r.ms } };
  }

  if (accion === "probar") {
    const nombre = String(b.plantilla ?? ""), tel = telefonoE164(b.telefono);
    if (!/^[a-z0-9_]{1,512}$/.test(nombre)) return { status: 400, json: { ok: false, error: "Elige una plantilla." } };
    if (!tel) return { status: 400, json: { ok: false, error: "Teléfono no válido." } };
    if (!m.prod && !m.lista.has(tel)) return { status: 400, json: { ok: false, error: "Ese teléfono no está autorizado para pruebas en el servidor." } };
    const pl = await m.get(`${m.waba}/message_templates?name=${encodeURIComponent(nombre)}&fields=name,status,language,components&limit=5`);
    const t = ((pl.j.data ?? []) as Record<string, unknown>[]).find((x) => x.name === nombre);
    if (!t) return { status: 404, json: { ok: false, error: pl.status === 200 ? "Esa plantilla no existe en Meta." : errorMeta(pl) } };
    if (t.status !== "APPROVED") return { status: 409, json: { ok: false, error: `La plantilla está en «${t.status}»: Meta aún no la aprueba.` } };
    const nv = variables(t.components), pdf = conDocumento(t.components), comps: Record<string, unknown>[] = [];
    let msPdf: number | null = null, kb: number | null = null;
    if (pdf) {
      const bytes = pdfPrueba(`Prueba de envio Nexa ${new Date().toISOString().slice(0, 19)}`); kb = Math.ceil(bytes.length / 1024);
      const f = new FormData(); f.append("messaging_product", "whatsapp"); f.append("type", "application/pdf");
      f.append("file", new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), "PRUEBA-NEXA.pdf");
      const s = await m.post(`${m.numero}/media`, f, false); msPdf = s.ms;
      const id = String(s.j.id ?? ""); if (!/^[0-9]{1,40}$/.test(id)) return { status: 502, json: { ok: false, error: "No se pudo subir el PDF. " + errorMeta(s), msPdf } };
      comps.push({ type: "header", parameters: [{ type: "document", document: { id, filename: "PRUEBA-NEXA.pdf" } }] });
    }
    const ej = ["Carlos (prueba)", "Nexa", "PRUEBA", String(Date.now()).slice(-9), "Q1.00"];
    if (nv) comps.push({ type: "body", parameters: Array.from({ length: nv }, (_, i) => ({ type: "text", text: ej[i] ?? "-" })) });
    const r = await m.post(`${m.numero}/messages`, JSON.stringify({ messaging_product: "whatsapp", to: tel, type: "template", template: { name: nombre, language: { code: String(t.language ?? "es") }, components: comps } }), true);
    if (r.status < 200 || r.status >= 300) return { status: 502, json: { ok: false, error: errorMeta(r), msPdf, msMensaje: r.ms } };
    const msg = (Array.isArray(r.j.messages) ? r.j.messages[0] : {}) as { id?: string; message_status?: string };
    const mid = String(msg.id ?? "").slice(0, 200); if (!mid) return { status: 502, json: { ok: false, error: "Meta no devolvió el identificador del mensaje." } };
    await d.filas(`insert into wamon.envios (mensaje_id, plantilla, con_pdf, pdf_kb, telefono_fin, ms_pdf, ms_mensaje, estado_envio, creado_por) values ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid) on conflict (mensaje_id) do nothing`,
      [mid, nombre, pdf, kb, tel.slice(-4), msPdf, r.ms, msg.message_status ?? null, actor]);
    return { status: 200, json: { ok: true, mensajeId: mid, msPdf, msMensaje: r.ms, estadoEnvio: msg.message_status ?? null } };
  }

  // conectar / desconectar el webhook propio en el número
  if (accion === "conectar") {
    const vt = await d.tokenVerificacion(); if (!vt) return { status: 409, json: { ok: false, error: "Falta la clave de la app de Meta en el servidor (ejecuta el flujo «WhatsApp · activar el monitor»)." } };
    const wh = await m.get(`${m.numero}?fields=webhook_configuration`);
    const wc = (wh.j.webhook_configuration ?? {}) as { application?: string; phone_number?: string };
    if (wh.status !== 200 || !wc.application) return { status: 409, json: { ok: false, error: "No se pudo leer el webhook actual de la app: no se conecta para no cortar los estados de NEXA FEL." } };
    if (wc.phone_number && wc.phone_number !== d.webhookPropio) return { status: 409, json: { ok: false, error: "El número ya tiene otro webhook propio; no se toca." } };
    const r = await m.post(m.numero, JSON.stringify({ webhook_configuration: { override_callback_uri: d.webhookPropio, verify_token: vt } }), true);
    if (r.status < 200 || r.status >= 300) return { status: 502, json: { ok: false, error: errorMeta(r) } };
    await d.filas(`insert into wamon.plantillas_eventos (campo, evento, detalle) values ('monitor', 'conectado', $1::text::jsonb)`, [JSON.stringify({ por: actor })]);
    return { status: 200, json: { ok: true, conectado: true } };
  }
  const r = await m.post(m.numero, JSON.stringify({ webhook_configuration: { override_callback_uri: "" } }), true);
  if (r.status < 200 || r.status >= 300) return { status: 502, json: { ok: false, error: errorMeta(r) } };
  await d.filas(`insert into wamon.plantillas_eventos (campo, evento, detalle) values ('monitor', 'desconectado', $1::text::jsonb)`, [JSON.stringify({ por: actor })]);
  return { status: 200, json: { ok: true, conectado: false } };
}
