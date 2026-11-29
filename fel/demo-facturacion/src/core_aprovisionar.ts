// TRABAJADOR de NEXA CORE para FEL (módulo `fel`): toma aprovisionamientos pendientes de la pasarela, crea la empresa en FEL (mismo identificador que en CORE), su cuenta de bolsón SIMULADA y, si CORE lo indica,
// el administrador inicial; confirma a CORE. Compatible con el `tick` de nexa-sys (src/sistema.ts): `tickCore` recibe la misma `sys` (solo `rpc` de funciones `fel_sys_*`) y se llama junto a `tickSistema`.
// Además verifica con CORE las sesiones ligadas más antiguas que el TTL (revocación sin necesidad de tráfico) y limpia las que ya no existen.
// Garantías: idempotente (la base resuelve «ya existe»; un reintento no duplica empresa, bolsón ni persona), la emisión real NUNCA se habilita (se ignora cualquier `emision_real_habilitada` de CORE), sin secretos en mensajes.
import { ErrorBd, type Rpc } from "../../proveedores/src/rpc.ts";
import type { PuertoCore } from "./core_sdk.ts";
import { idFelDe, MAPEO_PERMISOS, traducirPermisos, TTL_POR_OMISION_S } from "./core_modulo.ts";

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export interface ResultadoTickCore {
  estado: "ok" | "core_no_disponible"; tomados: number; completados: number; fallidos: number; sinConfirmar: number;
  sesionesVerificadas: number; sesionesCerradas: number; sesionesSinVerificar: number; limpiadas: number;
}
export interface OpcionesTickCore {
  cliente: PuertoCore; /** funciones `fel_sys_core_*` (credencial nexa_sys) */ rpc: Rpc;
  /** alta de la persona en Auth de FEL (solo si CORE indica un administrador inicial) */ crearUsuario: (id: string, email: string) => Promise<void>;
  /** antigüedad (ms) a partir de la cual se verifica una sesión ligada; por omisión 60 s */ ttlMs?: number; max?: number; lote?: number; avisar?: (m: string) => void;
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
    await o.crearUsuario(fel, `core-${fel.replaceAll("-", "").slice(0, 12)}@fel.invalid`);
    admin = { core_user: ai, fel_user: fel, nombre: typeof n === "string" ? n : "Administrador inicial", permisos: traducirPermisos(Object.keys(MAPEO_PERMISOS)) };   // rol «administrador» de CORE para fel = todos sus permisos; la membresía nace INACTIVA
  }
  await o.rpc("fel_sys_core_aprovisionar", { p_core_empresa: empresa, p_aprov: id, p_empresa: { nombre_comercial: a.empresa?.nombre_comercial ?? null, razon_social: a.empresa?.razon_social ?? null, nit: a.empresa?.nit ?? null }, p_admin: admin });   // objetos (no texto): el adaptador los envía como JSON
  if (accion === "reanudar") await o.rpc("fel_sys_core_empresa_estado", { p_core_empresa: empresa, p_estado: "activa", p_aprov: id });
}

/** Un ciclo del trabajador. Nunca lanza por un fallo de CORE o de un aprovisionamiento: lo cuenta y sigue (los reintentos los gobierna CORE: máx. 5 intentos). */
export async function tickCore(o: OpcionesTickCore): Promise<ResultadoTickCore> {
  const res: ResultadoTickCore = { estado: "ok", tomados: 0, completados: 0, fallidos: 0, sinConfirmar: 0, sesionesVerificadas: 0, sesionesCerradas: 0, sesionesSinVerificar: 0, limpiadas: 0 };
  const aviso = (m: string) => { try { o.avisar?.(m); } catch { /* sin efecto */ } };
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
  // 2) sesiones ligadas más antiguas que el TTL: la revocación no depende de que la persona siga navegando
  const ttlS = Math.round((o.ttlMs ?? TTL_POR_OMISION_S * 1000) / 1000);
  try {
    const pend = await o.rpc("fel_sys_core_sesiones_pendientes", { p_antiguedad_s: ttlS, p_limite: o.lote ?? 50 }) as { token_hash: string; concesion: string; permisos: string[] }[] | null;
    for (const p of pend ?? []) {
      let r; try { r = await o.cliente.verificarConcesion(p.concesion, true); } catch { r = null; }
      if (!r || r.status !== 200) { res.sesionesSinVerificar++; continue; }
      const nuevos = r.json?.ok === true ? traducirPermisos(r.json.permisos).join("|") : "";
      if (r.json?.ok === true && nuevos !== "" && nuevos === [...(p.permisos ?? [])].sort().join("|")) { await o.rpc("fel_core_sesion_tocar", { p_token_hash: p.token_hash }); res.sesionesVerificadas++; continue; }
      await o.rpc("fel_core_sesion_cerrar", { p_token_hash: p.token_hash, p_motivo: r.json?.ok === true ? "permisos_cambiaron" : String(r.json?.motivo ?? "revocada").slice(0, 40) }); res.sesionesCerradas++;
    }
    res.limpiadas = Number(await o.rpc("fel_sys_core_limpiar", {})) || 0;
  } catch (e) { aviso(`core: verificación de sesiones falló (${(e as Error).name})`); }
  return res;
}

/** Programa `tickCore` cada `intervaloMs` (sin solaparse; no mantiene vivo el proceso). Devuelve la función que lo detiene. */
export function iniciarTrabajadorCore(o: OpcionesTickCore, intervaloMs = 30_000): () => void {
  let corriendo = false;
  const id = setInterval(async () => { if (corriendo) return; corriendo = true; try { await tickCore(o); } catch (e) { try { o.avisar?.(`core: ciclo del trabajador falló (${(e as Error).name})`); } catch { /* sin efecto */ } } finally { corriendo = false; } }, Math.max(1000, intervaloMs));
  Deno.unrefTimer(id);
  return () => clearInterval(id);
}
