// NEXA CORE SIMULADO para las pruebas de FEL: la pasarela REAL (pasarela_handler.ts, vendorizada) con una "base" en memoria que reproduce la semántica de core_sys.* de CORE (C06 y C09 de V209):
// pase de un solo uso con desafío PKCE, concesión con permisos reales, revocación al cambiar permisos/estado/sesión, aprovisionamientos con intentos. NO es CORE (sin PostgreSQL de CORE, sin Auth real);
// el contrato de firma, fecha y nonce SÍ es el real porque lo verifica el manejador original.
import { type Db, estadoNuevo, manejar, type Tx } from "./pasarela_handler.ts";
import { b64u, crearDesafio, generarClavesModulo } from "../../src/core_sdk.ts";

const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
export interface EmpresaCore { id: string; nombre_comercial: string; razon_social: string; nit: string; activa: boolean }
interface Pase { hash: string; user: string; empresa: string; modulo: string; sesion: string; desafio: string; version: string; estado: string; expira: number }
interface Concesion { id: string; user: string; empresa: string; modulo: string; sesion: string; version: string; expira: number; venceMax: number; estado: string }
export interface AprovCore { id: string; empresa: string; modulo: string; accion: "activar" | "desactivar" | "suspender" | "reanudar"; estado: string; intentos: number; config: Record<string, unknown>; ultimoError?: string }

export class CoreSimulado {
  ahora = Date.now();
  claves = new Map<string, string>(); usados = new Set<string>();
  personas = new Map<string, { nombre: string; email: string; activa: boolean }>(); empresas = new Map<string, EmpresaCore>();
  membresias = new Map<string, { permisos: Record<string, string[]>; activo: boolean }>();   // «empresa|user» → permisos por módulo
  modulosActivos = new Set<string>(); sesionesVivas = new Set<string>();
  pases = new Map<string, Pase>(); concesiones = new Map<string, Concesion>(); aprovs: AprovCore[] = [];
  llamadas: { accion: string }[] = [];
  /** C20 · límites vigentes por «empresa|módulo» (como core.limites_vigentes) y eventos (como core.eventos); `contextoCaido` simula CORE sin responder empresa_contexto */
  limites = new Map<string, Record<string, number | null>>(); eventos: { id: number; tipo: string; empresa_id: string | null; modulo: string | null; payload: Record<string, unknown> }[] = []; confirmado = 0; contextoCaido = false;
  /** Como api.pla_plan_limites_definir / pla_empresa_limites_definir: cambia el vigente y emite «limites_cambiados» con el valor. */
  definirLimites(empresa: string, modulo: string, limites: Record<string, number | null>) { this.limites.set(`${empresa}|${modulo}`, limites); this.evento("limites_cambiados", empresa, modulo, { modulo, origen: "plan", limites }); }
  /** Como api.pla_suscripcion_asignar: cambia el vigente SIN mandar el valor (el módulo lo consulta). */
  cambiarSuscripcion(empresa: string, modulo: string, limites: Record<string, number | null>) { this.limites.set(`${empresa}|${modulo}`, limites); this.evento("suscripcion_cambiada", empresa, null, { plan: "x", estado: "activa" }); }
  evento(tipo: string, empresa: string | null, modulo: string | null, payload: Record<string, unknown>) { this.eventos.push({ id: this.eventos.length + 1, tipo, empresa_id: empresa, modulo, payload }); }
  /** estado de abuso PROPIO de cada simulador (la pasarela real lo comparte entre peticiones del mismo despliegue; aquí no se mezcla entre pruebas) */
  readonly estado = estadoNuevo();
  readonly url = "http://core-simulado.local/functions/v1/core-modulos";
  private k = (e: string, u: string) => `${e}|${u}`;

  /** Registra la clave PÚBLICA del módulo (como `api.pla_modulo_clave_registrar`) y devuelve la privada, que solo debe vivir en el servidor del módulo. */
  async registrarModulo(modulo: string, kid: string) { const c = await generarClavesModulo(); this.claves.set(`${modulo}:${kid}`, c.publica); return c.privada; }
  revocarClave(modulo: string, kid: string) { this.claves.delete(`${modulo}:${kid}`); }
  persona(id: string, nombre: string) { this.personas.set(id, { nombre, email: `${nombre.toLowerCase().replace(/\W/g, "")}@correo-de-core.example`, activa: true }); return id; }
  empresa(e: Omit<EmpresaCore, "activa">) { this.empresas.set(e.id, { ...e, activa: true }); return e.id; }
  miembro(empresa: string, user: string, modulo: string, permisos: string[]) { const m = this.membresias.get(this.k(empresa, user)) ?? { permisos: {}, activo: true }; m.permisos[modulo] = permisos; this.membresias.set(this.k(empresa, user), m); }
  activarModulo(empresa: string, modulo: string) { this.modulosActivos.add(`${empresa}|${modulo}`); }
  iniciarSesionCore(user: string) { const id = crypto.randomUUID(); this.sesionesVivas.add(id); return id; }

  permisosDe(empresa: string, user: string, modulo: string): string[] {
    const e = this.empresas.get(empresa), p = this.personas.get(user), m = this.membresias.get(this.k(empresa, user));
    if (!e?.activa || !p?.activa || !m?.activo || !this.modulosActivos.has(`${empresa}|${modulo}`)) return [];
    return [...(m.permisos[modulo] ?? [])].sort();
  }
  private version = (empresa: string, user: string, modulo: string) => this.permisosDe(empresa, user, modulo).join(",");
  /** El navegador (con sesión de CORE) pide un pase para (empresa, módulo): devuelve el pase y el verificador secreto del navegador. */
  async emitirPase(user: string, empresa: string, modulo: string, sesion: string) {
    if (this.permisosDe(empresa, user, modulo).length === 0) throw new Error("CORE_SIN_ACCESO_AL_MODULO");
    const d = await crearDesafio(), tok = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", ""), hash = await sha(tok);
    this.pases.set(hash, { hash, user, empresa, modulo, sesion, desafio: d.desafio, version: this.version(empresa, user, modulo), estado: "emitido", expira: this.ahora + 60_000 });
    return { pase: tok, verificador: d.verificador };
  }
  revocarConcesiones(empresa: string, user: string | null, modulo: string, motivo: string) { let n = 0; for (const c of this.concesiones.values()) if (c.empresa === empresa && c.modulo === modulo && (user === null || c.user === user) && c.estado === "activa") { c.estado = "revocada"; n++; void motivo; } return n; }
  quitarPermiso(empresa: string, user: string, modulo: string, permiso: string) { const m = this.membresias.get(this.k(empresa, user))!; m.permisos[modulo] = m.permisos[modulo].filter((x) => x !== permiso); this.revocarConcesiones(empresa, user, modulo, "permisos"); }
  desactivarPersona(user: string) { this.personas.get(user)!.activa = false; for (const c of this.concesiones.values()) if (c.user === user && c.estado === "activa") c.estado = "revocada"; }
  desactivarEmpresa(empresa: string) { this.empresas.get(empresa)!.activa = false; for (const c of this.concesiones.values()) if (c.empresa === empresa && c.estado === "activa") c.estado = "revocada"; }
  /** CORE desactiva el módulo para la empresa: revoca concesiones y encola el aprovisionamiento «desactivar». */
  desactivarModulo(empresa: string, modulo: string) { this.modulosActivos.delete(`${empresa}|${modulo}`); this.revocarConcesiones(empresa, null, modulo, "modulo_desactivado"); return this.encolar(empresa, modulo, "desactivar"); }
  cerrarSesionCore(sesion: string) { this.sesionesVivas.delete(sesion); }
  encolar(empresa: string, modulo: string, accion: AprovCore["accion"], config: Record<string, unknown> = { emision_real_habilitada: false, ambiente: "pruebas" }) { const a: AprovCore = { id: crypto.randomUUID(), empresa, modulo, accion, estado: "pendiente", intentos: 0, config }; this.aprovs.push(a); return a; }

  private async llamar(modulo: string, fn: string, a: unknown[]): Promise<unknown> {
    this.llamadas.push({ accion: fn });
    if (fn === "pase_canjear") {
      const [paseTxt, ver] = a as [string, string], p = this.pases.get(await sha(paseTxt));
      if (!p) return { ok: false, motivo: "pase_invalido" };
      if (p.modulo !== modulo) { p.estado = "revocado"; return { ok: false, motivo: "pase_invalido" }; }
      if (p.estado === "canjeado" || p.estado === "reutilizado") { p.estado = "reutilizado"; this.revocarConcesiones(p.empresa, p.user, p.modulo, "pase_reutilizado"); return { ok: false, motivo: "pase_reutilizado" }; }
      if (p.estado !== "emitido") return { ok: false, motivo: "pase_invalido" };
      if (p.expira <= this.ahora) { p.estado = "vencido"; return { ok: false, motivo: "pase_vencido" }; }
      if (await sha(ver) !== p.desafio) { p.estado = "revocado"; return { ok: false, motivo: "verificador_incorrecto" }; }
      if (!this.sesionesVivas.has(p.sesion)) { p.estado = "revocado"; return { ok: false, motivo: "sesion_terminada" }; }
      const perms = this.permisosDe(p.empresa, p.user, p.modulo);
      if (perms.length === 0) { p.estado = "revocado"; return { ok: false, motivo: "sin_acceso" }; }
      if (this.version(p.empresa, p.user, p.modulo) !== p.version) { p.estado = "revocado"; return { ok: false, motivo: "permisos_cambiaron" }; }
      p.estado = "canjeado";
      const c: Concesion = { id: crypto.randomUUID(), user: p.user, empresa: p.empresa, modulo: p.modulo, sesion: p.sesion, version: p.version, expira: this.ahora + 600_000, venceMax: this.ahora + 8 * 3_600_000, estado: "activa" };
      this.concesiones.set(c.id, c);
      const e = this.empresas.get(p.empresa)!, u = this.personas.get(p.user)!;
      return { ok: true, concesion: c.id, modulo: p.modulo, usuario: { id: p.user, nombre: u.nombre, email: u.email }, empresa: { id: e.id, nombre_comercial: e.nombre_comercial, razon_social: e.razon_social, nit: e.nit, pais: "GT", moneda: "GTQ", zona_horaria: "America/Guatemala" },
        permisos: perms, alcance: {}, expira_en: new Date(c.expira).toISOString(), version_permisos: p.version };
    }
    if (fn === "concesion_verificar") {
      const [id, renovar] = a as [string, boolean], c = this.concesiones.get(id);
      if (!c || c.modulo !== modulo || c.estado !== "activa") return { ok: false, motivo: "concesion_invalida" };
      if (c.expira <= this.ahora) { c.estado = "vencida"; return { ok: false, motivo: "concesion_vencida" }; }
      if (!this.sesionesVivas.has(c.sesion)) { c.estado = "revocada"; return { ok: false, motivo: "sesion_terminada" }; }
      const perms = this.permisosDe(c.empresa, c.user, c.modulo);
      if (perms.length === 0 || this.version(c.empresa, c.user, c.modulo) !== c.version) { c.estado = "revocada"; return { ok: false, motivo: "permisos_cambiaron" }; }
      if (renovar) { if (c.venceMax <= this.ahora) { c.estado = "vencida"; return { ok: false, motivo: "vida_maxima" }; } c.expira = Math.min(this.ahora + 600_000, c.venceMax); }
      return { ok: true, permisos: perms, expira_en: new Date(c.expira).toISOString() };
    }
    if (fn === "aprov_tomar") {
      const [max] = a as [number], tomados = this.aprovs.filter((x) => x.modulo === modulo && x.intentos < 5 && (x.estado === "pendiente" || x.estado === "en_proceso")).slice(0, max);   // (en CORE real un «en_proceso» se reofrece a los 15 min; aquí se reofrece siempre: peor caso)
      for (const x of tomados) { x.estado = "en_proceso"; x.intentos++; }
      return tomados.map((x) => { const e = this.empresas.get(x.empresa)!; return { id: x.id, accion: x.accion, intento: x.intentos, recursos: ["bolson"], config: x.config, empresa: { id: e.id, nombre_comercial: e.nombre_comercial, razon_social: e.razon_social, nit: e.nit, pais: "GT", moneda: "GTQ", zona_horaria: "America/Guatemala" } }; });
    }
    if (fn === "aprov_completar") {
      const [id, ok, error] = a as [string, boolean, string | null], x = this.aprovs.find((y) => y.id === id && y.modulo === modulo && y.estado === "en_proceso");
      if (!x) throw new Error("CORE_APROVISIONAMIENTO_NO_VALIDO");
      if (ok) { x.estado = "completado"; if (x.accion === "activar" || x.accion === "reanudar") this.modulosActivos.add(`${x.empresa}|${modulo}`); } else { x.ultimoError = error ?? undefined; x.estado = x.intentos >= 5 ? "fallido" : "pendiente"; }
      return null;
    }
    if (fn === "empresa_contexto") {
      const [empresa] = a as [string], e = this.empresas.get(empresa);
      if (this.contextoCaido) throw new Error("CORE no disponible");
      if (!e) return null;
      return { empresa: { id: e.id, nombre_comercial: e.nombre_comercial, razon_social: e.razon_social, nit: e.nit }, modulo: { estado: this.modulosActivos.has(`${empresa}|${modulo}`) ? "activo" : "inactivo" }, configuracion: {}, limites: this.limites.get(`${empresa}|${modulo}`) ?? {} };
    }
    if (fn === "eventos_leer") {
      const [desde, limite] = a as [number, number];
      return this.eventos.filter((x) => x.id > desde && (x.modulo === modulo || (x.modulo === null && x.empresa_id !== null))).slice(0, limite).map((x) => ({ id: x.id, tipo: x.tipo, empresa_id: x.empresa_id, version: 1, payload: x.payload }));
    }
    if (fn === "eventos_confirmar") { const [hasta] = a as [number]; this.confirmado = Math.max(this.confirmado, hasta); return null; }
    throw new Error("función no simulada: " + fn);
  }
  readonly db: Db = { transaccion: async (modulo, fn) => {
    const tx: Tx = {
      claveObtener: async (kid) => this.claves.get(`${modulo}:${kid}`) ?? null,
      nonceUsar: async (kid, nonce) => { const x = `${modulo}|${kid}|${nonce}`; if (this.usados.has(x)) return false; this.usados.add(x); return true; },
      llamar: (fn2, args) => this.llamar(modulo, fn2, args),
    };
    return await fn(tx);
  } };
  /** `fetch` que entrega la petición a la pasarela REAL en proceso (con el reloj del simulador). Cada instancia de la pasarela lleva su propio estado de abuso. */
  readonly fetch: typeof fetch = async (_u, init) => {
    const h = new Headers((init as RequestInit).headers), cuerpo = String((init as RequestInit).body);
    const r = await manejar({ headers: (n) => h.get(n), cuerpo }, this.db, () => this.ahora, this.estado);
    return new Response(JSON.stringify(r.json), { status: r.status });
  };
  /** Sirve la pasarela REAL por HTTP en 127.0.0.1 (puerto libre) con el reloj real: para probar el servidor de FEL como proceso aparte. */
  servir() {
    const srv = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, async (req) => {
      this.ahora = Date.now();
      const r = await manejar({ headers: (n) => req.headers.get(n), cuerpo: await req.text() }, this.db, () => this.ahora, this.estado);
      return new Response(JSON.stringify(r.json), { status: r.status, headers: { "content-type": "application/json" } });
    });
    return { url: `http://127.0.0.1:${(srv.addr as Deno.NetAddr).port}/functions/v1/core-modulos`, cerrar: () => srv.shutdown() };
  }
  /** Cuántas peticiones de cada acción llegó a CORE (para comprobar «sin consultas redundantes»). */
  contar(accion: string) { return this.llamadas.filter((l) => l.accion === accion).length; }
}
export { b64u };
