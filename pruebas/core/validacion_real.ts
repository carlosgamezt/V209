// NEXA CORE · VALIDACIÓN DEFINITIVA con HTTP y JWT reales contra un proyecto de Supabase (o contra el simulador local de pruebas/core/supabase_falso.ts).
// Cuentas y datos TEMPORALES (el flujo de GitHub los crea y los retira). No imprime contraseñas, tokens ni claves. Salida: OK/FALLO por comprobación y un resumen.
// Variables: A_PASS, B_PASS, ADM_PASS, C_PASS (cuentas core.prueba.{a,b,adm,c}@example.com); SUPABASE_URL y SUPABASE_ANON_KEY (por omisión se leen de nexa/config.js).
import { ClienteCore, crearDesafio, generarClavesModulo } from "../../core/sdk/core-modulo-sdk.ts";
const cfg = await Deno.readTextFile(new URL("../../nexa/config.js", import.meta.url));
const URL_ = (Deno.env.get("SUPABASE_URL") ?? cfg.match(/url:\s*'(https:\/\/[a-z0-9]+\.supabase\.co)'/)![1]).replace(/\/$/, ""), ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? cfg.match(/key:\s*'([^']+)'/)![1];
const env = (k: string) => Deno.env.get(k) ?? (() => { console.log("Falta la variable " + k); Deno.exit(2); })();
const PASS = { a: env("A_PASS"), b: env("B_PASS"), adm: env("ADM_PASS"), c: env("C_PASS") };
const MAIL = (k: string) => `core.prueba.${k}@example.com`; const MAIL_ = MAIL;
let fallos = 0, n = 0; const ok = (c: unknown, m: string) => { n++; if (!c) { fallos++; console.log("FALLO " + m); } else console.log("OK    " + m); };
const dbg = (r: { status: number; txt: string }) => { console.log("   ↳ HTTP", r.status, String(r.txt).slice(0, 220)); return false; };
const seccion = (t: string) => console.log("\n== " + t);
const dec = (t: string) => JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
const H = (t?: string) => ({ apikey: ANON, authorization: "Bearer " + (t ?? ANON), "content-type": "application/json" });
async function entrar(k: string, pass = (PASS as any)[k]) { const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: H(), body: JSON.stringify({ email: MAIL(k), password: pass }) }); const j = await r.json().catch(() => ({})); return { status: r.status, token: j.access_token as string | undefined, refresh: j.refresh_token as string | undefined }; }
async function rpc(fn: string, body: unknown, t?: string, perfil = "api") { const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { ...H(t), "content-profile": perfil }, body: JSON.stringify(body ?? {}) }); const txt = await r.text(); let j: any = null; try { j = JSON.parse(txt) } catch { /* texto */ } return { status: r.status, j, txt }; }
const motivo = (r: { txt: string }, frag: string) => r.txt.includes(frag);
// TOTP (RFC 6238) con el secreto base32 que entrega Supabase al inscribir el factor
function b32(s: string) { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = ""; for (const ch of s.replace(/=+$/, "").toUpperCase()) bits += A.indexOf(ch).toString(2).padStart(5, "0"); const b = new Uint8Array(Math.floor(bits.length / 8)); for (let i = 0; i < b.length; i++) b[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2); return b; }
async function totp(secret: string, desfase = 0) { const k = await crypto.subtle.importKey("raw", b32(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]); const c = Math.floor(Date.now() / 30000) + desfase; const buf = new ArrayBuffer(8); new DataView(buf).setBigUint64(0, BigInt(c)); const h = new Uint8Array(await crypto.subtle.sign("HMAC", k, buf)); const o = h[19] & 15; const v = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]; return String(v % 1000000).padStart(6, "0"); }

// ===== 1. Autenticación real =====
seccion("Autenticación real, JWT válidos, alterados y sesiones");
const A = await entrar("a"), B = await entrar("b"), C = await entrar("c"), ADM1 = await entrar("adm");
ok(A.token && B.token && C.token && ADM1.token, "las cuentas temporales inician sesión con contraseña (JWT reales)");
if (!A.token || !B.token || !C.token || !ADM1.token) { console.log("No se puede continuar sin las cuentas"); Deno.exit(1); }
ok((await entrar("a", "contraseña-incorrecta-" + crypto.randomUUID())).status >= 400, "una contraseña incorrecta se rechaza");
const cl = dec(A.token!); ok(cl.aal === "aal1" && typeof cl.session_id === "string" && cl.role === "authenticated" && cl.exp > Date.now() / 1000, "el JWT real trae aal1, session_id, rol authenticated y vencimiento futuro");
let r = await rpc("mi_contexto", {}, A.token); const EA = r.j?.empresas?.[0]?.id; ok(r.status === 200 && r.j.empresas.length === 1 && (r.j.empresas[0].roles ?? []).includes("core.propietario") && r.j.plataforma === false, "A (JWT válido): mi_contexto trae su única empresa y su rol de propietario");
r = await rpc("mi_contexto", {}, B.token); const EB = r.j?.empresas?.[0]?.id; ok(r.status === 200 && r.j.empresas.length === 1 && EB && EB !== EA, "B (JWT válido): su propia empresa, distinta de la de A");
r = await rpc("mi_contexto", {}, C.token); ok(r.status === 200 && r.j.empresas.length === 0, "C (sin empresas): contexto vacío");
const alt = A.token!.slice(0, -6) + (A.token!.slice(-6) === "AAAAAA" ? "BBBBBB" : "AAAAAA");
r = await rpc("mi_contexto", {}, alt); ok(r.status === 401, `JWT con la firma alterada: rechazado (HTTP ${r.status})`);
const [h, p] = A.token!.split("."), pe = { ...cl, exp: Math.floor(Date.now() / 1000) - 3600 }; const pj = btoa(JSON.stringify(pe)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
r = await rpc("mi_contexto", {}, `${h}.${pj}.${A.token!.split(".")[2]}`); ok(r.status === 401, `JWT con vencimiento en el pasado (payload alterado): rechazado (HTTP ${r.status})`);
r = await rpc("mi_contexto", {}, `${btoa('{"alg":"none","typ":"JWT"}').replace(/=+$/, "")}.${btoa(JSON.stringify({ ...cl, role: "service_role" })).replace(/=+$/, "")}.`); ok(r.status === 401, `JWT sin firma (alg none) que dice ser service_role: rechazado (HTTP ${r.status})`);
r = await rpc("mi_contexto", {}); ok(r.status === 401 || r.status === 403, `clave anónima sin sesión: rechazado (HTTP ${r.status})`);
// sesión revocada: una segunda sesión de A se cierra y su JWT (aún no vencido) deja de servir
const A2 = await entrar("a"); r = await rpc("mi_contexto", {}, A2.token); ok(r.status === 200, "segunda sesión de A válida");
let lo = await fetch(`${URL_}/auth/v1/logout?scope=local`, { method: "POST", headers: H(A2.token) }); ok(lo.status < 300, "A cierra esa sesión en Supabase Auth");
r = await rpc("mi_contexto", {}, A2.token); ok(r.status >= 400 && motivo(r, "CORE_SESION_NO_VIVA"), "sesión revocada: el JWT no vencido deja de servir en CORE al instante");
r = await rpc("mi_contexto", {}, A.token); ok(r.status === 200, "…y la otra sesión de A sigue válida (la revocación es por sesión)");

// ===== 2. Data API y privilegios =====
seccion("Seguridad de la Data API y de los esquemas internos");
for (const s of ["core", "core_sys", "core_rls"]) { const x = await fetch(`${URL_}/rest/v1/empresas?limit=1`, { headers: { ...H(A.token), "accept-profile": s } }); ok(x.status === 406 || x.status === 404, `esquema ${s} NO expuesto (HTTP ${x.status})`); }
for (const [s, f] of [["core", "ctx"], ["core_sys", "aprov_tomar"], ["core_rls", "empresas_con"]]) { r = await rpc(f, {}, A.token, s); ok(r.status === 406 || r.status === 404, `autenticado: ${s}.${f} inaccesible (HTTP ${r.status})`); }
for (const f of ["pla_resumen", "pla_usuarios_listar", "pla_seguridad", "pla_consumo"]) { r = await rpc(f, {}, A.token); ok(r.status >= 400 && motivo(r, "CORE_PLATAFORMA_REQUERIDA"), `A (no plataforma): api.${f} rechazado`); r = await rpc(f, {}); ok(r.status === 401 || r.status === 403, `anónimo: api.${f} rechazado`); }
{ const x = await fetch(`${URL_}/rest/v1/pa_docs?select=id&limit=1`, { headers: H(A.token) }); const t = await x.text(); ok(x.status < 400 && t.replace(/\s/g, "") === "[]", "NEXA intacta: una cuenta sin perfil de NEXA no ve ninguna fila de pa_docs (RLS)"); }
{ const x = await fetch(`${URL_}/rest/v1/pa_docs?select=id&limit=1`, { headers: H() }); const t = await x.text(); ok(x.status >= 400 || t.replace(/\s/g, "") === "[]", "anónimo: sin filas de pa_docs"); }

// ===== 3. Aislamiento entre empresas =====
seccion("Aislamiento entre empresas, roles y permisos");
r = await rpc("permisos", { p_empresa: EB, p_modulo: "core" }, A.token); ok(r.status === 200 && Array.isArray(r.j) && r.j.length === 0, "A no obtiene permisos en la empresa de B");
r = await rpc("verificar_acceso", { p_empresa: EB, p_modulo: "core", p_permiso: "empresa.ver" }, A.token); ok(r.status === 200 && r.j.permitido === false, "A no puede verificar acceso en la empresa de B");
r = await rpc("invitacion_crear", { p_empresa: EB, p_email: "x@example.com", p_roles: [] }, A.token); ok(r.status >= 400 && motivo(r, "CORE_SIN_PERMISO"), "A no puede invitar a personas a la empresa de B");
r = await rpc("config_leer", { p_empresa: EB, p_modulo: null, p_clave: "x" }, A.token); ok(r.status >= 400 && motivo(r, "CORE_SIN_PERMISO"), "A no lee la configuración de B");
r = await rpc("auditoria_listar", { p_empresa: EB }, A.token); ok(r.status >= 400, "A no lee la auditoría de B");
r = await rpc("permisos", { p_empresa: EA, p_modulo: "core" }, A.token); ok(r.status === 200 && r.j.includes("miembros.gestionar") && r.j.includes("modulos.gestionar"), "A tiene sus permisos de propietario en su empresa");
r = await rpc("permisos", { p_empresa: EA, p_modulo: "core" }, C.token); ok(r.status === 200 && r.j.length === 0, "C (sin membresía) no tiene permisos en la empresa de A");

// ===== 4. Administrador de plataforma: MFA real, aal1 vs aal2 =====
seccion("MFA real y administración de plataforma");
r = await rpc("pla_resumen", {}, ADM1.token); ok(r.status >= 400 && motivo(r, "CORE_MFA_REQUERIDA"), "el administrador maestro con sesión aal1 NO opera la plataforma (CORE_MFA_REQUERIDA)");
const fx = await fetch(`${URL_}/auth/v1/factors`, { method: "POST", headers: H(ADM1.token), body: JSON.stringify({ factor_type: "totp", friendly_name: "validacion-" + Date.now() }) }); const fj = await fx.json();
ok(fx.status < 300 && fj.id && fj.totp?.secret, "el administrador inscribe un factor TOTP (Supabase Auth real)");
let ch = await (await fetch(`${URL_}/auth/v1/factors/${fj.id}/challenge`, { method: "POST", headers: H(ADM1.token) })).json();
let vm = await fetch(`${URL_}/auth/v1/factors/${fj.id}/verify`, { method: "POST", headers: H(ADM1.token), body: JSON.stringify({ challenge_id: ch.id, code: "000000" }) }); ok(vm.status >= 400, "un código TOTP incorrecto se rechaza");
ch = await (await fetch(`${URL_}/auth/v1/factors/${fj.id}/challenge`, { method: "POST", headers: H(ADM1.token) })).json();
let vv = await fetch(`${URL_}/auth/v1/factors/${fj.id}/verify`, { method: "POST", headers: H(ADM1.token), body: JSON.stringify({ challenge_id: ch.id, code: await totp(fj.totp.secret) }) }); const vj = await vv.json(); const ADM = vj.access_token as string;
ok(vv.status < 300 && ADM && dec(ADM).aal === "aal2", "con el código correcto la sesión sube a aal2 y el JWT lo declara");
r = await rpc("pla_resumen", {}, ADM); ok(r.status === 200 && r.j.empresas.total >= 2, "con aal2 el administrador opera la plataforma: pla_resumen");
r = await rpc("mi_contexto", {}, ADM); ok(r.status === 200 && r.j.plataforma === true, "mi_contexto lo reconoce como administrador de plataforma");
for (const f of ["pla_usuarios_listar", "pla_planes_listar", "pla_suscripciones_listar", "pla_modulos_estado", "pla_aprovisionamientos_listar", "pla_seguridad", "pla_consumo", "pla_parametros_listar", "pla_roles_listar", "pla_permisos_listar", "pla_empresas_listar"]) { r = await rpc(f, {}, ADM); ok(r.status === 200 && r.j !== null, `panel: api.${f} responde con aal2`); }
r = await rpc("pla_empresa_ficha", { p_empresa: EA }, ADM); ok(r.status === 200 && r.j.miembros.activos === 1, "panel: ficha de empresa");
r = await rpc("pla_usuarios_listar", { p_buscar: MAIL("a") }, ADM); const UA = r.j?.[0]?.id; ok(r.status === 200 && r.j.length === 1 && UA, "panel: búsqueda de usuarios por correo");

// ===== 5. Roles, permisos y su revocación inmediata =====
seccion("Revocación de permisos (con el mismo JWT, sin volver a entrar)");
r = await rpc("pla_miembro_roles_asignar", { p_empresa: EA, p_user: UA, p_roles: [{ modulo: "core", codigo: "propietario" }] }, A.token); ok(r.status >= 400, "A no puede usar escrituras de plataforma");
r = await rpc("pla_miembro_roles_asignar", { p_empresa: EA, p_user: UA, p_roles: [{ modulo: "core", codigo: "propietario" }, { modulo: "core", codigo: "lector" }] }, ADM); ok(r.status < 300 || dbg(r), "el administrador cambia roles de una persona");
r = await rpc("permisos", { p_empresa: EA, p_modulo: "core" }, A.token); ok(r.j.includes("miembros.gestionar"), "A conserva lo que sus roles siguen concediendo");
r = await rpc("pla_miembro_estado", { p_empresa: EA, p_user: UA, p_estado: "suspendida" }, ADM); ok(r.status >= 400 && motivo(r, "CORE_ULTIMO_PROPIETARIO"), "no se puede suspender al último propietario");
r = await rpc("pla_invitar", { p_empresa: EA, p_email: MAIL("c"), p_roles: [{ modulo: "core", codigo: "lector" }] }, ADM); const INV = r.j; ok(r.status < 300 && INV, "el administrador invita a C a la empresa de A");
r = await rpc("invitacion_aceptar", { p_id: INV }, C.token); ok(r.status < 300 || dbg(r), "C acepta la invitación con su propia cuenta");
r = await rpc("permisos", { p_empresa: EA, p_modulo: "core" }, C.token); ok(r.j.includes("empresa.ver") && !r.j.includes("miembros.gestionar"), "C entra con el rol de lector (permisos exactos del rol)");
r = await rpc("pla_miembro_estado", { p_empresa: EA, p_user: (await rpc("pla_usuarios_listar", { p_buscar: MAIL("c") }, ADM)).j[0].id, p_estado: "suspendida" }, ADM); ok(r.status < 300 || dbg(r), "el administrador suspende a C");
r = await rpc("permisos", { p_empresa: EA, p_modulo: "core" }, C.token); ok(r.status === 200 && r.j.length === 0, "C pierde TODO permiso de inmediato con el mismo JWT");
r = await rpc("pla_usuario_estado", { p_user: UA, p_activo: false, p_motivo: "validación" }, ADM); ok(r.status < 300 || dbg(r), "el administrador desactiva la cuenta de A en CORE");
r = await rpc("mi_contexto", {}, A.token); ok(r.status >= 400 && motivo(r, "CORE_PERFIL_INACTIVO"), "A desactivada: CORE la rechaza al instante aunque su JWT siga vigente");
r = await rpc("pla_usuario_estado", { p_user: UA, p_activo: true }, ADM); ok(r.status < 300 || dbg(r), "se reactiva a A");
r = await rpc("mi_contexto", {}, A.token); ok(r.status === 200, "A vuelve a entrar con el mismo JWT");

// ===== 6. Activación de módulos y pase de módulo temporal y de un solo uso =====
seccion("Activación de módulos y pase de módulo (pasarela real)");
const k = await generarClavesModulo(), k2 = await generarClavesModulo();
const MAN = { modulo: "zzprueba", nombre: "Módulo de prueba", descripcion: "Validación temporal (se retira)", version_api: 1, estado: "beta", hospedaje: "remoto", recursos: ["bolson"], config_defecto: { emision_real_habilitada: false }, config_solo_plataforma: ["emision_real_habilitada"],
  permisos: [{ codigo: "datos.ver", descripcion: "Ver" }, { codigo: "datos.editar", descripcion: "Editar" }], roles: [{ codigo: "lector", nombre: "Lector", permisos: ["datos.ver"] }, { codigo: "editor", nombre: "Editor", permisos: ["datos.ver", "datos.editar"] }], eventos: [] };
r = await rpc("pla_modulo_registrar", { p_manifiesto: MAN }, A.token); ok(r.status >= 400, "A no registra módulos");
r = await rpc("pla_modulo_registrar", { p_manifiesto: MAN }, ADM); ok(r.status < 300 || dbg(r), "el administrador registra un módulo remoto de prueba");
r = await rpc("pla_modulo_clave_registrar", { p_modulo: "zzprueba", p_kid: "kid-validacion", p_clave_publica: k.publica }, ADM); ok(r.status < 300 || dbg(r), "se registra la clave pública Ed25519 del módulo");
r = await rpc("pla_modulo_activar_manual", { p_empresa: EA, p_modulo: "zzprueba" }, ADM); ok(r.status < 300 || dbg(r), "se activa el módulo para la empresa A (queda pendiente de aprovisionamiento del módulo)");
r = await rpc("pla_aprovisionamientos_listar", { p_estado: "pendiente" }, ADM); ok(r.j.some((x: any) => x.empresa_id === EA && x.modulo === "zzprueba"), "el panel muestra el aprovisionamiento pendiente");
const GW = `${URL_}/functions/v1/core-modulos`, cli = new ClienteCore({ modulo: "zzprueba", kid: "kid-validacion", clavePrivada: k.privada, url: GW, fetch: (u, i: any) => fetch(u, { ...i, headers: { ...i.headers, apikey: ANON } }) });
let g = await cli.aprovisionamientosTomar(5); if (!(g.json ?? []).some?.((x: any) => x.empresa?.id === EA)) console.log("   ↳ HTTP", g.status, JSON.stringify(g.json).slice(0, 300)); ok(g.status === 200 && Array.isArray(g.json) && g.json.some((x: any) => x.empresa.id === EA && x.recursos.includes("bolson") && x.config.emision_real_habilitada === false), "el módulo (firmando con Ed25519) toma el aprovisionamiento: pide el recurso «bolson» y la emisión real viene deshabilitada");
const tarea = g.json?.find((x: any) => x.empresa.id === EA); g = await cli.aprovisionamientoCompletar(tarea.id, true); ok(g.status === 200, "el módulo confirma el aprovisionamiento");
r = await rpc("pla_empresa_ficha", { p_empresa: EA }, ADM); ok(r.j.modulos.some((m: any) => m.modulo === "zzprueba" && m.estado === "activo" && m.vigente), "el módulo queda ACTIVO para la empresa (y solo para ella)");
r = await rpc("pla_empresa_ficha", { p_empresa: EB }, ADM); ok(!r.j.modulos.some((m: any) => m.modulo === "zzprueba"), "la empresa B no tiene el módulo (activación independiente por empresa)");
r = await rpc("config_escribir", { p_empresa: EA, p_modulo: "zzprueba", p_clave: "emision_real_habilitada", p_valor: true }, A.token); ok(r.status >= 400, "la empresa NO puede habilitar la emisión real (solo la plataforma)");
r = await rpc("pase_emitir", { p_empresa: EA, p_modulo: "zzprueba", p_desafio: "a".repeat(64) }, A.token); ok(r.status >= 400 && motivo(r, "CORE_SIN_ACCESO_AL_MODULO"), "A (propietaria, sin rol en el módulo) no obtiene pase");
r = await rpc("pla_miembro_roles_asignar", { p_empresa: EA, p_user: UA, p_roles: [{ modulo: "core", codigo: "propietario" }, { modulo: "zzprueba", codigo: "lector" }] }, ADM); ok(r.status < 300 || dbg(r), "el administrador le da a A el rol «lector» del módulo");
r = await rpc("pase_emitir", { p_empresa: EB, p_modulo: "zzprueba", p_desafio: "a".repeat(64) }, B.token); ok(r.status >= 400, "B (otra empresa) no obtiene pase del módulo de A");
const d1 = await crearDesafio(); r = await rpc("pase_emitir", { p_empresa: EA, p_modulo: "zzprueba", p_desafio: d1.desafio }, A.token); const PASE = r.j?.pase; ok(r.status === 200 && /^[0-9a-f]{64}$/.test(PASE ?? ""), "A obtiene un pase (256 bits) ligado a su sesión, empresa y módulo");
g = await cli.canjearPase(PASE, "verificador-robado-" + "x".repeat(24)); ok(g.json?.ok === false && g.json.motivo === "verificador_incorrecto", "sin el verificador del navegador el pase no sirve (queda quemado)");
const d2 = await crearDesafio(); r = await rpc("pase_emitir", { p_empresa: EA, p_modulo: "zzprueba", p_desafio: d2.desafio }, A.token); const PASE2 = r.j.pase;
g = await cli.canjearPase(PASE2, d2.verificador); const CON = g.json?.concesion; ok(g.status === 200 && g.json.ok && g.json.permisos.includes("datos.ver") && !g.json.permisos.includes("datos.editar") && g.json.usuario.id === UA, "el módulo canjea el pase: obtiene los permisos REALES (datos.ver, sin datos.editar) y la identidad mínima");
g = await cli.canjearPase(PASE2, d2.verificador); ok(g.json?.ok === false && g.json.motivo === "pase_reutilizado", "reutilizar el pase (un solo uso) se detecta");
g = await cli.verificarConcesion(CON); ok(g.json?.ok === false, "…y la reutilización revoca la concesión derivada");
const d3 = await crearDesafio(); r = await rpc("pase_emitir", { p_empresa: EA, p_modulo: "zzprueba", p_desafio: d3.desafio }, A.token); g = await cli.canjearPase(r.j.pase, d3.verificador); const CON3 = g.json.concesion; ok(g.json.ok, "nuevo pase canjeado correctamente");
g = await cli.verificarConcesion(CON3, true); ok(g.json?.ok === true, "la concesión se verifica y se renueva");
r = await rpc("pla_miembro_roles_asignar", { p_empresa: EA, p_user: UA, p_roles: [{ modulo: "core", codigo: "propietario" }, { modulo: "zzprueba", codigo: "editor" }] }, ADM); g = await cli.verificarConcesion(CON3); ok(g.json?.ok === false, "al cambiar el rol de la persona se corta la concesión (revocación inmediata en el módulo)");
const d4 = await crearDesafio(); r = await rpc("pase_emitir", { p_empresa: EA, p_modulo: "zzprueba", p_desafio: d4.desafio }, A.token); g = await cli.canjearPase(r.j.pase, d4.verificador); ok(g.json.ok && g.json.permisos.includes("datos.editar"), "con el rol nuevo, el siguiente pase trae los permisos nuevos");
const CON4 = g.json.concesion; lo = await fetch(`${URL_}/auth/v1/logout?scope=local`, { method: "POST", headers: H(A.token) }); g = await cli.verificarConcesion(CON4); ok(g.json?.ok === false && g.json.motivo === "sesion_terminada", "cerrar la sesión en Supabase Auth corta el acceso del módulo");
const falso = new ClienteCore({ modulo: "zzprueba", kid: "kid-validacion", clavePrivada: k2.privada, url: GW, fetch: (u, i: any) => fetch(u, { ...i, headers: { ...i.headers, apikey: ANON } }) });
g = await falso.verificarAcceso(EA, UA, "datos.ver"); ok(g.status === 401, "suplantación: firmar con una clave que no es la registrada se rechaza (401)");
{ const cap: any = {}; const espia = new ClienteCore({ modulo: "zzprueba", kid: "kid-validacion", clavePrivada: k.privada, url: GW, fetch: (u, i: any) => { cap.u = u; cap.i = i; return fetch(u, { ...i, headers: { ...i.headers, apikey: ANON } }) } });
  g = await espia.eventosLeer(0, 5); ok(g.status === 200, "petición firmada válida");
  const rr = await fetch(cap.u, { ...cap.i, headers: { ...cap.i.headers, apikey: ANON } }); ok(rr.status === 401, "repetir exactamente una petición firmada capturada (replay) se rechaza (nonce)"); }
{ const x = await fetch(GW, { method: "GET", headers: { apikey: ANON } }); ok(x.status === 405, "la pasarela solo acepta POST"); }

// ===== 7. Auditoría =====
seccion("Auditoría de acciones administrativas");
r = await rpc("pla_auditoria_listar", { p_empresa: null, p_desde: null, p_limite: 200 }, ADM); const acc = new Set((r.j ?? []).map((x: any) => x.accion));
for (const a of ["miembro_roles_cambiados", "invitacion_creada", "persona_estado_cambiado", "modulo_registrado", "modulo_clave_registrada", "pase_emitido", "pase_canjeado", "pase_reutilizado", "pase_verificador_incorrecto", "miembro_estado_cambiado"]) ok(acc.has(a), `auditoría: «${a}» quedó registrada`);
r = await rpc("pla_seguridad", {}, ADM); ok(r.status === 200 && r.j.claves_de_modulo.some((c: any) => c.modulo === "zzprueba") && r.j.eventos_de_seguridad_recientes.length > 0, "panel de seguridad: claves de módulo y eventos de seguridad recientes");
r = await rpc("pla_consumo", {}, ADM); ok(r.status === 200 && typeof r.j.base_de_datos_mb === "number", "panel de consumo: tamaño de la base y conteos");

// ===== 8. Retiro del factor MFA de prueba (el resto de los datos lo retira el flujo) =====
const del = await fetch(`${URL_}/auth/v1/factors/${fj.id}`, { method: "DELETE", headers: H(ADM) }); ok(del.status < 300, "el administrador de prueba retira su factor TOTP (requiere aal2)");
console.log(`\n${fallos ? "VALIDACION REAL: " + fallos + " FALLOS de " + n : "VALIDACION REAL OK (" + n + " comprobaciones)"}`); Deno.exit(fallos ? 1 : 0);
