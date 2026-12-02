// Conceptos (productos y servicios): catálogo para agilizar las líneas de la factura. Datos reales de la base de la demostración.
import { h, boton, insignia, vacio, cabecera, modal, campo, toast, quetzales, mensajeError, poner } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";

const RE_MONTO = /^\d{1,12}(\.\d{1,6})?$/;

export function pantallaConceptos(ctx) {
  let datos = [], busqueda = "", tipo = "todos", verInactivos = false;
  // MODO SERVIDOR: con más de 200 conceptos activos la lista se pagina y filtra en el servidor (50 por página); con menos, todo como antes.
  let srv = false, pagina = 1, paginasSrv = 1, totalSrv = 0, temporizador = 0; const pie = h("div", { class: "paginacion" });
  const puedeEscribir = ctx.tiene("conceptos.escribir"), lista = h("div", { class: "lista" });
  const filtrados = () => srv ? datos : datos.filter((c) => (verInactivos || c.activo) && (tipo === "todos" || c.tipo === tipo) && (!busqueda || `${c.codigo} ${c.descripcion}`.toLowerCase().includes(busqueda.toLowerCase())));
  function pintarPie() {
    poner(pie, h("span", { class: "mut" }, totalSrv ? `Página ${pagina} de ${paginasSrv} · ${totalSrv} conceptos` : "Sin resultados"),
      paginasSrv > 1 ? h("div", { class: "pag" }, h("button", { type: "button", class: "pag-b", "aria-label": "Página anterior", disabled: pagina === 1, onclick: () => { pagina--; refrescar(); } }, "‹"),
        h("button", { type: "button", class: "pag-b", "aria-label": "Página siguiente", disabled: pagina === paginasSrv, onclick: () => { pagina++; refrescar(); } }, "›")) : null);
  }
  function pintar() {
    const v = filtrados(); if (srv) pintarPie();
    poner(lista, v.length ? [h("div", { class: "fila fila-con fila-cab", "aria-hidden": "true" }, ...["Código", "Descripción", "Tipo", "Precio sugerido", ""].map((t, i) => h("span", { class: i === 3 ? "der" : "" }, t))),
      ...v.map((c) => h("div", { class: `fila fila-con${c.activo ? "" : " inactivo"}`, "data-concepto": c.codigo },
        h("div", { class: "celda mono", "data-et": "Código" }, c.codigo), h("div", { class: "celda celda-main", "data-et": "Descripción" }, h("strong", {}, c.descripcion), c.activo ? null : insignia("Inactivo", "gris")),
        h("div", { class: "celda", "data-et": "Tipo" }, insignia(c.tipo === "bien" ? "Bien" : "Servicio", c.tipo === "bien" ? "verde" : "azul")),
        h("div", { class: "celda der num", "data-et": "Precio sugerido" }, quetzales(c.precio_unitario)),
        h("div", { class: "celda celda-ac" }, puedeEscribir ? h("button", { type: "button", class: "icon-btn", title: "Editar", "aria-label": `Editar ${c.descripcion}`, onclick: () => formulario(c) }, icono("pencil")) : null)))]
      : vacio("package", "No hay conceptos", busqueda || tipo !== "todos" ? "Ningún concepto coincide con los filtros." : "Agrega productos o servicios para reutilizarlos en tus facturas.", puedeEscribir && !busqueda ? boton("Nuevo concepto", { icon: "plus", onclick: () => formulario(null) }) : null));
  }
  function formulario(c) {
    const f = { codigo: c?.codigo ?? "", descripcion: c?.descripcion ?? "", tipo: c?.tipo ?? "servicio", precio: c?.precio_unitario ?? "0" };
    const err = h("p", { class: "err", role: "alert" }); let m;
    const guardar = boton("Guardar", { id: "guardar-concepto", onclick: async () => {
      err.textContent = ""; if (!f.codigo.trim() || !f.descripcion.trim()) { err.textContent = "El código y la descripción son obligatorios."; return; }
      if (!RE_MONTO.test(f.precio)) { err.textContent = "El precio debe ser un número (hasta 6 decimales)."; return; }
      guardar.disabled = true;
      try { await api.guardarConcepto({ id: c?.id, version: c?.version, codigo: f.codigo, descripcion: f.descripcion, tipo: f.tipo, precio_unitario: f.precio }); await ctx.recargarEstado(); m.cerrar(); toast(c ? "Concepto actualizado" : "Concepto creado"); await cargar(); }
      catch (e) { err.textContent = mensajeError(e); guardar.disabled = false; }
    } });
    m = modal({ titulo: c ? "Editar concepto" : "Nuevo concepto", contenido: h("div", { class: "form" },
      h("div", { class: "grid2" }, campo("Código", h("input", { value: f.codigo, maxlength: 40, "aria-label": "Código del concepto", oninput: (e) => { f.codigo = e.target.value; } })),
        campo("Tipo", h("select", { "aria-label": "Tipo de concepto", onchange: (e) => { f.tipo = e.target.value; } }, ...[["servicio", "Servicio"], ["bien", "Bien"]].map(([v, t]) => h("option", { value: v, selected: f.tipo === v }, t))))),
      campo("Descripción", h("input", { value: f.descripcion, maxlength: 300, "aria-label": "Descripción del concepto", oninput: (e) => { f.descripcion = e.target.value; } })),
      campo("Precio sugerido (Q)", h("input", { value: f.precio, inputmode: "decimal", "aria-label": "Precio sugerido", oninput: (e) => { f.precio = e.target.value; } }), { ayuda: "Sin impuestos: las reglas fiscales siguen pendientes de verificación." }), err),
      pie: [c ? boton(c.activo ? "Desactivar" : "Reactivar", { tipo: c.activo ? "peligro" : "sec", id: "estado-concepto", onclick: async () => { try { await api.estadoConcepto(c.id, !c.activo); await ctx.recargarEstado(); m.cerrar(); toast(c.activo ? "Concepto desactivado" : "Concepto reactivado"); await cargar(); } catch (e) { err.textContent = mensajeError(e); } } }) : null,
        boton("Cancelar", { tipo: "sec", onclick: () => m.cerrar() }), guardar] });
  }
  async function cargarSrv() { const r = await api.conceptosPagina({ pagina, tam: 50, q: busqueda, tipo, inactivos: verInactivos ? 1 : 0 }); datos = r.items; totalSrv = r.total; paginasSrv = r.paginas; pagina = r.pagina; pintar(); }
  const refrescar = () => { if (!srv) { pintar(); return; } clearTimeout(temporizador); temporizador = setTimeout(() => cargarSrv().catch((e) => toast(mensajeError(e), "error")), 200); };
  async function cargar() { try { srv = (ctx.estado?.conceptos_total ?? 0) > 200; if (srv) await cargarSrv(); else { datos = await api.conceptos(); pintar(); } } catch (e) { poner(lista, h("p", { class: "err", role: "alert" }, mensajeError(e))); } }
  cargar();
  return h("section", { class: "pantalla pantalla-con" },
    cabecera({ icon: "package", titulo: "Conceptos", subtitulo: "Productos y servicios que repites en tus facturas.", accion: puedeEscribir ? h("button", { type: "button", class: "btn btn-pri", id: "nuevo-concepto", "aria-label": "Nuevo concepto", onclick: () => formulario(null) }, icono("plus"), h("span", { class: "t-largo" }, "Nuevo concepto"), h("span", { class: "t-corto" }, "Nuevo")) : null }),
    h("div", { class: "barra" }, h("label", { class: "buscador" }, icono("search"), h("input", { type: "search", placeholder: "Buscar por código o descripción…", "aria-label": "Buscar conceptos", oninput: (e) => { busqueda = e.target.value.trim(); pagina = 1; refrescar(); } })),
      h("select", { "aria-label": "Tipo de concepto (filtro)", class: "sel-tipo", onchange: (e) => { tipo = e.target.value; pagina = 1; refrescar(); } }, ...[["todos", "Todos los tipos"], ["servicio", "Servicios"], ["bien", "Bienes"]].map(([v, t]) => h("option", { value: v }, t))),
      h("label", { class: "check" }, h("input", { type: "checkbox", "aria-label": "Incluir inactivos", onchange: (e) => { verInactivos = e.target.checked; pagina = 1; refrescar(); } }), h("span", {}, "Inactivos"))),
    lista, pie);
}
