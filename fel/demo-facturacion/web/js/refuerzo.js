// Tarjetas de «Mi cuenta → Seguridad» para la verificación reforzada por código de correo, los dispositivos reconocidos y las sesiones (servidor: src/auth_refuerzo.ts). TODO opcional: si el servidor no lo ofrece (404), no se muestra nada.
// Lenguaje para quien nunca lo ha usado. El código de correo NO es la verificación en dos pasos con aplicación (aal2): se dice con claridad. Ningún valor secreto pasa por aquí: el navegador no ve huellas ni identificadores de dispositivo (viajan en una cookie HttpOnly).
import { h, boton, campo, mensajeError, poner, toast } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";
import { etiquetaDispositivo } from "./seguridad.js";

const fecha = (iso) => { try { return new Date(iso).toLocaleDateString("es-GT", { day: "2-digit", month: "2-digit", year: "numeric" }); } catch { return ""; } };
const ROLES_ADMIN = ["propietario", "administrador"];

export async function tarjetasRefuerzo(recargar) {
  let n; try { n = await api.nivelAuth(); } catch { return []; }   // apagado (404) o sin sesión: nada que mostrar
  const tarjetas = [], esAdmin = ROLES_ADMIN.includes(n.rol);

  // ---------------------------------------------------------------- nivel de verificación actual
  const errN = h("p", { class: "err", role: "alert" });
  const estadoNivel = n.aal2 ? h("p", { id: "nivel-estado" }, icono("check"), " Verificación en dos pasos con tu aplicación: activa en esta sesión.")
    : n.reforzada ? h("p", { id: "nivel-estado" }, icono("check"), ` Verificación por correo vigente: te quedan ${n.minutos_restantes} min. Sirve para tareas de administración; no equivale a la verificación en dos pasos con aplicación.`)
    : h("p", { id: "nivel-estado" }, "Sin verificación reciente en esta sesión.");
  const cod = h("input", { id: "nivel-codigo", inputmode: "numeric", pattern: "[0-9]*", autocomplete: "one-time-code", maxlength: 6, placeholder: "000000", "aria-label": "Código de 6 dígitos del correo" });
  cod.addEventListener("input", () => { cod.value = cod.value.replace(/\D/g, "").slice(0, 6); });
  const pasoCodigo = h("div", { class: "form", hidden: true }, campo("Código del correo", cod), boton("Confirmar código", { id: "nivel-confirmar", icon: "check", onclick: async () => {
    errN.textContent = ""; if (!/^\d{6}$/.test(cod.value.trim())) { errN.textContent = "Escribe los 6 dígitos del código que llegó a tu correo (sin espacios)."; return; }
    try { await api.refuerzoVerificar(cod.value.trim()); toast(`Verificación por correo confirmada (${n.ventana_min} min)`); await recargar(); } catch (e) { errN.textContent = mensajeError(e); cod.select(); }
  } }));
  const bPedir = n.correo_disponible && !n.reforzada && !n.aal2 ? boton("Enviarme un código al correo", { id: "nivel-pedir", icon: "shield", onclick: async () => {
    errN.textContent = ""; bPedir.disabled = true;
    try { const r = await api.refuerzoSolicitar(); toast(r.mensaje); pasoCodigo.hidden = false; cod.focus(); } catch (e) { errN.textContent = e.reintentarEn ? e.message : mensajeError(e); } finally { setTimeout(() => { bPedir.disabled = false; }, 5000); }
  } }) : null;
  tarjetas.push(h("div", { class: "card", "data-panel": "nivel" }, h("h2", { class: "card-t" }, "Nivel de verificación"), h("div", { class: "form" }, estadoNivel,
    n.correo_disponible ? h("p", { class: "mut" }, `Para tareas de administración (usuarios, datos de la empresa…) puedes confirmar un código de 6 dígitos que enviamos a tu correo; vale ${n.ventana_min} minutos. Las acciones más delicadas (anulaciones, credenciales, canales fiscales) piden la verificación en dos pasos con aplicación.`) : null,
    bPedir, pasoCodigo, errN)));

  // ---------------------------------------------------------------- dispositivos reconocidos
  if (n.dispositivos_disponibles) {
    const errD = h("p", { class: "err", role: "alert" }), lista = h("div", { id: "dispositivos-lista", class: "form" });
    const nombre = h("input", { id: "dispositivo-nombre", maxlength: 60, value: etiquetaDispositivo(), "aria-label": "Nombre de este dispositivo", autocomplete: "off" });
    async function pintar() {
      let r; try { r = await api.dispositivosAuth(); } catch (e) { poner(lista, h("p", { class: "err" }, mensajeError(e))); return; }
      const vig = r.dispositivos.filter((d) => d.vigente);
      poner(lista, vig.length ? h("ul", { class: "lista-simple" }, ...vig.map((d) => h("li", {}, h("strong", {}, d.etiqueta || "Dispositivo"), h("small", { class: "mut" }, ` · desde ${fecha(d.creado_en)} · vence ${fecha(d.caduca_en)}`), r.este_dispositivo && vig[0] === d ? h("small", { class: "mut" }, " · (puede ser este)") : null,
        boton("Revocar", { tipo: "peligro", icon: "trash", id: `dispositivo-revocar-${d.id.slice(0, 8)}`, onclick: async () => { errD.textContent = ""; try { await api.dispositivoRevocar(d.id); toast("Dispositivo revocado: ya no se reconocerá."); await pintar(); } catch (e) { errD.textContent = mensajeError(e); } } })))) : h("p", { class: "mut", id: "dispositivos-vacio" }, "Todavía no reconoces ningún dispositivo."));
    }
    await pintar();
    tarjetas.push(h("div", { class: "card", "data-panel": "dispositivos" }, h("h2", { class: "card-t" }, "Dispositivos reconocidos"), h("div", { class: "form" },
      h("p", { class: "mut" }, "Si reconoces un dispositivo, al entrar desde él no pedimos el código del correo (si tu cuenta lo usa). Es solo para el ingreso: las tareas delicadas siguen pidiendo su verificación. Caducan a los 90 días y puedes revocarlos al instante; como máximo 5."),
      lista,
      n.reforzada || n.aal2 ? h("div", { class: "form" }, campo("Nombre de este dispositivo", nombre), boton("Reconocer este dispositivo", { id: "dispositivo-registrar", icon: "shield", onclick: async () => {
        errD.textContent = ""; try { await api.dispositivoRegistrar(nombre.value.trim()); toast("Este dispositivo quedó reconocido."); await pintar(); } catch (e) { errD.textContent = mensajeError(e); } } }))
        : h("p", { class: "mut", id: "dispositivo-requiere" }, "Para reconocer este dispositivo primero confirma un código de tu correo o usa tu aplicación de autenticación."),
      errD)));
  }

  // ---------------------------------------------------------------- mis sesiones
  const errS = h("p", { class: "err", role: "alert" });
  tarjetas.push(h("div", { class: "card", "data-panel": "sesiones" }, h("h2", { class: "card-t" }, "Mis sesiones"), h("div", { class: "form" },
    h("p", { class: "mut" }, "Si perdiste un teléfono o usaste un equipo ajeno, cierra todas las demás sesiones: esta seguirá abierta."),
    boton("Cerrar mis otras sesiones", { id: "sesiones-otras", tipo: "sec", icon: "lock", onclick: async () => { errS.textContent = ""; try { const r = await api.sesionesRevocar(); toast(r.mensaje); } catch (e) { errS.textContent = mensajeError(e); } } }), errS)));

  // ---------------------------------------------------------------- administración de la empresa: dispositivos y sesiones de las personas + consumo del correo de autenticación
  if (esAdmin) {
    const errE = h("p", { class: "err", role: "alert" }), cont = h("div", { id: "empresa-dispositivos", class: "form" }), estado = h("p", { class: "mut", id: "correo-estado" });
    async function pintarEmpresa() {
      try { const c = await api.correoEstadoAuth(); estado.textContent = c.estado === "ok" ? "Correo de verificación: consumo normal." : c.estado === "alerta" ? `Correo de verificación: ya se usó el ${c.porcentaje} % del cupo diario. Si sigue subiendo, avisa al administrador de la plataforma.` : "Correo de verificación: el cupo de hoy se agotó. Mientras tanto, usa la aplicación de autenticación."; } catch { estado.textContent = ""; }
      if (!n.dispositivos_disponibles) { poner(cont); return; }
      let r; try { r = await api.dispositivosEmpresaAuth(); } catch (e) { poner(cont, h("p", { class: "err" }, mensajeError(e))); return; }
      const porPersona = new Map(); for (const d of r.dispositivos) { if (!porPersona.has(d.user_id)) porPersona.set(d.user_id, { nombre: d.nombre, items: [] }); porPersona.get(d.user_id).items.push(d); }
      poner(cont, porPersona.size ? [...porPersona].map(([uid, p]) => h("div", { class: "form", "data-persona": uid }, h("strong", {}, p.nombre),
        h("ul", { class: "lista-simple" }, ...p.items.filter((d) => d.vigente).map((d) => h("li", {}, `${d.etiqueta || "Dispositivo"} · vence ${fecha(d.caduca_en)} `, boton("Revocar", { tipo: "peligro", icon: "trash", onclick: async () => { errE.textContent = ""; try { await api.dispositivoRevocar(d.id); toast("Dispositivo revocado."); await pintarEmpresa(); } catch (e) { errE.textContent = mensajeError(e); } } })))),
        boton("Cerrar sus sesiones y revocar sus dispositivos", { tipo: "peligro", icon: "lock", onclick: async () => { if (!confirm(`¿Cerrar todas las sesiones de ${p.nombre} y revocar sus dispositivos?`)) return; errE.textContent = ""; try { const x = await api.sesionesRevocar(uid); toast(x.mensaje); await pintarEmpresa(); } catch (e) { errE.textContent = mensajeError(e); } } }))) : h("p", { class: "mut" }, "Nadie en tu empresa tiene dispositivos reconocidos."));
    }
    await pintarEmpresa();
    tarjetas.push(h("div", { class: "card", "data-panel": "empresa-seguridad" }, h("h2", { class: "card-t" }, "Seguridad de la empresa"), h("div", { class: "form" },
      h("p", { class: "mut" }, "Dispositivos reconocidos de las personas de tu empresa. Cerrar sesiones exige una verificación reciente (código del correo o aplicación) y solo funciona con cuentas que pertenecen únicamente a tu empresa."),
      estado, cont, errE)));
  }
  return tarjetas;
}
