// Webhook PROPIO de WhatsApp (W01): Meta lo llama solo si el monitor está «conectado» (override en el número; se quita con un toque).
//   GET  → verificación (hub.verify_token = token derivado de la clave de la app).
//   POST → verifica la FIRMA de Meta, guarda los tiempos (enviado/entregado/leído/fallido + categoría de cobro) y los avisos de plantillas, y REENVÍA el mismo cuerpo con la misma firma
//          al webhook de la app (el de NEXA FEL), para que todo siga funcionando como antes. Nunca guarda texto de mensajes ni teléfonos.
import { igualesConstante, tokenVerificacion, verificarFirma } from "../wa-monitor/firma.ts";
export type Filas = (q: string, p?: unknown[]) => Promise<unknown[]>;
export interface DepsW { secretoApp: string | undefined; filas: Filas; reenvioUrl(): Promise<string | null>; reenviar(url: string, cuerpo: string, firma: string): Promise<void>; enSegundoPlano(p: Promise<unknown>): void }
const TAM_MAX = 512 * 1024, MAX = 200, CAMPOS_PLANTILLA = ["message_template_status_update", "template_category_update", "message_template_quality_update", "message_template_components_update"];
const json = (x: unknown, s: number) => new Response(JSON.stringify(x), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const corto = (v: unknown, n: number) => v == null ? null : String(v).replace(/[\u0000-\u001f]/g, " ").slice(0, n);

export async function manejarWebhook(req: Request, d: DepsW): Promise<Response> {
  const vt = await tokenVerificacion(d.secretoApp);
  if (!vt) return json({ codigo: "webhook_no_habilitado" }, 503);
  if (req.method === "GET") {
    const u = new URL(req.url), reto = u.searchParams.get("hub.challenge") ?? "";
    if (u.searchParams.get("hub.mode") === "subscribe" && igualesConstante(u.searchParams.get("hub.verify_token") ?? "", vt) && /^[A-Za-z0-9_-]{1,100}$/.test(reto)) return new Response(reto, { status: 200, headers: { "content-type": "text/plain" } });
    return json({ codigo: "verificacion_no_valida" }, 403);
  }
  if (req.method !== "POST") return json({ codigo: "metodo_no_permitido" }, 405);
  const cuerpo = await req.text(); if (cuerpo.length > TAM_MAX) return json({ codigo: "demasiado_grande" }, 413);
  const firma = req.headers.get("x-hub-signature-256");
  if (!await verificarFirma(d.secretoApp as string, firma, cuerpo)) return json({ codigo: "firma_no_valida" }, 401);
  // 1) reenviar YA al webhook de siempre (NEXA FEL), sin esperar a guardar
  d.enSegundoPlano((async () => { try { const u = await d.reenvioUrl(); if (u) await d.reenviar(u, cuerpo, firma as string); } catch { /* el monitor nunca rompe el webhook de FEL */ } })());
  // 2) guardar tiempos
  let ev: { object?: unknown; entry?: { changes?: { field?: unknown; value?: Record<string, unknown> }[] }[] };
  try { ev = JSON.parse(cuerpo); } catch { return json({ ok: true, ignorado: true }, 200); }
  if (ev.object !== "whatsapp_business_account") return json({ ok: true, ignorado: true }, 200);
  const cambios = (ev.entry ?? []).flatMap((e) => e.changes ?? []).slice(0, MAX);
  let n = 0;
  try {
    for (const c of cambios) {
      const v = c.value ?? {};
      if (c.field === "messages") {
        for (const s of ((v.statuses ?? []) as Record<string, unknown>[]).slice(0, MAX)) {
          const id = s.id, st = s.status; if (typeof id !== "string" || !/^[A-Za-z0-9_.=:-]{1,200}$/.test(id) || !["sent", "delivered", "read", "failed"].includes(String(st))) continue;
          const ts = Number(s.timestamp), cuando = Number.isFinite(ts) && ts > 1e9 ? new Date(ts * 1000).toISOString() : new Date().toISOString();
          const pr = (s.pricing ?? {}) as { category?: unknown; billable?: unknown }, er = ((s.errors ?? []) as { code?: unknown }[])[0];
          await d.filas(`insert into wamon.estados (mensaje_id, evento, ocurrido, categoria, cobrable, error) values ($1, $2, $3::timestamptz, $4, $5, $6) on conflict (mensaje_id, evento) do nothing`,
            [id, st, cuando, corto(pr.category, 40), typeof pr.billable === "boolean" ? pr.billable : null, st === "failed" ? corto(er?.code != null ? `meta_${er.code}` : "no_entregado", 60) : null]);
          n++;
        }
      } else if (CAMPOS_PLANTILLA.includes(String(c.field))) {
        const det: Record<string, unknown> = {}; for (const k of ["reason", "new_category", "previous_category", "correct_category", "new_quality_score", "previous_quality_score", "message_template_language"]) if (v[k] != null) det[k] = corto(v[k], 120);
        await d.filas(`insert into wamon.plantillas_eventos (campo, plantilla, evento, detalle) values ($1, $2, $3, $4::text::jsonb)`,
          [String(c.field).slice(0, 60), corto(v.message_template_name, 512), corto(v.event ?? v.new_category ?? v.new_quality_score, 60), JSON.stringify(det)]);
        n++;
      }
    }
  } catch { /* el monitor no hace reintentar a Meta: FEL ya recibió su copia */ }
  return json({ ok: true, guardados: n }, 200);
}
