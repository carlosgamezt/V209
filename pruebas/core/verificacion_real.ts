// NEXA CORE · verificación en el entorno REAL de Supabase con CUENTAS DE PRUEBA (no con cuentas de personas reales). Se ejecuta en TU computadora; no imprime tokens ni claves.
// Uso:  SUPABASE_URL=https://<proyecto>.supabase.co SUPABASE_ANON_KEY=<clave anon> A_EMAIL=.. A_PASS=.. B_EMAIL=.. B_PASS=.. EMPRESA_A=<uuid> EMPRESA_B=<uuid> deno run -A pruebas/core/verificacion_real.ts
// Requiere: esquema «api» expuesto en la Data API y los datos de prueba de supabase/propuestas/core/datos_de_prueba.sql (A pertenece solo a EMPRESA_A; B solo a EMPRESA_B).
const e = (k: string) => Deno.env.get(k) ?? (() => { console.log("Falta la variable " + k); Deno.exit(2); })();
const URL_ = e("SUPABASE_URL").replace(/\/$/, ""), ANON = e("SUPABASE_ANON_KEY"), EA = e("EMPRESA_A"), EB = e("EMPRESA_B");
let fallos = 0, n = 0; const ok = (c: unknown, m: string) => { n++; if (!c) { fallos++; console.log("FALLO " + m); } else console.log("OK    " + m); };
const rpc = (fn: string, body: unknown, token?: string, perfil = "api") => fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: ANON, authorization: "Bearer " + (token ?? ANON), "content-type": "application/json", "content-profile": perfil }, body: JSON.stringify(body) });
const entrar = async (mail: string, pass: string) => { const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email: mail, password: pass }) }); const j = await r.json(); return r.ok ? j.access_token as string : null; };
const txt = async (r: Response) => await r.text();

// 1. anónimo
let r = await rpc("mi_contexto", {}); ok(r.status === 401 || r.status === 403, `anónimo: api.mi_contexto rechazado (HTTP ${r.status})`);
r = await rpc("mi_contexto", {}, undefined, "core"); ok(r.status >= 400 && r.status !== 200, `anónimo: el esquema interno «core» no está expuesto (HTTP ${r.status})`);
r = await fetch(`${URL_}/rest/v1/empresas`, { headers: { apikey: ANON, authorization: "Bearer " + ANON, "accept-profile": "core" } }); ok(r.status >= 400, `anónimo: no lee tablas de «core» (HTTP ${r.status})`);
// 2. cuentas de prueba con JWT real
const ta = await entrar(e("A_EMAIL"), e("A_PASS")), tb = await entrar(e("B_EMAIL"), e("B_PASS")); ok(ta && tb, "las dos cuentas de prueba inician sesión");
if (!ta || !tb) { console.log("No se puede continuar sin las cuentas"); Deno.exit(1); }
r = await rpc("mi_contexto", {}, ta); let j = await r.json(); ok(r.status === 200 && Array.isArray(j.empresas) && j.empresas.length === 1 && j.empresas[0].id === EA, "A (JWT real): ve únicamente su empresa");
r = await rpc("mi_contexto", {}, tb); j = await r.json(); ok(r.status === 200 && j.empresas.length === 1 && j.empresas[0].id === EB, "B (JWT real): ve únicamente su empresa");
// 3. aislamiento multiempresa y permisos reales
r = await rpc("permisos", { p_empresa: EB, p_modulo: "core" }, ta); j = await r.json(); ok(r.status === 200 && Array.isArray(j) && j.length === 0, "A no obtiene permisos en la empresa de B");
r = await rpc("verificar_acceso", { p_empresa: EB, p_modulo: "core", p_permiso: "empresa.ver" }, ta); j = await r.json(); ok(r.status === 200 && j.permitido === false, "A no puede verificar acceso en la empresa de B");
r = await rpc("permisos", { p_empresa: EA, p_modulo: "core" }, ta); j = await r.json(); ok(r.status === 200 && j.includes("empresa.ver"), "A sí tiene sus permisos en su empresa");
r = await rpc("pla_empresas_listar", {}, ta); ok(r.status >= 400, `A (no plataforma) no usa la API de plataforma (HTTP ${r.status})`);
r = await rpc("ctx", {}, ta, "core"); ok(r.status >= 400, `A no ejecuta funciones internas (HTTP ${r.status})`);
r = await rpc("aprov_tomar", { p_modulo: "core" }, ta, "core_sys"); ok(r.status >= 400, `A no ejecuta funciones de módulos (HTTP ${r.status})`);
// 4. JWT alterado y revocación inmediata de sesión
r = await rpc("mi_contexto", {}, ta.slice(0, -4) + "AAAA"); ok(r.status === 401, `JWT alterado: rechazado (HTTP ${r.status})`);
r = await fetch(`${URL_}/auth/v1/logout`, { method: "POST", headers: { apikey: ANON, authorization: "Bearer " + tb } }); ok(r.status < 300, "B cierra sesión en Supabase Auth");
r = await rpc("mi_contexto", {}, tb); const t = await txt(r); ok(r.status >= 400 && t.includes("CORE_SESION_NO_VIVA"), "tras cerrar sesión, el JWT de B ya no sirve en CORE aunque no haya vencido (revocación inmediata)");
console.log(`\n${fallos ? "VERIFICACION REAL: " + fallos + " FALLOS de " + n : "VERIFICACION REAL OK (" + n + " comprobaciones)"}`); Deno.exit(fallos ? 1 : 0);
