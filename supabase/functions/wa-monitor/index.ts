// Monitor de WhatsApp · Edge Function «wa-monitor» (verify_jwt = true). Solo el creador (api.wa_monitor_permitido con la sesión de quien llama). Ver handler.ts.
// Secretos automáticos de Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_DB_URL. Los de WhatsApp son los que el proyecto ya tiene (FEL_WHATSAPP_*); FEL_WHATSAPP_APP_SECRET solo para el webhook propio.
import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.5";
import { manejar, type Deps } from "./handler.ts";
import { metaDesdeEntorno, type Meta } from "./meta.ts";
import { tokenVerificacion } from "./firma.ts";

const env = (n: string) => Deno.env.get(n) ?? undefined;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "7200" };
const sql = postgres(env("SUPABASE_DB_URL") ?? "", { max: 2, idle_timeout: 120, prepare: false });
const comoQuien = (jwt: string) => createClient(env("SUPABASE_URL") ?? "", env("SUPABASE_ANON_KEY") ?? "", { auth: { persistSession: false }, global: { headers: { Authorization: "Bearer " + jwt } } });
let meta: Meta | { motivo: string } | null = null;

const deps: Deps = {
  async permitido(jwt) {
    const c = comoQuien(jwt), { error } = await c.schema("api").rpc("wa_monitor_permitido");
    if (error) throw new Error(error.message);
    const { data } = await c.auth.getUser(jwt); return data.user?.id ?? "";
  },
  filas: (q, p) => sql.unsafe(q, (p ?? []) as postgres.ParameterOrJSON<never>[]) as never,
  meta: () => (meta ??= metaDesdeEntorno(env)),
  webhookPropio: `${(env("SUPABASE_URL") ?? "").replace(/\/+$/, "")}/functions/v1/wa-webhook`,
  tokenVerificacion: () => tokenVerificacion(env("FEL_WHATSAPP_APP_SECRET")),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response(JSON.stringify({ ok: false, error: "Método no permitido." }), { status: 405, headers: { ...CORS, "Content-Type": "application/json" } });
  let s; try { s = await manejar(req.headers.get("Authorization"), await req.text(), deps); } catch (_) { s = { status: 500, json: { ok: false, error: "No se pudo completar. Intenta de nuevo." } }; }
  return new Response(JSON.stringify(s.json), { status: s.status, headers: { ...CORS, "Content-Type": "application/json" } });
});
