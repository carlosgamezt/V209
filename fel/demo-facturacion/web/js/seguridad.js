// W6 (cuentas) · Interfaz mínima de la CUENTA con Supabase Auth (solo existe con `sesion.modo === "supabase"`): inscripción de la verificación en dos pasos (TOTP), cambio de contraseña, recuperación e invitación aceptada.
// El navegador nunca ve tokens (cookies HttpOnly del servidor). El secreto TOTP y el QR llegan UNA sola vez, se muestran y se borran del DOM al activar; jamás se guardan en localStorage ni se envían a ningún sitio.
// Los enlaces de recuperación e invitación llevan el token en el FRAGMENTO (#/…?token_hash=…): main.js lo lee, lo quita de la barra de direcciones y lo pasa aquí en memoria.
import { h, boton, campo, cabecera, mensajeError, poner, toast } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api } from "./api.js";

const agrupar = (s) => s.replace(/(.{4})/g, "$1 ").trim();
async function copiar(texto) { try { await navigator.clipboard.writeText(texto); return true; } catch { return false; } }
const claveInput = (id, et, auto = "new-password") => h("input", { id, type: "password", "aria-label": et, autocomplete: auto, maxlength: 72 });

/** Bloque de inscripción de la verificación en dos pasos: pide el secreto, lo muestra una vez junto al QR y verifica el primer código. */
export function bloqueInscripcion({ alListo, textoIniciar = "Configurar verificación en dos pasos" }) {
  const cont = h("div", { class: "mfa-ins" }), err = h("p", { class: "err", role: "alert", "aria-live": "assertive" });
  let factor = null, ocupado = false;
  const inicio = () => poner(cont, h("p", { class: "mut" }, "La verificación en dos pasos protege tu cuenta: además de la contraseña, cada vez que entres escribirás un código de 6 dígitos que muestra una aplicación de tu teléfono (Google Authenticator, Microsoft Authenticator, Aegis…). Ahora la vincularás: tarda un minuto."), boton(textoIniciar, { id: "mfa-iniciar", icon: "shield", onclick: iniciar }), err);
  async function iniciar() {
    if (ocupado) return; ocupado = true; err.textContent = "";
    try { const r = await api.mfaInscribir(); factor = r.factor_id; mostrar(r); } catch (e) { err.textContent = mensajeError(e); } finally { ocupado = false; }
  }
  /** El QR llega como `data:image/svg+xml…` (Supabase). Se reconstruye con el SVG codificado: un «#» sin codificar (colores) cortaría la dirección y el QR no se vería. Solo imágenes SVG; en <img> no ejecutan scripts. */
  function srcQr(qr) {
    if (typeof qr === "string" && /^data:image\/svg\+xml;base64,[A-Za-z0-9+\/=]+$/.test(qr)) return qr;   // Supabase real: SVG de ~360 KB que el servidor entrega en base64 (un «#» no puede cortar la dirección)
    const m = typeof qr === "string" ? /^data:image\/svg\+xml[^,]*,([\s\S]*)$/.exec(qr) : null; if (!m) return null;
    let svg = m[1]; try { if (/^%3C/i.test(svg)) svg = decodeURIComponent(svg); } catch { return null; }
    return /^\s*<svg[\s>]/i.test(svg) ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) : null;
  }
  function mostrar(r) {
    const codigo = h("input", { id: "mfa-codigo", inputmode: "numeric", pattern: "[0-9]*", autocomplete: "one-time-code", maxlength: 6, placeholder: "000000", "aria-label": "Código de 6 dígitos" });
    const activar = async (ev) => {
      ev?.preventDefault(); if (ocupado) return; err.textContent = "";
      if (!/^\d{6}$/.test(codigo.value.trim())) { err.textContent = "Escribe los 6 dígitos que muestra la aplicación (sin espacios)."; codigo.focus(); return; }
      ocupado = true; b.disabled = true;
      try { const x = await api.mfaActivar(factor, codigo.value.trim()); poner(cont, h("p", { class: "ok-msg", role: "status", id: "mfa-listo" }, "Verificación en dos pasos activada.")); factor = null; await alListo(x); }   // el secreto y el QR ya no están en el DOM
      catch (e) { err.textContent = mensajeError(e); codigo.select(); } finally { ocupado = false; b.disabled = false; }
    };
    const b = boton("Activar", { id: "mfa-activar", icon: "check", onclick: activar });
    // cancelar borra la inscripción pendiente en Supabase Auth (nunca un factor ya activo); «otra clave» la cancela y genera una nueva
    const cancelar = async (volverAEmpezar) => {
      if (ocupado) return; ocupado = true; err.textContent = ""; const f = factor;
      try { if (f) await api.mfaCancelar(f); factor = null; ocupado = false; if (volverAEmpezar) await iniciar(); else inicio(); }
      catch (e) { err.textContent = mensajeError(e); ocupado = false; }
    };
    const src = srcQr(r.qr), esAndroid = /android/i.test(navigator.userAgent);
    const abrir = r.uri && /^otpauth:\/\/totp\//.test(r.uri) ? h("a", { class: "btn btn-sec", id: "mfa-abrir", href: r.uri, rel: "noopener" }, icono("shield"), h("span", {}, "Abrir en mi aplicación de autenticación")) : null;
    poner(cont,
      h("p", { class: "mut", id: "mfa-ayuda" }, "Necesitas una aplicación gratuita en tu teléfono: Google Authenticator o Microsoft Authenticator (instálala desde Play Store o App Store). Sirve cualquier aplicación TOTP."),
      h("ol", { class: "mfa-pasos" },
        h("li", {}, esAndroid && abrir ? "En este teléfono: pulsa el botón para abrir tu aplicación y añadir la cuenta; si no abre, escanea el QR desde otro dispositivo o usa la clave." : "En la aplicación elige «Añadir cuenta» → «Escanear código QR» y apunta la cámara a este código.",
          src ? h("img", { class: "mfa-qr", id: "mfa-qr", alt: "Código QR para tu aplicación de autenticación", src, width: 168, height: 168 }) : h("p", { class: "err", id: "mfa-sinqr" }, "No se pudo mostrar el código QR. Usa el botón o la clave de abajo, o pulsa «Generar otra clave»."),
          abrir),
        h("li", {}, "¿No puedes escanearlo? En la aplicación elige «Ingresar una clave de configuración» y escribe esta clave (la hora de tu teléfono debe ser automática):", h("div", { class: "mfa-secreto" }, h("code", { id: "mfa-secreto" }, agrupar(r.secreto)), h("button", { type: "button", class: "btn btn-sec", id: "mfa-copiar", onclick: async () => toast((await copiar(r.secreto)) ? "Clave copiada" : "No se pudo copiar; escríbela a mano.") }, icono("copy"), h("span", {}, "Copiar")))),
        h("li", {}, "Escribe aquí el código de 6 dígitos que muestra la aplicación para NEXA FEL (cambia cada 30 segundos).", campo("Código de verificación", codigo))),
      h("p", { class: "mut" }, r.aviso ?? "Esta clave no volverá a mostrarse."), err, b,
      h("div", { class: "mfa-otras" },
        h("button", { type: "button", class: "btn btn-sec", id: "mfa-otra", onclick: () => cancelar(true) }, "Generar otra clave"),
        h("button", { type: "button", class: "btn btn-sec", id: "mfa-cancelar", onclick: () => cancelar(false) }, "Cancelar")));
    codigo.addEventListener("keydown", (ev) => { if (ev.key === "Enter") activar(ev); });
    codigo.addEventListener("input", () => { codigo.value = codigo.value.replace(/\D/g, "").slice(0, 6); });
    codigo.focus();
  }
  inicio(); return cont;
}

/** Pantalla completa del primer ingreso sin factor (rol administrativo o plataforma): hasta activar el factor, la aplicación no sirve datos. */
export function pantallaInscripcionMfa(raiz, alListo) {
  const salir = async () => { try { await api.salir(); } catch { /* sesión ya cerrada */ } location.hash = ""; location.reload(); };
  poner(raiz, h("main", { class: "login-pagina" }, h("section", { class: "login-tarjeta", "aria-labelledby": "mfa-titulo" },
    h("div", { class: "login-marca" }, h("span", { class: "marca-logo" }, "N"), h("div", {}, h("h1", { id: "mfa-titulo" }, "Verificación en dos pasos"), h("p", { class: "mut" }, "Tu rol la exige para entrar"))),
    bloqueInscripcion({ alListo }),
    h("button", { type: "button", class: "btn btn-sec", id: "mfa-salir", onclick: salir }, "Usar otra cuenta"))));
}

/** Etiqueta legible del dispositivo para la lista («Android · Chrome»): solo sistema y navegador, sin datos personales. */
export function etiquetaDispositivo() {
  const ua = navigator.userAgent || "", so = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iPhone/iPad" : /Windows/i.test(ua) ? "Windows" : /Mac OS|Macintosh/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Dispositivo";
  const nav = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox/i.test(ua) ? "Firefox" : /Chrome|CriOS/i.test(ua) ? "Chrome" : /Safari/i.test(ua) ? "Safari" : "navegador";
  return `${so} · ${nav}`;
}

/** Pantalla completa del ingreso de un ADMINISTRADOR sin aplicación de autenticación desde un dispositivo que no reconocemos: pide el código de 6 dígitos que llega al correo de la cuenta.
 *  NO es la verificación en dos pasos con aplicación (aal2): sirve para confirmar el ingreso y para tareas de administración durante unos minutos. El correo es siempre el de la cuenta; aquí no se escribe ninguno. */
export function pantallaRefuerzo(raiz, alListo) {
  const salir = async () => { try { await api.salir(); } catch { /* sesión ya cerrada */ } location.hash = ""; location.reload(); };
  const err = h("p", { class: "err", role: "alert", "aria-live": "assertive" }), ok = h("p", { class: "ok-msg", role: "status", id: "rf-ok" });
  const codigo = h("input", { id: "rf-codigo", inputmode: "numeric", pattern: "[0-9]*", autocomplete: "one-time-code", maxlength: 6, placeholder: "000000", "aria-label": "Código de 6 dígitos del correo" });
  codigo.addEventListener("input", () => { codigo.value = codigo.value.replace(/\D/g, "").slice(0, 6); });
  const recordar = h("input", { type: "checkbox", id: "rf-recordar", checked: true }), cajaRecordar = h("label", { class: "check", hidden: true }, recordar, h("span", {}, "Reconocer este dispositivo (la próxima vez no pediré el código desde aquí). Lo puedes revocar en «Mi cuenta → Seguridad»."));
  let ocupado = false, hasta = 0, reloj = null;
  const bEnviar = boton("Enviarme el código", { id: "rf-enviar", icon: "shield", onclick: () => pedir() });
  const bConfirmar = boton("Confirmar", { id: "rf-confirmar", icon: "check", onclick: (ev) => confirmar(ev) });
  const pasoCodigo = h("div", { class: "form", hidden: true }, campo("Código del correo", codigo), cajaRecordar, bConfirmar);
  const esperar = (seg) => { hasta = Date.now() + seg * 1000; clearInterval(reloj); const pintar = () => { const r = Math.ceil((hasta - Date.now()) / 1000); if (r <= 0) { clearInterval(reloj); bEnviar.disabled = false; bEnviar.querySelector("span")?.replaceChildren(document.createTextNode("Enviarme otro código")); return; } bEnviar.disabled = true; bEnviar.querySelector("span")?.replaceChildren(document.createTextNode(`Pedir otro código en ${r} s`)); }; pintar(); reloj = setInterval(pintar, 1000); };
  async function pedir() {
    if (ocupado) return; ocupado = true; err.textContent = ""; bEnviar.disabled = true;
    try { const r = await api.refuerzoSolicitar(); ok.textContent = r.mensaje; pasoCodigo.hidden = false; codigo.value = ""; codigo.focus(); esperar(60); }
    catch (e) { err.textContent = e.reintentarEn ? e.message : mensajeError(e); if (e.reintentarEn) esperar(e.reintentarEn); else bEnviar.disabled = false; }
    finally { ocupado = false; }
  }
  async function confirmar(ev) {
    ev?.preventDefault(); if (ocupado) return; err.textContent = "";
    if (!/^\d{6}$/.test(codigo.value.trim())) { err.textContent = "Escribe los 6 dígitos del código que llegó a tu correo (sin espacios)."; codigo.focus(); return; }
    ocupado = true; bConfirmar.disabled = true;
    try {
      await api.refuerzoVerificar(codigo.value.trim());
      if (recordar.checked && !cajaRecordar.hidden) { try { await api.dispositivoRegistrar(etiquetaDispositivo()); } catch { /* el dispositivo es opcional: el ingreso ya quedó confirmado */ } }
      clearInterval(reloj); await alListo();
    } catch (e) { err.textContent = mensajeError(e); codigo.select(); } finally { ocupado = false; bConfirmar.disabled = false; }
  }
  codigo.addEventListener("keydown", (ev) => { if (ev.key === "Enter") confirmar(ev); });
  // ¿este servidor reconoce dispositivos? (solo entonces se ofrece recordarlo)
  api.nivelAuth().then((n) => { cajaRecordar.hidden = n?.dispositivos_disponibles !== true; }).catch(() => {});
  poner(raiz, tarjetaPublica("Confirma tu ingreso", "Entraste desde un dispositivo que no reconocemos",
    h("div", { class: "form" },
      h("p", { id: "rf-ayuda" }, "Te enviaremos un código de 6 dígitos al correo de tu cuenta. Escríbelo aquí para continuar."),
      h("p", { class: "mut" }, "Esto confirma que eres tú; no es la verificación en dos pasos con aplicación. Si prefieres esa opción, puedes configurarla después en «Mi cuenta»."),
      bEnviar, ok, pasoCodigo, err,
      h("button", { type: "button", class: "btn btn-sec", id: "rf-salir", onclick: salir }, "Usar otra cuenta"))));
}

/** «Mi cuenta» con Supabase Auth: verificación en dos pasos y cambio de contraseña. */
export function panelSeguridad(ctx) {
  const cuerpo = h("div", { class: "plan-col" }, h("p", { class: "cargando" }, "Cargando…"));
  async function cargar() {
    let c; try { c = await api.cuentaAuth(); } catch (e) { poner(cuerpo, h("p", { class: "err", role: "alert" }, mensajeError(e))); return; }
    const m = c.mfa, factor = m.factores[0];
    const errM = h("p", { class: "err", role: "alert" });
    const tarjetaMfa = h("div", { class: "card", "data-panel": "mfa" }, h("h2", { class: "card-t" }, "Verificación en dos pasos"),
      m.inscrito ? h("div", { class: "form" },
        h("p", { id: "mfa-estado" }, icono("check"), " Activada", factor?.nombre ? h("small", { class: "mut" }, ` · ${factor.nombre}`) : null),
        h("p", { class: "mut" }, m.requerida ? "Tu rol exige verificación en dos pasos. Si quitas el factor tendrás que configurar uno nuevo para seguir usando la aplicación." : "Puedes quitarla cuando quieras."),
        errM, boton("Quitar verificación en dos pasos", { id: "mfa-baja", tipo: "peligro", icon: "trash", onclick: async () => {
          errM.textContent = ""; if (!confirm("¿Quitar la verificación en dos pasos? Se cerrarán tus otras sesiones.")) return;
          try { const r = await api.mfaBaja(factor.id); toast(r.mensaje ?? "Verificación quitada"); if (r.mfa_inscripcion) location.reload(); else await cargar(); } catch (e) { errM.textContent = mensajeError(e); }
        } }))
        : h("div", { class: "form" }, h("p", { id: "mfa-estado" }, "No configurada"), bloqueInscripcion({ alListo: async () => { toast("Verificación en dos pasos activada"); await cargar(); } })));
    const f = { actual: "", nueva: "", repetir: "" }, errC = h("p", { class: "err", role: "alert" });
    const inp = (id, et, k, auto) => campo(et, (() => { const i = claveInput(id, et, auto); i.addEventListener("input", (e) => { f[k] = e.target.value; }); return i; })());
    const bC = boton("Cambiar contraseña", { id: "cambiar-clave", onclick: async () => {
      errC.textContent = ""; if (f.nueva.length < 12) { errC.textContent = "La contraseña nueva debe tener 12 caracteres o más."; return; } if (f.nueva !== f.repetir) { errC.textContent = "Las contraseñas nuevas no coinciden."; return; }
      bC.disabled = true; try { await api.claveAuth(f.actual, f.nueva); toast("Contraseña cambiada. Se cerraron tus otras sesiones."); await cargar(); } catch (e) { errC.textContent = mensajeError(e); bC.disabled = false; }
    } });
    const tarjetaClave = h("div", { class: "card", "data-panel": "cuenta" }, h("h2", { class: "card-t" }, "Contraseña"), h("div", { class: "form" },
      inp("clave-actual", "Contraseña actual", "actual", "current-password"), inp("clave-nueva", "Contraseña nueva (12 o más)", "nueva", "new-password"), inp("clave-repetir", "Repite la contraseña nueva", "repetir", "new-password"), errC, bC),
      h("p", { class: "mut" }, "Al cambiarla se cierran tus otras sesiones (también en otros dispositivos); esta sigue abierta."));
    const extra = h("div", { class: "plan-col", id: "tarjetas-refuerzo" });   // nivel actual, dispositivos reconocidos y sesiones (solo si el servidor las ofrece)
    poner(cuerpo, tarjetaMfa, extra, tarjetaClave);
    import("./refuerzo.js").then((m) => m.tarjetasRefuerzo(cargar)).then((t) => { if (t.length) poner(extra, t); }).catch(() => {});
  }
  cargar();
  return h("section", { class: "pantalla" }, cabecera({ icon: "lock", titulo: "Mi cuenta", subtitulo: `${ctx.estado.usuario.nombre} · ${ctx.estado.usuario.rol}` }), cuerpo);
}

export const tarjetaPublica = (titulo, subtitulo, ...hijos) => h("main", { class: "login-pagina" }, h("section", { class: "login-tarjeta", "aria-labelledby": "pub-titulo" },
  h("div", { class: "login-marca" }, h("span", { class: "marca-logo" }, "N"), h("div", {}, h("h1", { id: "pub-titulo" }, titulo), h("p", { class: "mut" }, subtitulo))), ...hijos));
export const volver = (raiz) => h("button", { type: "button", class: "btn btn-sec", id: "pub-volver", onclick: () => { history.replaceState(null, "", location.pathname); location.reload(); } }, "Volver a iniciar sesión");

/** «¿Olvidaste tu contraseña?»: pide el correo; la respuesta es SIEMPRE la misma exista o no la cuenta. */
export function pantallaRecuperar(raiz) {
  const correo = h("input", { id: "rec-correo", type: "email", "aria-label": "Correo electrónico", autocomplete: "username", placeholder: "correo@empresa.com", maxlength: 254, inputmode: "email" });
  const err = h("p", { class: "err", role: "alert" }), ok = h("p", { class: "aviso aviso-azul", role: "status", id: "rec-ok", hidden: true });
  const enviar = async (ev) => {
    ev?.preventDefault(); err.textContent = ""; ok.hidden = true; if (!/^\S+@\S+$/.test(correo.value.trim())) { err.textContent = "Escribe tu correo electrónico."; correo.focus(); return; }
    b.disabled = true; try { const r = await api.recuperarClave(correo.value.trim()); ok.textContent = r.mensaje; ok.hidden = false; } catch (e) { err.textContent = mensajeError(e); } finally { b.disabled = false; }
  };
  const b = boton("Enviar enlace", { id: "rec-enviar", icon: "mail", onclick: enviar });
  poner(raiz, tarjetaPublica("Recuperar contraseña", "Te enviaremos un enlace de un solo uso", h("form", { class: "form", onsubmit: enviar }, campo("Correo electrónico", correo), err, ok, b), volver(raiz)));
  correo.focus();
}

/** Fija la contraseña con el enlace de recuperación (un solo uso). No inicia sesión: se entra por el acceso normal (contraseña y, si la tienes, el código). */
export function pantallaRestablecer(raiz, token, esAcceso = false) {
  if (!token) { poner(raiz, tarjetaPublica("Enlace no válido", "Recuperar contraseña", h("p", { class: "mut" }, "El enlace ya se usó o no es válido. Pide uno nuevo desde «¿Olvidaste tu contraseña?»."), volver(raiz))); return; }
  const f = { nueva: "", repetir: "" }, err = h("p", { class: "err", role: "alert" });
  const nueva = claveInput("rst-clave", "Contraseña nueva (12 o más)"), repetir = claveInput("rst-repetir", "Repite la contraseña nueva");
  nueva.addEventListener("input", (e) => { f.nueva = e.target.value; }); repetir.addEventListener("input", (e) => { f.repetir = e.target.value; });
  const enviar = async (ev) => {
    ev?.preventDefault(); err.textContent = ""; if (f.nueva.length < 12) { err.textContent = "La contraseña debe tener 12 caracteres o más."; return; } if (f.nueva !== f.repetir) { err.textContent = "Las contraseñas no coinciden."; return; }
    b.disabled = true;
    try { const r = await api.restablecerClave(token, f.nueva, esAcceso); poner(raiz, tarjetaPublica("Contraseña cambiada", "Recuperar contraseña", h("p", { role: "status", id: "rst-ok" }, r.mensaje), volver(raiz))); }
    catch (e) { err.textContent = mensajeError(e); b.disabled = false; if (e.codigo === "enlace_invalido") token = null; }
  };
  const b = boton("Cambiar contraseña", { id: "rst-enviar", icon: "lock", onclick: enviar });
  poner(raiz, tarjetaPublica("Nueva contraseña", "Elige una contraseña larga que solo uses aquí", h("form", { class: "form", onsubmit: enviar }, campo("Contraseña nueva", nueva), campo("Repite la contraseña", repetir), err, b)));
  nueva.focus();
}

/** Aceptar una invitación: define la contraseña (y el nombre); si el rol exige verificación en dos pasos, el siguiente paso es inscribirla. */
export function pantallaInvitacion(raiz, token, alEntrar) {
  if (!token) { poner(raiz, tarjetaPublica("Invitación", "Nexa FEL", h("p", { class: "mut" }, "Abre el enlace que recibiste por correo. Si ya lo usaste o venció, pide que te inviten de nuevo."), volver(raiz))); return; }
  const f = { nombre: "", clave: "", repetir: "" }, err = h("p", { class: "err", role: "alert" });
  const nombre = h("input", { id: "inv-nombre", "aria-label": "Tu nombre", autocomplete: "name", maxlength: 80, placeholder: "Nombre y apellido" }), clave = claveInput("inv-clave", "Contraseña (12 o más)"), repetir = claveInput("inv-repetir", "Repite la contraseña");
  nombre.addEventListener("input", (e) => { f.nombre = e.target.value; }); clave.addEventListener("input", (e) => { f.clave = e.target.value; }); repetir.addEventListener("input", (e) => { f.repetir = e.target.value; });
  const enviar = async (ev) => {
    ev?.preventDefault(); err.textContent = "";
    if (f.nombre.trim().length < 3) { err.textContent = "Escribe tu nombre (3 caracteres o más)."; nombre.focus(); return; } if (f.clave.length < 12) { err.textContent = "La contraseña debe tener 12 caracteres o más."; return; } if (f.clave !== f.repetir) { err.textContent = "Las contraseñas no coinciden."; return; }
    b.disabled = true;
    try {
      const r = await api.aceptarInvitacion(token, f.clave, f.nombre.trim()); token = null; history.replaceState(null, "", location.pathname);
      if (r.mfa_inscripcion) pantallaInscripcionMfa(raiz, alEntrar); else await alEntrar();
    } catch (e) { err.textContent = mensajeError(e); b.disabled = false; if (e.codigo === "enlace_invalido" || e.codigo === "invitacion_no_vigente") { token = null; b.hidden = true; } }
  };
  const b = boton("Crear mi acceso", { id: "inv-aceptar", icon: "check", onclick: enviar });
  poner(raiz, tarjetaPublica("Bienvenido a Nexa FEL", "Define tu contraseña para entrar", h("form", { class: "form", onsubmit: enviar }, campo("Tu nombre", nombre), campo("Contraseña", clave, { ayuda: "12 o más caracteres. Una frase larga es mejor que algo complicado." }), campo("Repite la contraseña", repetir), err, b)));
  nombre.focus();
}
