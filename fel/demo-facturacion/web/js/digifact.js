// Panel «Digifact TEST» de una factura. El navegador SOLO habla con la API de NEXA (misma sesión); jamás con Digifact, y nunca recibe credenciales ni tokens.
// Certificar exige tres pasos manuales: Validar → Preparar (muestra referencia y huella) → escribir la confirmación y repetir referencia y huella.
import { tAmb, enProduccion } from "./ambiente.js";
import { h, boton, insignia, campo, mensajeError, poner, modal, toast } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";
import { descargarArchivo } from "./descarga.js";
import { cajaConsentimiento, controlConsentimiento } from "./consentimiento.js";
import { abrirReenvioCorreo, puedeEnviarPorCorreo } from "./correo_reenvio.js";
import { bloquePlazo, confirmarAnulacion, plazoBloquea } from "./anular.js";

const MOTIVO_POST = { http_503: "Digifact no respondió a tiempo.", tiempo_agotado: "Digifact no respondió a tiempo.", red: "No hubo conexión con Digifact.", direccion_invalida: "Digifact no aceptó la dirección." };
const MOTIVOS_DUDA = { timeout: "tiempo agotado", corte: "conexión cortada", respuesta_ilegible: "respuesta ilegible", codigo_no_mapeado: "código no reconocido", limite_o_caida: "límite o caída del servicio", excepcion_del_adaptador: "error del adaptador", proceso_interrumpido: "el envío se interrumpió", ya_existia_en_digifact: "Digifact ya tenía esta referencia", referencia_ya_certificada: "Digifact ya tenía esta referencia certificada" };
const TONO = { preparada: "azul", enviando: "ambar", certificada: "verde", rechazada: "rojo", desconocida: "ambar", no_enviada: "gris" };
const NOMBRE = { preparada: "Preparada (nada enviado)", enviando: "Enviando", get certificada() { return tAmb("Certificada en TEST", "Certificada"); }, rechazada: "Rechazada (confirmado)", desconocida: "Por verificar", no_enviada: "No enviada" };

export function panelDigifact({ ctx, doc, recargar, mostrarError }) {
  const cuerpo = h("div", {});
  const tarjeta = h("div", { class: "card", "data-panel": "digifact-test" }, h("h2", { class: "card-t" }, tAmb("Digifact TEST · certificación real de pruebas", "Digifact · certificación ante la SAT")), cuerpo);
  const puedeVer = ctx.tiene("fiscal.ver"), puedeCert = ctx.tiene("fiscal.certificar");
  let ocupado = false, preparacion = null, resultadoValidar = null, aviso = "", info = "", temporizador = null;
  const conf = { texto: "", referencia: "", huella: "" };
  // «Enviar factura por correo»: lo envía DIGIFACT al certificar, con su plantilla. Apagado por defecto; el correo sale del cliente (lo trae el SERVIDOR, solo de la empresa de la sesión) y se puede editar. El servidor valida el permiso, la lista de destinatarios de prueba y el formato.
  // «clienteVisto»: el cliente del que se tomó el correo. Si el cliente del documento cambia, se descarta el correo anterior (escrito o prellenado), se apaga la casilla y se pide preparar de nuevo: nunca se conserva el correo de otro cliente.
  const correo = { activo: false, texto: "", editado: false }; let origen = null, clienteVisto = "?";
  const RE_CORREO = /^[^\s@<>,;'"()\[\]\\]{1,40}@[A-Za-z0-9.-]{1,40}\.[A-Za-z]{2,10}$/;
  const correoOk = () => correo.texto.trim().length <= 50 && RE_CORREO.test(correo.texto.trim());
  const extraCorreo = () => (correo.activo ? { enviar_correo: true, correo: correo.texto.trim() } : {});
  // CONSENTIMIENTO (solo TEST) en el formulario: se consulta al escribir el correo (con espera); si falta confirmar, la caja aparece aquí y las acciones quedan bloqueadas con una explicación corta. El servidor sigue decidiendo (409).
  let enTestPanel = true;   // lo informa el servidor en cada repintado (falla cerrado: sin dato = pruebas)
  const cons = controlConsentimiento({ alCambiar: () => { pintarCons(); refrescarReglas(); } });
  const consAplica = () => correo.activo && correoOk() && enTestPanel;
  const consBloquea = () => consAplica() && cons.estadoDe(correo.texto) === "requerido";
  const programarCons = () => cons.programar(correo.texto, consAplica());
  const consEl = h("div", { id: "digifact-consentimiento" });
  function pintarCons() {
    if (!consAplica()) { consEl.replaceChildren(); return; }
    const e = cons.estadoDe(correo.texto), caja = e === "requerido" ? cons.cajaPara(correo.texto) : null;
    if (caja) { if (consEl.firstChild !== caja) consEl.replaceChildren(caja); return; }
    if (e === "consultando") { if (!consEl.querySelector("#digifact-consultando")) consEl.replaceChildren(h("small", { class: "campo-ayuda", id: "digifact-consultando", role: "status" }, "Comprobando el destinatario…")); return; }
    consEl.replaceChildren();
  }
  const sinCorreoValido = () => correo.activo && (!correoOk() || consBloquea());
  const mascara = (c) => { const [u, dm] = c.split("@"); return `${(u ?? "").slice(0, 1)}***@${dm ?? ""}`; };
  const cuandoGt = (iso) => { const f = new Date(iso); return Number.isNaN(f.getTime()) ? "—" : `${f.toLocaleString("es-GT", { timeZone: "America/Guatemala", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} (hora de Guatemala)`; };
  const conVigencia = (p) => ({ ...p, vigenteHasta: Date.now() + (p.caducaEnMs ?? 0) });
  const vencida = (p) => !!p?.vigenteHasta && Date.now() > p.vigenteHasta;
  const horaGt = (ms) => new Date(ms).toLocaleTimeString("es-GT", { timeZone: "America/Guatemala", hour: "2-digit", minute: "2-digit", hour12: false });
  const vigenciaTexto = (p) => (p?.vigenteHasta ? `${horaGt(p.vigenteHasta)} (hora de Guatemala)${p.renovaciones ? ` · renovada ${p.renovaciones} ${p.renovaciones === 1 ? "vez" : "veces"}` : ""}` : "—");
  const infoPrep = (p) => (p.renovada ? "La preparación había vencido y se RENOVÓ: misma operación, referencia y huella. No se envió nada ni se autorizó nada." : "");
  const reglas = [];   // [elemento, () => deshabilitado]: se reevalúan al escribir el correo, sin volver a pintar
  const textos = [];   // funciones que repintan textos que dependen del correo (p. ej. el resumen de la preparación)
  const refrescarReglas = () => { reglas.forEach(([el, f]) => { el.disabled = f(); }); textos.forEach((f) => f()); };
  const controlCorreo = () => {
    const entrada = h("input", { type: "email", inputmode: "email", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: 50, id: "digifact-correo", "aria-label": "Correo del destinatario", placeholder: "correo@ejemplo.com", value: correo.texto });
    const nota = h("small", { class: "campo-ayuda", id: "digifact-correo-nota", role: "status" });
    const bloque = h("div", { class: "form", id: "digifact-correo-campo", hidden: !correo.activo }, campo("Correo del destinatario", entrada), nota);
    const pintarNota = () => { const t = correo.texto.trim(); nota.className = correoOk() ? "campo-ayuda" : "err"; nota.textContent = !t ? (origen?.consumidorFinal ? "Consumidor Final: el correo es opcional. Escríbelo si quieres enviar la factura." : origen?.registradoNoValido ? "El correo registrado del cliente no es válido: escribe otro." : "El cliente no tiene correo registrado: escríbelo.") : !correoOk() ? "Escribe un correo válido (hasta 50 caracteres)." : !correo.editado && origen?.correo && t === origen.correo ? "Tomado del cliente: puedes editarlo." : "Correo escrito por ti."; };
    entrada.addEventListener("input", () => { correo.texto = entrada.value; correo.editado = correo.texto.trim() !== (origen?.correo ?? ""); pintarNota(); refrescarReglas(); programarCons(); });
    const chk = h("input", { type: "checkbox", id: "digifact-correo-chk", checked: correo.activo, onchange: (e) => { correo.activo = e.target.checked; bloque.hidden = !correo.activo; chkCaja.classList.toggle("on", correo.activo); pintarNota(); refrescarReglas(); programarCons(); } });
    const chkCaja = h("label", { class: `chk-correo${correo.activo ? " on" : ""}` }, chk, h("span", {}, h("b", {}, "Enviar factura por correo"), h("small", {}, "Digifact envía el correo al certificar, con su plantilla (PDF y XML). En pruebas solo a correos autorizados.")));
    pintarNota();
    programarCons(); pintarCons();   // al repintar el panel se conserva lo ya consultado (caché de la sesión)
    return h("div", { class: "correo-dg" }, chkCaja, bloque, consEl, pendConsent ? cajaConsentimiento({ datos: pendConsent.datos, destinatario: pendConsent.destinatario, alConfirmar: pendConsent.seguir }) : null);
  };

  let pendConsent = null;   // confirmación de consentimiento (TEST) a mostrar dentro del bloque de correo: { datos, destinatario, seguir }
  const correr = (f) => async () => {
    if (ocupado) return; ocupado = true; mostrarError(""); aviso = ""; info = ""; pendConsent = null;
    try { await f(); } catch (e) { if (e?.codigo === "consentimiento_requerido") { pendConsent = { datos: e.detalle?.consentimiento, destinatario: correo.texto.trim(), seguir: () => correr(f)() }; aviso = ""; } else { mostrarError(e); aviso = mensajeError(e); } if (e?.detalle?.errores) resultadoValidar = { ok: false, errores: e.detalle.errores }; }
    finally { ocupado = false; await pintar(); }
  };

  let pendPost = null;   // confirmación de consentimiento (TEST) del envío posterior: { datos, destinatario, extra }
  async function enviarPosterior(destinatario, extra = {}) {
    if (ocupado) return; ocupado = true; mostrarError(""); pendPost = null;
    try { const r = await api.enviarCorreoPosterior(doc.id, { destinatario, ...extra }); toast(r.reenvio ? "Reenvío solicitado a Digifact" : r.correccion ? "Envío a otro destinatario solicitado a Digifact" : "Envío solicitado a Digifact"); }
    catch (e) { if (e?.codigo === "consentimiento_requerido") pendPost = { datos: e.detalle?.consentimiento, destinatario, extra }; else { mostrarError(e); aviso = mensajeError(e); } }
    finally { ocupado = false; await pintar(); }
  }
  // ENVÍO POSTERIOR por Digifact (factura ya certificada). Las acciones existen solo si el proveedor declara la capacidad `envioPosterior`; si no, una línea: «Envío posterior pendiente de habilitar con Digifact».
  // Nunca recertifica; el servidor valida permiso, formato, lista de pruebas (solo TEST), anti-duplicados (documento + destinatario; REENVIAR), límites y auditoría. Digifact no confirma entrega: nunca «entregado».
  const ESTADO_POST = { solicitado: ["Envío posterior solicitado a Digifact", "azul"], fallido: ["Envío posterior · falló (reintenta)", "ambar"], rechazado: ["Envío posterior · rechazado por Digifact", "rojo"] };
  function bloqueEnvioPosterior(cs, est, subCert) {
    const disp = est?.correoPosterior?.disponible === true, p = cs?.posterior ?? null, yaPedido = !!cs?.solicitado || !!p || (cs?.solicitudesPosteriores ?? 0) > 0;
    const puedeEnviar = ctx.tiene("correos.enviar"), puedeReenviar = ctx.tiene("correos.reenviar");
    const hijos = []; if (subCert) hijos.push(subCert);
    if (p) hijos.push(h("div", { class: "celda-tags" }, insignia(ESTADO_POST[p.estado]?.[0] ?? p.estado, ESTADO_POST[p.estado]?.[1] ?? "gris")),
      h("dl", { class: "datos-sim" }, h("dt", {}, "Para"), h("dd", {}, p.destinatario || "—"), h("dt", {}, "Cuándo"), h("dd", {}, cuandoGt(p.cuando)), p.codigo ? h("dt", {}, "Motivo") : null, p.codigo ? h("dd", {}, MOTIVO_POST[p.codigo] ?? "El proveedor no pudo completar la solicitud.") : null),
      h("small", { class: "mut" }, "Digifact no confirma la entrega: revisa el buzón."));
    // La acción vive en una ventana compacta (correo_reenvio.js) y SOLO se ofrece si el proveedor declara la capacidad de envío posterior; sin ella no hay botón (queda la línea informativa): destinatario anterior, mantener o cambiar, enviar y resultado. Aquí solo el estado y el botón.
    if (!disp) hijos.push(h("p", { class: "mut", id: "digifact-correo-limite" }, tAmb(est?.correoPosterior?.mensaje ?? "Envío posterior pendiente de habilitar con Digifact", "Digifact no reenvía el correo después de emitir: usa «Compartir» o WhatsApp.")));
    else if (!puedeEnviarPorCorreo(ctx)) hijos.push(h("p", { class: "mut", id: "digifact-correo-limite" }, "Tu rol no puede enviar ni reenviar facturas por correo."));
    if (disp && puedeEnviarPorCorreo(ctx)) hijos.push(h("div", { class: "acciones-fila" }, boton(yaPedido ? "Reenviar por correo" : "Enviar por correo", { tipo: "pri", icon: "mail", id: "correo-abrir", onclick: () => abrirReenvioCorreo({ ctx, docId: doc.id, etiqueta: [doc.serie ? `Serie ${doc.serie}` : "", doc.numero_fiscal ? `No. ${doc.numero_fiscal}` : ""].filter(Boolean).join(" · "), alCambiar: () => { pintar(); } }) })));
    return h("div", { class: "bloqueo bloqueo-azul", id: "digifact-correo-posterior", "data-posterior": p?.estado ?? "ninguno", "data-disponible": String(disp) }, h("strong", {}, "Correo de la factura"), ...hijos);
  }

  async function pintar() {
    let est, ops = [], anuls = [], plazoAn = null;
    try { est = await api.digifactEstado(); if (est?.habilitado) globalThis.__felAmbienteDigifact = est.ambiente; if (est.habilitado && puedeVer) { const dd = await api.digifactDocumento(doc.id); ops = dd.operaciones; anuls = dd.anulaciones ?? []; plazoAn = dd.plazoAnulacion ?? null; } }   // plazoAn: lo calcula el SERVIDOR (su reloj, hora de Guatemala); aquí solo se muestra
    catch (e) { poner(cuerpo, h("p", { class: "err", role: "alert" }, mensajeError(e))); return; }
    if (!est.habilitado) { poner(cuerpo, h("p", { class: "mut", id: "digifact-no-habilitado" }, "Digifact TEST no está habilitado en este servidor. Las llamadas a Digifact solo ocurren en el servidor y requieren habilitarlo y autorizar cada prueba.")); return; }
    const activa = ops.find((o) => ["enviando", "certificada", "desconocida"].includes(o.estado));
    enTestPanel = (est.correoDigifact ?? {}).ambiente !== "PRODUCCION";
    const puedeElegirCorreo = !!est.correoDigifact?.habilitado && puedeCert && !activa;
    if (puedeElegirCorreo) {   // el correo registrado del cliente de ESTE documento, desde el servidor (no se confía en lo que el navegador tenía de antes)
      try { origen = await api.destinatarioDigifact(doc.id); } catch { origen = null; }
      const vistoAhora = origen ? String(origen.clienteId) : "?";
      if (origen && vistoAhora !== clienteVisto) {
        const habiaCliente = clienteVisto !== "?"; clienteVisto = vistoAhora;
        correo.texto = origen.correo ?? ""; correo.activo = false; correo.editado = false;   // otro cliente: ni su correo ni la casilla se arrastran
        if (habiaCliente) { preparacion = null; resultadoValidar = null; aviso = "El cliente del documento cambió: revisa el correo del destinatario y vuelve a preparar la certificación."; }
      }
    }
    let revision = null; if (puedeVer && ops.some((o) => o.estado === "certificada" && o.resultado?.conciliada)) { try { revision = (await api.documentoRevision(doc.id))?.revision ?? null; } catch { revision = null; } }   // M-Z28: quién la revisó y cuándo (registro permanente)
    let cs = null; if (puedeVer && ops.some((o) => ["enviando", "certificada", "desconocida", "rechazada"].includes(o.estado))) { try { cs = await api.correoDeDigifact(doc.id); } catch { cs = null; } }
    reglas.length = 0; textos.length = 0;
    const prep = preparacion ?? ops.find((o) => o.estado === "preparada" && o.documentoId === doc.id) ?? null;
    const persistente = est.almacenamiento === "persistente";
    const partes = [h("p", { class: "mut", id: "digifact-estado-real" }, `${est.ambiente === "PRODUCCION" ? "Digifact PRODUCCIÓN (facturas reales ante la SAT)" : "Ambiente de PRUEBAS de Digifact"}. Certificación: ${est.certificacion ? "habilitada" : "apagada"}. Almacenamiento: ${persistente ? "persistente (la base guarda el resultado)" : "TEMPORAL (no se certifica)"}. ${est.ambiente === "PRODUCCION" ? `Anulación: ${est.anulacion === "produccion" ? "habilitada" : "cerrada por ahora"}.` : `Producción y nota de crédito están cerradas. Anulación en TEST: ${est.anulacion === "test" ? "habilitada" : "cerrada"}.`}`)];
    if (!persistente) partes.push(h("p", { class: "err", role: "alert", id: "digifact-sin-almacen" }, "El almacén de Digifact no es persistente: sin la migración 29 no se envía nada real a Digifact. Es una protección, no un fallo."));
    if (aviso) partes.push(h("p", { class: "err", role: "alert", id: "digifact-aviso" }, aviso));
    if (info) partes.push(h("p", { class: "aviso aviso-azul", role: "status", id: "digifact-info" }, icono("info"), h("span", {}, info)));
    if (resultadoValidar) partes.push(resultadoValidar.ok
      ? h("p", { class: "ok", id: "digifact-validacion" }, `Factura válida para Digifact. Total: Q${resultadoValidar.total}.`)
      : h("div", { id: "digifact-validacion", role: "alert" }, h("strong", {}, "La factura no cumple:"), h("ul", {}, ...resultadoValidar.errores.map((x) => h("li", {}, `${x.campo}: ${x.mensaje}`)))));
    if (puedeElegirCorreo) partes.push(controlCorreo());
    if (puedeVer) { const bv = boton("Validar factura", { tipo: "sec", id: "digifact-validar", disabled: ocupado || (puedeElegirCorreo && sinCorreoValido()), onclick: correr(async () => { resultadoValidar = await api.digifactValidar(doc.id, puedeElegirCorreo ? extraCorreo() : {}); }) }); reglas.push([bv, () => ocupado || (puedeElegirCorreo && sinCorreoValido())]); partes.push(h("div", { class: "acciones-fila" }, bv)); }
    // operaciones reales de ESTE documento
    for (const o of ops) {
      partes.push(h("div", { class: "bloqueo bloqueo-azul", "data-digifact-op": o.estado },
        h("div", {}, h("div", { class: "celda-tags" }, insignia(NOMBRE[o.estado] ?? o.estado, TONO[o.estado] ?? "gris")), h("small", { class: "mono" }, `Referencia ${o.referencia}`),
          o.resultado?.autorizacion ? h("dl", { class: "datos-sim" }, h("dt", {}, "Serie"), h("dd", { class: "mono" }, o.resultado.serie ?? ""), h("dt", {}, "Número"), h("dd", { class: "mono" }, o.resultado.numero ?? ""), h("dt", {}, "Autorización"), h("dd", { class: "mono" }, o.resultado.autorizacion)) : null,
          o.estado === "certificada" ? h("p", { class: "aviso aviso-azul", id: "digifact-certificada" }, icono("info"), h("span", {}, est.ambiente === "PRODUCCION" ? "Certificada en Digifact PRODUCCIÓN: documento tributario real ante la SAT. Los datos de arriba los entregó el certificador." : "Certificada en el ambiente de PRUEBAS de Digifact (TEST): los datos de arriba los entregó el certificador. No tiene valor fiscal.")) : null,
          o.estado === "certificada" && puedeVer ? h("div", { class: "acciones-fila" },
            boton("Descargar XML", { tipo: "sec", icon: "file", id: "digifact-xml", disabled: ocupado, onclick: correr(async () => { await descargarArchivo(`/api/documentos/${doc.id}/digifact/xml`, `DTE-${o.resultado.serie}-${o.resultado.numero}.xml`); }) }),
            boton("PDF original de Digifact", { tipo: "sec", icon: "file", id: "digifact-pdf", disabled: ocupado, onclick: correr(async () => { await descargarArchivo(`/api/documentos/${doc.id}/digifact/pdf`, `DTE-${o.resultado.serie}-${o.resultado.numero}.pdf`); }) })) : null,
          o.estado === "certificada" && o.resultado?.conciliada ? (revision
            ? h("p", { class: "aviso aviso-azul", id: "digifact-revisada" }, h("span", {}, `✓ Revisada por ${revision.revisada_por_nombre ?? "una persona de la empresa"} el ${new Date(revision.revisada_en).toLocaleString("es-GT", { dateStyle: "medium", timeStyle: "short" })}${revision.nota ? ` · ${revision.nota}` : ""}. Tuvo una respuesta dudosa de Digifact${o.resultado.motivoPrevio && MOTIVOS_DUDA[o.resultado.motivoPrevio] ? ` (${MOTIVOS_DUDA[o.resultado.motivoPrevio]})` : ""} y se confirmó consultando a Digifact. El registro se conserva.`))
            : h("div", { class: "aviso aviso-ambar", id: "digifact-revisar" }, h("span", {}, `⚑ Revisar: la primera respuesta de Digifact fue dudosa${o.resultado.motivoPrevio && MOTIVOS_DUDA[o.resultado.motivoPrevio] ? ` (${MOTIVOS_DUDA[o.resultado.motivoPrevio]})` : ""} y la factura se confirmó después consultando a Digifact, sin reenviarla. Verifica que los datos coincidan.`),
                puedeCert ? h("div", { class: "acciones-fila" }, boton("Marcar como revisada", { tipo: "sec", id: "digifact-marcar-revisada", disabled: ocupado, onclick: correr(async () => { await api.documentoRevisado(doc.id, ""); info = "Factura marcada como revisada: la marca ⚑ ya no sale en la lista y queda el registro de quién la revisó y cuándo."; }) })) : null)) : null,
          o.estado === "desconocida" && o.resultado?.motivoDesconocido === "resultado_no_registrable" ? h("small", { class: "err" }, "Digifact respondió, pero el resultado no se pudo registrar (autorización repetida). No se modificó el documento: requiere revisión manual.") : null,
          o.estado === "desconocida" && o.resultado?.motivoDesconocido === "ya_existia_en_digifact" ? h("small", { class: "err", id: "digifact-ya-existia" }, "Digifact YA tiene un documento con esta referencia: NO se envió nada. Usa «Consultar a Digifact» para registrar su resultado (UUID, serie, número, XML y PDF).") : null,
          o.estado === "no_enviada" ? h("small", { id: "digifact-no-enviada" }, o.resultado?.codigo === "preparacion_caducada" ? "Preparación descartada: agotó sus renovaciones y NUNCA se envió. Se prepara una nueva con otra referencia." : "No se envió nada a Digifact.") : null,
          o.estado === "rechazada" ? h("small", {}, `Digifact rechazó el documento: ${o.resultado?.mensaje ?? ""}`) : null,
          o.estado === "desconocida" && !o.resultado?.motivoDesconocido?.match(/^(resultado_no_registrable|ya_existia_en_digifact)$/) ? h("small", { id: "digifact-bloqueo" }, "No se sabe si Digifact lo certificó. Mientras tanto el documento queda BLOQUEADO: no se prepara ni se envía otro. NO se reenvía: consulta por la referencia.") : null,
          o.estado === "enviando" ? h("small", { id: "digifact-bloqueo" }, "Hay un envío en curso (o se interrumpió). El documento queda BLOQUEADO y NO se reenvía: consulta a Digifact por la referencia.") : null),
        o.estado === "desconocida" || o.estado === "enviando" ? boton("Consultar a Digifact", { tipo: "sec", id: "digifact-conciliar", disabled: ocupado || !puedeVer, onclick: correr(async () => { const r = await api.digifactConciliar(doc.id, o.id); info = r.aviso ?? (r.resultado === "certificada" ? "Digifact certificó el documento: se registró su UUID, serie, número, XML y PDF." : r.resultado === "sin_cambios" ? "Sin cambios: Digifact aún no informa este documento." : ""); }) }) : null));
    }
    // ANULACIÓN en TEST (solo si el servidor la habilita, o si ya hay una): PRUEBA, sin valor fiscal. El servidor exige permiso, la palabra ANULAR, motivo y que el documento esté certificado en TEST; aquí solo se pide y se muestra el resultado.
    // PRODUCCIÓN (Carlos 11-dic-2026: «todas las opciones habilitadas de anular… actívalos»): misma ruta y mismas garantías del servidor, pero es una anulación REAL ante la SAT (sin rótulo de prueba)
    const certTest = ops.find((o) => o.estado === "certificada"), anReal = est.ambiente === "PRODUCCION", anAbierta = est.anulacion === (anReal ? "produccion" : "test");
    if (certTest && (anAbierta || anuls.length)) {
      const NOM_AN = { anulando: "Anulando…", anulada: anReal ? "Anulado ante la SAT" : "Anulado en TEST", rechazada: "Anulación rechazada", desconocida: "Anulación por verificar", no_enviada: "Anulación no enviada" }, TONO_AN = { anulando: "ambar", anulada: "rojo", rechazada: "gris", desconocida: "ambar", no_enviada: "gris" };
      for (const a of anuls) partes.push(h("div", { class: "bloqueo bloqueo-azul", "data-digifact-anulacion": a.estado },
        h("div", { class: "celda-tags" }, insignia(NOM_AN[a.estado] ?? a.estado, TONO_AN[a.estado] ?? "gris"), anReal ? null : insignia("PRUEBA (TEST) · SIN VALOR FISCAL", "azul")),
        a.estado === "anulada" ? h("small", { id: "digifact-anulada" }, anReal ? "Anulado ante la SAT por medio de Digifact. Es definitivo: ya no se puede editar ni volver a emitir." : "Anulado en el ambiente de PRUEBAS de Digifact. Es definitivo: ya no se puede editar ni volver a emitir.") : null,
        a.estado === "rechazada" ? h("small", {}, `Digifact no anuló el documento${a.resultado?.mensaje ? `: ${a.resultado.mensaje}` : ""}. Sigue certificado.`) : null,
        a.estado === "no_enviada" ? h("small", {}, "No se envió nada a Digifact: el documento sigue certificado.") : null,
        a.estado === "desconocida" || a.estado === "anulando" ? h("small", { id: "digifact-anulacion-bloqueo" }, "No se sabe si Digifact anuló el documento. Queda BLOQUEADO y NO se reintenta sola: consulta a Digifact.") : null));
      const abierta = anuls.find((a) => a.estado === "desconocida" || a.estado === "anulando"), hecha = anuls.find((a) => a.estado === "anulada");
      if (abierta) partes.push(h("div", { class: "acciones-fila" }, boton("Consultar a Digifact (anulación)", { tipo: "sec", id: "digifact-conciliar-anulacion", disabled: ocupado || !ctx.tiene("fiscal.conciliar"), onclick: correr(async () => { const r = await api.digifactConciliarAnulacion(doc.id, abierta.id);
        info = r.aviso ?? (r.resultado === "anulada" ? "Digifact muestra el documento anulado: se registró." : r.resultado === "certificado" ? "Digifact muestra el documento vigente: sigue certificado." : "Sin cambios."); await recargar?.(); }) })));
      else if (!hecha && anAbierta && doc.estado_fiscal === "certificado") partes.push(bloquePlazo(plazoAn), h("div", { class: "acciones-fila" }, boton(anReal ? "Anular documento" : "Anular en TEST", { tipo: "peligro", icon: "trash", id: "digifact-anular", disabled: ocupado || !ctx.tiene("fiscal.anular") || plazoBloquea(plazoAn), title: !ctx.tiene("fiscal.anular") ? "Tu rol no puede anular" : plazoBloquea(plazoAn) ? "El plazo para anular venció o no se pudo verificar" : null,
        onclick: correr(async () => {
          const c = await confirmarAnulacion({ prueba: !anReal, real: anReal, nombreCert: anReal ? "Digifact" : "Digifact TEST", plazo: plazoAn, resumen: { codigo: "", receptor: doc.cliente_nombre, total: "", autorizacion: certTest.resultado?.autorizacion } });
          if (!c) return; const r = await api.digifactAnular(doc.id, c.motivo, "ANULAR");
          if (r.reutilizada) info = "Ya había una anulación: no se envió nada nuevo."; else if (r.error) aviso = `No se envió: ${r.error.mensaje}`; else if (r.anulacion?.estado === "rechazada") aviso = `Digifact rechazó la anulación${r.anulacion.resultado?.mensaje ? `: ${r.anulacion.resultado.mensaje}` : ""}. El documento sigue certificado.`; else if (r.aviso) info = r.aviso; else info = anReal ? "Documento anulado ante la SAT (Digifact)." : "Anulado en Digifact TEST (PRUEBA · sin valor fiscal).";
          await recargar?.(); }) })));
    }
    // qué sabe NEXA del correo: «envío solicitado a Digifact», nunca «entregado» (Digifact no da confirmación de entrega)
    let subCert = null;   // lo que NEXA sabe del correo pedido AL CERTIFICAR: va DENTRO del único bloque de correo
    if (cs?.solicitado) {
      const u = [...ops].reverse().find((o) => ["certificada", "desconocida", "rechazada", "enviando"].includes(o.estado));
      const est2 = u?.estado === "rechazada" ? ["Correo · no se envió", "gris", "Digifact rechazó el documento: no se envió ningún correo."] : u?.estado === "desconocida" || u?.estado === "enviando" ? ["Correo · solicitado, resultado incierto", "ambar", "No se sabe si Digifact certificó el documento; si lo hizo, el correo pudo enviarse. No se reenvía."] : ["Correo · envío solicitado a Digifact", "azul", "Digifact envió o enviará el correo con su plantilla. NEXA no recibe confirmación de entrega: revisa el buzón."];
      subCert = (h("div", { class: "correo-sub", id: "digifact-correo-solicitado", "data-correo": u?.estado ?? "" }, h("div", { class: "celda-tags" }, insignia(est2[0], est2[1])),
        u?.estado === "rechazada" ? null : h("dl", { class: "datos-sim" }, h("dt", {}, "Para"), h("dd", {}, cs.destinatario || "—"), h("dt", {}, "Cuándo"), h("dd", {}, cuandoGt(cs.cuando))), h("small", {}, est2[2])));
    }
    if (certTest || subCert) partes.push(bloqueEnvioPosterior(cs, est, subCert));   // UN solo bloque de correo: estado de la solicitud + Enviar / Reenviar / Corregir destinatario SOLO si Digifact las declara disponibles (capacidad envioPosterior)
    // preparar / certificar (solo si no hay operación que bloquee)
    if (!activa && puedeCert) {
      if (!prep) { const regla = () => ocupado || doc.estado_preparacion !== "revisado" || (puedeElegirCorreo && sinCorreoValido());
        const bp = boton(tAmb("Preparar certificación en TEST", "Preparar certificación"), { id: "digifact-preparar", disabled: regla(), title: doc.estado_preparacion !== "revisado" ? "Primero marca el documento como revisado" : null,
          onclick: correr(async () => { preparacion = conVigencia({ ...(await api.digifactPreparar(doc.id, puedeElegirCorreo ? extraCorreo() : {})), _correo: correo.activo ? correo.texto.trim().toLowerCase() : "" }); resultadoValidar = null; conf.texto = conf.referencia = conf.huella = ""; info = infoPrep(preparacion); }) });
        reglas.push([bp, regla]); partes.push(h("div", { class: "acciones-fila" }, bp)); }
      else {
        const btn = boton(tAmb("Certificar en TEST (una sola vez)", "Certificar (una sola vez)"), { tipo: "peligro", id: "digifact-certificar", disabled: true, onclick: correr(async () => {
          const r = await api.digifactCertificar(doc.id, { operacionId: prep.operacionId ?? prep.id, confirmacion: conf.texto, referencia: conf.referencia, huellaEmisor: conf.huella }, puedeElegirCorreo ? { ...extraCorreo(), ...(correo.activo ? { correo_ref: prep.correoRef } : {}) } : {});
          preparacion = null; if (r.reutilizada) info = "Ya había una operación: no se envió nada nuevo."; else if (r.error) aviso = `No se envió: ${r.error.mensaje}`; else if (r.aviso) info = r.aviso; await recargar?.();
        }) });
        // con el correo marcado, la preparación debe haberse hecho con ESTE mismo correo: si se cambió o se marcó después, hay que actualizarla (el servidor lo exige con la huella «correo_ref»)
        const prepCorreoOk = () => !(puedeElegirCorreo && correo.activo) || (!!prep.correoRef && prep._correo === correo.texto.trim().toLowerCase());
        const habilitar = () => { btn.disabled = ocupado || vencida(prep) || conf.texto !== "CERTIFICAR-TEST" || conf.referencia.trim() !== (prep.referencia) || conf.huella.trim() !== (prep.huellaEmisor) || (puedeElegirCorreo && (sinCorreoValido() || !prepCorreoOk())); };
        const brep = boton("Actualizar la preparación con este correo", { tipo: "sec", id: "digifact-repreparar", disabled: true, onclick: correr(async () => { preparacion = conVigencia({ ...(await api.digifactPreparar(doc.id, extraCorreo())), _correo: correo.texto.trim().toLowerCase() }); info = infoPrep(preparacion); }) });
        const bloqueRep = h("div", { class: "form", id: "digifact-repreparar-bloque", hidden: true }, h("p", { class: "err", role: "status" }, "La preparación se hizo con otro correo (o sin correo). Actualízala antes de certificar."), brep);
        reglas.push([brep, () => ocupado || !correo.activo || !correoOk()]); textos.push(() => { bloqueRep.hidden = prepCorreoOk(); }); reglas.push([btn, () => { habilitar(); return btn.disabled; }]);
        const inp = (k, et, ph) => h("input", { "aria-label": et, placeholder: ph, autocomplete: "off", spellcheck: "false", value: conf[k], oninput: (e) => { conf[k] = e.target.value; habilitar(); } });
        const ddCorreo = h("dd", { id: "digifact-correo-resumen" }); const pintarResumen = () => { ddCorreo.textContent = correo.activo ? (!correoOk() ? "Correo no válido" : !prepCorreoOk() ? "Correo distinto al preparado: actualiza la preparación" : `Digifact enviará a ${mascara(correo.texto.trim())} al certificar`) : "No se enviará correo"; }; pintarResumen(); textos.push(pintarResumen); bloqueRep.hidden = prepCorreoOk();
        partes.push(h("div", { class: "form", id: "digifact-preparada" },
          h("dl", { class: "datos-sim" }, h("dt", {}, "Referencia"), h("dd", { class: "mono" }, prep.referencia), h("dt", {}, "Total"), h("dd", {}, `Q${prep.total}`), h("dt", {}, "Fecha de emisión"), h("dd", { class: "mono" }, prep.fechaEmision), h("dt", {}, "Huella del emisor"), h("dd", { class: "mono" }, prep.huellaEmisor), h("dt", {}, "Vigente hasta"), h("dd", { id: "digifact-vigencia" }, vigenciaTexto(prep)), ...(puedeElegirCorreo ? [h("dt", {}, "Correo"), ddCorreo] : [])),
          h("p", { class: "mut" }, tAmb("Revisa lo anterior. Para enviar UNA vez a Digifact TEST escribe CERTIFICAR-TEST y repite la referencia y la huella. Renovar la vigencia no autoriza nada: sigue haciendo falta la autorización expresa de esta referencia.", "Revisa lo anterior. Para enviar UNA vez a Digifact escribe CERTIFICAR-TEST y repite la referencia y la huella. Renovar la vigencia no autoriza nada: sigue haciendo falta la autorización expresa de esta referencia.")), ...(vencida(prep) ? [h("div", { class: "form", id: "digifact-vencida" }, h("p", { class: "err", role: "status" }, "La preparación venció. Renuévala (misma referencia y huella; no se envía nada)."), boton("Renovar la preparación", { tipo: "sec", id: "digifact-renovar", disabled: ocupado || (puedeElegirCorreo && sinCorreoValido()), onclick: correr(async () => { preparacion = conVigencia({ ...(await api.digifactPreparar(doc.id, puedeElegirCorreo ? extraCorreo() : {})), _correo: correo.activo ? correo.texto.trim().toLowerCase() : "" }); conf.texto = conf.referencia = conf.huella = ""; info = infoPrep(preparacion); }) }))] : []), ...(puedeElegirCorreo ? [bloqueRep] : []),
          campo("Confirmación", inp("texto", "Confirmación escrita", "CERTIFICAR-TEST")), campo("Referencia", inp("referencia", "Referencia repetida", "pega la referencia")), campo("Huella del emisor", inp("huella", "Huella repetida", "pega la huella")), btn));
        habilitar();
      }
    }
    if (!puedeCert && !puedeVer) partes.push(h("p", { class: "mut" }, tAmb("Tu rol no puede usar Digifact TEST.", "Tu rol no puede certificar.")));
    partes.push(h("small", { class: "campo-ayuda", id: "digifact-pie" }, persistente ? "Al certificar, NEXA guarda en el documento el estado fiscal, la serie, el número y la autorización que entregó Digifact, y conserva el XML y el PDF reales (solo de tu empresa, con su SHA-256)." + tAmb(" Es el ambiente de pruebas: no tiene valor fiscal.", "") : "Sin almacén persistente no se guarda ni se envía nada real."));
    if (temporizador) clearTimeout(temporizador); const pr = preparacion ?? ops.find((o) => o.estado === "preparada") ?? null;   // al vencer la preparación se repinta sola (se ofrece renovarla)
    if (pr?.vigenteHasta && !vencida(pr)) temporizador = setTimeout(() => { if (tarjeta.isConnected) pintar(); }, Math.min(2_147_000_000, pr.vigenteHasta - Date.now() + 500));
    poner(cuerpo, ...partes);
  }
  // un documento RECIÉN certificado muestra el resultado con lo que devolvió la certificación; el detalle de Digifact se pide SOLO cuando la persona abre este panel (botón), nunca por desplazamiento ni por pintar la pantalla
  if (globalThis.__felPostCert === doc.id) { (globalThis.__felPanel ??= {}).dg ??= performance.now(); poner(cuerpo, boton("Ver detalle de Digifact", { tipo: "sec", id: "digifact-ver-detalle", onclick: (e) => { e.currentTarget.disabled = true; pintar(); } })); }
  else pintar();
  return tarjeta;
}
