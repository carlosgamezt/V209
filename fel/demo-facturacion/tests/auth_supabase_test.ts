// W6 · INICIO DE SESIÓN POR SUPABASE AUTH (BFF) — pruebas contra un GoTrue SIMULADO fiel al contrato (ES256 + JWKS local, session_id, aal, rotación de refresh token, MFA TOTP, logout) y el emulador de PostgREST
// sobre PostgreSQL local (PGlite) con M-D…M-V + M-W0. La base decide identidad, sesión viva, empresa y MFA; el BFF solo guarda los tokens en cookies y los reenvía.
// Cada rechazo se comprueba por SU defensa (código y estado), nunca por «cualquier error». Todo es simulado: sin red, sin Supabase real, sin credenciales reales.
import assert from "node:assert/strict";
import { entornoAuth, claveDe, totpAhora, type EntornoAuth } from "./entorno_auth.ts";
import { PERSONAS, EMPRESA2 } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";

const o = { sanitizeOps: false, sanitizeResources: false };
const ORIGEN = "http://127.0.0.1:8787";
// ---- registro de TODO lo que sale (cuerpos de respuesta, registros de consola, eventos del BFF) para comprobar que no hay secretos
const salidas: string[] = [];
const consola = { log: console.log, error: console.error, warn: console.warn, info: console.info };
for (const k of ["log", "error", "warn", "info"] as const) console[k] = (...a: unknown[]) => { salidas.push(a.map((x) => typeof x === "string" ? x : (x instanceof Error ? x.message : JSON.stringify(x))).join(" ")); };
const secretos = new Set<string>();   // tokens, contraseñas y semillas que existieron durante las pruebas

type Jarra = Map<string, string>;
interface Resp { status: number; cuerpo: Record<string, unknown>; texto: string; cookies: string[]; res: Response }
class Cliente {
  jarra: Jarra = new Map();
  constructor(readonly e: EntornoAuth) {}
  cab(extra: Record<string, string> = {}, cookiesExtra: Record<string, string> = {}) { const c = new Map([...this.jarra, ...Object.entries(cookiesExtra)]); return { host: "127.0.0.1:8787", ...(c.size ? { cookie: [...c].map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...extra }; }
  async pedir(metodo: string, ruta: string, cuerpo?: unknown, extra: Record<string, string> = {}, opc: { sinCsrf?: boolean; cookies?: Record<string, string>; jarra?: boolean } = {}): Promise<Resp> {
    const seguro = metodo === "GET" || metodo === "HEAD";
    const h = this.cab({ ...(seguro || opc.sinCsrf ? {} : { "x-demo": "1", origin: ORIGEN, "content-type": "application/json" }), ...extra }, opc.cookies);
    const res = await this.e.api!(new Request(ORIGEN + ruta, { method: metodo, headers: h, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
    const texto = await res.text(); let c: Record<string, unknown> = {}; try { c = JSON.parse(texto); } catch { /* no JSON */ }
    salidas.push(texto); const cookies = res.headers.getSetCookie();
    if (opc.jarra !== false) for (const s of cookies) { const [par] = s.split(";"), i = par.indexOf("="), k = par.slice(0, i), v = par.slice(i + 1); if (/Max-Age=0/i.test(s) || v === "") this.jarra.delete(k); else { this.jarra.set(k, v); secretos.add(v); } }
    return { status: res.status, cuerpo: c, texto, cookies, res };
  }
  login(k: string, clave = claveDe(k)) { return this.pedir("POST", "/api/auth/login", { correo: this.e.correos[k], clave }); }
  mfa(codigo: string) { return this.pedir("POST", "/api/auth/mfa", { codigo }); }
  get(ruta: string, extra: Record<string, string> = {}) { return this.pedir("GET", ruta, undefined, extra); }
  /** Entra completo (con TOTP si hace falta) */
  async entrar(k: string): Promise<Resp> { let r = await this.login(k); if (r.cuerpo.mfa_requerido) r = await this.mfa(await totpAhora(k, this.e.ahora())); assert.equal(r.status, 200, `entrar ${k}: ${r.texto}`); assert.equal(r.cuerpo.autenticado, true); return r; }
}
const ahoraFalso = (t0 = Date.now()) => { let t = t0; return Object.assign(() => t, { avanzar: (ms: number) => { t += ms; } }); };
const sidDe = (e: EntornoAuth, k: string) => [...e.gotrue.sesiones].filter(([, s]) => s.userId === PERSONAS[k].id).map(([sid]) => sid);
const nSesionesBd = async (e: EntornoAuth) => (await e.bd.filas<{ n: number }>("select count(*)::int as n from auth.sessions"))[0].n;
const attr = (c: string, a: string) => new RegExp(`(?:^|;\\s*)${a}(?:=|;|$)`, "i").test(c);

Deno.test({ name: "W6 login correcto (sin MFA): cookies HttpOnly+Secure+SameSite=Strict, ningún token en el cuerpo ni cookie propia, la persona sale de la base y el servicio responde con SU empresa", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e); const r = await c.login("luis");
  assert.equal(r.status, 200); assert.equal(r.cuerpo.autenticado, true); assert.equal(r.cuerpo.nombre, "Luis Méndez"); assert.equal(r.cuerpo.rol, "administrador");
  assert.equal(r.cookies.length, 2, "solo las dos cookies de Auth (acceso y refresco)"); assert.ok(!r.cookies.some((x) => /fel_sid/.test(x)), "ninguna cookie propia de sesión");
  for (const x of r.cookies) { assert.ok(attr(x, "HttpOnly"), `HttpOnly: ${x.slice(0, 12)}`); assert.ok(attr(x, "Secure"), "Secure"); assert.ok(/SameSite=Strict/i.test(x), "SameSite=Strict"); assert.ok(attr(x, "Path"), "Path"); assert.ok(/Max-Age=\d+/.test(x), "Max-Age"); }
  const [at, rt] = [c.jarra.get("fel_at")!, c.jarra.get("fel_rt")!]; assert.ok(at.split(".").length === 3 && rt.length >= 8); assert.ok(r.cookies.find((x) => x.startsWith("fel_at="))!.length < 3500, "el access token cabe en una cookie");
  assert.ok(!r.texto.includes(at) && !r.texto.includes(rt) && !/eyJ/.test(r.texto), "el cuerpo no lleva tokens");
  const est = await c.get("/api/estado"); assert.equal(est.status, 200); assert.equal((est.cuerpo.usuario as { nombre: string }).nombre, "Luis Méndez"); assert.equal((est.cuerpo.empresa as { id: string }).id, EMPRESA); assert.equal(est.cuerpo.authSupabase, true); assert.equal(est.cuerpo.login, true); assert.deepEqual(est.cuerpo.usuarios, [], "no se lista ninguna persona de la demostración");
  assert.ok(e.emu.llamadas.every((l) => l.rol === "authenticated" && l.sub === PERSONAS.luis.id), "toda llamada a la base salió como `authenticated` con el sub de la persona");
  assert.ok(e.emu.llamadas.some((l) => l.fn === "mi_persona"), "la persona la decidió la base (api.mi_persona)");
  const s = await c.get("/api/sesion"); assert.deepEqual({ a: s.cuerpo.autenticado, m: s.cuerpo.modo, n: s.cuerpo.nombre }, { a: true, m: "supabase", n: "Luis Méndez" });
}});

Deno.test({ name: "W6 contraseña mala: mensaje GENÉRICO e idéntico para cuenta inexistente (sin enumeración), sin cookies; límite de intentos por correo (y vale igual para cuentas que no existen)", ...o, fn: async () => {
  const t = ahoraFalso(), e = await entornoAuth({ ahora: t }), c = new Cliente(e);
  const mala = await c.login("luis", "otra-contrasena-mala"), noExiste = await c.pedir("POST", "/api/auth/login", { correo: "nadie@demo.example", clave: "otra-contrasena-mala" });
  assert.equal(mala.status, 401); assert.equal(noExiste.status, 401); assert.deepEqual(mala.cuerpo, noExiste.cuerpo, "misma respuesta exista o no la cuenta"); assert.equal(mala.cuerpo.codigo, "credenciales"); assert.equal(mala.cuerpo.mensaje, "Correo o contraseña incorrectos.");
  assert.equal(mala.cookies.length, 0, "ninguna cookie en un fallo"); assert.equal(c.jarra.size, 0);
  assert.equal(e.gotrue.sesiones.size, 0, "no se creó ninguna sesión");
  // límite: 5 intentos por minuto por correo (los dos anteriores cuentan 1 y 1); la 6.ª, aun con la contraseña correcta, se frena
  for (let i = 0; i < 3; i++) assert.equal((await c.login("luis", "mala-" + i)).status, 401);   // luis: 4 intentos
  assert.equal((await c.login("luis", "mala-x")).status, 401);   // 5.º
  const frenado = await c.login("luis"); assert.equal(frenado.status, 429, "el 6.º intento se frena aunque la contraseña sea la correcta"); assert.equal(frenado.cuerpo.codigo, "limite"); assert.ok(Number(frenado.res.headers.get("retry-after")) >= 1);
  for (let i = 0; i < 4; i++) await c.pedir("POST", "/api/auth/login", { correo: "nadie@demo.example", clave: "x" }); const ghost = await c.pedir("POST", "/api/auth/login", { correo: "nadie@demo.example", clave: "x" });
  assert.equal(ghost.status, 429, "una cuenta inexistente se frena igual: el límite no revela si existe");
  assert.equal((await c.login("sofia")).status, 200, "otro correo no se ve afectado");
  t.avanzar(61_000); assert.equal((await c.login("luis")).status, 200, "pasada la ventana, entra");
  // entradas inválidas
  for (const cuerpo of [{}, { correo: "sin-arroba", clave: "x" }, { correo: "a@b.c", clave: "" }, { correo: 5, clave: "x" }, { correo: "a@b.c", clave: "x".repeat(201) }]) assert.equal((await c.pedir("POST", "/api/auth/login", cuerpo)).status, 400);
}});

Deno.test({ name: "W6 MFA TOTP real: aal1 no sirve para usar la app (401 mfa_requerido); código malo → mfa_incorrecto; código bueno → aal2 en `auth.sessions`; lo sensible lo sigue exigiendo la base", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e); const l = await c.login("ana");
  assert.equal(l.status, 200); assert.equal(l.cuerpo.autenticado, false); assert.equal(l.cuerpo.mfa_requerido, true); assert.equal(c.jarra.size, 2, "las cookies aal1 quedan para poder completar el segundo paso");
  const [sid] = sidDe(e, "ana"); assert.equal((await e.bd.filas<{ aal: string }>("select aal from auth.sessions where id = $1", [sid]))[0].aal, "aal1");
  assert.equal((await c.get("/api/sesion")).cuerpo.mfa_requerido, true, "el estado lo dice (pantalla de código tras recargar)");
  const g = await c.get("/api/estado"); assert.equal(g.status, 401); assert.equal(g.cuerpo.codigo, "mfa_requerido", "con factor verificado, un token aal1 no abre la aplicación");
  assert.equal((await c.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9100001-1", nombre: "No debe guardarse" })).status, 401);
  const real = await totpAhora("ana"), mal = real === "123456" ? "654321" : "123456";
  const m1 = await c.mfa(mal); assert.equal(m1.status, 401); assert.equal(m1.cuerpo.codigo, "mfa_incorrecto"); assert.equal((await e.bd.filas<{ aal: string }>("select aal from auth.sessions where id = $1", [sid]))[0].aal, "aal1", "un código malo no sube la sesión");
  for (const raro of ["", "12345", "abcdef", "1234567", " "]) assert.equal((await c.mfa(raro)).cuerpo.codigo, "mfa_incorrecto");
  const m2 = await c.mfa(await totpAhora("ana")); assert.equal(m2.status, 200); assert.equal(m2.cuerpo.autenticado, true); assert.equal(m2.cuerpo.nombre, "Ana Torres");
  assert.equal((await e.bd.filas<{ aal: string }>("select aal from auth.sessions where id = $1", [sid]))[0].aal, "aal2", "la base ve aal2 (GoTrue la subió)");
  assert.equal(sidDe(e, "ana")[0], sid, "MISMA sesión (session_id) antes y después del MFA");
  const [clAt] = [c.jarra.get("fel_at")!]; assert.equal(JSON.parse(atob(clAt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal, "aal2", "el nuevo access token es aal2");
  assert.equal((await c.get("/api/estado")).status, 200);
  const est = await c.pedir("POST", "/api/establecimientos", { codigo_sat: "88", nombre: "Sucursal MFA W6" }); assert.equal(est.status, 200, "una operación sensible pasa con aal2: " + est.texto);
  // una persona SIN factor (aal1) usa la app, pero la base le niega lo sensible
  const c2 = new Cliente(e); assert.equal((await c2.entrar("luis")).status, 200); const neg = await c2.pedir("POST", "/api/establecimientos", { codigo_sat: "89", nombre: "No debe crearse" });
  assert.equal(neg.status, 403); assert.match(String(neg.cuerpo.mensaje), /dos pasos|aal2/i, "la base exige aal2 (no el servidor)");
  assert.equal((await e.bd.filas("select 1 from public.establecimientos where nombre = 'No debe crearse'")).length, 0);
  // el MFA sin sesión previa
  assert.equal((await new Cliente(e).mfa("123456")).status, 401);
}});

Deno.test({ name: "W6 JWT inválido en la cookie → 401 sin tocar la base: alterado, vencido, firmado por otra clave, alg none, HS256; y el cliente no puede aportar su propio x-usuario-jwt / Authorization", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e); await c.entrar("luis"); const bueno = c.jarra.get("fel_at")!; const base = e.emu.llamadas.length, salidas0 = e.contadores.datos;
  const t = Math.floor(Date.now() / 1000), cl = e.gotrue.claims(PERSONAS.luis.id, sidDe(e, "luis")[0], "aal1");
  const [h, p, s] = bueno.split("."), flip = (x: string) => x.slice(0, -2) + (x.at(-2) === "A" ? "B" : "A") + x.at(-1);
  const b64 = (x: unknown) => btoa(JSON.stringify(x)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const forjados: Record<string, string> = {
    "payload alterado (otra persona)": `${h}.${b64({ ...JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/"))), sub: PERSONAS.ana.id })}.${s}`, "firma alterada": `${h}.${p}.${flip(s)}`,
    "vencido": await e.gotrue.firmar({ ...cl, iat: t - 7200, exp: t - 3600 }), "firmado por otra clave (mismo kid)": await e.gotrue.firmar(cl, { ajena: true }),
    "alg none": `${b64({ alg: "none", typ: "JWT", kid: "llave-sim-1" })}.${b64(cl)}.`, "alg none con firma": `${b64({ alg: "none", typ: "JWT", kid: "llave-sim-1" })}.${b64(cl)}.${s}`, "HS256": `${b64({ alg: "HS256", typ: "JWT", kid: "llave-sim-1" })}.${b64(cl)}.${b64("firma-hmac-inventada")}`,
    "basura": "no-es-un-jwt", "vacío": "x.y.z" };
  for (const [nombre, jwt] of Object.entries(forjados)) {
    const x = new Cliente(e); const r = await x.pedir("GET", "/api/estado", undefined, {}, { cookies: { fel_at: jwt }, jarra: false });
    assert.equal(r.status, 401, `${nombre}: ${r.texto}`); assert.equal(r.cuerpo.codigo, "no_sesion", nombre);
  }
  assert.equal(e.emu.llamadas.length, base, "ningún JWT inválido llegó a la base"); assert.equal(e.contadores.datos, salidas0, "ni siquiera SALIÓ una petición hacia la Data API: el servidor los rechazó antes por la firma");
  // el cliente no puede aportar su propio token por cabecera: sin cookies no hay sesión aunque el token sea VÁLIDO
  const sinCookies = new Cliente(e); const r1 = await sinCookies.get("/api/estado", { "x-usuario-jwt": `Bearer ${bueno}`, authorization: `Bearer ${bueno}` }); assert.equal(r1.status, 401, "cabeceras del cliente ignoradas");
  // con cookies de luis y un x-usuario-jwt de ana: manda la cookie verificada (la persona es luis)
  const ana = new Cliente(e); await ana.entrar("ana"); const jwtAna = ana.jarra.get("fel_at")!;
  const n1 = e.emu.llamadas.length; const r2 = await c.get("/api/estado", { "x-usuario-jwt": `Bearer ${jwtAna}` }); assert.equal(r2.status, 200); assert.equal((r2.cuerpo.usuario as { nombre: string }).nombre, "Luis Méndez");
  const nuevas = e.emu.llamadas.slice(n1); assert.ok(nuevas.length > 0 && nuevas.every((l) => l.sub === PERSONAS.luis.id), "el token de ana en la cabecera no se usó para la petición de luis");
}});

Deno.test({ name: "W6 logout: revoca la sesión en GoTrue/base y borra las cookies; el access token aún vigente deja de servir DE INMEDIATO; también si se revoca desde fuera; logout idempotente", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e); await c.entrar("luis"); assert.equal((await c.get("/api/estado")).status, 200);
  const viejas = Object.fromEntries(c.jarra); const [sid] = sidDe(e, "luis"); assert.equal(await nSesionesBd(e), 1);
  const out = await c.pedir("POST", "/api/auth/logout", {}); assert.equal(out.status, 200); assert.equal(out.cuerpo.ok, true);
  assert.equal(e.gotrue.llamadas.cerrar, 1, "se llamó a GoTrue /logout"); assert.equal(await nSesionesBd(e), 0, "la fila de auth.sessions desapareció"); assert.ok(!e.gotrue.sesiones.has(sid));
  assert.equal(out.cookies.length, 2); for (const x of out.cookies) { assert.match(x, /Max-Age=0/); assert.ok(attr(x, "HttpOnly") && attr(x, "Secure") && /SameSite=Strict/i.test(x)); } assert.equal(c.jarra.size, 0);
  // REPLAY del access token (que NO ha vencido) y del refresh token: la base y GoTrue ya no los sirven
  const claims = JSON.parse(atob(viejas.fel_at.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); assert.ok(claims.exp * 1000 > e.ahora(), "el token no había vencido");
  const rep = new Cliente(e); const r = await rep.pedir("GET", "/api/estado", undefined, {}, { cookies: viejas, jarra: false }); assert.equal(r.status, 401); assert.equal(r.cuerpo.codigo, "no_sesion", "sesión revocada: la base lo rechaza");
  assert.ok(r.cookies.every((x) => /Max-Age=0/.test(x)) && r.cookies.length === 2, "y se borran las cookies del navegador");
  assert.equal((await rep.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9100002-2", nombre: "Tras el cierre" }, {}, { cookies: viejas, jarra: false })).status, 401);
  assert.equal((await e.bd.filas("select 1 from public.clientes where nombre = 'Tras el cierre'")).length, 0, "nada se escribió con la sesión cerrada");
  // logout sin sesión: idempotente
  assert.equal((await new Cliente(e).pedir("POST", "/api/auth/logout", {})).status, 200);
  // revocada desde fuera (administración / baja): efecto inmediato en la siguiente petición
  const d = new Cliente(e); await d.entrar("sofia"); assert.equal((await d.get("/api/estado")).status, 200); await e.gotrue.revocar(sidDe(e, "sofia")[0]);
  const x = await d.get("/api/estado"); assert.equal(x.status, 401); assert.equal(x.cuerpo.codigo, "no_sesion");
  // logout con el access token vencido pero refresh vigente: igual revoca (renueva solo para poder cerrar)
  const t = ahoraFalso(), e2 = await entornoAuth({ ahora: t, vidaAccesoS: 100 }), c2 = new Cliente(e2); await c2.entrar("luis"); const cookiesVencidas = Object.fromEntries(c2.jarra); t.avanzar(200_000);
  const o2 = await new Cliente(e2).pedir("POST", "/api/auth/logout", {}, {}, { cookies: cookiesVencidas, jarra: false }); assert.equal(o2.status, 200); assert.equal(await nSesionesBd(e2), 0, "la sesión se revocó aunque el access token ya había vencido");
  // si GoTrue no responde al cerrar, no se finge: 502 «cierre_incompleto» y las cookies se borran igual
  const e3 = await entornoAuth(), c3 = new Cliente(e3); await c3.entrar("luis"); e3.fallas.add("/logout");
  const o3 = await c3.pedir("POST", "/api/auth/logout", {}); assert.equal(o3.status, 502); assert.equal(o3.cuerpo.codigo, "cierre_incompleto"); assert.equal(c3.jarra.size, 0, "las cookies se borraron igual"); assert.equal(await nSesionesBd(e3), 1, "y no se finge: la sesión sigue viva en Auth");
}});

Deno.test({ name: "W6 refresh con ROTACIÓN implícita y la carrera de peticiones simultáneas: UNA sola renovación compartida; el rotado se acepta en la ventana y después es REUTILIZACIÓN = sesión revocada", ...o, fn: async () => {
  const t = ahoraFalso(), e = await entornoAuth({ ahora: t, vidaAccesoS: 100 }), c = new Cliente(e); await c.entrar("luis"); const [sid] = sidDe(e, "luis");
  const at0 = c.jarra.get("fel_at")!, rt0 = c.jarra.get("fel_rt")!, r0 = e.gotrue.llamadas.refresh; assert.equal(r0, 0);
  assert.equal((await c.get("/api/estado")).status, 200); assert.equal(e.gotrue.llamadas.refresh, 0, "token con vida suficiente: no se renueva");
  t.avanzar(50_000);   // quedan 50 s < margen de 60 s
  const viejas = Object.fromEntries(c.jarra);
  // carrera: 6 peticiones simultáneas con las MISMAS cookies
  const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => new Cliente(e).pedir("GET", i % 2 ? "/api/estado" : "/api/clientes", undefined, {}, { cookies: viejas, jarra: false })));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 200, 200, 200], "ninguna se invalida");
  assert.equal(e.gotrue.llamadas.refresh, 1, "UNA sola renovación compartida por las 6 peticiones");
  const nuevas = rs.map((r) => r.cookies.find((x) => x.startsWith("fel_rt="))!.split(";")[0]); assert.equal(new Set(nuevas).size, 1, "todas reciben el MISMO refresh token nuevo"); assert.notEqual(nuevas[0], `fel_rt=${rt0}`, "rotó");
  const at1 = rs[0].cookies.find((x) => x.startsWith("fel_at="))!.split(";")[0].slice(7); assert.notEqual(at1, at0);
  assert.equal(e.gotrue.refrescos.get(rt0)!.usado, true, "el refresh token anterior quedó usado (rotación)");
  // una petición rezagada con las cookies VIEJAS, dentro de la ventana: misma respuesta, sin otra llamada a GoTrue
  t.avanzar(2000); const rez = await new Cliente(e).pedir("GET", "/api/estado", undefined, {}, { cookies: viejas, jarra: false }); assert.equal(rez.status, 200); assert.equal(e.gotrue.llamadas.refresh, 1, "la rezagada reutiliza la renovación");
  assert.equal(rez.cookies.find((x) => x.startsWith("fel_rt="))!.split(";")[0], nuevas[0]);
  // el titular sigue con las cookies nuevas, sin renovar de nuevo
  const t1 = new Cliente(e); t1.jarra.set("fel_at", at1); t1.jarra.set("fel_rt", nuevas[0].slice(7)); assert.equal((await t1.get("/api/estado")).status, 200); assert.equal(e.gotrue.llamadas.refresh, 1);
  // REUTILIZACIÓN fuera de la ventana: quien presenta el refresh token viejo REVOCA la sesión (GoTrue) — el titular también pierde el acceso (a propósito)
  t.avanzar(30_000);
  const robo = await new Cliente(e).pedir("GET", "/api/estado", undefined, {}, { cookies: viejas, jarra: false }); assert.equal(robo.status, 401); assert.equal(robo.cuerpo.codigo, "no_sesion"); assert.equal(e.gotrue.llamadas.refresh, 2);
  assert.ok(!e.gotrue.sesiones.has(sid) && await nSesionesBd(e) === 0, "la sesión se revocó en Auth y en la base");
  const titular = await t1.get("/api/estado"); assert.equal(titular.status, 401, "el access token del titular aún no vencía, pero la sesión ya no existe: la base lo rechaza"); assert.equal(titular.cuerpo.codigo, "no_sesion");
  // refresh token desconocido / inventado: 401 y sin cookies
  const falso = await new Cliente(e).pedir("GET", "/api/estado", undefined, {}, { cookies: { fel_rt: "inventado-0123456789" }, jarra: false }); assert.equal(falso.status, 401);
}});

Deno.test({ name: "W6 con FEL_AUTH la cookie propia, el selector de personas y el inicio de sesión de la demostración NO existen; las altas de demostración responden 404", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e);
  const sid = "a".repeat(64); const r1 = await c.get("/api/estado", {}); assert.equal(r1.status, 401);
  const r2 = await new Cliente(e).pedir("GET", "/api/estado", undefined, {}, { cookies: { fel_sid: sid }, jarra: false }); assert.equal(r2.status, 401, "una cookie fel_sid, sea cual sea, no autentica");
  const r3 = await new Cliente(e).pedir("GET", "/api/estado", undefined, { "x-demo-usuario": "maestro" }); assert.equal(r3.status, 400, "el selector de personas se rechaza");
  assert.equal((await c.pedir("POST", "/api/sesion/entrar", { usuario: "ana", clave: "demo1234", recordar: false })).status, 404, "el inicio de sesión propio no existe");
  assert.equal((await c.pedir("POST", "/api/sesion/salir", {})).status, 404); assert.equal((await c.get("/api/sesion/otra")).status, 404);
  const s = await new Cliente(e).pedir("GET", "/api/sesion", undefined, {}, { cookies: { fel_sid: sid }, jarra: false }); assert.deepEqual({ a: s.cuerpo.autenticado, m: s.cuerpo.modo, u: s.cuerpo.usuarios }, { a: false, m: "supabase", u: undefined }, "no lista personas");
  // con sesión válida de Auth, el selector tampoco cambia de persona
  await c.entrar("luis"); const r4 = await c.get("/api/estado", { "x-demo-usuario": "ana" }); assert.equal(r4.status, 400);
  // altas de demostración (cuentas y empresas con contraseña propia): 404 «solo existe en la simulación»
  const m = new Cliente(e); await m.entrar("maestro");
  const a1 = await m.pedir("POST", "/api/plataforma/empresas", { nombre_comercial: "X", razon_social: "X, S.A.", nit: "1234567-8", propietario_nombre: "Yo", propietario_usuario: "yo", propietario_clave: "Clave-larga-123" }); assert.equal(a1.status, 404); assert.equal(a1.cuerpo.codigo, "no_disponible");
  const a2 = await c.pedir("POST", "/api/usuarios", { usuario: "nuevo", nombre: "Nuevo", rol: "lector", clave: "Clave-larga-123" }); assert.ok(a2.status === 404 || a2.status === 403, `alta de cuentas: ${a2.status}`); assert.notEqual(a2.status, 200);
  assert.equal((await e.bd.filas("select 1 from auth.users where email like 'nuevo@%'")).length, 0);
  // /api/demo/*: no existen con la identidad de sesión
  assert.equal((await c.pedir("POST", "/api/demo/auditar", {})).status, 404);
}});

Deno.test({ name: "W6 aislamiento entre empresas: la persona de A no ve ni toca datos de B (la empresa sale de la membresía en la base, no del cliente)", ...o, fn: async () => {
  const e = await entornoAuth(), a = new Cliente(e), b = new Cliente(e); await a.entrar("luis"); await b.entrar("sofia");
  const ca = await a.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9200001-1", nombre: "Cliente SOLO de A", empresa: EMPRESA2, p_empresa: EMPRESA2 }); assert.equal(ca.status, 200, ca.texto);
  const cb = await b.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9200002-2", nombre: "Cliente SOLO de B", empresa: EMPRESA, p_empresa: EMPRESA }); assert.equal(cb.status, 200, cb.texto);
  assert.equal((await e.bd.filas("select 1 from public.clientes where nombre = 'Cliente SOLO de A' and empresa_id = $1", [EMPRESA])).length, 1, "aunque el cuerpo diga otra empresa, queda en la de la persona");
  assert.equal((await e.bd.filas("select 1 from public.clientes where nombre = 'Cliente SOLO de B' and empresa_id = $1", [EMPRESA2])).length, 1);
  const la = (await a.get("/api/clientes")).cuerpo as unknown as { nombre: string }[], lb = (await b.get("/api/clientes")).cuerpo as unknown as { nombre: string }[];
  assert.ok(la.some((x) => x.nombre === "Cliente SOLO de A") && !la.some((x) => x.nombre === "Cliente SOLO de B"), "A ve lo suyo y nada de B");
  assert.ok(lb.some((x) => x.nombre === "Cliente SOLO de B") && !lb.some((x) => x.nombre === "Cliente SOLO de A"), "B ve lo suyo y nada de A");
  const ea = await a.get("/api/estado"), eb = await b.get("/api/estado"); assert.equal((ea.cuerpo.empresa as { id: string }).id, EMPRESA); assert.equal((eb.cuerpo.empresa as { id: string }).id, EMPRESA2);
  assert.ok(!JSON.stringify(eb.cuerpo).includes("Cliente SOLO de A"));
  // un documento de A es inexistente para B
  const [doc] = await e.bd.filas<{ id: string }>("select id from public.documentos where empresa_id = $1 limit 1", [EMPRESA]);
  if (doc) { assert.equal((await b.get(`/api/documentos/${doc.id}`)).status, 404, "documento de otra empresa: no existe para B"); assert.equal((await b.get(`/api/documentos/${doc.id}/pdf`)).status === 200, false); }
  // persona sin empresa: se le niega y NO queda una sesión huérfana en Auth
  await e.bd.ejecutar("update public.miembros set activo = false where user_id = $1", [PERSONAS.pedro.id]); const sin = new Cliente(e), cerrarAntes = e.gotrue.llamadas.cerrar;
  const rs = await sin.login("pedro"); assert.equal(rs.status, 403); assert.equal(rs.cuerpo.codigo, "sin_acceso"); assert.equal(sin.jarra.size, 0); assert.equal(e.gotrue.llamadas.cerrar, cerrarAntes + 1, "la sesión de Auth se cerró");
  // varias empresas sin elegir: lo mismo (la base devuelve empresa nula)
  await e.bd.ejecutar("insert into public.miembros (empresa_id, user_id, rol) values ($1, $2, 'lector')", [EMPRESA2, PERSONAS.marta.id]); const dos = await new Cliente(e).login("marta"); assert.equal(dos.status, 403); assert.equal(dos.cuerpo.codigo, "sin_acceso");
}});

Deno.test({ name: "W6 plataforma: el administrador de la plataforma entra con TOTP; sin aal2 la app no lo sirve; no opera dentro de una empresa", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e); const l = await c.login("maestro"); assert.equal(l.cuerpo.mfa_requerido, true);
  assert.equal((await c.get("/api/plataforma/resumen")).status, 401, "aal1: no pasa");
  await c.mfa(await totpAhora("maestro")); const est = await c.get("/api/estado"); assert.equal(est.status, 200); assert.equal(est.cuerpo.esMaestro, true); assert.equal((est.cuerpo.usuario as { nombre: string }).nombre, "Mario Maestro");
  const r = await c.get("/api/plataforma/resumen"); assert.equal(r.status, 200, r.texto);
  assert.ok(e.emu.llamadas.every((x) => x.sub === PERSONAS.maestro.id));
  // una persona de empresa NO puede usar rutas de plataforma
  const l2 = new Cliente(e); await l2.entrar("ana"); assert.notEqual((await l2.get("/api/plataforma/resumen")).status, 200);
}});

Deno.test({ name: "W6 CSRF: toda escritura exige la cabecera propia y un Origin del mismo sitio; las lecturas no cambian estado", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e); await c.entrar("luis");
  const n0 = (await e.bd.filas<{ n: number }>("select count(*)::int n from public.clientes"))[0].n;
  const mal = (x: Resp, nombre: string) => { assert.equal(x.status, 403, `${nombre}: ${x.texto}`); };
  mal(await c.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9300001-1", nombre: "CSRF" }, { origin: "http://evil.example" }), "origen ajeno");
  mal(await c.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9300001-1", nombre: "CSRF" }, { origin: "null" }), "origen null");
  mal(await c.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9300001-1", nombre: "CSRF" }, {}, { sinCsrf: true }), "sin cabecera propia ni origen");
  mal(await c.pedir("POST", "/api/auth/logout", {}, { origin: "http://evil.example" }), "logout desde otro sitio");
  mal(await new Cliente(e).pedir("POST", "/api/auth/login", { correo: e.correos.luis, clave: claveDe("luis") }, { origin: "http://evil.example" }), "login desde otro sitio");
  assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int n from public.clientes"))[0].n, n0, "nada se escribió");
  assert.equal(e.gotrue.sesiones.size, 1, "ni se cerró la sesión de luis ni se abrió otra");
  assert.equal((await c.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9300002-2", nombre: "Legítimo" })).status, 200);
  // cabecera propia pero SIN Origin (cliente no navegador): vale; con Origin del mismo sitio: vale
  assert.equal((await c.pedir("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9300003-3", nombre: "Sin origen" }, { "x-demo": "1" }, { sinCsrf: true })).status, 200);
  // métodos y rutas de auth no previstos
  assert.equal((await c.get("/api/auth/login")).status, 404); assert.equal((await c.pedir("POST", "/api/auth/refresh", {})).status, 404); assert.equal((await c.pedir("POST", "/api/auth/otra", {})).status, 404);
}});

Deno.test({ name: "W6 servicio de acceso caído: 503 genérico (nunca 500 ni detalles); nada se filtra", ...o, fn: async () => {
  const e = await entornoAuth({ auth: { fetch: (() => { throw new TypeError("connect ECONNREFUSED 10.0.0.1:443 token=secreto-que-no-debe-salir"); }) as unknown as typeof fetch } }), c = new Cliente(e);
  const r = await c.login("luis"); assert.equal(r.status, 503); assert.equal(r.cuerpo.codigo, "no_disponible"); assert.ok(!/ECONNREFUSED|10\.0\.0\.1|secreto/.test(r.texto));
}});

Deno.test({ name: "W6 al final: ningún secreto (tokens, contraseñas, semillas) apareció en respuestas, registros de consola ni eventos", ...o, fn: async () => {
  for (const k of ["log", "error", "warn", "info"] as const) console[k] = consola[k];
  const todo = salidas.join("\n"); assert.ok(secretos.size > 10, `hubo tokens que vigilar (${secretos.size})`);
  for (const s of secretos) assert.ok(!todo.includes(s), "un token apareció en una respuesta o registro");
  for (const k of ["luis", "ana", "maestro", "sofia", "pedro", "marta"]) assert.ok(!todo.includes(claveDe(k)), `la contraseña de ${k} apareció`);
  for (const s of ["JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU"]) assert.ok(!todo.includes(s), "una semilla TOTP apareció");
}});
