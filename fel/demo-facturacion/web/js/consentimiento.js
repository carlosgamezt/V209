// Confirmación COMPACTA del destinatario en TEST («consentimiento declarado»): aparece en el mismo lugar del correo (Nueva factura, panel de Digifact, bloque de correo de la factura emitida) cuando el servidor
// responde 409 «consentimiento_requerido». La persona que factura marca la casilla y pulsa «Confirmar y continuar»: se registra el consentimiento (30 días) y la operación continúa sola. Sin enlaces externos, sin administrador.
// En PRODUCCION esta pantalla no existe: el servidor nunca la pide.
import { h, boton, mensajeError } from "/app/js/ui.js";
import { api } from "./api.js";

/** @param datos lo que devolvió el servidor: { destinatario (enmascarado), motivo: nuevo|vencido|baja, texto, textoVersion, vigenciaDias }  @param destinatario la dirección que escribió la persona  @param alConfirmar continúa la operación */
export function cajaConsentimiento({ datos, destinatario, alConfirmar }) {
  const reactivar = datos?.motivo === "baja";
  const nota = reactivar ? "Este correo fue dado de baja: al confirmar se reactiva." : datos?.motivo === "vencido" ? "El consentimiento anterior venció." : null;
  const chk = h("input", { type: "checkbox", id: "consentimiento-chk" }), err = h("p", { class: "err", id: "consentimiento-error", role: "alert" });
  const btn = boton("Confirmar y continuar", { id: "consentimiento-confirmar", disabled: true, onclick: async () => {
    btn.disabled = true; err.textContent = "";
    try { await api.consentirDestinatario(destinatario, reactivar); raiz.remove(); await alConfirmar?.(); }
    catch (e) { err.textContent = mensajeError(e); btn.disabled = !chk.checked; }
  } });
  chk.addEventListener("change", () => { btn.disabled = !chk.checked; });
  const raiz = h("div", { class: "consentimiento", id: "consentimiento", role: "group", "aria-label": "Confirmación del destinatario de prueba", "data-motivo": datos?.motivo ?? "nuevo" },
    h("strong", { class: "consentimiento-dest" }, datos?.destinatario ?? ""), nota ? h("small", { class: "consentimiento-nota" }, nota) : null,
    h("label", { class: "chk-correo consentimiento-chk", for: "consentimiento-chk" }, chk, h("span", {}, h("b", {}, datos?.texto ?? "Este correo recibirá un documento de PRUEBA de Digifact, sin valor fiscal. Confirmo que su titular aceptó recibirlo."))),
    h("div", { class: "acciones-fila" }, btn), err);
  return raiz;
}
