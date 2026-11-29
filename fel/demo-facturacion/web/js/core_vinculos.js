// Personas de NEXA CORE que pueden entrar a la empresa (FEL como módulo remoto, solo con Supabase Auth). La BASE decide quién puede administrarlas (permiso «core.vincular»; aprobar y reactivar exigen verificación en dos pasos):
// esta pantalla solo muestra y pide. Una persona que llega desde NEXA sin estar vinculada deja una SOLICITUD; al aprobarla, el trabajador del sistema crea su cuenta (sin contraseña) y queda lista en unos instantes.
import { h, boton, insignia, cabecera, toast, mensajeError, poner } from "/app/js/ui.js";
import { llamar } from "./api.js";
import { tablaSimple } from "./plan.js";

export function pantallaCoreVinculos(ctx) {
  const cuerpo = h("div", { class: "plan-col" }, h("p", { class: "cargando" }, "Cargando personas de NEXA…"));
  async function cargar() {
    let d;
    try { d = await llamar("GET", "/api/core/vinculos"); } catch (e) { poner(cuerpo, h("p", { class: "err", role: "alert" }, mensajeError(e))); return; }
    if (!d.conectada) { poner(cuerpo, h("div", { class: "card", "data-panel": "core-sin-conexion" }, h("p", {}, "Esta empresa no está conectada a NEXA CORE."))); return; }
    const decidir = async (c, decision, ok) => { try { await llamar("POST", "/api/core/vinculos/decidir", { core_user: c, decision }); toast(ok); await cargar(); } catch (e) { toast(/aal2|dos pasos/i.test(e?.message ?? "") ? "Para dar acceso necesitas haber entrado con verificación en dos pasos (código de tu aplicación)." : mensajeError(e), "error"); } };
    const pend = d.solicitudes.filter((s) => s.estado === "pendiente"), aprob = d.solicitudes.filter((s) => s.estado === "aprobada"), rech = d.solicitudes.filter((s) => s.estado === "rechazada");
    poner(cuerpo,
      h("div", { class: "card", "data-panel": "core-solicitudes" }, h("h2", { class: "card-t" }, "Solicitudes de acceso"),
        h("p", { class: "mut" }, "Personas de tu empresa en NEXA que intentaron entrar a NEXA FEL y todavía no tienen acceso. Al aprobar, su cuenta se crea sin contraseña (siempre entran desde NEXA) y recibirán exactamente los permisos que NEXA les dé."),
        pend.length ? tablaSimple([["Nombre"], ["Correo en NEXA"], ["Intentos"], [""]], pend.map((s) => [h("strong", {}, s.nombre), s.correo ?? "—", String(s.intentos),
          h("span", { class: "acciones" }, boton("Aprobar", { id: `core-aprobar-${s.core_user.slice(0, 8)}`, onclick: () => decidir(s.core_user, "aprobar", "Aprobada: la cuenta estará lista en unos instantes") }), " ", boton("Rechazar", { tipo: "sec", onclick: () => decidir(s.core_user, "rechazar", "Solicitud rechazada") }))])) : h("p", { class: "mut" }, "No hay solicitudes pendientes."),
        aprob.length ? h("p", { class: "mut", "data-aprobadas": String(aprob.length) }, `Aprobadas, creando su cuenta: ${aprob.map((s) => s.nombre).join(", ")}.`) : null,
        rech.length ? h("p", { class: "mut" }, `Rechazadas: ${rech.map((s) => s.nombre).join(", ")}.`) : null),
      h("div", { class: "card", "data-panel": "core-vinculos" }, h("h2", { class: "card-t" }, "Personas con acceso desde NEXA"),
        d.vinculos.length ? tablaSimple([["Nombre"], ["Estado"], ["Sesiones"], [""]], d.vinculos.map((v) => [h("strong", {}, v.nombre || "—"), insignia(v.estado === "activo" ? "Con acceso" : "Revocado", v.estado === "activo" ? "verde" : "gris"), String(v.sesiones_activas),
          v.estado === "activo" ? boton("Revocar", { tipo: "peligro", id: `core-revocar-${v.core_user.slice(0, 8)}`, onclick: () => decidir(v.core_user, "revocar", "Acceso revocado: sus sesiones abiertas se cerraron") }) : boton("Reactivar", { tipo: "sec", onclick: () => decidir(v.core_user, "reactivar", "Acceso reactivado") })])) : h("p", { class: "mut" }, "Todavía no hay personas vinculadas.")));
  }
  cargar();
  return h("section", { class: "pantalla" }, cabecera({ icon: "users", titulo: "Personas de NEXA", subtitulo: "Quién puede entrar a NEXA FEL desde NEXA CORE." }), cuerpo);
}
