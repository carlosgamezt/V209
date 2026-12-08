// Función Edge INTERNA «nexa-sys» (F4): solo para procesos sin persona (programada o invocada con un secreto). Credencial propia `FEL_SYS_BD_URL` (rol nexa_sys). NO comparte secretos con «nexa-demo».
import { crearBdPg } from "../src/bd.ts";
import { crearManejadorSistema } from "../src/sistema.ts";
import { crearPlanoControl } from "../../proveedores/src/plano_control_agente.ts";
import { sha256Hex } from "../../proveedores/src/firma_agente.ts";
import { crearManejadorFiscal } from "../src/delegacion_manejador.ts";
import { crearVerificadorJwt } from "../src/verificador_jwt.ts";
import { crearRpcDataApi, fijarEsquemaDataApi } from "../src/puerto_datos.ts";
fijarEsquemaDataApi(Deno.env.get("FEL_DATA_API_ESQUEMA"));   // `fel_api` cuando FEL vive dentro de CORE
import { crearAdminGoTrue, crearManejadorInvitaciones } from "../src/auth_invitaciones.ts";
import { LimiteTasa } from "../src/limite.ts";
import { manejarWebhookResend } from "../src/correo/webhook_resend.ts";
import { manejarWebhookMeta } from "../src/whatsapp/webhook_meta.ts";

let sys: ReturnType<typeof crearBdPg> | null = null;
const manejador = crearManejadorSistema({
  sys: () => { const u = Deno.env.get("FEL_SYS_BD_URL"); if (!u) throw new Error("sin conexión de sistema"); return (sys ??= crearBdPg(u)); },
  secreto: Deno.env.get("FEL_SYS_SECRETO"),
  secretoAnterior: Deno.env.get("FEL_SYS_SECRETO_ANTERIOR"),   // solo durante una rotación (ver ROTACION-DE-CREDENCIALES.md)
  // Delegación de los pasos fiscales (W5, APAGADA por defecto): exige la Data API pública, su llave pública y el JWKS para verificar el JWT de la persona; se autentica con ese JWT, no con el secreto de sistema.
  fiscal: Deno.env.get("FEL_SYS_FISCAL") === "1" ? (() => {
    const url = Deno.env.get("FEL_DATA_API_URL"), apikey = Deno.env.get("FEL_DATA_API_KEY"), jwks = Deno.env.get("FEL_JWKS_URL"); if (!url || !apikey || !jwks) throw new Error("FEL_SYS_FISCAL=1 exige FEL_DATA_API_URL, FEL_DATA_API_KEY (llave pública) y FEL_JWKS_URL");
    const verificarJwt = crearVerificadorJwt({ jwks: async () => await (await fetch(jwks)).json(), emisor: Deno.env.get("FEL_JWT_EMISOR") || undefined, audiencia: "authenticated" });
    return crearManejadorFiscal({ sys: () => (sys ??= crearBdPg(Deno.env.get("FEL_SYS_BD_URL") ?? "")), verificarJwt, ttlEmpresaMs: Number(Deno.env.get("FEL_SYS_CTX_TTL_MS") ?? "0"),
      empresaDe: async (jwt) => ((await crearRpcDataApi({ url, apikey }, () => jwt)("empresa_contexto", {})) as { empresa?: { id?: string } } | null)?.empresa?.id ?? null });
  })() : undefined,
  // Invitaciones de usuarios (W6, APAGADO por defecto): ÚNICO lugar con la llave de administración de Supabase Auth (secreto FEL_SYS_AUTH_ADMIN_KEY; jamás en nexa-api). Se autentica con el JWT de quien invita (la base exige permiso, aal2 y jerarquía).
  invitaciones: Deno.env.get("FEL_SYS_INVITAR") === "1" ? (() => {
    const url = Deno.env.get("FEL_DATA_API_URL"), apikey = Deno.env.get("FEL_DATA_API_KEY"), jwks = Deno.env.get("FEL_JWKS_URL"), llaveAdmin = Deno.env.get("FEL_SYS_AUTH_ADMIN_KEY"), appUrl = Deno.env.get("FEL_AUTH_APP_URL");
    if (!url || !apikey || !jwks || !llaveAdmin || !appUrl) throw new Error("FEL_SYS_INVITAR=1 exige FEL_DATA_API_URL, FEL_DATA_API_KEY (llave pública), FEL_JWKS_URL, FEL_SYS_AUTH_ADMIN_KEY y FEL_AUTH_APP_URL");
    if (!/^https:\/\//.test(appUrl)) throw new Error("FEL_AUTH_APP_URL debe ser https");
    const verificarJwt = crearVerificadorJwt({ jwks: async () => await (await fetch(jwks)).json(), emisor: Deno.env.get("FEL_JWT_EMISOR") || undefined, audiencia: "authenticated" });
    return crearManejadorInvitaciones({ verificarJwt, dataApi: (jwt) => crearRpcDataApi({ url, apikey }, () => jwt), admin: crearAdminGoTrue({ url: Deno.env.get("FEL_AUTH_URL") || `${url.replace(/\/$/, "")}/auth/v1`, claveServicio: llaveAdmin }), appUrl, limite: new LimiteTasa(20, 3_600_000) });
  })() : undefined,
  // Correo · webhook de entrega/rebote de Resend (APAGADO por defecto): ÚNICO lugar con el secreto de firma (RESEND_WEBHOOK_SECRET, «whsec_…»; jamás en nexa-api). Se autentica con la FIRMA Svix del proveedor, no con el secreto de sistema;
  // aplica el estado por la función de la base `fel_sys_correo_entrega` (solo nexa_sys). Requiere desplegar nexa-sys SIN verificación de JWT de la pasarela (Resend no envía el JWT de Supabase): la firma es la autenticación.
  correoWebhook: Deno.env.get("RESEND_WEBHOOK_SECRET") ? (req) => manejarWebhookResend(req, { secreto: Deno.env.get("RESEND_WEBHOOK_SECRET"), rpc: (fn, a) => (sys ??= crearBdPg(Deno.env.get("FEL_SYS_BD_URL") ?? "")).rpc(fn, a) }) : undefined,
  // WhatsApp · webhook de estados de Meta (APAGADO por defecto): ÚNICO lugar con el secreto de la app de Meta (FEL_WHATSAPP_APP_SECRET) y el token de verificación (FEL_WHATSAPP_VERIFICAR); jamás en nexa-api.
  // Se autentica con la FIRMA X-Hub-Signature-256; aplica el estado por `fel_sys_whatsapp_estado` (solo nexa_sys). Igual que el de Resend, requiere nexa-sys sin verificación de JWT de la pasarela.
  whatsappWebhook: Deno.env.get("FEL_WHATSAPP_APP_SECRET") ? (req) => manejarWebhookMeta(req, { secretoApp: Deno.env.get("FEL_WHATSAPP_APP_SECRET"), tokenVerificacion: Deno.env.get("FEL_WHATSAPP_VERIFICAR"), reenviarA: Deno.env.get("FEL_WHATSAPP_WEBHOOK_REENVIO"), rpc: (fn, a) => (sys ??= crearBdPg(Deno.env.get("FEL_SYS_BD_URL") ?? "")).rpc(fn, a) }) : undefined,
  // Protocolo del agente local (W5): solo si se habilita explícitamente. Origen = dato que garantiza la plataforma (cf-connecting-ip o el último elemento de x-forwarded-for), SIEMPRE en huella; verificar en nexa-fel-test cuál cabecera es fiable.
  agente: Deno.env.get("FEL_AGENTE_EN_SISTEMA") === "1" ? crearPlanoControl({ rpc: (fn, a) => (sys ??= crearBdPg(Deno.env.get("FEL_SYS_BD_URL") ?? "")).rpc(fn, a),
    origen: async (req) => { const ip = req.headers.get("cf-connecting-ip") ?? (req.headers.get("x-forwarded-for") ?? "").split(",").pop()?.trim() ?? ""; return ip ? (await sha256Hex(new TextEncoder().encode(ip))).slice(0, 32) : null; } }) : undefined,
  // NEXA CORE (módulo remoto `fel`, v2; APAGADO salvo FEL_CORE=1): el trabajador corre AQUÍ, con la credencial nexa_sys (solo fel_sys_*), en el mismo `tick`: aprovisiona empresas, vincula a las personas aprobadas (crea sus cuentas sintéticas de Auth por la API de administración:
  // la llave de servicio SOLO existe en esta función, nunca en la de usuarios), verifica con CORE las sesiones abiertas y las limpia. Variables (solo nombres): FEL_CORE, FEL_CORE_URL, FEL_CORE_KID, FEL_CORE_CLAVE_PRIVADA, FEL_CORE_MODULO, FEL_CORE_TTL_S, FEL_CORE_LEASE_S,
  // FEL_CORE_TECHO_S, FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. La respuesta del tick lleva solo conteos.
  core: Deno.env.get("FEL_CORE") === "1" ? (() => {
    type Ciclo = () => Promise<Record<string, number | string>>; let listo: Promise<Ciclo> | null = null;
    const iniciar = async (): Promise<Ciclo> => {
      const { configCoreDeEntorno } = await import("../src/core_modulo.ts"), { tickCore } = await import("../src/core_aprovisionar.ts"), { ClienteCore } = await import("../src/core_sdk.ts"), { creadorAdminApi } = await import("../src/usuarios_auth.ts");
      const cfg = configCoreDeEntorno((k) => Deno.env.get(k))!, urlSb = Deno.env.get("SUPABASE_URL"), llaveSb = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!urlSb || !llaveSb) throw new Error("FEL_CORE=1 en nexa-sys exige SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (alta de las cuentas de CORE por la API de administración de Auth)");
      const cliente = new ClienteCore({ modulo: cfg.modulo, kid: cfg.kid, clavePrivada: cfg.clavePrivada, url: cfg.url }), crear = creadorAdminApi({ url: urlSb, claveServicio: llaveSb });
      return async () => {
        const r = await tickCore({ cliente, rpc: (fn, a) => (sys ??= crearBdPg(Deno.env.get("FEL_SYS_BD_URL") ?? "")).rpc(fn, a), crearUsuario: (id, email) => crear.crear(id, email), ttlMs: cfg.ttlMs, leaseS: cfg.leaseS, techoS: cfg.techoS, autovincular: cfg.autovincular, avisar: (m) => console.error(m) });
        return { estado: r.estado, tomados: r.tomados, completados: r.completados, fallidos: r.fallidos, vinculados: r.vinculados, vinculosFallidos: r.vinculosFallidos, sesionesVerificadas: r.sesionesVerificadas, sesionesCerradas: r.sesionesCerradas, sesionesSinVerificar: r.sesionesSinVerificar, limpiadas: r.limpiadas, limitesAplicados: r.limitesAplicados };
      };
    };
    return async () => await (await (listo ??= iniciar().catch((e) => { listo = null; throw e; })))();
  })() : Deno.env.get("FEL_CORE_APAGAR") === "1" ?
    // APAGADO COMPLETO sin psql: con FEL_CORE quitado y FEL_CORE_APAGAR=1, cada `tick` ejecuta `fel_sys_core_apagar()` (idempotente): cierra las sesiones de CORE abiertas, borra sus sesiones de Auth y contraseñas efímeras y desactiva las membresías. Solo conteos.
    async () => { const r = await (sys ??= crearBdPg(Deno.env.get("FEL_SYS_BD_URL") ?? "")).rpc("fel_sys_core_apagar", {}) as Record<string, number> | null; return { estado: "apagado", sesionesCerradas: Number(r?.sesiones_cerradas ?? 0), sesionesAuthBorradas: Number(r?.sesiones_auth_borradas ?? 0), contrasenasBorradas: Number(r?.contrasenas_borradas ?? 0), membresiasDesactivadas: Number(r?.membresias_desactivadas ?? 0) }; } : undefined,
});
if (import.meta.main) Deno.serve(manejador);
export { manejador };
