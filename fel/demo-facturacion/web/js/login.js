// Pantalla de inicio de sesión de la demostración: usuarios ficticios, contraseña, «Recordar este dispositivo» y mensajes claros.
// Con `sesion.modo === "supabase"` (W6) el acceso es por Supabase Auth: correo + contraseña y, si la cuenta lo exige, el código de la aplicación de autenticación; el navegador nunca ve los tokens (cookies HttpOnly del servidor).
// Sin él, es el acceso de la demostración (personas ficticias), solo para probar el recorrido completo.
import { h, boton, campo, mensajeError, poner } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";

export function pantallaLogin(raiz, sesion, alEntrar) {
  const err = h("p", { class: "err", role: "alert", "aria-live": "assertive" });
  const supa = sesion.modo === "supabase";
  const usuario = supa ? h("input", { id: "login-correo", type: "email", "aria-label": "Correo electrónico", autocomplete: "username", placeholder: "correo@empresa.com", maxlength: 254, inputmode: "email" })
    : h("select", { id: "login-usuario", "aria-label": "Usuario", autocomplete: "username" }, ...sesion.usuarios.map((u) => h("option", { value: u.clave }, `${u.nombre} · ${u.rol === "maestro" ? "administrador de la plataforma" : u.rol}`)));
  if (!supa) usuario.value = "ana";
  const clave = h("input", { id: "login-clave", type: "password", "aria-label": "Contraseña", autocomplete: "current-password", placeholder: "Contraseña", maxlength: 80 });
  const recordar = h("input", { type: "checkbox", id: "login-recordar", "aria-label": "Recordar este dispositivo" });
  const codigo = h("input", { id: "login-codigo", "aria-label": "Código de verificación", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "000000" });
  const campoCodigo = campo("Código de verificación (6 dígitos)", codigo, { ayuda: "Verificación en dos pasos con tu aplicación de autenticación." }); campoCodigo.hidden = true;
  const ayuda = h("small", { class: "campo-ayuda", id: "login-ayuda" }, "");
  const describir = () => { ayuda.textContent = supa ? "" : sesion.usuarios.find((u) => u.clave === usuario.value)?.descripcion ?? ""; };
  usuario.addEventListener("change", describir); describir();
  let ocupado = false, soloCodigo = false;   // soloCodigo: la contraseña ya se aceptó (o se recargó la página) y falta el código de dos pasos
  const campoUsuario = campo(supa ? "Correo electrónico" : "Usuario", usuario, {}), campoClave = campo("Contraseña", clave, {});
  const mostrarCodigo = () => { soloCodigo = true; campoUsuario.hidden = true; campoClave.hidden = true; ayuda.hidden = true; campoCodigo.hidden = false; codigo.focus(); };
  const entrar = async (ev) => {
    ev?.preventDefault(); if (ocupado) return; err.textContent = "";
    if (supa && soloCodigo) {   // segundo paso: el código de 6 dígitos
      if (!/^\d{6}$/.test(codigo.value.trim())) { err.textContent = "Escribe el código de 6 dígitos."; codigo.focus(); return; }
      ocupado = true; b.disabled = true;
      try { await api.verificarMfa(codigo.value.trim()); await alEntrar(); } catch (e) { err.textContent = mensajeError(e); codigo.select(); } finally { ocupado = false; b.disabled = false; }
      return;
    }
    if (supa && !usuario.value.trim()) { err.textContent = "Escribe tu correo electrónico."; usuario.focus(); return; }
    if (!clave.value) { err.textContent = "Escribe la contraseña."; clave.focus(); return; }
    ocupado = true; b.disabled = true;
    try {
      if (supa) { const r = await api.entrarAuth(usuario.value.trim(), clave.value); clave.value = ""; if (r.mfa_requerido) { mostrarCodigo(); return; } if (r.mfa_inscripcion) { (await import("./seguridad.js")).pantallaInscripcionMfa(raiz, alEntrar); return; } if (r.refuerzo_requerido) { (await import("./seguridad.js")).pantallaRefuerzo(raiz, alEntrar); return; } await alEntrar(); return; }   // primer ingreso sin factor: solo puede inscribirlo
      await api.entrar(usuario.value, clave.value, recordar.checked, codigo.value.trim() || undefined); await alEntrar();
    }
    catch (e) { err.textContent = mensajeError(e); if (e.codigo === "mfa_requerido" || e.codigo === "mfa_incorrecto") { campoCodigo.hidden = false; codigo.focus(); codigo.select(); } else clave.select(); } finally { ocupado = false; b.disabled = false; }
  };
  const b = boton("Entrar", { id: "login-entrar", icon: "lock", onclick: entrar });
  poner(raiz, h("main", { class: "login-pagina" }, h("form", { class: "login-tarjeta", onsubmit: entrar, "aria-labelledby": "login-titulo" },
    h("div", { class: "login-marca" }, h("span", { class: "marca-logo" }, "N"), h("div", {}, h("h1", { id: "login-titulo" }, "Nexa FEL"), h("p", { class: "mut" }, "Facturación electrónica"))),
    supa ? null : h("div", { class: "banda-simulado login-banda", role: "status" }, icono("lock"), h("strong", {}, "SIMULADO - SIN VALOR FISCAL"), h("span", {}, "Demostración: no se conecta a SAT ni a ningún certificador.")),   // con Supabase Auth (TEST u producción) el ambiente real se rotula al entrar (cabecera), no aquí
    campoUsuario, ayuda, campoClave, campoCodigo,
    supa ? null : h("label", { class: "login-recordar" }, recordar, h("span", {}, "Recordar este dispositivo"), h("small", { class: "mut" }, "Mantiene la sesión hasta 7 días sin actividad (14 como máximo). No lo uses en equipos compartidos.")),
    err, b,
    supa ? h("button", { type: "button", class: "btn btn-sec", id: "login-olvide", onclick: async () => { history.replaceState(null, "", "#/recuperar"); (await import("./seguridad.js")).pantallaRecuperar(raiz); } }, "¿Olvidaste tu contraseña?") : null,
    supa ? h("button", { type: "button", class: "btn btn-sec", id: "login-otra-cuenta", onclick: async () => { try { await api.salir(); } catch { /* sin sesión */ } location.reload(); } }, "Usar otra cuenta") : null,
    supa ? null : h("p", { class: "aviso aviso-azul login-demo" }, icono("info"), sesion.clave_demo ? h("span", {}, "Demostración con personas ficticias. Contraseña de todos los usuarios: ", h("strong", { class: "mono" }, sesion.clave_demo))
      : h("span", {}, "Demostración con personas ficticias. Las contraseñas de esta sesión las muestra el programa en su ventana al iniciarse.")))));
  if (supa && sesion.mfa_requerido) mostrarCodigo(); else (supa ? usuario : clave).focus();
}
