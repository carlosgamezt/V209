// Webhook de Resend (estado de ENTREGA): verifica la FIRMA (Svix: svix-id, svix-timestamp, svix-signature = «v1,<base64 HMAC-SHA256>» de `${id}.${timestamp}.${cuerpo}` con la clave `whsec_<base64>`),
// rechaza lo viejo o repetido fuera de tolerancia y aplica el estado por una función de la base (`fel_sys_correo_entrega`; sin SQL directo). Solo confirma lo que el proveedor confirma:
//   email.delivered → «entregado» · email.bounced → «rebotado». Otros eventos (sent, delivery_delayed, opened, clicked, complained…) se reconocen y se ignoran.
// Idempotente (la base no repite ni retrocede estados). Digifact NO tiene webhook: sus envíos nunca llegan aquí ni se muestran como «entregado». El secreto de firma es un secreto del servidor: no se registra ni se devuelve.
// En el despliegue hospedado este manejador debe ejecutarse donde viva la credencial `nexa_sys` (la función de sistema), no en la función de cara al usuario: `fel_sys_correo_entrega` no la ejecuta `nexa_app`.
export const TOLERANCIA_FIRMA_S = 300;
export type RpcSistema = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const deB64 = (t: string) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
function igualesConstante(a: Uint8Array, b: Uint8Array): boolean { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

export async function verificarFirmaSvix(secreto: string, cab: { id: string | null; timestamp: string | null; firma: string | null }, cuerpo: string, ahoraS = Math.floor(Date.now() / 1000)): Promise<boolean> {
  try {
    if (!cab.id || !cab.timestamp || !cab.firma || !/^whsec_[A-Za-z0-9+/=]{16,}$/.test(secreto)) return false;
    const ts = Number(cab.timestamp); if (!Number.isInteger(ts) || Math.abs(ahoraS - ts) > TOLERANCIA_FIRMA_S) return false;
    const clave = await crypto.subtle.importKey("raw", deB64(secreto.slice(6)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const esperada = new Uint8Array(await crypto.subtle.sign("HMAC", clave, new TextEncoder().encode(`${cab.id}.${cab.timestamp}.${cuerpo}`)));
    return cab.firma.split(" ").some((p) => { const [v, f] = p.split(","); if (v !== "v1" || !f) return false; try { return igualesConstante(deB64(f), esperada); } catch { return false; } });
  } catch { return false; }
}
/** Firma de ejemplo para PRUEBAS (mismo algoritmo). */
export async function firmarSvix(secreto: string, id: string, timestamp: string, cuerpo: string): Promise<string> {
  const clave = await crypto.subtle.importKey("raw", deB64(secreto.slice(6)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return "v1," + b64(new Uint8Array(await crypto.subtle.sign("HMAC", clave, new TextEncoder().encode(`${id}.${timestamp}.${cuerpo}`))));
}
const EVENTOS: Record<string, "entregado" | "rebotado"> = { "email.delivered": "entregado", "email.bounced": "rebotado" };
const TAM_MAX = 64 * 1024;

export async function manejarWebhookResend(req: Request, o: { secreto: string | undefined; rpc: RpcSistema; ahoraS?: number }): Promise<Response> {
  const json = (x: unknown, s: number) => new Response(JSON.stringify(x), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  if (req.method !== "POST") return json({ codigo: "metodo_no_permitido" }, 405);
  if (!o.secreto) return json({ codigo: "webhook_no_habilitado" }, 503);   // sin secreto de firma no se acepta nada
  const cuerpo = await req.text(); if (cuerpo.length > TAM_MAX) return json({ codigo: "demasiado_grande" }, 413);
  if (!await verificarFirmaSvix(o.secreto, { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), firma: req.headers.get("svix-signature") }, cuerpo, o.ahoraS)) return json({ codigo: "firma_no_valida" }, 401);
  let ev: { type?: unknown; created_at?: unknown; data?: { email_id?: unknown } }; try { ev = JSON.parse(cuerpo); } catch { return json({ codigo: "cuerpo_no_valido" }, 400); }
  const estado = typeof ev.type === "string" ? EVENTOS[ev.type] : undefined; if (!estado) return json({ ok: true, ignorado: true }, 200);
  const id = ev.data?.email_id; if (typeof id !== "string" || !/^[A-Za-z0-9_\-]{1,120}$/.test(id)) return json({ codigo: "cuerpo_no_valido" }, 400);
  const cuando = typeof ev.created_at === "string" && !Number.isNaN(Date.parse(ev.created_at)) ? new Date(ev.created_at).toISOString() : new Date().toISOString();
  try { const r = await o.rpc("fel_sys_correo_entrega", { p_proveedor_mensaje_id: id, p_evento: estado, p_ocurrido: cuando }) as { aplicado?: boolean; motivo?: string } | null; return json({ ok: true, aplicado: !!r?.aplicado, motivo: r?.motivo ?? null }, 200); }
  catch { return json({ codigo: "error_interno" }, 500); }   // Resend reintenta; la base es idempotente. Nunca se devuelve el texto del error.
}
