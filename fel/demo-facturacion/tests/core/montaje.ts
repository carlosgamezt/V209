// Montaje común de las pruebas de la integración con NEXA CORE: FEL real (API + sesiones + PGlite con las MISMAS migraciones y la propuesta M-CORE) frente a un CORE SIMULADO con la pasarela real en proceso.
import { crearBd } from "../../src/bd_memoria.ts";
import { crearApi } from "../../src/api.ts";
import { prepararBase } from "../../src/aprovisionar.ts";
import { AlmacenPg } from "../../src/almacen.ts";
import { Sesiones } from "../../src/sesiones.ts";
import { PERSONAS } from "../../src/mundo_practico.ts";
import { ClienteCore } from "../../src/core_sdk.ts";
import { crearCoreModulo, protegerSesiones, type OpcionesCoreModulo } from "../../src/core_modulo.ts";
import type { BdDemo } from "../../src/bd.ts";
import { CoreSimulado } from "./core_simulado.ts";

const RAIZ = new URL("../../../", import.meta.url);
export const PROPUESTA = new URL("docs/multiempresa/propuesta/M-CORE_integracion_core.sql", RAIZ);
export const REVERSION = new URL("docs/multiempresa/propuesta/M-CORE_reversion.sql", RAIZ);
export const CLAVE = "demo1234";
export const todos = ["documentos.ver", "documentos.emitir", "documentos.anular", "clientes.gestionar", "conceptos.gestionar", "configuracion.gestionar"];

export interface Montaje {
  bd: BdDemo; core: CoreSimulado; sesiones: Sesiones; cliente: ClienteCore; privada: string; kid: string; mod: ReturnType<typeof crearCoreModulo>; api: (req: Request) => Promise<Response>;
  avisos: string[]; cerrar: () => Promise<void>;
  /** Llama a la API de FEL con (o sin) cookie. */
  http: (m: string, ruta: string, cuerpo?: unknown, cookie?: string) => Promise<{ status: number; json: any; cookie: string | null }>; // deno-lint-ignore no-explicit-any
}
export async function montar(o: { propuesta?: boolean; conCore?: boolean; ttlMs?: number; autovincular?: boolean; cliente?: Partial<ConstructorParameters<typeof ClienteCore>[0]> } = {}): Promise<Montaje> {
  const bd = await crearBd();
  if (o.propuesta !== false) await bd.db!.exec(await Deno.readTextFile(PROPUESTA));
  const mundo = await prepararBase(bd, { sembrar: true });
  const sesiones = new Sesiones(undefined, new AlmacenPg(bd));
  for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE, PERSONAS[k]);
  const core = new CoreSimulado(), kid = "kid-fel-1", privada = await core.registrarModulo("fel", kid);
  const avisos: string[] = [];
  const cliente = new ClienteCore({ modulo: "fel", kid, clavePrivada: privada, url: core.url, fetch: core.fetch, ahora: () => core.ahora, ...o.cliente });
  const opts: OpcionesCoreModulo = { cliente, sesiones, rpc: bd.rpc, crearUsuario: bd.crearUsuario, ttlMs: o.ttlMs ?? 60_000, autovincularPrimerAdmin: o.autovincular, ahora: () => core.ahora, avisar: (m) => avisos.push(m) };
  const mod = crearCoreModulo(opts);
  if (o.conCore !== false) protegerSesiones(sesiones, mod, bd.rpc);
  const api = crearApi(bd, mundo, { sesiones, practico: true, ...(o.conCore !== false ? { core: mod } : {}) });
  const http: Montaje["http"] = async (m, ruta, cuerpo, cookie) => {
    const r = await api(new Request("http://127.0.0.1:8080" + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
    const t = await r.text(); let json = null; try { json = JSON.parse(t); } catch { /* sin cuerpo */ }
    return { status: r.status, json, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? null };
  };
  return { bd, core, sesiones, cliente, privada, kid, mod, api, avisos, http, cerrar: async () => { await bd.cerrar(); } };
}

/** Datos de una empresa de CORE con el módulo FEL activo y personas con permisos; ya aprovisionada en FEL con `tickCore` si se pide. */
export function empresaCore(m: Montaje, n: number, o: { nit?: string } = {}) {
  const id = `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  m.core.empresa({ id, nombre_comercial: `Empresa CORE ${n}`, razon_social: `Empresa CORE ${n}, S.A.`, nit: o.nit ?? `55500${n}0-${n}` }); m.core.activarModulo(id, "fel");
  return id;
}
export function personaCore(m: Montaje, empresa: string, n: number, permisos: string[], nombre = `Persona Core ${n}`) {
  const id = `b0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  m.core.persona(id, nombre); m.core.miembro(empresa, id, "fel", permisos);
  return { id, sesionCore: m.core.iniciarSesionCore(id) };
}
/** Recorrido del navegador: pide el pase a CORE (con su sesión) y lo presenta a FEL. */
export async function entrarPorPase(m: Montaje, empresa: string, p: { id: string; sesionCore: string }, over: { verificador?: string; pase?: string } = {}) {
  const x = await m.core.emitirPase(p.id, empresa, "fel", p.sesionCore);
  return await m.http("POST", "/api/core/pase", { pase: over.pase ?? x.pase, verificador: over.verificador ?? x.verificador });
}
