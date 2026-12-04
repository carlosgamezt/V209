// TRABAJADOR de NEXA CORE para FEL (módulo `fel`): corre en `nexa-sys` (credencial nexa_sys: solo `fel_sys_*`) en el mismo ciclo que `tickSistema`. Toma aprovisionamientos pendientes de la pasarela, crea la empresa en FEL (mismo identificador
// que en CORE), su cuenta de bolsón SIMULADA y, si CORE lo indica, el administrador inicial; confirma a CORE. Además:
//   · VINCULA a las personas de CORE cuya solicitud aprobó un administrador de FEL (crea su cuenta de Auth sintética por la API de administración —la llave de servicio solo existe aquí, nunca en la función de usuarios— y la vincula);
//     con FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN=1 (apagado por omisión) también a la primera persona con permiso de administración de una empresa sin vínculos.
//   · VERIFICA con CORE las sesiones abiertas que el sistema no confirmó hace más del TTL (revocación sin necesidad de tráfico) y renueva su arrendamiento y techo; si CORE dice «no», las revoca (se borra la sesión de Auth).
//   · LIMPIA: sesiones sin sesión de Auth o vencidas, aperturas abandonadas, contraseñas efímeras que sobren y membresías sin sesión.
// Garantías: idempotente (la base resuelve «ya existe»; un reintento no duplica empresa, bolsón, cuenta ni vínculo), la emisión real NUNCA se habilita (se ignora cualquier `emision_real_habilitada` de CORE), sin secretos en mensajes.
import { ErrorBd, type Rpc } from "../../proveedores/src/rpc.ts";
import type { PuertoCore, PuertoCoreLimites } from "./core_sdk.ts";
import { correoDeCuentaCore, idFelDe, leasePorOmision, MAPEO_PERMISOS, RE_UUID, TECHO_POR_OMISION_S, traducirPermisos, TTL_POR_OMISION_S } from "./core_modulo.ts";

export interface ResultadoTickCore {
  estado: "ok" | "core_no_disponible"; tomados: number; completados: number; fallidos: number; sinConfirmar: number; vinculados: number; vinculosFallidos: number;
  sesionesVerificadas: number; sesionesCerradas: number; sesionesSinVerificar: number; limpiadas: number;
  /** límites de uso aplicados desde CORE en este ciclo (eventos + aprovisionamientos) */ limitesAplicados: number;
}
export interface OpcionesTickCore {
  cliente: PuertoCore & PuertoCoreLimites; /** funciones `fel_sys_core_*` (credencial nexa_sys) */ rpc: Rpc;
  /** alta de la cuenta sintética en Auth de FEL (API de administración en hospedado; fila en auth.users en local). Idempotente. */ crearUsuario: (id: string, email: string) => Promise<void>;
  /** antigüedad (ms) a partir de la cual el sistema vuelve a verificar una sesión; por omisión 60 s */ ttlMs?: number; max?: number; lote?: number; leaseS?: number; techoS?: number;
  /** la primera persona con permiso de administración de una empresa sin vínculos se vincula sola (APAGADO por omisión) */ autovincular?: boolean; avisar?: (m: string) => void;
}
type Aprov = { id?: unknown; accion?: unknown; empresa?: { id?: unknown; nombre_comercial?: unknown; razon_social?: unknown; nit?: unknown } | null; config?: Record<string, unknown> | null };

const FUNCION_AUSENTE = /42883|PGRST202|could not find the function|function .* does not exist|no existe la función/i;
const funcionAusente = (e: unknown) => FUNCION_AUSENTE.test(`${(e as { codigo?: unknown }).codigo ?? ""} ${(e as Error)?.message ?? ""}`);
/** LÍMITE MENSUAL (C20 → M-Z16/M-Z19): la cantidad vigente de CORE para `certificaciones_mes` (entero ≥ 0) o null = sin cantidad (clave ausente o null).
 *  Con M-Z19 viaja también «bloquear_al_llegar» (0 = solo control, por omisión; 1 = bloquea al llegar). */
export function limiteDeCore(limites: unknown): { certificaciones_mes: number; bloquear_al_llegar: 0 | 1 } | null {
  const o = limites && typeof limites === "object" && !Array.isArray(limites) ? limites as Record<string, unknown> : {};
  const v = o.certificaciones_mes;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? { certificaciones_mes: v, bloquear_al_llegar: o.bloquear_al_llegar === 1 ? 1 : 0 } : null;
}
/** Copia en FEL el límite vigente de CORE para la empresa. Devuelve true si la empresa existe en FEL y quedó aplicado. Una base sin M-Z16 no hace nada (no falla). */
async function aplicarLimite(o: OpcionesTickCore, empresa: string, limites: unknown): Promise<boolean> {
  try { const r = await o.rpc("fel_sys_limites_aplicar", { p_core_empresa: empresa, p_valor: limiteDeCore(limites), p_origen: "core" }) as { existe?: boolean } | null; return r?.existe === true; }
  catch (e) { if (funcionAusente(e)) return false; throw e; }
}
/** Pide a CORE el contexto de la empresa y aplica su límite. Si CORE no responde, NO cambia nada (se conserva el último valor recibido). */
async function sincronizarLimiteEmpresa(o: OpcionesTickCore, empresa: string): Promise<"aplicado" | "sin_empresa" | "core_no_disponible"> {
  if (!o.cliente.empresaContexto) return "core_no_disponible";
  let r; try { r = await o.cliente.empresaContexto(empresa); } catch { r = null; }
  if (!r || r.status !== 200 || !r.json || typeof r.json !== "object") return "core_no_disponible";
  if (!("limites" in r.json)) return "core_no_disponible";   // CORE sin C20: no se toca nada
  return await aplicarLimite(o, empresa, r.json.limites) ? "aplicado" : "sin_empresa";
}
const EVENTOS_CON_LIMITES = new Set(["suscripcion_cambiada", "modulo_activado"]);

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
  try { await sincronizarLimiteEmpresa(o, empresa); } catch { /* el límite se reintenta con los eventos; el aprovisionamiento no falla por esto */ }
}

/** Un ciclo del trabajador. Nunca lanza por un fallo de CORE o de un aprovisionamiento: lo cuenta y sigue (los reintentos los gobierna CORE: máx. 5 intentos). */
export async function tickCore(o: OpcionesTickCore): Promise<ResultadoTickCore> {
  const res: ResultadoTickCore = { estado: "ok", tomados: 0, completados: 0, fallidos: 0, sinConfirmar: 0, vinculados: 0, vinculosFallidos: 0, sesionesVerificadas: 0, sesionesCerradas: 0, sesionesSinVerificar: 0, limpiadas: 0, limitesAplicados: 0 };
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
  // 4) LÍMITES DE USO (C20): eventos de CORE desde el cursor propio de FEL. «limites_cambiados» trae el valor vigente; un cambio de suscripción o una activación se consulta a CORE.
  //    El cursor avanza SOLO hasta el último evento procesado: si CORE o la base fallan a mitad, el resto se reintenta en el próximo ciclo (aplicar es idempotente). Sin CORE se conserva el último valor.
  if (o.cliente.eventosLeer) try {
    let desde: number; try { desde = Number(await o.rpc("fel_sys_cursor_core_leer", {})) || 0; } catch (e) { if (funcionAusente(e)) throw new Error("sin_m_z16"); throw e; }
    let ev; try { ev = await o.cliente.eventosLeer(desde, 100); } catch { ev = null; }
    if (!ev || ev.status !== 200 || !Array.isArray(ev.json)) aviso(`core: no se pudieron leer eventos${ev ? ` (${ev.status})` : ""}`);
    else {
      let hasta = desde;
      for (const x of ev.json as { id?: unknown; tipo?: unknown; empresa_id?: unknown; payload?: { modulo?: unknown; limites?: unknown } | null }[]) {
        const id = Number(x.id); if (!Number.isSafeInteger(id) || id <= hasta) continue;
        const emp = typeof x.empresa_id === "string" && RE_UUID.test(x.empresa_id) ? x.empresa_id : null;
        if (emp && x.tipo === "limites_cambiados" && x.payload?.modulo === "fel") { if (await aplicarLimite(o, emp, x.payload.limites)) res.limitesAplicados++; }
        else if (emp && typeof x.tipo === "string" && EVENTOS_CON_LIMITES.has(x.tipo)) {
          const s = await sincronizarLimiteEmpresa(o, emp);
          if (s === "core_no_disponible") break;   // se reintenta desde este evento
          if (s === "aplicado") res.limitesAplicados++;
        }
        hasta = id;
      }
      if (hasta > desde) { await o.rpc("fel_sys_cursor_core_guardar", { p_hasta: hasta }); try { await o.cliente.eventosConfirmar?.(hasta); } catch { /* solo informativo para CORE */ } }
    }
  } catch (e) { if ((e as Error).message !== "sin_m_z16") aviso(`core: sincronización de límites falló (${motivoSeguro(e).slice(0, 40)})`); }
  return res;
}

/** Programa `tickCore` cada `intervaloMs` (sin solaparse; no mantiene vivo el proceso). Solo para procesos largos (pruebas locales): en la nube lo invoca el `tick` de nexa-sys. Devuelve la función que lo detiene. */
export function iniciarTrabajadorCore(o: OpcionesTickCore, intervaloMs = 30_000): () => void {
  let corriendo = false;
  const id = setInterval(async () => { if (corriendo) return; corriendo = true; try { await tickCore(o); } catch (e) { try { o.avisar?.(`core: ciclo del trabajador falló (${(e as Error).name})`); } catch { /* sin efecto */ } } finally { corriendo = false; } }, Math.max(1000, intervaloMs));
  Deno.unrefTimer(id);
  return () => clearInterval(id);
}
