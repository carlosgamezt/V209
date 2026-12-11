// Vista previa del documento. Siempre marcada «SIMULADO - SIN VALOR FISCAL». Con un formulario abierto muestra lo escrito; con un documento certificado
// (simulado) muestra lo guardado, incluidos serie, número y autorización SIMULADOS (prefijo SIM). Estructura de la referencia aprobada (emisor con contacto,
// comprador, líneas, observaciones y totales).
import { formatoEmpresa } from "./formato_factura.js";
import { tAmb, enProduccion } from "./ambiente.js";
import { h, boton, modal, quetzales, fechaLarga } from "/app/js/ui.js";
import { descargarArchivo } from "./descarga.js";
import { calcular } from "/app/js/calculo.js";
import { codigoBorrador } from "/app/js/formato.js";
import { tipoPorCodigo } from "./tipos.js";
import { ivaDeTipo } from "./iva.js";
import { logotipoEmpresa } from "./logotipo.js";
import { api } from "./api.js";

/** El espacio de marca de la hoja: el logotipo de la empresa si lo tiene (se pide una sola vez y el navegador guarda la imagen por su hash); si no, la «N» de siempre. Decorativo: el nombre de la empresa va al lado. */
function logoMarca() {
  const caja = h("span", { class: "pp-logo", "aria-hidden": "true" }, "N");
  logotipoEmpresa().then((l) => { if (l?.existe && l.sha256) { caja.classList.add("pp-logo-img"); caja.replaceChildren(h("img", { src: api.logotipoUrl(l.sha256), alt: "", loading: "lazy", decoding: "async" })); } }).catch(() => {});
  return caja;
}

export function papel({ ctx, doc, f, calc, det, formato = "carta" }) {
  const est = ctx.estado, emp = est.empresa;
  let cliente, establecimiento, fecha, lineas, c, observaciones;
  if (f) {
    const cli = est.clientes.find((x) => x.id === f.cliente_id);
    cliente = f.nuevo ? { nombre: f.tipo === "CF" ? (f.nombre || "CONSUMIDOR FINAL") : f.nombre || "—", id: f.tipo === "CF" ? "CF" : f.numero || "—", direccion: "" }
      : cli ? { nombre: cli.nombre, id: cli.tipo_identificacion === "CF" ? "CF" : cli.numero_identificacion, direccion: cli.direccion ?? "", tipoId: cli.tipo_identificacion }
      : f.tipo === "CF" || String(f.numero ?? "").toUpperCase() === "CF" ? { nombre: "CONSUMIDOR FINAL", id: "CF", direccion: "", tipoId: "CF" } : null;
    if (cliente && f.nuevo) cliente.tipoId = f.tipo;
    establecimiento = est.establecimientos.find((x) => x.id === f.establecimiento_id); fecha = f.fecha; lineas = f.lineas; observaciones = f.observaciones;
    c = calc?.ok ? calc.r : null;
  } else {
    const d = det.documento, cli = est.clientes.find((x) => x.id === d.cliente_id);
    cliente = d.cliente_nombre ? { nombre: d.cliente_nombre, id: d.cliente_tipo === "CF" ? "CF" : d.cliente_numero, direccion: cli?.direccion ?? "", tipoId: d.cliente_tipo } : d.cliente_tipo === "CF" ? { nombre: "CONSUMIDOR FINAL", id: "CF", direccion: "", tipoId: "CF" } : null;
    establecimiento = est.establecimientos.find((x) => x.id === d.establecimiento_id); fecha = d.fecha_emision_prevista ? String(d.fecha_emision_prevista).slice(0, 10) : ""; observaciones = d.observaciones ?? "";
    lineas = det.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: String(l.cantidad), precio_unitario: String(l.precio_unitario), descuento_tipo: l.descuento_tipo, descuento_valor: String(l.descuento_valor) }));
    try { c = calcular(lineas); } catch { c = null; }
  }
  // tipo de documento: título (Factura por defecto), referencia de las notas y aviso del recibo
  const codTipo = f?.tipo_dte ?? doc.tipo_dte ?? "FACT", tp = tipoPorCodigo(ctx.tiposDoc, codTipo), tit = tp?.titulo ?? "Factura", distinto = codTipo !== "FACT";
  const ro = f ? (f.origen ? { serie: f.origen.serie, numero: f.origen.numero, fecha: f.origen.fecha_emision, tipo: f.origen.tipo ?? "FACT" } : null)
    : doc.referencia_origen ? { serie: doc.referencia_origen.serie, numero: doc.referencia_origen.numero, fecha: doc.referencia_origen.fecha_emision, tipo: doc.referencia_origen.tipo } : null;
  const motivoAj = f ? f.motivo_ajuste : doc.motivo_ajuste, tipoRec = f ? f.tipo_recibo : doc.tipo_recibo;
  const bloqueTipo = distinto ? h("div", { class: "pp-tipo-bloque", "data-tipo-doc": codTipo },
    ro ? h("div", { class: "pp-ref-origen" }, h("strong", {}, `${tit} · hace referencia a `), `${ro.tipo} serie ${ro.serie} · número ${ro.numero}${ro.fecha ? ` · ${ro.fecha}` : ""}`, motivoAj ? ` · Motivo: ${motivoAj}` : "") : null,
    codTipo === "RECI" ? h("div", { class: "pp-ref-origen" }, h("strong", {}, `Recibo${tipoRec ? " " + tipoRec : ""} · `), "este documento NO es una factura") : null,
    tp?.disponibilidad === "en_pruebas" ? h("div", { class: "pp-en-pruebas" }, (doc.autorizacion_sat && doc.estado_fiscal === "certificado") ? tAmb("Certificado en Digifact TEST (pruebas)", "Certificado · SAT") : tp.certificacion_test ? "EN PRUEBAS · certificable solo en Digifact TEST" : "EN PRUEBAS · no certificable todavía") : null) : null;
  const anu = doc.estado_fiscal === "anulado" ? "anulado" : doc.estado_fiscal === "anulacion_solicitada" ? "solicitada" : null;   // marca visible de anulación (hecho confirmado / pendiente de conciliar)
  const certificado = ["certificado", "anulacion_solicitada", "anulado"].includes(doc.estado_fiscal) && doc.autorizacion_sat;
  const textoAnu = anu === "anulado" ? "DOCUMENTO ANULADO" : "ANULACIÓN SOLICITADA · PENDIENTE";
  const bandaAnu = anu ? h("div", { class: `anu-banda anu-${anu}`, "data-anulacion": anu, role: "status" }, h("strong", {}, textoAnu), anu === "anulado" ? h("small", {}, "Definitivo · simulación") : h("small", {}, "Sin confirmar todavía")) : null;
  const selloAnu = anu ? h("div", { class: `sello-anu sello-${anu}`, "aria-hidden": "true" }, anu === "anulado" ? "ANULADO" : "ANULACIÓN PENDIENTE") : null;
  const referencia = doc.numero_borrador ? codigoBorrador(doc.numero_borrador) : "BR-????";
  const dato = (et, v) => h("div", { class: "pp-dato" }, h("span", {}, et), h("strong", {}, v));
  const sim = !certificado || String(doc.autorizacion_sat).toUpperCase().startsWith("SIM-");
  const esTest = certificado && !sim;   // certificado en el ambiente de PRUEBAS de Digifact: sigue sin valor fiscal
  const rotulo = enProduccion() ? (certificado && !sim ? "DOCUMENTO TRIBUTARIO ELECTRÓNICO" : "VISTA PREVIA · AÚN NO CERTIFICADA") : esTest ? "PRUEBA (TEST) · SIN VALOR FISCAL" : "SIMULADO - SIN VALOR FISCAL";
  const iva = c ? ivaDeTipo(c.lineas.map((x) => x.neto), codTipo) : null;   // IVA 12 % incluido en el precio (misma política que el documento enviado a Digifact)
  if (formato === "ticket" || formato === "ticket58") {   // ticket térmico de 80 o 58 mm: una sola columna, cada ítem en dos líneas (descripción / cantidad × precio y neto)
    const fila = (et, v, cls) => h("div", { class: `tk-fila${cls ? " " + cls : ""}` }, h("span", {}, et), h("strong", { class: "num" }, v));
    return h("div", { class: `papel papel-ticket${formato === "ticket58" ? " papel-ticket58" : ""}${anu ? " papel-" + anu : ""}`, "data-vista": "previa", "data-formato": formato }, bandaAnu, selloAnu,
      h("div", { class: "tk-banda" }, h("strong", {}, rotulo), h("small", {}, certificado ? (sim ? "Certificado en SIMULACIÓN" : tAmb("Certificado en PRUEBAS (TEST)", "Certificado · SAT")) + (anu === "anulado" ? " · ANULADO" : anu ? " · anulación pendiente" : "") : "Vista previa NO certificada")),
      h("strong", { class: "tk-razon" }, emp.nombre), h("small", {}, `NIT ${emp.nit}${enProduccion() ? "" : " (ficticio)"}`), h("small", {}, establecimiento?.direccion ?? emp.direccion ?? ""),
      h("div", { class: "tk-meta" }, h("strong", { class: "pp-ref" }, referencia), h("small", {}, fecha ? fechaLarga(fecha) : "—")), distinto ? h("strong", { class: "tk-tipo" }, tit.toUpperCase()) : null, bloqueTipo,
      certificado ? h("small", { class: "mono" }, `Serie ${doc.serie} · Número ${doc.numero_fiscal}`) : null, certificado ? h("small", { class: "mono" }, `${sim ? "Autorización simulada" : "Autorización (pruebas)"} ${doc.autorizacion_sat}`) : null,
      h("hr", {}), h("small", { class: "mut" }, "Receptor"), h("strong", {}, cliente ? cliente.nombre : "— sin receptor —"), cliente ? h("small", {}, cliente.id) : null, h("hr", {}),
      ...lineas.map((l, i) => h("div", { class: "tk-it" }, h("strong", {}, l.descripcion || "—"), h("div", { class: "tk-nn" }, h("span", {}, `${String(l.cantidad).replace(/\.?0+$/, "") || "0"} × ${l.precio_unitario ? quetzales(l.precio_unitario) : "—"}${l.descuento_tipo === "ninguno" ? "" : l.descuento_tipo === "porcentaje" ? ` · −${l.descuento_valor}%` : ` · −${quetzales(l.descuento_valor)}`}`), h("strong", { class: "num" }, c ? quetzales(c.lineas[i]?.neto) : "—")))),
      h("hr", {}), c ? [fila("Subtotal", quetzales(c.subtotal)), fila("Descuentos", quetzales(c.descuento_total)), ...(iva.sinIva ? [] : [fila(iva.exento ? "Monto exento" : "Base gravable", quetzales(iva.gravable)), fila(iva.exento ? "IVA (exento)" : "IVA 12 % (incluido)", quetzales(iva.iva))]), fila("TOTAL", quetzales(iva.total), "tk-base")] : h("p", { class: "mut" }, "Completa los importes."),
      iva?.exento ? h("small", { class: "mut" }, iva.exento) : null, h("small", { class: "mut" }, esTest ? tAmb("Importes de la factura certificada en TEST. NO tiene valor fiscal.", "Importes de la factura certificada.") : "IVA 12 % incluido en el precio (estimado). El importe definitivo lo fija el certificador. NO es una factura ni un DTE."), h("div", { class: "tk-banda tk-pie" }, h("strong", {}, enProduccion() ? (esTest ? "CERTIFICADO · SAT" : "AÚN NO CERTIFICADA") : "SIN VALOR FISCAL")));
  }
  if (enProduccion()) {   // producción: diseño «H · Corporativa» (Carlos, 8-dic-2026), el mismo del PDF certificado; sin logotipo si la empresa no tiene
    const conceptos = est.conceptos ?? [], bsDe = (l) => { const k = l.concepto_id ? conceptos.find((x) => x.id === l.concepto_id) : conceptos.find((x) => String(x.descripcion).trim().toLowerCase() === String(l.descripcion ?? "").trim().toLowerCase()); return k ? (k.tipo === "bien" ? "B" : "S") : "S"; };
    const comercial = emp.nombre_comercial || establecimiento?.nombre || emp.nombre, num = (v) => (v == null || v === "" ? "—" : quetzales(v).replace(/^Q\s?/, ""));
    const col = (rot, filas) => h("div", { class: "pc-col" }, h("small", {}, rot), ...filas.filter(Boolean).map(([t, neg]) => h(neg ? "strong" : "span", {}, t)));
    return h("div", { class: `papel papel-carta papel-corp${formato === "a4" ? " papel-a4" : formato === "mediacarta" ? " papel-mc" : ""}${anu ? " papel-" + anu : ""}`, "data-vista": "previa", "data-formato": formato, "data-diseno": "corporativa" },
      certificado && !sim ? null : h("div", { class: "marca-agua", "aria-hidden": "true" }, rotulo), selloAnu, bandaAnu,
      h("div", { class: "pc-cab" }, h("strong", { class: "pc-com" }, comercial),
        h("div", { class: "pc-tit" }, h("strong", {}, tit.toUpperCase()), h("span", {}, certificado ? `Serie ${doc.serie} · No. ${doc.numero_fiscal}` : `Borrador ${referencia} · aún no certificada`), h("small", {}, "Documento Tributario Electrónico"))),
      h("div", { class: "pc-barra", "aria-hidden": "true" }),
      h("div", { class: "pc-info" },
        col("Emisor", [[comercial, true], [emp.nombre], [`NIT ${emp.nit}`], [`Establecimiento ${establecimiento?.codigo_sat ?? "—"}${establecimiento?.direccion || emp.direccion ? ` · ${establecimiento?.direccion || emp.direccion}` : ""}`]]),
        col("Receptor", cliente ? [[cliente.nombre, true], [`${cliente.id === "CF" ? "NIT" : cliente.tipoId === "CUI" ? "CUI" : "NIT"} ${cliente.id}`], cliente.direccion ? [cliente.direccion] : null] : [["—"]]),
        col("Fechas y moneda", [[`Emisión ${fecha ? fecha.split("-").reverse().join("/") : "—"}`], certificado && doc.certificacion_verificada_en ? [`Certificación ${String(doc.certificacion_verificada_en).slice(0, 10).split("-").reverse().join("/")}`] : null, ["Moneda GTQ"]])),
      certificado ? h("div", { class: "pc-aut" }, h("small", {}, "Autorización"), h("strong", { class: "mono" }, doc.autorizacion_sat)) : null,
      bloqueTipo,
      h("div", { class: "papel-scroll" }, h("table", { class: "pc-tabla" }, h("thead", {}, h("tr", {}, ...[["Cant.", "der"], ["Descripción", ""], ["B/S", "cen"], ["P. unitario", "der"], ["Descuento", "der"], ["Total", "der"]].map(([t, k]) => h("th", { class: k }, t)))),
        h("tbody", {}, ...lineas.map((l, i) => h("tr", {}, h("td", { class: "der num" }, l.cantidad), h("td", {}, l.descripcion || "—"), h("td", { class: "cen" }, bsDe(l)), h("td", { class: "der num" }, num(l.precio_unitario)),
          h("td", { class: "der num" }, l.descuento_tipo === "ninguno" || !l.descuento_tipo ? "0.00" : l.descuento_tipo === "porcentaje" ? `${l.descuento_valor}%` : num(l.descuento_valor)), h("td", { class: "der num" }, c ? num(c.lineas[i]?.neto) : "—")))))),
      h("div", { class: "pc-pie" },
        h("div", { class: "pc-letras" }, iva?.exento ? [h("small", {}, "Frases"), h("span", {}, iva.exento)] : null, observaciones ? [h("small", {}, "Observaciones"), h("span", {}, observaciones)] : null),
        h("div", { class: "pc-tot" }, c ? [h("div", {}, h("span", {}, "Subtotal"), h("span", { class: "num" }, quetzales(c.subtotal))), h("div", {}, h("span", {}, "Descuentos"), h("span", { class: "num" }, quetzales(c.descuento_total))),
          ...(iva.sinIva || iva.exento ? [] : [h("div", {}, h("span", {}, "IVA 12 % (incluido)"), h("span", { class: "num" }, quetzales(iva.iva)))]), h("div", { class: "pc-total" }, h("strong", {}, "TOTAL"), h("strong", { class: "num" }, quetzales(iva.total)))] : h("p", { class: "mut" }, "Completa los importes para ver los totales."))),
      h("div", { class: "pc-cert" }, h("div", {}, h("strong", {}, certificado ? "Certificado por Digifact ante la SAT" : "Vista previa: aún no certificada"), h("small", {}, certificado ? "El PDF lleva el código QR del verificador de la SAT y los datos del certificador." : "Al certificar se agregan serie, número, autorización, certificador y el código QR de la SAT.")),
        h("span", { class: "pc-nexa" }, h("small", {}, "Procesado por"), h("img", { src: "/web/icons/logo-nexa-64.png", alt: "", width: 18, height: 18 }), h("strong", {}, "Nexa"), h("small", {}, "· ¿Te gusta esta factura? Pide Nexa para tu negocio ·"), h("b", {}, "Tel. 4226 5795"))));
  }
  return h("div", { class: `papel papel-carta${formato === "a4" ? " papel-a4" : formato === "mediacarta" ? " papel-mc" : ""}${anu ? " papel-" + anu : ""}`, "data-vista": "previa", "data-formato": formato },
    h("div", { class: "marca-agua", "aria-hidden": "true" }, rotulo), selloAnu, bandaAnu,
    h("div", { class: "papel-cab" },
      h("div", { class: "pp-emisor" }, logoMarca(),
        h("div", {}, h("strong", { class: "pp-razon" }, emp.nombre), dato("NIT", `${emp.nit}${enProduccion() ? "" : " (ficticio)"}`), ...[["Dirección", establecimiento?.direccion ?? emp.direccion], ["Teléfono", emp.telefono], ["Correo", emp.correo]].filter(([, v]) => v || !enProduccion()).map(([et, v]) => dato(et, v)),
          dato("Establecimiento", establecimiento ? `${establecimiento.codigo_sat} · ${establecimiento.nombre}` : "Sin establecimiento"))),
      h("div", { class: "papel-tipo" }, h("span", { class: "pp-tipo" }, anu === "anulado" ? `${tit} · ANULADA (simulación)` : anu ? `${tit} · anulación pendiente (simulación)` : certificado ? `${tit} · certificada en SIMULACIÓN` : `${tit} · vista previa NO certificada`),
        h("strong", { class: "pp-ref" }, referencia), h("small", {}, "Número interno de borrador"),
        dato("Fecha de emisión", fecha ? fechaLarga(fecha) : "—"), dato("Moneda", "GTQ – Quetzal"),
        certificado ? h("small", { class: "mono" }, `Serie ${doc.serie} · Número ${doc.numero_fiscal}`) : h("small", {}, "Sin serie, número ni autorización oficiales"),
        certificado ? h("small", { class: "mono" }, `Autorización ${doc.autorizacion_sat}`) : null)),
    bloqueTipo,
    h("div", { class: "pp-banda" }, "Datos del comprador"),
    h("div", { class: "papel-rec" }, cliente ? [dato(["NIT", "CF"].includes(cliente.tipoId) || cliente.id === "CF" ? "NIT" : cliente.tipoId === "CUI" ? "CUI" : "Identificación", cliente.id), dato("Nombre / Razón social", cliente.nombre), cliente.id === "CF" && !cliente.direccion ? null : dato("Dirección", cliente.direccion || "—")] : h("p", { class: "mut" }, "— sin receptor —")),
    h("div", { class: "papel-scroll" }, h("table", { class: "papel-tabla" }, h("thead", {}, h("tr", {}, ...["No.", "Descripción", "Cantidad", "Precio unitario (Q)", "Descuento", "Total (Q)"].map((t, i) => h("th", { class: i > 1 ? "der" : "" }, t)))),
      h("tbody", {}, ...lineas.map((l, i) => h("tr", {}, h("td", {}, String(i + 1)), h("td", {}, l.descripcion || "—"), h("td", { class: "der num" }, l.cantidad), h("td", { class: "der num" }, l.precio_unitario ? quetzales(l.precio_unitario) : "—"),
        h("td", { class: "der num" }, l.descuento_tipo === "ninguno" ? "—" : l.descuento_tipo === "porcentaje" ? `${l.descuento_valor}%` : quetzales(l.descuento_valor)), h("td", { class: "der num" }, c ? quetzales(c.lineas[i]?.neto) : "—")))))),
    h("div", { class: "pp-pie" },
      h("div", { class: "pp-obs" }, h("strong", {}, "Observaciones:"), h("p", {}, observaciones || "—")),
      h("div", { class: "papel-tot" }, c ? [h("div", {}, h("span", {}, "Subtotal"), h("strong", { class: "num" }, quetzales(c.subtotal))), h("div", {}, h("span", {}, "Descuentos"), h("strong", { class: "num" }, quetzales(c.descuento_total))), ...(iva.sinIva ? [] : [h("div", {}, h("span", {}, iva.exento ? "Monto exento" : "Base gravable"), h("strong", { class: "num" }, quetzales(iva.gravable))), h("div", {}, h("span", {}, iva.exento ? "IVA (exento)" : "IVA 12 % (incluido en el precio)"), h("strong", { class: "num" }, quetzales(iva.iva)))]), h("div", { class: "papel-base" }, h("span", {}, "TOTAL"), h("strong", { class: "num" }, quetzales(iva.total)))] : h("p", { class: "mut" }, "Completa los importes para ver los totales."),
        c && iva.exento ? h("p", { class: "mut" }, h("strong", {}, iva.exento)) : null, c && !iva?.exento ? h("p", { class: "mut" }, esTest ? "Importes de la factura certificada en el ambiente de PRUEBAS de Digifact." : "IVA 12 % incluido en el precio (estimado para régimen general). El importe definitivo lo fija el certificador.") : null)),
    h("p", { class: "papel-pie" }, esTest ? tAmb("Documento de PRUEBA certificado en el ambiente TEST de Digifact. No es una factura real, no fue enviado a SAT y no tiene validez fiscal.", "Documento tributario electrónico certificado por Digifact ante la SAT.") : tAmb("Documento de demostración. No es una factura, no fue enviado a SAT ni a ningún certificador y no tiene validez fiscal.", "Vista previa: este documento aún no está certificado.")));
}

// El ticket es de ancho fijo (80 o 58 mm) y ALTO VARIABLE: los navegadores no admiten «size: 80mm auto», así que justo antes de imprimir se inserta (por CSSOM) una regla @page con el alto real del contenido.
let reglaPagina = null;
export function ajustarPagina() {
  const papel = document.querySelector(".previa-modal .papel"), css = [...document.styleSheets].find((s) => (s.href ?? "").endsWith("/web/css/demo.css")); if (!papel || !css) return;
  if (reglaPagina !== null) { try { css.deleteRule(reglaPagina); } catch { /* ya no existe */ } reglaPagina = null; }
  const fm = papel.dataset.formato; if (fm === "ticket" || fm === "ticket58") { const mm = Math.ceil((papel.offsetHeight * 1.05 * 25.4) / 96) + 10; try { reglaPagina = css.insertRule(`@page ${fm}{size:${fm === "ticket58" ? 58 : 80}mm ${mm}mm;margin:3mm}`, css.cssRules.length); } catch { /* queda el respaldo del CSS */ } }
}
window.addEventListener("beforeprint", ajustarPagina);   // también cuando se imprime con Ctrl+P / el menú del navegador

/**
 * Vista previa limpia con impresión: elige HOJA CARTA, MEDIA CARTA, A4, TICKET 80 mm o TICKET 58 mm; «Imprimir» usa el navegador (PC y móvil) con el tamaño de página del formato elegido;
 * «PDF» y «Compartir» usan el PDF del servidor (solo con el documento guardado y sin cambios pendientes, para que el PDF coincida con lo que se ve).
 */
export function vistaPrevia(args) {
  const guardado = !!args.doc?.id && !args.sucio;
  let formato = "carta";
  const cont = h("div", { class: "previa-cont" }), aviso = h("p", { class: "mut previa-nota", role: "status" });
  const pintar = () => { cont.replaceChildren(papel({ ...args, formato })); aviso.textContent = guardado ? "" : "Guarda el borrador para generar el PDF; mientras tanto puedes imprimir esta vista."; };
  const opcion = (v, et) => h("label", { class: "seg-op" }, h("input", { type: "radio", name: "formato-impresion", value: v, checked: v === formato, onchange: () => { formato = v; pintar(); } }), h("span", {}, et));
  const selector = h("div", { class: "seg", role: "radiogroup", "aria-label": "Formato de impresión" }, opcion("carta", "Carta"), opcion("mediacarta", "Media carta"), opcion("a4", "A4"), opcion("ticket", "Ticket 80 mm"), opcion("ticket58", "Ticket 58 mm"));
  const nombre = () => enProduccion() && args.doc.estado_fiscal === "certificado" && args.doc.serie ? `FACTURA-NEXA-${args.doc.serie}-${args.doc.numero_fiscal}${formato === "carta" ? "" : `-${formato.toUpperCase()}`}.pdf`.replace(/[^A-Za-z0-9._-]/g, "_") : `${enProduccion() ? "VISTA-PREVIA" : "NO-FISCAL-DEMO"}-${formato.toUpperCase()}-${args.doc.numero_borrador ? codigoBorrador(args.doc.numero_borrador) : "BR"}.pdf`;
  const ruta = () => `/api/documentos/${args.doc.id}/pdf-demo?formato=${formato}`;
  // factura certificada de verdad: se imprime el PDF de NEXA (con el formato de la empresa: estilo, color y logotipo), no la vista de la pantalla
  const pdfReal = () => guardado && enProduccion() && args.doc.estado_fiscal === "certificado" && !!args.doc.serie;
  const imprimirPdf = async () => {   // descarga (o abre en el teléfono) el PDF con el formato de la empresa: desde ahí se imprime
    try { await descargarArchivo(ruta(), nombre()); aviso.textContent = "Listo: abre el PDF descargado e imprímelo. Sale con el formato de tu empresa."; } catch (e) { aviso.textContent = e.message || "No se pudo generar el PDF."; }
  };
  const imprimir = () => {
    if (pdfReal()) return void imprimirPdf();
    document.body.classList.add("imprimiendo"); const hecho = () => { document.body.classList.remove("imprimiendo"); window.removeEventListener("afterprint", hecho); };
    window.addEventListener("afterprint", hecho); window.print(); setTimeout(hecho, 1500);
  };
  const compartir = async () => {
    try {
      const r = await fetch(ruta(), { headers: { "x-demo": "1" } }); if (!r.ok) throw new Error("No se pudo generar el PDF.");
      const archivo = new File([await r.blob()], nombre(), { type: "application/pdf" });
      if (navigator.canShare?.({ files: [archivo] })) await navigator.share({ files: [archivo], title: nombre() }); else await descargarArchivo(ruta(), nombre());
    } catch (e) { if (e?.name !== "AbortError") aviso.textContent = e.message || "No se pudo compartir."; }
  };
  const bPdf = boton("PDF", { tipo: "sec", id: "previa-pdf", disabled: !guardado, title: guardado ? null : "Guarda el borrador primero", onclick: async () => { try { await descargarArchivo(ruta(), nombre()); } catch (e) { aviso.textContent = e.message; } } });
  const bComp = boton("Compartir", { tipo: "sec", id: "previa-compartir", disabled: !guardado, title: guardado ? null : "Guarda el borrador primero", onclick: compartir });
  const m = modal({ titulo: "Vista previa", ancho: "lg", contenido: [selector, aviso, cont], pie: [bPdf, bComp, boton("Imprimir", { id: "previa-imprimir", onclick: imprimir })] });
  m.caja.classList.add("previa-modal"); pintar();
  // papel por defecto de la empresa (Configuración › Formato de factura), si la persona todavía no eligió otro
  let tocado = false; selector.addEventListener("change", () => { tocado = true; });
  formatoEmpresa().then((x) => { if (tocado || !x?.papel || x.papel === formato) return; formato = x.papel; selector.querySelectorAll("input").forEach((i) => { i.checked = i.value === formato; }); pintar(); });
}
