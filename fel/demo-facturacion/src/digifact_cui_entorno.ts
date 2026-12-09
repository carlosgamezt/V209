// Consulta de CUI/DPI por Digifact TEST (SHARED_GETINFOCUI): habilitación INDEPENDIENTE de la consulta de NIT y de la certificación. Un CUI es un dato personal: tiene su propio interruptor.
// Variables del SERVIDOR (nunca del navegador):
//   FEL_DIGIFACT_CUI=habilitado          interruptor propio. NO depende de FEL_DIGIFACT_NIT ni de FEL_DIGIFACT_TEST y NO los habilita.
//   FEL_DIGIFACT_CUI_EMPRESA=<uuid>      la ÚNICA empresa que puede consultar CUI con estas credenciales; las demás usan el simulador (datos ficticios y rotulados)
//   DIGIFACT_TEST_USERNAME / _PASSWORD / _NIT   credenciales de TEST (secretos del entorno, compartidos con los otros interruptores)
// Lo que se construye es un cliente de Digifact TEST (ambiente fijo «test») del que SOLO se expone «consultar»: ni certificar, ni anular, ni consultar NIT, ni descargar.
// Falla cerrado: cualquier variable ausente o incoherente lo deja deshabilitado y lo explica SIN mostrar valores.
// PRODUCCIÓN (9/12/2026): FEL_DIGIFACT_CUI_PRODUCCION=habilitado (exige FEL_DIGIFACT_PRODUCCION=habilitado) con FEL_DIGIFACT_PROD_EMPRESA y DIGIFACT_PROD_*; solo se expone «consultar».
import { crearDigifactGt, PRODUCCION_AUTORIZADA } from "../../proveedores/src/digifact_gt.ts";
import type { Entorno } from "./digifact_nit_entorno.ts";

export interface ResultadoConsultorCui { encontrado: boolean; nombre?: string }
/** Lo ÚNICO que el resto del sistema ve de Digifact para consultar un CUI. No tiene certificar, anular, consultar NIT ni ninguna otra operación. */
export interface ConsultorCui { readonly empresaId: string; /** ambiente de Digifact que responde (sin él, TEST) */ readonly ambiente?: "test" | "produccion"; consultar(cui: string): Promise<ResultadoConsultorCui> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Espera máxima de una consulta de CUI: corta, para que la persona pueda escribir el nombre a mano. */
export const TIEMPO_MAXIMO_CUI_MS = 8_000;

export function crearConsultorCuiDesdeEntorno(env: Entorno, o: { fetchImpl?: typeof fetch; tiempoMaximoMs?: number } = {}): { consultor?: ConsultorCui; motivo: string } {
  const prod = env("FEL_DIGIFACT_CUI_PRODUCCION") === "habilitado";
  if (prod && env("FEL_DIGIFACT_CUI") === "habilitado") return { motivo: "La consulta de CUI de TEST y la de PRODUCCIÓN no pueden estar encendidas a la vez: no se habilita ninguna." };
  if (prod) {
    if (env("FEL_DIGIFACT_PRODUCCION") !== "habilitado") return { motivo: "La consulta de CUI de PRODUCCIÓN exige FEL_DIGIFACT_PRODUCCION=habilitado." };
    const emp = (env("FEL_DIGIFACT_PROD_EMPRESA") ?? "").toLowerCase(); if (!UUID.test(emp)) return { motivo: "Falta FEL_DIGIFACT_PROD_EMPRESA (UUID de la empresa de producción)." };
    const u = env("DIGIFACT_PROD_USERNAME"), n = env("DIGIFACT_PROD_NIT"), k = env("DIGIFACT_PROD_PASSWORD");
    if (!u || !k || !n) return { motivo: "Faltan las credenciales de Digifact PRODUCCIÓN (usuario, contraseña o NIT)." };
    let cp; try { cp = crearDigifactGt({ ambiente: "produccion", produccion: PRODUCCION_AUTORIZADA, nit: n, usuario: u, obtenerClave: () => k, fetchImpl: o.fetchImpl, tiempoMaximoMs: o.tiempoMaximoMs ?? TIEMPO_MAXIMO_CUI_MS }); }
    catch { return { motivo: "No se pudo crear el cliente de Digifact PRODUCCIÓN (revisa el usuario y el NIT)." }; }
    const consultor: ConsultorCui = Object.freeze({ empresaId: emp, ambiente: "produccion" as const, consultar: async (x: string) => { const r = await cp.consultarCui(x); return r.encontrado ? { encontrado: true, nombre: r.nombre } : { encontrado: false }; } });
    return { consultor, motivo: "Consulta de CUI por Digifact PRODUCCIÓN habilitada para la empresa de producción" };
  }
  if (env("FEL_DIGIFACT_CUI") !== "habilitado") return { motivo: "La consulta de CUI por Digifact TEST no está habilitada (FEL_DIGIFACT_CUI)." };
  const empresa = (env("FEL_DIGIFACT_CUI_EMPRESA") ?? "").toLowerCase(); if (!UUID.test(empresa)) return { motivo: "Falta FEL_DIGIFACT_CUI_EMPRESA (UUID de la única empresa que consulta CUI con las credenciales de TEST)." };
  const usuario = env("DIGIFACT_TEST_USERNAME"), nit = env("DIGIFACT_TEST_NIT"), clave = env("DIGIFACT_TEST_PASSWORD");
  if (!usuario || !clave || !nit) return { motivo: "Faltan las credenciales de Digifact TEST (usuario, contraseña o NIT)." };
  let cliente; try { cliente = crearDigifactGt({ ambiente: "test", nit, usuario, obtenerClave: () => clave, fetchImpl: o.fetchImpl, tiempoMaximoMs: o.tiempoMaximoMs ?? TIEMPO_MAXIMO_CUI_MS }); }
  catch { return { motivo: "No se pudo crear el cliente de Digifact TEST (revisa el usuario y el NIT)." }; }   // sin el mensaje original: podría citar valores
  const consultor: ConsultorCui = Object.freeze({ empresaId: empresa, ambiente: "test" as const, consultar: async (c: string) => { const r = await cliente.consultarCui(c); return r.encontrado ? { encontrado: true, nombre: r.nombre } : { encontrado: false }; } });
  return { consultor, motivo: "Consulta de CUI por Digifact TEST habilitada para una empresa (la certificación y la consulta de NIT no se habilitan)" };
}
