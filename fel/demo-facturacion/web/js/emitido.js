// Pantalla posterior a la certificación: una tarjeta compacta con el resultado (total, serie, número, UUID, ambiente) y las acciones de entrega.
// Nada se simula: cada acción llama al servidor o al dispositivo; si no está disponible se muestra deshabilitada y se dice por qué.
import { formatoEmpresa } from "./formato_factura.js";
import { h, boton, quetzales, toast, mensajeError } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";
import { descargarArchivo } from "./descarga.js";
import { codigoBorrador } from "/app/js/formato.js";

// PRODUCCION: certificado por el despliegue de producción (el servidor lo informa en /api/digifact/estado → globalThis.__felAmbienteDigifact) o con canal de producción registrado.
export const ambienteDe = (doc) => (String(doc.autorizacion_sat ?? "").toUpperCase().startsWith("SIM-") || !doc.autorizacion_sat ? "SIMULADO" : doc.canal_ambiente === "produccion" || globalThis.__felAmbienteDigifact === "PRODUCCION" ? "PRODUCCION" : "TEST");

export function tarjetaEmitido({ ctx, doc, abrirPrevia, nueva, volver }) {
  if (doc.estado_fiscal !== "certificado") return null;
  const amb = ambienteDe(doc), esTest = amb === "TEST", esReal = amb === "PRODUCCION";
  const nombre = (f) => `${esReal ? "FACTURA-NEXA" : esTest ? "PRUEBA-TEST-NEXA" : "NO-FISCAL-DEMO"}${esReal && f === "carta" ? "" : `-${f.toUpperCase()}`}-${doc.serie ?? ""}-${doc.numero_fiscal ?? codigoBorrador(doc.numero_borrador)}.pdf`.replace(/[^A-Za-z0-9._-]/g, "_");
  const ruta = (f) => `/api/documentos/${doc.id}/pdf-demo?formato=${f}`;
  const aviso = h("p", { class: "mut emitido-aviso", role: "status", "aria-live": "polite" });
  const descargar = (f) => async () => { try { aviso.textContent = ""; await descargarArchivo(ruta(f), nombre(f)); } catch (e) { aviso.textContent = e.message; } };
  const puedeCompartir = typeof navigator.share === "function";
  const compartir = async () => {
    try {
      aviso.textContent = "";
      const r = await fetch(ruta("carta"), { headers: { "x-demo": "1" } }); if (!r.ok) throw new Error("No se pudo generar el PDF.");
      const archivo = new File([await r.blob()], nombre("carta"), { type: "application/pdf" });
      if (navigator.canShare?.({ files: [archivo] })) await navigator.share({ files: [archivo], title: nombre("carta") });
      else { aviso.textContent = "Este dispositivo no permite compartir archivos; usa «Descargar PDF»."; }
    } catch (e) { if (e?.name !== "AbortError") aviso.textContent = e.message || "No se pudo compartir."; }
  };
  const copiar = async () => { try { await navigator.clipboard.writeText(String(doc.autorizacion_sat)); toast("UUID copiado"); } catch { aviso.textContent = "No se pudo copiar; selecciona el UUID manualmente."; } };
  // correo: DECISIÓN OFICIAL — lo envía Digifact al certificar; el estado del envío se ve en el panel de Digifact del detalle. Aquí no hay botón de envío ni de reenvío.
  const dato = (et, v, clase = "") => h("div", { class: `em-dato ${clase}` }, h("span", { class: "mut" }, et), h("strong", { class: "mono" }, v ?? "—"));
  (globalThis.__felPanel ??= {}).emitido ??= performance.now();   // medición: instante en que se arma la tarjeta con PDF/XML
  return h("div", { class: "card card-emitido", "data-panel": "emitido" },
    h("div", { class: "em-cab" }, h("span", { class: "em-ok", "aria-hidden": "true" }, icono("circleCheck")), h("div", {}, h("h2", { class: "card-t" }, "Documento emitido"), h("span", { class: `tag ${esReal || esTest ? "tag-test" : "tag-sim"}`, "data-ambiente": amb, title: esReal ? "Certificado ante la SAT" : "Sin valor fiscal" }, esReal ? "Certificado · SAT" : esTest ? "TEST · sin valor fiscal" : "SIMULADO · sin valor fiscal"))),
    h("div", { class: "em-total" }, h("span", { class: "mut" }, "Total"), h("strong", { class: "num" }, quetzales(doc.total ?? doc.base_imponible))),
    h("div", { class: "em-datos" }, dato("Serie", doc.serie), dato("Número fiscal", doc.numero_fiscal)),
    h("div", { class: "em-uuid" }, h("span", { class: "mut" }, "UUID (autorización)"), h("div", { class: "em-uuid-fila" }, h("strong", { class: "mono", id: "emitido-uuid" }, doc.autorizacion_sat ?? "—"), h("button", { type: "button", class: "icon-btn", "aria-label": "Copiar UUID", title: "Copiar UUID", id: "emitido-copiar", onclick: copiar }, icono("copy")))),
    h("div", { class: "em-acciones" },
      boton("PDF de NEXA", { tipo: "sec", icon: "download", id: "emitido-pdf", title: "Representación generada por NEXA (carta). El PDF original está en el panel de Digifact.", onclick: async () => descargar((await formatoEmpresa()).papel || "carta")() }),
      boton("Imprimir", { tipo: "sec", icon: "printer", id: "emitido-imprimir", onclick: abrirPrevia }),
      boton("Ticket 80 mm", { tipo: "sec", icon: "receipt", id: "emitido-ticket", onclick: descargar("ticket") }),
      boton("Compartir", { tipo: "sec", icon: "share", id: "emitido-compartir", disabled: !puedeCompartir, title: puedeCompartir ? "" : "Este navegador no permite compartir", onclick: compartir }),
      ctx.tiene("borradores.crear") ? boton("Nueva factura", { icon: "plus", id: "emitido-nueva", onclick: nueva }) : null),
    (() => { const t = globalThis.__felTiempos; return t && t.doc === doc.id ? h("small", { class: "mut em-tiempos", id: "emitido-tiempos", title: "Medido en este dispositivo: tiempo total de certificar, lo que tardó Digifact y el resto (NEXA y la red)" }, `Certificado en ${(t.totalMs / 1000).toFixed(1)} s · Digifact ${(t.digifactMs / 1000).toFixed(1)} s · NEXA y red ${(t.nexaMs / 1000).toFixed(1)} s`) : null; })(),
    aviso,
    h("div", { class: "em-pie" }, h("button", { type: "button", class: "enlace-doc", id: "emitido-volver", onclick: volver }, "Volver a documentos")));
}
