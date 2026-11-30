// W6 (cuentas) · pruebas del BFF con GoTrue SIMULADO ampliado (tests/gotrue_cuentas.ts) y la base PostgreSQL local (PGlite) con M-D…M-V + M-W0 + M-Y (auditoría con JWT y registro de accesos) + M-Y2 (cuentas).
//   1) MFA TOTP desde la interfaz: inscripción (secreto y QR una sola vez), activación (aal2), listado, baja (aal2), reinscripción, primer ingreso sin factor (rol administrativo y plataforma).
//   2) Cambio de contraseña (contraseña actual, política, intentos, revoca las demás sesiones) y recuperación (genérica, un solo uso, vencimiento, sin sesión automática, MFA intacta).
//   3) Invitaciones (permiso/rol/aal2 por la base; correo por Auth simulado desde nexa-sys; aceptación con contraseña y MFA según rol; reutilizada/vencida/revocada; otra empresa; escalada de rol).
//   4) `fel_auditar` dentro de una petición con Supabase Auth: firma el JWT (antes fallaba cerrado) por TODAS las rutas que auditan; registro de accesos sin secretos ni correos.
//   5) Seguridad transversal: CSRF, enumeración, fuerza bruta, rutas inexistentes, ningún secreto en respuestas, registros ni auditoría.
// Todo es simulado: sin red, sin Supabase real, sin correo real (el buzón es `correosSim`), sin credenciales reales. Cada rechazo se comprueba por SU defensa (código y estado).
import assert from "node:assert/strict";
import { entornoAuth, claveDe, totpAhora, CLAVE_ADMIN, APP_URL, type EntornoAuth } from "./entorno_auth.ts";
import { codigo as codigoTotp } from "../src/totp.ts";
import { PERSONAS, EMPRESA2 } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";
import { conIdentidadDeSesion, peticion, ErrorIdentidad } from "../src/identidad_sesion.ts";
import { crearAuditorDataApi } from "../src/auditoria_jwt.ts";
import { validarClave } from "../src/politica_clave.ts";

const o = { sanitizeOps: false, sanitizeResources: false };
const ORIGEN = "http://127.0.0.1:8787";
const salidas: string[] = [];
const consola = { log: console.log, error: console.error, warn: console.warn, info: console.info };
for (const k of ["log", "error", "warn", "info"] as const) console[k] = (...a: unknown[]) => { salidas.push(a.map((x) => typeof x === "string" ? x : (x instanceof Error ? x.message : JSON.stringify(x))).join(" ")); };
const secretos = new Set<string>();   // tokens, contraseñas, semillas y enlaces de un solo uso que existieron durante las pruebas
const claveNueva = "Mi-frase-larga-y-unica-2026", claveNueva2 = "Otra-frase-igual-de-larga-77";

interface Resp { status: number; cuerpo: Record<string, unknown>; texto: string; cookies: string[]; res: Response }
class Cliente {
  jarra = new Map<string, string>();
  constructor(readonly e: EntornoAuth) {}
  cab(extra: Record<string, string> = {}, cookiesExtra: Record<string, string> = {}) { const c = new Map([...this.jarra, ...Object.entries(cookiesExtra)]); return { host: "127.0.0.1:8787", ...(c.size ? { cookie: [...c].map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...extra }; }
  async pedir(metodo: string, ruta: string, cuerpo?: unknown, extra: Record<string, string> = {}, opc: { sinCsrf?: boolean; cookies?: Record<string, string>; jarra?: boolean; exento?: boolean } = {}): Promise<Resp> {
    const seguro = metodo === "GET" || metodo === "HEAD";
    const h = this.cab({ ...(seguro || opc.sinCsrf ? {} : { "x-demo": "1", origin: ORIGEN, "content-type": "application/json" }), ...extra }, opc.cookies);
    const res = await this.e.api!(new Request(ORIGEN + ruta, { method: metodo, headers: h, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
    const texto = await res.text(); let c: Record<string, unknown> = {}; try { c = JSON.parse(texto); } catch { /* no JSON */ }
    if (!opc.exento) salidas.push(texto); const cookies = res.headers.getSetCookie();
    if (opc.jarra !== false) for (const s of cookies) { const [par] = s.split(";"), i = par.indexOf("="), k = par.slice(0, i), v = par.slice(i + 1); if (/Max-Age=0/i.test(s) || v === "") this.jarra.delete(k); else { this.jarra.set(k, v); secretos.add(v); } }
    return { status: res.status, cuerpo: c, texto, cookies, res };
  }
  login(k: string, clave = claveDe(k)) { return this.pedir("POST", "/api/auth/login", { correo: this.e.correos[k], clave }); }
  loginCon(correo: string, clave: string) { return this.pedir("POST", "/api/auth/login", { correo, clave }); }
  mfa(codigo: string) { return this.pedir("POST", "/api/auth/mfa", { codigo }); }
  get(ruta: string, extra: Record<string, string> = {}) { return this.pedir("GET", ruta, undefined, extra); }
  post(ruta: string, cuerpo: unknown = {}, extra: Record<string, string> = {}) { return this.pedir("POST", ruta, cuerpo, extra); }
  async entrar(k: string): Promise<Resp> { let r = await this.login(k); if (r.cuerpo.mfa_requerido) r = await this.mfa(await totpAhora(k, this.e.ahora())); assert.equal(r.status, 200, `entrar ${k}: ${r.texto}`); assert.equal(r.cuerpo.autenticado, true); return r; }
  /** Inscribe un factor TOTP completo (inscribir + activar) y devuelve la semilla (solo la conoce la prueba) */
  async inscribirFactor(): Promise<{ semilla: string; factor: string; r: Resp }> {
    const ins = await this.pedir("POST", "/api/auth/mfa/inscribir", {}, {}, { exento: true }); assert.equal(ins.status, 200, ins.texto);
    const semilla = ins.cuerpo.secreto as string, factor = ins.cuerpo.factor_id as string; secretos.add(semilla);
    const r = await this.post("/api/auth/mfa/activar", { factor_id: factor, codigo: await codigoTotp(semilla, this.e.ahora()) }); assert.equal(r.status, 200, r.texto);
    return { semilla, factor, r };
  }
}
const ahoraFalso = (t0 = Date.now()) => { let t = t0; return Object.assign(() => t, { avanzar: (ms: number) => { t += ms; } }); };
const sesionesDe = (e: EntornoAuth, k: string) => [...e.gotrue.sesiones].filter(([, s]) => s.userId === PERSONAS[k].id).map(([sid]) => sid);
const aalBd = async (e: EntornoAuth, sid: string) => (await e.bd.filas<{ aal: string }>("select aal from auth.sessions where id = $1", [sid]))[0]?.aal;
const accesos = (e: EntornoAuth, uid: string | null) => e.bd.filas<{ accion: string; datos: Record<string, unknown>; actor_user_id: string | null; empresa_id: string | null; entidad_id: string }>(uid ? "select accion, datos, actor_user_id, empresa_id, entidad_id from public.auditoria where origen = 'acceso' and actor_user_id = $1 order by id" : "select accion, datos, actor_user_id, empresa_id, entidad_id from public.auditoria where origen = 'acceso' and actor_user_id is null order by id", uid ? [uid] : []);
const enlaceDe = (e: EntornoAuth, correo: string, tipo: "recovery" | "invite") => { const c = e.cuentasSim.ultimoCorreo(correo, tipo); assert.ok(c, `no salió el correo ${tipo} para ${correo}`); secretos.add(c!.token); return c!; };

// ====================================================================================================================== 1) MFA
Deno.test({ name: "cuentas · MFA: primer ingreso sin factor (rol administrativo) → inscripción (secreto y QR una sola vez) → activación (aal2, mismo session_id) → listado → baja exige aal2 → reinscripción", ...o, fn: async () => {
  const e = await entornoAuth({ mfaRol: true }), c = new Cliente(e);
  const l = await c.login("luis"); assert.equal(l.status, 200); assert.equal(l.cuerpo.autenticado, false); assert.equal(l.cuerpo.mfa_inscripcion, true, "primer ingreso sin factor: toca inscribirlo"); assert.equal(l.cuerpo.mfa_requerido, undefined); assert.equal(c.jarra.size, 2, "las cookies aal1 quedan para poder inscribir");
  assert.equal((await c.get("/api/sesion")).cuerpo.mfa_inscripcion, true, "la pantalla de acceso lo sabe tras recargar");
  const g = await c.get("/api/estado"); assert.equal(g.status, 403); assert.equal(g.cuerpo.codigo, "mfa_inscripcion_requerida", "el resto de la aplicación NO sirve hasta activar el factor");
  assert.equal((await c.post("/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9400001-1", nombre: "No debe guardarse" })).status, 403);
  const [sid] = sesionesDe(e, "luis"), jwtAntes = c.jarra.get("fel_at")!;
  // inscribir: el secreto y el QR salen UNA vez
  const ins = await c.pedir("POST", "/api/auth/mfa/inscribir", {}, {}, { exento: true }); assert.equal(ins.status, 200, ins.texto);
  const { uri, qr } = ins.cuerpo as { uri: string; qr: string }; let { factor_id, secreto } = ins.cuerpo as { factor_id: string; secreto: string }; secretos.add(secreto);
  assert.match(secreto, /^[A-Z2-7]{16,64}$/); assert.ok(uri.startsWith("otpauth://totp/") && uri.includes(secreto)); assert.ok(qr.startsWith("data:image/svg+xml"), "el QR es una imagen SVG en data:"); assert.match(factor_id, /^[0-9a-f-]{36}$/);
  assert.equal((await e.bd.filas<{ status: string }>("select status::text from auth.mfa_factors where id = $1", [factor_id]))[0].status, "unverified", "aún sin verificar");
  const cu = await c.get("/api/auth/cuenta"); assert.equal(cu.status, 200); assert.ok(!cu.texto.includes(secreto) && !cu.texto.includes("otpauth"), "el secreto NO vuelve a salir"); assert.deepEqual((cu.cuerpo.mfa as { factores: unknown[]; inscrito: boolean; requerida: boolean }), { inscrito: false, aal2: false, requerida: true, factores: [] });
  // cancelar una inscripción pendiente: se borra de Supabase Auth; regenerar da otra clave; un factor ajeno o inexistente no rompe nada; las rutas rechazan lo raro
  { const cuenta0 = (await e.bd.filas<{ n: number }>("select count(*)::int as n from auth.mfa_factors where id = $1", [factor_id]))[0].n; assert.equal(cuenta0, 1);
    assert.equal((await c.post("/api/auth/mfa/cancelar", { factor_id: "no-es-uuid" })).status, 400, "entrada inválida");
    assert.equal((await c.post("/api/auth/mfa/cancelar", { factor_id: crypto.randomUUID() })).status, 200, "un factor inexistente es idempotente");
    const can = await c.post("/api/auth/mfa/cancelar", { factor_id }); assert.equal(can.status, 200, can.texto); assert.equal(can.cuerpo.ok, true);
    assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int as n from auth.mfa_factors where id = $1", [factor_id]))[0].n, 0, "la inscripción pendiente desapareció de Supabase Auth");
    assert.equal((await c.post("/api/auth/mfa/activar", { factor_id, codigo: "123456" })).status, 404, "ya no se puede activar lo cancelado");
    const otra = await c.pedir("POST", "/api/auth/mfa/inscribir", {}, {}, { exento: true }); assert.equal(otra.status, 200, otra.texto); const o2 = otra.cuerpo as { factor_id: string; secreto: string }; secretos.add(o2.secreto);
    assert.notEqual(o2.secreto, secreto, "regenerar da una clave distinta"); assert.notEqual(o2.factor_id, factor_id);
    assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int as n from auth.mfa_factors where user_id = (select user_id from auth.sessions where id = $1)", [sid]))[0].n, 1, "queda UNA sola inscripción pendiente");
    // el resto del recorrido sigue con la inscripción regenerada
    factor_id = o2.factor_id; secreto = o2.secreto; }
  // código malo: la sesión no sube y el factor sigue sin verificar
  const real = await codigoTotp(secreto, e.ahora()), mal = real === "123456" ? "654321" : "123456";
  const m1 = await c.post("/api/auth/mfa/activar", { factor_id, codigo: mal }); assert.equal(m1.status, 401); assert.equal(m1.cuerpo.codigo, "mfa_incorrecto"); assert.equal(await aalBd(e, sid), "aal1");
  for (const raro of ["", "12345", "abcdef", "1234567"]) assert.equal((await c.post("/api/auth/mfa/activar", { factor_id, codigo: raro })).cuerpo.codigo, "mfa_incorrecto");
  assert.equal((await c.post("/api/auth/mfa/activar", { factor_id: crypto.randomUUID(), codigo: real })).status, 404, "un factor que no es de la persona o ya no existe");
  assert.equal((await e.bd.filas<{ status: string }>("select status::text from auth.mfa_factors where id = $1", [factor_id]))[0].status, "unverified");
  // código bueno: aal2, MISMA sesión, cookies nuevas
  const ok = await c.post("/api/auth/mfa/activar", { factor_id, codigo: real }); assert.equal(ok.status, 200, ok.texto); assert.equal(ok.cuerpo.autenticado, true);
  assert.equal(await aalBd(e, sid), "aal2", "la base ve aal2"); assert.deepEqual(sesionesDe(e, "luis"), [sid], "MISMO session_id"); assert.notEqual(c.jarra.get("fel_at"), jwtAntes, "cookies reemitidas");
  assert.equal(JSON.parse(atob(c.jarra.get("fel_at")!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal, "aal2");
  assert.equal((await c.get("/api/estado")).status, 200); assert.equal((await c.post("/api/establecimientos", { codigo_sat: "91", nombre: "Sucursal con MFA nuevo" })).status, 200, "ya puede hacer lo sensible (aal2)");
  const cu2 = await c.get("/api/auth/cuenta"); const f = (cu2.cuerpo.mfa as { factores: { id: string }[]; inscrito: boolean }); assert.equal(f.inscrito, true); assert.equal(f.factores.length, 1); assert.equal(f.factores[0].id, factor_id); assert.ok(!cu2.texto.includes(secreto));
  assert.equal((await c.post("/api/auth/mfa/inscribir", {})).status, 409, "un solo factor: para cambiarlo, primero la baja");
  // otra sesión (aal1 con factor): usar la app exige el código; la baja exige aal2 (en el BFF Y en GoTrue)
  const c2 = new Cliente(e); const l2 = await c2.login("luis"); assert.equal(l2.cuerpo.mfa_requerido, true);
  const baja1 = await c2.post("/api/auth/mfa/baja", { factor_id }); assert.equal(baja1.status, 401); assert.equal(baja1.cuerpo.codigo, "mfa_requerido", "con la sesión en aal1 no se puede ni intentar");
  const directo = await e.gotrue.fetch(`http://127.0.0.1:54399/auth/v1/factors/${factor_id}`, { method: "DELETE", headers: { apikey: "llave-publica-de-prueba-w6", authorization: `Bearer ${c2.jarra.get("fel_at")}` } }); assert.equal(directo.status, 422, "GoTrue también exige aal2");
  assert.equal((await e.bd.filas("select 1 from auth.mfa_factors where id = $1 and status::text = 'verified'", [factor_id])).length, 1, "el factor sigue");
  // baja con aal2: otras sesiones revocadas; el rol exige MFA → hay que REINSCRIBIR
  const b = await c.post("/api/auth/mfa/baja", { factor_id }); assert.equal(b.status, 200, b.texto); assert.equal(b.cuerpo.mfa_inscripcion, true, "el rol lo exige: el siguiente paso es reinscribir");
  assert.equal((await e.bd.filas("select 1 from auth.mfa_factors where id = $1", [factor_id])).length, 0);
  assert.equal((await c2.get("/api/estado")).status, 401, "las OTRAS sesiones de la persona se revocaron al quitar el factor");
  const g2 = await c.get("/api/estado"); assert.equal(g2.status, 403); assert.equal(g2.cuerpo.codigo, "mfa_inscripcion_requerida", "sin factor y con rol administrativo: otra vez a inscribir");
  const sinFactor = await c.post("/api/auth/mfa/baja", { factor_id }); assert.equal(sinFactor.status, 403, "sin factor y con rol administrativo, hasta la baja se rechaza: primero inscribir"); assert.equal(sinFactor.cuerpo.codigo, "mfa_inscripcion_requerida");
  // reinscripción: secreto NUEVO, mismo recorrido
  const re = await c.inscribirFactor(); assert.notEqual(re.semilla, secreto, "otro secreto"); assert.equal(re.r.cuerpo.autenticado, true); assert.equal((await c.get("/api/estado")).status, 200);
  assert.equal((await e.bd.filas("select 1 from auth.mfa_factors where user_id = $1 and status::text = 'unverified'", [PERSONAS.luis.id])).length, 0, "no quedan intentos a medias");
  // auditoría de la persona: cada paso, firmado por su identidad
  const evs = (await accesos(e, PERSONAS.luis.id)).map((x) => x.accion);
  for (const esperado of ["acceso.login_ok", "acceso.mfa_inscripcion_iniciada", "acceso.mfa_fallido", "acceso.mfa_inscrito", "acceso.mfa_baja"]) assert.ok(evs.includes(esperado), `${esperado} en ${evs}`);
  assert.ok((await accesos(e, PERSONAS.luis.id)).every((x) => x.empresa_id === EMPRESA), "registrados con SU empresa");
}});

Deno.test({ name: "cuentas · MFA: la plataforma sin factor también entra por inscripción (antes: 403 y sesión cerrada); roles no administrativos no son obligados; la inscripción tiene límite y un solo intento pendiente", ...o, fn: async () => {
  const e = await entornoAuth({ mfaRol: true }); await e.bd.ejecutar("update public.plataforma_parametros set valor = 1 where clave = 'plataforma_mfa_obligatoria'");   // en la nube la plataforma exige MFA (en la base local de pruebas parte en 0)
  const m2 = new Cliente(e), l = await m2.login("maestro2"); assert.equal(l.cuerpo.mfa_inscripcion, true, "maestro2 no tiene factor y la plataforma lo exige"); assert.equal((await m2.get("/api/plataforma/resumen")).status, 403);
  const r = await m2.inscribirFactor(); assert.equal(r.r.cuerpo.autenticado, true); assert.equal((await m2.get("/api/plataforma/resumen")).status, 200, "con aal2 ya opera");
  assert.ok((await accesos(e, PERSONAS.maestro2.id)).every((x) => x.empresa_id === null), "la plataforma se registra sin empresa");
  // un rol NO administrativo (emisor) entra sin factor aunque la política por rol esté encendida; puede inscribirlo voluntariamente
  const ma = new Cliente(e), lm = await ma.login("marta"); assert.equal(lm.cuerpo.autenticado, true, "emisor: sin obligación"); assert.equal((await ma.get("/api/estado")).status, 200);
  const rm = await ma.inscribirFactor(); assert.equal(rm.r.cuerpo.autenticado, true);
  // un administrador: la inscripción está limitada (5/min) y solo queda UN intento pendiente
  const c = new Cliente(e); await c.login("luis");
  for (let i = 0; i < 5; i++) assert.equal((await c.pedir("POST", "/api/auth/mfa/inscribir", {}, {}, { exento: true })).status, 200);
  assert.equal((await e.bd.filas("select 1 from auth.mfa_factors where user_id = $1 and status::text = 'unverified'", [PERSONAS.luis.id])).length, 1, "cada nuevo intento descarta el anterior sin verificar");
  const lim = await c.post("/api/auth/mfa/inscribir", {}); assert.equal(lim.status, 429); assert.equal(lim.cuerpo.codigo, "limite"); assert.ok(Number(lim.res.headers.get("retry-after")) >= 1);
  // sin sesión: nada
  assert.equal((await new Cliente(e).post("/api/auth/mfa/inscribir", {})).status, 401);
  assert.equal((await new Cliente(e).get("/api/auth/cuenta")).status, 401);
}});

Deno.test({ name: "cuentas · MFA: con MFA por rol APAGADO (valor por omisión de las pruebas de W6) el administrador sin factor entra como antes y la base le niega lo sensible", ...o, fn: async () => {
  const e = await entornoAuth(), c = new Cliente(e); const l = await c.login("luis"); assert.equal(l.cuerpo.autenticado, true); assert.equal(l.cuerpo.mfa_inscripcion, undefined);
  assert.equal((await c.post("/api/establecimientos", { codigo_sat: "92", nombre: "No debe crearse" })).status, 403, "lo sensible lo exige la base (aal2)");
  const r = await c.inscribirFactor(); assert.equal(r.r.cuerpo.autenticado, true, "puede inscribir su factor voluntariamente"); assert.equal((await c.post("/api/establecimientos", { codigo_sat: "92", nombre: "Ahora sí" })).status, 200);
}});

// ====================================================================================================================== 2) contraseña
Deno.test({ name: "cuentas · cambio de contraseña: exige la actual, política de longitud/comunes, límite de intentos, revoca las demás sesiones y deja la actual", ...o, fn: async () => {
  const t = ahoraFalso(), e = await entornoAuth({ ahora: t }), a = new Cliente(e), b = new Cliente(e); await a.entrar("pedro"); await b.entrar("pedro"); assert.equal(sesionesDe(e, "pedro").length, 2);
  const cambiar = (cl: Cliente, actual: string, nueva: string) => cl.post("/api/auth/clave/cambiar", { actual, nueva });
  const antes = e.cuentasSim.llamadas.cambiarClave;
  // política: corta, común, igual a la actual, con el correo o el nombre; NO llega a GoTrue
  for (const [nueva, codigo] of [["corta1", "clave_corta"], ["Abcd1234567", "clave_corta"], ["password1234", "clave_debil"], ["aaaaaaaaaaaaaaaa", "clave_debil"], ["abcdefghijklmnop", "clave_debil"], [claveDe("pedro"), "clave_igual"], ["x".repeat(80), "clave_larga"], ["pedro-pedro-pedro-2026", "clave_debil"]] as const) {
    const r = await cambiar(a, claveDe("pedro"), nueva); assert.equal(r.status, 422, `${nueva}: ${r.texto}`); assert.equal(r.cuerpo.codigo, codigo, nueva);
  }
  assert.equal(e.cuentasSim.llamadas.cambiarClave, antes, "una contraseña rechazada por la política no llega a GoTrue");
  // la actual incorrecta: 403, la contraseña no cambia, queda auditado
  const mal = await cambiar(a, "no-es-la-actual-0123", claveNueva); assert.equal(mal.status, 403); assert.equal(mal.cuerpo.codigo, "clave_actual_incorrecta");
  assert.equal(e.cuentasSim.llamadas.cambiarClave, antes); assert.equal((await new Cliente(e).login("pedro")).status, 200, "la contraseña de siempre sigue sirviendo");
  assert.ok((await accesos(e, PERSONAS.pedro.id)).some((x) => x.accion === "acceso.clave_cambio_fallido"));
  // éxito: cambia, cierra la sesión de B (y solo esa), la de comprobación no queda abierta
  const sesionesAntes = sesionesDe(e, "pedro").length;
  const ok = await cambiar(a, claveDe("pedro"), claveNueva); assert.equal(ok.status, 200, ok.texto); assert.equal(ok.cuerpo.ok, true);
  assert.equal((await a.get("/api/estado")).status, 200, "esta sesión sigue"); const bx = await b.get("/api/estado"); assert.equal(bx.status, 401); assert.equal(bx.cuerpo.codigo, "no_sesion", "la otra sesión se revocó");
  assert.ok(sesionesAntes >= 2 && sesionesDe(e, "pedro").length === 1, "solo queda la sesión actual (la de comprobación de la contraseña se cerró)");
  assert.equal((await new Cliente(e).login("pedro")).status, 401, "la contraseña vieja ya no sirve"); const nuevo = new Cliente(e); assert.equal((await nuevo.loginCon(e.correos.pedro, claveNueva)).status, 200, "la nueva sí");
  assert.ok((await accesos(e, PERSONAS.pedro.id)).some((x) => x.accion === "acceso.clave_cambiada"));
  secretos.add(claveNueva);
  // fuerza bruta de la actual con una sesión robada: 5 intentos por minuto aunque la nueva sea válida
  t.avanzar(61_000); for (let i = 0; i < 5; i++) assert.equal((await cambiar(a, `mala-${i}-0123456789`, claveNueva2)).status, 403);
  const frenado = await cambiar(a, claveNueva, claveNueva2); assert.equal(frenado.status, 429, "el 6.º intento se frena aunque la actual sea la correcta"); assert.equal(frenado.cuerpo.codigo, "limite");
  t.avanzar(61_000); assert.equal((await cambiar(a, claveNueva, claveNueva2)).status, 200, "pasada la ventana, funciona");
  // sin sesión, sin CSRF, con MFA pendiente
  assert.equal((await new Cliente(e).post("/api/auth/clave/cambiar", { actual: "x", nueva: claveNueva })).status, 401);
  assert.equal((await a.pedir("POST", "/api/auth/clave/cambiar", { actual: claveNueva2, nueva: claveNueva }, { origin: "http://evil.example" })).status, 403, "CSRF: origen ajeno");
  assert.equal((await a.pedir("POST", "/api/auth/clave/cambiar", { actual: claveNueva2, nueva: claveNueva }, {}, { sinCsrf: true })).status, 403, "CSRF: sin cabecera propia");
  const an = new Cliente(e); await an.login("ana"); assert.equal((await an.post("/api/auth/clave/cambiar", { actual: claveDe("ana"), nueva: claveNueva })).status, 401, "con factor y en aal1 hay que pasar el código primero");
  assert.equal(validarClave("Una-frase-correcta-de-largo-suficiente"), null);
}});

Deno.test({ name: "cuentas · recuperación: respuesta GENÉRICA (exista o no), enlace de un solo uso con vencimiento, política ANTES de gastarlo, revoca TODAS las sesiones, no inicia sesión y la MFA sigue en pie", ...o, fn: async () => {
  const t = ahoraFalso(), e = await entornoAuth({ ahora: t }), c = new Cliente(e);
  const pedirRec = (cl: Cliente, correo: string) => cl.post("/api/auth/recuperar", { correo });
  const existe = await pedirRec(c, e.correos.ana), noExiste = await pedirRec(c, "nadie@demo.example");
  assert.equal(existe.status, 200); assert.equal(noExiste.status, 200); assert.deepEqual(existe.cuerpo, noExiste.cuerpo, "misma respuesta exista o no la cuenta"); assert.equal(existe.cookies.length, 0);
  assert.equal(e.correosSim.length, 1, "solo la cuenta real recibe un correo (por el buzón SIMULADO)"); assert.equal(e.correosSim[0].para, e.correos.ana); assert.equal(e.correosSim[0].tipo, "recovery");
  assert.ok(e.correosSim[0].enlace.startsWith(`${APP_URL}#/recuperar?token_hash=`), "el token va en el FRAGMENTO de la dirección (no viaja a ningún servidor)"); assert.ok(!e.correosSim[0].enlace.includes(claveDe("ana")));
  const huellas = (await accesos(e, null)).filter((x) => x.accion === "acceso.recuperacion_solicitada"); assert.equal(huellas.length, 2, "ambas se registran SIN actor"); assert.ok(huellas.every((x) => /^[0-9a-f]{16}$/.test(x.entidad_id) && x.actor_user_id === null), "solo la huella del correo");
  assert.notEqual(huellas[0].entidad_id, huellas[1].entidad_id);
  // un segundo pedido enseguida: GoTrue lo limita (1/min por cuenta); la respuesta sigue siendo la MISMA y no sale otro correo
  const otra = await pedirRec(c, e.correos.ana); assert.equal(otra.status, 200); assert.deepEqual(otra.cuerpo, existe.cuerpo); assert.equal(e.correosSim.length, 1);
  // límites por correo (3/hora, igual exista o no) y por IP (10/min): se responde igual, SIN enviar, y queda registrado
  t.avanzar(61_000); assert.equal((await pedirRec(c, e.correos.ana)).status, 200); assert.equal(e.correosSim.length, 2); t.avanzar(61_000);
  const lc = await pedirRec(c, e.correos.ana); assert.equal(lc.status, 200); assert.deepEqual(lc.cuerpo, existe.cuerpo, "al pasar el límite por correo la respuesta no cambia"); assert.equal(e.correosSim.length, 2, "pero no sale otro correo");
  assert.ok((await accesos(e, null)).some((x) => x.accion === "acceso.recuperacion_bloqueada"));
  t.avanzar(3_700_000); for (let i = 0; i < 10; i++) assert.equal((await pedirRec(c, `otro${i}@demo.example`)).status, 200);
  const ipl = await pedirRec(c, "x1@demo.example"); assert.equal(ipl.status, 429, "10 pedidos por minuto por dirección: el 11.º se frena"); assert.equal(ipl.cuerpo.codigo, "limite");
  t.avanzar(61_000);
  for (const mal of [{}, { correo: "sin-arroba" }, { correo: 5 }, { correo: "a@" }]) assert.equal((await c.post("/api/auth/recuperar", mal)).status, 400);
  assert.equal((await pedirRec(c, e.correos.ana)).status, 200); assert.equal(e.correosSim.filter((x) => x.para === e.correos.ana).length, 3, "un enlace nuevo (los anteriores vencieron con la hora)");
  // ---- restablecer: sesiones abiertas de Ana (con factor) y de Pedro antes del restablecimiento
  const abierta = new Cliente(e); await abierta.entrar("ana"); assert.equal((await abierta.get("/api/estado")).status, 200);
  const enlace = enlaceDe(e, e.correos.ana, "recovery");
  const rest = (token: string, nueva: string, cl = new Cliente(e)) => cl.post("/api/auth/recuperar/restablecer", { token, nueva });
  // contraseña débil: se rechaza ANTES de gastar el enlace (que sigue sirviendo)
  const verificarAntes = e.cuentasSim.llamadas.verificar;
  for (const [nueva, cod] of [["corta1", "clave_corta"], ["password1234", "clave_debil"]] as const) { const r = await rest(enlace.token, nueva); assert.equal(r.status, 422); assert.equal(r.cuerpo.codigo, cod); }
  assert.equal(e.cuentasSim.llamadas.verificar, verificarAntes, "el enlace no se tocó"); assert.equal(e.cuentasSim.otps.get(enlace.token)!.usado, false);
  const ok = await rest(enlace.token, claveNueva); assert.equal(ok.status, 200, ok.texto); assert.equal(ok.cuerpo.ok, true);
  assert.ok(!ok.cookies.some((x) => /fel_at=[^;]+[A-Za-z0-9]/.test(x) && !/Max-Age=0/.test(x)), "NO se abre sesión: ninguna cookie de acceso nueva"); assert.ok(ok.cookies.every((x) => /Max-Age=0/.test(x)), "y se borran las cookies del navegador");
  assert.equal(sesionesDe(e, "ana").length, 0, "TODAS las sesiones de la persona se revocaron (la de recuperación y la que estaba abierta)"); assert.equal((await abierta.get("/api/estado")).status, 401);
  assert.equal((await new Cliente(e).login("ana")).status, 401, "la contraseña vieja no sirve");
  const pos = new Cliente(e), lp = await pos.loginCon(e.correos.ana, claveNueva); assert.equal(lp.status, 200); assert.equal(lp.cuerpo.autenticado, false, "tras restablecer NO se entra solo: sigue pidiendo el código"); assert.equal(lp.cuerpo.mfa_requerido, true);
  assert.equal((await pos.get("/api/estado")).status, 401); assert.equal((await pos.mfa(await totpAhora("ana", e.ahora()))).cuerpo.autenticado, true, "con la contraseña nueva y el código, entra");
  secretos.add(claveNueva);
  // reutilización, vencimiento, inventado, de otro tipo: el MISMO 410
  const reuso = await rest(enlace.token, claveNueva2); assert.equal(reuso.status, 410); assert.equal(reuso.cuerpo.codigo, "enlace_invalido");
  t.avanzar(61_000); await pedirRec(c, e.correos.luis); const e2 = enlaceDe(e, e.correos.luis, "recovery"); t.avanzar(3_700_000);
  const venc = await rest(e2.token, claveNueva2); assert.equal(venc.status, 410); assert.deepEqual(venc.cuerpo, reuso.cuerpo, "vencido: el mismo mensaje que usado");
  const inv = await rest("inventado-0123456789abcdef", claveNueva2); assert.equal(inv.status, 410); assert.deepEqual(inv.cuerpo, reuso.cuerpo, "inventado: el mismo mensaje");
  assert.equal((await rest("corto", claveNueva2)).status, 410); assert.equal((await new Cliente(e).post("/api/auth/recuperar/restablecer", { nueva: claveNueva2 })).status, 410);
  const ev = (await accesos(e, null)).map((x) => x.accion); assert.ok(ev.includes("acceso.recuperacion_invalida")); assert.ok((await accesos(e, PERSONAS.ana.id)).some((x) => x.accion === "acceso.clave_restablecida"), "el restablecimiento se firma con la identidad de la sesión de recuperación");
  // enlace PREDETERMINADO de Supabase (plan Free sin SMTP propio): regresa con la sesión de recuperación («acceso»); Supabase Auth la valida y solo permite cambiar la contraseña de SU dueño
  t.avanzar(61_000);
  { const dueno = new Cliente(e); assert.equal((await dueno.login("pedro")).status, 200); const acceso = dueno.jarra.get("fel_at"); assert.ok(acceso, "hay un access token de la sesión");
    const viaAcceso = (a: string, nueva: string) => new Cliente(e).post("/api/auth/recuperar/restablecer", { acceso: a, nueva });
    assert.equal((await viaAcceso("no-es-un-jwt", claveNueva2)).status, 410, "algo que no parece un JWT: mismo mensaje");
    assert.equal((await viaAcceso("aaaaaaaaaaaa.bbbbbbbbbbbb.cccccccccccc", claveNueva2)).status, 410, "un JWT inventado lo rechaza Supabase Auth: mismo mensaje");
    assert.equal((await viaAcceso(acceso!, "corta1")).status, 422, "la política de contraseñas rige igual");
    const okA = await viaAcceso(acceso!, claveNueva2); assert.equal(okA.status, 200, okA.texto); assert.equal(okA.cuerpo.ok, true);
    secretos.add(claveNueva2);
    assert.equal((await new Cliente(e).login("pedro")).status, 401, "la contraseña de siempre ya no sirve");
    const nuevo = await new Cliente(e).loginCon(e.correos.pedro, claveNueva2); assert.equal(nuevo.status, 200, "con la contraseña nueva entra"); assert.equal(nuevo.cuerpo.autenticado, true);
    assert.equal((await dueno.get("/api/estado")).status, 401, "la sesión usada para restablecer quedó revocada"); }
  // fuerza bruta de tokens: 5 por minuto el MISMO token; 10 por minuto por IP en total
  t.avanzar(61_000); for (let i = 0; i < 5; i++) assert.equal((await rest("adivinando-el-mismo-token-01", claveNueva2)).status, 410);
  assert.equal((await rest("adivinando-el-mismo-token-01", claveNueva2)).status, 429, "el 6.º intento con el mismo token se frena");
  t.avanzar(61_000); for (let i = 0; i < 10; i++) assert.equal((await rest(`token-distinto-numero-${i}-abcdef`, claveNueva2)).status, 410);
  assert.equal((await rest("token-distinto-numero-99-abcdef", claveNueva2)).status, 429, "y 10 por minuto por dirección");
  // un enlace de INVITACIÓN no sirve como recuperación
  t.avanzar(61_000); assert.equal((await pos.post("/api/auth/invitaciones", { correo: "soloinvita@demo.example", rol: "lector" })).status, 200); const tipoMal = enlaceDe(e, "soloinvita@demo.example", "invite");
  assert.equal((await rest(tipoMal.token, claveNueva2)).status, 410, "un enlace de INVITACIÓN no sirve como recuperación (otro tipo)");
}});

// ====================================================================================================================== 3) invitaciones
Deno.test({ name: "cuentas · invitaciones: la base decide permiso, aal2 y jerarquía; el correo sale por Auth desde nexa-sys; la aceptación define contraseña y deja el rol de la invitación; el MFA según rol; sin oráculo de cuentas", ...o, fn: async () => {
  const e = await entornoAuth({ mfaRol: true }), ana = new Cliente(e); await ana.entrar("ana");
  const invitar = (cl: Cliente, correo: string, rol: string, extra: Record<string, unknown> = {}) => cl.post("/api/auth/invitaciones", { correo, rol, ...extra });
  // quién puede: marta (emisor) no; luis (administrador, sin aal2) no; un administrador no crea propietarios ni administradores
  const mar = new Cliente(e); await mar.entrar("marta"); const r0 = await invitar(mar, "x1@invitado.example", "lector"); assert.equal(r0.status, 403, `emisor: ${r0.texto}`);
  const lui = new Cliente(e); await lui.login("luis"); await lui.inscribirFactor(); assert.equal((await invitar(lui, "x2@invitado.example", "propietario")).status, 403, "un administrador no crea propietarios"); assert.equal((await invitar(lui, "x2@invitado.example", "administrador")).status, 403, "ni administradores");
  assert.equal((await invitar(lui, "x2@invitado.example", "emisor")).status, 200, "pero sí un emisor");
  for (const mal of [{ correo: "sin-arroba", rol: "lector" }, { correo: "a@b.example", rol: "superusuario" }, { correo: "a@b.example", rol: "lector", permisos_extra: "no-lista" }, { correo: "a@b.example", rol: "lector", permisos_extra: ["MAYUS!"] }]) assert.equal((await ana.post("/api/auth/invitaciones", mal)).status, 400, JSON.stringify(mal));
  assert.equal((await new Cliente(e).post("/api/auth/invitaciones", { correo: "a@b.example", rol: "lector" })).status, 401, "sin sesión no se invita");
  // sin aal2 (ana en otra sesión con factor, aún aal1): ni siquiera llega
  const ana1 = new Cliente(e); await ana1.login("ana"); assert.equal((await invitar(ana1, "x3@invitado.example", "lector")).status, 401);
  // éxito: invitación en la base, cuenta de Auth SIN contraseña y correo por el buzón simulado
  const correo = "nueva.emisora@invitado.example", inv = await invitar(ana, correo, "emisor"); assert.equal(inv.status, 200, inv.texto); assert.match(String(inv.cuerpo.invitacion_id), /^[0-9a-f-]{36}$/);
  assert.equal(e.cuentasSim.llamadas.invitar >= 2, true, "la API de administración la llamó nexa-sys (no la función de usuarios)");
  const fila = (await e.bd.filas<{ estado: string; rol: string; empresa_id: string; email: string }>("select estado, rol, empresa_id, email from public.invitaciones where id = $1", [inv.cuerpo.invitacion_id]))[0]; assert.deepEqual(fila, { estado: "pendiente", rol: "emisor", empresa_id: EMPRESA, email: correo }, "la empresa es la de quien invita");
  const u = e.gotrue.internos.porCorreo.get(correo)!; assert.ok(u && u.clave === undefined && u.confirmado === false, "cuenta creada SIN contraseña y sin confirmar"); assert.equal((await new Cliente(e).loginCon(correo, "cualquiera-0123456789")).status, 401, "no se puede entrar sin definir la contraseña");
  const mail = enlaceDe(e, correo, "invite"); assert.ok(mail.enlace.startsWith(`${APP_URL}#/invitacion?token_hash=`));
  // el formulario NO es un oráculo: invitar a una cuenta que ya existe da la MISMA respuesta (sin correo)
  const yaExiste = await invitar(ana, e.correos.pedro, "lector"); assert.equal(yaExiste.status, 200); assert.equal(yaExiste.cuerpo.mensaje, inv.cuerpo.mensaje); assert.equal(e.correosSim.filter((x) => x.para === e.correos.pedro).length, 0, "ya tenía cuenta: sin correo");
  assert.equal((await invitar(ana, correo, "lector")).status, 409, "ya hay una invitación pendiente para ese correo");
  // ---- aceptar: política ANTES de gastar el enlace; rol y empresa NO se eligen
  const acep = (token: string, clave: string, extra: Record<string, unknown> = {}, cl = new Cliente(e)) => cl.post("/api/auth/invitacion/aceptar", { token, clave, nombre: "Nueva Emisora", ...extra });
  const v0 = e.cuentasSim.llamadas.verificar; assert.equal((await acep(mail.token, "corta")).status, 422); assert.equal((await acep(mail.token, "password1234")).status, 422); assert.equal(e.cuentasSim.llamadas.verificar, v0, "el enlace no se gastó");
  assert.equal((await acep(mail.token, claveNueva, { nombre: "x" })).status, 400, "nombre no válido");
  const nuevaPersona = new Cliente(e), a1 = await acep(mail.token, claveNueva, { rol: "propietario", empresa: EMPRESA2, p_empresa: EMPRESA2, empresa_id: EMPRESA2 }, nuevaPersona); assert.equal(a1.status, 200, a1.texto);
  assert.equal(a1.cuerpo.autenticado, true, "emisor: no se le exige MFA"); assert.equal(a1.cuerpo.rol, "emisor", "el rol es el de la invitación (el cuerpo no lo elige)"); assert.equal(a1.cuerpo.nombre, "Nueva Emisora");
  const mi = (await e.bd.filas<{ rol: string; empresa_id: string }>("select m.rol, m.empresa_id from public.miembros m join auth.users au on au.id = m.user_id where au.email = $1", [correo])); assert.deepEqual(mi, [{ rol: "emisor", empresa_id: EMPRESA }], "solo la membresía de la invitación, en la empresa de quien invitó");
  assert.equal((await e.bd.filas<{ estado: string }>("select estado from public.invitaciones where id = $1", [inv.cuerpo.invitacion_id]))[0].estado, "aceptada");
  assert.equal(u.confirmado, true); assert.equal(u.clave, claveNueva); const est = await nuevaPersona.get("/api/estado"); assert.equal(est.status, 200); assert.equal((est.cuerpo.empresa as { id: string }).id, EMPRESA);
  const salir = new Cliente(e); assert.equal((await salir.loginCon(correo, claveNueva)).cuerpo.autenticado, true, "después entra con su contraseña");
  const evs = (await accesos(e, u.id)).map((x) => x.accion); assert.ok(evs.includes("acceso.invitacion_aceptada")); assert.ok((await e.bd.filas("select 1 from public.auditoria where accion = 'invitacion.aceptar' and actor_user_id = $1 and empresa_id = $2", [u.id, EMPRESA])).length === 1, "la aceptación la audita la base con la identidad de la persona");
  secretos.add(claveNueva);
  // reutilización del enlace
  const reuso = await acep(mail.token, claveNueva2); assert.equal(reuso.status, 410); assert.equal(reuso.cuerpo.codigo, "enlace_invalido"); assert.equal(u.clave, claveNueva, "la contraseña no cambió");
  // ---- establecimiento en la invitación (opcional): válido y de SU empresa; se asigna al aceptar
  const estA = ((await ana.get("/api/estado")).cuerpo.establecimientos as { id: string }[])[0].id, estB = (await e.bd.filas<{ id: string }>("select id from public.establecimientos where empresa_id = $1 limit 1", [EMPRESA2]))[0].id;
  assert.equal((await invitar(ana, "e1@invitado.example", "emisor", { establecimiento_id: "no-uuid" })).status, 400, "establecimiento mal formado");
  const ajeno = await invitar(ana, "e1@invitado.example", "emisor", { establecimiento_id: estB }); assert.equal(ajeno.status, 422, `un establecimiento de OTRA empresa se rechaza: ${ajeno.texto}`); assert.equal(e.correosSim.filter((x) => x.para === "e1@invitado.example").length, 0, "y no se envió nada");
  assert.equal((await e.bd.filas("select 1 from public.invitaciones where email = 'e1@invitado.example'")).length, 0, "ni quedó una invitación a medias");
  const conEst = await invitar(ana, "emisor.est@invitado.example", "emisor", { establecimiento_id: estA }); assert.equal(conEst.status, 200, conEst.texto);
  const mE = enlaceDe(e, "emisor.est@invitado.example", "invite"), pE = new Cliente(e); assert.equal((await acep(mE.token, claveNueva, { nombre: "Emisor Con Sucursal" }, pE)).status, 200);
  assert.deepEqual(await e.bd.filas("select ue.establecimiento_id, ue.predeterminado, ue.creado_por from public.usuario_establecimientos ue join auth.users au on au.id = ue.user_id where au.email = 'emisor.est@invitado.example' and ue.revocado_en is null"), [{ establecimiento_id: estA, predeterminado: true, creado_por: PERSONAS.ana.id }], "el establecimiento de la invitación quedó asignado, a nombre de quien invitó");
  // ---- rol administrativo: define contraseña y luego DEBE inscribir su MFA
  const correoA = "nuevo.admin@invitado.example"; assert.equal((await invitar(ana, correoA, "administrador")).status, 200); const mA = enlaceDe(e, correoA, "invite");
  const cA = new Cliente(e), aA = await acep(mA.token, claveNueva2, { nombre: "Nuevo Admin" }, cA); assert.equal(aA.status, 200, aA.texto); assert.equal(aA.cuerpo.autenticado, false); assert.equal(aA.cuerpo.mfa_inscripcion, true, "su rol exige MFA");
  assert.equal((await cA.get("/api/estado")).status, 403); const insA = await cA.inscribirFactor(); assert.equal(insA.r.cuerpo.autenticado, true); assert.equal((await cA.get("/api/estado")).status, 200);
  secretos.add(claveNueva2);
}});

Deno.test({ name: "cuentas · invitaciones: vencida, revocada, vencida en la base, otra empresa, cuenta que ya existía; sin registro libre y sin llave de administración en nexa-api", ...o, fn: async () => {
  const t = ahoraFalso(), e = await entornoAuth({ ahora: t, mfaRol: true, cuentasSim: { otpMs: 24 * 3_600_000 } }), ana = new Cliente(e), sofia = new Cliente(e); await ana.entrar("ana"); await sofia.login("sofia"); await sofia.inscribirFactor().catch(() => {});
  const invitar = (cl: Cliente, correo: string, rol: string) => cl.post("/api/auth/invitaciones", { correo, rol });
  const acep = (token: string, clave = claveNueva) => new Cliente(e).post("/api/auth/invitacion/aceptar", { token, clave });
  // vencida (el enlace de Auth venció)
  assert.equal((await invitar(ana, "venc@invitado.example", "lector")).status, 200); const m1 = enlaceDe(e, "venc@invitado.example", "invite"); t.avanzar(25 * 3_600_000);
  const v = await acep(m1.token); assert.equal(v.status, 410); assert.equal(v.cuerpo.codigo, "enlace_invalido"); assert.equal(e.gotrue.internos.porCorreo.get("venc@invitado.example")!.clave, undefined, "no se fijó contraseña");
  // revocada: el enlace de Auth aún sirve, pero la base no tiene invitación vigente → sin membresía, sin contraseña, sin sesión
  const inv2 = await invitar(ana, "revoc@invitado.example", "lector"); assert.equal(inv2.status, 200); const m2 = enlaceDe(e, "revoc@invitado.example", "invite");
  const rev = await ana.post("/api/auth/invitaciones/revocar", { id: inv2.cuerpo.invitacion_id }); assert.equal(rev.status, 200, rev.texto);
  const r2 = await acep(m2.token); assert.equal(r2.status, 410); assert.equal(r2.cuerpo.codigo, "invitacion_no_vigente"); assert.equal(r2.cookies.filter((x) => !/Max-Age=0/.test(x)).length, 0, "ninguna sesión");
  const u2 = e.gotrue.internos.porCorreo.get("revoc@invitado.example")!; assert.equal(u2.clave, undefined, "no se fijó contraseña"); assert.equal((await e.bd.filas("select 1 from public.miembros m join auth.users au on au.id = m.user_id where au.email = 'revoc@invitado.example'")).length, 0, "sin membresía");
  assert.equal([...e.gotrue.sesiones].filter(([, s]) => s.userId === u2.id).length, 0, "las sesiones abiertas para validar el enlace se cerraron");
  // vencida en la BASE (7 días) aunque el enlace de Auth siga vigente
  assert.equal((await invitar(ana, "venc7@invitado.example", "lector")).status, 200); const m3 = enlaceDe(e, "venc7@invitado.example", "invite"); await e.bd.ejecutar("update public.invitaciones set expira_en = now() - interval '1 day' where email = 'venc7@invitado.example'");
  const r3 = await acep(m3.token); assert.equal(r3.status, 410); assert.equal(r3.cuerpo.codigo, "invitacion_no_vigente");
  // otra empresa: Ana no puede revocar la de Sofía; la invitación de Sofía solo da acceso a SU empresa
  const invS = await invitar(sofia, "deb@invitado.example", "lector"); const okS = invS.status === 200; if (okS) {
    assert.equal((await ana.post("/api/auth/invitaciones/revocar", { id: invS.cuerpo.invitacion_id })).status, 404, "otra empresa: no existe para Ana");
    const mS = enlaceDe(e, "deb@invitado.example", "invite"), pS = new Cliente(e); const rS = await pS.post("/api/auth/invitacion/aceptar", { token: mS.token, clave: claveNueva }); assert.equal(rS.status, 200, rS.texto);
    assert.deepEqual(await e.bd.filas("select m.empresa_id from public.miembros m join auth.users au on au.id = m.user_id where au.email = 'deb@invitado.example'"), [{ empresa_id: EMPRESA2 }], "solo la empresa B");
  }
  assert.equal((await ana.post("/api/auth/invitaciones/revocar", { id: crypto.randomUUID() })).status, 404); assert.equal((await ana.post("/api/auth/invitaciones/revocar", { id: "no-uuid" })).status, 400);
  // cuenta que YA existía y no tiene empresa: no recibe correo; ve su invitación al iniciar sesión y queda vinculada con el rol invitado
  const existente = "existente@invitado.example"; e.gotrue.internos.usuarios.push({ id: crypto.randomUUID(), correo: existente, clave: claveNueva2, confirmado: true }); const ux = e.gotrue.internos.usuarios.at(-1)!; e.gotrue.internos.porCorreo.set(existente, ux); e.gotrue.internos.porId.set(ux.id, ux);
  await e.bd.ejecutar("insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())", [ux.id, existente]);
  const n0 = e.correosSim.length; assert.equal((await invitar(ana, existente, "emisor")).status, 200); assert.equal(e.correosSim.length, n0, "sin correo: ya tenía cuenta");
  const cx = new Cliente(e), lx = await cx.loginCon(existente, claveNueva2); assert.equal(lx.status, 200, lx.texto); assert.equal(lx.cuerpo.autenticado, true, "la invitación vigente se aceptó con SU sesión"); assert.equal(lx.cuerpo.rol, "emisor");
  assert.deepEqual(await e.bd.filas("select rol, empresa_id from public.miembros where user_id = $1", [ux.id]), [{ rol: "emisor", empresa_id: EMPRESA }]);
  // sin registro libre
  for (const ruta of ["/api/auth/registro", "/api/auth/signup", "/api/auth/invitacion/crear", "/api/auth/__proto__", "/api/auth/constructor", "/api/auth/invitaciones/aceptar"]) assert.equal((await ana.post(ruta, { correo: "libre@x.example", clave: claveNueva })).status, 404, ruta);
  assert.equal((await e.gotrue.fetch("http://127.0.0.1:54399/auth/v1/signup", { method: "POST", headers: { apikey: "llave-publica-de-prueba-w6" }, body: "{}" })).status, 404, "el simulador de Auth no ofrece alta pública (en el real: «Allow new users to sign up» desactivado)");
  // la función de usuarios SIN nexa-sys no puede invitar y no toca la API de administración
  const e2 = await entornoAuth({ sinInvitaciones: true }), a2 = new Cliente(e2); await a2.entrar("ana"); const n = e2.cuentasSim.llamadas.invitar;
  assert.equal((await a2.post("/api/auth/invitaciones", { correo: "z@invitado.example", rol: "lector" })).status, 404); assert.equal(e2.cuentasSim.llamadas.invitar, n, "nexa-api por sí sola jamás llama a la API de administración"); assert.equal(e2.contadores.sistema, 0);
  // y el límite de invitaciones por persona lo aplica nexa-sys
  const e3 = await entornoAuth({ limiteInvitar: { permitir: (() => { let k = 0; return () => (++k <= 2 ? { ok: true, reintentarEnS: 0 } : { ok: false, reintentarEnS: 30 }); })() } }), a3 = new Cliente(e3); await a3.entrar("ana");
  assert.equal((await a3.post("/api/auth/invitaciones", { correo: "l1@invitado.example", rol: "lector" })).status, 200); assert.equal((await a3.post("/api/auth/invitaciones", { correo: "l2@invitado.example", rol: "lector" })).status, 200); assert.equal((await a3.post("/api/auth/invitaciones", { correo: "l3@invitado.example", rol: "lector" })).status, 429);
  assert.ok(CLAVE_ADMIN.length > 20);
}});

Deno.test({ name: "cuentas · nexa-sys: el manejador de invitaciones solo acepta un JWT verificado, valida los datos, revoca la invitación si Auth falla y no filtra detalles", ...o, fn: async () => {
  const e = await entornoAuth(), ana = new Cliente(e); await ana.entrar("ana"); const jwt = ana.jarra.get("fel_at")!;
  const llamar = (cuerpo: unknown, h: Record<string, string> = { "x-usuario-jwt": `Bearer ${jwt}` }, metodo = "POST") => e.manejadorInvitaciones(new Request("http://127.0.0.1:54398/api/sys/v1/invitar", { method: metodo, headers: { "content-type": "application/json", ...h }, body: metodo === "GET" ? undefined : JSON.stringify(cuerpo) }));
  assert.equal((await llamar({}, {})).status, 401, "sin JWT"); assert.equal((await llamar({}, { "x-usuario-jwt": "Bearer basura" })).status, 401, "JWT inválido");
  assert.equal((await llamar({}, { authorization: `Bearer ${jwt}` })).status, 401, "el JWT debe venir en x-usuario-jwt"); assert.equal((await llamar({}, undefined, "GET")).status, 404);
  const cl = ana.jarra.get("fel_at")!.split("."), forjado = `${cl[0]}.${btoa(JSON.stringify({ ...JSON.parse(atob(cl[1].replace(/-/g, "+").replace(/_/g, "/"))), sub: PERSONAS.luis.id })).replace(/=+$/, "")}.${cl[2]}`; assert.equal((await llamar({ correo: "a@b.example", rol: "lector" }, { "x-usuario-jwt": `Bearer ${forjado}` })).status, 401, "payload alterado");
  for (const mal of [{ correo: "a@b.example", rol: "lector", permisos_extra: ["x".repeat(100)] }, { correo: "a@b.example", rol: "dios" }, { correo: 5, rol: "lector" }, { correo: "a@b.example", rol: "lector", permisos_extra: new Array(30).fill("a.b.c") }]) assert.equal((await llamar(mal)).status, 400);
  assert.equal((await llamar({ correo: "a@b.example", rol: "lector", p_empresa: EMPRESA2, empresa: EMPRESA2 })).status, 200, "los campos de empresa del cuerpo se ignoran: la base usa la membresía");
  assert.equal((await e.bd.filas<{ empresa_id: string }>("select empresa_id from public.invitaciones where email = 'a@b.example'"))[0].empresa_id, EMPRESA);
  // si Auth falla (llave de administración mala), la invitación recién creada se REVOCA y no se filtran detalles
  e.fallas.add("/invite"); const f = await llamar({ correo: "caida@b.example", rol: "lector" }); assert.equal(f.status, 502); const tx = await f.text(); assert.ok(!/ECONN|127\.0\.0\.1|llave|clave/i.test(tx), tx);
  assert.equal((await e.bd.filas<{ estado: string }>("select estado from public.invitaciones where email = 'caida@b.example'"))[0].estado, "revocada", "no queda una invitación huérfana"); e.fallas.delete("/invite");
}});

// ====================================================================================================================== 4) fel_auditar con JWT
Deno.test({ name: "auditoría con Supabase Auth: `fel_auditar` dentro de una petición la firma el JWT (antes 403) en TODAS las rutas que auditan; actor y empresa no se aceptan del cliente", ...o, fn: async () => {
  const e = await entornoAuth(), ana = new Cliente(e); await ana.entrar("ana");
  // ruta 1 (api.ts): fecha de emisión distinta de hoy
  const est = (await ana.get("/api/estado")).cuerpo as { clientes: { id: string }[]; establecimientos: { id: string }[] }; const fe = (await ana.get("/api/fecha-emision")).cuerpo as { hoy: string; minima: string };
  const doc = await ana.post("/api/documentos", { cliente_id: est.clientes[0].id, establecimiento_id: est.establecimientos[0].id, fecha: fe.minima, lineas: [{ descripcion: "Servicio auditado", cantidad: "1", precio_unitario: "10" }] });
  assert.equal(doc.status, 200, `la fecha distinta de hoy ya no falla cerrado: ${doc.texto}`); const id = (doc.cuerpo.documento as { id: string }).id;
  const au = await e.bd.filas<{ accion: string; actor_user_id: string; empresa_id: string; origen: string }>("select accion, actor_user_id, empresa_id, origen from public.auditoria where entidad = 'documento' and entidad_id = $1 and accion like 'documento.fecha_emision%'", [id]);
  assert.deepEqual(au, [{ accion: "documento.fecha_emision_fijada", actor_user_id: PERSONAS.ana.id, empresa_id: EMPRESA, origen: "fel-api" }], "actor = sub del JWT, empresa = la de la sesión");
  // ruta 2 (api_digifact.ts): consulta de NIT (auditoría «receptor.*»)
  const nit = await ana.post("/api/receptores/nit", { nit: "CF" }); assert.ok(nit.status < 500, `consulta de NIT: ${nit.status} ${nit.texto}`); assert.notEqual(nit.cuerpo.codigo, "FEL_NO_AUTORIZADO", nit.texto);
  // rutas 3 y 4 (digifact_entorno.ts y correo/servicio.ts usan la MISMA capa `conIdentidadDeSesion` con la petición en curso): se prueba la capa con el auditor real y el JWT de la petición
  const auditor = crearAuditorDataApi({ url: "http://127.0.0.1:54321", apikey: "llave-publica-de-prueba-w6", fetch: e.red }), jwt = ana.jarra.get("fel_at")!;
  const capa = conIdentidadDeSesion(e.bd, undefined, { auditarJwt: auditor });
  const dentro = <T,>(f: () => Promise<T>, ctx = { token: "auth", actor: PERSONAS.ana.id, empresa: EMPRESA as string | null, jwt: jwt as string | null }) => peticion.run(ctx, f);
  const antes = (await e.bd.filas<{ n: number }>("select count(*)::int n from public.auditoria where accion like 'correo.%' or accion like 'digifact_test.%'"))[0].n;
  await dentro(() => capa.rpc("fel_auditar", { p_empresa: EMPRESA, p_actor: PERSONAS.ana.id, p_accion: "digifact_test.documento_consultado", p_entidad: "documento", p_entidad_id: id, p_datos: JSON.stringify({ documento: id }) }));
  await dentro(() => capa.rpc("fel_auditar", { p_empresa: EMPRESA, p_actor: PERSONAS.ana.id, p_accion: "correo.aceptado", p_entidad: "documento", p_entidad_id: id, p_origen: "fel-correo", p_datos: JSON.stringify({ envio: "e1", destinatario: "c***@ejemplo.com" }) }));
  const nuevas = await e.bd.filas<{ accion: string; actor_user_id: string; empresa_id: string; datos: Record<string, unknown>; origen: string }>("select accion, actor_user_id, empresa_id, datos, origen from public.auditoria where accion in ('digifact_test.documento_consultado', 'correo.aceptado') order by id");
  assert.equal(nuevas.length, 2); assert.ok(nuevas.every((x) => x.actor_user_id === PERSONAS.ana.id && x.empresa_id === EMPRESA), "firmadas por la identidad del JWT"); assert.equal(typeof nuevas[1].datos, "object", "los datos se guardan como OBJETO, no como texto"); assert.equal(nuevas[1].origen, "fel-correo"); assert.ok(antes >= 0);
  // el servidor NO puede nombrar otra persona ni otra empresa; sin JWT no hay auditoría; el auditor rechaza cualquier campo de identidad
  await assert.rejects(() => dentro(() => capa.rpc("fel_auditar", { p_empresa: EMPRESA, p_actor: PERSONAS.marta.id, p_accion: "documento.prueba_x", p_entidad: "documento", p_entidad_id: "d" })), (x: unknown) => x instanceof ErrorIdentidad && /no es la de la sesión/.test((x as Error).message), "otra persona");
  await assert.rejects(() => dentro(() => capa.rpc("fel_auditar", { p_empresa: EMPRESA2, p_actor: PERSONAS.ana.id, p_accion: "documento.prueba_x", p_entidad: "documento", p_entidad_id: "d" })), (x: unknown) => x instanceof ErrorIdentidad, "otra empresa");
  await assert.rejects(() => dentro(() => capa.rpc("fel_auditar", { p_accion: "documento.prueba_x", p_entidad: "documento", p_entidad_id: "d" }), { token: "auth", actor: PERSONAS.ana.id, empresa: EMPRESA, jwt: null }), (x: unknown) => x instanceof ErrorIdentidad, "sin JWT");
  await assert.rejects(() => auditor({ p_accion: "documento.prueba_x", p_entidad: "documento", p_entidad_id: "d", p_actor: PERSONAS.marta.id }, jwt), /no permitido/, "el auditor no reenvía identidad");
  await assert.rejects(() => auditor({ p_accion: "documento.prueba_x", p_entidad: "documento", p_entidad_id: "d", p_empresa: EMPRESA2 }, jwt), /no permitido/);
  // la base: lista cerrada, y la persona que llama directamente a la Data API tampoco puede firmar por otra
  const dir = (cuerpo: Record<string, unknown>, t = jwt) => e.red("http://127.0.0.1:54321/rest/v1/rpc/auditar", { method: "POST", headers: { apikey: "llave-publica-de-prueba-w6", authorization: `Bearer ${t}`, "content-type": "application/json", "content-profile": "api" }, body: JSON.stringify(cuerpo) });
  assert.equal((await dir({ p_accion: "documento.prueba_directa", p_entidad: "documento", p_entidad_id: "d", p_actor: PERSONAS.marta.id })).status, 404, "la función no tiene parámetro de actor");
  const ex = await dir({ p_accion: "usuario.supervisor", p_entidad: "documento", p_entidad_id: "d" }); assert.equal(ex.status, 400); assert.match(await ex.text(), /acción de auditoría no permitida/);
  const sin = await e.red("http://127.0.0.1:54321/rest/v1/rpc/auditar", { method: "POST", headers: { apikey: "llave-publica-de-prueba-w6", "content-type": "application/json", "content-profile": "api" }, body: JSON.stringify({ p_accion: "documento.prueba_anon", p_entidad: "documento", p_entidad_id: "d" }) }); assert.ok(sin.status === 401 || sin.status === 403, `anónimo: ${sin.status}`);
  // persona de la plataforma: no audita «dentro de una empresa»
  const m = new Cliente(e); await m.entrar("maestro"); const dm = await dir({ p_accion: "documento.prueba_m", p_entidad: "documento", p_entidad_id: "d" }, m.jarra.get("fel_at")!); assert.equal(dm.status, 400); assert.match(await dm.text(), /es de una empresa/);
}});

Deno.test({ name: "registro de accesos: login, fallo, límite, MFA y cierre quedan registrados con huellas (sin correos completos, contraseñas, tokens ni IP en claro); los fallos no tienen actor", ...o, fn: async () => {
  const t = ahoraFalso(), e = await entornoAuth({ ahora: t }), c = new Cliente(e);
  await c.login("pedro", "mala-0123456789-xx"); await c.pedir("POST", "/api/auth/login", { correo: "nadie@demo.example", clave: "mala-0123456789-xx" });
  for (let i = 0; i < 4; i++) await c.login("pedro", `mala-${i}-0123456789`); await c.login("pedro", "mala-5-0123456789");   // la 6.ª ya es el límite
  t.avanzar(61_000); const ok = new Cliente(e); await ok.login("ana"); await ok.mfa("000000"); await ok.mfa(await totpAhora("ana", e.ahora())); await ok.pedir("POST", "/api/auth/logout", {});
  const anon = await accesos(e, null), evA = anon.map((x) => x.accion);
  assert.ok(evA.filter((x) => x === "acceso.login_fallido").length >= 2, `fallos sin actor: ${evA}`); assert.ok(evA.includes("acceso.login_bloqueado"), "el límite también se registra");
  assert.ok(anon.every((x) => x.actor_user_id === null && x.empresa_id === null && /^[0-9a-f]{16}$/.test(x.entidad_id)), "anónimos: sin actor ni empresa, solo la huella del correo");
  assert.notEqual(anon[0].entidad_id, anon[1].entidad_id, "correos distintos, huellas distintas"); assert.equal(anon[0].entidad_id, (await e.bd.filas<{ h: string }>("select entidad_id h from public.auditoria where accion = 'acceso.login_fallido' order by id limit 1"))[0].h);
  const ana = (await accesos(e, PERSONAS.ana.id)).map((x) => x.accion); for (const x of ["acceso.login_ok", "acceso.mfa_fallido", "acceso.mfa_ok", "acceso.logout"]) assert.ok(ana.includes(x), `${x} en ${ana}`);
  assert.ok((await e.bd.filas<{ n: number }>("select count(*)::int n from public.auditoria where origen = 'acceso' and actor_user_id is null and actor_email is not null"))[0].n === 0, "los eventos anónimos no llevan correo");
  const todo = JSON.stringify(await e.bd.filas("select accion, entidad, entidad_id, datos, origen from public.auditoria where origen = 'acceso'"));
  assert.ok(!/@|demo\.example|mala-|eyJ|127\.0\.0\.1/.test(todo), "ni correos, ni contraseñas, ni tokens, ni IP en claro en el registro"); for (const k of ["luis", "ana", "pedro"]) assert.ok(!todo.includes(claveDe(k)));
  assert.ok(e.salidasAcceso.every((s) => !/@|eyJ|mala-/.test(s)), "tampoco en lo que el BFF envió al registro");
  // un evento no permitido se rechaza en la base aunque el servidor lo pidiera
  await assert.rejects(() => e.bd.rpc("fel_acc_anonimo", { p_evento: "login_ok", p_datos: "{}" }), /evento de acceso no permitido/);
  const pe = new Cliente(e); await pe.login("pedro", claveDe("pedro")).catch(() => {}); t.avanzar(61_000); await pe.login("pedro"); await assert.rejects(() => e.dataApiDe(pe.jarra.get("fel_at")!)("registrar_acceso", { p_evento: "usuario.supervisor" }), /evento de acceso no permitido/, "una persona tampoco puede registrar eventos inventados");
}});

// ====================================================================================================================== 5) seguridad transversal
Deno.test({ name: "cuentas · seguridad: CSRF en todas las rutas nuevas, rutas inexistentes, métodos, cuerpo gigante y JWT inválido antes de tocar la base", ...o, fn: async () => {
  const e = await entornoAuth({ mfaRol: true }), c = new Cliente(e); await c.entrar("ana");
  const rutasPost = ["/api/auth/mfa/inscribir", "/api/auth/mfa/activar", "/api/auth/mfa/baja", "/api/auth/clave/cambiar", "/api/auth/recuperar", "/api/auth/recuperar/restablecer", "/api/auth/invitaciones", "/api/auth/invitaciones/revocar", "/api/auth/invitacion/aceptar"];
  for (const ruta of rutasPost) {
    assert.equal((await c.pedir("POST", ruta, {}, { origin: "http://evil.example" })).status, 403, `${ruta}: origen ajeno`); assert.equal((await c.pedir("POST", ruta, {}, {}, { sinCsrf: true })).status, 403, `${ruta}: sin cabecera propia`);
    assert.equal((await c.pedir("POST", ruta, {}, { origin: "null" })).status, 403, `${ruta}: origen null`);
  }
  assert.equal((await c.get("/api/auth/clave/cambiar")).status, 404, "una ruta de escritura no responde a GET"); for (const raro of ["constructor", "__proto__", "toString", "hasOwnProperty"]) assert.equal((await c.get(`/api/auth/${raro}`)).status, 404, `GET ${raro}`); assert.equal((await c.get("/api/auth/recuperar")).status, 404); assert.equal((await c.pedir("PUT", "/api/auth/clave/cambiar", {})).status, 404); assert.equal((await c.pedir("DELETE", "/api/auth/mfa/baja", {})).status, 404);
  const gigante = await c.pedir("POST", "/api/auth/recuperar", { correo: "a@b.example", relleno: "x".repeat(10_000) }); assert.equal(gigante.status, 400, "cuerpo mayor que el máximo");
  // un JWT inválido en la cookie jamás llega a la base en las rutas autenticadas nuevas
  const base = e.emu.llamadas.length;
  for (const ruta of ["/api/auth/mfa/inscribir", "/api/auth/clave/cambiar", "/api/auth/invitaciones", "/api/auth/mfa/baja"]) { const r = await new Cliente(e).pedir("POST", ruta, { actual: "x", nueva: "y", correo: "a@b.example", rol: "lector", factor_id: crypto.randomUUID() }, {}, { cookies: { fel_at: "no.es.un-jwt" }, jarra: false }); assert.equal(r.status, 401, ruta); }
  assert.equal(e.emu.llamadas.length, base, "ni una llamada a la Data API con un JWT inválido");
  assert.equal((await new Cliente(e).get("/api/auth/cuenta", { "x-usuario-jwt": `Bearer ${c.jarra.get("fel_at")}` })).status, 401, "una cabecera del cliente no autentica");
}});

Deno.test({ name: "cuentas · al final: ningún secreto (tokens, contraseñas, semillas TOTP, enlaces) apareció en respuestas, registros de consola, auditoría ni eventos", ...o, fn: async () => {
  for (const k of ["log", "error", "warn", "info"] as const) console[k] = consola[k];
  const todo = salidas.join("\n"); assert.ok(secretos.size > 20, `hubo secretos que vigilar (${secretos.size})`);
  for (const s of secretos) assert.ok(!todo.includes(s), `un secreto apareció en una respuesta o registro: ${s.slice(0, 6)}…`);
  for (const k of ["luis", "ana", "maestro", "sofia", "pedro", "marta"]) assert.ok(!todo.includes(claveDe(k)), `la contraseña de ${k} apareció`);
  for (const s of [claveNueva, claveNueva2]) assert.ok(!todo.includes(s));
}});
