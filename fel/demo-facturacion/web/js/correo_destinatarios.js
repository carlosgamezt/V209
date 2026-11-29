// Configuración → «Correo de facturas»: proveedor de correo de la empresa (Digifact / NEXA / ninguno), dirección de respuesta y DESTINATARIOS DE PRUEBA. Solo se muestra con el permiso;
// el servidor lo exige otra vez (esta pantalla es solo un reflejo). En TEST el correo solo sale a la lista de la empresa; en producción, a cualquier correo válido.
import { h, boton, campo, insignia, toast, mensajeError, poner } from "/app/js/ui.js";
import { api } from "./api.js";

const RE = /^[^\s@<>,;'"()\[\]\\]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const RE_DOM = /^@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const PROV = [["ninguno", "Ninguno (no se envía por correo)"], ["digifact", "Digifact (envía al certificar, con su plantilla)"], ["resend", "NEXA (envío manual y reenvío desde la factura)"]];

export function panelCorreoConfig(ctx) {
  const puedeLista = ctx.tiene("correos.destinatarios_prueba"), puedeCfg = ctx.tiene("correos.configurar");
  const raiz = h("div", { class: "cfg-grid", "data-panel": "correo-config" }), err = h("p", { class: "err", role: "alert" });
  let est = null, cfg = null, lista = null;

  async function cargar() {
    try {
      est = await api.correoEstado();
      cfg = puedeCfg || puedeLista ? await api.correoConfig() : null;
      lista = puedeLista ? await api.destinatariosPrueba() : null;
      pintar();
    } catch (e) { poner(raiz, h("p", { class: "err", role: "alert" }, mensajeError(e))); }
  }
  function tarjetaProveedor() {
    const f = { proveedor: PROV.some(([v]) => v === cfg?.proveedor) ? cfg.proveedor : "ninguno", reply: cfg?.reply_to ?? "", auto: cfg?.automatico === true };
    const sel = h("select", { id: "correo-proveedor", "aria-label": "Proveedor del correo de facturas", disabled: !puedeCfg, onchange: (x) => { f.proveedor = x.target.value; aut.hidden = f.proveedor !== "resend"; } }, ...PROV.map(([v, t]) => h("option", { value: v, selected: v === f.proveedor }, t)));
    const rt = h("input", { id: "correo-reply", type: "email", inputmode: "email", maxlength: 254, autocomplete: "off", placeholder: "facturacion@tu-empresa.com", value: f.reply, "aria-label": "Dirección de respuesta", disabled: !puedeCfg, oninput: (x) => { f.reply = x.target.value; } });
    const chk = h("input", { type: "checkbox", id: "correo-auto", checked: f.auto, disabled: !puedeCfg, onchange: (x) => { f.auto = x.target.checked; } });
    const aut = h("label", { class: "chk-correo", for: "correo-auto", hidden: f.proveedor !== "resend" }, chk, h("span", {}, h("b", {}, "Enviar automáticamente al certificar"), h("small", {}, "Apagado por defecto. Solo aplica al envío de NEXA.")));
    const guardar = boton("Guardar", { id: "guardar-correo-config", onclick: async () => {
      err.textContent = ""; if (f.reply.trim() && !RE.test(f.reply.trim())) { err.textContent = "La dirección de respuesta no es válida."; return; }
      guardar.disabled = true;
      try { await api.guardarCorreoConfig({ proveedor: f.proveedor, reply_to: f.reply.trim(), automatico: f.proveedor === "resend" && f.auto }); toast("Configuración del correo guardada"); await cargar(); }
      catch (x) { err.textContent = mensajeError(x); guardar.disabled = false; }
    } });
    return h("div", { class: "card", "data-panel": "correo-proveedor" }, h("h2", { class: "card-t" }, "Correo de facturas"),
      h("p", { class: "mut" }, "Quién envía la factura al cliente. Solo uno a la vez: nunca se envía la misma factura por los dos caminos."),
      h("div", { class: "form" }, campo("Proveedor", sel), campo("Dirección de respuesta (opcional)", rt), aut, h("div", { class: "acciones-fila" }, puedeCfg ? guardar : null)));
  }
  function tarjetaLista() {
    const prod = est?.ambiente === "PRODUCCION", nota = prod ? "Ambiente de producción: se puede enviar a cualquier correo válido. Esta lista no se usa."
      : "Ambiente de pruebas: la factura solo sale a estos destinatarios (un correo exacto o todo un dominio con @).";
    const entrada = h("input", { id: "dest-prueba-nuevo", type: "email", inputmode: "email", maxlength: 254, autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "correo@ejemplo.com o @dominio.com", "aria-label": "Nuevo destinatario de prueba" });
    const agregar = boton("Agregar", { id: "dest-prueba-agregar", onclick: async () => {
      err.textContent = ""; const v = entrada.value.trim(); if (!RE.test(v) && !RE_DOM.test(v)) { err.textContent = "Escribe un correo válido o un dominio con @ (por ejemplo @empresa.com)."; entrada.focus(); return; }
      agregar.disabled = true;
      try { await api.agregarDestinatarioPrueba(v); toast("Destinatario agregado"); await cargar(); } catch (x) { err.textContent = mensajeError(x); agregar.disabled = false; }
    } });
    const n = lista?.destinatarios?.length ?? 0, max = lista?.maximo ?? 50;
    const filas = (lista?.destinatarios ?? []).map((d) => h("li", { class: "cdp-fila", "data-destinatario": d.destinatario }, h("span", { class: "cdp-dest" }, d.destinatario), insignia(d.destinatario.startsWith("@") ? "Dominio" : "Correo", "gris"),
      h("small", { class: "mut" }, `${d.agregado_por_nombre ?? "—"} · ${new Date(d.agregado_en).toLocaleDateString("es-GT")}`),
      h("button", { type: "button", class: "btn btn-sec cdp-quitar", "aria-label": `Quitar ${d.destinatario}`, onclick: async () => { err.textContent = ""; try { await api.quitarDestinatarioPrueba(d.id); toast("Destinatario quitado"); await cargar(); } catch (x) { err.textContent = mensajeError(x); } } }, "Quitar")));
    return h("div", { class: "card", "data-panel": "destinatarios-prueba" }, h("h2", { class: "card-t" }, "Destinatarios de prueba"), insignia(prod ? "Producción" : "Ambiente de pruebas", prod ? "verde" : "ambar"), h("p", { class: "mut" }, nota),
      h("div", { class: "form" }, campo(`Agregar destinatario (${n} de ${max})`, entrada), h("div", { class: "acciones-fila" }, agregar)),
      filas.length ? h("ul", { class: "cdp-lista", "aria-label": "Destinatarios de prueba de la empresa" }, ...filas) : h("p", { class: "mut" }, "Todavía no hay destinatarios de prueba: sin ellos, en pruebas no sale ningún correo."));
  }
  function pintar() { poner(raiz, puedeCfg ? tarjetaProveedor() : null, puedeLista ? tarjetaLista() : null, err); }
  poner(raiz, h("p", { class: "mut" }, "Cargando…")); cargar();
  return raiz;
}
