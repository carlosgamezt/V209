// PUERTO del envío POSTERIOR por correo con DIGIFACT: solicitar el correo de un documento YA certificado (envío, reenvío y corrección del destinatario) SIN recertificar.
// Digifact es el ÚNICO proveedor de correo. Tiene dos operaciones:
//   1) al certificar: el destinatario viaja en Buyer.Contact del NUC (ya implementado, src/api_digifact.ts + digifact_correo_entorno.ts);
//   2) después de certificar: ESTE puerto. El propietario comprobó en el portal Digifact TEST que se puede enviar una factura ya certificada, pero el SERVICIO OFICIAL (endpoint, autenticación, parámetros,
//      respuesta) NO está documentado todavía en el repositorio y se está investigando. Por eso NO se adivina ningún endpoint privado: la implementación por omisión es `EnvioPosteriorNoDisponible`
//      («Pendiente de documentación del proveedor») y el adaptador `EnvioPosteriorSimulado` existe SOLO para pruebas y la demostración, cumpliendo el contrato esperado.
// Cuando el investigador entregue el servicio oficial se escribirá un adaptador real que cumpla esta MISMA interfaz; nada de la API ni de la pantalla cambia.
// Contrato: la autorización (UUID) identifica al DTE ya certificado; el destinatario ya viene validado por NEXA (formato, regla TEST/producción, anti-duplicados, límites); `clave` es la clave de idempotencia de la solicitud
// (el proveedor, si la soporta, no debe enviar dos veces con la misma clave). «solicitado» NUNCA significa entregado: Digifact no confirma la entrega.
export interface CapacidadesCorreoDigifact {
  /** ¿Se puede pedir a Digifact el correo de un documento ya certificado? (false = «Envío posterior pendiente de habilitar con Digifact»). */
  envioPosterior: boolean;
}
export interface PeticionEnvioPosterior { autorizacion: string; destinatario: string; clave: string }
export type ResultadoEnvioPosterior =
  | { estado: "solicitado" }                                  // Digifact aceptó la solicitud (no prueba entrega)
  | { estado: "rechazado"; codigo: string }                   // Digifact rechazó ESTA solicitud (dirección o documento no válidos): no se reintenta igual
  | { estado: "fallido"; codigo: string }                     // corte, tiempo agotado o error del proveedor: resultado incierto (se reintenta con la MISMA clave)
  | { estado: "no_disponible"; mensaje: string };             // el servicio no está habilitado/documentado
export interface PuertoCorreoDigifact {
  readonly nombre: "no_disponible" | "simulado" | "digifact";
  capacidades(): CapacidadesCorreoDigifact;
  enviarDteCertificado(p: PeticionEnvioPosterior): Promise<ResultadoEnvioPosterior>;
}
export const MENSAJE_PENDIENTE = "Pendiente de documentación del proveedor";
export const MENSAJE_PENDIENTE_UI = "Envío posterior pendiente de habilitar con Digifact";

/** Implementación por OMISIÓN: no hace nada y lo dice claro. */
export class EnvioPosteriorNoDisponible implements PuertoCorreoDigifact {
  readonly nombre = "no_disponible" as const;
  capacidades(): CapacidadesCorreoDigifact { return { envioPosterior: false }; }
  enviarDteCertificado(_p: PeticionEnvioPosterior): Promise<ResultadoEnvioPosterior> { return Promise.resolve({ estado: "no_disponible", mensaje: MENSAJE_PENDIENTE }); }
}
/** SOLO pruebas y demostración: guarda lo que «habría solicitado», deduplica por clave (como el proveedor real debería) y permite fallar a propósito. No sale nada a la red. */
export class EnvioPosteriorSimulado implements PuertoCorreoDigifact {
  readonly nombre = "simulado" as const;
  readonly solicitudes: PeticionEnvioPosterior[] = [];
  /** Resultados forzados para las próximas llamadas (se consumen en orden). */
  cola: ResultadoEnvioPosterior[] = []; retardoMs = 0; habilitado = true;
  readonly #claves = new Map<string, ResultadoEnvioPosterior>();
  capacidades(): CapacidadesCorreoDigifact { return { envioPosterior: this.habilitado }; }
  async enviarDteCertificado(p: PeticionEnvioPosterior): Promise<ResultadoEnvioPosterior> {
    if (!this.habilitado) return { estado: "no_disponible", mensaje: MENSAJE_PENDIENTE };
    if (this.retardoMs) await new Promise((r) => setTimeout(r, this.retardoMs));
    const previo = this.#claves.get(p.clave); if (previo) return previo;   // la misma clave no se solicita dos veces
    const r: ResultadoEnvioPosterior = this.cola.shift() ?? { estado: "solicitado" };
    if (r.estado === "solicitado") { this.solicitudes.push(p); this.#claves.set(p.clave, r); }
    return r;
  }
}
