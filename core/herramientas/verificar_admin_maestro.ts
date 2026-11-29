// NEXA CORE · verificación REAL del administrador maestro (tras registrarlo y haber inscrito su TOTP). En TU computadora; no imprime tokens ni credenciales.
// Comprueba con JWT reales: (1) sin segundo factor la plataforma se niega (CORE_MFA_REQUERIDA); (2) con aal2 funciona; (3) cerrar sesión corta el acceso al instante.
// Uso:  EMAIL=<correo> PASS=<contraseña> deno run -A core/herramientas/verificar_admin_maestro.ts      (te pedirá el código TOTP actual)
const cfg = await Deno.readTextFile(new URL("../../nexa/config.js", import.meta.url));
const URL_ = Deno.env.get("SUPABASE_URL") ?? cfg.match(/url:\s*'(https:\/\/[a-z0-9]+\.supabase\.co)'/)![1], KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? cfg.match(/key:\s*'([^']+)'/)![1];
const EMAIL = Deno.env.get("EMAIL"), PASS = Deno.env.get("PASS"); if (!EMAIL || !PASS) { console.log("Faltan EMAIL y PASS"); Deno.exit(2); }
let fallos = 0, n = 0; const ok = (c: unknown, m: string) => { n++; if (!c) { fallos++; console.log("FALLO " + m); } else console.log("OK    " + m); };
const leer = async (msg: string) => { const p = prompt(msg); if (p !== null) return p.trim(); const b = new Uint8Array(64); const n = await Deno.stdin.read(b); return new TextDecoder().decode(b.subarray(0, n ?? 0)).trim(); };
const h = (t?: string) => ({ apikey: KEY, authorization: "Bearer " + (t ?? KEY), "content-type": "application/json" });
const rpc = (fn: string, body: unknown, t: string) => fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { ...h(t), "content-profile": "api" }, body: JSON.stringify(body) });
let r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: h(), body: JSON.stringify({ email: EMAIL, password: PASS }) });
if (!r.ok) { console.log("No se pudo iniciar sesión (HTTP " + r.status + ")"); Deno.exit(1); }
const t1 = (await r.json()).access_token as string;
const claims = JSON.parse(atob(t1.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
ok(claims.aal === "aal1" && typeof claims.session_id === "string", "el JWT real trae las reclamaciones «aal» y «session_id» que CORE necesita");
r = await rpc("pla_empresas_listar", {}, t1); let t = await r.text(); ok(r.status >= 400 && t.includes("CORE_MFA_REQUERIDA"), "sin segundo factor (aal1): la plataforma se niega (CORE_MFA_REQUERIDA)");
r = await rpc("mi_contexto", {}, t1); let j = await r.json(); ok(r.status === 200 && j.plataforma === true, "mi_contexto reconoce a la persona como administrador de plataforma");
r = await fetch(`${URL_}/auth/v1/factors`, { headers: h(t1) }); const fs = await r.json(); const fac = (Array.isArray(fs) ? fs : fs.all ?? []).find((f: any) => f.factor_type === "totp" && f.status === "verified");
if (!fac) { console.log("Esta cuenta no tiene TOTP verificado: ejecuta antes inscribir_totp.ts"); Deno.exit(1); }
const code = await leer("Código TOTP actual de 6 dígitos:");
r = await fetch(`${URL_}/auth/v1/factors/${fac.id}/challenge`, { method: "POST", headers: h(t1) }); const ch = await r.json();
r = await fetch(`${URL_}/auth/v1/factors/${fac.id}/verify`, { method: "POST", headers: h(t1), body: JSON.stringify({ challenge_id: ch.id, code }) }); const v = await r.json(); ok(r.ok && v.access_token, "el segundo factor se verifica y Supabase entrega una sesión aal2");
const t2 = v.access_token as string; ok(JSON.parse(atob(t2.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal === "aal2", "el nuevo JWT trae aal2");
r = await rpc("pla_empresas_listar", {}, t2); j = await r.json(); ok(r.status === 200 && Array.isArray(j), "con aal2: la API de plataforma responde (lista de empresas, solo se cuenta)");
r = await rpc("pla_auditoria_listar", { p_limite: 5 }, t2); ok(r.status === 200, "con aal2: la auditoría de plataforma es legible");
r = await fetch(`${URL_}/auth/v1/logout`, { method: "POST", headers: h(t2) }); ok(r.status < 300, "cierre de sesión en Supabase Auth");
r = await rpc("pla_empresas_listar", {}, t2); t = await r.text(); ok(r.status >= 400 && t.includes("CORE_SESION_NO_VIVA"), "tras cerrar sesión, el JWT aal2 ya no sirve en CORE aunque no haya vencido");
console.log("\n" + (fallos ? "ADMIN MAESTRO: " + fallos + " FALLOS de " + n : "ADMIN MAESTRO OK (" + n + " comprobaciones)")); Deno.exit(fallos ? 1 : 0);
