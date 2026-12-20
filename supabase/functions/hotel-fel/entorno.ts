// Canal de Digifact TEST de NEXA Hotel, armado con variables de entorno del SERVIDOR (secretos de la función). Sin ellas no existe y la función responde «no habilitado».
// Mismos nombres y misma regla de emisor que NEXA FEL (fel/demo-facturacion/src/digifact_entorno.ts), para copiar los mismos valores:
//   HOTEL_FEL_TEST=habilitado            interruptor de apagado (cualquier otro valor lo apaga)
//   HOTEL_FEL_EMPRESA=<uuid>[,<uuid>]    las empresas de CORE que usan estas credenciales de TEST (Hotel Del Río PR y, desde 9-dic-2026, la empresa de la cuenta de prueba; máx. 3)
//   DIGIFACT_TEST_USERNAME / _PASSWORD / _NIT   credenciales de TEST (nunca se guardan ni se imprimen)
//   FEL_DIGIFACT_TEST_EMISOR=<json|base64>      datos del emisor leídos de un DTE aceptado por SAT (no son secretos)
//   FEL_DIGIFACT_TEST_HUELLA=<16 hex>           huella aprobada de esos datos: si no coincide, no se habilita
// Producción no existe: el cliente de FEL la bloquea (crearDigifactGt solo acepta «test»).
import { crearDigifactGt, type DigifactGt } from "./_fel/digifact_gt.ts";
import { huellaEmisor, type DatosEmisor } from "./_fel/datos_emisor.ts";
import type { EmisorGt } from "./_fel/nuc_gt.ts";

export type Entorno = (k: string) => string | undefined;
export interface Canal { empresa: string; empresas: string[]; cliente: DigifactGt; emisor: { emisor: EmisorGt; huella: string } }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Igual que emisorDeDatos de NEXA FEL. */
export function emisorDeDatos(e: DatosEmisor): EmisorGt {
  return { nit: String(Number(e.nit)), nombre: e.nombre, afiliacionIva: e.afiliacionIva as EmisorGt["afiliacionIva"], frases: e.frases,
    establecimiento: { codigo: Number(e.codigoEstablecimiento), ...(e.nombreComercial ? { nombre: e.nombreComercial } : {}), direccion: { direccion: e.direccion.direccion, codigoPostal: e.direccion.codigoPostal, municipio: e.direccion.municipio, departamento: e.direccion.departamento, pais: e.direccion.pais || "GT" } } };
}

export async function canalDesdeEntorno(env: Entorno, fetchImpl?: typeof fetch): Promise<Canal | { motivo: string }> {
  if (env("HOTEL_FEL_TEST") !== "habilitado") return { motivo: "La factura de pruebas de Hotel está apagada." };
  const empresas = [...new Set((env("HOTEL_FEL_EMPRESA") ?? "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean))], empresa = empresas[0] ?? "";
  if (!empresas.length || empresas.length > 3 || !empresas.every((x) => UUID.test(x))) return { motivo: "Falta indicar la empresa de pruebas (HOTEL_FEL_EMPRESA)." };
  const usuario = env("DIGIFACT_TEST_USERNAME"), nit = env("DIGIFACT_TEST_NIT"); if (!usuario || !env("DIGIFACT_TEST_PASSWORD") || !nit) return { motivo: "Faltan las credenciales de Digifact TEST." };
  let datos: DatosEmisor;
  try { const crudo = (env("FEL_DIGIFACT_TEST_EMISOR") ?? "").trim(); datos = JSON.parse(crudo.startsWith("{") ? crudo : new TextDecoder().decode(Uint8Array.from(atob(crudo), (c) => c.charCodeAt(0)))); }
  catch { return { motivo: "Los datos del emisor (FEL_DIGIFACT_TEST_EMISOR) no son válidos." }; }
  if (!datos?.nombre || !datos.direccion || !Array.isArray(datos.frases)) return { motivo: "Los datos del emisor están incompletos." };
  // como en FEL: el NIT sale SOLO de DIGIFACT_TEST_NIT (con o sin ceros a la izquierda) y la huella aprobada debe reproducirse
  const aprobada = env("FEL_DIGIFACT_TEST_HUELLA"); let huella = "";
  for (const cand of [...new Set([nit.trim(), nit.trim().replace(/^0+(?=\d)/, "")])]) { const d = { ...datos, nit: cand }; if ((await huellaEmisor(d)) === aprobada) { datos = d; huella = aprobada!; break; } }
  if (!huella) return { motivo: "La huella aprobada del emisor no coincide: no se habilita." };
  let cliente: DigifactGt;
  try { cliente = crearDigifactGt({ ambiente: "test", nit, usuario, obtenerClave: () => env("DIGIFACT_TEST_PASSWORD") ?? "", fetchImpl }); }
  catch (e) { return { motivo: `No se pudo preparar Digifact: ${(e as Error).message}` }; }
  return { empresa, empresas, cliente, emisor: { emisor: emisorDeDatos(datos), huella } };
}
