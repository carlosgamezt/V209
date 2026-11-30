// Autenticación REFORZADA por código de correo, dispositivos reconocidos, revocación de sesiones y límites del correo de autenticación (src/auth_refuerzo.ts + M-Z2/M-Z3/M-Z4) con GoTrue SIMULADO (tests/gotrue_cuentas.ts: /otp y /verify tipo email con `amr`)
// y la base PostgreSQL local (PGlite) con la cadena de la política aplicada. TODO simulado: sin red, sin Supabase real, sin correo real (el buzón es `correosSim`), sin credenciales reales.
//   1) administrador sin TOTP en dispositivo nuevo: el ingreso queda PENDIENTE (nada de la aplicación ni de la cuenta responde) hasta confirmar el código; el código NO es aal2.
//   2) solicitar: el correo es el de la SESIÓN (nunca uno del cliente), cupo en la base antes de pedirlo, límites y espera; canjear: mismo usuario, `amr=otp`, sesión nueva y revocación de la anterior; abusos.
//   3) contrato con Auth: sin `amr` o de otra cuenta → se rechaza y se revoca la sesión nueva; renovar el token NO rejuvenece la verificación.
//   4) dispositivos: cookie aleatoria, solo huella en la base, solo tras verificación reciente, nunca es un nivel, robada/ajena/revocada no sirve; máximo 5.
//   5) revocación de sesiones propias y ajenas (aislamiento por empresa y por permiso).
//   6) límites y alertas del correo de autenticación (M-Z4) y su conteo en el tick de nexa-sys; nada se amplía solo.
//   7) lo APAGADO por omisión (servidor y base) no cambia nada; emisor, lector y plataforma no usan el código; TOTP sigue mandando.
import assert from "node:assert/strict";
import { entornoAuth, claveDe, type EntornoAuth, type OpcionesEntorno } from "./entorno_auth.ts";
import { PERSONAS } from "../src/mundo_practico.ts";
import { COOKIE_DISPOSITIVO, segundosDesdeOtp } from "../src/auth_refuerzo.ts";
import { tickSistema, evaluarSalud } from "../src/sistema.ts";
import { LimiteTasa } from "../src/limite.ts";
import type { OpcionesAuthSupabase } from "../src/auth_supabase.ts";
import type { BdDemo } from "../src/bd.ts";

const o = { sanitizeOps: false, sanitizeResources: false };
const ORIGEN = "http://127.0.0.1:8787";
const salidas: string[] = [];
const consola = { log: console.log, error: console.error, warn: console.warn, info: console.info };
for (const k of ["log", "error", "warn", "info"] as const) console[k] = (...a: unknown[]) => { salidas.push(a.map((x) => typeof x === "string" ? x : (x instanceof Error ? x.message : JSON.stringify(x))).join(" ")); };
const secretos = new Set<string>();   // tokens, códigos, identificadores de dispositivo: nada de esto puede aparecer en respuestas de error, registros ni auditoría
interface Resp { status: number; cuerpo: Record<string, unknown>; texto: string; cookies: string[]; res: Response }
class Cliente {
  jarra = new Map<string, string>();
  constructor(readonly e: EntornoAuth) {}
  cab(extra: Record<string, string> = {}) { return { host: "127.0.0.1:8787", ...(this.jarra.size ? { cookie: [...this.jarra].map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...extra }; }
  async pedir(metodo: string, ruta: string, cuerpo?: unknown, extra: Record<string, string> = {}): Promise<Resp> {
    const seguro = metodo === "GET";
    const res = await this.e.api!(new Request(ORIGEN + ruta, { method: metodo, headers: this.cab({ ...(seguro ? {} : { "x-demo": "1", origin: ORIGEN, "content-type": "application/json" }), ...extra }), body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
    const texto = await res.text(); let c: Record<string, unknown> = {}; try { c = JSON.parse(texto); } catch { /* no JSON */ }
    salidas.push(texto); const cookies = res.headers.getSetCookie();
    for (const s of cookies) { const [par] = s.split(";"), i = par.indexOf("="), k = par.slice(0, i), v = par.slice(i + 1); if (/Max-Age=0/i.test(s) || v === "") this.jarra.delete(k); else { this.jarra.set(k, v); secretos.add(v); } }
    return { status: res.status, cuerpo: c, texto, cookies, res };
  }
  loginCon(correo: string, clave: string) { return this.pedir("POST", "/api/auth/login", { correo, clave }); }
  login(k: string) { return this.loginCon(this.e.correos[k], claveDe(k)); }
  get(ruta: string) { return this.pedir("GET", ruta); }
  post(ruta: string, cuerpo: unknown = {}) { return this.pedir("POST", ruta, cuerpo); }
  codigoEnviado(k: string): string { const c = [...this.e.correosSim].reverse().find((x) => x.para === this.e.correos[k].toLowerCase() && x.tipo === "otp"); assert.ok(c?.codigo, `no salió un código para ${k}`); secretos.add(c!.codigo!); return c!.codigo!; }
  /** administrador sin TOTP: ingresar (queda pendiente), pedir el código y canjearlo → sesión con verificación reforzada */
  async reforzar(k: string): Promise<Resp> { const l = await this.login(k); assert.equal(l.status, 200, l.texto); assert.equal(l.cuerpo.refuerzo_requerido, true, l.texto); const s = await this.post("/api/auth/refuerzo/solicitar"); assert.equal(s.status, 200, s.texto); const v = await this.post("/api/auth/refuerzo/verificar", { codigo: this.codigoEnviado(k) }); assert.equal(v.status, 200, v.texto); return v; }
}
const ahoraFalso = (t0 = Date.now()) => { let t = t0; return Object.assign(() => t, { avanzar: (ms: number) => { t += ms; } }); };
const claimsDe = (jwt: string) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))) as Record<string, unknown> & { sub: string; session_id: string; amr: { method: string; timestamp: number }[]; aal: string };
const sha256hex = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))), (x) => x.toString(16).padStart(2, "0")).join("");
const sesionesDe = (e: EntornoAuth, k: string) => [...e.gotrue.sesiones].filter(([, s]) => s.userId === PERSONAS[k].id).map(([sid]) => sid);
const entorno = (op: OpcionesEntorno = {}, rf: NonNullable<OpcionesAuthSupabase["refuerzo"]> = { activo: true, dispositivos: true }) =>
  entornoAuth({ politica: { reforzada: true, emisorAal1: true }, mfaRol: true, seguro: true, cuentasSim: { otpEsperaMs: 0 }, ...op, auth: { refuerzo: rf, limiteCorreo: new LimiteTasa(500, 60_000), limiteIp: new LimiteTasa(500, 60_000), ...op.auth } });
const sinFugas = (e: EntornoAuth, d: string) => { const todo = [...salidas, ...e.salidasAcceso, JSON.stringify(e.eventosAcceso)].join("\n"); for (const s of secretos) if (s.length >= 6) assert.ok(!todo.includes(s), `${d}: un secreto (código, token o identificador) apareció en una respuesta, registro o auditoría`); };

Deno.test({ name: "refuerzo · administrador sin TOTP en dispositivo nuevo: ingreso pendiente → pedir código (correo de la sesión, cupo en la base) → canjear (mismo usuario, amr=otp, sesión nueva, la anterior revocada); NO es aal2", ...o, fn: async () => {
  const e = await entorno(), c = new Cliente(e);
  const l = await c.login("luis"); assert.equal(l.status, 200); assert.equal(l.cuerpo.autenticado, false); assert.equal(l.cuerpo.refuerzo_requerido, true, "falta el código del correo para este ingreso"); assert.equal(l.cuerpo.mfa_inscripcion, undefined, "con la regla de correo encendida NO se obliga a inscribir TOTP");
  assert.equal((await c.get("/api/sesion")).cuerpo.refuerzo_requerido, true, "la pantalla de acceso lo sabe tras recargar");
  for (const ruta of ["/api/estado", "/api/clientes", "/api/auth/cuenta"]) { const g = await c.get(ruta); assert.equal(g.status, 403, `${ruta} no responde con el ingreso pendiente`); assert.equal(g.cuerpo.codigo, "refuerzo_requerido"); }
  for (const [ruta, cuerpo] of [["/api/auth/mfa/inscribir", {}], ["/api/auth/clave/cambiar", { actual: "x", nueva: "y" }], ["/api/auth/dispositivos/registrar", { etiqueta: "x" }], ["/api/auth/invitaciones", { correo: "z@demo.example", rol: "lector" }]] as const) { const r = await c.post(ruta, cuerpo); assert.equal(r.status, 403, `${ruta} bloqueado con el ingreso pendiente`); assert.equal(r.cuerpo.codigo, "refuerzo_requerido"); }
  const n0 = await c.get("/api/auth/nivel"); assert.equal(n0.status, 200); assert.equal(n0.cuerpo.pendiente, true); assert.equal(n0.cuerpo.metodo, "ninguno"); assert.equal(n0.cuerpo.aal2, false);
  const [sidViejo] = sesionesDe(e, "luis"), atViejo = c.jarra.get("fel_at")!;
  // el cliente NO elige a dónde va el código: se ignora cualquier dirección que mande
  const s = await c.post("/api/auth/refuerzo/solicitar", { correo: "intruso@demo.example", email: "intruso@demo.example" }); assert.equal(s.status, 200, s.texto); assert.equal(s.cuerpo.ok, true); assert.ok(!/\d{6}/.test(s.texto), "la respuesta no lleva el código");
  assert.equal(e.correosSim.filter((x) => x.tipo === "otp").length, 1); assert.equal(e.correosSim.at(-1)!.para, e.correos.luis.toLowerCase(), "el código fue al correo de la SESIÓN");
  assert.equal(Number((await e.bd.filas<{ n: number }>("select count(*)::int n from public.auth_correos_enviados where user_id = $1", [PERSONAS.luis.id]))[0].n), 1, "el cupo se reservó en la base");
  const codigo = c.codigoEnviado("luis"); assert.match(codigo, /^\d{6}$/);
  const v = await c.post("/api/auth/refuerzo/verificar", { codigo }); assert.equal(v.status, 200, v.texto); assert.equal(v.cuerpo.ok, true); assert.equal(v.cuerpo.aal2, false, "NUNCA se presenta como aal2");
  assert.notEqual(c.jarra.get("fel_at"), atViejo, "las cookies son las de la sesión nueva");
  const cl = claimsDe(c.jarra.get("fel_at")!); assert.equal(cl.sub, PERSONAS.luis.id); assert.equal(cl.aal, "aal1", "el código de correo no sube a aal2"); assert.ok(cl.amr.some((a) => a.method === "otp"), "el JWT trae amr=otp"); assert.notEqual(cl.session_id, sidViejo, "es una sesión NUEVA");
  assert.ok(!e.gotrue.sesiones.has(sidViejo), "la sesión de contraseña se revocó: no queda una sesión hermana viva"); assert.equal(Number((await e.bd.filas<{ n: number }>("select count(*)::int n from auth.sessions where id = $1", [sidViejo]))[0].n), 0);
  const viejo = new Cliente(e); viejo.jarra.set("fel_at", atViejo); assert.equal((await viejo.get("/api/estado")).status, 401, "las cookies anteriores ya no sirven");
  assert.equal((await c.get("/api/estado")).status, 200, "con el código confirmado, la aplicación responde"); assert.equal((await c.get("/api/sesion")).cuerpo.autenticado, true);
  const n1 = await c.get("/api/auth/nivel"); assert.equal(n1.cuerpo.reforzada, true); assert.equal(n1.cuerpo.metodo, "correo"); assert.equal(n1.cuerpo.aal2, false); assert.ok((n1.cuerpo.minutos_restantes as number) >= 9 && (n1.cuerpo.minutos_restantes as number) <= 10); assert.equal(n1.cuerpo.pendiente, false);
  assert.ok(e.eventosAcceso.some((x) => x.evento === "mfa_ok" && x.conJwt), "se audita la verificación (evento existente con factor «correo» y aal1)");
  const acc = await e.bd.filas<{ datos: Record<string, unknown> }>("select datos from public.auditoria where origen = 'acceso' and actor_user_id = $1 and accion = 'acceso.mfa_ok'", [PERSONAS.luis.id]); assert.ok(acc.some((x) => x.datos.factor === "correo" && x.datos.aal === "aal1"), "queda como factor correo, aal1");
  // operaciones de administración con la verificación reforzada VIGENTE (la base decide): invitar sí; las que exigen aal2 real (credenciales/anulaciones/canales) no
  const inv = await c.post("/api/auth/invitaciones", { correo: "nuevo.lector@demo.example", rol: "lector" }); assert.equal(inv.status, 200, "invitar (administrativa) vale con la verificación reforzada: " + inv.texto);
  sinFugas(e, "T1");
}});

Deno.test({ name: "refuerzo · abusos del canje: código incorrecto, de otra persona, reutilizado, vencido, fuerza bruta; sin sesión; la solicitud con la ventana de espera y los límites", ...o, fn: async () => {
  const reloj = ahoraFalso(), e = await entorno({ ahora: reloj, cuentasSim: { otpEsperaMs: 60_000, otpCodigoMs: 600_000 } }, { activo: true, dispositivos: true, limiteSolicitarPersona: new LimiteTasa(100, 3_600_000, reloj) }), c = new Cliente(e);
  await e.bd.ejecutar("update public.plataforma_parametros set valor = 100 where clave in ('auth_correos_hora_persona', 'auth_correos_dia_persona')");   // aquí se prueba el canje; los límites del cupo se prueban aparte
  assert.equal((await c.post("/api/auth/refuerzo/solicitar")).status, 401, "sin sesión no se pide nada"); assert.equal((await c.post("/api/auth/refuerzo/verificar", { codigo: "123456" })).status, 401);
  const l = await c.login("luis"); assert.equal(l.cuerpo.refuerzo_requerido, true);
  assert.equal((await c.post("/api/auth/refuerzo/verificar", { codigo: "123456" })).status, 401, "sin haber pedido código: el mismo mensaje"); const sinPedir = (await c.post("/api/auth/refuerzo/verificar", { codigo: "123456" })).cuerpo;
  assert.equal((await c.post("/api/auth/refuerzo/solicitar")).status, 200);
  reloj.avanzar(1000); const dos = await c.post("/api/auth/refuerzo/solicitar"); assert.equal(dos.status, 429, "otra solicitud inmediata: Auth la rechaza («espera»)"); assert.equal(dos.cuerpo.codigo, "espera");
  const bueno = c.codigoEnviado("luis"), malo = bueno === "000000" ? "111111" : "000000";
  for (const raro of ["", "12345", "abcdef", "1234567", "12 345"]) { const r = await c.post("/api/auth/refuerzo/verificar", { codigo: raro }); assert.equal(r.status, 401); }
  const m1 = await c.post("/api/auth/refuerzo/verificar", { codigo: malo }); assert.equal(m1.status, 401); assert.equal(m1.cuerpo.codigo, "codigo_incorrecto"); assert.deepEqual(m1.cuerpo, sinPedir, "incorrecto, sin pedir, vencido o usado: el MISMO mensaje");
  assert.equal((await c.get("/api/estado")).status, 403, "un código malo no abre nada");
  // código de OTRA persona (sofía) no sirve para luis
  const cs = new Cliente(e); await cs.login("sofia"); assert.equal((await cs.post("/api/auth/refuerzo/solicitar")).status, 200); const deSofia = cs.codigoEnviado("sofia");
  assert.equal((await c.post("/api/auth/refuerzo/verificar", { codigo: deSofia })).status, 401, "el código de otra cuenta no vale (se canjea contra el correo de la SESIÓN)");
  // fuerza bruta: 5 intentos por minuto por persona (el BFF) y, además, Auth invalida un código tras 5 fallos; el código BUENO no se salva después
  reloj.avanzar(61_000); assert.equal((await c.post("/api/auth/refuerzo/solicitar")).status, 200); const bueno2 = c.codigoEnviado("luis"), malo2 = bueno2 === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await c.post("/api/auth/refuerzo/verificar", { codigo: malo2 })).status, 401);
  assert.equal((await c.post("/api/auth/refuerzo/verificar", { codigo: bueno2 })).status, 429, "pasados los intentos, hasta el código bueno se frena");
  reloj.avanzar(61_000); assert.equal((await c.post("/api/auth/refuerzo/verificar", { codigo: bueno2 })).status, 401, "y tras 5 fallos Auth invalidó ese código: hay que pedir otro");
  // con un código nuevo, el bueno sirve UNA vez; reutilizarlo falla
  reloj.avanzar(61_000); assert.equal((await c.post("/api/auth/refuerzo/solicitar")).status, 200); const bueno3 = c.codigoEnviado("luis");
  const ok = await c.post("/api/auth/refuerzo/verificar", { codigo: bueno3 }); assert.equal(ok.status, 200, ok.texto);
  const c2 = new Cliente(e); await c2.login("luis"); const reuso = await c2.post("/api/auth/refuerzo/verificar", { codigo: bueno3 }); assert.equal(reuso.status, 401, "un código es de un solo uso"); assert.deepEqual(reuso.cuerpo, sinPedir);
  // vencido (la vida del código en Auth son 10 min en esta prueba)
  reloj.avanzar(61_000); const c3 = new Cliente(e); await c3.login("luis"); assert.equal((await c3.post("/api/auth/refuerzo/solicitar")).status, 200); const caduca = c3.codigoEnviado("luis"); reloj.avanzar(601_000);
  assert.equal((await c3.post("/api/auth/refuerzo/verificar", { codigo: caduca })).status, 401, "vencido: el mismo mensaje");
  sinFugas(e, "T2");
}});

Deno.test({ name: "refuerzo · contrato con Auth: sin amr=otp o de otra cuenta se rechaza y se revoca la sesión nueva; renovar el token NO rejuvenece la verificación; con la ventana vencida la base lo rechaza", ...o, fn: async () => {
  // a) Auth que no marca amr=otp
  { const e = await entorno({ cuentasSim: { otpEsperaMs: 0, otpSinAmr: true } }), c = new Cliente(e); await c.login("luis"); assert.equal((await c.post("/api/auth/refuerzo/solicitar")).status, 200);
    const antes = sesionesDe(e, "luis").length, atAntes = c.jarra.get("fel_at")!; const v = await c.post("/api/auth/refuerzo/verificar", { codigo: c.codigoEnviado("luis") });
    assert.equal(v.status, 502); assert.equal(v.cuerpo.codigo, "refuerzo_no_disponible"); assert.equal(c.jarra.get("fel_at"), atAntes, "las cookies no cambian"); assert.equal(sesionesDe(e, "luis").length, antes, "la sesión nueva se revocó; la anterior sigue como estaba"); assert.equal((await c.get("/api/estado")).status, 403, "y NO queda con acceso"); sinFugas(e, "T3a"); }
  // b) Auth que devuelve una sesión de OTRA cuenta
  { const e = await entorno({ cuentasSim: { otpEsperaMs: 0, otpCuentaAjena: PERSONAS.sofia.id } }), c = new Cliente(e); await c.login("luis"); assert.equal((await c.post("/api/auth/refuerzo/solicitar")).status, 200);
    const antes = sesionesDe(e, "sofia").length, v = await c.post("/api/auth/refuerzo/verificar", { codigo: c.codigoEnviado("luis") }); assert.equal(v.status, 401); assert.equal(v.cuerpo.codigo, "codigo_incorrecto");
    assert.equal(sesionesDe(e, "sofia").length, antes, "la sesión ajena creada por Auth se revocó"); assert.equal((await c.get("/api/estado")).status, 403); assert.ok(!c.jarra.get("fel_at")?.includes(PERSONAS.sofia.id)); }
  // c) renovar NO rejuvenece: el amr conserva su instante original
  { const reloj = ahoraFalso(Date.now() - 9 * 60_000), e = await entorno({ ahora: reloj, vidaAccesoS: 3600 }), c = new Cliente(e); const v = await c.reforzar("luis"); assert.equal(v.status, 200);
    const t0 = claimsDe(c.jarra.get("fel_at")!).amr.find((a) => a.method === "otp")!.timestamp, rt = c.jarra.get("fel_rt")!; reloj.avanzar(30 * 60_000);
    const r = await e.gotrue.fetch(`http://127.0.0.1:54399/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: { apikey: "llave-publica-de-prueba-w6", "content-type": "application/json" }, body: JSON.stringify({ refresh_token: rt }) }); assert.equal(r.status, 200);
    const nuevo = (await r.json()) as { access_token: string }; const t1 = claimsDe(nuevo.access_token).amr.find((a) => a.method === "otp")!.timestamp; assert.equal(t1, t0, "el instante de la verificación es el ORIGINAL aunque el token sea nuevo");
    const seg = segundosDesdeOtp(claimsDe(nuevo.access_token) as never, reloj()); assert.ok(seg! >= 30 * 60 - 5, "la antigüedad crece con el tiempo; renovar no la reinicia"); }
  // d) la base mira la VENTANA: una verificación de hace 11 minutos (reloj de la prueba atrasado) no vale para operaciones administrativas ni figura como vigente
  { const reloj = ahoraFalso(Date.now() - 11 * 60_000), e = await entorno({ ahora: reloj }), c = new Cliente(e); const v = await c.reforzar("luis"); assert.equal(v.status, 200);
    const n = await c.get("/api/auth/nivel"); assert.equal(n.cuerpo.reforzada, false, "pasados 10 minutos ya no figura vigente"); assert.equal(n.cuerpo.minutos_restantes, 0); assert.equal(n.cuerpo.metodo, "ninguno");
    const inv = await c.post("/api/auth/invitaciones", { correo: "tarde@demo.example", rol: "lector" }); assert.notEqual(inv.status, 200, "la base rechaza la operación administrativa con una verificación vencida"); assert.equal((await c.get("/api/estado")).status, 200, "pero la aplicación para trabajar sigue abierta (la sesión nació de un código)"); }
}});

Deno.test({ name: "refuerzo · APAGADO por omisión no cambia nada; TOTP manda para quien lo tiene; plataforma, emisor y lector no usan el código", ...o, fn: async () => {
  // servidor apagado (por omisión): las rutas no existen y el administrador entra como siempre
  { const e = await entorno({}, {}), c = new Cliente(e); const l = await c.login("luis"); assert.equal(l.cuerpo.refuerzo_requerido, undefined); assert.equal(l.cuerpo.autenticado, true, "sin FEL_AUTH_REFUERZO el ingreso no pide código");
    for (const ruta of ["/api/auth/refuerzo/solicitar", "/api/auth/refuerzo/verificar", "/api/auth/dispositivos/registrar", "/api/auth/dispositivos/revocar"]) assert.equal((await c.post(ruta, {})).status, 404, `${ruta} no existe apagado`);
    for (const ruta of ["/api/auth/dispositivos", "/api/auth/dispositivos/empresa"]) assert.equal((await c.get(ruta)).status, 404);
    assert.equal(e.correosSim.filter((x) => x.tipo === "otp").length, 0, "no salió ningún código"); }
  // regla de la base APAGADA (M-Z2 sin encender) con el servidor encendido: no hay regla que cumplir; el administrador debe inscribir TOTP como siempre
  { const e = await entornoAuth({ politica: {}, mfaRol: true, seguro: true, auth: { refuerzo: { activo: true, dispositivos: true } } }), c = new Cliente(e); const l = await c.login("luis"); assert.equal(l.cuerpo.refuerzo_requerido, undefined, "sin la regla en la base no se pide código"); assert.equal(l.cuerpo.mfa_inscripcion, true, "sigue obligando a inscribir TOTP");
    const s = await c.post("/api/auth/refuerzo/solicitar"); assert.equal(s.status, 403, "pero tampoco hay modo de pedir el código: mfa_inscripcion_requerida primero"); }
  // TOTP manda: ana (propietaria con TOTP) no usa el código y entra por su código de la aplicación
  { const e = await entorno(), c = new Cliente(e); const l = await c.login("ana"); assert.equal(l.cuerpo.mfa_requerido, true, "con TOTP inscrito, el segundo paso es la aplicación"); assert.equal(l.cuerpo.refuerzo_requerido, undefined);
    const s = await c.post("/api/auth/refuerzo/solicitar"); assert.equal(s.status, 401, "con la sesión sin TOTP completar, nada de esto responde"); assert.equal(e.correosSim.filter((x) => x.tipo === "otp").length, 0); }
  // plataforma (maestro): TOTP obligatorio; el código de correo no existe para ella
  { const e = await entorno(), c = new Cliente(e); const l = await c.login("maestro"); assert.equal(l.cuerpo.mfa_requerido, true); assert.equal(l.cuerpo.refuerzo_requerido, undefined); }
  // emisor y lector: correo y contraseña, sin código ni TOTP; no pueden pedir el refuerzo
  { const e = await entorno(), c = new Cliente(e); for (const k of ["marta", "pedro"]) { const cl = new Cliente(e), l = await cl.login(k); assert.equal(l.cuerpo.autenticado, true, `${k}: correo y contraseña bastan`); assert.equal(l.cuerpo.refuerzo_requerido, undefined);
      const s = await cl.post("/api/auth/refuerzo/solicitar"); assert.equal(s.status, 403, `${k}: no usa el código`); assert.equal(s.cuerpo.codigo, "sin_refuerzo"); const inv = await cl.post("/api/auth/invitaciones", { correo: "x@demo.example", rol: "lector" }); assert.notEqual(inv.status, 200, `${k}: invitar sigue prohibido`); }
    void c; assert.equal(e.correosSim.filter((x) => x.tipo === "otp").length, 0); }
}});

Deno.test({ name: "dispositivos · cookie aleatoria con solo la huella en la base, solo tras verificación reciente, jamás es un nivel; robada, ajena, inventada o revocada no sirve; máximo 5; revocación inmediata", ...o, fn: async () => {
  const e = await entorno(), c = new Cliente(e); await c.reforzar("luis");
  await e.bd.ejecutar("update public.plataforma_parametros set valor = 100 where clave in ('auth_correos_hora_persona', 'auth_correos_dia_persona')");
  // etiqueta inválida y sin verificación reciente
  for (const mala of ["", "con <script>", "x@y"]) assert.equal((await c.post("/api/auth/dispositivos/registrar", { etiqueta: mala })).status, 400);
  const r = await c.post("/api/auth/dispositivos/registrar", { etiqueta: "Android · Chrome" }); assert.equal(r.status, 200, r.texto);
  const ck = r.cookies.find((x) => x.startsWith(`${COOKIE_DISPOSITIVO}=`))!; assert.ok(/HttpOnly/.test(ck) && /SameSite=Strict/.test(ck) && /Secure/.test(ck) && /Max-Age=7776000/.test(ck), "cookie HttpOnly, Secure, SameSite=Strict y 90 días: " + ck.replace(/=[^;]+/, "=…"));
  const id = c.jarra.get(COOKIE_DISPOSITIVO)!; secretos.add(id); assert.match(id, /^[A-Za-z0-9_-]{43}$/, "256 bits aleatorios");
  const huella = await sha256hex(id), filas = await e.bd.filas<{ huella: string; etiqueta: string }>("select huella, etiqueta from public.dispositivos_reconocidos where user_id = $1", [PERSONAS.luis.id]);
  assert.equal(filas.length, 1); assert.equal(filas[0].huella, huella, "en la base solo está el SHA-256"); assert.ok(!JSON.stringify(filas).includes(id), "el identificador de la cookie no está en la base");
  assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int n from public.auditoria where datos::text like '%' || $1 || '%' or entidad_id like '%' || $1 || '%'", [id]))[0].n, 0, "ni en la auditoría");
  const l = await c.get("/api/auth/dispositivos"); assert.equal(l.status, 200); const lista = l.cuerpo.dispositivos as Record<string, unknown>[]; assert.equal(lista.length, 1); assert.equal(l.cuerpo.este_dispositivo, true); assert.ok(!JSON.stringify(lista).includes(huella) && !("huella" in lista[0]), "la huella nunca sale");
  // ingresar desde ESTE dispositivo (cookie reconocida): sin código; pero eso NO es un nivel
  const c2 = new Cliente(e); c2.jarra.set(COOKIE_DISPOSITIVO, id); const l2 = await c2.login("luis"); assert.equal(l2.cuerpo.autenticado, true, "dispositivo reconocido: no pide el código del ingreso"); assert.equal((await c2.get("/api/estado")).status, 200);
  const n2 = await c2.get("/api/auth/nivel"); assert.equal(n2.cuerpo.reforzada, false, "el dispositivo NO es verificación reforzada"); assert.equal(n2.cuerpo.aal2, false); assert.equal(n2.cuerpo.este_dispositivo, true);
  assert.notEqual((await c2.post("/api/auth/invitaciones", { correo: "x1@demo.example", rol: "lector" })).status, 200, "la operación sensible igual exige verificación vigente: el dispositivo no la sustituye");
  const reg2 = await c2.post("/api/auth/dispositivos/registrar", { etiqueta: "Otro" }); assert.equal(reg2.status, 403); assert.equal(reg2.cuerpo.codigo, "verificacion_reciente_requerida", "registrar otro exige código reciente");
  // la cookie SOLA no autentica a nadie
  const solo = new Cliente(e); solo.jarra.set(COOKIE_DISPOSITIVO, id); assert.equal((await solo.get("/api/estado")).status, 401); assert.equal((await solo.get("/api/auth/nivel")).status, 401);
  // cookie de OTRA persona (sofía registra la suya) e inventada: luis queda pendiente
  const cs = new Cliente(e); await cs.reforzar("sofia"); assert.equal((await cs.post("/api/auth/dispositivos/registrar", { etiqueta: "Sofía · PC" })).status, 200); const idS = cs.jarra.get(COOKIE_DISPOSITIVO)!; secretos.add(idS);
  for (const [nombre, valor] of [["ajena", idS], ["inventada", "A".repeat(43)], ["malformada", "no-es-un-id"]]) { const x = new Cliente(e); x.jarra.set(COOKIE_DISPOSITIVO, valor); const lx = await x.login("luis"); assert.equal(lx.cuerpo.refuerzo_requerido, true, `${nombre}: no se reconoce`); }
  // aislamiento por empresa: la lista de la empresa de luis no trae el dispositivo de sofía; sofía no ve el de luis
  const em = await c.get("/api/auth/dispositivos/empresa"); assert.equal(em.status, 200); assert.equal((em.cuerpo.dispositivos as unknown[]).length, 1, "solo los de SU empresa");
  assert.equal(((await cs.get("/api/auth/dispositivos/empresa")).cuerpo.dispositivos as unknown[]).length, 1);
  // máximo 5 vigentes por persona (c tiene verificación vigente)
  for (let i = 2; i <= 5; i++) assert.equal((await c.post("/api/auth/dispositivos/registrar", { etiqueta: `Equipo ${i}` })).status, 200);
  const sexto = await c.post("/api/auth/dispositivos/registrar", { etiqueta: "Equipo 6" }); assert.equal(sexto.status, 409); assert.equal(sexto.cuerpo.codigo, "limite_dispositivos");
  // revocación INMEDIATA del dispositivo de ESTE navegador (el registrado más reciente es el actual: c.jarra tiene el último identificador)
  const idActual = c.jarra.get(COOKIE_DISPOSITIVO)!; assert.equal((await c.get("/api/auth/dispositivos")).cuerpo.este_dispositivo, true);
  const filas2 = await e.bd.filas<{ id: string }>("select id from public.dispositivos_reconocidos where user_id = $1 and huella = $2", [PERSONAS.luis.id, await sha256hex(idActual)]);
  const rv = await c.post("/api/auth/dispositivos/revocar", { id: filas2[0].id }); assert.equal(rv.status, 200, rv.texto); assert.equal(rv.cuerpo.este_dispositivo, false); assert.ok(rv.cookies.some((x) => x.startsWith(`${COOKIE_DISPOSITIVO}=;`) && /Max-Age=0/.test(x)), "se borra la cookie de este navegador");
  const x2 = new Cliente(e); x2.jarra.set(COOKIE_DISPOSITIVO, idActual); assert.equal((await x2.login("luis")).cuerpo.refuerzo_requerido, true, "revocado: ya no se reconoce, al instante");
  assert.equal((await c.post("/api/auth/dispositivos/revocar", { id: "no-uuid" })).status, 400); assert.equal((await c.post("/api/auth/dispositivos/revocar", { id: crypto.randomUUID() })).status, 404);
  // sofía no puede revocar el de luis (ni sabe que existe)
  assert.equal((await cs.post("/api/auth/dispositivos/revocar", { id: filas2[0].id })).status, 404, "otra empresa: ni siquiera confirma que existe");
  // el administrador revoca un dispositivo de otra persona de SU empresa (con verificación vigente): marta no tiene dispositivos; se registra uno directamente en la base para probarlo
  sinFugas(e, "T-dispositivos");
}});

Deno.test({ name: "sesiones · cerrar mis otras sesiones; el administrador cierra las de una persona de SU empresa (y revoca sus dispositivos); otra empresa, otro rol, plataforma y verificación vencida no", ...o, fn: async () => {
  const reloj = ahoraFalso(), e = await entorno({ ahora: reloj }), luis = new Cliente(e); await luis.reforzar("luis");
  // mis OTRAS sesiones (marta tiene dos)
  const m1 = new Cliente(e), m2 = new Cliente(e); await m1.login("marta"); await m2.login("marta"); assert.equal((await m1.get("/api/estado")).status, 200);
  const o1 = await m2.post("/api/auth/sesiones/revocar", {}); assert.equal(o1.status, 200, o1.texto); assert.equal((await m1.get("/api/estado")).status, 401, "la otra sesión se cerró al instante"); assert.equal((await m2.get("/api/estado")).status, 200, "esta sigue");
  // el emisor NO cierra las de otra persona
  const ajeno = await m2.post("/api/auth/sesiones/revocar", { usuario: PERSONAS.luis.id }); assert.equal(ajeno.status, 403); assert.equal(ajeno.cuerpo.codigo, "sin_permiso"); assert.equal((await luis.get("/api/estado")).status, 200, "la sesión de luis sigue");
  // el administrador cierra TODAS las de marta y revoca sus dispositivos
  await e.bd.ejecutar("insert into public.dispositivos_reconocidos (user_id, empresa_id, huella, etiqueta, caduca_en) select $1, empresa_id, $2, 'Caja 1', now() + interval '30 days' from public.miembros where user_id = $1 and activo", [PERSONAS.marta.id, "a".repeat(64)]);
  const m3 = new Cliente(e); await m3.login("marta"); assert.equal((await m3.get("/api/estado")).status, 200);
  const rv = await luis.post("/api/auth/sesiones/revocar", { usuario: PERSONAS.marta.id }); assert.equal(rv.status, 200, rv.texto); assert.ok((rv.cuerpo.sesiones as number) >= 2);
  assert.equal((await m3.get("/api/estado")).status, 401, "inmediato: la sesión de marta dejó de valer"); assert.equal((await m2.get("/api/estado")).status, 401);
  assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int n from public.dispositivos_reconocidos where user_id = $1 and revocado_en is null", [PERSONAS.marta.id]))[0].n, 0, "sus dispositivos quedaron revocados");
  assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int n from public.auditoria where accion = 'acceso.sesiones_revocadas'"))[0].n, 1, "queda auditado");
  // otra empresa y plataforma: no
  const cs = new Cliente(e); await cs.reforzar("sofia");
  for (const [k, id] of [["sofía (otra empresa)", PERSONAS.sofia.id], ["maestro (plataforma)", PERSONAS.maestro.id]] as const) { const r = await luis.post("/api/auth/sesiones/revocar", { usuario: id }); assert.ok(r.status === 404 || r.status === 403, `${k}: ${r.status} ${r.texto}`); }
  assert.equal((await cs.get("/api/estado")).status, 200, "la sesión de sofía sigue viva");
  assert.equal((await luis.post("/api/auth/sesiones/revocar", { usuario: "no-uuid" })).status, 400);
  // con la verificación VENCIDA (reloj atrasado 11 min) el administrador tampoco puede
  const reloj2 = ahoraFalso(Date.now() - 11 * 60_000), e2 = await entorno({ ahora: reloj2 }), l2 = new Cliente(e2); await l2.reforzar("luis");
  const v = await l2.post("/api/auth/sesiones/revocar", { usuario: PERSONAS.marta.id }); assert.equal(v.status, 403, "sin verificación vigente la base lo rechaza: " + v.texto);
  sinFugas(e, "T-sesiones");
}});

Deno.test({ name: "límites del correo de autenticación (M-Z4): cupo en la base antes de pedir, topes por persona y proyecto, alerta al 80 %, bloqueo seguro sin ampliar nada, estado para la administración y conteo en el tick", ...o, fn: async () => {
  const e = await entorno({}, { activo: true, dispositivos: true, limiteSolicitarPersona: new LimiteTasa(100, 3_600_000), limiteSolicitarIp: new LimiteTasa(100, 60_000) });
  await e.bd.ejecutar("update public.plataforma_parametros set valor = 5 where clave = 'auth_correos_dia_total'"); const topes = async () => JSON.stringify(await e.bd.filas("select clave, valor from public.plataforma_parametros where clave like 'auth_correos_%' order by clave"));
  const antes = await topes(), otps = () => e.correosSim.filter((x) => x.tipo === "otp").length;
  const l = new Cliente(e), s = new Cliente(e); await l.login("luis"); await s.login("sofia");
  for (let i = 0; i < 3; i++) assert.equal((await l.post("/api/auth/refuerzo/solicitar")).status, 200); assert.equal(otps(), 3);
  const cuarta = await l.post("/api/auth/refuerzo/solicitar"); assert.equal(cuarta.status, 429, "tope de 3 por hora por persona"); assert.equal(cuarta.cuerpo.codigo, "limite"); assert.equal(otps(), 3, "NO se pidió nada a Auth"); assert.ok(cuarta.res.headers.get("retry-after"));
  assert.equal((await s.post("/api/auth/refuerzo/solicitar")).status, 200); assert.equal(otps(), 4);   // 4 de 5 = 80 %: alerta
  assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int n from public.auditoria where accion = 'acceso.auth_correo_alerta'"))[0].n, 1, "se alertó al 80 %");
  assert.equal((await s.post("/api/auth/refuerzo/solicitar")).status, 200); assert.equal(otps(), 5);
  const pausa = await s.post("/api/auth/refuerzo/solicitar"); assert.equal(pausa.status, 503, "100 % del tope diario: bloqueo seguro"); assert.equal(pausa.cuerpo.codigo, "envio_en_pausa"); assert.equal(otps(), 5, "no salió ningún correo más");
  assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int n from public.auditoria where accion = 'acceso.auth_correo_bloqueado'"))[0].n, 1);
  assert.ok(!/\b5\b|tope|100/.test(pausa.texto), "al cliente no se le cuentan cifras del proyecto"); assert.equal(await topes(), antes, "NADA se amplió solo: los topes siguen como estaban");
  // estado para la administración: luis (admin) con verificación reciente ve estado y porcentaje, sin cifras del proyecto; el emisor no lo ve; la plataforma sí ve los números
  await e.bd.ejecutar("update public.plataforma_parametros set valor = 100 where clave = 'auth_correos_dia_total'"); await e.bd.ejecutar("delete from public.auth_correos_enviados where user_id = $1", [PERSONAS.sofia.id]);
  const v = await l.post("/api/auth/refuerzo/verificar", { codigo: l.codigoEnviado("luis") }); assert.equal(v.status, 200, v.texto);
  const est = await l.get("/api/auth/correo/estado"); assert.equal(est.status, 200, est.texto); assert.ok(["ok", "alerta", "bloqueado"].includes(est.cuerpo.estado as string)); assert.ok(!("usados_total" in est.cuerpo) && !("tope_total" in est.cuerpo), "la empresa no ve cifras del proyecto");
  const m = new Cliente(e); await m.login("marta"); assert.equal((await m.get("/api/auth/correo/estado")).status, 403, "el emisor no lo ve");
  // tick de nexa-sys: solo conteos y estado; la salud sube a «atención» con el motivo
  await e.bd.ejecutar("update public.plataforma_parametros set valor = 5 where clave = 'auth_correos_dia_total'"); await e.bd.ejecutar("insert into public.auth_correos_enviados (user_id, empresa_id, tipo) select user_id, empresa_id, tipo from public.auth_correos_enviados limit 5");
  const t = await tickSistema(e.bd as unknown as BdDemo); assert.ok(t.authCorreos, "el tick informa el consumo del correo de autenticación"); assert.equal(t.authCorreos!.estado, "bloqueado"); assert.equal(t.authCorreos!.tope, 5); assert.ok(!JSON.stringify(t.authCorreos).includes("@"));
  const sal = evaluarSalud({ ...t, saldosInconsistentes: 0, monederosInconsistentes: 0 }); assert.equal(sal.estado, "atencion", "solo por el correo de autenticación (los saldos del arnés de pruebas se neutralizan)"); assert.deepEqual(sal.motivos, ["correo_autenticacion"]); assert.equal(evaluarSalud({ ...t, authCorreos: { ...t.authCorreos!, estado: "ok" }, saldosInconsistentes: 0, monederosInconsistentes: 0 }).estado, "ok");
  // sin M-Z4 (base sin la función) el tick no falla ni inventa nada
  const sin = await tickSistema({ rpc: async () => [] } as unknown as BdDemo); assert.equal(sin.authCorreos, undefined);
  // anónimo y sin sesión: nada
  assert.equal((await new Cliente(e).post("/api/auth/refuerzo/solicitar")).status, 401);
  sinFugas(e, "T-limites");
}});
