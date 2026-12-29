// NEXA Hotel · Edge Function «hotel-fel-programada» (verify_jwt = false; v663, H26): la despierta SOLO la tarea pg_cron «hotel-fel-programada» cuando hay facturas programadas listas.
// Autenticación: cabecera x-cron-secret comprobada en la base (public.nexa_cron_check, igual que recordatorios-de-nexa); la función no lee ni registra el secreto.
// Certifica con el mismo código y los mismos secretos de hotel-fel (Digifact TEST y WhatsApp «Nexa FEL»); quién certifica y qué lo decide PostgreSQL (hot.fel_programada_contexto).
// v727/v729: el PDF que manda por WhatsApp sale con el «Formato de factura» y el logotipo de la empresa (hotel-fel/handler.ts).
// v731: el hospedaje se certifica con IVA y TURISMO HOSPEDAJE (hotel-fel/turismo.ts).
import postgres from "npm:postgres@3.4.5";
import type { Deps } from "../hotel-fel/handler.ts";
import { canalDesdeEntorno, type Canal } from "../hotel-fel/entorno.ts";
import { whatsappDesdeEntorno, type Whatsapp } from "../hotel-fel/whatsapp.ts";
import { correrProgramadas } from "../hotel-fel/programada.ts";

const env = (n: string) => Deno.env.get(n) ?? undefined;
const sql = postgres(env("SUPABASE_DB_URL") ?? "", { max: 2, idle_timeout: 60, prepare: false });
let canal: Promise<Canal | { motivo: string }> | null = null;
let wa: Whatsapp | { motivo: string } | null = null;
const deps: Deps = {
  async contexto() { throw new Error("HOTEL_FEL: sin sesión"); },
  filas: (q, p) => sql.unsafe(q, (p ?? []) as postgres.ParameterOrJSON<never>[]) as never,
  canal: () => (canal ??= canalDesdeEntorno(env)),
  whatsapp: () => (wa ??= whatsappDesdeEntorno(env)),
  // sin enSegundoPlano: el WhatsApp se espera aquí (no hay nadie esperando la respuesta)
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false }, 405);
  const h = req.headers.get("x-cron-secret") ?? "";
  if (!h || h.length > 200) return json({ ok: false, error: "No autorizado" }, 401);
  try { const r = await sql.unsafe("select public.nexa_cron_check($1::text) as ok", [h]); if (r[0]?.ok !== true) return json({ ok: false, error: "No autorizado" }, 401); }
  catch { return json({ ok: false, error: "No autorizado" }, 401); }
  try { return json({ ok: true, ...(await correrProgramadas(deps)) }); }
  catch (_) { return json({ ok: false, error: "No se pudo completar." }, 500); }
});
