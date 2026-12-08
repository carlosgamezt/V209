// Arma el servicio de Digifact TEST a partir de variables de entorno del SERVIDOR. Sin ellas el servicio NO existe (las rutas responden «no habilitado»).
// Falla cerrado: cualquier variable ausente o incoherente deja Digifact deshabilitado y lo explica SIN mostrar valores.
//   FEL_DIGIFACT_TEST=habilitado            interruptor general (producción no existe: el cliente la bloquea)
//   FEL_DIGIFACT_TEST_EMPRESA=<uuid>        la ÚNICA empresa de NEXA que usa estas credenciales de TEST (las credenciales son de un NIT: nunca se comparten entre empresas)
//   DIGIFACT_TEST_USERNAME / _PASSWORD / _NIT   credenciales de TEST (secretos del entorno; nunca se guardan en el servicio)
//   FEL_DIGIFACT_TEST_EMISOR=<json>         datos del emisor leídos de un DTE aceptado por SAT (paso «datos-emisor»); no son secretos
//   FEL_DIGIFACT_TEST_HUELLA=<16 hex>       huella de esos datos que una persona aprobó: si no coincide, no se habilita
//   FEL_DIGIFACT_AUTORIZA_REFERENCIA=<guid> autorización EXPRESA de UNA prueba: solo esa referencia se puede enviar (se retira al terminar)
//   FEL_DIGIFACT_ANULACION=test             ANULACIÓN contra Digifact TEST (apagada por omisión). SOLO el valor exacto «test», SOLO con FEL_DIGIFACT_TEST=habilitado, SOLO para la empresa de FEL_DIGIFACT_TEST_EMPRESA y el ambiente TEST
//                                           (producción no existe: el cliente la bloquea). Cualquier otro valor (incluidos «produccion», «habilitado», «si») la deja APAGADA. Además requiere un almacén de anulaciones persistente (migración 32).
//   FEL_ANULACION_FERIADOS=AAAA-MM-DD,…     (opcional) feriados que NO cuentan como día hábil al calcular el plazo de anulación (último día hábil del mes siguiente a la emisión). Vacía = no se conoce ningún feriado. El resto de los parámetros del plazo
//                                           (aplicar, modo del IVA, márgenes, días del Consumidor Final) viene de `plataforma_parametros`; ver docs/anulacion-normativa-sat.md y src/anulacion_plazo.ts.
//   FEL_DIGIFACT_AUTORIZA_REFERENCIA=CICLO-TEST  autoriza el CICLO de pruebas en TEST: cualquier documento de la empresa de demostración mientras esa publicación esté vigente (se retira publicando con Digifact apagado)
import { crearDigifactGt, PRODUCCION_AUTORIZADA } from "../../proveedores/src/digifact_gt.ts";
import { huellaEmisor, type DatosEmisor } from "../../proveedores/src/datos_emisor.ts";
import type { EmisorGt } from "../../proveedores/src/nuc_gt.ts";
import { AUTORIZACION_CICLO, AlmacenGtMemoria, ServicioFelGt, type AlmacenAnulacionGt, type AlmacenGt, type ContextoFel } from "../../proveedores/src/felgt_servicio.ts";
import { AlmacenAnulacionPg } from "../../proveedores/src/almacen_anulacion_pg.ts";
import type { ParametrosPlazoAnulacion } from "../../proveedores/src/plazo_anulacion.ts";
import { feriadosDeEntorno, leerParametrosPlazo } from "./anulacion_plazo.ts";
import { AlmacenGtPg } from "../../proveedores/src/almacen_gt_pg.ts";
import type { BdDemo } from "./bd.ts";

export type Entorno = (k: string) => string | undefined;
export interface ResultadoEntorno { servicio?: ServicioFelGt; motivo: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function emisorDeDatos(e: DatosEmisor): EmisorGt {
  return { nit: String(Number(e.nit)), nombre: e.nombre, afiliacionIva: e.afiliacionIva as EmisorGt["afiliacionIva"], frases: e.frases,
    establecimiento: { codigo: Number(e.codigoEstablecimiento), ...(e.nombreComercial ? { nombre: e.nombreComercial } : {}), direccion: { direccion: e.direccion.direccion, codigoPostal: e.direccion.codigoPostal, municipio: e.direccion.municipio, departamento: e.direccion.departamento, pais: e.direccion.pais || "GT" } } };
}

type OpcionesEntorno = { almacen?: AlmacenGt; almacenAnulacion?: AlmacenAnulacionGt; /** solo pruebas: espera mínima de la conciliación de anulaciones */ esperaAnulacionMs?: number; /** parámetros del plazo de anulación (configuración de plataforma); sin esto solo rigen los de omisión y los feriados de FEL_ANULACION_FERIADOS */ parametrosPlazoAnulacion?: () => Promise<Partial<ParametrosPlazoAnulacion> | undefined>; auditar?: (evento: string, ctx: ContextoFel, detalle: Record<string, unknown>) => Promise<void> | void; fetchImpl?: typeof fetch; /** solo para pruebas: reloj del servicio (p. ej. para vencer una preparación sin esperar) */ ahora?: () => Date };

/** Nombres de las variables de cada ambiente. TEST conserva los de siempre; PRODUCCIÓN usa los suyos (nunca se comparten credenciales ni empresa entre ambientes). */
interface Variables { ambiente: "test" | "produccion"; nombre: string; interruptor: string; empresa: string; usuario: string; clave: string; nit: string; emisor: string; huella: string; autoriza: string; anulacion: [string, string] }
const VARIABLES_TEST: Variables = { ambiente: "test", nombre: "Digifact TEST", interruptor: "FEL_DIGIFACT_TEST", empresa: "FEL_DIGIFACT_TEST_EMPRESA", usuario: "DIGIFACT_TEST_USERNAME", clave: "DIGIFACT_TEST_PASSWORD", nit: "DIGIFACT_TEST_NIT",
  emisor: "FEL_DIGIFACT_TEST_EMISOR", huella: "FEL_DIGIFACT_TEST_HUELLA", autoriza: "FEL_DIGIFACT_AUTORIZA_REFERENCIA", anulacion: ["FEL_DIGIFACT_ANULACION", "test"] };
//   PRODUCCIÓN (despliegue propio, protegido; NUNCA en el mismo despliegue que TEST):
//   FEL_DIGIFACT_PRODUCCION=habilitado      interruptor general de producción (valor exacto)
//   FEL_DIGIFACT_PROD_EMPRESA=<uuid>        la ÚNICA empresa que usa estas credenciales (además la base exige empresas.emision_real_habilitada, autorizada por la plataforma: M-Z23)
//   DIGIFACT_PROD_USERNAME / _PASSWORD / _NIT   usuario de API de PRODUCCIÓN de ese emisor (lo crea Carlos en el portal de Digifact; solo como secretos)
//   FEL_DIGIFACT_PROD_EMISOR / _HUELLA      datos del emisor (del RTU) y la huella que una persona aprobó
//   FEL_DIGIFACT_PROD_AUTORIZA=<guid>|OPERACION   un solo documento autorizado (la primera factura real controlada) u operación normal de la empresa
//   FEL_DIGIFACT_PROD_ANULACION=habilitado  anulación en producción (apagada por omisión)
const VARIABLES_PRODUCCION: Variables = { ambiente: "produccion", nombre: "Digifact PRODUCCIÓN", interruptor: "FEL_DIGIFACT_PRODUCCION", empresa: "FEL_DIGIFACT_PROD_EMPRESA", usuario: "DIGIFACT_PROD_USERNAME", clave: "DIGIFACT_PROD_PASSWORD", nit: "DIGIFACT_PROD_NIT",
  emisor: "FEL_DIGIFACT_PROD_EMISOR", huella: "FEL_DIGIFACT_PROD_HUELLA", autoriza: "FEL_DIGIFACT_PROD_AUTORIZA", anulacion: ["FEL_DIGIFACT_PROD_ANULACION", "habilitado"] };
/** Valor de FEL_DIGIFACT_PROD_AUTORIZA para la operación normal de la empresa de producción (el motor lo trata como su autorización de ciclo: todos los documentos de ESA empresa). */
export const AUTORIZACION_OPERACION = "OPERACION";

export async function crearDigifactDesdeEntorno(env: Entorno, o: OpcionesEntorno = {}): Promise<ResultadoEntorno> {
  const test = env(VARIABLES_TEST.interruptor) === "habilitado", prod = env(VARIABLES_PRODUCCION.interruptor) === "habilitado";
  if (test && prod) return { motivo: "TEST y PRODUCCIÓN no pueden estar encendidos en el mismo despliegue: no se habilita ninguno." };   // falla cerrado: nunca se mezclan
  if (prod) {
    if (!o.almacen?.persistente) return { motivo: "Digifact PRODUCCIÓN exige un almacén persistente de operaciones: no se habilita." };
    return desdeEntorno(env, o, VARIABLES_PRODUCCION);
  }
  if (!test) return { motivo: "Digifact TEST no está habilitado (FEL_DIGIFACT_TEST)." };
  return desdeEntorno(env, o, VARIABLES_TEST);
}

/** Ambiente REAL de cada servicio armado aquí (lo fija la configuración del despliegue, nunca el navegador): la interfaz y el PDF dejan de rotular «PRUEBAS» solo con «produccion». */
export const ambienteDeServicio = new WeakMap<object, "test" | "produccion">();

async function desdeEntorno(env: Entorno, o: OpcionesEntorno, v: Variables): Promise<ResultadoEntorno> {
  const empresa = env(v.empresa) ?? ""; if (!UUID.test(empresa)) return { motivo: `Falta ${v.empresa} (UUID de la única empresa que usa las credenciales de ${v.nombre}).` };
  const usuario = env(v.usuario), nit = env(v.nit); if (!usuario || !env(v.clave) || !nit) return { motivo: `Faltan las credenciales de ${v.nombre} (usuario, contraseña o NIT).` };
  // el emisor llega como JSON o, desde el despliegue, como BASE64 del JSON (su domicilio puede traer comillas y barras que no deben pasar crudas por un archivo .env)
  let datos: DatosEmisor; try { const crudo = (env(v.emisor) ?? "").trim(); datos = JSON.parse(crudo.startsWith("{") ? crudo : new TextDecoder().decode(Uint8Array.from(atob(crudo), (c) => c.charCodeAt(0)))); } catch { return { motivo: `${v.emisor} no es un JSON válido (ni base64 de un JSON).` }; }
  if (!datos?.nombre || !datos.direccion || !Array.isArray(datos.frases)) return { motivo: `${v.emisor} no trae los datos del emisor.` };
  // FUENTE ÚNICA del NIT: la variable de credenciales. El NIT del emisor NO se duplica en el JSON (si el JSON trae «nit», se IGNORA). La huella aprobada incluye ese NIT: si no es el del emisor del que se
  // leyeron estos datos, la huella no coincide y no se habilita. Así el NIT de las credenciales y el del emisor no pueden divergir, y un NIT ajeno se rechaza igual que antes.
  // El NIT puede venir con o sin ceros a la izquierda (el usuario de Digifact lo exige de 12 dígitos; el DTE lo trae sin relleno): se prueba tal cual y sin ceros a la izquierda, y vale el que reproduce la huella aprobada. Es el MISMO NIT; ninguna otra variante se acepta.
  const aprobada = env(v.huella); let huella = "";
  for (const cand of [...new Set([nit.trim(), nit.trim().replace(/^0+(?=\d)/, "")])]) { const d = { ...datos, nit: cand }; const h = await huellaEmisor(d); if (h === aprobada) { datos = d; huella = h; break; } }
  if (!huella) return { motivo: "La huella aprobada de los datos del emisor no coincide con el NIT de las credenciales ni con el resto de los datos del emisor: no se habilita." };
  const anulacion = env(v.anulacion[0]) === v.anulacion[1];   // interruptor EXPLÍCITO y exacto; nada más lo enciende
  let cliente; try { cliente = crearDigifactGt({ ambiente: v.ambiente, nit, usuario, obtenerClave: () => env(v.clave) ?? "", fetchImpl: o.fetchImpl, ...(anulacion ? { permitirAnulacion: true } : {}), ...(v.ambiente === "produccion" ? { produccion: PRODUCCION_AUTORIZADA } : {}) }); } catch (e) { return { motivo: `No se pudo crear el cliente de Digifact: ${(e as Error).message}` }; }
  const emisor = { emisor: emisorDeDatos(datos), huella };
  const servicio = new ServicioFelGt({
    clienteDe: (e) => (e === empresa.toLowerCase() ? cliente : null), emisorDe: (e) => (e === empresa.toLowerCase() ? emisor : null),
    almacen: o.almacen ?? new AlmacenGtMemoria(),   // sin almacén persistente el servicio PREPARA y VALIDA, pero se niega a enviar nada real
    autorizaPrueba: () => { const a = env(v.autoriza) ?? "";
      if (v.ambiente === "produccion") return a === AUTORIZACION_OPERACION ? AUTORIZACION_CICLO : UUID.test(a) ? a.toLowerCase() : null;   // en producción el «ciclo» del motor = operación normal de ESA empresa
      return a === AUTORIZACION_CICLO ? a : UUID.test(a) ? a.toLowerCase() : null; },
    auditar: o.auditar, ...(o.ahora ? { ahora: o.ahora } : {}),
    ...(anulacion ? { anulacionHabilitada: (e: string) => e === empresa.toLowerCase(), ...(o.almacenAnulacion ? { almacenAnulacion: o.almacenAnulacion } : {}) } : {}), ...(o.esperaAnulacionMs !== undefined ? { esperaAnulacionMs: o.esperaAnulacionMs } : {}),
    parametrosPlazoAnulacion: async () => ({ ...(o.parametrosPlazoAnulacion ? await o.parametrosPlazoAnulacion() : {}), ...feriadosDeEntorno(env) }),   // el plazo de anulación se lee en CADA petición
  });
  ambienteDeServicio.set(servicio, v.ambiente);
  const sufijo = v.ambiente === "test" ? "anulación en TEST habilitada" : "anulación en PRODUCCIÓN habilitada";
  return { servicio, motivo: anulacion ? `${v.nombre} habilitado (${sufijo})` : `${v.nombre} habilitado` };
}

/** Digifact TEST para un servidor con base de datos (el local y la función de la nube lo usan igual): el almacén es PERSISTENTE solo si la base es PostgreSQL real y ya tiene la tabla de la migración 29;
 *  si no, el servicio prepara y valida pero se niega a enviar nada real. La auditoría va a la base, sin valores sensibles. Sin las variables FEL_DIGIFACT_*, el servicio no existe. */
export async function crearDigifactParaBd(env: Entorno, bd: BdDemo, fetchImpl?: typeof fetch, ahora?: () => Date): Promise<ResultadoEntorno & { almacenPersistente: boolean }> {
  const persistente = bd.tipo === "pg" && (await bd.filas<{ ok: boolean }>("select to_regclass('public.digifact_operaciones') is not null as ok"))[0]?.ok === true;
  const conAnulaciones = persistente && (await bd.filas<{ ok: boolean }>("select to_regclass('public.digifact_anulaciones') is not null as ok"))[0]?.ok === true;   // migración 32 aplicada
  const r = await crearDigifactDesdeEntorno(env, { almacen: persistente ? new AlmacenGtPg(bd.filas, bd.rpc) : undefined, almacenAnulacion: conAnulaciones ? new AlmacenAnulacionPg(bd.filas, bd.rpc) : undefined, fetchImpl, ahora, parametrosPlazoAnulacion: () => leerParametrosPlazo(bd, env),
    // «$5::text::jsonb»: con PostgreSQL REAL el parámetro de un «::jsonb» directo viaja como cadena JSON y la auditoría quedaba guardada como TEXTO (no como objeto); pasando por text se guarda el objeto
    auditar: async (evento, ctx, d) => { await bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: evento, p_entidad: "documento", p_entidad_id: String(d.documento ?? d.operacion ?? ""), p_datos: d }); } });
  return { ...r, almacenPersistente: persistente };
}
