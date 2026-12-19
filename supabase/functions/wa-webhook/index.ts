// Webhook propio de WhatsApp · Edge Function «wa-webhook» (verify_jwt = false: Meta no manda JWT; la autenticación es la FIRMA de Meta). Ver webhook.ts.
import postgres from "npm:postgres@3.4.5";
import { manejarWebhook, type DepsW } from "./webhook.ts";
import { metaDesdeEntorno } from "../wa-monitor/meta.ts";

const env = (n: string) => Deno.env.get(n) ?? undefined;
const sql = postgres(env("SUPABASE_DB_URL") ?? "", { max: 2, idle_timeout: 120, prepare: false });
const propio = `${(env("SUPABASE_URL") ?? "").replace(/\/+$/, "")}/functions/v1/wa-webhook`;
let cache: { url: string | null; hasta: number } = { url: null, hasta: 0 };

const deps: DepsW = {
  secretoApp: env("FEL_WHATSAPP_APP_SECRET"),
  filas: (q, p) => sql.unsafe(q, (p ?? []) as postgres.ParameterOrJSON<never>[]) as never,
  // El webhook de la app (el de siempre) lo dice Meta; se guarda 10 min. Nunca se reenvía a sí mismo.
  async reenvioUrl() {
    if (Date.now() < cache.hasta) return cache.url;
    const m = metaDesdeEntorno(env); if (!("get" in m)) return null;
    const r = await m.get(`${m.numero}?fields=webhook_configuration`);
    const a = String(((r.j.webhook_configuration ?? {}) as { application?: string }).application ?? "");
    const url = /^https:\/\/[A-Za-z0-9.-]+\//.test(a) && a !== propio ? a : null;
    cache = { url, hasta: Date.now() + (r.status === 200 ? 600_000 : 30_000) }; return url;
  },
  async reenviar(url, cuerpo, firma) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15_000);
    try { await fetch(url, { method: "POST", body: cuerpo, signal: ctl.signal, headers: { "content-type": "application/json", "x-hub-signature-256": firma, "user-agent": "nexa-wa-webhook/1" } }); } finally { clearTimeout(t); }
  },
  enSegundoPlano(p) { try { (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p); } catch { /* sin EdgeRuntime: la promesa sigue igual */ } },
};

Deno.serve((req) => manejarWebhook(req, deps).catch(() => new Response(JSON.stringify({ codigo: "error_interno" }), { status: 500, headers: { "content-type": "application/json" } })));
