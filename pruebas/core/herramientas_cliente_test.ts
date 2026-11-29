// Prueba de los programas que ejecuta el usuario (inscribir_totp, verificar_admin_maestro, verificacion_real) contra un GoTrue/PostgREST FALSO que imita las respuestas reales. Sin red ni credenciales.
let fallos = 0; const ok = (c: unknown, m: string) => { if (!c) { fallos++; console.log("FALLO " + m); } else console.log("OK    " + m); };
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (c: Record<string, unknown>) => `${b64({ alg: "HS256" })}.${b64(c)}.firmafalsa`;
const claims = (t: string) => { try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return null; } };
const EA = "11111111-1111-1111-1111-111111111111", EB = "22222222-2222-2222-2222-222222222222";
const cuentas: Record<string, { pass: string; id: string; admin?: boolean; empresa?: string; totp?: boolean }> = {
  "admin@x.co": { pass: "pw-admin", id: "u-admin", admin: true }, "core.prueba.a@example.com": { pass: "pw-a", id: "u-a", empresa: EA }, "core.prueba.b@example.com": { pass: "pw-b", id: "u-b", empresa: EB } };
const sesiones = new Set<string>(); const KEY = "clave-publica-falsa";
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const srv = Deno.serve({ port: 0, onListen: () => {} }, async (req) => {
  const u = new URL(req.url), p = u.pathname, auth = (req.headers.get("authorization") ?? "").replace("Bearer ", ""), body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  if (p === "/auth/v1/token") { const c = cuentas[body.email]; if (!c || c.pass !== body.password) return json({ error: "invalid" }, 400); const sid = crypto.randomUUID(); sesiones.add(sid); return json({ access_token: jwt({ sub: c.id, email: body.email, aal: "aal1", session_id: sid, role: "authenticated" }) }); }
  const cl = claims(auth);
  if (p === "/auth/v1/logout") { if (cl) sesiones.delete(cl.session_id); return new Response(null, { status: 204 }); }
  if (p === "/auth/v1/factors" && req.method === "GET") { const c = Object.values(cuentas).find((x) => x.id === cl?.sub); return json(c?.totp ? [{ id: "f1", factor_type: "totp", status: "verified" }] : []); }
  if (p === "/auth/v1/factors" && req.method === "POST") return json({ id: "f1", totp: { secret: "SECRETOFALSO", uri: "otpauth://totp/x?secret=SECRETOFALSO" } });
  if (p === "/auth/v1/factors/f1/challenge") return json({ id: "ch1" });
  if (p === "/auth/v1/factors/f1/verify") { if (body.code !== "123456") return json({ error: "bad" }, 422); const c = Object.values(cuentas).find((x) => x.id === cl?.sub)!; c.totp = true; return json({ access_token: jwt({ ...cl, aal: "aal2" }) }); }
  if (p.startsWith("/rest/v1/rpc/")) {
    const perfil = req.headers.get("content-profile"); if (perfil !== "api") return json({ code: "PGRST106" }, 406);
    if (!cl || cl.role !== "authenticated") return json({ code: "42501", message: "permission denied" }, 401);
    if (auth.endsWith("AAAA")) return json({ message: "JWT" }, 401);
    if (!sesiones.has(cl.session_id)) return json({ message: "CORE_SESION_NO_VIVA" }, 400);
    const c = Object.values(cuentas).find((x) => x.id === cl.sub)!; const fn = p.split("/").pop();
    if (fn === "mi_contexto") return json({ plataforma: !!c.admin, empresas: c.empresa ? [{ id: c.empresa }] : [] });
    if (fn === "pla_empresas_listar" || fn === "pla_auditoria_listar") { if (!c.admin) return json({ message: "CORE_PLATAFORMA_REQUERIDA" }, 400); if (cl.aal !== "aal2") return json({ message: "CORE_MFA_REQUERIDA" }, 400); return json([]); }
    if (fn === "permisos") return json(body.p_empresa === c.empresa ? ["empresa.ver", "miembros.ver"] : []);
    if (fn === "verificar_acceso") return json({ permitido: body.p_empresa === c.empresa });
    return json({ message: "no existe" }, 404);
  }
  return json({ code: "PGRST106" }, 406);
});
const base = `http://127.0.0.1:${srv.addr.port}`;
async function correr(script: string, env: Record<string, string>, entrada = "") {
  const p = new Deno.Command("deno", { args: ["run", "-A", script], env: { SUPABASE_URL: base, SUPABASE_ANON_KEY: KEY, ...env }, stdin: "piped", stdout: "piped", stderr: "piped" }).spawn();
  const w = p.stdin.getWriter(); await w.write(new TextEncoder().encode(entrada)); await w.close();
  const o = await p.output(); return { code: o.code, out: new TextDecoder().decode(o.stdout) + new TextDecoder().decode(o.stderr) };
}
let r = await correr("core/herramientas/inscribir_totp.ts", { EMAIL: "admin@x.co", PASS: "pw-admin" }, "123456\n");
if (r.code !== 0) console.log(r.out);
ok(r.code === 0 && r.out.includes("SECRETOFALSO") && r.out.includes("segundo factor verificado") && !r.out.includes("pw-admin") && !r.out.includes("eyJ"), "inscribir_totp: inscribe el factor, muestra el secreto una vez y no imprime contraseña ni tokens");
r = await correr("core/herramientas/inscribir_totp.ts", { EMAIL: "admin@x.co", PASS: "mala" }); ok(r.code === 1 && !r.out.includes("mala"), "inscribir_totp: contraseña incorrecta se informa sin imprimirla");
r = await correr("core/herramientas/verificar_admin_maestro.ts", { EMAIL: "admin@x.co", PASS: "pw-admin" }, "123456\n"); ok(r.code === 0 && r.out.includes("ADMIN MAESTRO OK") && !r.out.includes("pw-admin"), "verificar_admin_maestro: aal1 se niega, aal2 funciona, cerrar sesión corta (flujo completo)");
if (r.code !== 0) console.log(r.out);
r = await correr("core/herramientas/verificar_admin_maestro.ts", { EMAIL: "admin@x.co", PASS: "pw-admin" }, "000000\n"); ok(r.code !== 0 && r.out.includes("FALLO"), "verificar_admin_maestro: un código TOTP incorrecto se reporta como fallo");
r = await correr("pruebas/core/verificacion_real.ts", { A_PASS: "pw-a", B_PASS: "pw-b", EMPRESA_A: EA, EMPRESA_B: EB }); ok(r.code === 0 && r.out.includes("VERIFICACION REAL OK"), "verificacion_real: aislamiento entre dos cuentas, JWT alterado y cierre de sesión (flujo completo)");
if (r.code !== 0) console.log(r.out);
r = await correr("pruebas/core/verificacion_real.ts", { A_PASS: "pw-a", B_PASS: "pw-b", EMPRESA_A: EB, EMPRESA_B: EA }); ok(r.code !== 0 && r.out.includes("FALLO"), "verificacion_real: detecta empresas que no corresponden a las cuentas");
await srv.shutdown(); console.log(fallos ? "HERRAMIENTAS CLIENTE FALLO " + fallos : "HERRAMIENTAS CLIENTE OK"); Deno.exit(fallos ? 1 : 0);
