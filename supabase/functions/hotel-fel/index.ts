// NEXA Hotel · Edge Function «hotel-fel» (verify_jwt = true): factura FEL de PRUEBAS con Digifact TEST. Ver handler.ts y entorno.ts.
// Secretos automáticos de Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_DB_URL. Secretos propios (Carlos los pone en Supabase; NUNCA se imprimen): ver entorno.ts y whatsapp.ts.
import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.5";
import { manejar, type CtxHotel, type CtxBusqueda, type Deps } from "./handler.ts";
import { canalDesdeEntorno, type Canal } from "./entorno.ts";
import { whatsappDesdeEntorno, type Whatsapp } from "./whatsapp.ts";

const env = (n: string) => Deno.env.get(n) ?? undefined;
// v565: el navegador guarda el permiso CORS 2 h (sin Max-Age lo pedía de nuevo cada 5 s: una ida y vuelta extra antes de cada factura)
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "7200" };
const sql = postgres(env("SUPABASE_DB_URL") ?? "", { max: 3, idle_timeout: 300, prepare: false });
const comoQuien = (jwt: string) => createClient(env("SUPABASE_URL") ?? "", env("SUPABASE_ANON_KEY") ?? "", { auth: { persistSession: false }, global: { headers: { Authorization: "Bearer " + jwt } } });
// el canal (cliente de Digifact con su token en memoria) se arma una vez por instancia
let canal: Promise<Canal | { motivo: string }> | null = null;
// v640 · WhatsApp con los MISMOS secretos de función del proyecto que ya usa Restaurantes (FEL_WHATSAPP_*); HOTEL_WHATSAPP=apagado lo apaga solo para Hotel
let wa: Whatsapp | { motivo: string } | null = null;

const deps: Deps = {
  async contexto(jwt, reserva) { const { data, error } = await comoQuien(jwt).schema("hot").rpc("fel_contexto", { p_reserva: reserva }); if (error) throw new Error(error.message); return data as CtxHotel; },
  async contextoHotel(jwt, hotel) { const { data, error } = await comoQuien(jwt).schema("hot").rpc("fel_contexto_hotel", { p_hotel: hotel }); if (error) throw new Error(error.message); return data as CtxBusqueda; },
  filas: (q, p) => sql.unsafe(q, (p ?? []) as postgres.ParameterOrJSON<never>[]) as never,
  canal: () => (canal ??= canalDesdeEntorno(env)),
  whatsapp: () => (wa ??= whatsappDesdeEntorno(env)),
  // solo NOMBRES de región (no son secretos): dónde corre esta función y dónde está la base (del host del pooler). Con eso la pantalla pide la función en la región de la base (x-region), como NEXA FEL.
  // v563: «select 1» con la conexión ya abierta (la primera lo abre si hace falta): mide la ida y vuelta función → base para elegir la región
  async ping() { await sql.unsafe("select 1"); const t = performance.now(); await sql.unsafe("select 1"); return Math.round(performance.now() - t); },
  // v563: la medición se guarda después de responder (no retrasa la factura)
  enSegundoPlano: (p) => { const er = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime; if (er?.waitUntil) er.waitUntil(p); },
  regiones: () => ({ funcion: env("SB_REGION") ?? null, base: /aws-\d+-([a-z]{2}-[a-z]+-\d)\.pooler\./.exec(env("SUPABASE_DB_URL") ?? "")?.[1] ?? null }),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response(JSON.stringify({ ok: false, error: "Método no permitido." }), { status: 405, headers: { ...CORS, "Content-Type": "application/json" } });
  let s; try { s = await manejar(req.headers.get("Authorization"), await req.text(), deps); } catch (_) { s = { status: 500, json: { ok: false, error: "No se pudo completar. Intenta de nuevo." } }; }
  return new Response(JSON.stringify(s.json), { status: s.status, headers: { ...CORS, "Content-Type": "application/json" } });
});
