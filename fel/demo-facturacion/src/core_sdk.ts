// NEXA CORE · SDK mínimo para el SERVIDOR de FEL como módulo remoto (código `fel`). VENDORIZADO de NEXA CORE (core/sdk/core-modulo-sdk.ts, contrato en core/docs/PASE-DE-MODULO.md):
// aquí vive la clave privada Ed25519 del módulo, así que NUNCA se usa en el navegador y la clave jamás se imprime ni se registra.
// Cambio respecto al original: `cadenaAFirmar` se incluye aquí (el original la importa de la pasarela). Si el contrato de CORE cambia, se vuelve a copiar; las pruebas usan la pasarela vendorizada.
const enc = new TextEncoder();
export const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
async function sha256Hex(t: string) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join(""); }
/** Cadena que firma el módulo: versión, módulo, kid, fecha, nonce y huella del cuerpo (la firma cubre TODO el cuerpo). Idéntica a la de la pasarela de CORE. */
export async function cadenaAFirmar(modulo: string, kid: string, ts: string, nonce: string, cuerpo: string) { return `v1\n${modulo}\n${kid}\n${ts}\n${nonce}\n${await sha256Hex(cuerpo)}`; }

/** Genera el par de claves del módulo. La pública (43 caracteres) se registra en CORE; la privada se guarda SOLO como secreto del servidor del módulo. */
export async function generarClavesModulo() {
  const par = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]) as CryptoKeyPair;
  return { publica: b64u(await crypto.subtle.exportKey("raw", par.publicKey)), privada: b64u(await crypto.subtle.exportKey("pkcs8", par.privateKey)) };
}
/** Verificador secreto y su desafío (SHA-256 hex). En producción lo crea el NAVEGADOR (aquí solo lo usan las pruebas). */
export async function crearDesafio() {
  const verificador = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verificador)));
  return { verificador, desafio: [...h].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

export interface OpcionesCliente { modulo: string; kid: string; clavePrivada: string; url: string; fetch?: typeof fetch; ahora?: () => number; }
export interface RespuestaCore { status: number; json: any } // deno-lint-ignore no-explicit-any
/** Cliente de la pasarela `core-modulos`: cada petición va firmada con Ed25519 (fecha, nonce y huella del cuerpo). */
export class ClienteCore {
  #clave: Promise<CryptoKey>;
  constructor(private o: OpcionesCliente) { this.#clave = crypto.subtle.importKey("pkcs8", unb64u(o.clavePrivada), { name: "Ed25519" }, false, ["sign"]); }
  async #enviar(cuerpo: Record<string, unknown>): Promise<RespuestaCore> {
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
/** La superficie de CORE que usa FEL (permite sustituirla en pruebas). */
export type PuertoCore = Pick<ClienteCore, "canjearPase" | "verificarConcesion" | "aprovisionamientosTomar" | "aprovisionamientoCompletar">;
/** Opcional (límites de uso, C20): contexto de la empresa y eventos. Sin ellos el trabajador no sincroniza límites (y nada bloquea: sin límite = sin bloqueo). */
export type PuertoCoreLimites = Partial<Pick<ClienteCore, "empresaContexto" | "eventosLeer" | "eventosConfirmar">>;
