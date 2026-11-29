// NEXA CORE · inscribir el segundo factor (TOTP) de una cuenta en Supabase Auth, para que sus sesiones puedan llegar a aal2 (obligatorio en operaciones de plataforma).
// Se ejecuta EN TU COMPUTADORA; tus credenciales nunca salen de ahí ni se imprimen. El secreto del TOTP se muestra UNA vez en tu terminal para que lo registres en tu app autenticadora.
// Uso:  EMAIL=<tu correo> PASS=<tu contraseña> deno run -A core/herramientas/inscribir_totp.ts      (URL y clave pública se leen de nexa/config.js)
const cfg = await Deno.readTextFile(new URL("../../nexa/config.js", import.meta.url));
const URL_ = Deno.env.get("SUPABASE_URL") ?? cfg.match(/url:\s*'(https:\/\/[a-z0-9]+\.supabase\.co)'/)![1], KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? cfg.match(/key:\s*'([^']+)'/)![1];
const EMAIL = Deno.env.get("EMAIL"), PASS = Deno.env.get("PASS"); if (!EMAIL || !PASS) { console.log("Faltan EMAIL y PASS"); Deno.exit(2); }
const leer = async (msg: string) => { const p = prompt(msg); if (p !== null) return p.trim(); const b = new Uint8Array(64); const n = await Deno.stdin.read(b); return new TextDecoder().decode(b.subarray(0, n ?? 0)).trim(); };
const h = (t?: string) => ({ apikey: KEY, authorization: "Bearer " + (t ?? KEY), "content-type": "application/json" });
let r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: h(), body: JSON.stringify({ email: EMAIL, password: PASS }) });
if (!r.ok) { console.log("No se pudo iniciar sesión (HTTP " + r.status + ")"); Deno.exit(1); }
const tok = (await r.json()).access_token as string;
r = await fetch(`${URL_}/auth/v1/factors`, { headers: h(tok) }); const fs = r.ok ? await r.json() : [];
const hechos = (Array.isArray(fs) ? fs : fs.all ?? []).filter((f: any) => f.factor_type === "totp" && f.status === "verified");
if (hechos.length) { console.log("Esta cuenta ya tiene un TOTP verificado: no se inscribe otro."); Deno.exit(0); }
r = await fetch(`${URL_}/auth/v1/factors`, { method: "POST", headers: h(tok), body: JSON.stringify({ factor_type: "totp", friendly_name: "NEXA CORE" }) });
if (!r.ok) { console.log("No se pudo iniciar la inscripción (HTTP " + r.status + ")"); Deno.exit(1); }
const f = await r.json(); console.log("\nRegistra este secreto en tu app autenticadora (Google Authenticator, Authy, 1Password…):\n  Secreto : " + f.totp.secret + "\n  URI     : " + f.totp.uri + "\n");
const code = await leer("Escribe el código de 6 dígitos que muestra la app:");
r = await fetch(`${URL_}/auth/v1/factors/${f.id}/challenge`, { method: "POST", headers: h(tok) }); const ch = await r.json();
r = await fetch(`${URL_}/auth/v1/factors/${f.id}/verify`, { method: "POST", headers: h(tok), body: JSON.stringify({ challenge_id: ch.id, code }) });
console.log(r.ok ? "Listo: segundo factor verificado. Tus próximas sesiones podrán llegar a aal2." : "Código incorrecto (HTTP " + r.status + "). Vuelve a ejecutar el programa."); Deno.exit(r.ok ? 0 : 1);
