// W6 (cuentas) · INVITACIONES con Supabase Auth, en DOS lados (mismo patrón que la delegación fiscal de W5):
//   · LADO `nexa-sys` (`crearManejadorInvitaciones`): único lugar que conoce la LLAVE DE ADMINISTRACIÓN de Supabase Auth (secreto `FEL_SYS_AUTH_ADMIN_KEY`; la función de cara al usuario, `nexa-api`, NO la recibe nunca).
//     `POST /api/sys/v1/invitar` con el JWT de quien invita en `x-usuario-jwt`: (1) verifica el JWT (ES256/RS256, JWKS); (2) registra la invitación con ESE JWT por la Data API (`api.invitacion_registrar`: la base exige permiso
//     `usuarios.gestionar`, `aal2`, la jerarquía de roles y la empresa de la sesión; el cliente no puede nombrar otra); (3) pide a Supabase Auth que invite al correo (`POST /auth/v1/invite`: crea la cuenta SIN contraseña y envía el
//     correo con el enlace de un solo uso y vencimiento); (4) si Auth falla, REVOCA la invitación recién creada (no queda huérfana). Solo hace eso: ninguna otra operación de administración está expuesta.
//   · LADO `nexa-api` (`crearClienteInvitaciones`): solo reenvía el JWT de la persona; no conoce ninguna llave de administración.
// La aceptación NO pasa por aquí: la hace la persona invitada con SU sesión (`api.invitacion_aceptar`), ver auth_cuentas.ts. Registro libre: no existe (Auth tiene el alta pública desactivada; solo se crean cuentas por invitación).
import { crearClienteGoTrue } from "./auth_supabase.ts";
import { ErrorBd, type Rpc } from "../../proveedores/src/rpc.ts";
import type { Claims } from "./verificador_jwt.ts";

export const RUTA_INVITAR = /^(?:\/functions\/v1)?(?:\/nexa-sys)?\/api\/sys\/v1\/invitar$/;   // ANCLADA, con o sin el prefijo de la función
export const RUTA_INVITAR_CLIENTE = "/api/sys/v1/invitar";
type Limite = { permitir(clave: string): { ok: boolean; reintentarEnS: number } | Promise<{ ok: boolean; reintentarEnS: number }> };

/** API de administración de Supabase Auth, reducida a LO ÚNICO que se usa: invitar. Con llave de servicio: solo existe dentro de `nexa-sys`. */
export interface AdminAuth { invitar(correo: string, redirigir: string): Promise<{ ok: true; existente: boolean } | { ok: false; estado: number }> }
export function crearAdminGoTrue(o: { url: string; claveServicio: string; fetch?: typeof fetch }): AdminAuth {
  if (o.claveServicio.length < 20) throw new Error("clave de administración no válida");
  const go = crearClienteGoTrue({ url: o.url, apikey: o.claveServicio, fetch: o.fetch });
  const acceso = o.claveServicio.startsWith("sb_secret_") ? undefined : o.claveServicio;   // la clave nueva («sb_secret_…», no JWT) solo va en `apikey`; la clásica (JWT) también como portadora
  return { async invitar(correo, redirigir) {
    const r = await go.pedir("POST", `/invite?redirect_to=${encodeURIComponent(redirigir)}`, { email: correo }, acceso);
    if (r.ok) return { ok: true, existente: false };
    if (r.estado === 422 && /email_exists|user_already_exists|email_address_exists/.test(r.codigo)) return { ok: true, existente: true };   // ya tenía cuenta: verá la invitación al iniciar sesión
    return { ok: false, estado: r.estado };
  } };
}

export interface OpcionesInvitaciones {
  verificarJwt: (jwt: string) => Promise<Claims | null>;
  /** Data API con el JWT de la persona que invita (la base decide permiso, aal2, jerarquía y empresa) */
  dataApi: (jwt: string) => Rpc;
  admin: AdminAuth;
  /** Dirección pública de la aplicación (a donde apunta el enlace del correo) */
  appUrl: string;
  limite?: Limite;
}
const CORREO = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
export function crearManejadorInvitaciones(o: OpcionesInvitaciones): (req: Request) => Promise<Response> {
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  return async (req) => {
    if (req.method !== "POST") return json({ codigo: "no_encontrado" }, 404);
    const jwt = /^Bearer (\S+)$/.exec(req.headers.get("x-usuario-jwt") ?? "")?.[1]; if (!jwt) return json({ codigo: "no_autorizado", mensaje: "Sesión no válida" }, 401);
    const claims = await o.verificarJwt(jwt); if (!claims) return json({ codigo: "no_autorizado", mensaje: "Sesión no válida" }, 401);
    if (o.limite) { const l = await o.limite.permitir(`invitar:${claims.sub}`); if (!l.ok) return json({ codigo: "limite", mensaje: "Demasiadas invitaciones. Espera un momento." }, 429); }
    let b: { correo?: unknown; rol?: unknown; permisos_extra?: unknown; establecimiento_id?: unknown }; try { const t = await req.text(); if (t.length > 4096) return json({ codigo: "demasiado_grande" }, 413); b = JSON.parse(t); } catch { return json({ codigo: "solicitud_invalida" }, 400); }
    const correo = typeof b.correo === "string" ? b.correo.trim().toLowerCase() : "", rol = b.rol, extra = Array.isArray(b.permisos_extra) ? b.permisos_extra : [];
    const est = b.establecimiento_id === undefined || b.establecimiento_id === null ? null : b.establecimiento_id;
    if (est !== null && (typeof est !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(est))) return json({ codigo: "solicitud_invalida", mensaje: "Establecimiento no válido" }, 400);
    if (!CORREO.test(correo) || typeof rol !== "string" || !["propietario", "administrador", "emisor", "lector"].includes(rol) || extra.length > 20 || !extra.every((x) => typeof x === "string" && /^[a-z_.]{3,60}$/.test(x))) return json({ codigo: "solicitud_invalida", mensaje: "Datos de invitación no válidos" }, 400);
    const api = o.dataApi(jwt); let id: string;
    try { id = String(est ? await api("invitacion_registrar_est", { p_email: correo, p_rol: rol, p_permisos_extra: extra, p_establecimiento: est }) : await api("invitacion_registrar", { p_email: correo, p_rol: rol, p_permisos_extra: extra })); }
    catch (e) {
      const m = (e as Error).message ?? "", c = (e as ErrorBd).codigo ?? "";
      if (/^FEL_NO_AUTORIZADO/.test(m) || (e as Error).name === "ErrorIdentidad") return json({ codigo: "no_autorizado", mensaje: m.replace(/^FEL_[A-Z_]+:\s*/, "").slice(0, 200) || "Sesión no válida" }, /Sesión no válida|sesión no válida|sin identidad/.test(m) ? 401 : 403);
      if (/^FEL_REGLA/.test(m)) return json({ codigo: "regla", mensaje: m.replace(/^FEL_[A-Z_]+:\s*/, "").slice(0, 200) }, 422);
      if (c === "SQL_23505" || /duplicate key|23505/.test(m)) return json({ codigo: "conflicto", mensaje: "Ya hay una invitación pendiente para ese correo" }, 409);
      return json({ codigo: "error_bd", mensaje: "Error de base de datos" }, 400);   // jamás detalles de la base
    }
    const r = await o.admin.invitar(correo, o.appUrl);
    if (!r.ok) {
      try { await api("invitacion_revocar", { p_invitacion: id }); } catch { /* si tampoco se puede revocar, queda pendiente y visible en la lista para revocarla a mano */ }
      return json({ codigo: "invitacion_no_enviada", mensaje: "No se pudo enviar la invitación. Se canceló el registro." }, 502);
    }
    return json({ invitacion_id: id, correo_enviado: !r.existente });
  };
}

export type ResultadoInvitar = { ok: true; id: string; enviado: boolean } | { ok: false; estado: number; codigo: string; mensaje: string };
export interface ClienteInvitaciones { crear(jwt: string, d: { correo: string; rol: string; permisos_extra: string[]; /** opcional: se asigna al aceptar */ establecimiento_id?: string }): Promise<ResultadoInvitar> }
/** Lado de la función de usuarios: reenvía el JWT de la persona a `nexa-sys`. No conoce ninguna llave de administración. */
export function crearClienteInvitaciones(o: { url: string; apikey?: string; fetch?: typeof fetch }): ClienteInvitaciones {
  if (!/^https:\/\/|^http:\/\/127\.0\.0\.1|^http:\/\/localhost/.test(o.url)) throw new Error("FEL_SISTEMA_URL debe ser https (o local)");
  const f = o.fetch ?? fetch, base = o.url.replace(/\/$/, "");
  return { async crear(jwt, d) {
    const h: Record<string, string> = { "content-type": "application/json", "x-usuario-jwt": `Bearer ${jwt}` }; if (o.apikey) { h.apikey = o.apikey; h.authorization = `Bearer ${o.apikey}`; }
    let r: Response; try { r = await f(base + RUTA_INVITAR_CLIENTE, { method: "POST", headers: h, body: JSON.stringify(d) }); } catch { return { ok: false, estado: 0, codigo: "red", mensaje: "" }; }
    const txt = await r.text(); let j: { invitacion_id?: string; correo_enviado?: boolean; codigo?: string; mensaje?: string } = {}; try { j = txt ? JSON.parse(txt) : {}; } catch { /* ilegible */ }
    if (r.ok && typeof j.invitacion_id === "string") return { ok: true, id: j.invitacion_id, enviado: j.correo_enviado === true };
    return { ok: false, estado: r.status, codigo: String(j.codigo ?? "error").slice(0, 30), mensaje: String(j.mensaje ?? "").slice(0, 200) };
  } };
}
