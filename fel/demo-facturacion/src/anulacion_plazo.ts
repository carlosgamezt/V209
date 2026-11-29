// PLAZO DE ANULACIÓN en el servidor de la demostración: lee los parámetros de la CONFIGURACIÓN DE PLATAFORMA (tabla `plataforma_parametros`, solo con el servidor; nunca desde el navegador) y calcula el plazo del documento simulado.
// La regla vive en proveedores/src/plazo_anulacion.ts (una sola implementación); el informe de fuentes y certeza, en docs/anulacion-normativa-sat.md. El plazo del documento simulado se calcula en api_practico.ts.
// Sin las claves en la base (la propuesta docs/migracion-plazo-anulacion NO está aplicada) se usan los valores de omisión, que son CONSERVADORES y aplican el plazo.
import type { BdDemo } from "./bd.ts";
import type { ModoVencimientoIva, ParametrosPlazoAnulacion } from "../../proveedores/src/plazo_anulacion.ts";

/** Claves de `plataforma_parametros` (numéricas) que gobiernan el plazo. 1/0 = sí/no. */
export const CLAVES_PLAZO_ANULACION = ["anulacion_plazo_aplicar", "anulacion_iva_modo", "anulacion_margen_dias", "anulacion_margen_seg", "anulacion_cf_dias"] as const;
/** Misma forma que la consulta de parámetros de la demostración (tabla de catálogo de la plataforma). */
export const SQL_PARAMETROS_PLAZO = "select clave, valor::text as valor from public.plataforma_parametros where clave = any($1::text[]) order by clave";
/** Feriados (AAAA-MM-DD, separados por coma) que no cuentan como día hábil. Variable del SERVIDOR; vacía = no se conoce ningún feriado. */
export const VARIABLE_FERIADOS = "FEL_ANULACION_FERIADOS";
/** Valor numérico de `anulacion_iva_modo`. */
const MODOS: Record<string, ModoVencimientoIva> = { "0": "fin_mes_emision", "1": "ultimo_dia_habil", "2": "ultimo_dia_calendario" };
export type Env = (k: string) => string | undefined;
const envDeno: Env = (k) => { try { return Deno.env.get(k); } catch { return undefined; } };

/** Filas de `plataforma_parametros` → parámetros del plazo. Un valor que no se entiende se entrega TAL CUAL para que la validación lo rechace y avise (nunca se interpreta «a la buena»). */
export function parametrosDeFilas(filas: readonly { clave: string; valor: string }[]): Partial<ParametrosPlazoAnulacion> {
  const v = new Map(filas.map((f) => [f.clave, f.valor.trim()])), o: Record<string, unknown> = {};
  const entero = (s: string): number | string => (/^\d+(\.0+)?$/.test(s) ? Number(s) : s);
  if (v.has("anulacion_plazo_aplicar")) o.aplicar = v.get("anulacion_plazo_aplicar") === "1" ? true : v.get("anulacion_plazo_aplicar") === "0" ? false : v.get("anulacion_plazo_aplicar");
  if (v.has("anulacion_iva_modo")) { const m = String(entero(v.get("anulacion_iva_modo")!)); o.modoIva = MODOS[m] ?? v.get("anulacion_iva_modo"); }
  if (v.has("anulacion_margen_dias")) o.margenDias = entero(v.get("anulacion_margen_dias")!);
  if (v.has("anulacion_margen_seg")) o.margenSegundos = entero(v.get("anulacion_margen_seg")!);
  if (v.has("anulacion_cf_dias")) o.cfDiasDespues = entero(v.get("anulacion_cf_dias")!);
  return o as Partial<ParametrosPlazoAnulacion>;
}

/** Feriados de la variable de entorno; si alguno no es una fecha, se entrega la lista tal cual y la validación la ignora con aviso. */
export function feriadosDeEntorno(env: Env): { feriados?: string[] } {
  const crudo = (env(VARIABLE_FERIADOS) ?? "").trim(); if (!crudo) return {};
  return { feriados: crudo.split(/[\s,;]+/).filter(Boolean) };
}

/** Parámetros del plazo vigentes AHORA (se leen en cada petición: un cambio rige de inmediato). Si la base no los tiene o no se pueden leer, valores de omisión (el plazo se aplica de todos modos). */
export async function leerParametrosPlazo(bd: Pick<BdDemo, "filas">, env: Env = envDeno): Promise<Partial<ParametrosPlazoAnulacion>> {
  let de: Partial<ParametrosPlazoAnulacion> = {};
  try { de = parametrosDeFilas(await bd.filas<{ clave: string; valor: string }>(SQL_PARAMETROS_PLAZO, [[...CLAVES_PLAZO_ANULACION]])); } catch { /* base sin la tabla/permiso: omisión */ }
  return { ...de, ...feriadosDeEntorno(env) };
}
