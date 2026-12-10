// NEXA Restaurantes · Edge Function «restaurante-fel» (verify_jwt = true): factura FEL de PRUEBAS (Digifact TEST) de un cobro, consulta de NIT y envío por WhatsApp. Ver handler.ts.
// Secretos automáticos de Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_DB_URL. Los de Digifact TEST y WhatsApp son los que el proyecto ya tiene (ver entorno.ts y whatsapp.ts).
import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.5";
import { manejar, type CtxPago, type CtxEmpresa, type Deps } from "./handler.ts";
import { canalDesdeEntorno, type Canal } from "./entorno.ts";
import { whatsappDesdeEntorno, type Whatsapp } from "./whatsapp.ts";

const env = (n: string) => Deno.env.get(n) ?? undefined;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "7200" };
const sql = postgres(env("SUPABASE_DB_URL") ?? "", { max: 3, idle_timeout: 300, prepare: false });
const comoQuien = (jwt: string) => createClient(env("SUPABASE_URL") ?? "", env("SUPABASE_ANON_KEY") ?? "", { auth: { persistSession: false }, global: { headers: { Authorization: "Bearer " + jwt } } });
let canal: Promise<Canal | { motivo: string }> | null = null;
let wa: Whatsapp | { motivo: string } | null = null;

const deps: Deps = {
  async contexto(jwt, pago) { const { data, error } = await comoQuien(jwt).schema("res").rpc("fel_contexto", { p_pago: pago }); if (error) throw new Error(error.message); return data as CtxPago; },
  async contextoEmpresa(jwt, empresa) { const { data, error } = await comoQuien(jwt).schema("res").rpc("fel_contexto_empresa", { p_empresa: empresa }); if (error) throw new Error(error.message); return data as CtxEmpresa; },
  filas: (q, p) => sql.unsafe(q, (p ?? []) as postgres.ParameterOrJSON<never>[]) as never,
  canal: () => (canal ??= canalDesdeEntorno(env)),
  whatsapp: () => (wa ??= whatsappDesdeEntorno(env)),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response(JSON.stringify({ ok: false, error: "Método no permitido." }), { status: 405, headers: { ...CORS, "Content-Type": "application/json" } });
  let s; try { s = await manejar(req.headers.get("Authorization"), await req.text(), deps); } catch (_) { s = { status: 500, json: { ok: false, error: "No se pudo completar. Intenta de nuevo." } }; }
  return new Response(JSON.stringify(s.json), { status: s.status, headers: { ...CORS, "Content-Type": "application/json" } });
});
