// W6 (cuentas) · AUDITORÍA DE UNA PETICIÓN CON SUPABASE AUTH. Con `FEL_AUTH=supabase` no hay token de sesión propio: `fel_auditar` ya no puede salir como `fel_ses_auditar(token)` (fallaba cerrado: 403).
// Ahora la auditoría de una petición la firma la IDENTIDAD DEL JWT verificado: se llama a `api.auditar` (M-Y) con el JWT de la persona; la base saca el actor (`sub`) y la empresa (membresía de la sesión) y solo acepta
// una lista cerrada de acciones. Este archivo NO envía actor ni empresa jamás (`conIdentidadDeSesion` rechaza antes cualquier valor distinto del de la petición). Sin M-Y aplicada, la base responde que la función no existe
// y la auditoría sigue fallando cerrada (no se degrada a nada menos seguro).
import { crearRpcDataApi, type OpcionesDataApi } from "./puerto_datos.ts";

export type AuditarJwt = (args: Record<string, unknown>, jwt: string) => Promise<unknown>;
const PERMITIDOS = new Set(["p_accion", "p_entidad", "p_entidad_id", "p_datos", "p_origen"]);
export function crearAuditorDataApi(o: OpcionesDataApi): AuditarJwt {
  return async (args, jwt) => {
    const claves = Object.keys(args); const raro = claves.find((k) => !PERMITIDOS.has(k)); if (raro) throw new Error(`parámetro de auditoría no permitido: ${raro}`);   // ni actor ni empresa ni sesión: la base no los acepta
    let datos = args.p_datos; if (typeof datos === "string") { try { datos = JSON.parse(datos); } catch { throw new Error("datos de auditoría no válidos"); } }   // como OBJETO (un texto JSON viajaría como cadena y quedaría guardado como texto)
    return await crearRpcDataApi(o, () => jwt)("auditar", { ...args, ...(datos === undefined ? {} : { p_datos: datos }) });
  };
}
