// «Enviar por correo» DESPUÉS de emitir: ventana compacta (Minimal Pro) para una factura YA certificada. Nunca recertifica: el servidor usa el mismo documento (UUID, serie, número y fecha) y pide a Digifact el envío POSTERIOR por el
// puerto declarado por el proveedor (ruta `correo-posterior`, ya existente, con permisos, formato, consentimiento TEST, anti-duplicados, límites y auditoría). Si el proveedor aún no declara esa capacidad, la ventana lo dice con el
// texto exacto del servidor y NO envía nada ni simula un éxito. Digifact solo confirma que la solicitud se hizo: nunca «entregado».
import { h, boton, campo, insignia, mensajeError, modal, toast } from "/app/js/ui.js";
import { api } from "./api.js";
import { controlConsentimiento } from "./consentimiento.js";

const RE_CORREO = /^[^\s@<>,;'"()\[\]\\]{1,40}@[A-Za-z0-9.-]{1,40}\.[A-Za-z]{2,10}$/;
const ESTADO = { solicitado: ["Solicitado a Digifact", "azul"], fallido: ["Falló (puedes reintentar)", "ambar"], rechazado: ["Rechazado por Digifact", "rojo"] };
const MOTIVO = { http_503: "Digifact no respondió a tiempo.", tiempo_agotado: "Digifact no respondió a tiempo.", red: "No hubo conexión con Digifact.", direccion_invalida: "Digifact no aceptó la dirección." };
const cuando = (iso) => { const f = new Date(iso); return Number.isNaN(f.getTime()) ? "—" : f.toLocaleString("es-GT", { timeZone: "America/Guatemala", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }); };

/** ¿Puede esta persona ver la acción? (el servidor decide igual al enviar) */
export const puedeEnviarPorCorreo = (ctx) => ctx.tiene("correos.enviar") || ctx.tiene("correos.reenviar");

/** @param ctx permisos de la sesión  @param docId id del documento certificado  @param etiqueta texto corto de la factura («Serie 0AB12CD · No. 1234567»)  @param alCambiar se llama tras una solicitud para que la pantalla de fondo refresque su estado */
export function abrirReenvioCorreo({ ctx, docId, etiqueta = "", alCambiar }) {
  let cs = null, est = null, registrado = "", ocupado = false, mensaje = null, confirmarReenvio = null, destinatario = "";
  const cuerpo = h("div", { class: "reenvio", id: "correo-reenvio" });
  const enTest = () => (est?.correoDigifact ?? {}).ambiente !== "PRODUCCION";
  const cons = controlConsentimiento({ alCambiar: () => pintarConsentimiento() });
  const consEl = h("div", { id: "reenvio-consentimiento" });
  const valido = (v) => v.trim().length <= 50 && RE_CORREO.test(v.trim());
  const m = modal({ titulo: "Enviar por correo", ancho: "sm", contenido: cuerpo, pie: [boton("Cerrar", { tipo: "sec", id: "reenvio-cerrar", onclick: () => m.cerrar() })] });

  function pintarConsentimiento() {
    const v = destinatario.trim(), caja = enTest() && valido(v) ? cons.cajaPara(v) : null;
    consEl.replaceChildren(...(caja ? [caja] : []));
    const b = document.getElementById("correo-posterior-enviar"); if (b) b.disabled = ocupado || (enTest() && valido(v) && cons.estadoDe(v) === "requerido");
  }

  async function cargar() {
    cuerpo.replaceChildren(h("p", { class: "mut", role: "status" }, "Consultando el estado del envío…"));
    try {
      [est, cs] = await Promise.all([api.digifactEstado(), api.correoDeDigifact(docId).catch(() => null)]);   // sin Digifact habilitado no hay estado del documento: la ventana lo explica en vez de fallar
      if (ctx.tiene("fiscal.certificar")) { try { registrado = (await api.destinatarioDigifact(docId))?.correo ?? ""; } catch { registrado = ""; } }
      if (!destinatario) destinatario = registrado;
    } catch (e) { cuerpo.replaceChildren(h("p", { class: "err", role: "alert" }, mensajeError(e))); return; }
    pintar();
  }

  async function enviar(extra = {}) {
    const v = destinatario.trim();
    if (ocupado) return;
    if (!valido(v)) { mensaje = { tono: "err", texto: "Escribe un correo válido (hasta 50 caracteres)." }; return pintar(); }
    ocupado = true; confirmarReenvio = null; mensaje = { tono: "mut", texto: "Solicitando el envío a Digifact…" }; pintar();
    try {
      if (enTest() && !(await cons.asegurar(v))) { ocupado = false; mensaje = null; pintarConsentimiento(); return pintar(); }   // la confirmación va ANTES de pedir nada a Digifact
      const r = await api.enviarCorreoPosterior(docId, { destinatario: v, ...extra });
      mensaje = { tono: "ok", texto: r?.reenvio ? "Reenvío solicitado a Digifact. Digifact no confirma la entrega: revisa el buzón." : r?.correccion ? "Envío solicitado a Digifact a otro destinatario. Digifact no confirma la entrega: revisa el buzón." : "Envío solicitado a Digifact. Digifact no confirma la entrega: revisa el buzón." };
      toast(r?.reenvio ? "Reenvío solicitado a Digifact" : r?.correccion ? "Envío solicitado a Digifact (otro destinatario)" : "Envío solicitado a Digifact");
      try { cs = await api.correoDeDigifact(docId); } catch { /* el resultado ya se informó */ }
      try { alCambiar?.(); } catch { /* la pantalla de fondo se refresca sola */ }
    } catch (e) {
      if (e?.codigo === "consentimiento_requerido") { cons.marcarRequerido(v, e.detalle?.consentimiento); mensaje = null; }
      else if (e?.codigo === "ya_solicitado") { confirmarReenvio = v; mensaje = null; }
      else { mensaje = { tono: "err", texto: mensajeError(e) }; try { cs = await api.correoDeDigifact(docId); } catch { /* el error ya se informó */ } }   // fallo o rechazo: el último estado (con su motivo) se ve en la ventana
    } finally { ocupado = false; pintar(); }
  }

  function pintar() {
    const sinDigifact = est?.habilitado === false, disp = !sinDigifact && est?.correoPosterior?.disponible === true, p = cs?.posterior ?? null, previo = p?.destinatario || cs?.destinatario || "";
    const partes = [];
    if (etiqueta) partes.push(h("p", { class: "mut reenvio-doc" }, etiqueta));
    if (p) partes.push(h("div", { class: "reenvio-ultimo", id: "reenvio-ultimo", "data-estado": p.estado },
      h("div", { class: "celda-tags" }, insignia(ESTADO[p.estado]?.[0] ?? p.estado, ESTADO[p.estado]?.[1] ?? "gris")),
      h("small", { class: "mut" }, `${cuando(p.cuando)}${p.codigo ? ` · ${MOTIVO[p.codigo] ?? "El proveedor no pudo completar la solicitud."}` : ""}`)));
    else if (cs?.solicitado) partes.push(h("p", { class: "mut", id: "reenvio-ultimo" }, `Al certificar se pidió el envío · ${cuando(cs.cuando)}.`));
    if (previo) partes.push(h("p", { class: "mut", id: "reenvio-anterior" }, `Destinatario anterior: ${previo}`));
    if (!disp) {
      partes.push(h("p", { class: "reenvio-pendiente", id: "reenvio-limite", role: "status" }, sinDigifact ? "Digifact TEST no está habilitado en este servidor: no se puede enviar por correo." : (est?.correoPosterior?.mensaje ?? "Envío posterior pendiente de habilitar con Digifact")),
        h("small", { class: "mut" }, "No se envió nada ni se vuelve a certificar la factura."));
    } else if (!puedeEnviarPorCorreo(ctx)) {
      partes.push(h("p", { class: "mut", id: "reenvio-limite" }, "Tu rol no puede enviar ni reenviar facturas por correo."));
    } else {
      const entrada = h("input", { type: "email", inputmode: "email", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: 50, id: "correo-posterior-destinatario", "aria-label": "Correo del destinatario", placeholder: "correo@ejemplo.com", value: destinatario });
      entrada.addEventListener("input", () => { destinatario = entrada.value; mensaje = null; confirmarReenvio = null; cons.programar(destinatario, enTest() && valido(destinatario)); pintarConsentimiento(); });
      entrada.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); enviar(); } });
      partes.push(campo(previo ? "Mantener o cambiar el correo" : "Correo del destinatario", entrada), consEl);
      if (mensaje) partes.push(h("p", { class: mensaje.tono === "err" ? "err" : mensaje.tono === "ok" ? "ok-msg" : "mut", id: "correo-posterior-nota", role: mensaje.tono === "err" ? "alert" : "status" }, mensaje.texto));
      if (confirmarReenvio) partes.push(h("div", { class: "reenvio-confirmar", id: "reenvio-confirmar", role: "group" },
        h("p", {}, "Ya se pidió el envío a esa dirección. ¿Enviarla otra vez? La factura no se vuelve a certificar."),
        h("div", { class: "acciones-fila" }, boton("Sí, reenviar", { tipo: "pri", id: "correo-reenviar-ok", disabled: ocupado, onclick: () => { const v = confirmarReenvio; destinatario = v; enviar({ reenvio: true, confirmacion: "REENVIAR" }); } }), boton("No", { tipo: "sec", id: "correo-reenviar-cancelar", onclick: () => { confirmarReenvio = null; pintar(); } }))));
      partes.push(h("div", { class: "acciones-fila" }, boton("Enviar", { tipo: "pri", id: "correo-posterior-enviar", disabled: ocupado, onclick: () => enviar() })));
      partes.push(h("small", { class: "mut" }, "Se envían el PDF y el XML de esta misma factura. Digifact no confirma la entrega."));
    }
    cuerpo.replaceChildren(...partes);
    if (disp) { pintarConsentimiento(); const e = document.getElementById("correo-posterior-destinatario"); if (e && !e.value && destinatario) e.value = destinatario; if (e && !ocupado && !confirmarReenvio && !mensaje) e.focus({ preventScroll: true }); }
  }

  cargar();
  return m;
}
