// TRABAJADOR de NEXA CORE para FEL (módulo `fel`): corre en `nexa-sys` (credencial nexa_sys: solo `fel_sys_*`) en el mismo ciclo que `tickSistema`. Toma aprovisionamientos pendientes de la pasarela, crea la empresa en FEL (mismo identificador
// que en CORE), su cuenta de bolsón SIMULADA y, si CORE lo indica, el administrador inicial; confirma a CORE. Además:
//   · VINCULA a las personas de CORE cuya solicitud aprobó un administrador de FEL (crea su cuenta de Auth sintética por la API de administración —la llave de servicio solo existe aquí, nunca en la función de usuarios— y la vincula);
//     con FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN=1 (apagado por omisión) también a la primera persona con permiso de administración de una empresa sin vínculos.
//   · VERIFICA con CORE las sesiones abiertas que el sistema no confirmó hace más del TTL (revocación sin necesidad de tráfico) y renueva su arrendamiento y techo; si CORE dice «no», las revoca (se borra la sesión de Auth).
//   · LIMPIA: sesiones sin sesión de Auth o vencidas, aperturas abandonadas, contraseñas efímeras que sobren y membresías sin sesión.
// Garantías: idempotente (la base resuelve «ya existe»; un reintento no duplica empresa, bolsón, cuenta ni vínculo), la emisión real NUNCA se habilita (se ignora cualquier `emision_real_habilitada` de CORE), sin secretos en mensajes.
import { ErrorBd, type Rpc } from "../../proveedores/src/rpc.ts";
import type { PuertoCore } from "./core_sdk.ts";
import { correoDeCuentaCore, idFelDe, leasePorOmision, MAPEO_PERMISOS, RE_UUID, TECHO_POR_OMISION_S, traducirPermisos, TTL_POR_OMISION_S } from "./core_modulo.ts";

export interface ResultadoTickCore {
  estado: "ok" | "core_no_disponible"; tomados: number; completados: number; fallidos: number; sinConfirmar: number; vinculados: number; vinculosFallidos: number;
  sesionesVerificadas: number; sesionesCerradas: number; sesionesSinVerificar: number; limpiadas: number;
}
export interface OpcionesTickCore {
  cliente: PuertoCore; /** funciones `fel_sys_core_*` (credencial nexa_sys) */ rpc: Rpc;
  /** alta de la cuenta sintética en Auth de FEL (API de administración en hospedado; fila en auth.users en local). Idempotente. */ crearUsuario: (id: string, email: string) => Promise<void>;
  /** antigüedad (ms) a partir de la cual el sistema vuelve a verificar una sesión; por omisión 60 s */ ttlMs?: number; max?: number; lote?: number; leaseS?: number; techoS?: number;
  /** la primera persona con permiso de administración de una empresa sin vínculos se vincula sola (APAGADO por omisión) */ autovincular?: boolean; avisar?: (m: string) => void;
}
type Aprov = { id?: unknown; accion?: unknown; empresa?: { id?: unknown; nombre_comercial?: unknown; razon_social?: unknown; nit?: unknown } | null; config?: Record<string, unknown> | null };

/** Motivo breve y SIN secretos para devolver a CORE: el código de la regla de FEL y su mensaje (que no lleva datos sensibles) o un genérico. */
function motivoSeguro(e: unknown): string {
  if (e instanceof ErrorBd && /^FEL_/.test(e.codigo)) return `${e.codigo}: ${e.message.replace(/^FEL_[A-Z_]+:\s*/, "")}`.slice(0, 200);
  return "error_interno";
}

async function procesar(a: Aprov, o: OpcionesTickCore): Promise<void> {
  const id = a.id, empresa = a.empresa?.id;
  if (typeof id !== "string" || !RE_UUID.test(id) || typeof empresa !== "string" || !RE_UUID.test(empresa)) throw new ErrorBd("FEL_REGLA: aprovisionamiento con identificadores no válidos");
  const accion = a.accion;
  if (accion === "suspender" || accion === "desactivar") { await o.rpc("fel_sys_core_empresa_estado", { p_core_empresa: empresa, p_estado: "suspendida", p_aprov: id }); return; }   // si la empresa no existe en FEL no hay nada que cortar
  if (accion !== "activar" && accion !== "reanudar") throw new ErrorBd("FEL_REGLA: acción de aprovisionamiento desconocida");
  let admin: Record<string, unknown> | null = null;
  const ai = a.config?.admin_inicial;   // opcional: identificador (uuid) de la persona de CORE que será el administrador inicial de FEL
  if (typeof ai === "string" && RE_UUID.test(ai)) {
    const fel = await idFelDe(empresa, ai), n = a.config?.admin_inicial_nombre;
    await o.crearUsuario(fel, correoDeCuentaCore(fel));
    admin = { core_user: ai, fel_user: fel, nombre: typeof n === "string" ? n : "Administrador inicial", permisos: traducirPermisos(Object.keys(MAPEO_PERMISOS)) };   // rol «administrador» de CORE para fel = todos sus permisos; la membresía nace INACTIVA
  }
  await o.rpc("fel_sys_core_aprovisionar", { p_core_empresa: empresa, p_aprov: id, p_empresa: { nombre_comercial: a.empresa?.nombre_comercial ?? null, razon_social: a.empresa?.razon_social ?? null, nit: a.empresa?.nit ?? null }, p_admin: admin });   // objetos (no texto): el adaptador los envía como JSON
  if (accion === "reanudar") await o.rpc("fel_sys_core_empresa_estado", { p_core_empresa: empresa, p_estado: "activa", p_aprov: id });
}

/** Un ciclo del trabajador. Nunca lanza por un fallo de CORE o de un aprovisionamiento: lo cuenta y sigue (los reintentos los gobierna CORE: máx. 5 intentos). */
export async function tickCore(o: OpcionesTickCore): Promise<ResultadoTickCore> {
  const res: ResultadoTickCore = { estado: "ok", tomados: 0, completados: 0, fallidos: 0, sinConfirmar: 0, vinculados: 0, vinculosFallidos: 0, sesionesVerificadas: 0, sesionesCerradas: 0, sesionesSinVerificar: 0, limpiadas: 0 };
  const aviso = (m: string) => { try { o.avisar?.(m); } catch { /* sin efecto */ } };
  const ttlS = Math.round((o.ttlMs ?? TTL_POR_OMISION_S * 1000) / 1000), leaseS = o.leaseS ?? leasePorOmision(ttlS), techoS = o.techoS ?? TECHO_POR_OMISION_S;
  // 1) aprovisionamientos
  let t; try { t = await o.cliente.aprovisionamientosTomar(o.max ?? 5); } catch { t = null; }
  if (!t || t.status !== 200 || !Array.isArray(t.json)) { res.estado = "core_no_disponible"; aviso(`core: no se pudo tomar aprovisionamientos${t ? ` (${t.status})` : ""}`); }
  else for (const a of t.json as Aprov[]) {
    res.tomados++;
    let ok = true, motivo: string | undefined;
    try { await procesar(a, o); } catch (e) { ok = false; motivo = motivoSeguro(e); aviso(`core: aprovisionamiento fallido (${motivo.slice(0, 40)})`); }
    if (typeof a.id !== "string" || !RE_UUID.test(a.id)) { res.fallidos++; continue; }
    try { const c = await o.cliente.aprovisionamientoCompletar(a.id, ok, motivo); if (c.status !== 200) { res.sinConfirmar++; continue; } } catch { res.sinConfirmar++; continue; }   // sin confirmar: CORE lo reofrece y lo aplicado es idempotente
    if (ok) res.completados++; else res.fallidos++;
  }
  // 2) personas de CORE por vincular (aprobadas por un administrador de FEL; o la primera, si se habilitó expresamente): cuenta de Auth sintética + vínculo
  try {
    const sol = await o.rpc("fel_sys_core_solicitudes_tomar", { p_autovincular: o.autovincular === true, p_limite: 20 }) as { core_empresa: string; core_user: string; nombre: string; origen: string; decidida_por: string | null }[] | null;
    for (const s of sol ?? []) {
      try {
        if (!RE_UUID.test(s.core_empresa) || !RE_UUID.test(s.core_user)) throw new ErrorBd("FEL_REGLA: solicitud con identificadores no válidos");
        const fel = await idFelDe(s.core_empresa, s.core_user);
        await o.crearUsuario(fel, correoDeCuentaCore(fel));
        await o.rpc("fel_sys_core_vincular", { p_core_empresa: s.core_empresa, p_core_user: s.core_user, p_fel_user: fel, p_nombre: s.nombre, p_origen: s.origen === "primer_admin" ? "primer_admin" : "aprobacion", p_solo_primero: s.origen === "primer_admin", p_permisos: null, p_decidido_por: s.decidida_por });
        res.vinculados++;
      } catch (e) { res.vinculosFallidos++; aviso(`core: no se pudo vincular a una persona (${motivoSeguro(e).slice(0, 40)})`); }
    }
  } catch (e) { aviso(`core: lectura de solicitudes falló (${(e as Error).name})`); }
  // 3) sesiones abiertas que el sistema no confirmó hace más del TTL: la revocación no depende de que la persona siga navegando; la base corta sola si nadie renueva
  try {
    const pend = await o.rpc("fel_sys_core_sesiones_pendientes", { p_antiguedad_s: ttlS, p_limite: o.lote ?? 50 }) as { ref: string; concesion: string; permisos: string[] }[] | null;
    for (const p of pend ?? []) {
      let r; try { r = await o.cliente.verificarConcesion(p.concesion, true); } catch { r = null; }
      if (!r || r.status !== 200) { res.sesionesSinVerificar++; continue; }
      if (r.json?.ok === true) {   // la base compara los permisos con los de la sesión: distintos ⇒ la cierra (nunca se amplían en silencio)
        const x = await o.rpc("fel_sys_core_lease_renovar", { p_ref: p.ref, p_permisos: traducirPermisos(r.json.permisos), p_lease_s: leaseS, p_techo_s: techoS }) as { ok?: boolean } | null;
        if (x?.ok === true) res.sesionesVerificadas++; else res.sesionesCerradas++;
        continue;
      }
      await o.rpc("fel_sys_core_revocar", { p_ref: p.ref, p_motivo: String(r.json?.motivo ?? "revocada").replace(/[^a-z_]/g, "").slice(0, 40) || "revocada" }); res.sesionesCerradas++;
    }
    const l = await o.rpc("fel_sys_core_limpiar", {}) as Record<string, number> | null; res.limpiadas = Object.values(l ?? {}).reduce((a, n) => a + (n > 0 ? n : 0), 0);
  } catch (e) { aviso(`core: verificación de sesiones falló (${(e as Error).name})`); }
  return res;
}

/** Programa `tickCore` cada `intervaloMs` (sin solaparse; no mantiene vivo el proceso). Solo para procesos largos (pruebas locales): en la nube lo invoca el `tick` de nexa-sys. Devuelve la función que lo detiene. */
export function iniciarTrabajadorCore(o: OpcionesTickCore, intervaloMs = 30_000): () => void {
  let corriendo = false;
  const id = setInterval(async () => { if (corriendo) return; corriendo = true; try { await tickCore(o); } catch (e) { try { o.avisar?.(`core: ciclo del trabajador falló (${(e as Error).name})`); } catch { /* sin efecto */ } } finally { corriendo = false; } }, Math.max(1000, intervaloMs));
  Deno.unrefTimer(id);
  return () => clearInterval(id);
}
