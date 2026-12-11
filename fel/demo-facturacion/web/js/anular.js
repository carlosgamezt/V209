// Confirmación REFORZADA de una anulación (simulada): resumen del documento, aviso de que es definitiva, motivo obligatorio y la palabra ANULAR escrita a mano.
// El botón queda deshabilitado hasta cumplir las tres cosas, y el servidor vuelve a exigir el motivo y la palabra (no depende de esta pantalla).
import { h, boton, modal } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";

export const PALABRA_ANULAR = "ANULAR";
export const MOTIVO_MIN = 5, MOTIVO_MAX = 300;

/** ¿El servidor bloquea la anulación por el plazo? (lo decide el SERVIDOR: aquí solo se deshabilita el botón; el servidor vuelve a medir el plazo al anular). */
export const plazoBloquea = (plazo) => !!plazo && plazo.estado !== "vigente" && plazo.aplicar !== false;
/** Bloque «plazo para anular»: lo calcula el SERVIDOR (su reloj, hora de Guatemala, configuración de plataforma); la pantalla solo lo muestra. null si no hay plazo que mostrar. */
export function bloquePlazo(plazo, id = "plazo-anulacion") {   // «id» distinto en el diálogo y en la tarjeta simulada: nunca dos elementos con el mismo id en la página
  if (!plazo || typeof plazo !== "object") return null;
  const ok = plazo.estado === "vigente";
  const titulo = ok ? "Plazo para anular" : plazo.estado === "vencido" ? "Plazo para anular VENCIDO" : "Plazo para anular: no se pudo verificar";
  const supuestos = plazo.inferido && plazo.advertencias?.length ? plazo.advertencias.join(" ") : "";
  return h("p", { class: `aviso ${ok ? "aviso-azul" : "aviso-ambar"}`, role: "status", id, "data-plazo": plazo.estado, "data-regla": plazo.regla ?? "" }, icono(ok ? "info" : "lock"),
    h("span", {}, h("strong", {}, titulo), " ", plazo.mensaje, plazo.sugerencia ? h("small", { class: "campo-ayuda", id: `${id}-sugerencia` }, ` ${plazo.sugerencia.texto}`) : null,
      supuestos ? h("small", { class: "campo-ayuda", id: `${id}-supuestos` }, ` Supuesto sin confirmar en fuente oficial: ${supuestos}`) : null));
}

/** Resuelve con { motivo } si la persona confirma, o con null si cancela o cierra el diálogo. */
export function confirmarAnulacion({ resumen, nombreCert, prueba = false, real = false, plazo = null }) {
  return new Promise((resolve) => {
    let hecho = false, m; const fin = (v) => { if (hecho) return; hecho = true; obs.disconnect(); resolve(v); };
    const filas = [["Documento", resumen.codigo], ["Receptor", resumen.receptor], ["Total", resumen.total], ["Autorización", resumen.autorizacion]].filter(([, v]) => v);
    const ficha = h("dl", { class: "anu-ficha" }, ...filas.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))]));
    // prueba = documento certificado en Digifact TEST: anulación REAL de pruebas (rótulo obligatorio, sin valor fiscal); si no, simulación
    // real = documento certificado en Digifact PRODUCCIÓN: anulación con valor fiscal ante la SAT
    const aviso = h("p", { class: "anu-aviso", role: "note", ...(prueba ? { id: "anular-rotulo-test" } : real ? { id: "anular-rotulo-real" } : {}) }, real
      ? "ANULACIÓN REAL ante la SAT. Es definitiva: se envía UNA sola vez a Digifact, el documento queda anulado y no se puede deshacer, editar ni volver a emitir. Si necesitas facturar de nuevo, emite un documento nuevo."
      : prueba
      ? "PRUEBA (TEST) · SIN VALOR FISCAL. La anulación es definitiva: se envía UNA sola vez a Digifact TEST y el documento no vuelve a emitirse ni se puede editar."
      : `La anulación es definitiva: el documento no vuelve a emitirse ni se puede editar. Es una simulación ante ${nombreCert}; el servidor verifica el plazo de anulación.`);
    const motivo = h("textarea", { rows: 3, maxlength: MOTIVO_MAX, "aria-label": "Motivo de la anulación", placeholder: "Por qué se anula (obligatorio)", oninput: () => validar(true) });
    const cuenta = h("small", { class: "mut anu-cuenta" }, `0 / ${MOTIVO_MAX}`);
    const palabra = h("input", { "aria-label": `Escribe ${PALABRA_ANULAR} para confirmar`, placeholder: PALABRA_ANULAR, autocomplete: "off", autocapitalize: "characters", spellcheck: "false", enterkeyhint: "done", oninput: () => validar(true),
      onkeydown: (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (!ok.disabled) ok.click(); } } });
    const err = h("p", { class: "err", role: "alert" });
    const ok = boton("Anular documento", { tipo: "peligro", id: "anular-confirmar", disabled: true, onclick: () => { if (!validar(false)) return; m.cerrar(); fin({ motivo: motivo.value.trim() }); } });
    function validar(suave) {
      const mot = motivo.value.trim(), pal = palabra.value.trim();
      cuenta.textContent = `${motivo.value.length} / ${MOTIVO_MAX}`;
      const faltaMotivo = mot.length < MOTIVO_MIN, faltaPalabra = pal !== PALABRA_ANULAR;
      ok.disabled = faltaMotivo || faltaPalabra;
      err.textContent = suave ? "" : faltaMotivo ? `Escribe un motivo de al menos ${MOTIVO_MIN} caracteres.` : faltaPalabra ? `Escribe ${PALABRA_ANULAR} para confirmar.` : "";
      return !ok.disabled;
    }
    m = modal({ titulo: real ? "Anular documento · REAL ante la SAT" : prueba ? "Anular en Digifact TEST · PRUEBA" : "Anular documento (simulado)", ancho: "sm",
      contenido: [ficha, bloquePlazo(plazo, "plazo-anulacion-dialogo"), aviso, h("label", { class: "campo" }, h("span", { class: "campo-et" }, "Motivo de la anulación"), motivo, cuenta),
        h("label", { class: "campo" }, h("span", { class: "campo-et" }, `Para confirmar, escribe ${PALABRA_ANULAR}`), palabra), err],
      pie: [boton("Cancelar", { tipo: "sec", id: "anular-cancelar", onclick: () => { m.cerrar(); fin(null); } }), ok] });
    m.caja.classList.add("anu-dialogo");
    const obs = new MutationObserver(() => { if (!m.caja.isConnected) fin(null); });   // cerrar con la X, Escape o tocando fuera también cancela
    obs.observe(document.body, { childList: true }); motivo.focus();
  });
}
