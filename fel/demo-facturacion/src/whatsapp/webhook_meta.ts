// Webhook de la Cloud API de Meta (estados de los mensajes): enviado, entregado, leído o fallido.
//   GET  → verificación de la suscripción (hub.mode=subscribe, hub.verify_token, hub.challenge).
//   POST → verifica la FIRMA (X-Hub-Signature-256 = «sha256=<hex HMAC-SHA256 del cuerpo con el secreto de la app>») y aplica cada estado por una función de la base (`fel_sys_whatsapp_estado`; sin SQL directo).
// Idempotente (la base no repite ni retrocede estados). Los mensajes que escriben los clientes se reconocen y se ignoran (no se guardan). Los secretos no se registran ni se devuelven.
// En la nube vive en la función de sistema (nexa-sys), donde está la credencial que ejecuta `fel_sys_whatsapp_estado`; Meta no envía el JWT de Supabase: la firma es la autenticación.
export type RpcSistema = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
const TAM_MAX = 256 * 1024, MAX_ESTADOS = 100;
const enc = new TextEncoder();
function igualesConstante(a: string, b: string): boolean { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
export async function firmaMeta(secreto: string, cuerpo: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return "sha256=" + [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(cuerpo)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export async function verificarFirmaMeta(secreto: string, firma: string | null, cuerpo: string): Promise<boolean> {
  try { if (!firma || !/^sha256=[0-9a-f]{64}$/.test(firma) || secreto.length < 16) return false; return igualesConstante(await firmaMeta(secreto, cuerpo), firma); } catch { return false; }
}
/** `reenviarA` (opcional): el MISMO número de Meta sirve a dos despliegues (producción y pruebas) y Meta avisa a una sola dirección. Los estados de mensajes que esta base
 *  no conoce se reenvían a esa dirección con el cuerpo y la firma de Meta INTACTOS (el otro despliegue los verifica con la misma clave de la app). Un solo salto:
 *  lo reenviado lleva `x-nexa-reenviado` y no se vuelve a reenviar. */
export async function manejarWebhookMeta(req: Request, o: { secretoApp: string | undefined; tokenVerificacion: string | undefined; rpc: RpcSistema; reenviarA?: string; fetchImpl?: typeof fetch }): Promise<Response> {
  const json = (x: unknown, s: number) => new Response(JSON.stringify(x), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  if (!o.secretoApp || !o.tokenVerificacion) return json({ codigo: "webhook_no_habilitado" }, 503);
  if (req.method === "GET") {
    const u = new URL(req.url), modo = u.searchParams.get("hub.mode"), tk = u.searchParams.get("hub.verify_token") ?? "", reto = u.searchParams.get("hub.challenge") ?? "";
    if (modo === "subscribe" && igualesConstante(tk, o.tokenVerificacion) && /^[A-Za-z0-9_-]{1,100}$/.test(reto)) return new Response(reto, { status: 200, headers: { "content-type": "text/plain", "cache-control": "no-store" } });
    return json({ codigo: "verificacion_no_valida" }, 403);
  }
  if (req.method !== "POST") return json({ codigo: "metodo_no_permitido" }, 405);
  const cuerpo = await req.text(); if (cuerpo.length > TAM_MAX) return json({ codigo: "demasiado_grande" }, 413);
  if (!await verificarFirmaMeta(o.secretoApp, req.headers.get("x-hub-signature-256"), cuerpo)) return json({ codigo: "firma_no_valida" }, 401);
  let ev: { object?: unknown; entry?: { changes?: { field?: unknown; value?: { statuses?: { id?: unknown; status?: unknown; timestamp?: unknown; errors?: { code?: unknown }[] }[] } }[] }[] };
  try { ev = JSON.parse(cuerpo); } catch { return json({ codigo: "cuerpo_no_valido" }, 400); }
  if (ev.object !== "whatsapp_business_account") return json({ ok: true, ignorado: true }, 200);
  const estados = (ev.entry ?? []).flatMap((e) => (e.changes ?? []).filter((c) => c.field === "messages").flatMap((c) => c.value?.statuses ?? [])).slice(0, MAX_ESTADOS);
  let aplicados = 0, desconocidos = 0;
  for (const s of estados) {
    if (typeof s.id !== "string" || !/^[A-Za-z0-9_.=:-]{1,200}$/.test(s.id) || typeof s.status !== "string" || !["sent", "delivered", "read", "failed"].includes(s.status)) continue;
    const ts = Number(s.timestamp), cuando = Number.isFinite(ts) && ts > 1e9 ? new Date(ts * 1000).toISOString() : new Date().toISOString();
    const code = Number(s.errors?.[0]?.code), error = s.status === "failed" ? (code === 131026 ? "no_tiene_whatsapp" : Number.isFinite(code) ? `meta_${code}` : "no_entregado") : null;
    try { const r = await o.rpc("fel_sys_whatsapp_estado", { p_mensaje_id: s.id, p_evento: s.status, p_ocurrido: cuando, p_error: error }) as { aplicado?: boolean; motivo?: string } | null; if (r?.aplicado) aplicados++; else if (r?.motivo === "desconocido") desconocidos++; }
    catch { return json({ codigo: "error_interno" }, 500); }   // Meta reintenta; la base es idempotente
  }
  let reenviado = false;
  if (desconocidos && o.reenviarA && /^https:\/\//.test(o.reenviarA) && !req.headers.get("x-nexa-reenviado")) {
    try {
      const r = await (o.fetchImpl ?? fetch)(o.reenviarA, { method: "POST", body: cuerpo, signal: AbortSignal.timeout(8000),
        headers: { "content-type": "application/json", "x-hub-signature-256": req.headers.get("x-hub-signature-256") ?? "", "x-nexa-reenviado": "1" } });
      reenviado = r.ok; await r.body?.cancel();
    } catch { /* el otro despliegue no responde: el estado de aquí ya quedó aplicado; Meta no reintenta por esto */ }
  }
  return json({ ok: true, estados: estados.length, aplicados, ...(desconocidos ? { desconocidos, reenviado } : {}) }, 200);
}
