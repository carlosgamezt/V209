// Función de nube de la demostración (Supabase Edge Function «nexa-demo», Deno). Solo atiende /api/* y /salud, y SOLO si la petición trae el secreto del intermediario de Cloudflare:
// llamarla directamente por su dirección de Supabase no sirve de nada. Sin estado propio: todo (datos, sesiones, estado de los simuladores) vive en PostgreSQL, así que puede haber
// varias instancias y reinicios en cualquier momento. No siembra la base ni registra contraseñas (lo hace el aprovisionamiento una vez); nunca imprime credenciales.
import type { BdDemo } from "../src/bd.ts";
import { bdDeEntorno } from "./bd_entorno.ts";
import { AlmacenPg } from "../src/almacen.ts";
import { mundoExistente } from "../src/mundo_demo.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { PERSONAS } from "../src/mundo_practico.ts";
import { Sesiones } from "../src/sesiones.ts";
import { LimiteTasa } from "../src/limite.ts";
import { LimiteTasaPg } from "../src/limite_pg.ts";
import { crearEndurecimiento } from "../src/endurecimiento.ts";
import { leerConfigPublicada } from "../src/publicado.ts";
import { crearApi } from "../src/api.ts";
import { lectorDeAlcanceBd } from "../src/alcance_establecimientos.ts";
import { adminDeBd } from "../src/admin_establecimientos.ts";
import { crearVerificadorJwt } from "../src/verificador_jwt.ts";
import { crearAuthSupabase, crearClienteGoTrue } from "../src/auth_supabase.ts";
import { crearAuditorDataApi } from "../src/auditoria_jwt.ts";
import { crearRegistroAcceso } from "../src/registro_acceso.ts";
import { crearClienteInvitaciones } from "../src/auth_invitaciones.ts";
import { crearRpcDataApi, fijarEsquemaDataApi } from "../src/puerto_datos.ts";
import { conIdentidadDeSesion } from "../src/identidad_sesion.ts";
import { crearClienteDelegacion } from "../src/delegacion_cliente.ts";
import { crearDigifactParaBd } from "../src/digifact_entorno.ts";
import { crearConsultorNitDesdeEntorno } from "../src/digifact_nit_entorno.ts";
import { crearConsultorCuiDesdeEntorno } from "../src/digifact_cui_entorno.ts";
import { crearCorreoDesdeEntorno } from "../src/correo/entorno.ts";
import { crearWhatsAppDesdeEntorno } from "../src/whatsapp/entorno.ts";
import { crearReglaDesdeEntorno } from "../src/correo/destinatarios.ts";
import { crearPoliticaCorreoDigifactDesdeEntorno } from "../src/digifact_correo_entorno.ts";
import { conMedicion, envolverBd, fetchMedido, marcar } from "../src/medicion.ts";

const igualesSeguro = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const generico = (s: number, m: string) => new Response(JSON.stringify({ codigo: "no_disponible", mensaje: m }), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export interface EntornoFuncion { get(k: string): string | undefined }
let ultimoRechazo = "";
try { globalThis.addEventListener("unhandledrejection", (e) => { e.preventDefault(); ultimoRechazo = String((e as PromiseRejectionEvent).reason?.message ?? (e as PromiseRejectionEvent).reason).slice(0, 200); console.error("rechazo no manejado:", ultimoRechazo); }); } catch { /* entorno sin eventos globales */ }
export function crearManejador(env: EntornoFuncion, bdExterna?: BdDemo): (req: Request) => Promise<Response> {
  const secreto = env.get("FEL_PROXY_SECRETO") ?? "", url = env.get("FEL_DEMO_BD_URL");
  let listo: Promise<{ api: (r: Request) => Promise<Response>; endurecer: ReturnType<typeof crearEndurecimiento>; bd: BdDemo }> | null = null;
  const iniciar = () => listo ??= (async () => {
    // W6 (APAGADO por defecto): inicio de sesión por Supabase Auth con cookies del servidor (BFF). Exige la Data API con el JWT de la persona y la identidad de sesión; con él NO existe el inicio de sesión propio.
    fijarEsquemaDataApi(env.get("FEL_DATA_API_ESQUEMA"));   // `api` en el proyecto propio de FEL; `fel_api` cuando FEL vive dentro de CORE (donde `api` es de CORE)
    const authSb = env.get("FEL_AUTH") === "supabase"; if (env.get("FEL_AUTH") && !authSb) throw new Error("FEL_AUTH solo admite el valor «supabase»");
    if (authSb && (env.get("FEL_DATOS") !== "dataapi" || env.get("FEL_IDENTIDAD_SESION") !== "1")) throw new Error("FEL_AUTH=supabase exige FEL_DATOS=dataapi y FEL_IDENTIDAD_SESION=1");
    const cfg = leerConfigPublicada((k) => env.get(k), Object.keys(PERSONAS), { exigirClaves: false, exigirSemillas: !authSb });
    const t0Inicio = performance.now();
    const bd = envolverBd(bdExterna ?? bdDeEntorno((k) => env.get(k)));   // cuenta y cronometra las consultas (solo números)
    const identidadSesion = env.get("FEL_IDENTIDAD_SESION") === "1", IDENTIDAD_SESION = identidadSesion;   // APAGADO por defecto: exige M-I y M-J aplicadas (R2 · F1-F3)
    // W5 (APAGADO por defecto): delega los pasos fiscales del sistema a nexa-sys con el JWT de la persona (sin credencial de base para ellos). Exige FEL_DATOS=dataapi (de ahí sale el JWT) y la URL de nexa-sys.
    const urlSistema = env.get("FEL_SISTEMA_URL"); if (urlSistema && env.get("FEL_DATOS") !== "dataapi") throw new Error("FEL_SISTEMA_URL exige FEL_DATOS=dataapi");
    const delegar = urlSistema ? crearClienteDelegacion({ url: urlSistema, apikey: env.get("FEL_DATA_API_KEY"), fetch: fetchMedido() }) : undefined;
    const bdApp = identidadSesion ? conIdentidadDeSesion(bd, undefined, { delegar, ...(authSb ? { auditarJwt: crearAuditorDataApi({ url: env.get("FEL_DATA_API_URL") ?? "", apikey: env.get("FEL_DATA_API_KEY") ?? "", fetch: fetchMedido() }) } : {}) }) : bd;   // los servicios (Digifact, correo) usan la MISMA capa de identidad: sus auditorías las firma la sesión de la petición
    // Con Supabase Auth (W6, modo hospedado multiempresa) NO existe el marcador de «base de demostración»: las empresas son las reales del proyecto y la función nunca siembra. El marcador y la negativa por «empresas ajenas» son de la demostración
    // con login propio (donde sí protegen de apuntar la demo a una base ajena); aquí solo se leen los datos del mundo de referencia, con el rol limitado de la aplicación, y si no existen el mundo queda vacío (el modo práctico usa el de la empresa de cada petición).
    // ARRANQUE EN FRÍO: la lectura del mundo de referencia (2 consultas) se lanza ya y se espera justo antes de usarla, en paralelo con el resto de la preparación (Digifact, JWKS…); antes iba en serie.
    const mundoP = authSb ? mundoExistente(bd).catch(() => ({ empresa: "", canal: "", establecimientos: [] })) : prepararBase(bd, { sembrar: false }); mundoP.catch(() => {});
    const sesiones = authSb ? undefined : new Sesiones(undefined, new AlmacenPg(bd)); if (sesiones) { sesiones.claveDemoPublica = null; sesiones.forzarSeguro = true; }   // con Supabase Auth no existe el almacén de sesiones propio
    if (sesiones) sesiones.auditar = async (evento, usuario, detalle = {}) => { try { const c = await sesiones.almacen.cuenta(usuario); if (IDENTIDAD_SESION) await bd.rpc("fel_aud_acceso", { p_evento: evento, p_usuario: usuario, p_datos: detalle }); else await bd.filas("select public.fel_auditar($1, $2, $3, $4, $5, $6)", [c?.persona.empresa ?? null, c?.persona.id ?? null, `demo.${evento}`, "sesion", usuario, { ...detalle, existe: !!c }]); } catch { /* la auditoría no debe tumbar la petición */ } };
    const digifact = await crearDigifactParaBd((k) => env.get(k), bdApp, fetchMedido());   // sin FEL_DIGIFACT_* no existe; sin la tabla de la migración 29 prepara y valida pero NO envía nada real
    console.log(`Digifact TEST: ${digifact.motivo}${digifact.servicio ? (digifact.almacenPersistente ? " · almacén persistente" : " · sin almacén persistente: no envía") : ""}`);   // nunca valores
    const nit = crearConsultorNitDesdeEntorno((k) => env.get(k));   // independiente de la certificación: solo sabe consultar NIT y solo para UNA empresa; sin FEL_DIGIFACT_NIT no existe
    const cui = crearConsultorCuiDesdeEntorno((k) => env.get(k));   // independiente de NIT y de la certificación; sin FEL_DIGIFACT_CUI no existe
    console.log(`Consulta de CUI: ${cui.consultor ? (cui.consultor.ambiente === "produccion" ? "Digifact PRODUCCIÓN" : "Digifact TEST") + " habilitado para una empresa" : "simulador"}`);   // nunca valores, CUI ni nombres
    console.log(`Consulta de NIT: ${nit.consultor ? (nit.consultor.ambiente === "produccion" ? "Digifact PRODUCCIÓN" : "Digifact TEST") + " habilitado para una empresa" : "simulador"}`);   // nunca valores, NIT ni nombres
    const reglaDest = crearReglaDesdeEntorno((k) => env.get(k), bdApp);   // REGLA ÚNICA de destinatarios para ambos caminos (lista de pruebas por empresa en la base; el entorno solo es semilla)
    const correoDg = crearPoliticaCorreoDigifactDesdeEntorno((k) => env.get(k), reglaDest);   // correo de la factura por DIGIFACT al certificar: independiente de la certificación, NIT y CUI; sin FEL_DIGIFACT_CORREO no existe
    console.log(`Correo por Digifact: ${correoDg.politica ? "habilitado para una empresa y destinatarios de prueba" : "apagado"}`);   // nunca valores
    const correo = crearCorreoDesdeEntorno((k) => env.get(k), bdApp, { regla: reglaDest });   // sin FEL_CORREO no existe; con «habilitado» exige remitente, lista de destinatarios de prueba y RESEND_API_KEY
    console.log(`Correo: ${correo.motivo}`);   // nunca valores
    // WhatsApp (apagado salvo FEL_WHATSAPP): el envío sigue en segundo plano con EdgeRuntime.waitUntil para que la certificación no espere a Meta.
    const programar = (p: Promise<unknown>) => { try { (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p); } catch { /* fuera de Supabase la promesa sigue sola */ } };
    const whatsapp = crearWhatsAppDesdeEntorno((k) => env.get(k), bdApp, { programar });
    console.log(`WhatsApp: ${whatsapp.motivo}`);   // nunca valores
    const estabPorUsuario = env.get("FEL_ESTABLECIMIENTO_POR_USUARIO") === "1";   // APAGADO por defecto: exige M-F, M-G y M-H aplicadas (propuestas, NO están en supabase/migrations)
    // W5 (APAGADO por defecto): la Data API con el JWT de la persona. Exige FEL_IDENTIDAD_SESION=1 (transición), la URL pública del proyecto, su llave PÚBLICA y el JWKS (ES256/RS256) para VERIFICAR la firma en cada petición.
    const datosApi = env.get("FEL_DATOS") === "dataapi" ? (() => {
      const url = env.get("FEL_DATA_API_URL"), apikey = env.get("FEL_DATA_API_KEY"), jwks = env.get("FEL_JWKS_URL"); if (!url || !apikey || !jwks) throw new Error("FEL_DATOS=dataapi exige FEL_DATA_API_URL, FEL_DATA_API_KEY (llave pública) y FEL_JWKS_URL");
      const verificarJwt = crearVerificadorJwt({ jwks: async () => await (await fetchMedido()(jwks)).json(), emisor: env.get("FEL_JWT_EMISOR") || undefined, audiencia: "authenticated" });
      void (verificarJwt as { precargar?: () => Promise<void> }).precargar?.();   // las llaves públicas se piden ya, en paralelo con el resto del arranque (la 1.ª petición no las espera)
      return { datosApi: { url, apikey, fetch: fetchMedido() }, verificarJwt, jwtDe: (r: Request) => /^Bearer (\S+)$/.exec(r.headers.get("x-usuario-jwt") ?? "")?.[1] ?? null };   // el JWT de la persona viaja en x-usuario-jwt (Authorization lo usa la pasarela de la función)
    })() : {};
    // W6 (cuentas): registro de accesos, política de MFA por rol, recuperación de contraseña e invitaciones (todo bajo FEL_AUTH=supabase; ver docs/multiempresa/W6-LOGIN-SUPABASE-AUTH.md)
    const appUrl = env.get("FEL_AUTH_APP_URL") || (cfg.hosts[0] ? `https://${cfg.hosts[0]}` : ""); if (authSb && appUrl && !/^https:\/\/|^http:\/\/127\.0\.0\.1|^http:\/\/localhost/.test(appUrl)) throw new Error("FEL_AUTH_APP_URL debe ser https");
    if (env.get("FEL_AUTH_INVITACIONES") === "1" && !urlSistema) throw new Error("FEL_AUTH_INVITACIONES=1 exige FEL_SISTEMA_URL (la llave de administración de Auth vive solo en nexa-sys)");
    const dataApiDe = (jwt: string) => crearRpcDataApi({ url: env.get("FEL_DATA_API_URL") ?? "", apikey: env.get("FEL_DATA_API_KEY") ?? "", fetch: fetchMedido() }, () => jwt);
    const auth = authSb ? crearAuthSupabase({ auditar: crearRegistroAcceso({ dataApi: dataApiDe, bd }), salHuella: env.get("FEL_AUTH_SAL_HUELLA") || undefined, exigirMfaRol: env.get("FEL_AUTH_MFA_ROL") !== "0", appUrl, refuerzo: { activo: env.get("FEL_AUTH_REFUERZO") === "1", dispositivos: env.get("FEL_AUTH_DISPOSITIVOS") === "1" },   /* código de correo y dispositivos reconocidos: APAGADOS por omisión (M-Z2/M-Z3/M-Z4 aplicadas y la regla encendida en la base) */
      invitar: env.get("FEL_AUTH_INVITACIONES") === "1" ? crearClienteInvitaciones({ url: urlSistema!, apikey: env.get("FEL_DATA_API_KEY"), fetch: fetchMedido() }) : undefined, urlAuth: env.get("FEL_AUTH_URL") || `${env.get("FEL_DATA_API_URL")!.replace(/\/$/, "")}/auth/v1`, urlDatos: env.get("FEL_DATA_API_URL")!, apikey: env.get("FEL_DATA_API_KEY")!, verificarJwt: (datosApi as { verificarJwt: (j: string) => Promise<never> }).verificarJwt, fetch: fetchMedido(),
      hostDe: (r) => (r.headers.get("x-nexa-host") ?? "").toLowerCase(), ipDe: (r) => r.headers.get("x-nexa-ip") ?? "?" }) : undefined;   // el access token y el refresh token solo viajan en cookies HttpOnly+Secure+SameSite=Strict
    // NEXA CORE (módulo remoto `fel`, v2): APAGADO salvo FEL_CORE=1; sin él NO se carga código nuevo ni cambia nada. Exige Supabase Auth: la persona que entra por pase de CORE obtiene una sesión REAL de Auth (sin contraseña permanente) y la base decide
    // como siempre; esta función NO vincula personas ni crea usuarios de Auth (eso lo hace el trabajador en nexa-sys con su credencial) y NO conoce la credencial de sistema. Ver src/core_modulo.ts y docs/multiempresa/INTEGRACION-CORE.md.
    const core = env.get("FEL_CORE") === "1" ? await (async () => {
      if (!auth) throw new Error("FEL_CORE=1 exige FEL_AUTH=supabase (la sesión de CORE es una sesión de Supabase Auth)");
      const { coreDeEntorno } = await import("../src/core_modulo.ts");
      const urlDatos = env.get("FEL_DATA_API_URL")!, apikey = env.get("FEL_DATA_API_KEY")!;
      return await coreDeEntorno((k) => env.get(k), { bd, rpc: bd.rpc, goTrue: crearClienteGoTrue({ url: env.get("FEL_AUTH_URL") || `${urlDatos.replace(/\/$/, "")}/auth/v1`, apikey, fetch: fetchMedido() }), verificarJwt: (datosApi as { verificarJwt: (j: string) => Promise<never> }).verificarJwt,
        datosApi: { url: urlDatos, apikey, fetch: fetchMedido() }, hostDe: (r) => (r.headers.get("x-nexa-host") ?? "").toLowerCase(), ipDe: (r) => r.headers.get("x-nexa-ip") ?? "?", avisar: (m) => console.error(m) });
    })() : null;
    if (core) console.log(`NEXA CORE: módulo remoto «${core.config.modulo}» ACTIVO (pase de módulo; TTL ${core.config.ttlMs / 1000} s, arrendamiento ${core.config.leaseS} s, techo ${core.config.techoS} s)`);   // nunca valores secretos
    const mundo = await mundoP;
    const api = crearApi(bd, mundo, { ...datosApi, ...(auth ? { auth: core ? core.envolver(auth) : auth, jwtDe: auth.jwtDe } : {}), ...(core ? { core } : {}), identidadSesion, delegar, ...(estabPorUsuario ? { alcance: lectorDeAlcanceBd(bd, auth ? auth.tokenDe : Sesiones.idDeCookie), adminEst: adminDeBd(bd) } : {}), sesiones, practico: true, mfa: new Map(Object.entries(cfg.semillas)), digifact: digifact.servicio, digifactNit: nit.consultor, digifactCui: cui.consultor, digifactCorreo: correoDg.politica, correo: correo.servicio, whatsapp: whatsapp.servicio, reglaDestinatarios: reglaDest });
    const endurecer = crearEndurecimiento({ publicado: true, hosts: cfg.hosts, hostDe: (r) => (r.headers.get("x-nexa-host") ?? "").toLowerCase(), ipDe: (r) => r.headers.get("x-nexa-ip") ?? "?",
      limiteLogin: new LimiteTasaPg(bd, Number(env.get("FEL_DEMO_LIMITE_LOGIN") ?? "10"), 60_000),   // compartido entre instancias (PostgreSQL); el general por IP queda por instancia y Cloudflare añade el suyo
      limiteApi: new LimiteTasa(Number(env.get("FEL_DEMO_LIMITE_API") ?? "400"), 60_000) });
    marcar("arranque", performance.now() - t0Inicio);   // solo la primera petición de una instancia nueva paga este tiempo
    return { api, endurecer, bd };
  })();
  const atender = async (req: Request): Promise<Response> => {
    if (secreto.length < 32 || (!url && !bdExterna)) return generico(503, "Servicio no configurado");
    if (!igualesSeguro(req.headers.get("x-nexa-proxy") ?? "", secreto)) return new Response("Prohibido", { status: 403 });
    const u = new URL(req.url), ruta = u.pathname.replace(/^(?:\/functions\/v1)?\/(?:nexa-demo|nexa-api)(?=\/|$)/, "") || "/";   // Supabase antepone el nombre de la función («nexa-demo» en la demostración, «nexa-api» en el proyecto de pruebas hospedado)
    if (ruta !== "/salud" && !ruta.startsWith("/api/")) return new Response("No encontrado", { status: 404 });
    let app; try { app = await iniciar(); } catch (e) { listo = null; console.error("inicio de la función:", (e as Error).message.slice(0, 200));
      // Diagnóstico SOLO para quien ya presentó el secreto del intermediario Y pide «x-nexa-diag: 1» (la comprobación del despliegue): causa del arranque con URL, tokens y claves ocultos. Los navegadores nunca lo reciben.
      if (req.headers.get("x-nexa-diag") === "1") { const d = (e as Error).message.slice(0, 200).replace(/postgres(?:ql)?:\/\/\S+/gi, "<url>").replace(/eyJ[\w.-]+|sb_[\w-]+/g, "<token>"); return new Response(JSON.stringify({ codigo: "no_disponible", mensaje: "Servicio no disponible", detalle: d }), { status: 503, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }
      return generico(503, "Servicio no disponible"); }
    const interna = new Request(new URL(ruta + u.search, u.origin), req);
    // Una excepción NO prevista después del arranque nunca debe tumbar el trabajador (la plataforma respondería 503 vacío): se registra y se responde genérico (con detalle saneado solo con «x-nexa-diag: 1» y el secreto del intermediario).
    try { return await atenderInterna(app, interna, ruta, req); } catch (e) {
      const m = String((e as Error)?.message ?? e).slice(0, 200); console.error("error en la petición:", m);
      if (req.headers.get("x-nexa-diag") === "1") return new Response(JSON.stringify({ codigo: "no_disponible", mensaje: "Servicio no disponible", detalle: "petición: " + m.replace(/postgres(?:ql)?:\/\/\S+/gi, "<url>").replace(/eyJ[\w.-]+|sb_[\w-]+/g, "<token>") }), { status: 503, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
      return generico(503, "Servicio no disponible");
    }
  };
  const atenderInterna = async (app: Awaited<ReturnType<typeof iniciar>>, interna: Request, ruta: string, req: Request): Promise<Response> => {
    const previo = await app.endurecer.previo(interna); if (previo) return previo;
    if (ruta === "/api/diag/latencia" && req.method === "GET") {   // diagnóstico de rendimiento: SOLO números y nombres de región (nunca direcciones, usuarios ni contraseñas)
      const rtt: number[] = []; for (let i = 0; i < 4; i++) { const t0 = performance.now(); await app.bd.filas("select 1"); rtt.push(Math.round(performance.now() - t0)); }
      const bdUrl = env.get("FEL_DEMO_BD_URL") ?? "", reg = /aws-\d+-([a-z0-9-]+)\.pooler\.supabase\.com/.exec(bdUrl)?.[1] ?? (/db\.[a-z0-9]+\.supabase\.co/.test(bdUrl) ? "conexion-directa" : "desconocida"), puerto = /:(\d{4,5})\//.exec(bdUrl)?.[1] ?? "?";
      return new Response(JSON.stringify({ selectUnoMs: rtt, regionFuncion: Deno.env.get("SB_REGION") ?? Deno.env.get("DENO_REGION") ?? "desconocida", regionBd: reg, puertoBd: puerto }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    return app.endurecer.asegurar(await app.api(interna));
  };
  return (req: Request) => conMedicion(() => atender(req));
}
