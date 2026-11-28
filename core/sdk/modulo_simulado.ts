// Módulo REMOTO SIMULADO (para pruebas y como guía de integración de FEL/HOTEL/POS remotos): sesión propia del módulo respaldada por una concesión de CORE.
// Reglas que debe copiar un módulo real: (1) los permisos salen SIEMPRE de la respuesta de CORE, nunca del navegador; (2) la concesión se revalida en CORE cada TTL; (3) si CORE la rechaza, la sesión local se destruye.
import { ClienteCore } from "./core-modulo-sdk.ts";

interface Sesion { concesion: string; permisos: string[]; empresa: string; usuario: string; revalidar_en: number; }
export class ModuloSimulado {
  sesiones = new Map<string, Sesion>();
  constructor(private core: ClienteCore, private ttlMs = 60_000, private ahora = () => Date.now()) {}
  /** El navegador llega con el pase y el verificador (por HTTPS, hacia ESTE servidor). */
  async entrar(pase: string, verificador: string): Promise<{ ok: boolean; sesion?: string; motivo?: string }> {
    const r = await this.core.canjearPase(pase, verificador);
    if (r.status !== 200 || !r.json?.ok) return { ok: false, motivo: r.json?.motivo ?? "rechazado" };
    const sesion = crypto.randomUUID() + crypto.randomUUID();
    this.sesiones.set(sesion, { concesion: r.json.concesion, permisos: r.json.permisos, empresa: r.json.empresa.id, usuario: r.json.usuario.id, revalidar_en: this.ahora() + this.ttlMs });
    return { ok: true, sesion };
  }
  /** Cada petición del navegador pasa por aquí. Devuelve los permisos vigentes o null (y destruye la sesión local). */
  async autorizar(sesion: string, permiso: string): Promise<boolean> {
    const s = this.sesiones.get(sesion); if (!s) return false;
    if (this.ahora() >= s.revalidar_en) {
      const r = await this.core.verificarConcesion(s.concesion, true);
      if (r.status !== 200 || !r.json?.ok) { this.sesiones.delete(sesion); return false; }
      s.permisos = r.json.permisos; s.revalidar_en = this.ahora() + this.ttlMs;
    }
    return s.permisos.includes(permiso);
  }
  salir(sesion: string) { this.sesiones.delete(sesion); }
}
