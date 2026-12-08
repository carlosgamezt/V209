// Envío de la factura certificada por WhatsApp (Cloud API de Meta). El servidor decide TODO (permisos, estado, teléfonos autorizados, duplicados, límites): la pantalla solo pide y muestra.
// Sin sondeos: el estado se lee al abrir la factura y con «Actualizar»; Meta lo confirma por su webhook en el servidor.
import { h, boton, campo, insignia, poner, mensajeError } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";

const clave = (p) => `${p}-${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
const RE_TEL = /^[0-9+\s().-]{8,20}$/;
/** Estado del módulo: UNA lectura por sesión de la pantalla (se recuerda en memoria). */
let estadoP = null;
export const estadoWhatsApp = () => (estadoP ??= api.whatsappEstado().catch(() => ({ habilitado: false })));
export const legible = (t) => (/^502\d{8}$/.test(t) ? `+502 ${t.slice(3, 7)} ${t.slice(7)}` : `+${t}`);
const PASOS = [["aceptado", "Enviado a Meta"], ["enviado", "Enviado"], ["entregado", "Entregado"], ["leido", "Leído"]];
const ORDEN = { solicitado: 0, aceptado: 1, enviado: 2, entregado: 3, leido: 4 };
const TEXTO = {
  solicitado: ["En cola: preparando el PDF para WhatsApp…", "ambar"], aceptado: ["Meta recibió el mensaje.", "verde"], enviado: ["Enviado ✓", "verde"], entregado: ["Entregado ✓✓: ya está en el teléfono del cliente.", "verde"],
  leido: ["Leído ✓✓: el cliente abrió el mensaje.", "verde"], rechazado: ["No se envió", "rojo"], no_entregado: ["Meta no pudo entregarlo", "rojo"], fallido: ["Falló el envío (resultado incierto). Puedes intentar de nuevo.", "ambar"],
};
const MOTIVO = {
  no_tiene_whatsapp: "El número no tiene WhatsApp. Corrige el número y vuelve a enviar.", telefono_no_autorizado_en_prueba: "En pruebas, ese teléfono no está en la lista de Meta.", ventana_24h_cerrada: "Sin plantilla aprobada, el cliente debe escribir primero al número de la empresa.",
  plantilla_no_existe: "La plantilla de WhatsApp no existe o no está aprobada en Meta.", token_no_valido: "El token de Meta venció o no es válido: avisa al administrador.", pago_pendiente: "La cuenta de WhatsApp no tiene método de pago.", limite_de_tasa: "Meta pidió esperar un momento. Intenta de nuevo en unos minutos.",
};

/** Casilla «Enviar factura por WhatsApp» en Nueva factura. Solo aparece si el servidor ofrece el envío automático y la persona puede enviar. `extra()` va en la certificación. */
export function cajaWhatsAppFactura({ telefonoCliente }) {
  const s = { activo: false, texto: "", cli: "?", ofrece: false };
  const chk = h("input", { type: "checkbox", id: "wa-fac-chk", onchange: (e) => { s.activo = e.target.checked; pintar(); } });
  const entrada = h("input", { type: "tel", inputmode: "tel", autocomplete: "off", maxlength: 20, id: "wa-fac-telefono", placeholder: "5555 1234", "aria-label": "WhatsApp del cliente", oninput: (e) => { s.texto = e.target.value; nota(); } });
  const notaEl = h("small", { class: "campo-ayuda", id: "wa-fac-nota", role: "status" });
  const filaTel = h("div", { class: "wa-fac-tel", hidden: true }, h("span", { class: "wa-pre" }, "+502"), entrada);
  const caja = h("div", { class: "correo-fac wa-fac", id: "wa-fac", hidden: true }, h("label", { class: "chk-correo" }, chk, h("span", {}, "Enviar factura por WhatsApp")), filaTel, notaEl);
  const ok = () => RE_TEL.test(s.texto.trim());
  function nota() { notaEl.className = !s.activo || ok() ? "campo-ayuda" : "err"; notaEl.textContent = !s.activo ? "" : !s.texto.trim() ? "Escribe el WhatsApp del cliente (8 dígitos)." : ok() ? "El PDF le llega al cliente al certificar, desde el número de la empresa." : "Escribe un teléfono válido."; }
  function pintar() { filaTel.hidden = !s.activo; nota(); }
  estadoWhatsApp().then((e) => { s.ofrece = !!(e.habilitado && e.automatico && e.puedeEnviar); actualizar(); });
  function actualizar(cliId, aplica = true) {
    if (cliId !== undefined && s.cli !== cliId) { s.cli = cliId; s.texto = telefonoCliente(cliId) ?? ""; entrada.value = s.texto; s.activo = !!s.texto; chk.checked = s.activo; }   // jamás se conserva el teléfono de OTRO cliente; con teléfono guardado, marcada por omisión
    caja.hidden = !(s.ofrece && aplica); pintar();
  }
  return { nodo: caja, actualizar, valido: () => !s.activo || ok(), extra: () => (s.ofrece && s.activo && ok() && !caja.hidden ? { enviar_whatsapp: true, telefono: s.texto.trim() } : {}) };
}

/** Tarjeta «WhatsApp» de una factura certificada: estado del último envío, historial, enviar / reenviar. Oculta si el servidor no lo habilita. */
export function panelWhatsApp({ doc }) {
  if (doc.estado_fiscal !== "certificado") return null;
  const cuerpo = h("div", {}), raiz = h("div", { class: "card card-whatsapp", "data-panel": "whatsapp", hidden: true }, h("h2", { class: "card-t" }, icono("share"), " WhatsApp"), cuerpo);
  let est = null, envios = [], ocupado = false, aviso = "", intentos = 0;
  async function cargar() {
    est = await estadoWhatsApp(); if (!est.habilitado || !(est.puedeVer || est.puedeEnviar)) { raiz.hidden = true; return; }
    try { envios = est.puedeVer ? (await api.whatsapps(doc.id)).envios : []; } catch (e) { envios = []; aviso = mensajeError(e); }
    raiz.hidden = false; pintar();
    // el envío automático al certificar sale en segundo plano: si la factura se acaba de certificar y aún no aparece, se vuelve a mirar (máximo 3 veces)
    if (!envios.length && est.puedeVer && intentos < 3 && Date.now() - new Date(doc.certificacion_verificada_en ?? doc.actualizado_en ?? 0).getTime() < 180000) { intentos++; setTimeout(() => { if (raiz.isConnected) cargar(); }, 6000); }
  }
  function pintar() {
    const u = envios[0], n = u ? ORDEN[u.estado] ?? -1 : -1;
    const pasos = u ? h("ol", { class: "wa-pasos", "aria-label": "Avance del envío" }, ...PASOS.map(([k, t]) => h("li", { class: ORDEN[k] <= n ? "ok" : "" }, t))) : null;
    const [txt, tono] = u ? TEXTO[u.estado] ?? [u.estado, "gris"] : ["Esta factura no se ha enviado por WhatsApp.", "gris"];
    const motivo = u?.error_codigo ? MOTIVO[u.error_codigo] ?? "Motivo: " + u.error_codigo.replaceAll("_", " ") : "";
    const entrada = h("input", { type: "tel", inputmode: "tel", maxlength: 20, id: "wa-telefono", placeholder: "5555 1234", value: u ? legible(u.telefono) : "" });
    const avisoEl = h("p", { class: "correo-aviso", role: "status", "aria-live": "polite" }, aviso);
    const yaSalio = envios.some((e) => ["aceptado", "enviado", "entregado", "leido", "no_entregado", "rechazado"].includes(e.estado));
    const reenvio = yaSalio, puede = reenvio ? est.puedeReenviar : est.puedeEnviar;
    const btn = puede ? boton(reenvio ? "Reenviar por WhatsApp" : "Enviar por WhatsApp", { tipo: reenvio ? "sec" : "pri", id: "wa-enviar", disabled: ocupado, onclick: async () => {
      const t = entrada.value.trim(); if (!RE_TEL.test(t)) { avisoEl.textContent = "Escribe un teléfono válido (8 dígitos o con código de país)."; entrada.focus(); return; }
      ocupado = true; btn.disabled = true; avisoEl.textContent = "Enviando…";
      try { const r = await api.enviarWhatsApp(doc.id, { telefono: t, clave: clave("wa"), ...(reenvio ? { reenvio: true } : {}) }); aviso = r.repetido ? "Esa solicitud ya se había enviado." : ""; envios = (await api.whatsapps(doc.id)).envios; }
      catch (e) { aviso = mensajeError(e); } finally { ocupado = false; pintar(); }
    } }) : null;
    const actualizar = u ? boton("Actualizar", { tipo: "sec", id: "wa-actualizar", onclick: async () => { try { envios = (await api.whatsapps(doc.id)).envios; aviso = ""; } catch (e) { aviso = mensajeError(e); } pintar(); } }) : null;
    const hist = envios.length > 1 ? h("details", { class: "wa-hist" }, h("summary", {}, `Historial (${envios.length})`), h("ul", {}, ...envios.map((e) => h("li", {}, h("span", {}, `${legible(e.telefono)} · ${TEXTO[e.estado]?.[0].split(":")[0].replace(/\.$/, "") ?? e.estado}${e.origen === "reenvio" ? " · reenvío" : e.origen === "automatico" ? " · al certificar" : ""}`), h("span", { class: "mut" }, new Date(e.estado_en ?? e.resuelto_en ?? e.creado_en).toLocaleString("es-GT", { dateStyle: "short", timeStyle: "short" })))))) : null;
    poner(cuerpo, pasos, h("div", { class: "wa-estado" }, insignia(txt, tono)), motivo ? h("p", { class: "mut wa-motivo" }, motivo) : null,
      puede ? h("div", { class: "form" }, campo("WhatsApp del cliente", entrada), h("div", { class: "acciones-fila" }, btn, actualizar)) : actualizar, avisoEl, hist,
      est.ambiente === "PRUEBAS" ? h("small", { class: "mut" }, "Pruebas: solo se envía a los teléfonos autorizados; el PDF dice «sin valor fiscal».") : null);
  }
  void cargar();
  return raiz;
}
