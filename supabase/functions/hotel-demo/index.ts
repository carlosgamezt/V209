// NEXA Hotel · Edge Function «hotel-demo» (verify_jwt = false: la llama la demostración pública, sin sesión ni claves). Ver handler.ts.
// Escribe SOLO con hot.demo_registrar (H22) por la conexión del servidor (SUPABASE_DB_URL, secreto automático; nunca se imprime). Interruptor: secreto HOTEL_DEMO_REGISTRO=off apaga el registro.
import postgres from "npm:postgres@3.4.5";
import { manejar, origenPermitido, type Deps } from "./handler.ts";
const env = (n: string) => Deno.env.get(n) ?? undefined;
const sql = postgres(env("SUPABASE_DB_URL") ?? "", { max: 2, idle_timeout: 120, prepare: false });
const deps: Deps = {
  apagado: () => env("HOTEL_DEMO_REGISTRO") === "off",
  async registrar(id, enlace, dispositivo, segundos, eventos) {
    const r = await sql`select hot.demo_registrar(${id}::uuid, ${enlace}, ${dispositivo}, ${segundos}::int, ${sql.json(eventos as postgres.JSONValue)}) as r`;
    return r[0].r as { ok: boolean; error?: string };
  },
};
Deno.serve(async (req) => {
  const o = req.headers.get("Origin");
  const cors: Record<string, string> = origenPermitido(o) ? { "Access-Control-Allow-Origin": o!, "Vary": "Origin", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "7200" } : {};
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response(JSON.stringify({ ok: false }), { status: 405, headers: { ...cors, "Content-Type": "application/json" } });
  let s; try { s = await manejar(o, await req.text(), deps); } catch (_) { s = { status: 500, json: { ok: false } }; }
  return new Response(JSON.stringify(s.json), { status: s.status, headers: { ...cors, "Content-Type": "application/json" } });
});
