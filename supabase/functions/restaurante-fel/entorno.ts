// Canal de Digifact TEST de NEXA Restaurantes. Usa los MISMOS secretos de función que ya tiene el proyecto para Hotel/FEL de pruebas (nunca se imprimen):
//   DIGIFACT_TEST_USERNAME / _PASSWORD / _NIT, FEL_DIGIFACT_TEST_EMISOR (datos del emisor de un DTE aceptado), FEL_DIGIFACT_TEST_HUELLA (huella aprobada).
//   RESTAURANTE_FEL_TEST=apagado   interruptor de apagado solo para Restaurantes (sin él queda encendido; qué empresa puede usarlo lo decide res.fel_habilitadas).
//   RESTAURANTE_FEL_ANULACION=apagado   apaga solo la anulación en Digifact TEST (R08, 11-dic: Carlos la quiere disponible; encendida por omisión).
// Producción no existe aquí: el cliente de FEL solo acepta el ambiente «test».
import { crearDigifactGt, type DigifactGt } from "../hotel-fel/_fel/digifact_gt.ts";
import { huellaEmisor, type DatosEmisor } from "../hotel-fel/_fel/datos_emisor.ts";
import type { EmisorGt } from "../hotel-fel/_fel/nuc_gt.ts";
import { emisorDeDatos } from "../hotel-fel/entorno.ts";

export type Entorno = (k: string) => string | undefined;
export interface Canal { cliente: DigifactGt; emisor: { emisor: EmisorGt; huella: string }; anulacion: boolean }

export async function canalDesdeEntorno(env: Entorno, fetchImpl?: typeof fetch): Promise<Canal | { motivo: string }> {
  if (env("RESTAURANTE_FEL_TEST") === "apagado") return { motivo: "La factura de pruebas de Restaurantes está apagada." };
  const usuario = env("DIGIFACT_TEST_USERNAME"), nit = env("DIGIFACT_TEST_NIT"); if (!usuario || !env("DIGIFACT_TEST_PASSWORD") || !nit) return { motivo: "Faltan las credenciales de Digifact TEST en el servidor." };
  let datos: DatosEmisor;
  try { const crudo = (env("FEL_DIGIFACT_TEST_EMISOR") ?? "").trim(); datos = JSON.parse(crudo.startsWith("{") ? crudo : new TextDecoder().decode(Uint8Array.from(atob(crudo), (c) => c.charCodeAt(0)))); }
  catch { return { motivo: "Los datos del emisor de pruebas no son válidos." }; }
  if (!datos?.nombre || !datos.direccion || !Array.isArray(datos.frases)) return { motivo: "Los datos del emisor de pruebas están incompletos." };
  const aprobada = env("FEL_DIGIFACT_TEST_HUELLA"); let huella = "";
  for (const cand of [...new Set([nit.trim(), nit.trim().replace(/^0+(?=\d)/, "")])]) { const d = { ...datos, nit: cand }; if ((await huellaEmisor(d)) === aprobada) { datos = d; huella = aprobada!; break; } }
  if (!huella) return { motivo: "La huella aprobada del emisor no coincide: no se habilita." };
  const anulacion = env("RESTAURANTE_FEL_ANULACION") !== "apagado";
  let cliente: DigifactGt;
  try { cliente = crearDigifactGt({ ambiente: "test", nit, usuario, obtenerClave: () => env("DIGIFACT_TEST_PASSWORD") ?? "", fetchImpl, permitirAnulacion: anulacion }); }
  catch (e) { return { motivo: `No se pudo preparar Digifact: ${(e as Error).message}` }; }
  return { cliente, emisor: { emisor: emisorDeDatos(datos), huella }, anulacion };
}
