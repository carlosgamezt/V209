// Lista de facturas de la demostración (individuales, simuladas): cliente, fecha, importe, estado, canal y acciones contextuales.
// Los estados fiscales de esta fase son SIEMPRE simulados y se dibujan distinto (borde discontinuo y «SIM»); los reales usarán la etiqueta sólida.
import { tAmb, enProduccion } from "./ambiente.js";
import { h, boton, insignia, vacio, cabecera, quetzales, fechaLarga, mensajeError, poner, toast, modal } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";
import { abrirReenvioCorreo, puedeEnviarPorCorreo } from "./correo_reenvio.js";
import { PREPARACION, FISCAL, codigoBorrador } from "/app/js/formato.js";

// Un documento certificado con una autorización que NO empieza por «SIM-» salió del certificador de PRUEBAS (Digifact TEST): se rotula TEST, nunca como simulado ni como real.
export const esTest = (d) => d.estado_fiscal !== "ninguno" && !!d.autorizacion_sat && !String(d.autorizacion_sat).toUpperCase().startsWith("SIM-");
/** Canal REAL de la certificación (proveedor y ambiente registrados por el servidor: operaciones del simulador o de Digifact); nunca se deduce de la autorización. Certificado sin canal registrado: se dice tal cual. «Sin enviar» solo para lo que no tiene certificación. */
export const canalDe = (d) => d.canal_nombre ? [d.canal_nombre, d.canal_ambiente === "simulado" ? "simulado" : String(d.canal_ambiente ?? "").toUpperCase()]
  : d.estado_fiscal !== "ninguno" && d.autorizacion_sat ? ["Certificado", "canal no registrado"] : null;
const tieneFiscal = (d) => d.estado_fiscal !== "ninguno" && !!d.serie && !!d.numero_fiscal;   // serie y número certificados: identificación principal
export const esSimulado = (d) => !esTest(d) && (d.canal_ambiente ?? "simulado") === "simulado";

/** Etiquetas de estado: la preparación interna y, si existe, el estado fiscal (marcado como SIMULADO o real). */
export function etiquetasEstado(d) {
  const [pt, ptono] = PREPARACION[d.estado_preparacion], tags = d.estado_fiscal === "ninguno" ? [insignia(pt, ptono)] : [];   // con vida fiscal, el estado fiscal manda y la etiqueta interna sobra
  if (d.estado_fiscal !== "ninguno") {
    const [ft, ftono] = FISCAL[d.estado_fiscal];
    tags.push(esTest(d) ? h("span", { class: "tag tag-test", title: "Certificado en el ambiente de PRUEBAS de Digifact: sin valor fiscal", "data-test": "1" }, `TEST · ${ft}`)
      : esSimulado(d) ? h("span", { class: "tag tag-sim", title: "Estado simulado: sin valor fiscal", "data-simulado": "1" }, `SIM · ${ft}`) : insignia(ft, ftono));
  }
  if (d.alertas > 0) tags.push(insignia("Alerta abierta", "rojo"));
  // M-Z27 (Carlos 9-dic): respuesta dudosa de Digifact (sin confirmar, o confirmada consultando a Digifact): queda resaltada para que alguien la revise
  if (d.revisar) tags.push(h("span", { class: "tag tag-ambar", title: "Digifact dio una respuesta dudosa al certificar. Revisa esta factura (detalle en la sección Digifact).", "data-revisar": "1" }, "⚑ Revisar"));
  return tags;
}

const CATEGORIAS = [["emitidos", "Emitidos"], ["borradores", "Borradores"], ["anulados", "Anulados"], ["pendientes", "Pendientes"]];
const ESTADOS = [["", "Todos los estados"], ["certificado", "Certificado"], ["por_verificar", "Por verificar"], ["pendiente_certificacion", "Pendiente de certificación"], ["rechazado", "Rechazado"], ["anulacion_solicitada", "Anulación solicitada"], ["anulado", "Anulado"], ["revisado", "Revisado"], ["borrador", "Borrador"]];
const TAM = 25;

export function pantallaLista(ctx) {
  // Paginación y filtros EN EL SERVIDOR: cada cambio pide una sola página de 25 (con sus conteos), nunca todos los documentos. La vista predeterminada es «Emitidos».
  let categoria = "emitidos", busqueda = "", pagina = 1, filtroTipo = "", filtroEstado = "", desde = "", hasta = "", nit = "", datos = { items: [], total: 0, paginas: 1, conteos: {} }, tiposDoc = null, peticion = 0, temporizador = null;
  const lista = h("div", { class: "lista", "aria-live": "polite" }), resumen = h("span", { class: "mut resumen-lista" }), pestanas = h("div", { class: "pestanas", role: "tablist", "aria-label": "Categorías de documentos" }), pager = h("div", { class: "barra barra-compacta pager", role: "navigation", "aria-label": "Páginas de documentos" });
  const puedeCrear = ctx.tiene("borradores.crear");
  let correoOk = false;   // «Enviar por correo» SOLO existe si el proveedor declara la capacidad de envío posterior (correoPosterior.disponible) y la persona puede enviar; mientras no haya una operación funcional de Digifact, no se ofrece (el código de la ventana se conserva)
  api.digifactEstado().then((e) => { correoOk = !!e.correoPosterior?.disponible && puedeEnviarPorCorreo(ctx); if (datos.items.length) pintar(); }).catch(() => {});
  const selEstado = h("select", { "aria-label": "Estado de los documentos", class: "sel-tipo", onchange: (e) => { filtroEstado = e.target.value; pagina = 1; cargar(); } }, ...ESTADOS.map(([v, t]) => h("option", { value: v }, t)));
  const selTipo = h("select", { "aria-label": "Tipo de documento", class: "sel-tipo", id: "filtro-tipo", onchange: (e) => { filtroTipo = e.target.value; pagina = 1; cargar(); } });
  const campoFecha = (etiqueta, set) => h("label", { class: "campo-fecha" }, h("span", { class: "mut" }, etiqueta), h("input", { type: "date", "aria-label": etiqueta, onchange: (e) => { set(e.target.value); pagina = 1; cargar(); } }));
  const campoNit = h("input", { type: "search", placeholder: "NIT del cliente", "aria-label": "NIT del cliente", autocomplete: "off", oninput: (e) => { nit = e.target.value.trim(); pagina = 1; esperar(); } });
  const nombreTipo = (c) => tiposDoc?.tipos?.find((t) => t.codigo === c)?.corto ?? c;
  function pintarTipos() {
    const codigos = (tiposDoc?.tipos ?? []).filter((t) => t.disponibilidad !== "pendiente").map((t) => t.codigo);
    poner(selTipo, h("option", { value: "" }, "Todos los tipos"), ...(codigos.length ? codigos : ["FACT"]).map((c) => h("option", { value: c }, nombreTipo(c)))); selTipo.value = filtroTipo;
  }
  function pintarPestanas() {
    poner(pestanas, ...CATEGORIAS.filter(([v]) => v !== "pendientes" || (datos.conteos?.pendientes ?? 0) > 0 || categoria === "pendientes").map(([v, t]) => {
      const n = datos.conteos?.[v]; const act = v === categoria;
      return h("button", { type: "button", role: "tab", class: `pestana${act ? " act" : ""}${v === "pendientes" ? " pestana-aviso" : ""}`, "aria-selected": act ? "true" : "false", "data-categoria": v, onclick: () => { if (categoria !== v) { categoria = v; pagina = 1; cargar(); } } }, t, n === undefined ? null : h("span", { class: "n" }, String(n)));
    }));
  }
  const parametros = () => { const p = new URLSearchParams({ pagina: String(pagina), tam: String(TAM), categoria }); for (const [k, v] of [["q", busqueda], ["tipo", filtroTipo], ["estado", filtroEstado], ["desde", desde], ["hasta", hasta], ["nit", nit]]) if (v) p.set(k, v); return p; };
  function esperar() { clearTimeout(temporizador); temporizador = setTimeout(cargar, 300); }   // la búsqueda espera a que se deje de escribir
  async function cargar() {
    const mia = ++peticion; lista.setAttribute("aria-busy", "true");
    try {
      const pre = globalThis.__felPrecarga, qs = parametros().toString(), esInicial = qs === "pagina=1&tam=25&categoria=emitidos";   // la primera carga reutiliza lo pedido en paralelo al arrancar (una sola vez y si es reciente)
      const usarPre = esInicial && pre && Date.now() - pre.t < 10000 && !pre.listaUsada; if (usarPre) pre.listaUsada = true;
      const [r0, t] = await Promise.all([usarPre ? pre.emitidos : api.documentosPagina(qs), tiposDoc ? Promise.resolve(tiposDoc) : ((usarPre && pre.tipos) || api.tiposDocumento()).catch(() => null)]);
      const r = r0 ?? await api.documentosPagina(qs);
      if (mia !== peticion) return;   // llegó una respuesta más nueva: esta se descarta
      datos = r; pagina = r.pagina; if (!tiposDoc && t) { tiposDoc = t; pintarTipos(); }
      pintarPestanas(); pintar(); { const A = globalThis.__felArranque; if (A && !A.listaMs) { A.listaMs = Math.round(performance.now()); globalThis.__felMarcarBytes?.(); } }
    } catch (e) { if (mia === peticion) poner(lista, h("p", { class: "err", role: "alert" }, mensajeError(e))); }
    finally { if (mia === peticion) lista.removeAttribute("aria-busy"); }
  }
  const hayFiltros = () => !!(busqueda || filtroTipo || filtroEstado || desde || hasta || nit);
  function pintar() {
    const { items, total, paginas } = datos, ini = (pagina - 1) * TAM;
    poner(resumen, total ? `${ini + 1}–${ini + items.length} de ${total}` : "0 documentos");
    poner(lista, ...(items.length ? [h("div", { class: "fila fila-fac-cab fila-cab", "aria-hidden": "true" }, ...["Documento / Cliente", "Fecha", "Importe", "Estado", "Canal de emisión", "Acciones"].map((t, i) => h("span", { class: i === 2 ? "der" : "" }, t))), ...items.map(fila)]
      : [vacio("file", "No hay documentos", hayFiltros() ? "Ningún documento coincide con los filtros." : categoria === "emitidos" ? "Aún no hay documentos emitidos. Los borradores están en la pestaña Borradores." : "No hay documentos en esta categoría.",
        puedeCrear && !hayFiltros() ? boton("Nueva factura", { icon: "plus", onclick: () => ctx.ir("/nueva") }) : null)]));
    poner(pager, paginas > 1 ? [boton("Anterior", { tipo: "sec", id: "pag-anterior", disabled: pagina <= 1, onclick: () => { pagina--; cargar(); } }), h("span", { class: "mut" }, `Página ${pagina} de ${paginas}`), boton("Siguiente", { tipo: "sec", id: "pag-siguiente", disabled: pagina >= paginas, onclick: () => { pagina++; cargar(); } })] : null);
  }
  async function revisar(d) {
    let m;
    const ok = boton("Marcar como revisado", { id: "confirmar-revision", onclick: async () => {
      ok.disabled = true;
      try { await api.estadoPreparacion(d.id, "revisado", d.version); m.cerrar(); toast(`${codigoBorrador(d.numero_borrador)} marcado como revisado: el contenido queda congelado`); await cargar(); }
      catch (e) { ok.disabled = false; m.cerrar(); toast(mensajeError(e), "error"); }
    } });
    m = modal({ titulo: `Revisar ${codigoBorrador(d.numero_borrador)}`, ancho: "sm", contenido: [h("p", {}, "Al marcarlo como revisado el contenido queda congelado; para cambiarlo habrá que volver a borrador."), h("p", { class: "mut" }, `${d.cliente_nombre ?? "Sin receptor"} · ${quetzales(d.base_imponible)}`)], pie: [boton("Cancelar", { tipo: "sec", onclick: () => m.cerrar() }), ok] });
  }
  const accionesDe = (d) => {
    const a = [], abrir = (t, id, ik) => h("a", { class: "btn btn-sec btn-mini slot-1", href: `#/f/${d.id}`, "data-accion": id }, icono(ik), h("span", {}, t));   // ranuras fijas: 1 acción principal · 2 revisar · 3 consultar
    const sinFiscal = d.estado_fiscal === "ninguno";
    if (d.estado_preparacion === "borrador" && sinFiscal && ctx.tiene("borradores.editar")) a.push(abrir("Continuar", "continuar", "pencil"));
    if (d.estado_preparacion === "borrador" && sinFiscal && ctx.tiene("borradores.revisar")) a.push(h("button", { type: "button", class: "btn btn-sec btn-mini slot-2", "data-accion": "revisar", "aria-label": `Revisar ${codigoBorrador(d.numero_borrador)}`, onclick: () => revisar(d) }, icono("circleCheck"), h("span", {}, "Revisar")));
    if (d.estado_preparacion === "revisado" && sinFiscal && ctx.tiene("fiscal.certificar")) a.push(abrir("Enviar", "enviar", "shield"));
    if ((d.estado_fiscal === "por_verificar" || d.alertas > 0 || d.estado_fiscal === "pendiente_certificacion") && ctx.tiene("fiscal.conciliar")) a.push(abrir("Resolver", "resolver", "info"));
    if (d.estado_fiscal === "certificado" && correoOk) a.push(h("button", { type: "button", class: "btn btn-sec btn-mini slot-2", "data-accion": "correo", "aria-label": `Enviar por correo ${codigoBorrador(d.numero_borrador)}`, onclick: () => abrirReenvioCorreo({ ctx, docId: d.id, etiqueta: [d.serie ? `Serie ${d.serie}` : "", d.numero_fiscal ? `No. ${d.numero_fiscal}` : ""].filter(Boolean).join(" · ") }) }, icono("mail"), h("span", {}, "Correo")));   // ventana compacta de envío posterior (Digifact; nunca recertifica)
    a.push(h("a", { class: "icon-btn slot-3", href: `#/f/${d.id}`, title: "Consultar", "aria-label": `Consultar ${codigoBorrador(d.numero_borrador)}`, "data-accion": "consultar" }, icono("eye")));
    return a;
  };
  // teléfono: las acciones contextuales (Continuar, Revisar, Enviar, Resolver, Correo) se abren con «⋯»; «Consultar» (detalle) queda siempre a la vista. En escritorio el botón «⋯» no se muestra.
  const mqMovil = matchMedia("(max-width:900px)"), alCambiarAncho = () => { if (!lista.isConnected) mqMovil.removeEventListener("change", alCambiarAncho); else pintar(); };   // solo se construye la disposición activa: el botón «⋯» existe únicamente en teléfono
  mqMovil.addEventListener("change", alCambiarAncho);
  const menuMovil = (a) => a.length > 1 && mqMovil.matches ? [...a, h("button", { type: "button", class: "icon-btn menu-fila-btn solo-movil", title: "Más acciones", "aria-label": "Más acciones", "aria-expanded": "false", onclick: (e) => { const f = e.currentTarget.closest(".fila-fac"), abre = !f.classList.contains("abierto"); cerrarMenus(); if (abre) { posicionarMenu(f, e.currentTarget); f.classList.add("abierto"); e.currentTarget.setAttribute("aria-expanded", "true"); } } }, "⋯")] : a;
  // el menú se abre hacia abajo o hacia arriba según el espacio libre (sin tapar la navegación inferior ni salirse de la pantalla); es de posición fija para que la lista no lo recorte
  const posicionarMenu = (f, btn) => {
    const n = f.querySelectorAll(".acciones-fac .btn-mini").length, alto = 44, sep = 6, total = n * alto + Math.max(0, n - 1) * sep, r = btn.getBoundingClientRect();
    const tope = (document.querySelector(".cab-demo")?.getBoundingClientRect().bottom ?? 0) + 8, base = (document.querySelector(".nav-movil")?.getBoundingClientRect().top ?? innerHeight) - 8;
    const abajo = base - r.bottom - 6, arriba = r.top - 6 - tope, haciaArriba = abajo < total && arriba > abajo;
    const y0 = haciaArriba ? Math.max(tope, r.top - 6 - total) : Math.min(r.bottom + 6, Math.max(tope, base - total));
    f.style.setProperty("--mr", `${Math.max(8, Math.round(innerWidth - r.right))}px`); f.style.setProperty("--m1", `${Math.round(y0)}px`); f.style.setProperty("--m2", `${Math.round(y0 + alto + sep)}px`);
  };
  if (!globalThis.__felMenuFilaScroll) { globalThis.__felMenuFilaScroll = true; for (const ev of ["scroll", "resize"]) addEventListener(ev, () => { for (const f of document.querySelectorAll(".fila-fac.abierto")) { f.classList.remove("abierto"); f.querySelector(".menu-fila-btn")?.setAttribute("aria-expanded", "false"); } }, { passive: true }); }
  const cerrarMenus = () => { for (const f of document.querySelectorAll(".fila-fac.abierto")) { f.classList.remove("abierto"); f.querySelector(".menu-fila-btn")?.setAttribute("aria-expanded", "false"); } };
  if (!globalThis.__felMenuFila) { globalThis.__felMenuFila = true; document.addEventListener("click", (e) => { if (!e.target.closest?.(".fila-fac.abierto .acciones-fac") || e.target.closest?.(".btn-mini")) for (const f of document.querySelectorAll(".fila-fac.abierto")) { f.classList.remove("abierto"); f.querySelector(".menu-fila-btn")?.setAttribute("aria-expanded", "false"); } }); }
  const fila = (d) => h("div", { class: "fila fila-fac", "data-factura": codigoBorrador(d.numero_borrador) },
    h("div", { class: "celda celda-main", "data-et": "Documento" }, h("strong", { class: "mono id-fiscal" }, tieneFiscal(d) ? `${d.serie} · ${d.numero_fiscal}` : codigoBorrador(d.numero_borrador)), tieneFiscal(d) ? h("small", { class: "mono mut ref-br" }, codigoBorrador(d.numero_borrador)) : null, (d.tipo_dte ?? "FACT") !== "FACT" ? h("span", { class: "tag tag-tipo", "data-tipo": d.tipo_dte, title: d.origen_serie ? `Hace referencia a la serie ${d.origen_serie}, número ${d.origen_numero}` : null }, nombreTipo(d.tipo_dte)) : null, h("span", {}, d.cliente_nombre ?? "Sin receptor"), d.autorizacion_sat ? h("small", { class: "mono" }, d.autorizacion_sat) : h("small", {}, d.establecimiento_nombre ?? "Sin establecimiento")),
    h("div", { class: "celda", "data-et": "Fecha" }, fechaLarga(String(d.fecha_emision_prevista ?? "").slice(0, 10))),
    h("div", { class: "celda der num", "data-et": "Importe" }, h("strong", {}, quetzales(d.base_imponible)), h("small", {}, "base imponible")),
    h("div", { class: "celda celda-tags", "data-et": "Estado" }, ...etiquetasEstado(d)),
    h("div", { class: "celda", "data-et": "Canal" }, (() => { const c = canalDe(d); return c ? [h("span", {}, c[0]), h("small", {}, c[1])] : h("small", {}, "Sin enviar"); })()),
    h("div", { class: "celda celda-ac acciones-fac" }, ...menuMovil(accionesDe(d))));

  // «Filtros»: acceso compacto junto al buscador (que siempre se ve); el panel con los filtros secundarios se abre debajo y no quita ninguno. El conteo indica cuántos hay activos.
  const insigniaFiltros = h("span", { class: "filtros-n", hidden: true }), contarFiltros = () => { const n = [filtroTipo, filtroEstado, desde, hasta, nit].filter(Boolean).length; insigniaFiltros.hidden = !n; insigniaFiltros.textContent = String(n); };
  const filtrosMas = h("details", { class: "filtros-mas" }, h("summary", { "aria-controls": "panel-filtros" }, "Filtros", insigniaFiltros));
  const panelFiltros = h("div", { class: "barra barra-compacta filtros-grid", id: "panel-filtros", hidden: true }, selEstado, selTipo, campoNit, campoFecha("Desde", (v) => { desde = v; contarFiltros(); }), campoFecha("Hasta", (v) => { hasta = v; contarFiltros(); }));
  filtrosMas.addEventListener("toggle", () => { panelFiltros.hidden = !filtrosMas.open; });
  for (const el of [selEstado, selTipo, campoNit]) el.addEventListener("change", contarFiltros), el.addEventListener("input", contarFiltros);
  cargar();
  return h("section", { class: "pantalla pantalla-fac" },
    cabecera({ icon: "file", titulo: "Facturas emitidas", subtitulo: tAmb("Consulta tus facturas guardadas, emitidas en TEST y simuladas.", "Consulta tus facturas guardadas y emitidas."),
      accion: puedeCrear ? h("button", { type: "button", class: "btn btn-pri", "aria-label": "Nueva factura", onclick: () => ctx.ir("/nueva") }, icono("plus"), h("span", { class: "t-largo" }, "Nueva factura"), h("span", { class: "t-corto" }, "Nuevo")) : null }),
    pestanas,
    h("div", { class: "barra barra-compacta barra-buscar" }, h("label", { class: "buscador" }, icono("search"), h("input", { type: "search", placeholder: "Buscar cliente, serie, número o UUID…", "aria-label": "Buscar documentos", oninput: (e) => { busqueda = e.target.value.trim(); pagina = 1; esperar(); } })), filtrosMas, resumen),
    panelFiltros,
    lista, pager);
}
