// Configuración → «Correo de facturas»: proveedor de correo de la empresa (Digifact / NEXA / ninguno), dirección de respuesta y DESTINATARIOS DE PRUEBA. Solo se muestra con el permiso;
// el servidor lo exige otra vez (esta pantalla es solo un reflejo). En TEST el correo solo sale a la lista de la empresa; en producción, a cualquier correo válido.
import { h, boton, campo, insignia, toast, mensajeError, poner } from "/app/js/ui.js";
import { api } from "./api.js";

const RE = /^[^\s@<>,;'"()\[\]\\]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const RE_DOM = /^@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const PROV = [["ninguno", "Ninguno (no se envía por correo)"], ["digifact", "Digifact (envía al certificar, con su plantilla)"], ["resend", "NEXA (envío manual y reenvío desde la factura)"]];

/** Estado de una fila: confirmación vigente (con fecha), vencida, o agregada por la administración (sin vencimiento). */
function estadoFila(d) {
  if (d.destinatario.startsWith("@")) return insignia("Dominio", "gris");
  if (!d.vence_en) return insignia("Correo", "gris");
  return Date.parse(d.vence_en) > Date.now() ? insignia(`Confirmado hasta ${new Date(d.vence_en).toLocaleDateString("es-GT")}`, "verde") : insignia("Confirmación vencida", "ambar");
}
export function panelCorreoConfig(ctx) {
  const puedeLista = ctx.tiene("correos.destinatarios_prueba"), puedeCfg = ctx.tiene("correos.configurar");
  const raiz = h("div", { class: "cfg-grid", "data-panel": "correo-config" }), err = h("p", { class: "err", role: "alert" });
  let est = null, cfg = null, lista = null, resumenImport = null, hist = null, histAbierto = false;

  async function cargar() {
    try {
      est = await api.correoEstado();
      cfg = puedeCfg || puedeLista ? await api.correoConfig() : null;
      lista = puedeLista ? await api.destinatariosPrueba() : null;
      if (puedeLista && histAbierto) hist = (await api.historialDestinatariosPrueba()).movimientos;   // la auditoría visible se vuelve a leer tras cada cambio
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
      : "Ambiente de pruebas: quien factura confirma cada destinatario al emitir (vale 30 días); aquí ves lo confirmado o agregado. «Quitar» da de baja: no recibirá correos de prueba hasta confirmarlo de nuevo de forma explícita.";
    const entrada = h("input", { id: "dest-prueba-nuevo", type: "email", inputmode: "email", maxlength: 254, autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "correo@ejemplo.com o @dominio.com", "aria-label": "Nuevo destinatario de prueba" });
    const agregar = boton("Agregar", { id: "dest-prueba-agregar", onclick: async () => {
      err.textContent = ""; const v = entrada.value.trim(); if (!RE.test(v) && !RE_DOM.test(v)) { err.textContent = "Escribe un correo válido o un dominio con @ (por ejemplo @empresa.com)."; entrada.focus(); return; }
      agregar.disabled = true;
      try { await api.agregarDestinatarioPrueba(v); toast("Destinatario agregado"); await cargar(); } catch (x) { err.textContent = mensajeError(x); agregar.disabled = false; }
    } });
    const motivoBaja = h("input", { id: "dest-prueba-motivo", type: "text", maxlength: 200, autocomplete: "off", spellcheck: "false", placeholder: "Motivo de la baja (opcional)", "aria-label": "Motivo de la baja (opcional)" });
    const n = lista?.destinatarios?.length ?? 0, max = lista?.maximo ?? 50;
    const imp = h("textarea", { id: "dest-prueba-importar", class: "cdp-importar", rows: 4, maxlength: 20000, spellcheck: "false", autocapitalize: "none", autocomplete: "off", "aria-label": "Pega varios correos o dominios", placeholder: "uno@gmail.com\notro@outlook.com\n@mi-empresa.com" });
    const importar = boton("Importar lista", { id: "dest-prueba-importar-ok", tipo: "sec", onclick: async () => {
      err.textContent = ""; if (!imp.value.trim()) { err.textContent = "Pega al menos un correo o un dominio con @ (uno por línea o separados por coma)."; imp.focus(); return; }
      importar.disabled = true;
      try { resumenImport = await api.importarDestinatariosPrueba(imp.value); toast(resumenImport.agregados ? `${resumenImport.agregados} destinatario(s) agregado(s)${resumenImport.rechazados ? `, ${resumenImport.rechazados} rechazado(s)` : ""}` : "No se agregó ninguno", resumenImport.agregados ? "ok" : "error"); await cargar(); }
      catch (x) { err.textContent = mensajeError(x); importar.disabled = false; }
    } });
    const resumen = resumenImport ? h("ul", { class: "cdp-resumen", id: "dest-prueba-resumen", "aria-label": "Resultado de la importación" }, ...resumenImport.resultados.map((r) => h("li", { class: r.ok ? "ok" : "mal", "data-ok": String(r.ok) }, h("span", { "aria-hidden": "true" }, r.ok ? "✓" : "✗"), h("span", {}, r.ok ? `${r.valor}: agregado` : `${r.valor}: ${r.motivo}`)))) : null;
    const fechaHora = (v) => (v ? new Date(v).toLocaleString("es-GT", { dateStyle: "short", timeStyle: "short" }) : "");
    const historial = h("details", { class: "cdp-det", id: "dest-prueba-historial", open: histAbierto, ontoggle: async (e) => { histAbierto = e.target.open; if (histAbierto && hist === null) { try { hist = (await api.historialDestinatariosPrueba()).movimientos; } catch (x) { err.textContent = mensajeError(x); } pintar(); } } },
      h("summary", {}, "Movimientos recientes (quién agregó o quitó)"),
      hist ? (hist.length ? h("ul", { class: "cdp-hist", "aria-label": "Movimientos de la lista de destinatarios de prueba" }, ...hist.map((m) => h("li", { "data-activo": String(m.activo) }, h("b", {}, m.destinatario), h("span", { class: "mut" }, `Agregado por ${m.agregado_por_nombre ?? "—"} · ${fechaHora(m.agregado_en)}`), m.activo ? null : h("span", { class: "mut" }, `Quitado por ${m.baja_por_nombre ?? "—"} · ${fechaHora(m.baja_en)}`)))) : h("p", { class: "mut" }, "Todavía no hay movimientos.")) : (histAbierto ? h("p", { class: "mut" }, "Cargando…") : null));

    const filas = (lista?.destinatarios ?? []).map((d) => h("li", { class: "cdp-fila", "data-destinatario": d.destinatario }, h("span", { class: "cdp-dest" }, d.destinatario), estadoFila(d),
      h("small", { class: "mut" }, `${d.agregado_por_nombre ?? "—"} · ${new Date(d.agregado_en).toLocaleDateString("es-GT")}`),
      h("button", { type: "button", class: "btn btn-sec cdp-quitar", "aria-label": `Quitar ${d.destinatario}`, onclick: async () => { err.textContent = ""; try { await api.quitarDestinatarioPrueba(d.id, motivoBaja.value.trim()); motivoBaja.value = ""; toast("Destinatario quitado"); await cargar(); } catch (x) { err.textContent = mensajeError(x); } } }, "Quitar")));
    return h("div", { class: "card", "data-panel": "destinatarios-prueba" }, h("h2", { class: "card-t" }, "Destinatarios de prueba"), insignia(prod ? "Producción" : "Ambiente de pruebas", prod ? "verde" : "ambar"), h("p", { class: "mut" }, nota),
      h("div", { class: "form" }, campo(`Agregar destinatario (${n} de ${max})`, entrada), h("div", { class: "acciones-fila" }, agregar)),
      h("div", { class: "form" }, campo("O pega varios (uno por línea, o separados por coma o punto y coma)", imp), h("div", { class: "acciones-fila" }, importar), resumen),
      filas.length ? h("div", { class: "form" }, campo("Al quitar un destinatario", motivoBaja)) : null,
      filas.length ? h("ul", { class: "cdp-lista", "aria-label": "Destinatarios de prueba de la empresa" }, ...filas) : h("p", { class: "mut" }, "Todavía no hay destinatarios de prueba: se confirman al facturar, o agrégalos aquí."),
      historial);
  }
  function pintar() { poner(raiz, puedeCfg ? tarjetaProveedor() : null, puedeLista ? tarjetaLista() : null, err); }
  poner(raiz, h("p", { class: "mut" }, "Cargando…")); cargar();
  return raiz;
}
