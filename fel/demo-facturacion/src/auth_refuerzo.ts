// AUTENTICACIÓN REFORZADA POR CÓDIGO DE CORREO, DISPOSITIVOS RECONOCIDOS Y REVOCACIÓN (BFF; parte de W6, auth_supabase.ts). APAGADO por defecto: solo existe con `FEL_AUTH_REFUERZO=1` (código de correo) y/o `FEL_AUTH_DISPOSITIVOS=1` (dispositivos).
// MÓDULO REUTILIZABLE: no conoce nada de facturación. Lo único de cada producto (FEL, y mañana CORE, HOTEL, POS, COLEGIOS, OPERACIONES) es la base que lo respalda (M-Z2/M-Z3/M-Z4 con sus nombres) y la lista de roles que lo usan: la política vive en la base, no se copia por módulo.
// Qué ES: una verificación adicional «REFORZADA» = un código de 6 dígitos que Supabase Auth manda al correo de la persona (`/otp` → `/verify` tipo `email`). Qué NO ES: aal2. Solo un factor MFA real (TOTP) da aal2; aquí NADA lo simula. La BASE decide el nivel de cada operación leyendo el claim `amr` del JWT (método `otp` con su instante, ventana de 10 minutos); este módulo solo consigue
//   ese JWT. TOTP sigue siendo la alternativa y, para lo más sensible (anulaciones, canales, credenciales), la ÚNICA vía.
// Rutas (todas bajo `/api/auth/`):
//   · GET  nivel                   nivel de la sesión (aal2 / reforzada con minutos restantes / aal1), qué ofrece este servidor, y si ESTE navegador es un dispositivo reconocido
//   · POST refuerzo/solicitar      pide el código al correo de la sesión (NUNCA a una dirección que mande el cliente). Antes se RESERVA cupo en la base (M-Z4: topes por persona y proyecto, espera creciente, alerta, bloqueo seguro); sin cupo no se pide nada. Respuesta genérica.
//   · POST refuerzo/verificar      canjea el código: Supabase Auth crea una sesión NUEVA del mismo usuario con `amr=otp`; se comprueba que es la MISMA persona y empresa, que el JWT trae `amr=otp` reciente y que la base reconoce la sesión; solo entonces se reemplazan las cookies y se REVOCA la sesión anterior.
//   · GET  dispositivos / dispositivos/empresa     lista propia / de la empresa (sin huellas)
//   · GET  correo/estado           consumo del correo de autenticación (M-Z4): estado ok/alerta/bloqueado y porcentaje para la administración de la empresa; solo la plataforma ve las cifras del proyecto
//   · POST dispositivos/registrar  registra ESTE navegador (cookie `fel_dv` HttpOnly+Secure+SameSite=Strict con un identificador aleatorio de 256 bits; en la base solo su SHA-256); la base exige aal2 o reforzada vigente en ese instante
//   · POST dispositivos/revocar    revoca uno (propio, o de la empresa si es administrador)
//   · POST sesiones/revocar        cierra mis OTRAS sesiones, o (propietario/administrador) TODAS las sesiones y dispositivos de una persona de su empresa
// Un dispositivo reconocido NUNCA es un nivel ni sustituye al código: solo exime del código DEL INGRESO en administradores sin TOTP (`pendiente`). Las operaciones sensibles piden igualmente reforzada vigente o aal2. La cookie `fel_dv` sola no autentica a nadie: sin sesión de Auth no sirve de nada.
// NUNCA se registra ni se devuelve un código, un token, un correo completo ni una huella de dispositivo.
import type { ClienteGoTrue, PersonaAuth, Tokens } from "./auth_supabase.ts";
import type { Claims } from "./verificador_jwt.ts";
import type { Rpc } from "../../proveedores/src/rpc.ts";
import type { EventoAcceso } from "./auth_cuentas.ts";

export const COOKIE_DISPOSITIVO = "fel_dv";
type Cookies = [string, string][];
type Limite = { permitir(clave: string): { ok: boolean; reintentarEnS: number } | Promise<{ ok: boolean; reintentarEnS: number }> };
type SesionOk = { jwt: string; claims: Claims; cookies: Cookies; p: PersonaAuth };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, ID_DISPOSITIVO = /^[A-Za-z0-9_-]{43}$/;
/** Roles de empresa que pueden usar el código de correo (la base decide igual: lo cumplen solo propietario y administrador). */
export const ROLES_REFUERZO = ["propietario", "administrador"];

export interface ConfigRefuerzo {
  /** FEL_AUTH_REFUERZO: ofrecer y exigir el código de correo (apagado por omisión) */ activo: boolean;
  /** FEL_AUTH_DISPOSITIVOS: reconocer dispositivos (apagado por omisión) */ dispositivos: boolean;
  /** cookies Secure */ seguro: boolean;
  /** vida de la cookie del dispositivo (días; la base manda: caduca a los 90 por omisión) */ dispositivoDias: number;
}
export interface DepsRefuerzo {
  cfg: ConfigRefuerzo;
  go: Pick<ClienteGoTrue, "perfil" | "codigoCorreo" | "verificarCodigo" | "cerrar" | "cerrarAlcance">;
  json: (x: unknown, status?: number, extra?: Cookies) => Response;
  cuerpo: (req: Request) => Promise<Record<string, unknown> | null>;
  borrar: () => Cookies; cookiesDe: (t: Tokens) => Cookies; cookieDe: (req: Request, nombre: string) => string | null;
  /** Sesión + persona de la base (la misma de las rutas de cuenta). `refuerzo`: no aplica el bloqueo «falta el código» (es la ruta para cumplirlo). */
  sesion: (req: Request, exigir: "ok" | "inscripcion" | "refuerzo") => Promise<SesionOk | Response>;
  persona: (jwt: string) => Promise<PersonaAuth>;
  verificarJwt: (jwt: string) => Promise<Claims | null>;
  dataApi: (jwt: string) => Rpc;
  esRechazoDeSesion: (e: unknown) => boolean;
  limites: { solicitarPersona: Limite; solicitarIp: Limite; verificarPersona: Limite; verificarIp: Limite; dispositivos: Limite };
  limitado: (s: number) => Response; entradaInvalida: () => Response; sinSesion: () => Response;
  ipDe: (req: Request) => string; huella: (t: string) => Promise<string>; ahora: () => number;
  auditar: (e: EventoAcceso) => Promise<void>; reg: (evento: string, d?: Record<string, string | number | boolean>) => void;
}

const sha256hex = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))), (x) => x.toString(16).padStart(2, "0")).join("");
const aleatorio256 = () => { const b = crypto.getRandomValues(new Uint8Array(32)); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
/** Segundos desde el último método `otp` del claim `amr` (o null si no hay). Solo mira lo que firmó Supabase Auth; la base hace su propia comprobación. */
export function segundosDesdeOtp(claims: Claims, ahoraMs: number): number | null {
  const amr = Array.isArray(claims.amr) ? claims.amr as { method?: unknown; timestamp?: unknown }[] : []; let mejor: number | null = null;
  for (const a of amr) if (a && a.method === "otp" && typeof a.timestamp === "number" && Number.isFinite(a.timestamp)) { const s = Math.floor(ahoraMs / 1000) - a.timestamp; if (mejor === null || s < mejor) mejor = s; }
  return mejor;
}
const FUNCION_AUSENTE = /could not find the function|PGRST202|function .* does not exist|no existe la función|ruta no simulada/i;
const MSG_CODIGO_PEDIDO = "Te enviamos un código de 6 dígitos al correo de tu cuenta. Escríbelo aquí; vence en pocos minutos. Si no llega, revisa el correo no deseado antes de pedir otro.";
const MSG_NO_DISPONIBLE = "El servicio de acceso no está disponible. Inténtalo de nuevo en un momento.";

export function crearRefuerzo(d: DepsRefuerzo) {
  const noDisponible = () => d.json({ codigo: "no_disponible", mensaje: MSG_NO_DISPONIBLE }, 503);
  const apagado = () => d.json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);
  const msgDe = (e: unknown) => e instanceof Error ? e.message : "";
  const huellaIp = async (req: Request) => (await d.huella(d.ipDe(req))).slice(0, 8);

  // ------------------------------------------------------------------ ¿falta el código del ingreso? (administradores sin TOTP, con la regla encendida en la base Y en el servidor)
  const cacheNivel = new Map<string, { hasta: number; v: Record<string, unknown> }>();
  async function nivelBase(jwt: string, sub: string): Promise<Record<string, unknown>> {
    const k = sub, c = cacheNivel.get(k), t = d.ahora();
    if (c && c.hasta > t) return c.v;   // la regla de la base casi nunca cambia: 60 s de memoria por persona
    if (cacheNivel.size > 500) for (const [x, v] of cacheNivel) if (v.hasta <= t) cacheNivel.delete(x);
    const v = ((await d.dataApi(jwt)("nivel_autenticacion", {})) ?? {}) as Record<string, unknown>; cacheNivel.set(k, { hasta: t + 60_000, v }); return v;
  }
  async function dispositivoReconocido(req: Request, jwt: string): Promise<boolean> {
    if (!d.cfg.dispositivos) return false;
    const id = d.cookieDe(req, COOKIE_DISPOSITIVO); if (!id || !ID_DISPOSITIVO.test(id)) return false;
    try { return (await d.dataApi(jwt)("dispositivo_comprobar", { p_huella: await sha256hex(id) })) === true; } catch { return false; }
  }
  /** `true` = falta el código de correo para usar la aplicación en ESTE ingreso. Falla CERRADO: si la base no responde, se pide el código. */
  async function pendiente(req: Request | undefined, jwt: string, claims: Claims, p: PersonaAuth): Promise<boolean> {
    if (!d.cfg.activo) return false;
    if (p.plataforma || p.mfaInscrito || !p.empresa || !ROLES_REFUERZO.includes(p.rol)) return false;   // plataforma y quien tiene TOTP: su política es otra; emisor/lector: sin código (decisión del propietario)
    if (segundosDesdeOtp(claims, d.ahora()) !== null) return false;   // la sesión nació de un código de correo
    try { const n = await nivelBase(jwt, p.id); if (n.reforzada_activa !== true) return false; }
    catch (e) { if (d.esRechazoDeSesion(e)) throw e; return !FUNCION_AUSENTE.test(msgDe(e)); }   // la base aún no tiene M-Z2: no hay regla que cumplir; cualquier otro fallo: se pide el código (falla CERRADO)
    return !(req && await dispositivoReconocido(req, jwt));
  }
  const respuestaPendiente = (cookies: Cookies) => d.json({ codigo: "refuerzo_requerido", mensaje: "Para entrar desde este dispositivo, confirma el código que te enviamos al correo." }, 403, cookies);

  // ------------------------------------------------------------------ nivel actual
  async function nivel(req: Request): Promise<Response> {
    const s = await d.sesion(req, "refuerzo"); if (s instanceof Response) return s;
    let n: Record<string, unknown> = {}; try { n = await nivelBase(s.jwt, s.p.id); } catch (e) { if (d.esRechazoDeSesion(e)) return d.sinSesion(); }
    const seg = segundosDesdeOtp(s.claims, d.ahora()), ventana = typeof n.ventana_min === "number" ? n.ventana_min : 10, rest = seg === null ? 0 : Math.max(0, Math.ceil((ventana * 60 - seg) / 60));
    const reforzada = n.reforzada === true && rest > 0;   // lo que decide la base (si la regla está apagada, el código no sirve); el conteo de minutos es solo para mostrarlo
    const ofrece = d.cfg.activo && n.reforzada_activa === true && !s.p.plataforma && !s.p.mfaInscrito && ROLES_REFUERZO.includes(s.p.rol);
    return d.json({ aal2: s.p.aal2, reforzada, minutos_restantes: reforzada ? rest : 0, ventana_min: ventana, rol: s.p.rol, metodo: s.p.aal2 ? "totp" : reforzada ? "correo" : "ninguno",
      correo_disponible: ofrece, totp_inscrito: s.p.mfaInscrito, dispositivos_disponibles: d.cfg.dispositivos, este_dispositivo: await dispositivoReconocido(req, s.jwt), pendiente: await pendiente(req, s.jwt, s.claims, s.p) }, 200, s.cookies);
  }

  // ------------------------------------------------------------------ pedir el código
  async function solicitar(req: Request): Promise<Response> {
    if (!d.cfg.activo) return apagado();
    const s = await d.sesion(req, "refuerzo"); if (s instanceof Response) return s;
    if (s.p.plataforma) return d.json({ codigo: "sin_refuerzo", mensaje: "La cuenta de la plataforma usa solo la aplicación de autenticación." }, 403, s.cookies);
    if (!ROLES_REFUERZO.includes(s.p.rol)) return d.json({ codigo: "sin_refuerzo", mensaje: "Tu perfil no necesita código por correo para trabajar." }, 403, s.cookies);
    if (s.p.mfaInscrito) return d.json({ codigo: "usa_totp", mensaje: "Ya tienes una aplicación de autenticación: usa su código de 6 dígitos." }, 409, s.cookies);
    const li = await d.limites.solicitarIp.permitir(`rf-sol-ip:${d.ipDe(req)}`), lp = await d.limites.solicitarPersona.permitir(`rf-sol:${s.p.id}`);
    if (!li.ok || !lp.ok) { d.reg("refuerzo_solicitar_limitado"); return d.limitado(Math.max(li.reintentarEnS, lp.reintentarEnS)); }
    let n: Record<string, unknown>; try { n = await nivelBase(s.jwt, s.p.id); } catch (e) { return d.esRechazoDeSesion(e) ? d.sinSesion() : noDisponible(); }
    if (n.reforzada_activa !== true) return d.json({ codigo: "refuerzo_apagado", mensaje: "La verificación por correo no está activa en esta empresa. Usa la aplicación de autenticación." }, 409, s.cookies);
    // 1) cupo en la BASE (compartido entre instancias): ANTES de pedir nada a Supabase Auth
    let r: Record<string, unknown>;
    try { r = (await d.dataApi(s.jwt)("auth_correo_reservar", { p_tipo: "codigo_reforzada" })) as Record<string, unknown>; }
    catch (e) { if (d.esRechazoDeSesion(e)) return d.sinSesion(); d.reg("refuerzo_reserva_error"); return noDisponible(); }   // sin M-Z4 (o sin base) no hay forma de limitar el consumo: falla CERRADO
    if (!r || r.ok !== true) {
      const m = String(r?.motivo ?? ""), esp = Math.max(1, Math.min(3600, Number(r?.reintentar_en_s) || 60)); d.reg("refuerzo_solicitar_rechazado", { motivo: /^[a-z_]{1,30}$/.test(m) ? m : "desconocido" });
      if (m === "limite_total") return d.json({ codigo: "envio_en_pausa", mensaje: "El envío de códigos por correo está en pausa por hoy. Usa tu aplicación de autenticación o pide ayuda al administrador de la plataforma." }, 503, s.cookies);
      return d.json({ codigo: m === "espera" ? "espera" : "limite", mensaje: m === "espera" ? `Espera ${esp} segundos antes de pedir otro código.` : "Pediste demasiados códigos. Espera un rato antes de intentarlo otra vez." }, 429, [...s.cookies, ["retry-after", String(esp)]]);
    }
    // 2) el correo es el de la SESIÓN (Supabase Auth), nunca uno que mande el cliente
    const pf = await d.go.perfil(s.jwt); if (!pf.ok) return pf.estado === 401 ? d.sinSesion() : noDisponible();
    const e = await d.go.codigoCorreo(pf.v.correo);
    if (!e.ok) { d.reg("refuerzo_correo_error", { estado: e.estado }); if (e.estado === 429) return d.json({ codigo: "espera", mensaje: "Espera un momento antes de pedir otro código." }, 429, [...s.cookies, ["retry-after", "60"]]); return noDisponible(); }
    d.reg("refuerzo_solicitado");
    return d.json({ ok: true, mensaje: MSG_CODIGO_PEDIDO }, 200, s.cookies);
  }

  // ------------------------------------------------------------------ canjear el código
  async function verificar(req: Request): Promise<Response> {
    if (!d.cfg.activo) return apagado();
    const s = await d.sesion(req, "refuerzo"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const codigo = typeof b?.codigo === "string" ? b.codigo.trim() : "";
    if (!b || !/^\d{6}$/.test(codigo)) return d.json({ codigo: "codigo_incorrecto", mensaje: "Escribe los 6 dígitos del código que llegó a tu correo (sin espacios)." }, 401, s.cookies);
    if (s.p.plataforma || s.p.mfaInscrito || !ROLES_REFUERZO.includes(s.p.rol)) return d.json({ codigo: "sin_refuerzo", mensaje: "Tu cuenta usa otra forma de verificación." }, 403, s.cookies);
    const lp = await d.limites.verificarPersona.permitir(`rf-ver:${s.p.id}`), li = await d.limites.verificarIp.permitir(`rf-ver-ip:${d.ipDe(req)}`);
    if (!lp.ok || !li.ok) { d.reg("refuerzo_verificar_limitado"); return d.limitado(Math.max(lp.reintentarEnS, li.reintentarEnS)); }
    const pf = await d.go.perfil(s.jwt); if (!pf.ok) return pf.estado === 401 ? d.sinSesion() : noDisponible();
    const v = await d.go.verificarCodigo(pf.v.correo, codigo);
    if (!v.ok) {
      if (v.estado === 0 || v.estado >= 500) return noDisponible();
      d.reg("refuerzo_fallido", { estado: v.estado }); await d.auditar({ evento: "mfa_fallido", jwt: s.jwt, datos: { factor: "correo", motivo: "codigo" } });
      return d.json({ codigo: "codigo_incorrecto", mensaje: "El código no es correcto o venció. Pide uno nuevo." }, 401, s.cookies);   // incorrecto, vencido o ya usado: el MISMO mensaje
    }
    // La sesión que devuelve Supabase Auth es NUEVA. Antes de aceptarla se comprueba TODO; si algo falla, se revoca y la sesión anterior queda como estaba.
    const nueva = v.v, deshacer = async () => { try { await d.go.cerrar(nueva.acceso); } catch { /* ya no existe */ } };
    const c2 = await d.verificarJwt(nueva.acceso);
    if (!c2) { await deshacer(); return noDisponible(); }
    if (c2.sub !== s.claims.sub) { d.reg("refuerzo_otra_persona"); await deshacer(); return d.json({ codigo: "codigo_incorrecto", mensaje: "El código no es correcto o venció. Pide uno nuevo." }, 401, s.cookies); }   // el código era de OTRA cuenta: jamás se cambia de persona
    const seg = segundosDesdeOtp(c2, d.ahora());
    if (seg === null || seg > 120) { d.reg("refuerzo_sin_amr"); await deshacer(); return d.json({ codigo: "refuerzo_no_disponible", mensaje: "No pudimos confirmar la verificación. Usa tu aplicación de autenticación o pide ayuda al administrador." }, 502, s.cookies); }   // Supabase no marcó el método: no se finge nada
    let p2: PersonaAuth; try { p2 = await d.persona(nueva.acceso); } catch { await deshacer(); return noDisponible(); }
    if (p2.id !== s.p.id || p2.empresa !== s.p.empresa || p2.rol !== s.p.rol) { d.reg("refuerzo_persona_distinta"); await deshacer(); return d.json({ codigo: "refuerzo_no_disponible", mensaje: "No pudimos confirmar la verificación." }, 502, s.cookies); }
    cacheNivel.delete(s.p.id);
    try { await d.go.cerrar(s.jwt); } catch { /* la sesión anterior ya no sirve de todos modos si la base la revoca */ }   // la sesión de contraseña se revoca: no queda una sesión hermana viva
    await d.auditar({ evento: "mfa_ok", jwt: nueva.acceso, datos: { factor: "correo", aal: "aal1" } });   // el evento existente, con factor «correo» y aal1: nunca se presenta como aal2
    const n = await nivelBase(nueva.acceso, p2.id).catch(() => ({} as Record<string, unknown>)), ventana = typeof n.ventana_min === "number" ? n.ventana_min : 10;
    return d.json({ ok: true, reforzada: true, ventana_min: ventana, aal2: false, mensaje: `Verificación por correo confirmada. Vale ${ventana} minutos para operaciones de administración; no sustituye a la verificación en dos pasos.` }, 200, d.cookiesDe(nueva));
  }

  // ------------------------------------------------------------------ dispositivos
  const atributosCookie = (dias: number) => `Path=/; HttpOnly; SameSite=Strict${d.cfg.seguro ? "; Secure" : ""}; Max-Age=${Math.max(1, Math.floor(dias)) * 86400}`;
  const borrarCookieDispositivo = (): [string, string] => ["set-cookie", `${COOKIE_DISPOSITIVO}=; Path=/; HttpOnly; SameSite=Strict${d.cfg.seguro ? "; Secure" : ""}; Max-Age=0`];
  const sinDispositivos = () => !d.cfg.dispositivos;
  const errorBase = (e: unknown, cookies: Cookies): Response => {
    const m = msgDe(e);
    if (/verificación reciente/i.test(m)) return d.json({ codigo: "verificacion_reciente_requerida", mensaje: "Para esto necesitas una verificación reciente: pide un código al correo (o usa tu aplicación de autenticación) y vuelve a intentarlo." }, 403, cookies);
    if (/ya tienes \d+ dispositivos/i.test(m)) return d.json({ codigo: "limite_dispositivos", mensaje: "Ya tienes el máximo de dispositivos reconocidos. Revoca alguno primero." }, 409, cookies);
    if (/no existe|FEL_NO_ENCONTRADO/i.test(m)) return d.json({ codigo: "no_encontrado", mensaje: "Ese dispositivo no existe." }, 404, cookies);
    if (/más de una empresa|plataforma:/i.test(m)) return d.json({ codigo: "no_permitido", mensaje: "Esa cuenta pertenece a más de una empresa o a la plataforma: lo decide el administrador de la plataforma." }, 403, cookies);
    if (/sin permiso|FEL_NO_AUTORIZADO/i.test(m) && !/sesión no válida/i.test(m)) return d.json({ codigo: "sin_permiso", mensaje: "No tienes permiso para esto, o necesita una verificación más fuerte (aplicación de autenticación)." }, 403, cookies);
    if (d.esRechazoDeSesion(e)) return d.sinSesion();
    d.reg("refuerzo_base_error"); return noDisponible();
  };
  async function dispositivosListar(req: Request): Promise<Response> {
    if (sinDispositivos()) return apagado();
    const s = await d.sesion(req, "ok"); if (s instanceof Response) return s;
    try { const l = (await d.dataApi(s.jwt)("dispositivos_listar", {})) as unknown; return d.json({ dispositivos: Array.isArray(l) ? l : [], este_dispositivo: await dispositivoReconocido(req, s.jwt) }, 200, s.cookies); } catch (e) { return errorBase(e, s.cookies); }
  }
  async function dispositivosEmpresa(req: Request): Promise<Response> {
    if (sinDispositivos()) return apagado();
    const s = await d.sesion(req, "ok"); if (s instanceof Response) return s;
    try { const l = (await d.dataApi(s.jwt)("dispositivos_empresa_listar", {})) as unknown; return d.json({ dispositivos: Array.isArray(l) ? l : [] }, 200, s.cookies); } catch (e) { return errorBase(e, s.cookies); }
  }
  async function dispositivoRegistrar(req: Request): Promise<Response> {
    if (sinDispositivos()) return apagado();
    const s = await d.sesion(req, "ok"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); if (!b) return d.entradaInvalida();
    const etiqueta = typeof b.etiqueta === "string" ? b.etiqueta.trim().slice(0, 60) : "";
    if (etiqueta.length < 1 || /[<>@\u0000-\u001f]/.test(etiqueta)) return d.json({ codigo: "entrada_invalida", mensaje: "Ponle un nombre corto sin símbolos, por ejemplo «Android · Chrome»." }, 400, s.cookies);
    const l = await d.limites.dispositivos.permitir(`rf-dv:${s.p.id}`); if (!l.ok) return d.limitado(l.reintentarEnS);
    const id = aleatorio256();   // un identificador NUEVO en cada registro: no se reutiliza el de la cookie anterior (sin fijación)
    try { await d.dataApi(s.jwt)("dispositivo_registrar", { p_huella: await sha256hex(id), p_etiqueta: etiqueta }); } catch (e) { return errorBase(e, s.cookies); }
    return d.json({ ok: true, mensaje: "Este dispositivo quedó reconocido. Puedes revocarlo cuando quieras." }, 200, [...s.cookies, ["set-cookie", `${COOKIE_DISPOSITIVO}=${id}; ${atributosCookie(d.cfg.dispositivoDias)}`]]);
  }
  async function dispositivoRevocar(req: Request): Promise<Response> {
    if (sinDispositivos()) return apagado();
    const s = await d.sesion(req, "ok"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); const id = typeof b?.id === "string" ? b.id : ""; if (!b || !UUID.test(id)) return d.entradaInvalida();
    const l = await d.limites.dispositivos.permitir(`rf-dv:${s.p.id}`); if (!l.ok) return d.limitado(l.reintentarEnS);
    const antes = await dispositivoReconocido(req, s.jwt);
    try { await d.dataApi(s.jwt)("dispositivo_revocar", { p_id: id }); } catch (e) { return errorBase(e, s.cookies); }
    const despues = antes ? await dispositivoReconocido(req, s.jwt) : false;
    return d.json({ ok: true, este_dispositivo: despues, mensaje: "Dispositivo revocado: ya no se reconocerá." }, 200, antes && !despues ? [...s.cookies, borrarCookieDispositivo()] : s.cookies);
  }

  /** Consumo del correo de autenticación (M-Z4) para la administración: solo estado y porcentaje; las cifras del proyecto, solo a la plataforma. */
  async function correoEstado(req: Request): Promise<Response> {
    if (!d.cfg.activo) return apagado();
    const s = await d.sesion(req, "ok"); if (s instanceof Response) return s;
    try { return d.json((await d.dataApi(s.jwt)("auth_correo_estado", {})) ?? {}, 200, s.cookies); } catch (e) { return errorBase(e, s.cookies); }
  }
  // ------------------------------------------------------------------ sesiones
  async function sesionesRevocar(req: Request): Promise<Response> {
    const s = await d.sesion(req, "ok"); if (s instanceof Response) return s;
    const b = await d.cuerpo(req); if (!b) return d.entradaInvalida();
    const usuario = typeof b.usuario === "string" && b.usuario ? b.usuario : null; if (usuario !== null && !UUID.test(usuario)) return d.entradaInvalida();
    const l = await d.limites.dispositivos.permitir(`rf-ses:${s.p.id}`); if (!l.ok) return d.limitado(l.reintentarEnS);
    if (usuario === null || usuario.toLowerCase() === s.p.id.toLowerCase()) {   // mis OTRAS sesiones (esta sigue)
      const r = await d.go.cerrarAlcance(s.jwt, "others"); if (!r.ok && r.estado !== 401) return noDisponible();
      await d.auditar({ evento: "logout", jwt: s.jwt, datos: { motivo: "otras_sesiones" } });
      return d.json({ ok: true, mensaje: "Cerramos tus otras sesiones. Esta sigue abierta." }, 200, s.cookies);
    }
    // las de OTRA persona: la base exige permiso de gestión de usuarios, nivel administrativo y que la cuenta sea solo de esta empresa
    try { const n = await d.dataApi(s.jwt)("sesiones_revocar", { p_user: usuario, p_dispositivos: b.dispositivos !== false }); return d.json({ ok: true, sesiones: typeof n === "number" ? n : 0, mensaje: "Cerramos todas las sesiones de esa persona y revocamos sus dispositivos." }, 200, s.cookies); }
    catch (e) { return errorBase(e, s.cookies); }
  }

  return {
    pendiente, respuestaPendiente, segundosDesdeOtp,
    post: { "refuerzo/solicitar": solicitar, "refuerzo/verificar": verificar, "dispositivos/registrar": dispositivoRegistrar, "dispositivos/revocar": dispositivoRevocar, "sesiones/revocar": sesionesRevocar } as Record<string, (req: Request) => Promise<Response>>,
    get: { "nivel": nivel, "dispositivos": dispositivosListar, "dispositivos/empresa": dispositivosEmpresa, "correo/estado": correoEstado } as Record<string, (req: Request) => Promise<Response>>,
  };
}
export type Refuerzo = ReturnType<typeof crearRefuerzo>;
