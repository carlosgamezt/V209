// Paso manual «anular-test» del flujo Digifact TEST (digifact-test.yml): UNA anulación real en el ambiente de PRUEBAS de un DTE certificado en TEST. Solo se ejecuta cuando el propietario lanza el flujo y aprueba el entorno protegido.
// Lógica aquí (y no en el script) para probarla con un Digifact SIMULADO. Garantías:
//  · exige la confirmación literal ANULAR-TEST, la autorización (UUID) y un motivo de 3 a 200 caracteres ANTES de cualquier llamada;
//  · receptor y fecha de emisión se toman de la CONSULTA a Digifact del propio DTE (tal cual los certificó), nunca de lo que escriba la persona;
//  · consulta previa de solo lectura: si Digifact ya lo muestra anulado, NO se envía nada; si no se puede comprobar, tampoco;
//  · UNA sola llamada a /CancelFelGT, sin reintentos; un resultado incierto NO se repite: solo se consulta (lectura) y se informa;
//  · PLAZO (opcional: solo si el llamador entrega `ahora`; el script real lo entrega): se mide con la fecha de emisión que informa Digifact y la regla de plazo_anulacion.ts; fuera de plazo o no verificable no se envía nada;
//  · la salida lleva SOLO el resultado (anulado / rechazado / desconocido / no se envió nada), códigos y mensajes del certificador sin secuencias largas de dígitos (posibles NIT/CUI); jamás credenciales, NIT, nombres ni el texto del motivo.
import type { DigifactGt } from "./digifact_gt.ts";
import { ErrorDigifact } from "./digifact_gt.ts";
import { evaluarPlazoAnulacion, type ParametrosPlazoAnulacion } from "./plazo_anulacion.ts";

export type ClienteAnularPrueba = Pick<DigifactGt, "consultarDte" | "anular" | "reporteAcuses">;
export const CONFIRMACION_ANULAR_TEST = "ANULAR-TEST";
const UUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
/** Mensajes del certificador sin secuencias largas de dígitos (podrían ser un NIT, un CUI o un teléfono) y acotados. */
export const redactar = (t: unknown) => String(t ?? "").replace(/\d{6,}/g, "***").replace(/\s+/g, " ").slice(0, 80);
/** «2026-11-16T10:00:00…» o «2026-11-16 10:00:00» → «2026-11-16T10:00:00»; cualquier otra forma = null (no se adivina). */
export function fechaParaAnular(s: string): string | null { const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/.exec(String(s).trim()); return m ? `${m[1]}T${m[2]}` : null; }
const nada = (motivo: string, extra: Record<string, unknown> = {}) => ({ salida: { prueba: "anular-test", ok: false, resultado: "no_se_envio_nada", noSeEnvioNada: true, motivo, ...extra }, codigoSalida: 1 as const });

/** Valida las TRES entradas antes de cualquier llamada (y antes de pedir credenciales). null = en regla. */
export function validarEntradaAnulacion(e: { confirmar?: string; autorizacion?: string; motivo?: string }): { salida: Record<string, unknown>; codigoSalida: 2 | 3 } | null {
  if (e.confirmar !== CONFIRMACION_ANULAR_TEST) return { salida: { prueba: "anular-test", ok: false, noSeEnvioNada: true, motivo: "falta la confirmación explícita: ANULAR-TEST" }, codigoSalida: 3 };
  if (!UUID.test((e.autorizacion ?? "").trim())) return { salida: { prueba: "anular-test", ok: false, noSeEnvioNada: true, motivo: "falta la autorización (UUID de 36 caracteres) del DTE a anular" }, codigoSalida: 2 };
  const m = (e.motivo ?? "").trim(); if (m.length < 3 || m.length > 200) return { salida: { prueba: "anular-test", ok: false, noSeEnvioNada: true, motivo: "el motivo de la anulación debe tener de 3 a 200 caracteres" }, codigoSalida: 2 };
  return null;
}
export async function anularEnTest(c: ClienteAnularPrueba, e: { confirmar?: string; autorizacion?: string; motivo?: string; /** reloj del llamador: si viene, se verifica el plazo de anulación */ ahora?: Date; parametrosPlazo?: Partial<ParametrosPlazoAnulacion> }): Promise<{ salida: Record<string, unknown>; codigoSalida: 0 | 1 | 2 | 3 }> {
  const inval = validarEntradaAnulacion(e); if (inval) return inval;
  const aut = (e.autorizacion ?? "").trim(), motivo = (e.motivo ?? "").trim();
  // 1. CONSULTA previa (solo lectura): existencia, receptor y fecha tal cual los tiene Digifact, y si ya está anulado
  let d; try { d = await c.consultarDte(aut); } catch (x) { return nada("no se pudo consultar el DTE en Digifact", { error: x instanceof ErrorDigifact ? { tipo: x.tipo, estadoHttp: x.estadoHttp ?? null } : { tipo: "inesperado" } }); }
  if (!d.encontrado) return nada("Digifact no encontró ese DTE");
  if (d.autorizacion.toUpperCase() !== aut.toUpperCase()) return nada("la consulta devolvió otra autorización");
  let anulado = d.anulado;
  if (anulado === null) {   // la consulta no trae estatus: el reporte de acuses sí (por día de emisión y los dos siguientes)
    const dia = fechaParaAnular(d.fechaEmision)?.slice(0, 10);
    if (dia) { const fin = new Date(Date.parse(dia + "T12:00:00Z") + 2 * 86_400_000).toISOString().slice(0, 10);
      try { const f = (await c.reporteAcuses(dia, { hasta: fin })).find((x) => x.autorizacion.toUpperCase() === aut.toUpperCase()); if (f && typeof f.anulado === "boolean") anulado = f.anulado; } catch { /* sin certeza */ } }
  }
  if (anulado === null) return nada("no se pudo comprobar en Digifact si el DTE ya está anulado (se evita anular dos veces)");
  if (anulado === true) return { salida: { prueba: "anular-test", ok: true, resultado: "ya_anulado", noSeEnvioNada: true }, codigoSalida: 0 };
  const fecha = fechaParaAnular(d.fechaEmision); if (!fecha) return nada("la fecha de emisión que informa Digifact no tiene un formato reconocible");
  const receptor = d.nitComprador.trim().toUpperCase(); if (!/^(CF|\d{1,13}|\d{1,11}K)$/.test(receptor)) return nada("el receptor que informa Digifact no tiene un formato admitido por la anulación");
  if (e.ahora) {   // plazo: por la fecha de EMISIÓN que informa Digifact, en hora de Guatemala; antes de la única llamada
    const pz = evaluarPlazoAnulacion({ fechaEmision: fecha, receptorId: receptor, tipoDte: d.tipoDte || undefined, ahora: e.ahora, parametros: e.parametrosPlazo });
    if (pz.estado !== "vigente" && pz.aplicar) return nada(pz.mensaje, { codigo: (pz.codigo ?? "ANULACION_FUERA_DE_PLAZO").toLowerCase(), venceDia: pz.venceDia });
  }
  // 2. UNA anulación, sin reintentos
  let r; try { r = await c.anular({ autorizacion: aut, nitReceptor: receptor, fechaEmision: fecha, motivo, confirmacion: "ANULAR" }); }
  catch (x) { return { salida: { prueba: "anular-test", ok: false, resultado: "no_se_proceso", noSeProceso: true, error: x instanceof ErrorDigifact ? { tipo: x.tipo, estadoHttp: x.estadoHttp ?? null } : { tipo: "inesperado" } }, codigoSalida: 1 }; }
  const posterior = async (): Promise<Record<string, unknown>> => { try { const p = await c.consultarDte(aut); return p.encontrado ? { anulado: p.anulado } : { anulado: null, encontrado: false }; } catch { return { anulado: null, consulta: "fallida" }; } };
  if (r.tipo === "anulado") return { salida: { prueba: "anular-test", ok: true, resultado: "anulado", codigo: String(r.crudoSaneado.Codigo ?? ""), mensaje: redactar(r.crudoSaneado.Mensaje), consultaPosterior: await posterior() }, codigoSalida: 0 };
  if (r.tipo === "rechazado_confirmado") return { salida: { prueba: "anular-test", ok: false, resultado: "rechazado", codigo: redactar(r.codigo), mensaje: redactar(r.mensaje) }, codigoSalida: 1 };
  return { salida: { prueba: "anular-test", ok: false, resultado: "desconocido", motivo: r.motivo, noSeReenvio: true, consultaPosterior: await posterior() }, codigoSalida: 1 };
}
