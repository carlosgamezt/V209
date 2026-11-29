// Simulador LOCAL de Supabase (GoTrue + PostgREST + pasarela core-modulos) sobre un PostgreSQL REAL con CORE instalado: sirve para probar pruebas/core/validacion_real.ts sin tocar ningún proyecto real.
// Imita: login por contraseña, JWT firmados (HMAC) con aal/session_id, cierre de sesión, MFA TOTP (inscribir/retar/verificar/retirar), PostgREST (perfiles de esquema, roles anon/authenticated, errores 401/403/406) y la pasarela real de CORE.
import postgres from "npm:postgres@3.4.5";
import { crearManejadorHttp } from "../../supabase/functions/core-modulos/app.ts";
import { crearDb } from "../../supabase/functions/core-modulos/db.ts";
const enc = new TextEncoder(), SECRETO = "secreto-falso-de-pruebas";
const b64u = (b: Uint8Array | string) => btoa(typeof b === "string" ? b : String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hmac = async (t: string) => b64u(new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", enc.encode(SECRETO), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), enc.encode(t))));
async function firmar(c: Record<string, unknown>) { const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify(c)); return `${h}.${p}.${await hmac(h + "." + p)}`; }
async function leer(t: string): Promise<Record<string, any> | null> { const [h, p, s] = t.split("."); if (!h || !p || !s || s !== await hmac(h + "." + p)) return null; try { const c = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/"))); return c.exp > Date.now() / 1000 ? c : null; } catch { return null; } }
const A32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32dec(s: string) { let bits = ""; for (const ch of s) bits += A32.indexOf(ch).toString(2).padStart(5, "0"); const b = new Uint8Array(Math.floor(bits.length / 8)); for (let i = 0; i < b.length; i++) b[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2); return b; }
async function totp(secret: string, desfase: number) { const k = await crypto.subtle.importKey("raw", b32dec(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]); const buf = new ArrayBuffer(8); new DataView(buf).setBigUint64(0, BigInt(Math.floor(Date.now() / 30000) + desfase)); const h = new Uint8Array(await crypto.subtle.sign("HMAC", k, buf)); const o = h[19] & 15; return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000).padStart(6, "0"); }
export const ANON = "anon-fake-publishable-key";
export async function arrancar(cfg: { host: string; port: number; user: string; database: string }) {
  const sql = postgres({ host: cfg.host, port: cfg.port, user: cfg.user, database: cfg.database, max: 6, prepare: false, onnotice: () => {} }) as any;
  const factores = new Map<string, { user: string; secret: string; verificado: boolean }>();
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "access-control-expose-headers": "*" };
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...CORS } });
  const gw = crearManejadorHttp(crearDb(sql));
  const tokenDe = async (u: { id: string; email: string }, sid: string, aal: string) => firmar({ sub: u.id, email: u.email, role: "authenticated", aal, session_id: sid, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 });
  const srv = Deno.serve({ port: 0, onListen: () => {} }, async (req) => {
    const u = new URL(req.url), p = u.pathname;
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (p === "/functions/v1/core-modulos") return gw(req);
    const auth = (req.headers.get("authorization") ?? "").replace("Bearer ", ""), cuerpo = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    if (p === "/auth/v1/token") {
      const [us] = await sql`select id, email, encrypted_password from auth.users where lower(email) = lower(${cuerpo.email ?? ""})`;
      if (!us || us.encrypted_password !== "h:" + cuerpo.password) return json({ error: "invalid_grant" }, 400);
      const [s] = await sql`insert into auth.sessions (user_id, aal) values (${us.id}, 'aal1'::auth.aal_level) returning id`;
      return json({ access_token: await tokenDe(us, s.id, "aal1"), refresh_token: "r-" + s.id, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: us.id, email: us.email, aud: "authenticated" } });
    }
    const cl = auth === ANON ? { role: "anon" } : await leer(auth);
    if (p.startsWith("/auth/v1/")) {
      if (!cl || cl.role !== "authenticated") return json({ message: "JWT invalid" }, 401);
      if (p === "/auth/v1/user" && req.method === "GET") { const fs = await sql`select id, factor_type, status, friendly_name from auth.mfa_factors where user_id = ${cl.sub}`; return json({ id: cl.sub, email: cl.email, aud: "authenticated", factors: fs.map((x: any) => ({ id: x.id, factor_type: x.factor_type, status: x.status, friendly_name: x.friendly_name })) }); }
      if (p === "/auth/v1/logout") { await sql`delete from auth.sessions where id = ${cl.session_id}`; return new Response(null, { status: 204 }); }
      if (p === "/auth/v1/factors" && req.method === "POST") { const sec = Array.from(crypto.getRandomValues(new Uint8Array(20)), (x) => A32[x % 32]).join(""), id = crypto.randomUUID(); factores.set(id, { user: cl.sub, secret: sec, verificado: false }); await sql`insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status) values (${id}, ${cl.sub}, ${cuerpo.friendly_name}, 'totp', 'unverified')`; return json({ id, type: "totp", totp: { secret: sec, uri: "otpauth://totp/x?secret=" + sec, qr_code: "data:image/svg+xml;utf-8,<svg/>" } }); }
      const m = p.match(/^\/auth\/v1\/factors\/([0-9a-f-]{36})(\/challenge|\/verify)?$/); const f = m ? factores.get(m[1]) : undefined;
      if (m && !f) return json({ message: "factor no encontrado" }, 404);
      if (m && f && f.user !== cl.sub) return json({ message: "no autorizado" }, 403);
      if (m && m[2] === "/challenge") return json({ id: "ch-" + crypto.randomUUID() });
      if (m && m[2] === "/verify") { const ok = [-1, 0, 1].some(async () => false); const codigos = await Promise.all([-1, 0, 1].map((d) => totp(f!.secret, d))); if (!codigos.includes(cuerpo.code)) return json({ message: "Invalid TOTP code entered" }, 422); f!.verificado = true; await sql`update auth.mfa_factors set status = 'verified' where id = ${m[1]}`; await sql`update auth.sessions set aal = 'aal2'::auth.aal_level where id = ${cl.session_id}`; void ok; return json({ access_token: await tokenDe({ id: cl.sub, email: cl.email }, cl.session_id, "aal2"), refresh_token: "r-" + cl.session_id, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: cl.sub, email: cl.email, aud: "authenticated" } }); }
      if (m && req.method === "DELETE") { if (cl.aal !== "aal2") return json({ message: "AAL2 required" }, 422); factores.delete(m[1]); await sql`delete from auth.mfa_factors where id = ${m[1]}`; return json({ id: m[1] }); }
      return json({ message: "no implementado" }, 404);
    }
    if (p.startsWith("/rest/v1/")) {
      if (!cl) return json({ message: "JWT invalid", code: "PGRST301" }, 401);
      const perfil = req.headers.get("content-profile") ?? req.headers.get("accept-profile") ?? "public";
      if (!["api", "public", "graphql_public"].includes(perfil)) return json({ code: "PGRST106", message: "Invalid schema: " + perfil }, 406);
      if (p.startsWith("/rest/v1/rpc/")) {
        const fn = p.split("/").pop()!, ks = Object.keys(cuerpo);
        if (!/^[a-z_]+$/.test(fn)) return json({ message: "no" }, 404);
        const args = ks.map((k) => cuerpo[k] === undefined ? null : cuerpo[k]);   // postgres.js serializa según el tipo del parámetro (jsonb, uuid, boolean…)
        const consulta = `select ${perfil}.${fn}(${ks.map((k, i) => `${k.replace(/[^a-z_]/g, "")} => $${i + 1}`).join(", ")}) as r`;
        try {
          const res = await sql.begin(async (t: any) => {
            await t`select set_config('request.jwt.claims', ${JSON.stringify(cl)}, true), set_config('request.jwt.claim.sub', ${cl.sub ?? ""}, true)`;
            await t.unsafe(`set local role ${cl.role === "anon" ? "anon" : "authenticated"}`);
            return await t.unsafe(consulta, args as never[]);
          });
          const r = res[0]?.r; return json(r === "" || r === undefined ? null : r);
        } catch (e: any) {
          if (e.code === "42501") return json({ code: "42501", message: e.message }, cl.role === "anon" ? 401 : 403);
          if (e.code === "42883") return json({ code: "PGRST202", message: "función no encontrada" }, 404);
          return json({ code: e.code, message: e.message }, 400);
        }
      }
      return json(cl.role === "authenticated" || cl.role === "anon" ? [] : { message: "no" }, 200);
    }
    return json({ message: "no existe" }, 404);
  });
  return { url: `http://127.0.0.1:${srv.addr.port}`, sql, cerrar: async () => { await srv.shutdown(); await sql.end(); } };
}
