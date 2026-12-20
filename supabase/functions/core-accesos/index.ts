// NEXA CORE · Edge Function «core-accesos» (verify_jwt = true). Ver handler.ts. Secretos automáticos de Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL. NUNCA se imprimen.
import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.5";
import { manejar, type Deps } from "./handler.ts";

const env = (n: string) => Deno.env.get(n) ?? "";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const admin = createClient(env("SUPABASE_URL"), env("SB_SECRET") || env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const sql = postgres(env("SUPABASE_DB_URL"), { max: 2, idle_timeout: 20, prepare: false });
const comoQuien = (jwt: string) => createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { auth: { persistSession: false }, global: { headers: { Authorization: "Bearer " + jwt } } });

const deps: Deps = {
  async validar(jwt, empresa, roles) { const { data, error } = await comoQuien(jwt).schema("api").rpc("pla_acceso_validar", { p_empresa: empresa, p_roles: roles }); if (error) throw new Error(error.message); return String(data); },
  async usuarioDe(jwt) { const { data, error } = await admin.auth.getUser(jwt); return error || !data?.user ? null : { id: data.user.id }; },
  async buscar(correo) { const r = await sql`select core.usuario_por_correo(${correo}) as c`; return r[0]?.c ?? null; },
  async crearCuenta(correo, clave, nombre) { const { data, error } = await admin.auth.admin.createUser({ email: correo, password: clave, email_confirm: true, user_metadata: { nombre } }); if (error || !data?.user) throw new Error(error?.message || "sin cuenta"); return data.user.id; },
  async borrarCuenta(id) { await admin.auth.admin.deleteUser(id); },
  async otorgar(actor, empresa, user, roles, nueva) { await sql`select core.acceso_otorgar(${actor}::uuid, ${empresa}::uuid, ${user}::uuid, ${sql.json(roles as unknown as postgres.JSONValue)}::jsonb, ${nueva})`; },
  async restablecer(actor, empresa, user) { await sql`select core.acceso_restablecer(${actor}::uuid, ${empresa}::uuid, ${user}::uuid)`; },
  async prefijoOcupado(usuario, empresa) { const r = await sql`select core.prefijo_de(${usuario}) as p, core.prefijo_ocupado(core.prefijo_de(${usuario}), ${empresa}::uuid) as o`; return r[0]?.o ? String(r[0].p) : null; },
  async ponerClave(id, clave) { const { error } = await admin.auth.admin.updateUserById(id, { password: clave }); if (error) throw new Error("No se pudo guardar la contraseña."); },
  async claveCambiada(id) { await sql`select core.clave_cambiada(${id}::uuid)`; },
  async validarGerente(jwt, empresa, roles) { const { data, error } = await comoQuien(jwt).schema("api").rpc("gerente_acceso_validar", { p_empresa: empresa, p_roles: roles }); if (error) throw new Error(error.message); return String(data); },
  async otorgarGerente(actor, empresa, user, roles) { await sql`select core.gerente_otorgar(${actor}::uuid, ${empresa}::uuid, ${user}::uuid, ${sql.json(roles as unknown as postgres.JSONValue)}::jsonb)`; },
  async restablecerGerente(actor, empresa, user) { await sql`select core.gerente_restablecer(${actor}::uuid, ${empresa}::uuid, ${user}::uuid)`; },
  azar: (n) => crypto.getRandomValues(new Uint32Array(n)),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response(JSON.stringify({ ok: false, error: "Método no permitido." }), { status: 405, headers: { ...CORS, "Content-Type": "application/json" } });
  let s; try { s = await manejar(req.headers.get("Authorization"), await req.text(), deps); } catch (_) { s = { status: 500, json: { ok: false, error: "No se pudo completar. Intenta de nuevo." } }; }
  return new Response(JSON.stringify(s.json), { status: s.status, headers: { ...CORS, "Content-Type": "application/json" } });
});
