// Confirmación COMPACTA del destinatario en TEST («consentimiento declarado»): aparece en el mismo lugar del correo (Nueva factura, panel de Digifact, bloque de correo de la factura emitida) cuando el servidor
// responde 409 «consentimiento_requerido». La persona que factura marca la casilla y pulsa «Confirmar y continuar»: se registra el consentimiento (30 días) y la operación continúa sola. Sin enlaces externos, sin administrador.
// En PRODUCCION esta pantalla no existe: el servidor nunca la pide.
import { h, boton, mensajeError } from "/app/js/ui.js";
import { api } from "./api.js";

/** @param datos lo que devolvió el servidor: { destinatario (enmascarado), motivo: nuevo|vencido|baja, texto, textoVersion, vigenciaDias }  @param destinatario la dirección que escribió la persona  @param alConfirmar continúa la operación */
export function cajaConsentimiento({ datos, destinatario, alConfirmar }) {
  const reactivar = datos?.motivo === "baja";
  const nota = reactivar ? "Este correo fue dado de baja: al confirmar se reactiva." : datos?.motivo === "vencido" ? "El consentimiento anterior venció." : null;
  const chk = h("input", { type: "checkbox", id: "consentimiento-chk" }), err = h("p", { class: "err", id: "consentimiento-error", role: "alert" });
  const btn = boton("Confirmar y continuar", { id: "consentimiento-confirmar", disabled: true, onclick: async () => {
    btn.disabled = true; err.textContent = "";
    try { const r = await api.consentirDestinatario(destinatario, reactivar); raiz.remove(); await alConfirmar?.(r); }
    catch (e) { err.textContent = mensajeError(e); btn.disabled = !chk.checked; }
  } });
  chk.addEventListener("change", () => { btn.disabled = !chk.checked; });
  const raiz = h("div", { class: "consentimiento", id: "consentimiento", role: "group", "aria-label": "Confirmación del destinatario de prueba", "data-motivo": datos?.motivo ?? "nuevo" },
    h("strong", { class: "consentimiento-dest" }, datos?.destinatario ?? ""), nota ? h("small", { class: "consentimiento-nota" }, nota) : null,
    h("label", { class: "chk-correo consentimiento-chk", for: "consentimiento-chk" }, chk, h("span", {}, h("b", {}, datos?.texto ?? "Este correo recibirá un documento de PRUEBA de Digifact, sin valor fiscal. Confirmo que su titular aceptó recibirlo."))),
    h("div", { class: "acciones-fila" }, btn), err);
  return raiz;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// CONTROL COMPARTIDO del consentimiento en el FORMULARIO (solo TEST): la pantalla sabe ANTES de certificar si el destinatario necesita confirmación.
//  · Al escribir el correo se consulta UNA vez (con espera de 400 ms tras dejar de escribir) y el resultado se guarda por destinatario durante la sesión: un consentimiento vigente se reutiliza solo, sin ventanas ni más consultas.
//  · Si hace falta confirmar, la caja aparece junto al campo y «Certificar» queda bloqueado con una explicación corta: nada se guarda ni se envía hasta confirmar.
//  · El servidor sigue siendo la autoridad (409 «consentimiento_requerido» ante cualquier carrera o consulta fallida): esta pantalla solo evita la sorpresa. En PRODUCCION no se consulta nada.
const cache = new Map();   // correo en minúsculas → { estado: "ok" | "requerido", datos, hasta }
const clave = (c) => String(c ?? "").trim().toLowerCase();
const vigente = (e) => !!e && Date.now() < e.hasta;
const TTL_OK_MS = 5 * 60 * 1000, TTL_REQUERIDO_MS = 15 * 1000;
export function controlConsentimiento({ alCambiar } = {}) {
  let temporizador = null, vigilado = "", consultando = false, caja = null;   // caja: { correo, el }
  const avisar = () => { try { alCambiar?.(); } catch { /* la pantalla se repinta sola */ } };
  const desdeRespuesta = (r) => (r.estado === "consentimiento_requerido" ? { estado: "requerido", datos: r.consentimiento, hasta: Date.now() + TTL_REQUERIDO_MS }
    : { estado: "ok", hasta: Date.now() + Math.min(TTL_OK_MS, Math.max(1000, Date.parse(r.vence_en ?? "") - Date.now() || TTL_OK_MS)) });
  async function consultar(correo) {   // sin espera; nunca lanza: ante un fallo devuelve null y el servidor decide al certificar
    const k = clave(correo), hit = cache.get(k); if (vigente(hit)) return hit;
    consultando = true;
    try { const e = desdeRespuesta(await api.estadoDestinatario(String(correo).trim())); cache.set(k, e); return e; }
    catch { return null; }
    finally { consultando = false; }
  }
  return {
    /** Programa la consulta del destinatario escrito (o la cancela si no aplica: producción, correo vacío o inválido). */
    programar(correo, aplica) {
      clearTimeout(temporizador); const k = clave(correo); vigilado = aplica ? k : "";
      if (!aplica || !k) { avisar(); return; }
      if (vigente(cache.get(k))) { avisar(); return; }
      temporizador = setTimeout(async () => { await consultar(correo); if (vigilado === k) avisar(); }, 400);
      avisar();
    },
    cancelar() { clearTimeout(temporizador); vigilado = ""; avisar(); },
    /** "ok" | "requerido" | "consultando" | "desconocido" para la dirección escrita. */
    estadoDe(correo) { const e = cache.get(clave(correo)); if (vigente(e)) return e.estado; return clave(correo) && clave(correo) === vigilado && (consultando || temporizador) ? "consultando" : "desconocido"; },
    datosDe(correo) { const e = cache.get(clave(correo)); return vigente(e) ? e.datos : undefined; },
    /** Antes de guardar o certificar: garantiza que se conoce el estado (una consulta rápida si aún no se tenía). true = se puede continuar. */
    async asegurar(correo) { clearTimeout(temporizador); const e = await consultar(correo); return !(e && e.estado === "requerido"); },
    /** Lo dijo el servidor (409): se guarda para que la caja aparezca igual. */
    marcarRequerido(correo, datos) { cache.set(clave(correo), { estado: "requerido", datos, hasta: Date.now() + TTL_REQUERIDO_MS }); avisar(); },
    marcarConfirmado(correo, r) { cache.set(clave(correo), desdeRespuesta({ estado: "permitido", vence_en: r?.vence_en })); avisar(); },
    /** La caja de confirmación para ESTE correo, creada una sola vez mientras siga requiriéndose (no pierde la casilla marcada al repintar). null si no hace falta. */
    cajaPara(correo) {
      const k = clave(correo), e = cache.get(k);
      if (!vigente(e) || e.estado !== "requerido") { caja = null; return null; }
      if (caja?.correo === k && caja.el.isConnected !== undefined) return caja.el;
      const el = cajaConsentimiento({ datos: e.datos, destinatario: String(correo).trim(), alConfirmar: (r) => { caja = null; this.marcarConfirmado(correo, r); } });
      caja = { correo: k, el }; return el;
    },
  };
}
