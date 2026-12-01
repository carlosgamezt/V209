// Calentamiento de Digifact TEST (estado COMPARTIDO por la pantalla de inicio y la de factura): una sola solicitud en curso (se reutiliza, sin duplicados), con el mismo tope de frecuencia de siempre.
// Mediciones LIGERAS: solo milisegundos y etiquetas; sin datos personales, credenciales ni contenido fiscal.
import { api } from "./api.js";

const ACTIVIDAD_MS = 180000;   // sin actividad real (tocar, teclear, escribir) en los últimos 3 min NO se calienta de forma periódica: una pantalla abierta no basta; se suspende sola
const CLAVE = "nexa_cal_ts";   // marca compartida entre pestañas del mismo navegador (solo una hora, sin datos): evita invocaciones duplicadas
const REFRESCO_MS = 140000;   // misma cadencia que antes: no se aumenta la frecuencia
export const ESPERA_MAX_MS = 6000;   // tope de espera antes de certificar SOLO si hay un calentamiento pendiente o vencido
const est = { actividad: Date.now(), ultimoIntento: 0, ultimoOk: 0, enCurso: null, ultimo: null, enviadoEntrada: false };

const marca = (v) => { try { if (v === undefined) return Number(globalThis.localStorage?.getItem(CLAVE)) || 0; globalThis.localStorage?.setItem(CLAVE, String(v)); } catch { /* sin almacenamiento: solo cuenta esta pestaña */ } return 0; };
if (typeof document !== "undefined") {
  const act = () => { est.actividad = Date.now(); };
  for (const ev of ["pointerdown", "keydown", "input", "touchstart"]) document.addEventListener(ev, act, { capture: true, passive: true });
  document.addEventListener("fel-sesion-vencida", () => marca(0));
}
export const hayActividad = () => Date.now() - est.actividad < ACTIVIDAD_MS;
export const elegible = (dg, tiene) => !!dg && !!dg.habilitado && !!dg.certificacion && !!dg.empresaConCanal && !!dg.ciclo && dg.almacenamiento === "persistente" && !!tiene?.("fiscal.certificar");
const consulta = () => { try { return globalThis.localStorage?.getItem("nexa_calentar_consulta") !== "0"; } catch { return true; } };
export const enviarMedicion = (datos) => { try { api.digifactTelemetria(datos).catch(() => {}); } catch { /* la medición nunca bloquea */ } };

/** Lanza (o reutiliza) un calentamiento. `minimoMs`: no repite si el último intento es más reciente. Devuelve la promesa en curso o null. */
export function calentar(origen, minimoMs = REFRESCO_MS) {
  if (est.enCurso) return est.enCurso;
  if (origen === "periodico" && !hayActividad()) return null;   // bajo demanda: solo con actividad real de la persona
  est.ultimoIntento = Math.max(est.ultimoIntento, marca());   // otra pestaña pudo calentar hace poco
  if (Date.now() - est.ultimoIntento <= minimoMs) return null;
  const t0 = performance.now(); est.ultimoIntento = Date.now(); marca(est.ultimoIntento);
  const p = api.digifactCalentar(consulta()).then(() => true, () => false).then((ok) => {
    const dur = Math.round(performance.now() - t0);
    if (ok) est.ultimoOk = Date.now();
    est.ultimo = { origen, durMs: dur, ok, fin: performance.now() };
    if (origen === "entrada" && !est.enviadoEntrada) { est.enviadoEntrada = true; enviarMedicion({ evento: "calentamiento", origen, calDurMs: dur, calOk: ok, resultado: ok ? "ok" : "error" }); }
    est.enCurso = null; return ok;
  });
  est.enCurso = p; return p;
}

/** Al entrar al panel: solo empresas con Digifact habilitado y personas con permiso de facturación. `dg` ya viene cargado (se espera su lectura, así no se omite por carrera). */
export function iniciarAlEntrar(dgPromesa, tiene) { Promise.resolve(dgPromesa).then((dg) => { if (elegible(dg, tiene)) calentar("entrada", 150000); }).catch(() => {}); }

/** Antes de certificar: si hay calentamiento en curso o vencido, espera hasta `tope` ms (se continúa antes si termina). Devuelve datos para la medición. */
export async function asegurar(tope = ESPERA_MAX_MS) {
  const edad = est.ultimoOk ? Date.now() - est.ultimoOk : null, t0 = performance.now();
  const pendiente = est.enCurso ?? calentar("antes");
  if (!pendiente) return { resultado: "caliente", esperaMs: 0, terminoAntes: true, topeAlcanzado: false, tiempoDesdeOkMs: edad };
  let tiempo = false;
  await Promise.race([pendiente, new Promise((r) => setTimeout(() => { tiempo = true; r(); }, tope))]);
  return { resultado: tiempo ? "tiempo" : "terminado", esperaMs: Math.round(performance.now() - t0), terminoAntes: false, topeAlcanzado: tiempo, tiempoDesdeOkMs: edad };
}
export const ultimoCalentamiento = () => est.ultimo;
