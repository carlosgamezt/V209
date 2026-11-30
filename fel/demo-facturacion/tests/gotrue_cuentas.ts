// EXTENSIÓN del GoTrue SIMULADO para la GESTIÓN DE CUENTA (W6 · cuentas) — SOLO PRUEBAS, nunca producción. Se enchufa a `crearGoTrueSimulado({ extender })` y agrega el contrato que usa el BFF (src/auth_cuentas.ts):
//   · POST /factors (inscribir TOTP: secreto y QR en una sola respuesta) · challenge/verify de un factor PENDIENTE (verifica el primer código → factor verificado + sesión `aal2` + refresh rotado, MISMO session_id)
//   · DELETE /factors/{id} (un factor verificado exige sesión `aal2`; al quitarlo se revocan las OTRAS sesiones de la persona)
//   · PUT /user {password} (política mínima de GoTrue, `same_password`) · POST /logout?scope=others|global
//   · POST /recover → 200 exista o no la cuenta (no enumera); un envío por minuto por cuenta (429 `over_email_send_rate_limit`); el correo SALE por el BUZÓN SIMULADO `correos` (jamás real)
//   · POST /verify {type, token_hash} → enlace de UN SOLO USO y con vencimiento (usado, vencido, inventado o de otro tipo → 403 `otp_expired`, el mismo para todos)
//   · POST /invite (API de ADMINISTRACIÓN: exige la llave de servicio de PRUEBA en `apikey`): crea la cuenta SIN contraseña y manda el correo con el enlace; si ya existe y está confirmada → 422 `email_exists`
// El enlace de los correos es `<redirect_to>#/invitacion?token_hash=…&type=invite` o `#/recuperar?token_hash=…&type=recovery` (el token va en el FRAGMENTO).
import { verificar as verificarTotp } from "../src/totp.ts";
import type { InternosGoTrue, UsuarioSim } from "./gotrue_simulado.ts";

export interface CorreoSim { para: string; tipo: "recovery" | "invite" | "otp"; enlace: string; token: string; en: number; /** solo `otp`: el código de 6 dígitos del correo de verificación */ codigo?: string }
export interface OpcionesCuentasSim { claveAdmin: string; /** PRUEBA DE CONTRATO: el canje del código NO marca `amr=otp` (un Auth que no cumpliera lo esperado) */ otpSinAmr?: boolean; /** PRUEBA DE CONTRATO: el canje devuelve una sesión de OTRA cuenta (id) */ otpCuentaAjena?: string; /** espera mínima entre dos códigos de correo de la misma cuenta (ms; 60 s por omisión, como GoTrue) */ otpEsperaMs?: number; /** vida del código de correo (ms; 1 h por omisión) */ otpCodigoMs?: number; otpMs?: number; minimoClave?: number; /** si la persona tiene factor, cambiar la contraseña exige aal2 (como el «secure password change» de GoTrue) */ clave_exige_aal2?: boolean }
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const secretoAleatorio = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => BASE32[b % 32]).join("");
const qrDe = (secreto: string, correo: string) => {   // MARCADOR de QR (no escaneable): GoTrue real devuelve un SVG de verdad; aquí basta una imagen SVG en `data:`
  let celdas = ""; for (let i = 0; i < 49; i++) if ((secreto.charCodeAt(i % secreto.length) + i * 7) % 3 === 0) celdas += `<rect x='${(i % 7) * 4}' y='${Math.floor(i / 7) * 4}' width='4' height='4'/>`;
  return `data:image/svg+xml;utf-8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28' fill='black'>${celdas}<title>QR simulado de ${correo.split("@")[0]}</title></svg>`;
};
export function crearExtensionCuentas(opts: OpcionesCuentasSim) {
  const codigos = new Map<string, { userId: string; codigo: string; hasta: number; usado: boolean; fallos: number }>(), ultimoOtp = new Map<string, number>();
  const correos: CorreoSim[] = [], otps = new Map<string, { userId: string; tipo: "recovery" | "invite"; hasta: number; usado: boolean }>(), ultimoEnvio = new Map<string, number>();
  const llamadas = { otp: 0, verificarOtp: 0, invitar: 0, recuperar: 0, verificar: 0, inscribir: 0, bajaFactor: 0, cambiarClave: 0, cerrarOtras: 0, cerrarGlobal: 0 };
  const otpMs = opts.otpMs ?? 3_600_000, minimo = opts.minimoClave ?? 8;
  const extender = (x: InternosGoTrue) => {
    const cuerpo = async (req: Request) => { try { return JSON.parse((await req.text()) || "{}") as Record<string, unknown>; } catch { return {}; } };
    const publica = (req: Request) => req.headers.get("apikey") === x.apikey || req.headers.get("apikey") === opts.claveAdmin;
    const emitirOtp = (userId: string, tipo: "recovery" | "invite") => { const token = x.aleatorio(24); otps.set(token, { userId, tipo, hasta: x.ahora() + otpMs, usado: false }); return token; };
    const revocarOtras = async (userId: string, conservar?: string) => { for (const [sid, s] of [...x.sesiones]) if (s.userId === userId && sid !== conservar) await x.revocar(sid); };
    return async (req: Request, u: URL, ruta: string): Promise<Response | null> => {
      const m = req.method;
      if (ruta === "/invite" && m === "POST") {   // ADMINISTRACIÓN: solo con la llave de servicio de prueba
        llamadas.invitar++; if (req.headers.get("apikey") !== opts.claveAdmin) return x.error(401, "not_admin");
        const b = await cuerpo(req), correo = String(b.email ?? "").trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return x.error(422, "validation_failed");
        let usr = x.porCorreo.get(correo); if (usr && usr.confirmado !== false) return x.error(422, "email_exists");
        if (!usr) { usr = { id: crypto.randomUUID(), correo, confirmado: false } as UsuarioSim; x.usuarios.push(usr); x.porCorreo.set(correo, usr); x.porId.set(usr.id, usr); await x.db.query("insert into auth.users (id, email, email_confirmed_at) values ($1, $2, null)", [usr.id, correo]); }
        const token = emitirOtp(usr.id, "invite"), redirect = u.searchParams.get("redirect_to") ?? "";
        correos.push({ para: correo, tipo: "invite", enlace: `${redirect}#/invitacion?token_hash=${token}&type=invite`, token, en: x.ahora() });
        return x.json(200, { id: usr.id, email: correo, invited_at: new Date(x.ahora()).toISOString() });
      }
      if (!publica(req)) return null;   // sin llave pública: lo resuelve el simulador base (401)
      if (ruta === "/recover" && m === "POST") {
        llamadas.recuperar++; const b = await cuerpo(req), correo = String(b.email ?? "").trim().toLowerCase(), usr = x.porCorreo.get(correo);
        if (usr && usr.confirmado !== false) {
          if (x.ahora() - (ultimoEnvio.get(usr.id) ?? -1e12) < 60_000) return x.error(429, "over_email_send_rate_limit");
          ultimoEnvio.set(usr.id, x.ahora()); const token = emitirOtp(usr.id, "recovery"), redirect = u.searchParams.get("redirect_to") ?? "";
          correos.push({ para: correo, tipo: "recovery", enlace: `${redirect}#/recuperar?token_hash=${token}&type=recovery`, token, en: x.ahora() });
        }
        return x.json(200, {});   // 200 exista o no la cuenta
      }
      if (ruta === "/otp" && m === "POST") {   // código de 6 dígitos al correo (inicio de sesión sin contraseña): 200 exista o no la cuenta; un envío por minuto por cuenta; el correo SALE por el BUZÓN SIMULADO
        llamadas.otp++; const b = await cuerpo(req), correo = String(b.email ?? "").trim().toLowerCase(), usr = x.porCorreo.get(correo);
        if (usr && usr.confirmado !== false) {
          if (x.ahora() - (ultimoOtp.get(usr.id) ?? -1e12) < (opts.otpEsperaMs ?? 60_000)) return x.error(429, "over_email_send_rate_limit");
          ultimoOtp.set(usr.id, x.ahora()); const codigo = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
          codigos.set(usr.id, { userId: usr.id, codigo, hasta: x.ahora() + (opts.otpCodigoMs ?? 3_600_000), usado: false, fallos: 0 });
          correos.push({ para: correo, tipo: "otp", enlace: "", token: codigo, codigo, en: x.ahora() });
        }
        return x.json(200, {});
      }
      if (ruta === "/verify" && m === "POST" && (await req.clone().json().catch(() => ({})) as Record<string, unknown>).type === "email") {   // canje del código: crea una sesión NUEVA del MISMO usuario con `amr` = otp y el instante del canje
        llamadas.verificarOtp++; const b = await cuerpo(req), usr = x.porCorreo.get(String(b.email ?? "").trim().toLowerCase()), c = usr ? codigos.get(usr.id) : undefined;
        if (!usr || !c || c.usado || c.hasta < x.ahora() || c.fallos >= 5) return x.error(403, "otp_expired");   // vencido, usado, inventado o sin código: el MISMO error
        if (String(b.token ?? "") !== c.codigo) { c.fallos++; return x.error(403, "otp_expired"); }
        c.usado = true; const dueno = opts.otpCuentaAjena ? x.porId.get(opts.otpCuentaAjena)! : usr; const { sid, rt } = await x.nuevaSesion(dueno.id); if (!opts.otpSinAmr) x.sesiones.get(sid)!.amr = [{ method: "otp", timestamp: Math.floor(x.ahora() / 1000) }]; return x.emitir(sid, rt);
      }
      if (ruta === "/verify" && m === "POST") {
        llamadas.verificar++; const b = await cuerpo(req), o = otps.get(String(b.token_hash ?? ""));
        if (!o || o.usado || o.hasta < x.ahora() || o.tipo !== b.type) return x.error(403, "otp_expired");   // vencido, usado, inventado o de otro tipo: el MISMO error
        o.usado = true; const usr = x.porId.get(o.userId)!;
        if (usr.confirmado === false) { usr.confirmado = true; await x.db.query("update auth.users set email_confirmed_at = now() where id = $1", [usr.id]); }
        const { sid, rt } = await x.nuevaSesion(usr.id); return x.emitir(sid, rt);
      }
      if (ruta === "/user" && m === "PUT") {
        llamadas.cambiarClave++; const s = await x.sesionDe(req); if (!s) return x.error(401, "bad_jwt"); const usr = x.porId.get(s.userId)!, b = await cuerpo(req);
        if (opts.clave_exige_aal2 && usr.semillaTotp && x.sesiones.get(s.sid)?.aal !== "aal2") return x.error(422, "insufficient_aal");
        if (typeof b.password !== "string" || b.password.length < minimo) return x.error(422, "weak_password");
        if (usr.clave === b.password) return x.error(422, "same_password");
        usr.clave = b.password; return x.json(200, x.usuarioJson(usr));
      }
      if (ruta === "/logout" && m === "POST") {
        const scope = u.searchParams.get("scope"); if (scope !== "others" && scope !== "global") return null;
        const s = await x.sesionDe(req); if (!s) return x.error(401, "bad_jwt");
        if (scope === "others") { llamadas.cerrarOtras++; await revocarOtras(s.userId, s.sid); } else { llamadas.cerrarGlobal++; await revocarOtras(s.userId); }
        return x.json(204, null);
      }
      if (ruta === "/factors" && m === "POST") {
        llamadas.inscribir++; const s = await x.sesionDe(req); if (!s) return x.error(401, "bad_jwt"); const usr = x.porId.get(s.userId)!, b = await cuerpo(req);
        if (b.factor_type !== "totp") return x.error(422, "validation_failed");
        if (usr.semillaTotp) return x.error(422, "mfa_verified_factor_exists");
        const nombre = String(b.friendly_name ?? "").slice(0, 40); if ((usr.pendientes ?? []).some((p) => p.nombre === nombre)) return x.error(422, "mfa_factor_name_conflict");
        const id = crypto.randomUUID(), semilla = secretoAleatorio(); (usr.pendientes ??= []).push({ id, semilla, nombre });
        await x.db.query("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'unverified', now(), now())", [id, usr.id]);
        const emisor = encodeURIComponent(String(b.issuer ?? "Nexa FEL"));
        return x.json(200, { id, type: "totp", friendly_name: nombre, totp: { qr_code: qrDe(semilla, usr.correo), secret: semilla, uri: `otpauth://totp/${emisor}:${encodeURIComponent(usr.correo)}?secret=${semilla}&issuer=${emisor}` } });
      }
      const f = /^\/factors\/([^/]+)\/(challenge|verify)$/.exec(ruta);
      if (f && m === "POST") {   // solo factores PENDIENTES (inscripción en curso); los verificados los atiende el simulador base
        const s = await x.sesionDe(req); if (!s) return null; const usr = x.porId.get(s.userId)!, pend = (usr.pendientes ?? []).find((p) => p.id === f[1]); if (!pend) return null;
        if (f[2] === "challenge") { const id = crypto.randomUUID(); x.desafios.set(id, { factor: pend.id, userId: usr.id, hasta: x.ahora() + 300_000 }); return x.json(200, { id, type: "totp", expires_at: Math.floor(x.ahora() / 1000) + 300 }); }
        const b = await cuerpo(req), d = x.desafios.get(String(b.challenge_id ?? ""));
        if (!d || d.userId !== usr.id || d.factor !== pend.id || d.hasta < x.ahora()) return x.error(400, "mfa_challenge_expired");
        x.desafios.delete(String(b.challenge_id));
        if (!(await verificarTotp(pend.semilla, String(b.code ?? ""), x.ahora()))) return x.error(400, "mfa_verification_failed");
        usr.semillaTotp = pend.semilla; usr.factorId = pend.id; usr.pendientes = (usr.pendientes ?? []).filter((p) => p.id !== pend.id);
        await x.db.query("update auth.mfa_factors set status = 'verified', updated_at = now() where id = $1", [pend.id]);
        x.sesiones.get(s.sid)!.aal = "aal2"; await x.db.query("update auth.sessions set aal = 'aal2' where id = $1", [s.sid]);
        for (const [t, r] of x.refrescos) if (r.sid === s.sid) x.refrescos.delete(t);
        const rt = x.aleatorio(9); x.refrescos.set(rt, { sid: s.sid, usado: false }); return x.emitir(s.sid, rt);
      }
      const dl = /^\/factors\/([^/]+)$/.exec(ruta);
      if (dl && m === "DELETE") {
        llamadas.bajaFactor++; const s = await x.sesionDe(req); if (!s) return x.error(401, "bad_jwt"); const usr = x.porId.get(s.userId)!, id = dl[1];
        if ((usr.pendientes ?? []).some((p) => p.id === id)) { usr.pendientes = usr.pendientes!.filter((p) => p.id !== id); await x.db.query("delete from auth.mfa_factors where id = $1", [id]); return x.json(200, { id }); }
        if (usr.semillaTotp && usr.factorId === id) {
          if (x.sesiones.get(s.sid)?.aal !== "aal2") return x.error(422, "insufficient_aal");   // quitar un factor verificado exige haber pasado el segundo paso
          usr.semillaTotp = undefined; usr.factorId = undefined; await x.db.query("delete from auth.mfa_factors where id = $1", [id]); await revocarOtras(usr.id, s.sid); return x.json(200, { id });
        }
        return x.error(404, "mfa_factor_not_found");
      }
      return null;
    };
  };
  return { extender, correos, otps, codigos, llamadas, claveAdmin: opts.claveAdmin, ultimoCorreo: (para: string, tipo?: string) => [...correos].reverse().find((c) => c.para === para.toLowerCase() && (!tipo || c.tipo === tipo)) };
}
export type ExtensionCuentasSim = ReturnType<typeof crearExtensionCuentas>;
