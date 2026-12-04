// NEXA CORE · SDK mínimo para el SERVIDOR de un módulo remoto (FEL, etc.). Nunca para el navegador: aquí vive la clave privada Ed25519 del módulo.
import { cadenaAFirmar } from "../../supabase/functions/core-modulos/handler.ts";

const enc = new TextEncoder();
export const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

/** Genera el par de claves del módulo. La pública (43 caracteres) se registra en CORE; la privada se guarda SOLO como secreto del servidor del módulo. */
export async function generarClavesModulo() {
  const par = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]) as CryptoKeyPair;
  return { publica: b64u(await crypto.subtle.exportKey("raw", par.publicKey)), privada: b64u(await crypto.subtle.exportKey("pkcs8", par.privateKey)) };
}
/** NAVEGADOR (puede copiarse): crea el verificador secreto y su desafío (SHA-256 hex) que se envía a api.pase_emitir. El verificador solo viaja después, hacia el servidor del módulo. */
export async function crearDesafio() {
  const verificador = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verificador)));
  return { verificador, desafio: [...h].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

export interface OpcionesCliente { modulo: string; kid: string; clavePrivada: string; url: string; fetch?: typeof fetch; ahora?: () => number; }
export class ClienteCore {
  #clave: Promise<CryptoKey>;
  constructor(private o: OpcionesCliente) { this.#clave = crypto.subtle.importKey("pkcs8", unb64u(o.clavePrivada), { name: "Ed25519" }, false, ["sign"]); }
  async #enviar(cuerpo: Record<string, unknown>): Promise<{ status: number; json: any }> {
    const texto = JSON.stringify(cuerpo), ts = String(Math.floor((this.o.ahora?.() ?? Date.now()) / 1000)), nonce = b64u(crypto.getRandomValues(new Uint8Array(18)));
    const firma = b64u(await crypto.subtle.sign("Ed25519", await this.#clave, enc.encode(await cadenaAFirmar(this.o.modulo, this.o.kid, ts, nonce, texto))));
    const r = await (this.o.fetch ?? fetch)(this.o.url, { method: "POST", body: texto, headers: { "content-type": "application/json", "x-core-modulo": this.o.modulo, "x-core-kid": this.o.kid, "x-core-ts": ts, "x-core-nonce": nonce, "x-core-firma": firma } });
    return { status: r.status, json: await r.json().catch(() => null) };
  }
  canjearPase(pase: string, verificador: string) { return this.#enviar({ accion: "pase_canjear", pase, verificador }); }
  verificarConcesion(concesion: string, renovar = false) { return this.#enviar({ accion: "concesion_verificar", concesion, renovar }); }
  verificarAcceso(empresa: string, user: string, permiso: string) { return this.#enviar({ accion: "verificar_acceso", empresa, user, permiso }); }
  empresaContexto(empresa: string) { return this.#enviar({ accion: "empresa_contexto", empresa }); }
  aprovisionamientosTomar(max = 5) { return this.#enviar({ accion: "aprov_tomar", max }); }
  aprovisionamientoCompletar(id: string, ok: boolean, error?: string) { return this.#enviar({ accion: "aprov_completar", id, ok, error }); }
  eventosLeer(desde = 0, limite = 100) { return this.#enviar({ accion: "eventos_leer", desde, limite }); }
  eventosConfirmar(hasta: number) { return this.#enviar({ accion: "eventos_confirmar", hasta }); }
}

/** C20 · límite vigente de una clave en el contexto de empresa que devuelve CORE (`empresaContexto(...).json.limites`, ya resuelto: excepción de la empresa sobre el plan):
 *  número = tope; null = sin límite (clave ausente o null); undefined = CORE anterior a C20 (sin «limites») o valor no válido → el módulo NO cambia lo que ya tiene. */
export function limiteVigente(ctx: { limites?: Record<string, number | null> } | null | undefined, clave: string): number | null | undefined {
  const l = ctx?.limites;
  if (!l || typeof l !== "object" || Array.isArray(l)) return undefined;
  const v = l[clave];
  if (v === undefined || v === null) return null;
  return Number.isSafeInteger(v) && (v as number) >= 0 ? v as number : undefined;
}
