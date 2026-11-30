// W6 (cuentas) · GESTIÓN DE CUENTA con Supabase Auth, parte del BFF (src/auth_supabase.ts). APAGADO por defecto: solo existe con `FEL_AUTH=supabase`. Rutas (todas bajo `/api/auth/`, todas POST salvo `cuenta`):
//   · GET  cuenta                 estado de seguridad de la persona (factores sin secretos, política de MFA)
//   · POST mfa/inscribir          GoTrue `POST /factors` → secreto y QR UNA sola vez (jamás guardados ni registrados); un solo factor: para cambiarlo, primero la baja (aal2)
//   · POST mfa/activar            verifica el primer código (challenge + verify) → la sesión pasa a `aal2` y se reemiten las cookies
//   · POST mfa/cancelar           cancela una inscripción TOTP todavía NO activada (nunca borra un factor verificado)
//   · POST mfa/baja               baja del factor: exige `aal2` (lo exige la base y GoTrue); si la política del rol lo obliga, el siguiente paso es REINSCRIBIR
//   · POST clave/cambiar          exige la contraseña actual (se comprueba contra GoTrue), política de longitud/comunes, límite de intentos, y revoca las DEMÁS sesiones
//   · POST recuperar              correo de recuperación (lo envía Supabase Auth); respuesta GENÉRICA exista o no la cuenta; límites por correo y por IP
//   · POST recuperar/restablecer  canjea el enlace de UN SOLO USO y fija la contraseña; revoca TODAS las sesiones y NO inicia sesión (aunque la cuenta tenga MFA, se entra por el inicio normal)
//   · POST invitaciones           invita a una persona (permiso, rol y aal2 los decide la BASE; el correo lo envía Supabase Auth por la API de administración de `nexa-sys`, nunca desde esta función)
//   · POST invitaciones/revocar   revoca una invitación pendiente (solo la propia empresa)
//   · POST invitacion/aceptar     la persona invitada canjea su enlace de UN SOLO USO, define su contraseña y queda con el rol de la invitación; el MFA según su rol se exige a continuación
// Lo que NO hace: decidir permisos, roles ni identidad (los decide la base con el JWT); guardar secretos; escribir tokens en respuestas. Los eventos de acceso se registran con huellas (nunca el correo completo).
import type { ClienteGoTrue, PersonaAuth, Tokens } from "./auth_supabase.ts";
import type { Claims } from "./verificador_jwt.ts";
import type { Rpc } from "../../proveedores/src/rpc.ts";
import type { ClienteInvitaciones } from "./auth_invitaciones.ts";
import { validarClave } from "./politica_clave.ts";

type Limite = { permitir(clave: string): { ok: boolean; reintentarEnS: number } | Promise<{ ok: boolean; reintentarEnS: number }> };
type Cookies = [string, string][];
type Auth = { ok: true; jwt: string; claims: Claims; cookies: Cookies } | { ok: false; respuesta: Response };
export type EventoAcceso = { evento: string; /** con JWT el evento lo firma la identidad del token; sin él, es anónimo (solo huella) */ jwt?: string; datos?: Record<string, string | number | boolean> };
export type NivelMfa = "ok" | "requerida" | "inscribir";

export interface DepsCuentas {
  go: ClienteGoTrue;
  json: (x: unknown, status?: number, extra?: Cookies) => Response;
  autenticar: (req: Request) => Promise<Auth>;
  persona: (jwt: string) => Promise<PersonaAuth>;
  /** Persona tras aceptar, si hace falta, las invitaciones pendientes de una cuenta que ya existía */
  personaEfectiva: (jwt: string) => Promise<PersonaAuth>;
  nivelMfa: (p: PersonaAuth) => NivelMfa;
  esRechazoDeSesion: (e: unknown) => boolean;
  cuerpo: (req: Request) => Promise<Record<string, unknown> | null>;
  borrar: () => Cookies;
  responderSesion: (t: Tokens, status: number) => Promise<Response>;
  sinSesion: () => Response; limitado: (s: number) => Response; entradaInvalida: () => Response;
  ipDe: (req: Request) => string; huella: (t: string) => Promise<string>; ahora: () => number;
  auditar: (e: EventoAcceso) => Promise<void>; reg: (evento: string, d?: Record<string, string | number | boolean>) => void;
  limites: { cuenta: Limite; mfa: Limite; clave: Limite; recuperarCorreo: Limite; recuperarIp: Limite; enlaceIp: Limite; enlace: Limite };
  dataApi: (jwt: string) => Rpc;
  /** Dirección pública a la que Supabase Auth redirige desde el correo (el enlace lleva el token en el FRAGMENTO, que no viaja a ningún servidor) */
  appUrl: string;
  /** Cliente de la invitación (lado `nexa-sys`); sin él, invitar responde 404 */
  invitar?: ClienteInvitaciones;
  /** Código de correo del ingreso (auth_refuerzo.ts; apagado por omisión): `true` = a esta sesión le falta confirmarlo; solo las rutas de refuerzo (`exigir: "refuerzo"`) pasan */
  refuerzoPendiente?: (req: Request, jwt: string, claims: Claims, p: PersonaAuth) => Promise<boolean>;
}

const TOKEN = /^[A-Za-z0-9_-]{16,200}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, CORREO = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const MSG_RECUPERAR = "Si el correo corresponde a una cuenta, te enviamos un enlace para restablecer la contraseña. Revisa tu bandeja (y el correo no deseado); el enlace vence pronto y solo sirve una vez.";
const MSG_ENLACE = "El enlace no es válido o ya venció. Pide uno nuevo.";
const MSG_NO_DISPONIBLE = "El servicio de acceso no está disponible. Inténtalo de nuevo en un momento.";
const ROLES_INVITABLES = ["administrador", "emisor", "lector", "propietario"];

export function crearCuentas(d: DepsCuentas) {
  const noDisponible = () => d.json({ codigo: "no_disponible", mensaje: MSG_NO_DISPONIBLE }, 503);
  const errorGo = (r: { estado: number }, c: Cookies = []) => r.estado === 401 ? d.sinSesion() : r.estado === 0 || r.estado >= 500 ? noDisponible() : d.json({ codigo: "no_disponible", mensaje: MSG_NO_DISPONIBLE }, 503, c);

  /** Sesión + persona de la base. `exigir`: «ok» (la app completa) o «inscripcion» (también vale quien debe inscribir su MFA). Devuelve la respuesta de rechazo si no cumple. */
  async function sesion(req: Request, exigir: "ok" | "inscripcion" | "refuerzo"): Promise<{ jwt: string; claims: Claims; cookies: Cookies; p: PersonaAuth } | Response> {
    const a = await d.autenticar(req); if (!a.ok) return a.respuesta;
    let p: PersonaAuth;
    try { p = await d.persona(a.jwt); } catch (e) { if (d.esRechazoDeSesion(e)) return d.sinSesion(); d.reg("persona_error"); return d.json({ codigo: "no_disponible", mensaje: "El servicio no está disponible." }, 503); }
    const n = d.nivelMfa(p);
    if (n === "requerida") return d.json({ codigo: "mfa_requerido", mensaje: "Escribe el código de 6 dígitos de tu aplicación de autenticación." }, 401, a.cookies);
    if (n === "inscribir" && exigir !== "inscripcion") return d.json({ codigo: "mfa_inscripcion_requerida", mensaje: "Debes configurar la verificación en dos pasos antes de continuar." }, 403, a.cookies);
    if (exigir !== "refuerzo" && d.refuerzoPendiente) {   // administrador sin TOTP en un dispositivo nuevo: hasta confirmar el código de correo NINGUNA ruta de cuenta (contraseña, TOTP, invitaciones…) responde
      let pendiente = false; try { pendiente = await d.refuerzoPendiente(req, a.jwt, a.claims, p); } catch (e) { if (d.esRechazoDeSesion(e)) return d.sinSesion(); pendiente = true; }
      if (pendiente) return d.json({ codigo: "refuerzo_requerido", mensaje: "Para continuar, confirma el código que te enviamos al correo." }, 403, a.cookies);
    }
    return { jwt: a.jwt, claims: a.claims, cookies: a.cookies, p };
  }
  const huellaIp = async (req: Request) => (await d.huella(d.ipDe(req))).slice(0, 8);

  // ------------------------------------------------------------------ estado de seguridad
  async function cuenta(req: Request): Promise<Response> {
    const s = await sesion(req, "inscripcion"); if (s instanceof Response) return s;
    const pf = await d.go.perfil(s.jwt); if (!pf.ok) return errorGo(pf, s.cookies);
    const verificados = pf.v.factores.filter((f) => f.tipo === "totp" && f.estado === "verified");
    return d.json({ nombre: s.p.nombre, rol: s.p.rol, plataforma: s.p.plataforma, mfa: { inscrito: verificados.length > 0, aal2: s.p.aal2, requerida: s.p.mfaObligatoria || s.p.mfaRequerida, factores: verificados.map((f) => ({ id: f.id, nombre: f.nombre, creado: f.creado })) } }, 200, s.cookies);
  }

  // ------------------------------------------------------------------ MFA: inscripción, activación y baja
  async function inscribir(req: Request): Promise<Response> {
    const s = await sesion(req, "inscripcion"); if (s instanceof Response) return s;
    if (s.p.mfaInscrito) return d.json({ codigo: "mfa_ya_inscrito", mensaje: "Ya tienes un factor configurado. Para cambiarlo, primero quítalo (con tu código)." }, 409, s.cookies);
    const l = await d.limites.mfa.permitir(`mfa-ins:${s.claims.sub}`); if (!l.ok) { d.reg("mfa_ins_limitado"); return d.limitado(l.reintentarEnS); }
    const pf = await d.go.perfil(s.jwt); if (!pf.ok) return errorGo(pf, s.cookies);
    for (const f of pf.v.factores) if (f.estado !== "verified") await d.go.borrarFactor(s.jwt, f.id);   // un solo intento pendiente: los anteriores sin verificar se descartan
    const r = await d.go.inscribirTotp(s.jwt, `nexa-${d.ahora().toString(36)}`, "Nexa FEL"); if (!r.ok) return errorGo(r, s.cookies);
    await d.auditar({ evento: "mfa_inscripcion_iniciada", jwt: s.jwt, datos: { factor: "totp" } });
    return d.json({ factor_id: r.v.id, secreto: r.v.secreto, uri: r.v.uri, qr: r.v.qr, aviso: "Guarda este secreto solo en tu aplicación de autenticación: no volverá a mostrarse." }, 200, s.cookies);   // ÚNICA vez que el secreto sale del servidor
  }
  /** Cancela una inscripción TOTP todavía NO activada (el QR se escaneó mal, se perdió la pantalla…). Nunca borra un factor verificado: para quitar uno activo está «baja» (exige el código). */
  async function cancelar(req: Request): Promise<Response> {
    const s = await sesion(req, "inscripcion"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const factor = typeof b?.factor_id === "string" ? b.factor_id : ""; if (!b || !UUID.test(factor)) return d.entradaInvalida();
    const l = await d.limites.mfa.permitir(`mfa-can:${s.claims.sub}`); if (!l.ok) { d.reg("mfa_can_limitado"); return d.limitado(l.reintentarEnS); }
    const pf = await d.go.perfil(s.jwt); if (!pf.ok) return errorGo(pf, s.cookies);
    const f = pf.v.factores.find((x) => x.id === factor);
    if (!f) return d.json({ ok: true, mensaje: "Esa inscripción ya no existe." }, 200, s.cookies);   // idempotente
    if (f.estado === "verified") return d.json({ codigo: "mfa_ya_activo", mensaje: "Ese factor ya está activo. Para quitarlo, usa «Quitar» con tu código de la aplicación." }, 409, s.cookies);
    const r = await d.go.borrarFactor(s.jwt, factor); if (!r.ok) return r.estado === 401 ? d.sinSesion() : errorGo(r, s.cookies);
    await d.auditar({ evento: "mfa_baja", jwt: s.jwt, datos: { factor: "totp", motivo: "inscripcion_cancelada" } });   // evento ya permitido por la base (sin migración nueva); el motivo distingue la baja de un factor activo
    return d.json({ ok: true, mensaje: "Inscripción cancelada. Puedes empezar de nuevo cuando quieras." }, 200, s.cookies);
  }
  async function activar(req: Request): Promise<Response> {
    const s = await sesion(req, "inscripcion"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const factor = typeof b?.factor_id === "string" ? b.factor_id : "", codigo = typeof b?.codigo === "string" ? b.codigo.trim() : "";
    if (!b || !UUID.test(factor) || !/^\d{6}$/.test(codigo)) return d.json({ codigo: "mfa_incorrecto", mensaje: "El código no es correcto o venció. Inténtalo con el siguiente." }, 401, s.cookies);
    if (s.p.mfaInscrito) return d.json({ codigo: "mfa_ya_inscrito", mensaje: "Ya tienes un factor configurado." }, 409, s.cookies);
    const l = await d.limites.mfa.permitir(`mfa-act:${s.claims.sub}`); if (!l.ok) { d.reg("mfa_act_limitado"); return d.limitado(l.reintentarEnS); }
    const ch = await d.go.desafio(s.jwt, factor); if (!ch.ok) return ch.estado === 404 || ch.estado === 422 ? d.json({ codigo: "mfa_no_encontrado", mensaje: "Ese intento de inscripción ya no existe. Empieza de nuevo." }, 404, s.cookies) : errorGo(ch, s.cookies);
    const v = await d.go.verificar(s.jwt, factor, ch.v, codigo);
    if (!v.ok) {
      if (v.estado === 400 || v.estado === 422) { d.reg("mfa_ins_fallido", { estado: v.estado }); await d.auditar({ evento: "mfa_fallido", jwt: s.jwt, datos: { motivo: "inscripcion", factor: "totp" } }); return d.json({ codigo: "mfa_incorrecto", mensaje: "El código no es correcto o venció. Inténtalo con el siguiente." }, 401, s.cookies); }
      return errorGo(v, s.cookies);
    }
    await d.auditar({ evento: "mfa_inscrito", jwt: v.v.acceso, datos: { factor: "totp", aal: "aal2" } });
    return await d.responderSesion(v.v, 200);   // cookies nuevas (aal2, MISMO session_id) y el siguiente paso
  }
  async function baja(req: Request): Promise<Response> {
    const s = await sesion(req, "ok"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const factor = typeof b?.factor_id === "string" ? b.factor_id : ""; if (!b || !UUID.test(factor)) return d.entradaInvalida();
    if (!s.p.aal2) return d.json({ codigo: "mfa_aal2_requerido", mensaje: "Para quitar la verificación en dos pasos debes haber ingresado con tu código." }, 403, s.cookies);
    const l = await d.limites.mfa.permitir(`mfa-baja:${s.claims.sub}`); if (!l.ok) return d.limitado(l.reintentarEnS);
    const pf = await d.go.perfil(s.jwt); if (!pf.ok) return errorGo(pf, s.cookies);
    if (!pf.v.factores.some((f) => f.id === factor)) return d.json({ codigo: "mfa_no_encontrado", mensaje: "Ese factor no existe." }, 404, s.cookies);
    const r = await d.go.borrarFactor(s.jwt, factor);
    if (!r.ok) return r.estado === 401 ? d.sinSesion() : r.estado === 403 || r.estado === 422 ? d.json({ codigo: "mfa_aal2_requerido", mensaje: "Para quitar la verificación en dos pasos debes haber ingresado con tu código." }, 403, s.cookies) : errorGo(r, s.cookies);
    await d.auditar({ evento: "mfa_baja", jwt: s.jwt, datos: { factor: "totp" } });
    let reinscribir = false; try { reinscribir = d.nivelMfa(await d.persona(s.jwt)) === "inscribir"; } catch { reinscribir = s.p.mfaObligatoria || s.p.mfaRequerida; }
    return d.json({ ok: true, mfa_inscripcion: reinscribir, mensaje: reinscribir ? "Quitaste tu factor. Tu rol exige verificación en dos pasos: configura uno nuevo para continuar." : "Quitaste la verificación en dos pasos." }, 200, s.cookies);
  }

  // ------------------------------------------------------------------ cambio de contraseña (con sesión)
  async function cambiarClave(req: Request): Promise<Response> {
    const s = await sesion(req, "ok"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const actual = typeof b?.actual === "string" ? b.actual : "", nueva = typeof b?.nueva === "string" ? b.nueva : "";
    if (!b || actual.length < 1 || actual.length > 200) return d.entradaInvalida();
    const pf = await d.go.perfil(s.jwt); if (!pf.ok) return errorGo(pf, s.cookies);
    const malo = validarClave(nueva, { correo: pf.v.correo, nombre: s.p.nombre, actual }); if (malo) return d.json({ codigo: malo.codigo, mensaje: malo.mensaje }, 422, s.cookies);   // la política primero: una contraseña floja no gasta intentos ni toca a GoTrue
    const l = await d.limites.clave.permitir(`clave:${s.claims.sub}`); if (!l.ok) { d.reg("clave_limitado"); return d.limitado(l.reintentarEnS); }   // limita los intentos de adivinar la actual con una sesión robada
    // «contraseña actual»: se comprueba contra GoTrue (abre una sesión aparte que se cierra enseguida); sin ella, una sesión robada no podría fijar una contraseña nueva
    const v = await d.go.clave(pf.v.correo, actual);
    if (!v.ok) {
      if (v.estado === 0 || v.estado >= 500) return noDisponible();
      d.reg("clave_actual_incorrecta"); await d.auditar({ evento: "clave_cambio_fallido", jwt: s.jwt, datos: { motivo: "actual_incorrecta" } });
      return d.json({ codigo: "clave_actual_incorrecta", mensaje: "La contraseña actual no es correcta." }, 403, s.cookies);
    }
    await d.go.cerrar(v.v.acceso);   // la sesión de comprobación no queda abierta
    const c = await d.go.cambiarClave(s.jwt, nueva);
    if (!c.ok) { if (c.estado === 422 || c.estado === 400) return d.json({ codigo: "clave_debil", mensaje: "Supabase Auth rechazó la contraseña. Usa una más larga o menos común." }, 422, s.cookies); return errorGo(c, s.cookies); }
    await d.auditar({ evento: "clave_cambiada", jwt: s.jwt });
    const o = await d.go.cerrarAlcance(s.jwt, "others");   // las demás sesiones (otros dispositivos) dejan de valer; esta sigue
    if (!o.ok && o.estado !== 401) return d.json({ codigo: "cierre_incompleto", mensaje: "Cambiamos tu contraseña, pero no pudimos cerrar tus otras sesiones. Cierra sesión en tus demás dispositivos." }, 502, s.cookies);
    return d.json({ ok: true, mensaje: "Contraseña cambiada. Se cerraron tus otras sesiones." }, 200, s.cookies);
  }

  // ------------------------------------------------------------------ recuperación (sin sesión)
  async function recuperar(req: Request): Promise<Response> {
    if (!d.appUrl) return d.json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);   // sin dirección pública configurada no hay a dónde mandar el enlace
    const b = await d.cuerpo(req); const correo = typeof b?.correo === "string" ? b.correo.trim().toLowerCase() : "";
    if (!b || !CORREO.test(correo)) return d.entradaInvalida();
    const ip = await huellaIp(req), hc = (await d.huella(correo)).slice(0, 16);
    const li = await d.limites.recuperarIp.permitir(`rec-ip:${d.ipDe(req)}`);
    if (!li.ok) { await d.auditar({ evento: "recuperacion_bloqueada", datos: { huella: hc, ip, motivo: "ip" } }); return d.limitado(li.reintentarEnS); }
    const lc = await d.limites.recuperarCorreo.permitir(`rec-correo:${correo}`);   // el límite vale IGUAL exista o no la cuenta: no revela nada. Al pasarse, se responde lo mismo SIN enviar otro correo
    if (!lc.ok) { await d.auditar({ evento: "recuperacion_bloqueada", datos: { huella: hc, ip, motivo: "correo" } }); return d.json({ ok: true, mensaje: MSG_RECUPERAR }); }
    const r = await d.go.recuperar(correo, d.appUrl);
    if (!r.ok && (r.estado === 0 || r.estado >= 500)) return noDisponible();   // un fallo de Auth no depende de que la cuenta exista
    await d.auditar({ evento: "recuperacion_solicitada", datos: { huella: hc, ip } });
    return d.json({ ok: true, mensaje: MSG_RECUPERAR });   // GENÉRICA: misma respuesta, mismo estado, exista o no la cuenta (y aunque GoTrue limite el envío)
  }
  async function restablecer(req: Request): Promise<Response> {
    const b = await d.cuerpo(req); const nueva = typeof b?.nueva === "string" ? b.nueva : "";
    // Dos formas de llegar: «token» (token_hash de la plantilla propia) o «acceso» (el enlace PREDETERMINADO de Supabase Auth: tras /verify regresa a la aplicación con la sesión de recuperación en el fragmento; plan Free sin SMTP propio no permite cambiar la plantilla).
    // «acceso» se valida con el propio Supabase Auth (GET /user): no se confía en nada de lo que traiga; solo permite cambiar la contraseña de SU dueño, igual que si llamara a Supabase directamente.
    const JWT = /^[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{10,4000}$/;
    const acceso = typeof b?.acceso === "string" && JWT.test(b.acceso) ? b.acceso : "", token = acceso ? acceso.slice(-64).replace(/[^A-Za-z0-9_-]/g, "x").padEnd(16, "x") : (typeof b?.token === "string" ? b.token : "");
    if (!b || (!acceso && !TOKEN.test(token))) return d.json({ codigo: "enlace_invalido", mensaje: MSG_ENLACE }, 410);
    const malo = validarClave(nueva); if (malo) return d.json({ codigo: malo.codigo, mensaje: malo.mensaje }, 422);   // ANTES de gastar el enlace de un solo uso
    const ip = await huellaIp(req), ht = (await d.huella(token)).slice(0, 16);
    const li = await d.limites.enlaceIp.permitir(`enl-ip:${d.ipDe(req)}`), lt = await d.limites.enlace.permitir(`enl:${token}`);
    if (!li.ok || !lt.ok) { await d.auditar({ evento: "recuperacion_bloqueada", datos: { huella: ht, ip, motivo: "enlace" } }); return d.limitado(Math.max(li.reintentarEnS, lt.reintentarEnS)); }
    const v = acceso ? await (async () => { const pf0 = await d.go.perfil(acceso); return pf0.ok ? { ok: true as const, v: { acceso } } : { ok: false as const, estado: pf0.estado }; })() : await d.go.verificarEnlace("recovery", token);
    if (!v.ok) { if (v.estado === 0 || v.estado >= 500) return noDisponible(); await d.auditar({ evento: "recuperacion_invalida", datos: { huella: ht, ip } }); return d.json({ codigo: "enlace_invalido", mensaje: MSG_ENLACE }, 410, d.borrar()); }   // vencido, ya usado o inventado: el mismo mensaje
    const cerrarTodo = async () => { const g = await d.go.cerrarAlcance(v.v.acceso, "global"); return g.ok || g.estado === 401; };
    const pf = await d.go.perfil(v.v.acceso);
    if (pf.ok) { const m2 = validarClave(nueva, { correo: pf.v.correo }); if (m2) { await cerrarTodo(); return d.json({ codigo: m2.codigo, mensaje: `${m2.mensaje} Pide un enlace nuevo para intentarlo otra vez.` }, 422, d.borrar()); } }
    const c = await d.go.cambiarClave(v.v.acceso, nueva);
    if (!c.ok) { await cerrarTodo(); return c.estado === 422 || c.estado === 400 ? d.json({ codigo: "clave_debil", mensaje: "Supabase Auth rechazó la contraseña. Pide un enlace nuevo y usa una más larga o menos común." }, 422, d.borrar()) : errorGo(c, d.borrar()); }
    await d.auditar({ evento: "clave_restablecida", jwt: v.v.acceso, datos: { motivo: "recuperacion" } });   // se registra con la identidad de la sesión de recuperación, ANTES de revocarla
    const cerrada = await cerrarTodo();   // TODAS las sesiones (la de recuperación y las que hubiera): nadie queda dentro con la contraseña vieja
    if (!cerrada) return d.json({ codigo: "cierre_incompleto", mensaje: "Cambiamos tu contraseña, pero no pudimos cerrar tus sesiones abiertas. Cierra sesión en tus dispositivos." }, 502, d.borrar());
    return d.json({ ok: true, mensaje: "Contraseña cambiada. Inicia sesión con la nueva." }, 200, d.borrar());   // NO se abre sesión: si la cuenta tiene verificación en dos pasos, se entra por el inicio normal (contraseña + código)
  }

  // ------------------------------------------------------------------ invitaciones
  async function invitar(req: Request): Promise<Response> {
    if (!d.invitar) return d.json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);
    const s = await sesion(req, "ok"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const correo = typeof b?.correo === "string" ? b.correo.trim().toLowerCase() : "", rol = typeof b?.rol === "string" ? b.rol : "";
    const extra = b?.permisos_extra === undefined ? [] : Array.isArray(b.permisos_extra) ? b.permisos_extra as unknown[] : null;
    const est = b?.establecimiento_id === undefined || b.establecimiento_id === null || b.establecimiento_id === "" ? undefined : b.establecimiento_id;   // opcional: establecimiento que se asignará al aceptar (la base exige `establecimientos.asignar` y que sea activo de SU empresa)
    if (!b || !extra || !CORREO.test(correo) || !ROLES_INVITABLES.includes(rol) || extra.length > 20 || !extra.every((x) => typeof x === "string" && /^[a-z_.]{3,60}$/.test(x)) || (est !== undefined && (typeof est !== "string" || !UUID.test(est)))) return d.entradaInvalida();
    const r = await d.invitar.crear(s.jwt, { correo, rol, permisos_extra: extra as string[], ...(est ? { establecimiento_id: est as string } : {}) });
    if (!r.ok) return r.estado === 401 ? d.sinSesion() : r.estado === 403 ? d.json({ codigo: "no_autorizado", mensaje: r.mensaje || "No puedes invitar con ese rol." }, 403, s.cookies) : r.estado === 409 ? d.json({ codigo: "conflicto", mensaje: "Ya hay una invitación pendiente para ese correo." }, 409, s.cookies)
      : r.estado === 422 ? d.json({ codigo: "regla", mensaje: r.mensaje || "La invitación no cumple las reglas." }, 422, s.cookies) : r.estado === 429 ? d.limitado(60) : d.json({ codigo: "no_disponible", mensaje: "No se pudo enviar la invitación. Inténtalo de nuevo." }, 502, s.cookies);
    return d.json({ ok: true, invitacion_id: r.id, mensaje: "Invitación registrada. Si la persona aún no tiene cuenta, recibirá un correo con el enlace; si ya la tiene, la verá al iniciar sesión." }, 200, s.cookies);   // idéntico exista o no la cuenta: este formulario no es un oráculo de cuentas
  }
  async function revocarInvitacion(req: Request): Promise<Response> {
    const s = await sesion(req, "ok"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const id = typeof b?.id === "string" ? b.id : ""; if (!b || !UUID.test(id)) return d.entradaInvalida();
    try { await d.dataApi(s.jwt)("invitacion_revocar", { p_invitacion: id }); }
    catch (e) { if (d.esRechazoDeSesion(e)) return d.json({ codigo: "no_autorizado", mensaje: "No puedes revocar esa invitación." }, 403, s.cookies); const m = (e as Error).message ?? ""; return /no encontrada/.test(m) ? d.json({ codigo: "no_encontrado", mensaje: "No hay una invitación pendiente con ese identificador." }, 404, s.cookies) : d.json({ codigo: "no_disponible", mensaje: "No se pudo revocar la invitación." }, 502, s.cookies); }
    return d.json({ ok: true }, 200, s.cookies);
  }
  async function aceptarInvitacion(req: Request): Promise<Response> {
    const b = await d.cuerpo(req); const token = typeof b?.token === "string" ? b.token : "", clave = typeof b?.clave === "string" ? b.clave : "", nombre = typeof b?.nombre === "string" ? b.nombre.trim() : undefined;
    if (!b || !TOKEN.test(token)) return d.json({ codigo: "enlace_invalido", mensaje: MSG_ENLACE }, 410);
    const malo = validarClave(clave, { nombre }); if (malo) return d.json({ codigo: malo.codigo, mensaje: malo.mensaje }, 422);   // ANTES de gastar el enlace
    if (nombre !== undefined && (nombre.length < 3 || nombre.length > 80 || /[\u0000-\u001f]/.test(nombre))) return d.json({ codigo: "entrada_invalida", mensaje: "El nombre debe tener de 3 a 80 caracteres." }, 400);
    const ip = await huellaIp(req), ht = (await d.huella(token)).slice(0, 16);
    const li = await d.limites.enlaceIp.permitir(`enl-ip:${d.ipDe(req)}`), lt = await d.limites.enlace.permitir(`enl:${token}`);
    if (!li.ok || !lt.ok) { await d.auditar({ evento: "invitacion_bloqueada", datos: { huella: ht, ip } }); return d.limitado(Math.max(li.reintentarEnS, lt.reintentarEnS)); }
    const v = await d.go.verificarEnlace("invite", token);   // un solo uso y vencimiento: los decide Supabase Auth
    if (!v.ok) { if (v.estado === 0 || v.estado >= 500) return noDisponible(); await d.auditar({ evento: "invitacion_invalida", datos: { huella: ht, ip } }); return d.json({ codigo: "enlace_invalido", mensaje: MSG_ENLACE }, 410, d.borrar()); }
    const cerrarTodo = async () => { await d.go.cerrarAlcance(v.v.acceso, "global"); };
    const pf = await d.go.perfil(v.v.acceso);
    if (pf.ok) { const m2 = validarClave(clave, { correo: pf.v.correo, nombre }); if (m2) { await cerrarTodo(); return d.json({ codigo: m2.codigo, mensaje: `${m2.mensaje} Pide que te reenvíen la invitación.` }, 422, d.borrar()); } }
    try { await d.dataApi(v.v.acceso)("invitacion_aceptar", { p_nombre: nombre ?? null }); }   // el rol y la empresa son los de la invitación (la base los lee de su tabla; el cliente no los envía)
    catch (e) {
      await cerrarTodo();
      if (d.esRechazoDeSesion(e) || /invitación vigente|FEL_/.test((e as Error).message ?? "")) return d.json({ codigo: "invitacion_no_vigente", mensaje: "La invitación ya no está vigente (se revocó, venció o ya se usó). Pide una nueva." }, 410, d.borrar());
      return noDisponible();
    }
    const c = await d.go.cambiarClave(v.v.acceso, clave);
    if (!c.ok) { await cerrarTodo(); return c.estado === 422 || c.estado === 400 ? d.json({ codigo: "clave_debil", mensaje: "Supabase Auth rechazó la contraseña. Usa una más larga o menos común y vuelve a abrir tu enlace de invitación, o usa «¿Olvidaste tu contraseña?»." }, 422, d.borrar()) : errorGo(c, d.borrar()); }
    await d.auditar({ evento: "invitacion_aceptada", jwt: v.v.acceso, datos: { motivo: "enlace" } });
    return await d.responderSesion(v.v, 200);   // la persona entra; si su rol exige verificación en dos pasos, el siguiente paso es inscribirla
  }

  return {
    /** Rutas bajo `/api/auth/` (sin el prefijo) → manejador. `GET` solo para `cuenta`. */
    post: { "mfa/inscribir": inscribir, "mfa/cancelar": cancelar, "mfa/activar": activar, "mfa/baja": baja, "clave/cambiar": cambiarClave, "recuperar": recuperar, "recuperar/restablecer": restablecer, "invitaciones": invitar, "invitaciones/revocar": revocarInvitacion, "invitacion/aceptar": aceptarInvitacion } as Record<string, (req: Request) => Promise<Response>>,
    get: { "cuenta": cuenta } as Record<string, (req: Request) => Promise<Response>>,
    /** La misma sesión de las rutas de cuenta (la reutilizan los módulos que se acoplan, p. ej. auth_refuerzo.ts: una sola autenticación por producto) */
    sesion,
  };
}
