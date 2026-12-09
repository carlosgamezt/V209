// Crear, editar, revisar y procesar UNA factura simulada. El cálculo local es solo una vista previa: el servidor recalcula siempre.
// UNA sola pantalla: receptor y establecimiento, ítems como filas compactas (se editan en una hoja, ver item_editor.js), resumen y una barra con la acción principal + «Más acciones».
import { tAmb, enProduccion } from "./ambiente.js";
import { h, boton, insignia, campo, toast, quetzales, mensajeError, pedirMotivo, poner, modal } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { calcular, aInterno } from "/app/js/calculo.js";
import { PREPARACION, FISCAL, codigoBorrador } from "/app/js/formato.js";
import { api } from "./api.js";
import * as calentamiento from "./calentamiento.js";
import { vistaPrevia } from "./vista_previa.js";
import { tarjetaEmitido } from "./emitido.js";
import { cajaConsentimiento, controlConsentimiento } from "./consentimiento.js";
import { ivaIncluido } from "./iva.js";
import { panelProceso } from "./proceso.js";
import { cajaWhatsAppFactura } from "./whatsapp.js";
import { instalarLector, buscarPorCodigo } from "./lector_barras.js";
import { instalarMayusculas, mayus } from "./mayusculas.js";
import { tomarPrecarga } from "./precarga.js";

// Teclado abierto en Nueva factura (teléfono): se ocultan la navegación y la barra fija de totales (apple.css, body.pf-teclado). Al salir del campo se espera un momento antes de volver
// a mostrarlas: si reaparecieran en el mismo instante, el toque que quitó el foco (p. ej. sobre una fila de ítem) terminaría sobre la barra y no abriría nada.
// Al certificar se pide a Digifact SOLO el XML (el documento fiscal), como NEXA Hotel desde la v561: Digifact responde antes y no viajan ~120 KB de PDF que la pantalla no usa
// (NEXA arma su propio PDF, ticket y carta). El PDF de Digifact se trae al pedirlo («PDF de Digifact»): caso previsto y reparable del motor.
const FORMATOS_CERT = ["XML"];
// Límite mensual de NEXA CORE (solo certificadas, mes calendario en hora de Guatemala): aviso desde el 80 %; al 100 % el servidor no envía nada y responde con el motivo.
function avisoLimite(u) { const us = Number(u?.usadas), li = Number(u?.limite); if (u?.bloquear !== true || !Number.isFinite(us) || !Number.isFinite(li) || li <= 0 || us < li * 0.8) return; toast(us >= li ? `Llegaste al límite de ${li} documentos de este mes. Para ampliarlo, contacta a NEXA.` : `Llevas ${us} de ${li} documentos este mes (${Math.floor(us * 100 / li)} %). Al llegar a ${li} ya no se podrá certificar; para ampliarlo, contacta a NEXA.`, "error"); }   // M-Z19: solo si NEXA eligió «Bloquear al llegar»; en solo control no hay aviso (la barra del Panel lleva la cuenta)
const CAMPO_PF = ".pf input, .pf textarea, .pf select";
let temporizadorTeclado = 0;
document.addEventListener("focusin", (e) => { if (e.target instanceof Element && e.target.matches(CAMPO_PF)) { clearTimeout(temporizadorTeclado); document.body.classList.add("pf-teclado"); } });
document.addEventListener("focusout", () => { clearTimeout(temporizadorTeclado); temporizadorTeclado = setTimeout(() => { if (!document.activeElement?.matches?.(CAMPO_PF)) document.body.classList.remove("pf-teclado"); }, 350); });
// Teclado en el teléfono: NIT y CUI usan el MISMO teclado numérico («calculadora»); el NIT puede terminar en K (dígito verificador), que se agrega con el botón «K». Nunca type="number": conserva ceros iniciales y la K.
// Con «Otro» (identificación extranjera: letras y números) el teclado es alfanumérico por omisión; el botón de teclado alterna (estado POR FACTURA, no persistente).
const teclado = (t, alfa) => (t === "NIT" || t === "CUI" ? "numeric" : t === "EXT" ? (alfa ? "text" : "numeric") : "text");
import { editarItem, problemaLinea, resumenLinea, RE_MONTO, lineaVacia, qz } from "./item_editor.js";
import { selectorTipo, panelTipo, problemasTipo, tipoInicial, aplicarTipo, tipoPorCodigo, tituloDocumento } from "./tipos.js";
import { crearAutollenado, textoEstado, ETIQUETAS, RE_CUI, RE_NIT, normalizarCui, normalizarId } from "./receptor_nit.js";

// Identificador de la solicitud «Guardar y certificar»: se guarda (con la huella SHA-256 del contenido, nunca el contenido) hasta tener respuesta del servidor; tras perder la conexión o recargar la página, la MISMA factura reutiliza el MISMO identificador y el servidor no la duplica.
const SOL_CLAVE = "nexa_solicitud_pendiente";
async function solicitudPara(cuerpo, extra) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([cuerpo, extra]))), h = [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, "0")).join("");
  try { const g = JSON.parse(globalThis.localStorage?.getItem(SOL_CLAVE) ?? "null"); if (g && g.h === h && typeof g.id === "string" && Date.now() - g.t < 86400000) return g.id; } catch { /* sin almacenamiento */ }
  const id = crypto.randomUUID(); try { globalThis.localStorage?.setItem(SOL_CLAVE, JSON.stringify({ h, id, t: Date.now() })); } catch { /* solo esta pestaña */ }
  return id;
}
const limpiarSolicitud = () => { try { globalThis.localStorage?.removeItem(SOL_CLAVE); } catch { /* ignorado */ } };
// Resumen NUMÉRICO del flujo «Guardar y certificar» (sin rutas con identificadores, cuerpos ni datos personales): se envía junto a la medición existente.
// «ops»: las llamadas internas de la petición por NOMBRE de función (solo etiquetas permitidas: nombre:cantidad:ms), de la más lenta a la más rápida; sin datos de ningún tipo.
const opsDe = (k, kn) => Object.keys(k).filter((x) => /^(fsys|da)_[a-z0-9_]{2,60}$/.test(x)).sort((x, y) => k[y] - k[x]).slice(0, 30).map((x) => `${x}:${kn[x] ?? 1}:${k[x]}`).join(",");
// Marcas de ARRANQUE de esta carga de la página (primer pintado, sesión+estado, operativo, primera lista, bytes y solicitudes de la API, entrada a Nueva factura): viajan en ESTE evento, sin solicitudes adicionales para medir.
const panelMarcas = (M) => { const P = globalThis.__felPanel ?? {}, r = (x) => (x == null ? undefined : Math.max(0, Math.round(x - M.t0))); return { panelPdfXmlMs: r(P.emitido), panelDigifactMs: r(P.dg), panelCorreoMs: r(P.correo) }; };   // cuándo quedaron pintados los paneles tras certificar (desde «Guardar y certificar»); sin consultas
const nuevaMarcas = (A) => { const n = A.nuevas ?? [], p = n[0], s = n[1], u = n[n.length - 1]; return { nuevaN: n.length || undefined, nuevaPrimeraMs: p?.total, nuevaPrimeraModMs: p?.mod, nuevaPrimeraCatMs: p?.cat, nuevaPrimeraFechaMs: p?.fecha, nuevaPrimeraTiposMs: p?.tipos, nuevaPrimeraDgMs: p?.dg, nuevaPrimeraRenderMs: p?.render, nuevaPrimeraConsMs: p?.cons, nuevaSegundaMs: s?.total, nuevaSegundaModMs: s?.mod, nuevaSegundaCatMs: s?.cat, nuevaSegundaFechaMs: s?.fecha, nuevaSegundaTiposMs: s?.tipos, nuevaSegundaDgMs: s?.dg, nuevaSegundaRenderMs: s?.render, nuevaSegundaConsMs: s?.cons, nuevaUltimaMs: n.length > 1 ? u?.total : undefined }; };
const arranqueMarcas = () => { const A = globalThis.__felArranque ?? {}; return { arqPrimerPintadoMs: A.primerPintadoMs, arqEstadoMs: A.arranqueMs, arqOperativoMs: A.operativoMs, arqListaMs: A.listaMs, arqBytes: A.bytes, arqSolicitudes: A.solicitudes, navNuevaMs: A.nuevaMs, ...nuevaMarcas(A), navSwMs: A.navSwMs, navHtmlMs: A.navHtmlMs, navDomMs: A.navDomMs, navInteractivoMs: A.navInteractivoMs, recursosMs: A.recursosMs, recursosN: A.recursosN, appInicioMs: A.appInicioMs, navTipo: A.navTipo, arqSesionMs: A.sesionMs, arqServidorMs: A.servidorMs, arqDocsMs: A.docsMs, arqTiposMs: A.tiposMs, arqRuta: A.ruta, arqMotivo: A.motivo, arqVersion: `${A.version ?? ""}|${A.sw ?? ""}`.replace(/[^A-Za-z0-9_.|-]/g, "") }; };
function resumenMedida(M) {
  const n = (c) => M.reg.filter((e) => e.c === c), suma = (c) => n(c).reduce((a, e) => a + e.ms, 0), g = n("guardar")[0]?.st ?? {}, u = n("unificada")[0], k = (n("cert")[0] ?? u)?.st ?? {}, kn = (n("cert")[0] ?? u)?.sn ?? {};
  return { toqueMs: M.toqueMs, validacionMs: M.validMs, consentimientoMs: M.consentMs, consentimiento2Ms: M.consent2Ms, guardarPetMs: M.guardarPetMs, estadoDiferido: !!M.estadoPendiente, unificada: !!u, unificadaMs: u?.ms, guardarFnMs: g.fn, guardarAuthMs: g.auth, guardarDbMs: g.db, guardarDatapiMs: g.datapi, pantallaMs: M.pantallaMs, estadoMs: suma("estado"), nPeticiones: M.reg.length, nGuardar: n("guardar").length, nEstado: n("estado").length, nDoc: n("doc").length, nOtras: n("otra").length, certFnMs: k.fn, certAuthMs: k.auth, certDbMs: k.db, certDatapiMs: k.datapi, certSysMs: k.sys, certSysN: kn.sys, certDatapiN: kn.datapi, certAuthN: kn.auth, ops: opsDe(k, kn), ...arranqueMarcas(), idemPersistente: M.idem?.persistente, idemRepetida: M.idem?.repetida };
}
/** Etiqueta del origen del nombre (Digifact TEST / simulado / manual / consumidor final). */
const pintarEtiqueta = (el, t) => { if (!el) return; el.hidden = !t || t === "cf";   // en CF la nota fiscal basta: no se repite «Consumidor final» bajo el campo
   el.textContent = t ? ETIQUETAS[t] : ""; el.className = `nit-etiqueta${t ? ` nit-et-${t}` : ""}`; };

// Fecha de emisión: el servidor dice qué día es hoy en Guatemala y hasta cuántos días atrás se admite (api.ventanaFecha). Si no responde, se calcula con la zona de Guatemala (NUNCA con UTC: desde las 18:00 de Guatemala, UTC ya marca el día siguiente).
const hoyGuatemala = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const sumarDias = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diasEntre = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
const ventanaLocal = () => { const hoy = hoyGuatemala(); return { hoy, minima: sumarDias(hoy, -5), maxDias: 5 }; };
const dmy = (iso) => String(iso ?? "").slice(0, 10).split("-").reverse().join("/");
/** Problema de la fecha de emisión frente a la ventana, o "" si está bien. La regla definitiva la aplica el servidor. */
const problemaFecha = (f, v) => !f ? "Indica la fecha de emisión." : f > v.hoy ? `La fecha de emisión no puede ser futura (hoy es ${dmy(v.hoy)}).` : f < v.minima ? `La fecha de emisión no puede ser anterior al ${dmy(v.minima)} (hasta ${v.maxDias} días atrás desde hoy).` : "";

const TOPE_CF = "2500";   // SAT: «Consumidor final» solo en facturas por montos MENORES a Q2,500.00 (Reglamento de la Ley del IVA, art. 30 núm. 9, reformado por el Acuerdo Gubernativo 12-2023; preguntas frecuentes del portal SAT)
const MENSAJE_TOPE_CF = "Consumidor final solo se admite en facturas menores a Q2,500.00. Identifica al receptor con su NIT (o con su CUI si es persona individual sin NIT).";

// Tras guardar un documento NUEVO la pantalla se reconstruye con su id: estas banderas continúan lo que la persona pidió (abrir la vista previa, o certificar en TEST).
let previaPendiente = null, certificarPendiente = null, correoPendiente = null, detallePrecargado = null;   // lo elegido en la pantalla de «Nueva factura» pasa a la pantalla del documento ya guardado
const CONFIRMACION_TEST = "CERTIFICAR-TEST";

// Ampliación del calentamiento (consulta anticipada de solo lectura a Digifact mientras se llena la factura): ACTIVA por defecto tras comprobarse (−0,5 a −1,0 s en la primera certificación tras inactividad). Se apaga en ese navegador con el interruptor local «nexa_calentar_consulta» = «0».
/** Cada línea viaja con el producto del catálogo del que salió (concepto_id): de él sale «Bien» o «Servicio» en el documento que se certifica.
 *  Una línea escrita a mano que coincide EXACTO con un producto activo también lo toma; si no, va como Servicio (como hasta ahora). */
function lineasConConcepto(lineas, conceptos = []) {
  return lineas.map(({ concepto_desc, ...l }) => {
    if (l.concepto_id && concepto_desc === l.descripcion) return l;
    const c = conceptos.find((x) => String(x.descripcion).trim().toLowerCase() === String(l.descripcion).trim().toLowerCase());
    const { concepto_id: _sin, ...resto } = l; return c ? { ...resto, concepto_id: c.id } : resto;
  });
}

export function pantallaFactura(ctx, id) {
  const raiz = h("section", { class: "pantalla" }, h("p", { class: "mut" }, "Cargando…"));
  (async () => {
    try { const [tipos, ventana, dg, detalle] = await Promise.all([api.tiposDocumento(), api.ventanaFecha().catch(() => null), api.digifactEstado().then((x) => { if (x?.habilitado) globalThis.__felAmbienteDigifact = x.ambiente; return x; }).catch(() => null), id ? (detallePrecargado?.documento?.id === id ? Promise.resolve(detallePrecargado) : api.documento(id)) : Promise.resolve(null)]); detallePrecargado = null; ctx.tiposDoc = tipos; poner(raiz, construir(detalle, tipos, ventana, dg)); if (!id) globalThis.__felNuevaListo?.(); }
    catch (e) { poner(raiz, h("p", { class: "err", role: "alert" }, mensajeError(e)), boton("Volver", { tipo: "sec", onclick: () => ctx.ir("/") })); }
  })();
  return raiz;

  function construir(det, tipos, ventana, dg) {
    const est = ctx.estado;
    let VEN = ventana && ventana.hoy ? ventana : ventanaLocal();
    let d = det, doc = det?.documento ?? { id: null, version: null, estado_preparacion: "borrador", estado_fiscal: "ninguno" };
    const clienteCF = () => (doc.cliente_id ? est.clientes.find((c) => c.id === doc.cliente_id && c.tipo_identificacion === "CF") : null);
    // Precarga desde otra app de NEXA (precarga.js): solo en una factura nueva; un producto del catálogo con la MISMA descripción da Bien/Servicio (si no, va como hasta ahora)
    const pre = !doc.id ? tomarPrecarga() : null;
    const clientePre = () => (pre?.r.tipo === "NIT" ? est.clientes?.find((c) => c.tipo_identificacion === "NIT" && String(c.numero_identificacion).toUpperCase() === pre.r.numero) : null);
    const receptorPre = () => (pre.r.tipo === "CF" ? { cliente_id: "", nuevo: true, tipo: "CF", numero: "CF", nombre: pre.r.nombre || "CONSUMIDOR FINAL" } : clientePre() ? { cliente_id: clientePre().id, nuevo: false, tipo: "NIT", numero: "", nombre: "" } : { cliente_id: "", nuevo: true, tipo: "NIT", numero: pre.r.numero, nombre: pre.r.nombre });
    const lineasPre = () => pre.l.map((i) => { const c = (est.conceptos ?? []).find((x) => String(x.descripcion).trim().toLowerCase() === i.d.toLowerCase()); return { ...lineaVacia(), descripcion: c ? c.descripcion : i.d, cantidad: i.c, precio_unitario: i.p, ...(c ? { concepto_id: c.id, concepto_desc: c.descripcion } : {}) }; });
    const inicial = () => (pre && !doc.id ? { ...inicialBase(), ...receptorPre(), lineas: lineasPre() } : inicialBase());
    const inicialBase = () => ({
      // Consumidor Final: identificación «CF» FIJA y nombre editable (el nombre nunca cambia la identificación); se guarda como receptor CF con ese nombre
      ...(clienteCF() ? { cliente_id: "", nuevo: true, tipo: "CF", numero: "CF", nombre: clienteCF().nombre } : { cliente_id: doc.cliente_id ?? "", nuevo: false, tipo: "NIT", numero: "", nombre: "" }), establecimiento_id: doc.establecimiento_id ?? "",
      fecha: doc.fecha_emision_prevista ? String(doc.fecha_emision_prevista).slice(0, 10) : VEN.hoy, observaciones: doc.observaciones ?? "",
      ...tipoInicial(tipos, det?.documento),
      lineas: d?.lineas?.length ? d.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: String(l.cantidad), precio_unitario: String(l.precio_unitario), descuento_tipo: l.descuento_tipo, descuento_valor: String(l.descuento_valor), ...(l.concepto_id ? { concepto_id: l.concepto_id, concepto_desc: l.descripcion } : {}) })) : [],
    });
    let f = inicial(), sucio = !doc.id, intentoGuardar = false;
    if (pre) { const sin = f.lineas.filter((l) => !l.concepto_id).length; setTimeout(() => toast(`${pre.o || "Datos de otra app de NEXA"}: revisa y certifica.${sin ? ` ${sin === 1 ? "1 línea no está" : `${sin} líneas no están`} en Productos: ${sin === 1 ? "saldrá" : "saldrán"} como Servicio.` : ""}`), 400); }
    let ctrl = null, ctrlModelo = null; const nit = {};   // autollenado del receptor nuevo (un controlador por modelo) y referencias vivas a sus campos
    const tipoActual = () => tipoPorCodigo(tipos, f.tipo_dte), esNota = () => !!tipoActual()?.requiere_origen;
    const editable = () => doc.estado_preparacion === "borrador" && doc.estado_fiscal === "ninguno" && ctx.tiene(doc.id ? "borradores.editar" : "borradores.crear");

    const cardDatos = h("div", { class: "card card-datos" }), cardItems = h("div", { class: "card card-items" });
    const cab = h("div", { class: "doc-cab" }), err = h("p", { class: "err area-msg", role: "alert" });
    const cuerpoReceptor = h("div", { class: "form" }), cuerpoLineas = h("div", { class: "lineas-d" }), totales = h("div", { class: "tot-cont" }), barra = h("div", { class: "barra-acciones" }), accionesDoc = h("div", { class: "acciones-doc", role: "menu", hidden: true }), proceso = h("div", { class: "area-proceso" });

    // ---------------------------------------------------------------- validación local (vista previa; el servidor y la base vuelven a validar)
    function problemas() {
      const p = [];
      p.push(...problemasTipo(f, tipos, { receptorCF: f.nuevo ? f.tipo === "CF" : est.clientes.find((x) => x.id === f.cliente_id)?.tipo_identificacion === "CF", base: (() => { const c0 = calcularSeguro(); return c0.ok ? c0.r.base_imponible : null; })() }));
      if (!f.nuevo && !f.cliente_id) p.push(esNota() ? "Elige el documento de origen: la nota se dirige a su mismo receptor." : "Indica el receptor: escribe su NIT o CUI, o elige CF.");
      if (f.nuevo && f.tipo !== "CF" && !f.numero.trim()) p.push("Escribe la identificación del receptor.");
      if (f.nuevo && f.tipo !== "CF" && !f.nombre.trim()) p.push("Escribe el nombre del receptor.");
      if (f.nuevo && f.tipo !== "CF" && !/^[0-9A-Za-z-]{1,30}$/.test(f.numero.trim())) p.push("La identificación solo admite letras, números y guion (máximo 30).");
      if (f.nuevo && f.tipo === "CUI" && f.numero.trim() && !RE_CUI.test(normalizarCui(f.numero))) p.push("El CUI debe tener 13 dígitos (solo números).");
      if (!f.establecimiento_id) p.push("Elige el establecimiento.");
      { const pf = problemaFecha(f.fecha, VEN); if (pf) p.push(pf); }
      if (!f.lineas.length) p.push("Agrega al menos un ítem.");
      f.lineas.forEach((l, i) => { const x = problemaLinea(l, i + 1); if (x) p.push(x.msg); });
      const c = calcularSeguro(); if (!c.ok && c.msg && !p.length) p.push(c.msg);
      const esCf = f.nuevo ? f.tipo === "CF" : est.clientes.find((x) => x.id === f.cliente_id)?.tipo_identificacion === "CF";
      if (esCf && f.tipo_dte === "FACT" && c.ok && aInterno(c.r.base_imponible) >= aInterno(TOPE_CF)) p.push(MENSAJE_TOPE_CF);
      return p;
    }
    function calcularSeguro() {
      if (!f.lineas.length) return { ok: false, vacio: true, msg: "Agrega al menos un ítem." };
      for (const l of f.lineas) if (!RE_MONTO.test(l.cantidad) || !RE_MONTO.test(l.precio_unitario) || (l.descuento_tipo !== "ninguno" && !RE_MONTO.test(l.descuento_valor))) return { ok: false, msg: "Las cantidades, precios y descuentos deben ser números (hasta 6 decimales)." };
      try { return { ok: true, r: calcular(f.lineas) }; } catch (e) { return { ok: false, msg: e.message }; }
    }

    const mostrarPrevia = () => vistaPrevia({ ctx, doc, f, calc: calcularSeguro(), det: d, sucio, tipos });
    // La vista previa se abre con el documento GUARDADO (con su BR-####, y PDF y Compartir disponibles). Si hay cambios y los datos están completos, se guardan primero; si faltan datos se
    // muestra lo escrito (solo imprimir) y se dice qué falta.
    const abrirPrevia = async () => {
      if (editable() && (sucio || !doc.id) && problemas().length === 0) { const r = await guardar({ previa: true }); if (!r) return; if (!doc.id || previaPendiente) return; }
      mostrarPrevia();
    };

    // ---------------------------------------------------------------- pintado
    // Cabecera compacta: título, indicador de estado y menú «…» (acciones del documento y regreso a documentos, sin fila adicional). La franja «TEST · SIN VALOR FISCAL» ya vive en el encabezado de la aplicación.
    let menuAbierto = false;
    const cerrarMenuDoc = () => { menuAbierto = false; accionesDoc.hidden = true; btnMenu.setAttribute("aria-expanded", "false"); };
    const btnMenu = h("button", { type: "button", class: "icon-btn menu-doc-btn", id: "menu-doc", "aria-label": "Más acciones del documento", "aria-haspopup": "menu", "aria-expanded": "false",
      onclick: (e) => { e.stopPropagation(); menuAbierto = !menuAbierto; accionesDoc.hidden = !menuAbierto; btnMenu.setAttribute("aria-expanded", String(menuAbierto)); } }, icono("more"));
    document.addEventListener("click", (e) => { if (menuAbierto && !accionesDoc.contains(e.target) && e.target !== btnMenu) cerrarMenuDoc(); });
    function pintarCab() {
      const [pt, ptono] = PREPARACION[doc.estado_preparacion];
      poner(cab, h("div", { class: "doc-tit" }, h("h1", { class: "mono", title: "Número interno de borrador: no es un número fiscal" }, doc.numero_borrador ? codigoBorrador(doc.numero_borrador) : (f.tipo_dte && f.tipo_dte !== "FACT" ? "Nuevo documento" : "Nueva factura")),
        h("div", { class: "celda-tags" }, doc.numero_borrador && f.tipo_dte !== "FACT" ? insignia(tituloDocumento(tipos, f), "gris") : null, insignia(pt, ptono), doc.estado_fiscal !== "ninguno" ? insignia(FISCAL[doc.estado_fiscal][0], FISCAL[doc.estado_fiscal][1]) : null)),
        h("div", { class: "menu-doc-cont" }, btnMenu, accionesDoc));
    }
    // Q0.00 se acepta SOLO en la demostración simulada (decisión de DEMO); nunca para certificar de verdad
    const lineasPrecioCero = () => f.lineas.map((l, i) => (RE_MONTO.test(l.precio_unitario) && Number(l.precio_unitario) === 0 ? i + 1 : 0)).filter(Boolean);
    const avisoPrecioCero = () => { const z = lineasPrecioCero(); return z.length ? h("p", { class: "aviso", id: "aviso-precio-cero", role: "status" }, icono("info"), h("span", {}, `Precio Q0.00 en ${z.length === 1 ? "la línea" : "las líneas"} ${z.join(", ")}: se acepta solo en esta DEMO. No es válido para certificar.`)) : null; };
    // Receptor INTELIGENTE: un solo campo de identificación con el tipo (NIT · CUI · CF · Otro) a un toque. Si lo escrito coincide con un cliente guardado se ofrece (o se elige si es idéntico) y se marca «Existente»;
    // si no, es un receptor «Nuevo» y el autollenado de siempre (controlador de receptor_nit.js, consultas por el SERVIDOR) trae el nombre. Nada de esto cambia lo que se guarda: cliente_id o cliente_nuevo.
    const TIPOS = [["NIT", "NIT"], ["CUI", "CUI"], ["CF", "CF"], ["EXT", "Otro"]];
    const textoDe = (t) => (t === "CUI" ? "CUI (13 dígitos)" : t === "CF" ? "CF" : t === "EXT" ? "Identificación del extranjero" : "NIT del receptor");
    let verObs = false;
    function pintarReceptor() {
      const ed = editable() && !esNota(); nit.render = null;   // en una nota el receptor es el del documento de origen
      const cambio = () => { sucio = true; pintarBarra(); pintarTotales(); pintarCorreoFac(); };
      const asegurarCtrl = () => {
        if (ctrl && ctrlModelo === f) return; ctrlModelo = f;
        ctrl = crearAutollenado({ modelo: f, consultar: (n, o) => (o.tipo === "CUI" ? api.receptorCui(n, o) : api.receptorNit(n, o)),
          refrescar: () => { sincronizar(); cambio(); },
          estado: (info) => { nit.info = info; if (nit.estado) nit.estado.textContent = textoEstado(info); actualizarOk(); },
          etiqueta: (t) => { nit.et = t; pintarEtiqueta(nit.etiqueta, t); } });
      };
      const clienteActual = () => (f.cliente_id ? est.clientes.find((c) => c.id === f.cliente_id) : null);
      const modo = () => (f.cliente_id ? "existente" : f.nuevo ? "nuevo" : "vacio");

      // ---- tipo de identificación (control segmentado)
      nit.seg = h("div", { class: "seg-tipo", role: "radiogroup", "aria-label": "Tipo de identificación" },
        ...TIPOS.map(([v, t]) => h("button", { type: "button", role: "radio", class: "st-op", "data-tipo": v, disabled: !ed, "aria-checked": String(f.tipo === v), title: v === "EXT" ? "Extranjero u otro tipo de identificación" : null, onclick: () => elegirTipo(v) }, t)));
      // ---- identificación
      nit.numero = h("input", { value: f.numero, "aria-label": "Identificación del receptor", role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": "rc-sug", maxlength: 30, disabled: !ed, readOnly: f.tipo === "CF", autocomplete: "off", enterkeyhint: "next", placeholder: textoDe(f.tipo),
        oninput: (e) => alEscribir(e.target.value), onfocus: () => mostrarSugerencias(), onblur: () => { if (nit.cambiandoTeclado) return; setTimeout(ocultarSugerencias, 120); if (f.nuevo && ctrl) ctrl.alSalirIdentificacion(); },
        onkeydown: (e) => { if (e.key === "Escape") { ocultarSugerencias(); return; } if (e.key !== "Enter" || e.isComposing) return; e.preventDefault(); ocultarSugerencias(); if (f.nuevo && ctrl) { ctrl.alConfirmarIdentificacion(); nit.nombre?.focus(); } } });
      nit.ok = h("span", { class: "rc-ok", hidden: true, "aria-hidden": "true" }, icono("check"));
      nit.alfa = f.tipo === "EXT";   // por factura: una factura nueva vuelve al teclado numérico (NIT) por omisión
      nit.k = h("button", { type: "button", class: "rc-k", id: "receptor-k", hidden: f.tipo !== "NIT", disabled: !ed, "aria-label": "Agregar la letra K, dígito verificador del NIT", title: "Letra K del NIT",
        onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault(),   // no le quita el foco al campo: el teclado numérico sigue abierto
        onclick: () => { if (!ed || f.tipo !== "NIT") return; const v = nit.numero.value.replace(/\s+$/, ""); if (!/^\d{1,11}$/.test(v.replace(/-/g, ""))) return; nit.numero.value = `${v}K`; nit.numero.dispatchEvent(new Event("input", { bubbles: true })); nit.numero.focus({ preventScroll: true }); } }, "K");
      // Botón de teclado: alterna numérico ↔ alfanumérico conservando el valor, el cursor y el foco. Con NIT, activar el alfanumérico pasa EXPLÍCITAMENTE a «Otro» (identificación extranjera): nunca se consulta como NIT guatemalteco.
      nit.t = h("button", { type: "button", class: "rc-t", id: "receptor-teclado", hidden: !(f.tipo === "NIT" || f.tipo === "EXT"), disabled: !ed, "aria-pressed": String(nit.alfa), "aria-label": "Cambiar a teclado alfanumérico",
        onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault(), onclick: () => alternarTeclado() }, icono("keyboard"));
      nit.acc = h("div", { class: "rc-acc" }, nit.k, nit.t);
      function pintarTeclas() {
        const esNit = f.tipo === "NIT", esExt = f.tipo === "EXT";
        nit.k.hidden = !esNit; nit.t.hidden = !(esNit || esExt); nit.acc.hidden = nit.k.hidden && nit.t.hidden;
        nit.t.setAttribute("aria-pressed", String(!!nit.alfa)); nit.t.setAttribute("aria-label", esExt && nit.alfa ? "Cambiar a teclado numérico" : "Cambiar a teclado alfanumérico");
        const w = nit.numero.parentElement; if (w) { w.classList.toggle("con-k", esNit); w.classList.toggle("con-t", esExt); }
      }
      function alternarTeclado() {
        if (!ed || !(f.tipo === "NIT" || f.tipo === "EXT")) return;
        const el = nit.numero, v = el.value, a = el.selectionStart, b = el.selectionEnd; nit.cambiandoTeclado = true;
        try {
          if (f.tipo === "NIT") { nit.alfa = true; elegirTipo("EXT"); toast("Identificación extranjera: el tipo pasó a «Otro» (letras y números). El valor se conservó."); }   // explícito y visible; sin consulta
          else { nit.alfa = !nit.alfa; sincronizar(); }
          if (el.value !== v) el.value = v;   // el valor escrito no se pierde
          el.blur(); el.focus({ preventScroll: true }); try { el.setSelectionRange(a ?? v.length, b ?? v.length); } catch { /* sin selección */ }   // reenfocar hace que el teléfono cambie de teclado
        } finally { nit.cambiandoTeclado = false; }
      }
      nit.sug = h("div", { class: "rc-sug", id: "rc-sug", role: "listbox", "aria-label": "Clientes y opciones", hidden: true });
      nit.ayuda = h("small", { class: "rc-ayuda" }, "Escribe el NIT o CUI: busco entre tus clientes o lo consulto.");
      // ---- receptor elegido o nuevo (tarjeta sin marco: nombre, etiqueta Existente/Nuevo, origen y «Cambiar»)
      // el nombre se muestra como información CONFIRMADA (texto, sin recuadro); solo se vuelve campo si está vacío (hay que escribirlo) o si la persona lo toca para corregirlo
      nit.editando = false;
      nit.nombre = h("textarea", { class: "rc-nombre", rows: 1, maxlength: 200, "aria-label": "Nombre del receptor", placeholder: "Nombre del receptor", disabled: !ed, spellcheck: "false",
        onfocus: (e) => { nit.editando = true; if (f.tipo === "CF") { const t = e.target; nit.sinTeclear = true; try { t.select(); } catch { /* sin selección */ } setTimeout(() => { if (nit.sinTeclear) { try { t.select(); } catch { /* sin selección */ } } }, 0); } },   // en CF, al tocar el nombre queda seleccionado (de inmediato y de nuevo tras el toque, solo si aún no se escribió nada): lo que se escriba lo reemplaza
        onblur: () => { nit.editando = false; if (f.tipo === "CF" && f.nombre.trim() === "") { f.nombre = "CONSUMIDOR FINAL"; nit.nombre.value = f.nombre; cambio(); } actualizarNombre(); },   // vacío en CF = nombre predeterminado
        oninput: (e) => { nit.sinTeclear = false; const v = e.target.value.replace(/[\r\n]+/g, " "); if (v !== e.target.value) e.target.value = v; ctrl?.alEscribirNombre(v); crecer(); cambio(); },
        onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } } });
      nit.nombre.value = f.nombre;
      instalarMayusculas(nit.nombre, () => { nit.editado = true; });   // nombres de receptores SIEMPRE en mayúsculas al escribir/pegar (local, con el cursor conservado); los nombres oficiales de Digifact se asignan por programa y no se tocan
      function actualizarNombre() { crecer(); }   // el nombre es SIEMPRE un campo con borde fino (crece con el texto): sin botón de edición intermedio
      nit.estado = h("small", { class: "nit-estado", role: "status", "aria-live": "polite" }, textoEstado(nit.info));
      nit.etiqueta = h("small", { class: "nit-etiqueta", hidden: true }); pintarEtiqueta(nit.etiqueta, nit.et);
            nit.tarjeta = h("div", { class: "rc-card", "data-modo": modo() });
      const crecer = () => { if (!nit.nombre.isConnected || nit.nombre.offsetParent === null) return; nit.nombre.style.height = "auto"; nit.nombre.style.height = `${nit.nombre.scrollHeight + (nit.nombre.offsetHeight - nit.nombre.clientHeight)}px`; };

      function pintarTarjeta() {
        const m = modo(), c = clienteActual(); nit.tarjeta.dataset.modo = m; nit.tarjeta.hidden = m === "vacio"; nit.ayuda.hidden = m !== "vacio";
        if (nit.render !== m) { nit.render = m; poner(nit.tarjeta, nit.nombre, nit.etiqueta, nit.estado); }   // los mismos elementos en todos los modos: el campo del nombre no se reconstruye (conserva foco y cursor)
        if (m === "existente") { nit.nombre.value = c?.nombre ?? "Receptor"; nit.nombre.readOnly = true; nit.nombre.classList.add("rc-nombre-ro"); pintarEtiqueta(nit.etiqueta, null); nit.estado.textContent = c ? `Cliente guardado · ${c.tipo_identificacion === "CF" ? "CF" : `${c.tipo_identificacion} ${c.numero_identificacion}`}` : ""; }   // cliente guardado: se ve su nombre; para cambiar de receptor se edita la identificación
        else if (m === "nuevo") { nit.nombre.readOnly = false; nit.nombre.classList.remove("rc-nombre-ro"); }
        crecer();
      }
      function actualizarOk() { nit.ok.hidden = !(f.cliente_id || nit.info?.fase === "ok" || (f.tipo === "CF" && f.nuevo)); }
      function sincronizar() {   // vuelca el modelo en los campos (lo llama el controlador y las acciones de esta función)
        for (const b of nit.seg.querySelectorAll(".st-op")) b.setAttribute("aria-checked", String(b.dataset.tipo === f.tipo));
        nit.numero.placeholder = textoDe(f.tipo); nit.numero.readOnly = f.tipo === "CF";   // en CF la identificación es fija («CF»): escribir ahí nunca cambia el tipo; para otro tipo se usa el selector
         nit.numero.setAttribute("inputmode", teclado(f.tipo, nit.alfa)); pintarTeclas();
        if (f.nuevo && nit.numero.value !== f.numero) nit.numero.value = f.numero;
        nit.nombre.value = f.nombre;
        pintarTarjeta(); actualizarOk(); actualizarNombre();
      }
      // ---- acciones
      function elegirTipo(t) {
        if (!ed) return;
        if (t === "EXT" && !nit.cambiandoTeclado) nit.alfa = true; else if (t === "NIT" || t === "CUI") nit.alfa = false;   // «Otro»: alfanumérico; NIT/CUI: numérico
        if (f.cliente_id) { f.cliente_id = ""; f.numero = ""; f.nombre = ""; nit.numero.value = ""; ctrl = null; }
        f.nuevo = true; asegurarCtrl(); ctrl.alElegirTipo(t); if (t === "CF") nit.numero.value = f.numero;
        ocultarSugerencias(); sincronizar(); cambio(); if (t !== "CF") nit.numero.focus();
      }
      function alEscribir(valor) {
        if (!ed) return;
        if (f.cliente_id) { f.cliente_id = ""; f.nombre = ""; ctrl = null; }
        if (!f.nuevo) { f.nuevo = true; f.nombre = ""; }
        asegurarCtrl();
        const n = normalizarId(valor), tipoBusca = f.tipo === "CF" ? "NIT" : f.tipo;
        const exacto = n.length >= 4 && est.clientes.find((c) => c.tipo_identificacion === tipoBusca && normalizarId(c.numero_identificacion) === n);
        if (exacto) { elegirExistente(exacto); return; }   // idéntico a un cliente guardado: no se consulta nada fuera
        ctrl.alEscribirId(valor); sincronizar(); mostrarSugerencias(); cambio(); buscarRemoto(valor.trim());
      }
      function elegirExistente(c) {
        ctrl?.cancelar(); ctrl = null; nit.info = null; nit.et = null;
        if (c.tipo_identificacion === "CF") { f.cliente_id = ""; f.nuevo = true; f.tipo = "CF"; f.numero = "CF"; f.nombre = c.nombre; nit.numero.value = "CF"; ocultarSugerencias(); asegurarCtrl(); sincronizar(); cambio(); return; }
        f.cliente_id = c.id; f.nuevo = false; f.tipo = c.tipo_identificacion; f.numero = ""; f.nombre = "";
        nit.numero.value = c.tipo_identificacion === "CF" ? "CF" : c.numero_identificacion; ocultarSugerencias(); sincronizar(); cambio();
      }
      // Con más clientes que el conjunto de trabajo de /api/estado (500), lo que no está en memoria se busca en el servidor (con espera de 250 ms) y se incorpora a la lista; con menos, nunca se llama.
      let temporizadorRemoto = 0, ultimaRemota = "";
      const truncadoClientes = () => (est.clientes_total ?? 0) > (est.clientes?.length ?? 0);
      function buscarRemoto(q) {
        if (!truncadoClientes() || q.length < 3 || q === ultimaRemota) return; clearTimeout(temporizadorRemoto);
        temporizadorRemoto = setTimeout(async () => {
          ultimaRemota = q;
          try { const r = await api.clientesPagina({ pagina: 1, tam: 6, q, tipo: "todos" }); let nuevos = 0;
            for (const c of r.items) if (!est.clientes.some((x) => x.id === c.id)) { est.clientes.push({ id: c.id, tipo_identificacion: c.tipo_identificacion, numero_identificacion: c.numero_identificacion, nombre: c.nombre, direccion: c.direccion, email: c.email, telefono: c.telefono, frecuente: c.frecuente }); nuevos++; }
            if (nuevos && ed && !f.cliente_id && nit.numero.value.trim() === q) { const n = normalizarId(q), ex = n.length >= 4 && est.clientes.find((c) => c.tipo_identificacion === (f.tipo === "CF" ? "NIT" : f.tipo) && normalizarId(c.numero_identificacion) === n); if (ex) elegirExistente(ex); else mostrarSugerencias(); }
          } catch { /* sin conexión o sin permiso: se sigue con lo que hay en memoria */ }
        }, 250);
      }
      function coincidencias() {
        const q = nit.numero.value.trim(), qn = normalizarId(q), ql = q.toLowerCase(); if (!q || f.tipo === "CF") return [];
        const soloLetras = /[a-záéíóúñ]/i.test(q) && !/\d/.test(q);
        return est.clientes.filter((c) => c.tipo_identificacion !== "CF" && (soloLetras ? c.nombre.toLowerCase().includes(ql) : c.tipo_identificacion === f.tipo && normalizarId(c.numero_identificacion).includes(qn))).slice(0, 4);
      }
      function mostrarSugerencias() {
        if (!ed || f.cliente_id || f.tipo === "CF") { ocultarSugerencias(); return; }
        const q = nit.numero.value.trim(), lista = coincidencias();
        // la fila «consultar y crear nuevo» solo mientras la identificación está incompleta: con una completa (CUI de 13 dígitos, NIT con formato válido) la lista no debe tapar el nombre
        const completa = f.tipo === "CUI" ? RE_CUI.test(normalizarCui(q)) : f.tipo === "NIT" ? RE_NIT.test(normalizarId(q)) && normalizarId(q).length >= 5 : false;
        const crear = q && !completa && (/\d/.test(q) || f.tipo === "EXT");
        if (!lista.length && !crear) { ocultarSugerencias(); return; }
        poner(nit.sug, ...lista.map((c) => h("button", { type: "button", role: "option", class: "sg sg-ex", onmousedown: (e) => e.preventDefault(), onclick: () => elegirExistente(c) },
            h("span", { class: "sg-t" }, h("strong", {}, c.nombre), h("small", {}, `${c.tipo_identificacion} ${c.numero_identificacion}`)), h("span", { class: "tg t-ex" }, "Existente"))),
          crear ? h("button", { type: "button", role: "option", class: "sg sg-nu", id: "receptor-crear", onmousedown: (e) => e.preventDefault(), onclick: () => { ocultarSugerencias(); asegurarCtrl(); f.nuevo = true; ctrl.alConfirmarIdentificacion(); nit.nombre?.focus(); } },
            h("span", { class: "sg-t" }, h("strong", {}, f.tipo === "EXT" ? `Crear con «${q}»` : `Consultar «${q}» y crear nuevo`), h("small", {}, f.tipo === "EXT" ? "El nombre se escribe a mano" : tAmb("Se busca el nombre en Digifact TEST al confirmar", "Se busca el nombre en Digifact al confirmar"))), h("span", { class: "tg t-nu" }, "Nuevo")) : null);
        nit.sug.hidden = false; nit.numero.setAttribute("aria-expanded", "true");
      }
      function ocultarSugerencias() { if (!nit.sug) return; nit.sug.hidden = true; nit.numero.setAttribute("aria-expanded", "false"); }
      if (f.cliente_id) { const c = clienteActual(); nit.numero.value = c ? (c.tipo_identificacion === "CF" ? "CF" : c.numero_identificacion) : ""; if (c && c.tipo_identificacion !== "CF") f.tipo = c.tipo_identificacion; for (const b of nit.seg.querySelectorAll(".st-op")) b.setAttribute("aria-checked", String(b.dataset.tipo === f.tipo)); }
      if (f.nuevo) asegurarCtrl();
      nit.numero.setAttribute("inputmode", teclado(f.tipo, nit.alfa)); pintarTeclas();
      pintarTarjeta(); actualizarOk();

      // ---- establecimiento y fecha en una fila; observaciones plegadas
      const alcEst = est.alcance, bloqueadoEst = !!(alcEst && alcEst.restringido && !alcEst.multiples);   // establecimiento ASIGNADO por el administrador: se muestra solo y bloqueado (el servidor lo impone igualmente)
      const selEst = h("select", { "aria-label": "Establecimiento", class: "sv-in", disabled: !ed || bloqueadoEst, onchange: (e) => { f.establecimiento_id = e.target.value; try { if (e.target.value) localStorage.setItem("fel.establecimiento", e.target.value); } catch { /* opcional */ } pintarEstab(); sucio = true; pintarBarra(); pintarTotales(); } },
        h("option", { value: "" }, "Selecciona…"), ...est.establecimientos.map((x) => h("option", { value: x.id }, `${x.codigo_sat} · ${x.nombre}`)));
      selEst.value = f.establecimiento_id;
      // lo VISIBLE es una presentación compacta («1 · Casa matriz»; con muy poco ancho, solo «Casa matriz»); el valor elegido y la lista de opciones son los del <select> nativo, sin cambios
      const vistaEst = h("span", { class: "sv-t", id: "establecimiento-vista" }), icoEst = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>', "image/svg+xml").documentElement; icoEst.classList.add("sv-i"); icoEst.setAttribute("aria-hidden", "true");
      function pintarEstab() { const x = est.establecimientos.find((e) => e.id === f.establecimiento_id); vistaEst.classList.toggle("sv-vacio", !x); poner(vistaEst, x ? [h("span", { class: "sv-cod" }, `${x.codigo_sat} · `), h("span", { class: "sv-nom" }, x.nombre)] : "Selecciona…"); }
      const campoEst = h("div", { class: `sv${ed ? "" : " sv-off"}` }, vistaEst, icoEst, selEst);
      // con alcance: viene elegido el establecimiento ACTIVO de la persona (el facturador no puede cambiarlo; el supervisor sí, entre los suyos)
      if (alcEst && alcEst.restringido && ed && !doc.id && alcEst.activo) { f.establecimiento_id = alcEst.activo; selEst.value = alcEst.activo; }
      else if (!f.establecimiento_id && ed && !doc.id && est.establecimientos.length) {   // factura nueva: viene elegido el único establecimiento, el último que usaste o, si no, el principal (código SAT más bajo); se puede cambiar
        let elegido = est.establecimientos.length === 1 ? est.establecimientos[0].id : "";
        if (!elegido) { try { const g = localStorage.getItem("fel.establecimiento"); if (g && est.establecimientos.some((x) => x.id === g)) elegido = g; } catch { /* sin almacenamiento: se usa el principal */ } }
        if (!elegido) elegido = [...est.establecimientos].sort((a, b) => Number(a.codigo_sat) - Number(b.codigo_sat))[0].id;
        f.establecimiento_id = elegido; selEst.value = elegido;
      }
      pintarEstab();
      // la fecha se MUESTRA día/mes/año (formato de Guatemala) sin importar el idioma del navegador; el campo de fecha nativo, transparente encima, conserva el valor AAAA-MM-DD y abre el selector del dispositivo
      const ddmmaaaa = (iso) => { const [y, m, d] = String(iso ?? "").slice(0, 10).split("-"); return y && m && d ? `${d}/${m}/${y}` : "dd/mm/aaaa"; };
      const vistaFecha = h("span", { class: "fv-t", id: "fecha-vista" }, ddmmaaaa(f.fecha));
      const aviso = h("p", { class: "rc-aviso-fecha", id: "fecha-aviso", role: "status", hidden: true });
      // aviso discreto: una fecha anterior se emite con ESA fecha; la de certificación la asigna el certificador (no se escribe aquí). Una fecha fuera del plazo se señala sin cambiarla sola.
      const pintarAviso = () => {
        if (!ed) { aviso.hidden = true; return; }   // un documento ya revisado o certificado no se edita: sin avisos
        const pf = f.fecha ? problemaFecha(f.fecha, VEN) : "", n = f.fecha ? diasEntre(f.fecha, VEN.hoy) : 0;
        aviso.className = `rc-aviso-fecha${pf ? " err" : ""}`;
        aviso.textContent = pf ? `${pf} Elige otra fecha.` : n > 0 ? `Fecha anterior (hace ${n} ${n === 1 ? "día" : "días"}). La fecha de certificación la asigna el certificador.${f.fecha.slice(0, 7) !== VEN.hoy.slice(0, 7) ? " Pertenece a un mes anterior: cuenta para el período de IVA de ese mes." : ""}` : "";
        aviso.hidden = !aviso.textContent;
      };
      const nativo = h("input", { type: "date", class: "fv-in", value: f.fecha, min: VEN.minima, max: VEN.hoy, "aria-label": "Fecha de emisión", disabled: !ed, oninput: (e) => { f.fecha = e.target.value; vistaFecha.textContent = ddmmaaaa(f.fecha); pintarAviso(); sucio = true; pintarBarra(); } });
      pintarAviso();
      const icoFecha = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>', "image/svg+xml").documentElement; icoFecha.classList.add("fv-i"); icoFecha.setAttribute("aria-hidden", "true");
      const fecha = h("div", { class: `fv${ed ? "" : " fv-off"}`, onclick: () => { if (!ed) return; try { nativo.showPicker(); } catch { nativo.focus(); } api.ventanaFecha().then((v) => { if (v && v.hoy) { VEN = v; nativo.min = v.minima; nativo.max = v.hoy; pintarAviso(); } }).catch(() => {}); } }, vistaFecha, icoFecha, nativo);
      const obs = h("input", { value: f.observaciones, maxlength: 500, "aria-label": "Observaciones", disabled: !ed, placeholder: "Observaciones (opcional)", oninput: (e) => { f.observaciones = e.target.value; sucio = true; pintarBarra(); } });
      const bloqueObs = (f.observaciones || verObs) ? obs : (ed ? h("button", { type: "button", class: "rc-obs-btn", id: "agregar-observaciones", onclick: () => { verObs = true; pintarReceptor(); document.querySelector('input[aria-label="Observaciones"]')?.focus(); } }, "+ Observaciones") : null);
      poner(cuerpoReceptor,
        h("div", { class: "rc-sec" }, h("span", { class: "rc-et" }, "Receptor"), nit.seg, h("div", { class: `rc-campo${f.tipo === "NIT" ? " con-k" : f.tipo === "EXT" ? " con-t" : ""}` }, nit.numero, nit.ok, nit.acc, nit.sug), nit.ayuda, nit.tarjeta),
        h("div", { class: "rc-emision" }, h("label", { class: "rc-mini" }, h("span", {}, "Establecimiento"), campoEst), h("label", { class: "rc-mini" }, h("span", {}, "Fecha"), fecha)),
        aviso,
        bloqueObs);
    }

    // ---------------------------------------------------------------- ítems: filas compactas + editor en hoja
    function abrirEditor(i) {
      if (!editable()) return;
      const nuevo = i < 0;
      editarItem({ item: nuevo ? lineaVacia() : { ...f.lineas[i] }, numero: nuevo ? f.lineas.length + 1 : i + 1, nuevo, conceptos: est.conceptos ?? [], buscar: async (q) => (await api.conceptosPagina({ pagina: 1, tam: 6, q, tipo: "todos", inactivos: 0 })).items ?? [],
        onGuardar: (it) => { if (nuevo) f.lineas.push(it); else f.lineas[i] = it; sucio = true; pintarLineas(); pintarBarra(); },
        onQuitar: () => { f.lineas.splice(i, 1); sucio = true; pintarLineas(); pintarBarra(); } });
    }
    const tituloItems = h("h2", { class: "card-t items-t", id: "items-titulo" }, "ÍTEMS (0)");
    function pintarLineas() {
      const ed = editable(), calc = calcularSeguro();
      tituloItems.textContent = `ÍTEMS (${f.lineas.length})`;
      const filas = f.lineas.map((l, i) => {
        const hijos = [h("span", { class: "it-m" }, h("strong", { class: "it-d" }, l.descripcion || "Sin descripción"), h("small", { class: "it-s" }, resumenLinea(l))),
          h("strong", { class: "it-neto num" }, calc.ok ? qz(calc.r.lineas[i]?.neto) : "—"), ed ? h("span", { class: "it-ir", "aria-hidden": "true" }, icono("chevronRight")) : null];
        return ed ? h("button", { type: "button", class: "it", "data-linea": String(i + 1), "aria-label": `Editar el ítem ${i + 1}: ${l.descripcion}`, onclick: () => abrirEditor(i) }, ...hijos)
          : h("div", { class: "it it-fijo", "data-linea": String(i + 1) }, ...hijos);
      });
      poner(cuerpoLineas, ...(filas.length ? filas : [h("p", { class: "mut it-vacio" }, ed ? "Aún no hay ítems." : "Sin ítems.")]));
      pintarTotales();
    }
    // ---------------------------------------------------------------- lector de códigos de barras (teclado HID): agrega el concepto de ese código con cantidad 1; el mismo código otra vez suma 1
    const porCodigo = new Map(); let colaScan = Promise.resolve();
    const nCant = (x) => String(Math.round((Number(x) + 1) * 1e6) / 1e6);
    async function procesarCodigo(codigo) {
      try {
        const c = await buscarPorCodigo(api, codigo);
        if (!c) { toast(`Código «${codigo}» no encontrado. No se agregó nada.`, "error"); return; }
        let l = porCodigo.get(c.codigo);
        if (l && f.lineas.includes(l) && RE_MONTO.test(l.cantidad)) l.cantidad = nCant(l.cantidad);
        else { l = { ...lineaVacia(), descripcion: c.descripcion, precio_unitario: c.precio_unitario, concepto_id: c.id, concepto_desc: c.descripcion }; f.lineas.push(l); porCodigo.set(c.codigo, l); }
        sucio = true; pintarLineas(); pintarBarra();   // el producto aparece al instante en el listado: sin aviso de confirmación (los errores y «no encontrado» se siguen avisando)
      } catch (e) { toast(mensajeError(e), "error"); }
    }
    const alCodigo = (codigo) => { colaScan = colaScan.then(() => procesarCodigo(codigo)); };   // en orden, una consulta por lectura
    const campoScan = h("input", { class: "inp-escaner", id: "escanear-codigo", type: "text", placeholder: "Escanear código", "aria-label": "Escanear código", autocomplete: "off", autocapitalize: "off", enterkeyhint: "go", maxlength: 60,
      onkeydown: (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); const v = e.target.value.trim(); e.target.value = ""; if (v) alCodigo(v); } } });
    instalarLector({ alCodigo, omitir: campoScan, activo: () => editable() && !document.querySelector(".modal-fondo"), vivo: () => raiz.isConnected });
    // Buscador de productos: filtra el conjunto de trabajo ya cargado (sin consultas) y, solo si el catálogo es mayor que ese conjunto y lo local no basta, hace UNA consulta ligera paginada tras 250 ms sin teclas.
    function buscadorProducto() {
      if (!editable()) return null;
      const sug = h("div", { class: "bp-sug", id: "buscar-sug", role: "listbox", "aria-label": "Productos", hidden: true });
      const cerrar = () => { sug.hidden = true; inp.setAttribute("aria-expanded", "false"); };
      const agregar = (c) => { f.lineas.push({ ...lineaVacia(), descripcion: c.descripcion, precio_unitario: c.precio_unitario, concepto_id: c.id, concepto_desc: c.descripcion }); sucio = true; inp.value = ""; cerrar(); pintarLineas(); pintarBarra(); };   // sin aviso de confirmación: la línea nueva ya se ve en el listado
      const norm = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const filas = (lista) => lista.map((c) => h("button", { type: "button", role: "option", class: "bp-op", "data-i": c.id, onmousedown: (e) => e.preventDefault(), onclick: () => agregar(c) },
        h("span", { class: "bp-t" }, h("strong", {}, c.descripcion), h("small", {}, `${c.tipo === "bien" ? "Bien" : "Servicio"}${c.codigo ? ` · ${c.codigo}` : ""}`)), h("span", { class: "bp-p num" }, qz(c.precio_unitario))));
      let temporizador = 0, ultima = "";
      function buscar(q) {
        const t = norm(q.trim()); clearTimeout(temporizador);
        if (!t) { mostrarPrimeros(); return; }   // sin texto (al tocar el campo): se ofrecen los primeros productos, sin obligar a escribir
        const locales = (est.conceptos ?? []).filter((c) => norm(c.descripcion).includes(t) || norm(c.codigo).includes(t)).slice(0, 6);
        pintar(locales, t);
        if (locales.length < 6 && t.length >= 2 && q.trim() !== ultima) {   // consulta ligera paginada también cuando el conjunto de trabajo está vacío o es parcial (antes dependía de conceptos_total y podía no buscar nunca)
          temporizador = setTimeout(async () => { ultima = q.trim();
            try { const r = await api.conceptosPagina({ pagina: 1, tam: 6, q: q.trim().slice(0, 60), tipo: "todos", inactivos: 0 }); if (inp.value.trim() !== q.trim()) return;
              const vistos = new Set(locales.map((c) => c.id)); pintar([...locales, ...r.items.filter((c) => !vistos.has(c.id))].slice(0, 6), t); } catch { /* sin conexión: se queda lo local */ } }, 250);
        }
      }
      let primerosCache = null;   // primera página del catálogo, una sola consulta por pantalla (caché de sesión)
      async function mostrarPrimeros() {
        const loc = (est.conceptos ?? []).slice(0, 6); if (loc.length) { pintar(loc, ""); return; }
        if (primerosCache) { primerosCache.length ? pintar(primerosCache, "") : cerrar(); return; }
        try { const r = await api.conceptosPagina({ pagina: 1, tam: 6, q: "", tipo: "todos", inactivos: 0 }); primerosCache = r.items ?? []; if (document.activeElement === inp && !inp.value.trim()) { primerosCache.length ? pintar(primerosCache, "") : cerrar(); } } catch { cerrar(); }
      }
      function pintar(lista, t) {
        poner(sug, ...(lista.length ? filas(lista) : [h("p", { class: "bp-vacio" }, "Sin coincidencias.")])); sug.hidden = false; inp.setAttribute("aria-expanded", "true");
      }
      const inp = h("input", { id: "buscar-concepto", type: "text", class: "inp-buscar", placeholder: "Buscar producto…", "aria-label": "Buscar producto", autocomplete: "off", autocapitalize: "off", enterkeyhint: "search", role: "combobox", "aria-expanded": "false", "aria-controls": "buscar-sug", maxlength: 60,
        oninput: (e) => buscar(e.target.value), onfocus: () => { buscar(inp.value); setTimeout(() => { try { inp.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* sin soporte */ } }, 160); }, onblur: () => setTimeout(cerrar, 150),
        onkeydown: (e) => { if (e.key === "Escape") { cerrar(); return; } if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); sug.querySelector(".bp-op")?.click(); } } });
      return h("div", { class: "campo-ico campo-buscar" }, icono("search"), inp, sug);
    }

    // ---------------------------------------------------------------- resumen compacto
    function pintarTotales() {
      const c = calcularSeguro(), ps = problemas();
      const fila = (et, v, extra) => h("div", { class: `tot${extra ? " " + extra : ""}` }, h("span", {}, et), h("strong", { class: "num" }, v));
      // Jerarquía: el TOTAL grande arriba; al tocarlo se despliega el desglose (subtotal, descuentos, IVA estimado); las advertencias, discretas y pegadas al total.
      const total = (cls) => h(cls ? "summary" : "div", { class: `tot-principal${cls ? " tot-sum" : ""}` }, h("span", { class: "tot-et" }, f.tipo_dte === "RECI" ? "Total del recibo" : "Total de la factura", cls ? h("span", { class: "tot-flecha", "aria-hidden": "true" }, icono("chevronRight")) : null), h("strong", { class: "tot-total num", id: "total-factura" }, c.ok ? qz(c.r.base_imponible) : "Q0.00"));
      const resumen = c.ok ? h("details", { class: "tot-det" }, total(true), fila("Subtotal", quetzales(c.r.subtotal)), fila("Descuentos", quetzales(c.r.descuento_total)), fila("Total provisional", quetzales(c.r.base_imponible), "tot-base"), f.tipo_dte === "FPEQ" ? fila("Sin IVA (pequeño contribuyente)", quetzales("0.00"), "tot-iva") : f.tipo_dte === "RECI" ? fila("IVA (exento)", quetzales("0.00"), "tot-iva") : fila("IVA 12 % incluido (estimado)", quetzales(ivaIncluido(c.r.lineas.map((x) => x.neto)).iva), "tot-iva"), h("small", { class: "mut tot-nota" }, "El importe definitivo lo fija el certificador. SIMULADO · SIN VALOR FISCAL."))
        : total(false);
      poner(totales, resumen,
        c.ok ? null : h("p", { class: "mut tot-vacio" }, c.vacio ? "Agrega ítems para ver el total." : "Completa cantidad y precio de cada ítem."),
        avisoPrecioCero(),
        ps.length && (intentoGuardar || !editable()) ? h("div", { class: "validacion", role: "status" }, h("strong", {}, "Antes de guardar:"), h("ul", {}, ...ps.map((x) => h("li", {}, x)))) : ps.length ? h("p", { class: "mut ayuda-val" }, `${ps.length} dato${ps.length > 1 ? "s" : ""} por completar.`) : h("p", { class: "ok-val" }, icono("circleCheck"), h("span", {}, "Datos completos.")));
    }

    // ---------------------------------------------------------------- Digifact TEST: «Guardar y certificar»
    // Solo si el servidor lo habilitó para ESTA empresa con el ciclo de pruebas autorizado, el almacén es persistente y el rol puede certificar. El documento se guarda SIEMPRE antes y
    // queda guardado (y revisado) pase lo que pase con la certificación.
    const infoTipoCert = () => tipoPorCodigo(tipos, f.tipo_dte);
    // al abrir la pantalla (el usuario aún está capturando) se prepara por adelantado el canal de certificación de pruebas: así la primera certificación no espera ese paso (máx. una vez cada 8 minutos, en silencio)
    if (!doc.estado_fiscal || doc.estado_fiscal === "ninguno") queueMicrotask(() => { if (certificaEnTest()) calentamiento.calentar("pantalla", 150000); });
    // MANTENIMIENTO EN CALIENTE (medido en nexa-fel-test: la primera certificación tras ~4 min sin usar Digifact TEST tardó 17,7 s de su lado; con el calentamiento previo, 2,6 s): mientras la pantalla de factura está abierta y visible, se repite el calentamiento (token + consulta de SOLO LECTURA; no certifica ni cambia nada) cada ~2,5 min. El servidor limita la consulta a una por minuto y empresa.
    if (!doc.estado_fiscal || doc.estado_fiscal === "ninguno") { const tCal = setInterval(() => { if (!document.querySelector(".pf")) { clearInterval(tCal); return; } if (document.visibilityState === "visible" && certificaEnTest()) calentamiento.calentar("periodico", 140000); }, 30000); }
    const certificaEnTest = () => !!dg && dg.habilitado && dg.certificacion && dg.empresaConCanal && dg.ciclo && dg.almacenamiento === "persistente" && ctx.tiene("fiscal.certificar")
      && (f.tipo_dte === "FACT" || !!infoTipoCert()?.certificacion_habilitada || !!infoTipoCert()?.certificacion_test);
    const puedeCertificarAhora = () => certificaEnTest() && doc.estado_fiscal === "ninguno" && ["borrador", "revisado"].includes(doc.estado_preparacion) && (doc.id || editable());
    // ---- correo de la factura al certificar: lo envía DIGIFACT (con su plantilla), solo si el servidor lo habilita para esta empresa. Apagado por defecto; el destinatario se precarga del cliente
    // registrado y se puede editar. El servidor valida permiso, lista de destinatarios autorizados y que el correo coincida con lo preparado (correo_ref); aquí solo se pide.
    const RE_CORREO_FAC = /^[^\s@<>,;'"()\[\]\\]{1,40}@[A-Za-z0-9.-]{1,40}\.[A-Za-z]{2,10}$/;
    const correoFac = { activo: false, texto: "", cli: "?" };
    const correoFacOk = () => correoFac.texto.trim().length <= 50 && RE_CORREO_FAC.test(correoFac.texto.trim());
    const aplicaCorreoFac = () => certificaEnTest() && !!dg.correoDigifact?.habilitado && doc.estado_fiscal === "ninguno" && ["borrador", "revisado"].includes(doc.estado_preparacion);
    // CONSENTIMIENTO (solo TEST): se consulta al escribir el correo y la confirmación aparece AQUÍ, antes de certificar (nada se guarda ni se envía hasta confirmar). El servidor sigue siendo la autoridad (409).
    const enTestCorreo = () => (dg.correoDigifact ?? {}).ambiente !== "PRODUCCION";   // falla cerrado: sin dato = pruebas
    const cons = controlConsentimiento({ alCambiar: () => { pintarConsentimiento(); pintarBarra(); correoFacNota(); } });
    const consAplica = () => correoFac.activo && aplicaCorreoFac() && correoFacOk() && enTestCorreo();
    const consBloquea = () => consAplica() && cons.estadoDe(correoFac.texto) === "requerido";
    const programarConsent = () => cons.programar(correoFac.texto, consAplica());
    function pintarConsentimiento() {
      if (!consAplica()) { correoConsent.replaceChildren(); return; }
      const e = cons.estadoDe(correoFac.texto), caja = e === "requerido" ? cons.cajaPara(correoFac.texto) : null;
      if (caja) { if (correoConsent.firstChild !== caja) correoConsent.replaceChildren(caja); return; }
      if (e === "consultando") { if (!correoConsent.querySelector("#consentimiento-consultando")) correoConsent.replaceChildren(h("small", { class: "campo-ayuda", id: "consentimiento-consultando", role: "status" }, "Comprobando el destinatario…")); return; }
      correoConsent.replaceChildren();
    }
    /** Antes de guardar o certificar: si el destinatario necesita confirmación, se muestra en el formulario y NO se hace nada más (ni guardar ni llamar a Digifact). */
    async function consentimientoListo() {
      if (!consAplica()) return true;
      const listo = await cons.asegurar(correoFac.texto); if (listo) { pintarConsentimiento(); return true; }
      pintarConsentimiento(); pintarBarra(); correoConsent.scrollIntoView?.({ block: "center" }); return false;
    }
    const correoFacEntrada = h("input", { type: "email", inputmode: "email", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: 50, id: "correo-fac-texto", "aria-label": "Correo del destinatario de la factura", placeholder: "correo@ejemplo.com",
      oninput: (e) => { correoFac.texto = e.target.value; correoFacNota(); programarConsent(); } });
    const correoFacNotaEl = h("small", { class: "campo-ayuda", id: "correo-fac-nota", role: "status" });
    const correoFacCampo = h("div", { class: "form", hidden: true }, campo("Correo del destinatario", correoFacEntrada), correoFacNotaEl);
    const correoFacChk = h("input", { type: "checkbox", id: "correo-fac-chk", onchange: (e) => { correoFac.activo = e.target.checked; correoFacCampo.hidden = !correoFac.activo; correoFacNota(); programarConsent(); } });
    const correoConsent = h("div", { id: "correo-fac-consentimiento" });   // confirmación del consentimiento (solo TEST), en el mismo lugar del correo, ANTES de certificar
    const correoCaja = h("div", { class: "correo-fac", id: "correo-fac", hidden: true }, h("label", { class: "chk-correo" }, correoFacChk, h("span", {}, "Enviar factura por correo")), correoFacCampo, correoConsent);
    function correoFacNota() {
      const t = correoFac.texto.trim(); correoFacNotaEl.className = !correoFac.activo || correoFacOk() ? "campo-ayuda" : "err";
      const cd = dg.correoDigifact ?? {}, enTest = cd.ambiente !== "PRODUCCION";   // el ambiente lo informa el servidor (falla cerrado: sin dato = pruebas)
      if (correoFac.activo && t && correoFacOk() && enTest) {
        const e = cons.estadoDe(t);
        correoFacNotaEl.textContent = e === "requerido" ? "Confirma abajo al destinatario para poder certificar (vale 30 días)." : e === "ok" ? "Destinatario de pruebas confirmado." : e === "consultando" ? "Comprobando el destinatario…" : "Ambiente de pruebas: el destinatario de PRUEBA debe estar confirmado.";
        return;
      }   // el servidor pide la confirmación si hace falta (consentimiento declarado); no hay lista que administrar
      correoFacNotaEl.textContent = !correoFac.activo ? "" : !t ? "Escribe el correo del destinatario (el cliente no tiene uno registrado)." : correoFacOk() ? "" : "Escribe un correo válido (hasta 50 caracteres).";   // en producción no hay advertencia de lista
    }
    function pintarCorreoFac() {
      const aplica = aplicaCorreoFac(); correoCaja.hidden = !aplica;
      const aWa = aplicaWa(); wa.actualizar(f.cliente_id ?? "nuevo", aWa); if (aWa && !wa.nodo.isConnected) cardDatos.append(wa.nodo); else if (!aWa) wa.nodo.remove();
      if (!aplica) { correoFac.activo = false; correoFacChk.checked = false; correoFacCampo.hidden = true; correoCaja.remove(); return; }   // fuera de la página cuando no aplica
      if (!correoCaja.isConnected) cardDatos.insertBefore(correoCaja, wa.nodo.isConnected ? wa.nodo : null);
      const cli = f.cliente_id ?? "nuevo";
      if (correoFac.cli !== cli) { correoFac.cli = cli; correoFac.texto = est.clientes.find((x) => x.id === f.cliente_id)?.email ?? ""; correoFacEntrada.value = correoFac.texto; correoFacNota(); programarConsent(); }   // jamás se conserva el correo de OTRO cliente
    }
    const extraCorreoSolo = () => (correoFac.activo && aplicaCorreoFac() ? { enviar_correo: true, correo: correoFac.texto.trim() } : {});
    // WhatsApp al certificar (Cloud API de Meta): sale DESPUÉS de la certificación, en segundo plano; nunca la demora ni la bloquea. Solo aparece si el servidor lo habilita.
    const wa = cajaWhatsAppFactura({ telefonoCliente: (id) => est.clientes.find((x) => x.id === id)?.telefono ?? "" });
    const aplicaWa = () => certificaEnTest() && doc.estado_fiscal === "ninguno" && ["borrador", "revisado"].includes(doc.estado_preparacion);   // no depende de que el correo esté habilitado
    const extraCorreoFac = () => ({ ...extraCorreoSolo(), ...(aplicaWa() ? wa.extra() : {}) });
    let certificando = false, guardandoParaCertificar = false;
    // Sin ventana intermedia: pulsar «Certificar en TEST» ES la confirmación (el servidor sigue exigiendo la palabra, la referencia y la huella de la preparación, que aquí se rellenan con lo que él mismo devolvió).
    // El botón informa el avance (Revisando… · Preparando… · Certificando…) y se miden por separado los tiempos de NEXA y de Digifact.
    const progreso = (t) => { const b = document.getElementById("guardar-certificar") ?? document.getElementById("certificar-test"); if (b) { b.disabled = true; b.replaceChildren(icono("shield"), h("span", {}, t)); } };
    async function certificarEnTest(unico = false) {
      if (certificando) return;
      globalThis.__felPanel = {}; const M = globalThis.__felMedida ??= { t0: performance.now(), reg: [] };   // si no vino de «Guardar y certificar» (botón directo), la medición empieza aquí
      M.pantallaMs = M.tFinPet ? performance.now() - M.tFinPet : 0;   // de la respuesta del guardado hasta aquí: aviso, recarga del estado, nueva pantalla y sus lecturas
      const tCo = performance.now(); const consOk = unico ? true : await consentimientoListo(); M.consent2Ms = unico ? 0 : performance.now() - tCo;   // en la solicitud unificada el consentimiento ya se comprobó UNA vez
      if (!consOk) { globalThis.__felMedida = null; return; }   // el destinatario necesita confirmación: se pide en el formulario, sin llamar al servidor
      certificando = true; err.textContent = "";
      const t0 = performance.now();
      try {
        progreso("Certificando…");
        if (!unico && doc.estado_preparacion === "borrador" && !ctx.tiene("borradores.revisar")) { err.textContent = "Tu rol no puede marcar el documento como revisado, paso previo a certificar. El borrador quedó guardado."; return; }
        const extra = extraCorreoFac();
        if (!unico && extra.enviar_correo && !correoFacOk()) { await recargar(undefined, { sinEstado: true }); err.textContent = "Escribe un correo válido o desmarca «Enviar factura por correo». El documento quedó guardado."; return; }
        // UNA sola petición: el servidor revisa (si hace falta), prepara y certifica con los mismos controles de siempre (antes eran tres viajes seguidos). El éxito se muestra solo cuando vuelve la confirmación fiscal.
        const tC = performance.now();
        // si hay un calentamiento en curso o vencido (p. ej. el teléfono pausó los temporizadores con la pestaña en segundo plano), se completa justo antes de certificar con espera MÁXIMA de 6 s (continúa antes si termina o si ya estaba caliente; reutiliza la solicitud en curso)
        const cal = certificaEnTest() ? await calentamiento.asegurar() : { resultado: "omitido", esperaMs: 0, terminoAntes: true, topeAlcanzado: false, tiempoDesdeOkMs: null };
        const tPet = performance.now();
        let r;
        if (unico) {   // UNA sola solicitud: guardar + revisar + preparar + certificar (el servidor reutiliza «guardar» y «certificar-todo»); el documento guardado vuelve en la respuesta
          const cu = cuerpoGuardar(), sol = await solicitudPara(cu, extra);   // el identificador sobrevive a una recarga de la página si se repite EXACTAMENTE la misma factura
          r = await api.digifactGuardarCertificar({ ...cu, solicitud: sol, certificacion: { confirmacion: CONFIRMACION_TEST, formatos: FORMATOS_CERT, ...extra } }); limpiarSolicitud(); M.idem = r.idempotencia;
          const det = r.documento_actualizado ?? r.documento_guardado; if (det) { adoptarGuardado(det); r.documento_actualizado = det; }
        } else r = await api.digifactCertificarTodo(doc.id, { version: doc.version, confirmacion: CONFIRMACION_TEST, formatos: FORMATOS_CERT, ...extra });
        const petMs = performance.now() - tPet, totalCert = performance.now() - tC, dfx = Number(r.tiempoDigifactMs ?? 0);
        const tR = performance.now(); globalThis.__felPostCert = r.documento_actualizado?.documento?.id ?? doc.id; try { await recargar(r.documento_actualizado, { sinEstado: true }); } finally { globalThis.__felPostCert = null; }   // el servidor ya devolvió el documento: sin otra lectura
        const total = performance.now() - t0, nexa = Math.max(0, total - dfx);
        globalThis.__felTiempos = { doc: doc.id, totalMs: Math.round(total), digifactMs: Math.round(dfx), nexaMs: Math.round(nexa), preparacionMs: 0, certificarMs: Math.round(totalCert), recargaMs: Math.round(performance.now() - tR) };
        console.info("Certificación (ms)", globalThis.__felTiempos);
        if (certificaEnTest()) {   // medición ligera (solo números): de «Certificar» a resultado visible, por etapas; lo no medido NO se atribuye al teléfono
          const pres = performance.now() - tR, srv = Number(r.prevueloMs ?? 0) + dfx;
          const med = resumenMedida(M), tRes = performance.now(), nAntes = M.reg.length; M.enviando = true;
          // UN solo evento: se envía 1,5 s después del resultado para contar TAMBIÉN las lecturas que dispara la pantalla ya pintada y el instante en que la interfaz quedó realmente disponible
          requestAnimationFrame(() => setTimeout(() => { const post = M.reg.slice(nAntes), listo = Math.max(tRes, ...post.map((x) => x.fin ?? 0)) - M.t0; globalThis.__felMedida = null; calentamiento.enviarMedicion({ ...med, nPostPeticiones: post.length, postOps: Object.entries(post.reduce((a, x) => { a[x.n] = (a[x.n] ?? 0) + 1; return a; }, {})).map(([x, y]) => `${x}:${y}`).join(","), listoMs: listo, ...panelMarcas(M), totalPulsarMs: tRes - M.t0 + 0, evento: "certificacion", resultado: cal.resultado, terminoAntes: cal.terminoAntes, topeAlcanzado: cal.topeAlcanzado, esperaMs: cal.esperaMs, tiempoDesdeOkMs: cal.tiempoDesdeOkMs ?? undefined, totalMs: tRes - t0, redMs: Math.max(0, petMs - srv), preparacionMs: Number(r.prevueloMs ?? 0), digifactMs: dfx, certificacionMs: petMs, presentacionMs: pres }); }, 1500));
        }
        const op = r.operacion?.estado;
        if (r.error) err.textContent = `No se envió a Digifact: ${r.error.mensaje} El documento quedó guardado.`;
        else if (op === "certificada") { if (r.reutilizada) toast(tAmb("Este documento ya estaba certificado en TEST.", "Este documento ya estaba certificado.")); avisoLimite(r.uso_mes); }   // la confirmación se muestra dentro de la pantalla (tarjeta «Documento emitido»), sin avisos ni ventanas
        else if (op === "rechazada") err.textContent = `${tAmb("Digifact TEST", "Digifact")} rechazó el documento: ${r.operacion?.resultado?.mensaje ?? ""} El documento quedó guardado.`;
        else err.textContent = tAmb("No se sabe si Digifact TEST lo certificó. El documento quedó guardado y BLOQUEADO para no duplicarlo: usa «Consultar a Digifact» en el panel de abajo.", "No se sabe si Digifact lo certificó. El documento quedó guardado y BLOQUEADO para no duplicarlo: usa «Consultar a Digifact» en el panel de abajo.");
      } catch (e) {
        const dg = e?.detalle?.documento_guardado;   // la solicitud unificada guardó el documento y la certificación falló: se recupera el guardado desde la respuesta (sin otra lectura)
        if (e?.status > 0) limpiarSolicitud();   // respuesta definitiva del servidor: no se reutiliza la solicitud (sin respuesta —conexión perdida— se conserva para el reintento)
        if (dg) { adoptarGuardado(dg); try { await recargar(dg, { sinEstado: true }); } catch { /* se queda la pantalla */ } }
        else if (doc.id) { try { await recargar(undefined, { sinEstado: true }); } catch { /* se queda la pantalla */ } }   // primero se recarga (limpia los mensajes)
        else { err.textContent = ""; }
        if (e?.codigo === "consentimiento_requerido") {   // TEST: confirmación compacta en el mismo lugar del correo; al confirmar, la certificación continúa sola
          err.textContent = ""; correoConsent.replaceChildren(cajaConsentimiento({ datos: e.detalle?.consentimiento, destinatario: correoFac.texto.trim(), alConfirmar: async (r) => { correoConsent.replaceChildren(); cons.marcarConfirmado(correoFac.texto, r); await certificarEnTest(); } }));
          correoConsent.scrollIntoView?.({ block: "center" }); return;
        }
        err.textContent = (unico && !dg) ? `${mensajeError(e)}${e?.codigo === "red" ? " Vuelve a pulsar el botón: se reutiliza la misma solicitud para no duplicar la factura." : ""}` : `${mensajeError(e)} El documento quedó guardado.`; err.scrollIntoView?.({ block: "center" });   // el aviso (p. ej. tope por día) queda a la vista, no escondido bajo el botón fijo
      }
      finally { certificando = false; if (!M.enviando) globalThis.__felMedida = null; if (M.estadoPendiente) { M.estadoPendiente = false; ctx.marcarEstadoViejo?.(); }   // SIN solicitud: el estado general (catálogos) se marca desactualizado y se vuelve a pedir solo al entrar a «Nueva factura», clientes, conceptos o configuración
        const b2 = document.getElementById("guardar-certificar") ?? document.getElementById("certificar-test"); if (b2) b2.disabled = consBloquea(); }
    }
    async function guardarYCertificar() {
      if (guardandoParaCertificar || certificando) return;
      guardandoParaCertificar = true;
      globalThis.__felPanel = {}; const M = globalThis.__felMedida = { t0: performance.now(), reg: [] };   // instante exacto de «Guardar y certificar»
      { const tq = globalThis.__felToqueCert; M.toqueMs = tq && M.t0 - tq < 3000 ? Math.round(M.t0 - tq) : undefined; globalThis.__felToqueCert = 0; }   // retraso entre el toque y este manejador (antes quedaba FUERA del cronómetro)
      const b = document.getElementById("guardar-certificar"); if (b) b.disabled = true;
      const etiqueta = b ? [...b.childNodes] : [];   // para restaurar el botón si al final no se certifica
      let certificado = false;
      try {
        if (!(await consentimientoListo())) { globalThis.__felMedida = null; return; }
        progreso("Certificando…");   // el indicador queda fijo desde que se pulsa hasta el resultado
        certificado = true;   // antes de guardar: si falta confirmar al destinatario, no se guarda ni se certifica todavía
        M.consentMs = performance.now() - M.t0;
        {   // solicitud UNIFICADA cuando todo está en orden (la pantalla y el servidor aplican las mismas validaciones); si no (p. ej. falta el permiso de revisar o el correo es inválido), se usa el camino de siempre: guarda el borrador y explica
          const ex = extraCorreoFac(), unificable = certificaEnTest() && !(doc.estado_preparacion === "borrador" && !ctx.tiene("borradores.revisar")) && !(ex.enviar_correo && !correoFacOk()) && (!doc.id || ["borrador", "revisado"].includes(doc.estado_preparacion));
          if (unificable) { const tV = performance.now(); if (!listoParaGuardar()) { globalThis.__felMedida = null; certificado = false; return; } M.validMs = performance.now() - tV; await certificarEnTest(true); return; }
        }
        const r = await guardar({ certificar: true }); if (!r) { globalThis.__felMedida = null; certificado = false; return; } if (certificarPendiente) return;   // documento nuevo: la pantalla se vuelve a abrir y certifica desde ahí (el reloj de la medición sigue)
        await certificarEnTest();
      } finally { guardandoParaCertificar = false; if (b?.isConnected) { if (!certificado && etiqueta.length) b.replaceChildren(...etiqueta); b.disabled = consBloquea(); } }
    }

    // ---------------------------------------------------------------- barra: una acción principal + «Más acciones»
    let cerrarMenu = () => {};
    function pintarBarra() {
      cerrarMenu(); pintarIndicador();
      const ed = editable(), prep = doc.estado_preparacion;
      const puedeRevisar = doc.id && prep === "borrador" && doc.estado_fiscal === "ninguno" && ctx.tiene("borradores.revisar");
      let principal;
      let secundaria = null;
      if (ed && (sucio || !doc.id) && puedeCertificarAhora()) {   // dos acciones claras: guardar solo, o guardar y certificar en TEST
        principal = boton(tAmb("Certificar en TEST", "Certificar"), { icon: "shield", id: "guardar-certificar", disabled: consBloquea(), onclick: guardarYCertificar });
        secundaria = boton("Guardar", { tipo: "sec", id: "guardar", onclick: () => guardar() });
      } else if (ed && (sucio || !doc.id)) principal = boton(doc.id ? "Guardar cambios" : "Guardar borrador", { icon: "check", id: "guardar", onclick: () => guardar() });
      else if (doc.id && !sucio && puedeCertificarAhora() && ["borrador", "revisado"].includes(prep)) principal = boton(tAmb("Certificar en TEST", "Certificar"), { icon: "shield", id: "certificar-test", disabled: consBloquea(), onclick: () => certificarEnTest() });
      else if (puedeRevisar) principal = boton("Marcar como revisado", { icon: "circleCheck", id: "revisar", onclick: () => cambiar("revisado") });
      else principal = boton("Vista previa e impresión", { icon: "eye", id: "ver-previa", onclick: abrirPrevia });
      // Sin menú «Más»: acción principal a todo el ancho, debajo las secundarias (Guardar borrador · Vista previa) y, en texto discreto, las acciones propias del documento.
      const btn2 = (t, ik, id, fn, off, tip) => boton(t, { tipo: "sec", icon: ik, id, onclick: fn, disabled: !!off, title: off ? tip : null });
      const previa = principal.id === "ver-previa" ? null : btn2("Vista previa", "eye", "mi-previa", abrirPrevia);
      const extra = [];
      const enlace = (t, id, fn, off, tip, peligro) => h("button", { type: "button", class: `enlace-doc${peligro ? " mi-peligro" : ""}`, id, disabled: !!off, title: off ? tip : null, onclick: fn }, t);
      if (puedeRevisar) extra.push(enlace("Validar con el proveedor", "mi-validar", validar, sucio, "Guarda los cambios antes de validar"));
      if (puedeRevisar && principal.id !== "revisar") extra.push(enlace("Marcar como revisado", "mi-revisar", () => cambiar("revisado"), sucio, "Guarda los cambios antes de revisar"));
      if (doc.id && prep === "revisado" && doc.estado_fiscal === "ninguno" && ctx.tiene("borradores.editar")) extra.push(enlace("Volver a borrador", "mi-borrador", () => cambiar("borrador")));
      if (doc.id && prep !== "archivado" && doc.estado_fiscal === "ninguno" && ctx.tiene("borradores.archivar")) extra.push(enlace("Archivar", "mi-archivar", archivar, false, "", true));
      extra.unshift(enlace("Volver a documentos", "mi-volver", () => ctx.ir("/")));
      poner(barra, sucio && doc.id ? h("span", { class: "sucio" }, "Cambios sin guardar") : null, principal, h("div", { class: "acciones-sec" }, secundaria, previa));
      poner(accionesDoc, ...extra.map((x) => { x.setAttribute("role", "menuitem"); x.addEventListener("click", () => cerrarMenuDoc()); return x; }));   // menú «…» de la cabecera: no ocupa espacio en la pantalla
    }
    // Solo el texto del indicador «Datos completos…»: se llama en cada cambio (cada tecla), así que NO reconstruye el panel de proceso ni hace lecturas de red.
    function pintarIndicador() {
      const el = document.getElementById("estado-cert"); if (!el) return;
      const n = problemas().length, t = n ? `${n} dato${n > 1 ? "s" : ""} por completar` : tAmb("Datos completos · Listo para certificar (prueba en Digifact TEST, sin valor fiscal)", "Datos completos · Listo para certificar ante la SAT");
      if (el.textContent !== t) { el.textContent = t; el.className = `estado-cert-compacto ${n ? "mut" : "ok-val"}`; }
    }
    function pintarProceso() {
      proceso.hidden = !doc.id;   // un borrador nuevo no tiene aún proceso fiscal que mostrar
      proceso.classList.toggle("proceso-emitido", !!doc.id && doc.estado_fiscal === "certificado");
      if (doc.id && doc.estado_fiscal === "certificado") {   // pantalla posterior a la certificación: resultado y entrega arriba; el detalle fiscal queda plegado
        const comun = { ctx, det: d, sucio: () => sucio, recargar, avisar: (t, tipo) => toast(t, tipo), mostrarError: (e) => { err.textContent = e ? mensajeError(e) : ""; } };
        const tarjeta = tarjetaEmitido({ ctx, doc, abrirPrevia, nueva: () => ctx.ir("/nueva"), volver: () => ctx.ir("/") });
        poner(proceso, tarjeta, panelProceso(comun));   // el detalle fiscal sigue visible debajo: anular, conciliar y enviar por correo no quedan ocultos
        return;
      }
      poner(proceso, puedeCertificarAhora() ? (() => { const n = problemas().length; return h("p", { class: `estado-cert-compacto ${n ? "mut" : "ok-val"}`, id: "estado-cert", role: "status" }, n ? `${n} dato${n > 1 ? "s" : ""} por completar` : tAmb("Datos completos · Listo para certificar (prueba en Digifact TEST, sin valor fiscal)", "Datos completos · Listo para certificar ante la SAT")); })() : doc.id ? panelProceso({ ctx, det: d, sucio: () => sucio, recargar, avisar: (t, tipo) => toast(t, tipo), mostrarError: (e) => { err.textContent = mensajeError(e); } }) : h("div", { class: "card" }, h("h2", { class: "card-t" }, "Proceso"), h("p", { class: "mut" }, "Guarda el borrador para poder validarlo, revisarlo y enviarlo a la certificación simulada.")));
    }

    // ---------------------------------------------------------------- acciones
    async function recargar(nuevo, opc = {}) {
      d = nuevo ?? await api.documento(doc.id); doc = d.documento; f = inicial(); sucio = false; intentoGuardar = false; err.textContent = "";
      if (!opc.sinEstado) await ctx.recargarEstado();   // el estado general (clientes, conceptos…) no cambia al revisar ni al certificar: se evita una lectura completa
      todo();
    }
    const listoParaGuardar = () => { err.textContent = ""; intentoGuardar = true; const ps = problemas(); pintarTotales(); if (ps.length) { err.textContent = ps[0]; return false; } return true; };   // las mismas validaciones de siempre, antes de tocar el servidor
      const cuerpoGuardar = () => ({ id: doc.id, version: doc.version, establecimiento_id: f.establecimiento_id, fecha: f.fecha, observaciones: f.observaciones, lineas: lineasConConcepto(f.lineas, est.conceptos),
          tipo_dte: f.tipo_dte, documento_origen_id: f.documento_origen_id || undefined, motivo_ajuste: f.motivo_ajuste || undefined, tipo_recibo: f.tipo_recibo || undefined,
          ...(f.nuevo ? { cliente_nuevo: { tipo_identificacion: f.tipo, numero_identificacion: f.numero, nombre: (nit.editado || !ctrl?.interno?.auto) ? mayus(f.nombre) : f.nombre } } : { cliente_id: f.cliente_id }) });
    // el documento guardado (viene del servidor) pasa a ser el de esta pantalla SIN reconstruirla: dirección, cliente nuevo en memoria y recarga del estado general al final
    function adoptarGuardado(det) { const cid = det.documento.cliente_id; if (f.nuevo && cid && !ctx.estado.clientes.some((c) => c.id === cid)) ctx.estado.clientes.push({ id: cid, tipo_identificacion: f.tipo, numero_identificacion: f.numero, nombre: f.nombre, direccion: null, email: null, telefono: null, frecuente: false }); if (!doc.id) history.replaceState(null, "", `#/f/${det.documento.id}`); const MU = globalThis.__felMedida; if (MU) MU.estadoPendiente = true; }
    async function guardar(opc = {}) {
      const tG0 = performance.now(); if (!listoParaGuardar()) return null;
      const b = document.getElementById("guardar"); if (b) b.disabled = true;
      try {
        const nuevo = !doc.id;
        const cuerpo = cuerpoGuardar();
        const MG = globalThis.__felMedida; if (MG) MG.validMs = performance.now() - tG0;
        const tPet = performance.now(), r = await api.guardar(cuerpo); if (MG) { MG.tFinPet = performance.now(); MG.guardarPetMs = MG.tFinPet - tPet; }
        if (opc.certificar) {   // «Guardar y certificar»: se certifica en ESTA MISMA pantalla con el documento que devuelve el guardado (sin navegar, sin reconstruir el formulario, sin volver a leer el documento ni las lecturas de la pantalla); el estado general se recarga DESPUÉS del resultado
          if (nuevo) { const cid = r.documento.cliente_id; if (f.nuevo && cid && !ctx.estado.clientes.some((c) => c.id === cid)) ctx.estado.clientes.push({ id: cid, tipo_identificacion: f.tipo, numero_identificacion: f.numero, nombre: f.nombre, direccion: null, email: null, telefono: null, frecuente: false }); history.replaceState(null, "", `#/f/${r.documento.id}`); }
          d = r; doc = r.documento; sucio = false; if (MG) MG.estadoPendiente = true; return r;
        }
        if (nuevo && opc.certificar) {   // camino rápido de «Guardar y certificar»: no se espera la recarga del estado general ni se vuelve a pedir el documento (ya viene en la respuesta); la certificación sale de inmediato
          const cid = r.documento.cliente_id; if (f.nuevo && cid && !ctx.estado.clientes.some((c) => c.id === cid)) ctx.estado.clientes.push({ id: cid, tipo_identificacion: f.tipo, numero_identificacion: f.numero, nombre: f.nombre, direccion: null, email: null, telefono: null, frecuente: false });
          detallePrecargado = r; ctx.recargarEstado().catch(() => {});   // el estado se refresca en segundo plano
        } else await ctx.recargarEstado();
        toast(`Borrador ${codigoBorrador(r.documento.numero_borrador)} guardado`);
        if (nuevo) { if (opc.previa) previaPendiente = r.documento.id; if (opc.certificar) { certificarPendiente = r.documento.id; correoPendiente = { activo: correoFac.activo, texto: correoFac.texto }; } ctx.ir(`/f/${r.documento.id}`, { reemplazar: true }); return r; }
        await recargar(r); return r;
      } catch (e) { err.textContent = mensajeError(e); if (e.codigo === "FEL_CONFLICTO" || e.status === 409) err.append(" ", h("button", { type: "button", class: "link", onclick: () => recargar() }, "Recargar")); if (b) b.disabled = false; return null; }
    }
    async function validar() {
      err.textContent = "";
      try { const r = await api.validar(doc.id); r.ok ? toast(f.tipo_dte === "FACT" ? "El proveedor simulado valida el documento" : `El proveedor simulado valida el documento (${tipoActual()?.nombre ?? ""}: en pruebas, aún no se certifica)`) : (err.textContent = `El proveedor no valida el documento: ${r.errores.map((x) => x.mensaje).join(" · ")}`); } catch (e) { err.textContent = mensajeError(e); }
    }
    async function cambiar(estado, motivo) {
      err.textContent = "";
      try { const r = await api.estadoPreparacion(doc.id, estado, doc.version, motivo); toast(estado === "revisado" ? "Marcado como revisado: el contenido queda congelado" : estado === "archivado" ? "Factura archivada" : "Vuelve a ser borrador"); await recargar(r); } catch (e) { err.textContent = mensajeError(e); }
    }
    async function archivar() { const m = await pedirMotivo({ titulo: "Archivar factura", texto: "Archivar es una decisión interna: no es una anulación fiscal.", confirmar: "Archivar" }); if (m) cambiar("archivado", m); }

    const barraTipo = h("div", { class: "tipo-fila" }), cardTipo = h("div", { class: "tipo-card-cont" });
    function pintarTipo() {
      poner(barraTipo, selectorTipo({ tipos, f, editable: editable(), alCambiar: (c) => { aplicarTipo(f, tipos, c); if (!tipoPorCodigo(tipos, c)?.requiere_origen) nit.render = null; sucio = true; todo(); } }));
      poner(cardTipo, panelTipo({ tipos, f, editable: editable(), ctx, cambio: () => { sucio = true; pintarBarra(); pintarTotales(); },
        aplicarOrigen: (c) => { if (c) { f.cliente_id = c.cliente_id; f.nuevo = false; } nit.render = null; pintarReceptor(); poner(cardDatos, cuerpoReceptor); } }));
    }
    const avisoDoc = h("div", { class: "aviso-doc" });   // se vuelve a pintar con cada cambio de estado (anulación, conciliación…)
    function pintarAviso() { poner(avisoDoc, !editable() && doc.id ? h("p", { class: "aviso" }, icono("lock"), h("span", {}, doc.estado_fiscal === "anulado" ? "Documento ANULADO (simulación): es definitivo y no se puede editar ni volver a emitir." : doc.estado_fiscal === "anulacion_solicitada" ? "Anulación solicitada: queda pendiente de conciliar con el proveedor. El documento no se puede editar." : doc.estado_fiscal !== "ninguno" ? tAmb("Este documento tiene vida fiscal (simulada) y su contenido ya no se puede editar.", "Documento certificado ante la SAT: su contenido ya no se puede editar.") : doc.estado_preparacion === "borrador" ? "Tu rol no permite editar este borrador." : "El contenido está congelado porque fue revisado. Vuelve a borrador para editarlo.")) : null); }
    function todo() {
      pintarAviso(); pintarCab(); pintarTipo(); pintarReceptor(); pintarLineas(); pintarBarra(); pintarProceso();
      poner(cardDatos, cuerpoReceptor); pintarCorreoFac();
      poner(cardItems,
        h("div", { class: "items-cab" }, tituloItems, editable() ? h("button", { type: "button", class: "btn-agregar-item", id: "agregar-item", onclick: () => abrirEditor(-1) }, icono("plus"), h("span", {}, "Agregar")) : null),
        editable() ? h("div", { class: "campo-ico campo-escaner" }, icono("scanBarcode"), campoScan) : null, buscadorProducto(), cuerpoLineas);
    }
    todo();
    // no perder lo escrito por un cierre o una recarga accidental de la página
    const avisoSalir = (e) => { if (!document.body.contains(raiz)) { window.removeEventListener("beforeunload", avisoSalir); return; } if (sucio && editable()) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", avisoSalir);
    if (doc.id && previaPendiente === doc.id) { previaPendiente = null; setTimeout(mostrarPrevia, 0); }   // venía de «Vista previa» con un documento nuevo: ya está guardado
    if (doc.id && globalThis.__felCorreo === doc.id) {   // viene del atajo «Correo» del historial: se lleva al campo del destinatario del bloque de correo cuando esté listo
      globalThis.__felCorreo = null; let intentos = 0; const t = setInterval(() => { const b = document.getElementById("correo-posterior-destinatario"); if (b) { clearInterval(t); b.scrollIntoView?.({ block: "center" }); b.focus(); } else if (++intentos > 40) clearInterval(t); }, 150);
    }
    if (doc.id && certificarPendiente === doc.id) {
      certificarPendiente = null;
      if (correoPendiente) { Object.assign(correoFac, correoPendiente, { cli: f.cliente_id ?? "nuevo" }); correoFacChk.checked = correoFac.activo; correoFacEntrada.value = correoFac.texto; correoFacCampo.hidden = !correoFac.activo; correoFacNota(); correoPendiente = null; }
      setTimeout(certificarEnTest, 0);
    }   // venía de «Guardar y certificar»
    const resumen = h("aside", { class: "card totales resumen" }, totales, err, barra);   // total, avisos y acciones en UNA tarjeta, dentro del flujo (nada fijo que tape campos o la navegación)
    return h("div", { class: "pf" }, cab, barraTipo,
      avisoDoc,
      h("div", { class: "doc-grid" }, cardTipo, cardDatos, cardItems, resumen, proceso));
  }
}
