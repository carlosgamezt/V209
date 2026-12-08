// Editor de UN ítem de factura, en una hoja que sube desde abajo (móvil) o un diálogo (escritorio). Pensado para capturar muchos ítems seguidos:
// el foco avanza de campo en campo con «Siguiente»/Intro del teclado, «Agregar y otro» guarda y deja la hoja lista para el siguiente ítem sin cerrarla,
// y en el último campo Intro hace lo mismo. Las reglas de validación son EXACTAMENTE las de la pantalla de factura (el servidor y la base vuelven a validar).
import { h, boton, modal, quetzales } from "/app/js/ui.js";
import { calcular } from "/app/js/calculo.js";

/** Importe en quetzales sin espacio tras la Q («Q170.00»), como en las referencias de diseño. */
export const qz = (v) => quetzales(v).replace(/^Q\s*/, "Q");
export const RE_MONTO = /^\d{1,12}(\.\d{1,6})?$/;
export const lineaVacia = () => ({ descripcion: "", cantidad: "1", precio_unitario: "", descuento_tipo: "ninguno", descuento_valor: "0" });

/** Primer problema de una línea como { campo, msg } (o null si es válida). `n` es su número (para los mensajes). */
export function problemaLinea(l, n) {
  if (!String(l.descripcion).trim()) return { campo: "descripcion", msg: `Línea ${n}: falta la descripción.` };
  if (!RE_MONTO.test(l.cantidad) || Number(l.cantidad) <= 0) return { campo: "cantidad", msg: `Línea ${n}: la cantidad debe ser un número mayor que cero (hasta 6 decimales).` };
  if (!RE_MONTO.test(l.precio_unitario)) return { campo: "precio_unitario", msg: `Línea ${n}: el precio debe ser un número (hasta 6 decimales).` };
  if (l.descuento_tipo !== "ninguno" && !RE_MONTO.test(l.descuento_valor)) return { campo: "descuento_valor", msg: `Línea ${n}: el descuento no es un número válido.` };
  if (l.descuento_tipo === "porcentaje" && Number(l.descuento_valor) > 100) return { campo: "descuento_valor", msg: `Línea ${n}: el porcentaje no puede superar 100.` };
  try { calcular([l]); } catch (e) { return { campo: "descuento_valor", msg: `Línea ${n}: ${e.message}` }; }
  return null;
}

/** «2 × Q 10.00 · −10 %» — resumen corto de una línea para la lista compacta. */
export function resumenLinea(l) {
  const cant = String(l.cantidad).replace(/\.?0+$/, "") || "0";
  const d = l.descuento_tipo === "porcentaje" ? ` · −${l.descuento_valor}%` : l.descuento_tipo === "monto" ? ` · −${quetzales(l.descuento_valor)}` : "";
  return `${cant} × ${qz(l.precio_unitario)}${d.replace(quetzales(l.descuento_valor), qz(l.descuento_valor))}`;
}

// Teclado en pantalla (Android/iOS): la hoja se mide con la ALTURA VISIBLE (visualViewport), no con la del diseño, para que ni el teclado ni la barra del navegador tapen botones o campos.
let vvInstalado = false;
function instalarVisualViewport() {
  const vv = globalThis.visualViewport; if (vvInstalado || !vv) return; vvInstalado = true;
  const ajustar = () => document.documentElement.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
  vv.addEventListener("resize", ajustar); vv.addEventListener("scroll", ajustar); ajustar();
}
const crecer = (t) => { t.style.height = "auto"; t.style.height = `${t.scrollHeight + (t.offsetHeight - t.clientHeight)}px`; };

/** ¿Descartar los cambios? Devuelve una promesa con true (descartar) o false (seguir editando). */
function confirmarDescarte() {
  return new Promise((ok) => {
    let resuelto = false; const fin = (v) => { if (resuelto) return; resuelto = true; mc.cerrar(); ok(v); };
    const mc = modal({ titulo: "¿Descartar los cambios?", ancho: "sm", contenido: h("p", { class: "mut" }, "Escribiste datos en este ítem que todavía no se agregan."),
      pie: [boton("Seguir editando", { tipo: "sec", id: "ed-seguir", onclick: () => fin(false) }), boton("Descartar", { tipo: "peligro", id: "ed-descartar", onclick: () => fin(true) })], antesDeCerrar: () => { fin(false); return false; } });
    mc.caja.parentElement.classList.add("conf-descarte");
  });
}

/**
 * Abre el editor. `item` es una copia editable; `onGuardar(item)` recibe cada ítem confirmado (en modo «nuevo» puede llamarse varias veces).
 * `onQuitar()` solo se ofrece al editar uno existente. Cerrar con la X, Escape o tocando fuera pide confirmación si hay cambios sin guardar.
 */
export function editarItem({ item, numero, nuevo, conceptos = [], buscar, onGuardar, onQuitar }) {
  instalarVisualViewport();
  let n = numero, l = { ...item }, agregados = 0, m, confirmando = false, base = JSON.stringify(l);
  const aviso = h("p", { class: "ed-ok", role: "status", "aria-live": "polite" }), err = h("p", { class: "err", role: "alert" }), neto = h("strong", { class: "num", id: "ed-neto" }, "—");
  const campoTxt = (k, et, extra = {}) => h("input", { value: l[k], "aria-label": et, "data-campo": k, autocomplete: "off", ...extra,
    oninput: (e) => { l[k] = e.target.value; err.textContent = ""; actualizar(); }, onfocus: (e) => { if (extra.inputmode) e.target.select(); mostrar(e.target); }, onkeydown: siguiente });
  // la descripción es un campo de varias líneas que CRECE con el texto (una línea al inicio, sin barra de desplazamiento)
  const desc = h("textarea", { rows: 1, maxlength: 300, "aria-label": "Descripción", "data-campo": "descripcion", autocomplete: "off", placeholder: "Descripción o concepto", enterkeyhint: "next", autocapitalize: "sentences", spellcheck: "false", class: "ed-desc",
    oninput: (e) => { const v = e.target.value.replace(/[\r\n]+/g, " "); if (v !== e.target.value) e.target.value = v; l.descripcion = v; if (l.concepto_id && l.concepto_desc !== v) { delete l.concepto_id; delete l.concepto_desc; } err.textContent = ""; crecer(e.target); actualizar(); },
    onchange: (e) => { const c = conceptos.find((x) => x.descripcion.toLowerCase() === e.target.value.trim().toLowerCase()); if (c) { l.concepto_id = c.id; l.concepto_desc = l.descripcion; } if (c && !String(l.precio_unitario).trim()) { l.precio_unitario = c.precio_unitario; precio.value = l.precio_unitario; actualizar(); } },
    onfocus: (e) => mostrar(e.target), onkeydown: siguiente }, l.descripcion);
  // Productos del catálogo bajo la descripción (solo al AGREGAR un ítem): al tocar el campo se ofrecen los primeros; al escribir se filtra por nombre, código interno (va en la descripción) y código de barras (campo `codigo`).
  // Elegir uno carga descripción y precio; la cantidad y el descuento se siguen editando como siempre. Lo local primero; si no basta, UNA consulta ligera paginada tras 250 ms sin teclas.
  const sugBox = h("div", { class: "ed-sug", id: "ed-sug", role: "listbox", "aria-label": "Productos del catálogo", hidden: true });
  const normT = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let tSug = 0, ultimaQ = "", primeros = null;
  const cerrarSug = () => { sugBox.hidden = true; };
  function elegir(c) { l.descripcion = c.descripcion; l.concepto_id = c.id; l.concepto_desc = c.descripcion; desc.value = c.descripcion; crecer(desc); l.precio_unitario = String(c.precio_unitario ?? ""); precio.value = l.precio_unitario; err.textContent = ""; actualizar(); cerrarSug(); cant.focus(); try { cant.select(); } catch { /* sin selección */ } }
  const pintarSug = (lista) => { if (!lista.length) { cerrarSug(); return; } sugBox.replaceChildren(...lista.slice(0, 5).map((c) => h("button", { type: "button", role: "option", class: "ed-op", "data-i": c.id, onmousedown: (e) => e.preventDefault(), onpointerdown: (e) => e.preventDefault(), onclick: () => elegir(c) },
    h("span", { class: "ed-op-t" }, h("strong", {}, c.descripcion), h("small", {}, `${c.tipo === "bien" ? "Bien" : "Servicio"}${c.codigo ? ` · ${c.codigo}` : ""}`)), h("span", { class: "ed-op-p num" }, qz(c.precio_unitario))))); sugBox.hidden = false; };
  function sugerir() {
    if (!nuevo) return; clearTimeout(tSug); const q = desc.value.trim(), t = normT(q);
    if (!t) { const loc = conceptos.slice(0, 5); if (loc.length) { pintarSug(loc); return; } if (primeros) { pintarSug(primeros); return; } if (!buscar) return;
      buscar("").then((r) => { primeros = r ?? []; if (document.activeElement === desc && !desc.value.trim()) pintarSug(primeros); }).catch(() => {}); return; }
    const locales = conceptos.filter((c) => normT(c.descripcion).includes(t) || normT(c.codigo).includes(t)); pintarSug(locales);
    if (locales.length < 5 && t.length >= 2 && buscar && q !== ultimaQ) tSug = setTimeout(async () => { ultimaQ = q; try { const r = await buscar(q.slice(0, 60)); if (desc.value.trim() !== q) return; const vistos = new Set(locales.map((c) => c.id)); pintarSug([...locales, ...(r ?? []).filter((c) => !vistos.has(c.id))]); } catch { /* sin conexión: queda lo local */ } }, 250);
  }
  desc.addEventListener("input", sugerir); desc.addEventListener("focus", sugerir); desc.addEventListener("blur", () => setTimeout(cerrarSug, 150)); desc.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sugBox.hidden) { e.stopPropagation(); cerrarSug(); } });
  const cant = campoTxt("cantidad", "Cantidad", { inputmode: "decimal", enterkeyhint: "next" }), precio = campoTxt("precio_unitario", "Precio unitario (Q)", { inputmode: "decimal", placeholder: "0.00", enterkeyhint: "next" });
  const dtipo = h("select", { "aria-label": "Tipo de descuento", "data-campo": "descuento_tipo", onchange: (e) => { l.descuento_tipo = e.target.value; if (l.descuento_tipo === "ninguno") l.descuento_valor = "0"; dval.hidden = l.descuento_tipo === "ninguno"; mostrarValor(); err.textContent = ""; actualizar(); if (!dval.hidden) dval.focus(); } },
    ...[["ninguno", "Sin descuento"], ["monto", "Descuento en Q"], ["porcentaje", "Descuento en %"]].map(([v, t]) => h("option", { value: v, selected: l.descuento_tipo === v }, t)));
  const dval = campoTxt("descuento_valor", "Valor del descuento", { inputmode: "decimal", enterkeyhint: "done", placeholder: "0" }); dval.hidden = l.descuento_tipo === "ninguno";
  const lblVal = h("label", { class: "campo", hidden: dval.hidden }, h("span", { class: "campo-et" }, "Valor"), dval), filaDesc = h("div", { class: `ed-fila${dval.hidden ? " ed-solo" : ""}` });
  const mostrarValor = () => { lblVal.hidden = dval.hidden; filaDesc.classList.toggle("ed-solo", dval.hidden); };
  // con el teclado abierto, el campo con foco se lleva a la zona visible de la hoja
  const mostrar = (el) => setTimeout(() => { try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* navegador sin soporte */ } }, 280);
  // «Siguiente»/Intro: descripción → cantidad → precio; en el precio, Intro guarda (o pasa al valor del descuento si se eligió uno); en el valor del descuento, Intro guarda.
  const orden = () => [desc, cant, precio, ...(dval.hidden ? [] : [dval])];
  function siguiente(ev) {
    if (ev.key !== "Enter" || ev.isComposing) return; ev.preventDefault();
    const o = orden(), i = o.indexOf(ev.target);
    if (i >= 0 && i < o.length - 1) { o[i + 1].focus(); return; }
    guardar(nuevo);   // último campo: guarda (y en modo nuevo, deja lista la hoja para el siguiente ítem)
  }
  function actualizar() { try { neto.textContent = qz(calcular([l]).lineas[0].neto); } catch { neto.textContent = "—"; } }
  function guardar(otro) {
    if (agregados > 0 && !String(l.descripcion).trim() && !String(l.precio_unitario).trim()) { m.cerrar(); return; }   // la hoja quedó en blanco tras «Agregar y otro»: Agregar/Intro = terminar
    const p = problemaLinea(l, n);
    if (p) { err.textContent = p.msg; m.caja.querySelector(`[data-campo="${p.campo}"]`)?.focus(); return; }
    onGuardar({ ...l }); agregados++;
    if (otro) { n++; l = lineaVacia(); base = JSON.stringify(l); desc.value = ""; crecer(desc); cant.value = l.cantidad; precio.value = ""; dtipo.value = "ninguno"; dval.value = "0"; dval.hidden = true; mostrarValor(); err.textContent = "";
      aviso.textContent = `Ítem ${n - 1} agregado.`; actualizar(); desc.focus(); }
    else m.cerrar();
  }
  const sucio = () => JSON.stringify(l) !== base;
  const cuerpo = h("form", { class: "ed-form", onsubmit: (e) => { e.preventDefault(); guardar(nuevo); } },
    h("label", { class: "campo" }, h("span", { class: "campo-et" }, "Descripción"), desc),
    sugBox,
    h("div", { class: "ed-fila" }, h("label", { class: "campo" }, h("span", { class: "campo-et" }, "Cantidad"), cant), h("label", { class: "campo" }, h("span", { class: "campo-et" }, "Precio (Q)"), precio)),
    (filaDesc.append(h("label", { class: "campo" }, h("span", { class: "campo-et" }, "Descuento"), dtipo), lblVal), filaDesc),
    h("div", { class: "ed-neto" }, h("span", {}, "Neto del ítem"), neto), aviso, err);
  // Sin «Cancelar»: la X de arriba cierra (y confirma el descarte si hay cambios). Agregar y otro + Agregar en UNA fila; al editar, Quitar + Guardar.
  const pie = [
    !nuevo && onQuitar ? boton("Quitar", { tipo: "peligro", id: "ed-quitar", onclick: () => { m.cerrar(); onQuitar(); } }) : null,
    nuevo ? boton("Agregar y otro", { tipo: "sec", id: "ed-otro", onclick: () => guardar(true) }) : null,
    boton(nuevo ? "Agregar" : "Guardar", { id: "ed-guardar", onclick: () => guardar(false) }),
  ].filter(Boolean);
  m = modal({ titulo: nuevo ? "Agregar ítem" : "Editar ítem", ancho: "md", contenido: cuerpo, pie,
    antesDeCerrar: async () => { if (confirmando) return false; if (!sucio()) return true; confirmando = true; try { return (await confirmarDescarte()) ? true : false; } finally { confirmando = false; } } });
  m.caja.setAttribute("aria-label", "Editor de ítem");
  m.caja.parentElement.classList.add("hoja"); m.caja.classList.add("hoja-item"); m.caja.querySelector(".modal-pie")?.classList.add("ed-pie");
  actualizar(); crecer(desc); desc.focus();
  return m;
}
