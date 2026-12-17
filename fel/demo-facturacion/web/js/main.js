// Arranque de la demostración: estructura (menú lateral + barra superior), persona de la demostración, rutas y aviso permanente de simulación.
// Rutas: #/ (facturas), #/nueva, #/f/<id>, #/clientes, #/conceptos, #/config
import { tAmb, enProduccion } from "./ambiente.js";
import { leerPrecarga } from "./precarga.js";
import { h, poner, toast, mensajeError } from "/app/js/ui.js";
import { icono } from "/app/js/icons.js";
import { api, cambiarUsuario, usuarioActual, escrituras, fijarModoAuth, suponerModoAuth, modoConocido } from "./api.js";
import { pantallaLista } from "./lista.js";
import { pantallaLogin } from "./login.js";
import { iniciarAlEntrar } from "./calentamiento.js";

// Carga diferida de pantallas: el navegador solo descarga el código de la pantalla que se abre (la carga inicial trae solo el marco, la lista y el inicio de sesión).
const MODULOS = { pantallaFactura: "./factura.js", pantallaClientes: "./clientes.js", pantallaConceptos: "./conceptos.js", pantallaConfig: "./config.js", pantallaPlan: "./plan.js", pantallaPanel: "./panel.js", pantallaCuenta: "./cuenta.js", pantallaUsuarios: "./usuarios.js", pantallaEstablecimientos: "./establecimientos.js",
  pantallaCoreVinculos: "./core_vinculos.js", pantallaEmpresas: "./plataforma.js", pantallaEmpresa: "./plataforma.js", pantallaPlanes: "./plataforma.js", pantallaBolson: "./plataforma.js" };
// «Nueva factura» arrastra una cadena de módulos (factura + proceso + vista previa + …): se piden TODOS en paralelo desde que carga la página (el usuario aún está escribiendo su clave), así que al abrirla ya están.
const CADENA_FACTURA = ["factura", "proceso", "vista_previa", "emitido", "iva", "item_editor", "tipos", "receptor_nit", "anular", "correo", "descarga", "digifact", "dinero"].map((m) => `/web/js/${m}.js`).concat(["/app/js/calculo.js"]);
setTimeout(() => { for (const u of CADENA_FACTURA) { const l = document.createElement("link"); l.rel = "modulepreload"; l.href = u; document.head.append(l); } }, 0);
let moduloPrecargado = false;
function precargarPantallas() {   // tras pintar la primera pantalla y con el navegador libre: se descargan EN PARALELO (con sus dependencias) las pantallas diferidas, para que abrirlas no espere una cascada de archivos
  if (moduloPrecargado) return; moduloPrecargado = true;
  const poner = () => { for (const m of new Set(Object.values(MODULOS))) { const l = document.createElement("link"); l.rel = "modulepreload"; l.href = m.replace("./", "/web/js/"); document.head.append(l); } };
  if ("requestIdleCallback" in globalThis) requestIdleCallback(poner, { timeout: 2500 }); else setTimeout(poner, 800);
}
const precarga = (p) => p.catch(() => null);   // una precarga fallida nunca rompe la apertura: la pantalla pide lo suyo
// Fin de la entrada a «Nueva factura» (lo llama factura.js al terminar de pintar el formulario): separa catálogos, fecha, tipos, estado de Digifact y renderizado con las métricas de red del navegador (lo que ya estaba en caché no genera medida: 0)
globalThis.__felNuevaListo = () => requestAnimationFrame(() => { const e = globalThis.__felNuevaActual, A = globalThis.__felArranque; if (!e || e.hecho) return; e.hecho = true; const fin = performance.now();
  try { const rs = performance.getEntriesByType("resource").filter((x) => x.initiatorType === "fetch" && x.startTime >= e.t0 - 30), pick = (re) => rs.filter((x) => re.test(x.name)), dur = (re) => Math.round(pick(re).reduce((s, x) => Math.max(s, x.responseEnd - x.startTime), 0));
    const ultima = Math.max(e.t0, ...rs.map((x) => x.responseEnd)); const r = { total: Math.round(fin - e.t0), mod: e.modMs ?? 0, cat: dur(/\/api\/estado/), fecha: dur(/\/api\/fecha-emision/), tipos: dur(/\/api\/tipos-documento/), dg: dur(/\/api\/digifact\/estado/), render: Math.max(0, Math.round(fin - ultima)), cons: e.consMs, toque: e.toque };
    if (A.nuevas.length < 6) A.nuevas.push(r); } catch { /* sin Resource Timing */ } });
const marcarBytes = () => { try { const r = performance.getEntriesByType("resource").filter((x) => x.initiatorType === "fetch" && x.name.includes("/api/")); globalThis.__felArranque.solicitudes = r.length;
    const A = globalThis.__felArranque, dur = (f) => { const e = r.find(f); return e ? Math.round(e.duration) : undefined; };
    A.docsMs = dur((x) => x.name.includes("categoria=emitidos")); A.tiposMs = dur((x) => x.name.includes("/api/tipos-documento"));
    const ea = r.find((x) => x.name.includes("/api/arranque")); A.servidorMs = ea?.serverTiming?.find((s) => s.name === "fn") ? Math.round(ea.serverTiming.find((s) => s.name === "fn").duration) : undefined;   // tiempo interno de /api/arranque (Server-Timing de la propia respuesta)
    try {   // apertura DESDE EL INICIO DE LA NAVEGACIÓN (métricas del navegador): service worker, HTML, descarga de scripts, DOM
      const n = performance.getEntriesByType("navigation")[0];
      if (n) { A.navTipo = n.type; A.navSwMs = n.workerStart > 0 ? Math.max(0, Math.round(n.fetchStart - n.workerStart)) : undefined; A.navHtmlMs = Math.round(n.responseEnd - n.fetchStart); A.navDomMs = n.domContentLoadedEventEnd > 0 ? Math.round(n.domContentLoadedEventEnd - n.responseEnd) : undefined; A.navInteractivoMs = Math.round(n.domInteractive); }
      const sc = performance.getEntriesByType("resource").filter((x) => /\/(web|app)\/(js|css)\//.test(x.name)); if (sc.length) { A.recursosN = sc.length; A.recursosMs = Math.round(Math.max(...sc.map((x) => x.responseEnd)) - Math.min(...sc.map((x) => x.startTime))); }
    } catch { /* sin Navigation Timing */ }
    if (!A.sw) { A.sw = ""; caches.keys().then((ks) => { A.sw = (ks.find((k) => /^fel-est2-/.test(k)) ?? "").slice(8, 16); }).catch(() => {}); } globalThis.__felArranque.bytes = r.reduce((s, x) => s + (x.transferSize || x.encodedBodySize || 0), 0); } catch { /* sin Resource Timing */ } };
globalThis.__felMarcarBytes = marcarBytes;
const NECESITA_CATALOGOS = new Set(["pantallaFactura", "pantallaClientes", "pantallaConceptos"]);
const perezosa = (nombre, ...args) => {
  const marco = h("section", { class: "pantalla", "aria-busy": "true" }, h("p", { class: "mut" }, "Cargando…"));
  if (nombre === "pantallaFactura") args[0]?.anticiparFactura?.();
  const t0 = performance.now();
  // primera entrada y siguientes a «Nueva factura» (sin sobrescribir): inicio = el toque del acceso (si fue hace menos de 4 s) o la apertura de la ruta; el fin lo marca la propia pantalla cuando el formulario está pintado y operativo
  if (nombre === "pantallaFactura" && !args[1]) { const tq = globalThis.__felNuevaToque; globalThis.__felNuevaActual = { t0: tq && t0 - tq < 4000 ? tq : t0, ruta0: t0, toque: !!(tq && t0 - tq < 4000) }; globalThis.__felNuevaToque = 0; }   // Nueva factura, Clientes y Productos: el módulo y los catálogos completos se piden EN PARALELO (los catálogos ya pueden venir de la intención: ver «pointerdown»)
  Promise.all([import(MODULOS[nombre]), NECESITA_CATALOGOS.has(nombre) ? args[0]?.catalogos?.() : null]).then(([m]) => { if (marco.isConnected) { const tc = performance.now(), nodo = m[nombre](...args); marco.replaceWith(nodo); if (nombre === "pantallaFactura") { if (globalThis.__felNuevaActual) globalThis.__felNuevaActual.consMs = Math.round(performance.now() - tc); marcasArranque.nuevaMs = Math.round(performance.now() - t0); if (globalThis.__felNuevaActual) globalThis.__felNuevaActual.modMs = Math.round(performance.now() - globalThis.__felNuevaActual.t0); } } }).catch(() => { marco.replaceChildren(h("p", { class: "err", role: "alert" }, "No se pudo cargar la pantalla. Revisa tu conexión e inténtalo de nuevo.")); });
  return marco;
};

const raiz = document.getElementById("app");
const VERSION_DEMO = "demo-ea1";   // acceso anticipado, 1.ª iteración
// Registro mínimo de errores de la sesión (solo mensajes técnicos; nunca datos de facturas) para el botón «Reportar un problema»
const ERRORES = [];
const anotar = (t) => { ERRORES.push(`${new Date().toISOString().slice(11, 19)} ${String(t).slice(0, 160)}`); if (ERRORES.length > 8) ERRORES.shift(); };
window.addEventListener("error", (e) => anotar(`error: ${e.message}`));
window.addEventListener("unhandledrejection", (e) => anotar(`promesa: ${e.reason?.message ?? e.reason}`));
async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch { /* sin permiso: alternativa */ }
  try { const t = h("textarea", { style: "position:fixed;opacity:0" }); t.value = texto; document.body.append(t); t.select(); const ok = document.execCommand("copy"); t.remove(); return ok; } catch { return false; }
}
let alCambiarRuta = null;
const NAV = [
  { ruta: "/panel", titulo: "Panel", icon: "grid", permiso: "borradores.ver", practico: true },
  { ruta: "/nueva", titulo: "Nueva factura", corto: "Nueva", icon: "plus", permiso: "borradores.crear" },
  { ruta: "/", titulo: "Facturas emitidas", corto: "Facturas", icon: "file", permiso: "borradores.ver", exacta: true, tambien: ["/f/"] },
  { ruta: "/clientes", titulo: "Clientes", icon: "users", permiso: "clientes.ver" },
  { ruta: "/conceptos", titulo: "Conceptos", icon: "package", permiso: "conceptos.ver" },
  { ruta: "/core", titulo: "Personas de NEXA", corto: "NEXA", icon: "users", permiso: "core.vincular", practico: true, login: true, bandera: "authSupabase" },   // solo con Supabase Auth y con el permiso (la base lo decide; propietario y administrador lo tienen)
  { ruta: "/usuarios", titulo: "Usuarios", icon: "users", permiso: "usuarios.ver", practico: true },
  { ruta: "/establecimientos", titulo: "Establecimientos", corto: "Sucursales", icon: "building", permiso: "establecimientos.asignar", practico: true, bandera: "adminEstablecimientos" },
  { ruta: "/plan", titulo: "Plan y consumo", icon: "package", permiso: "facturacion.ver", practico: true },
  { ruta: "/config", titulo: "Configuración", icon: "building", permiso: "empresa.ver" },
  { ruta: "/cuenta", titulo: "Mi cuenta", icon: "lock", permiso: "borradores.ver", practico: true, login: true },
];
const NAV_MAESTRO = [
  { ruta: "/", titulo: "Empresas", icon: "building", exacta: true, tambien: ["/empresa/"] },
  { ruta: "/planes", titulo: "Planes y tarifas", icon: "package" },
  { ruta: "/bolso" + "n", titulo: "Bolsón global", icon: "shield" },
];
const iniciales = (n) => n.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();

async function iniciar(estadoInicial) {
  // Al abrir solo se pide lo INDISPENSABLE (estado ligero, en UNA solicitud con la sesión). Pendientes, tipos de documento, correo, Digifact y ventana de fechas se piden cuando su pantalla o función los necesita; los catálogos de clientes y productos, al entrar a Nueva factura, Clientes o Productos.
  if (!globalThis.__felPrecarga || Date.now() - globalThis.__felPrecarga.t > 10000) globalThis.__felPrecarga = { t: Date.now(), emitidos: precarga(api.documentosPagina("pagina=1&tam=25&categoria=emitidos")), tipos: precarga(api.tiposDocumento()) };   // en paralelo con el estado (no después de pintar)
  let estado = estadoInicial ?? await (marcasArranque.arranqueFallo ? api.estado() : api.arranque().catch(() => api.estado())), pendientes = [];
  const maestro = !!estado.esMaestro, conLogin = !!estado.login;
  const salir = async () => { try { await api.salir(); } catch { /* sesión ya cerrada */ } location.hash = ""; await arrancar(); };
  const contenido = h("div", { class: "contenido", tabindex: "-1" });
  const selUsuario = h("select", { "aria-label": "Persona de la demostración", class: "sel-usuario", onchange: async (e) => {
    cambiarUsuario(e.target.value);
    try { estado = await api.estado(); await pintarTodo(); toast(`Ahora actúas como ${estado.usuario.nombre} (${estado.usuario.rol})`); } catch (x) { toast(mensajeError(x), "error"); }
  } });
  let masAbierto = false, cerrarCuentaFn = () => {};
  const cerrarCuenta = () => cerrarCuentaFn();
  const reportar = async () => {
    const texto = ["REPORTE NEXA FEL (DEMO)", `versión: ${VERSION_DEMO}`, `pantalla: #${rutaActual()}`, `persona/rol: ${estado.usuario?.nombre ?? "?"} / ${estado.usuario?.rol ?? "plataforma"}`,
      `ventana: ${innerWidth}x${innerHeight} · ${navigator.userAgent}`, `hora: ${new Date().toISOString()}`, `errores recientes: ${ERRORES.length ? "" : "ninguno"}`, ...ERRORES, "(no incluye datos de facturas ni clientes) · ¿Qué esperabas y qué pasó? →"].join("\n");
    toast((await copiar(texto)) ? "Datos del problema copiados. Pégalos en el chat con tu descripción." : "No pude copiar automáticamente; indica pantalla, rol y qué pasó.", "ok");
  };
  const cab = h("header", { class: "cab-demo" }), nav = h("nav", { class: "nav", "aria-label": "Secciones" }), usuarioCard = h("div", { class: "usuario" }), movil = h("nav", { class: "nav-movil", "aria-label": "Secciones" });
  try { new ResizeObserver(() => document.documentElement.style.setProperty("--nav-movil-h", `${movil.offsetHeight}px`)).observe(movil); } catch { /* sin ResizeObserver: queda el valor por defecto */ }   // la barra de acciones se apoya justo encima de la navegación inferior, sea cual sea su altura
  const lateral = h("aside", { class: "lateral" }, h("a", { class: "marca", href: "#/", "aria-label": "Inicio" }, h("span", { class: "marca-logo" }, "N"), h("strong", {}, "Nexa")), h("p", { class: "lat-seccion" }, "FEL"), nav, usuarioCard);
  const ctx = {
    get estado() { return estado; },
    tiene: (p) => estado.permisos.includes(p),
    ir: (ruta, o = {}) => { if (o.reemplazar) history.replaceState(null, "", `#${ruta}`); else location.hash = ruta; if (o.reemplazar) pintar(); },
    recargarEstado: async () => { estado = await api.estado(); estadoViejo = false; },
    // catálogos completos (conjunto de trabajo de clientes y productos): solo al entrar a las pantallas que los usan; una sola solicitud compartida
    // Nueva factura: catálogos, ventana de fechas y tipos de documento se piden EN PARALELO desde la intención (tocar el acceso) o al abrir la pantalla, no uno detrás de otro; la pantalla reutiliza lo que ya viaja (caché y solicitudes en vuelo)
    anticiparFactura: () => { ctx.catalogos().catch(() => {}); api.ventanaFecha().catch(() => {}); api.tiposDocumento().catch(() => {}); },
    catalogos: () => Array.isArray(estado.clientes) ? Promise.resolve() : (catalogosP ??= api.estado().then((e) => { estado = e; estadoViejo = false; }).finally(() => { catalogosP = null; })),
    marcarEstadoViejo: () => { estadoViejo = true; },
    repintar: () => pintar(),
  };
  globalThis.__felCtx = ctx;
  if (!globalThis.__felIntencion) { globalThis.__felIntencion = true; document.addEventListener("pointerdown", (e) => { if (e.target?.closest?.("#guardar-certificar, #certificar-test")) globalThis.__felToqueCert = performance.now(); const a = e.target?.closest?.("[href='#/nueva'],[href='#/clientes'],[href='#/conceptos']"); if (a) { if (a.getAttribute("href") === "#/nueva") globalThis.__felNuevaToque = performance.now(); if (a.getAttribute("href") === "#/nueva") globalThis.__felCtx?.anticiparFactura?.(); else globalThis.__felCtx?.catalogos?.().catch(() => {}); } }, { passive: true }); }   // la INTENCIÓN (tocar el acceso) adelanta los catálogos: al abrir la pantalla ya viajan
  const rutaActual = () => location.hash.slice(1) || "/";
  const activa = (n, r) => (n.exacta ? r === n.ruta || (n.tambien ?? []).some((t) => r.startsWith(t)) : r.startsWith(n.ruta));

  let pendEn = 0, pendEscr = -1;
  async function cargarPendientes() {
    if (maestro) { pendientes = []; return; }
    if (pendEscr === escrituras && Date.now() - pendEn < 15000) return;   // sin escrituras recientes no se vuelve a pedir en cada cambio de pantalla
    pendEn = Date.now(); pendEscr = escrituras;
    try { const pre = globalThis.__felPrecarga; const r = (pre && Date.now() - pre.t < 10000 && pre.pendientes && !pre.pendUsado ? (pre.pendUsado = true, await pre.pendientes) : null) ?? await api.documentosPagina("pagina=1&tam=25&categoria=pendientes"); pendientes = r.items; pendientes.total = r.total; } catch { pendientes = []; }   // solo la primera página de pendientes (no todos los documentos)
  }
  function pintarMenu() {
    const r = rutaActual(), items = maestro ? NAV_MAESTRO : NAV.filter((n) => ctx.tiene(n.permiso) && (!n.practico || estado.practico) && (!n.login || conLogin) && (!n.bandera || estado[n.bandera]));
    const enlaces = (clase) => items.map((n) => h("a", { href: `#${n.ruta}`, class: `nv${activa(n, r) ? " act" : ""}`, "aria-current": activa(n, r) ? "page" : null }, icono(n.icon), h("span", {}, n.titulo)));
    const enlacesMovil = () => items.map((n) => h("a", { href: `#${n.ruta}`, class: `nv${activa(n, r) ? " act" : ""}`, "aria-current": activa(n, r) ? "page" : null, "aria-label": n.titulo }, icono(n.icon), h("span", {}, n.corto ?? n.titulo)));
    const todos = enlaces(), movilTodos = enlacesMovil(), principales = movilTodos.slice(0, 4), resto = todos.slice(4), restoActivo = items.slice(4).some((n) => activa(n, r));
    poner(nav, ...enlaces());
    const masBtn = h("button", { type: "button", class: `nv nv-mas${restoActivo || masAbierto ? " act" : ""}`, id: "nav-mas", "aria-expanded": String(masAbierto), "aria-label": "Más secciones", onclick: () => { masAbierto = !masAbierto; pintarMenu(); } }, icono("menu"), h("span", {}, "Más"));
    const hoja = h("div", { class: "hoja-mas", role: "menu", hidden: !masAbierto, onclick: () => { masAbierto = false; } }, ...resto, h("button", { type: "button", class: "nv", id: "reportar-problema-mas", onclick: reportar }, icono("info"), h("span", {}, "Reportar un problema")));
    poner(movil, ...principales, ...(resto.length ? [masBtn, hoja] : []));
    poner(usuarioCard, h("span", { class: "avatar" }, iniciales(estado.usuario.nombre)), h("div", {}, h("strong", {}, estado.usuario.nombre), h("small", {}, maestro ? "Administrador de la plataforma" : estado.usuario.rol)),
      conLogin ? h("button", { type: "button", class: "icon-btn", id: "cerrar-sesion", title: "Cerrar sesión", "aria-label": "Cerrar sesión", onclick: salir }, icono("logout")) : null);
  }
  // pendientes: solo cuando la persona abre la campana o el menú de la cuenta (antes se pedían en cada pantalla); al llegar se repinta la cabecera y se reabre lo que estaba abierto
  let pendCargados = false;
  const nPend = () => pendCargados || pendientes.length ? pendientes.length : (estado.pendientes_total ?? 0);   // el contador viene en el arranque; la lista se pide al abrir la campana
  function pendientesBajoDemanda(donde) {
    if (maestro) return; const antes = pendEn;
    cargarPendientes().then(() => { if (pendCargados && pendEn === antes) return; pendCargados = true; pintarCab(); if (donde === "campana") { const p = document.querySelector(".campana-panel"), b = document.querySelector(".campana .icon-circ"); if (p && b) { p.hidden = false; b.setAttribute("aria-expanded", "true"); } } else document.getElementById("menu-cuenta")?.click(); });
  }
  function pintarCab() {
    if (!conLogin) poner(selUsuario, ...estado.usuarios.map((u) => h("option", { value: u.clave, selected: u.clave === estado.usuario.clave }, `${u.nombre} · ${u.rol}`)));
    if (!conLogin) selUsuario.value = usuarioActual();
    const campana = h("div", { class: "campana" });
    const panel = h("div", { class: "campana-panel", hidden: true, role: "region", "aria-label": "Pendientes" },
      h("strong", {}, "Requieren atención"),
      pendientes.length ? pendientes.map((d) => h("a", { href: `#/f/${d.id}`, onclick: () => { panel.hidden = true; } },
        h("span", {}, `BR-${String(d.numero_borrador).padStart(4, "0")} · ${d.cliente_nombre ?? "Sin receptor"}`),
        h("small", {}, d.alertas > 0 ? "Alerta fiscal abierta" : d.estado_fiscal === "por_verificar" ? "Por verificar con el proveedor" : "Envío en curso"))) : h("p", { class: "mut" }, "No hay nada pendiente."));
    const btn = h("button", { type: "button", class: "icon-circ", "aria-label": `Pendientes: ${nPend()}`, "aria-expanded": "false", onclick: () => { panel.hidden = !panel.hidden; btn.setAttribute("aria-expanded", String(!panel.hidden)); if (!panel.hidden) pendientesBajoDemanda("campana"); } }, icono("info"), nPend() ? h("span", { class: "punto" }, String(nPend())) : null);
    poner(campana, btn, panel);
    // móvil (≤ 900 px): marca + avatar con el menú de la cuenta (nombre, empresa, estado de la demostración, pendientes y «Cerrar sesión»); en PC se conserva el encabezado de siempre
    cerrarCuenta();
    const selUsuarioMovil = !conLogin ? h("select", { "aria-label": "Actuar como", class: "sel-usuario", onchange: (e) => { selUsuario.value = e.target.value; selUsuario.dispatchEvent(new Event("change")); } }, ...estado.usuarios.map((u) => h("option", { value: u.clave, selected: u.clave === estado.usuario.clave }, `${u.nombre} · ${u.rol}`))) : null;
    const itemsPend = pendientes.length ? pendientes.map((d) => h("a", { href: `#/f/${d.id}`, class: "mc-pend", onclick: () => cerrarCuenta() },
      h("span", {}, `BR-${String(d.numero_borrador).padStart(4, "0")} · ${d.cliente_nombre ?? "Sin receptor"}`), h("small", {}, d.alertas > 0 ? "Alerta fiscal abierta" : d.estado_fiscal === "por_verificar" ? "Por verificar con el proveedor" : "Envío en curso"))) : [h("p", { class: "mut mc-nada" }, "No hay nada pendiente.")];
    const menuCuenta = h("div", { class: "menu-cuenta", id: "menu-cuenta-panel", role: "menu", "aria-label": "Cuenta", hidden: true },
      h("div", { class: "mc-id" }, h("strong", {}, estado.usuario.nombre), h("small", {}, maestro ? "Administrador de la plataforma" : `${estado.usuario.rol} · ${estado.empresa.nombre_comercial}`)),
      h("p", { class: "mc-demo" }, estado.persistente ? "DEMO · datos persistentes de prueba" : "DEMO · datos NO persistentes"),
      selUsuarioMovil ? h("label", { class: "campo" }, h("span", { class: "campo-et" }, "Actuar como"), selUsuarioMovil) : null,
      maestro ? null : h("div", { class: "mc-pendientes" }, h("strong", { class: "et" }, `Requieren atención${nPend() ? ` (${nPend()})` : ""}`), ...itemsPend),
      conLogin ? h("button", { type: "button", class: "mc-salir", id: "cerrar-sesion-cab", role: "menuitem", onclick: salir }, icono("logout"), h("span", {}, "Cerrar sesión")) : null);
    const bAvatar = h("button", { type: "button", class: "avatar-btn", id: "menu-cuenta", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": `Cuenta de ${estado.usuario.nombre}${nPend() ? ` · ${nPend()} pendiente(s)` : ""}`,
      onclick: (e) => { e.stopPropagation(); menuCuenta.hidden ? abrirCuenta() : cerrarCuenta(); } }, h("span", { class: "avatar" }, iniciales(estado.usuario.nombre)), nPend() ? h("span", { class: "punto-av", "aria-hidden": "true" }) : null);
    const cuentaWrap = h("div", { class: "cuenta-wrap" }, bAvatar, menuCuenta);
    const fueraCuenta = (e) => { if (!cuentaWrap.contains(e.target)) cerrarCuenta(); }, teclaCuenta = (e) => { if (e.key === "Escape") { cerrarCuenta(); bAvatar.focus(); } };
    function abrirCuenta() { pendientesBajoDemanda("cuenta"); menuCuenta.hidden = false; bAvatar.setAttribute("aria-expanded", "true"); document.addEventListener("click", fueraCuenta); document.addEventListener("keydown", teclaCuenta); }
    cerrarCuentaFn = () => { menuCuenta.hidden = true; bAvatar.setAttribute("aria-expanded", "false"); document.removeEventListener("click", fueraCuenta); document.removeEventListener("keydown", teclaCuenta); };
    poner(cab,
      h("div", { class: "cab-fila" },
        h("div", { class: "cab-marca" }, h("span", { class: "marca-logo" }, "N"), h("strong", {}, "Nexa FEL")),
        h("div", { class: "cab-tit" }, h("strong", {}, "Nexa FEL"), h("span", { class: "mut" }, "Facturación electrónica")),
        h("div", { class: "cab-der" },
          h("div", { class: "emp-sel", title: maestro ? "Plataforma" : "Empresa ficticia de la demostración" }, icono("building"), h("strong", {}, (maestro ? "PLATAFORMA" : estado.empresa.nombre_comercial).toUpperCase())),
          campana,
          conLogin ? h("span", { class: "cab-usuario", id: "usuario-actual" }, estado.usuario.nombre) : h("label", { class: "cab-usuario" }, h("span", { class: "mut" }, "Actuar como"), selUsuario)),
        cuentaWrap),
      h("div", { class: "banda-simulado", role: "status" }, icono("lock"), h("strong", {}, "SIMULADO - SIN VALOR FISCAL"), h("span", { class: "tag-demo" }, estado.persistente ? "DEMO · datos persistentes de prueba" : "DEMO · datos NO persistentes"), h("span", { class: "banda-det" }, "No se conecta a SAT ni a ningún certificador; nada de lo que ves se emite de verdad.")));
    // ambiente de pruebas con Digifact TEST: el rótulo lo dice así («TEST · SIN VALOR FISCAL»); sin Digifact TEST sigue siendo «SIMULADO»
    { const dgP = api.digifactEstado(); iniciarAlEntrar(dgP, ctx.tiene); dgP.then((dg) => { if (dg?.habilitado) globalThis.__felAmbienteDigifact = dg.ambiente; if (dg?.habilitado && dg.ambiente === "PRODUCCION") { if (!maestro) document.title = "NEXA FEL · Facturación electrónica"; cab.querySelector(".banda-simulado")?.remove(); const pie = document.querySelector(".pie-demo"); if (pie?.firstChild?.nodeType === 3) pie.firstChild.textContent = "Nexa FEL · facturación electrónica"; return; } if (dg?.habilitado) { const b = cab.querySelector(".banda-simulado strong"); if (b) b.textContent = "TEST · SIN VALOR FISCAL"; const det = cab.querySelector(".banda-simulado .banda-det"); if (det) det.textContent = "Conectado a Digifact TEST (ambiente de pruebas): certifica de verdad en TEST; no es una factura real ni se envía a SAT."; const tg = cab.querySelector(".banda-simulado .tag-demo"); if (tg) tg.textContent = "TEST · datos de prueba"; } }).catch(() => {}); }
  }
  let estadoViejo = false, catalogosP = null;
  globalThis.__felCtx = null;   // el estado general (catálogos) solo se vuelve a pedir si algo lo dejó desactualizado Y se entra a una pantalla que lo usa
  function pintar() {
    if (leerPrecarga(rutaActual())) history.replaceState(null, "", "#/nueva");   // precarga desde otra app de NEXA (web/js/precarga.js): se lee y se quita de la barra
    const ruta = rutaActual();
    if (estadoViejo && /^\/(nueva|clientes|conceptos|config)/.test(ruta)) { estadoViejo = false; api.estado().then((e) => { estado = e; }).catch(() => { estadoViejo = true; }); }
    let vista;
    if (maestro) {
      if (ruta.startsWith("/empresa/")) vista = perezosa("pantallaEmpresa", ctx, ruta.split("/")[2]); else if (ruta === "/planes") vista = perezosa("pantallaPlanes", ctx); else if (ruta === "/bolson") vista = perezosa("pantallaBolson", ctx); else vista = perezosa("pantallaEmpresas", ctx);
      poner(contenido, vista); pintarMenu(); document.title = tAmb("NEXA FEL · Plataforma (SIMULADO)", "NEXA FEL · Plataforma"); return;
    }
    if (ruta === "/nueva") vista = perezosa("pantallaFactura", ctx, null);
    else if (ruta.startsWith("/f/")) vista = perezosa("pantallaFactura", ctx, ruta.split("/")[2]);
    else if (ruta === "/clientes") vista = perezosa("pantallaClientes", ctx);
    else if (ruta === "/conceptos") vista = perezosa("pantallaConceptos", ctx);
    else if (ruta === "/plan" && estado.practico) vista = perezosa("pantallaPlan", ctx);
    else if (ruta === "/panel" && estado.practico) vista = perezosa("pantallaPanel", ctx);
    else if (ruta === "/cuenta" && conLogin) vista = perezosa("pantallaCuenta", ctx);
    else if (ruta === "/usuarios" && estado.practico) vista = perezosa("pantallaUsuarios", ctx);
    else if (ruta === "/core" && estado.authSupabase && ctx.tiene("core.vincular")) vista = perezosa("pantallaCoreVinculos", ctx);
    else if (ruta === "/establecimientos" && estado.practico && estado.adminEstablecimientos && (estado.permisos ?? []).includes("establecimientos.asignar")) vista = perezosa("pantallaEstablecimientos", ctx);
    else if (ruta === "/config") vista = perezosa("pantallaConfig", ctx);
    else vista = pantallaLista(ctx);
    poner(contenido, vista); pintarMenu(); precargarPantallas();
    if (!marcasArranque.operativoMs) { marcasArranque.operativoMs = Math.round(performance.now()); marcasArranque.primerPintadoMs = Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0); marcarBytes(); }
    document.title = tAmb("NEXA FEL · Demostración (SIMULADO)", "NEXA FEL · Facturación electrónica");   // producción: sin «SIMULADO» en la pestaña (Carlos, 16-dic-2026)
  }
  async function pintarTodo() { pintarCab(); pintar(); }
  pintarCab();
  poner(raiz, h("div", { class: "shell" }, lateral, h("main", { class: "principal" }, cab, contenido, h("footer", { class: "pie-demo" }, enProduccion() ? "Nexa FEL · facturación electrónica" : estado.persistente ? "Empresa y personas ficticias. Datos de prueba persistentes." : "Empresa y personas ficticias. Los datos viven solo en la memoria de este programa y se pierden al cerrarlo.", " · ", h("button", { type: "button", class: "enlace-btn", id: "reportar-problema", onclick: reportar }, "Reportar un problema"), ` · ${VERSION_DEMO}`))), movil);
  if (alCambiarRuta) window.removeEventListener("hashchange", alCambiarRuta);
  alCambiarRuta = () => { pintar(); contenido.focus({ preventScroll: true }); }; window.addEventListener("hashchange", alCambiarRuta);
  pintar();
}
// Marcas de arranque (solo números, en memoria): viajan con el SIGUIENTE evento de telemetría que ya existe (la certificación); no se envía nada solo para medir.
const marcasArranque = globalThis.__felArranque = { version: "demo-ea1", appInicioMs: Math.round(performance.now()), nuevas: [] };   // appInicioMs: desde el inicio de la navegación hasta que ESTE módulo empieza a ejecutarse (service worker + HTML + descarga de scripts)
let escuchando = false;
async function arrancar() {
  if (!escuchando) { escuchando = true; document.addEventListener("fel-refuerzo-requerido", () => { arrancar().catch(mostrar); });   // el ingreso necesita el código del correo: se vuelve a la pantalla de acceso, que lo pide
  document.addEventListener("fel-sesion-vencida", () => { toast("Tu sesión terminó. Inicia sesión de nuevo.", "error"); if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => { /* sin service worker la aplicación funciona igual */ });
arrancar().catch(mostrar); }); }
  let sesion = null, estadoInicial = null;
  // Ruta de arranque: con el modo «supabase» ya conocido (de una apertura anterior) se pide TODO a la vez y SIN la cabecera de personas de la demostración (el servidor la rechaza con razón): «/api/arranque» (sesión + estado indispensable) y,
  // en paralelo, la primera página de «Emitidos» y los tipos (solo se usan si la sesión resulta válida). Sin modo conocido (primera visita) o ante cualquier fallo, el camino de siempre; ruta y motivo quedan registrados.
  const modoPrevio = modoConocido(); marcasArranque.ruta = "sesion_estado"; marcasArranque.motivo = modoPrevio === "demo" ? "demo" : modoPrevio ? "" : "modo_desconocido";
  if (modoPrevio === "supabase") {
    suponerModoAuth(true); const t0 = performance.now();
    globalThis.__felPrecarga = { t: Date.now(), emitidos: precarga(api.documentosPagina("pagina=1&tam=25&categoria=emitidos", { silencioso: true })), tipos: precarga(api.tiposDocumento({ silencioso: true })) };
    try { estadoInicial = await api.arranque(); sesion = { autenticado: true, modo: estadoInicial.authSupabase ? "supabase" : undefined }; marcasArranque.arranqueMs = Math.round(performance.now() - t0); marcasArranque.ruta = "arranque"; marcasArranque.motivo = "ok"; }
    catch (e) { estadoInicial = null; marcasArranque.arranqueFallo = true; marcasArranque.motivo = `respaldo_${e?.status ?? 0}_${String(e?.codigo ?? "").replace(/[^a-z_]/g, "").slice(0, 24)}`; suponerModoAuth(false); }
  }
  if (!sesion) { const t0 = performance.now(); try { sesion = await api.sesion(); } catch (e) { if (e.status !== 404) throw e; } marcasArranque.sesionMs = Math.round(performance.now() - t0); }   // 404: modo de pruebas (selector de personas, sin contraseña)
  fijarModoAuth(sesion?.modo === "supabase");   // con Supabase Auth no hay selector de personas ni cabecera de persona
  const alEntrar = () => iniciar().catch((e) => e?.codigo === "refuerzo_requerido" ? import("./seguridad.js").then((m) => m.pantallaRefuerzo(raiz, alEntrar)) : mostrar(e));
  const pc = /^#\/core\?(.*)$/.exec(location.hash);   // entrada desde NEXA CORE: pase y verificador viajan en el FRAGMENTO (no llegan al servidor) y se quitan de la barra de direcciones al leerlos (web/js/core_pase.js)
  if (pc && sesion?.modo === "supabase") return (await import("./core_pase.js")).pantallaPaseCore(raiz, new URLSearchParams(pc[1]), alEntrar, () => { history.replaceState(null, "", "#/"); return arrancar(); });
  if (sesion?.modo === "supabase") {   // pantallas SIN sesión de la cuenta: recuperar contraseña e invitación. El token viene en el fragmento del enlace del correo: se lee, se quita de la barra de direcciones y solo vive en memoria
    // Enlace PREDETERMINADO de Supabase Auth: tras /verify regresa con la sesión de recuperación en el fragmento («#access_token=…&type=recovery») o con el error («#error_code=otp_expired»). Se lee, se quita de la barra y solo vive en memoria.
    if (/^#(?!\/)/.test(location.hash)) {
      const hp = new URLSearchParams(location.hash.slice(1)), seg0 = await import("./seguridad.js");
      if (hp.get("type") === "recovery" && hp.get("access_token")) { const t = hp.get("access_token"); history.replaceState(null, "", "#/recuperar"); return seg0.pantallaRestablecer(raiz, t, true); }
      if (hp.get("error_code") || hp.get("error")) { history.replaceState(null, "", "#/recuperar"); return seg0.pantallaRestablecer(raiz, null); }   // enlace vencido o ya usado: mensaje claro y vuelta a pedir uno nuevo
    }
    const m = /^#\/(recuperar|invitacion)(?:\?(.*))?$/.exec(location.hash);
    if (m) {
      const token = new URLSearchParams(m[2] ?? "").get("token_hash"), seg = await import("./seguridad.js"); history.replaceState(null, "", `#/${m[1]}`);
      return m[1] === "invitacion" ? seg.pantallaInvitacion(raiz, token, alEntrar) : token ? seg.pantallaRestablecer(raiz, token) : seg.pantallaRecuperar(raiz);
    }
    if (!sesion.autenticado && sesion.mfa_inscripcion) return (await import("./seguridad.js")).pantallaInscripcionMfa(raiz, alEntrar);   // primer ingreso sin factor (tras recargar)
    if (!sesion.autenticado && sesion.refuerzo_requerido) return (await import("./seguridad.js")).pantallaRefuerzo(raiz, alEntrar);   // administrador sin TOTP en un dispositivo no reconocido: falta el código del correo (tras recargar)
  }
  if (sesion && !sesion.autenticado) return pantallaLogin(raiz, sesion, alEntrar);   // al entrar no se vuelve a pedir la sesión: ya se sabe que está autenticada
  await iniciar(estadoInicial);
}
const mostrar = (e) => { console.error(e); poner(raiz, h("p", { class: "err", role: "alert", style: "padding:24px" }, mensajeError(e))); };
// Service worker: archivos estáticos de UNA construcción desde la caché (apertura instantánea). Una versión nueva se descarga en segundo plano y se activa AL ABRIR si no hay una factura ni una ventana abiertas
// (se recarga una sola vez); si la persona está trabajando, se aplica en el siguiente arranque. Nunca se mezclan construcciones.
if ("serviceWorker" in navigator) {
  const habiaControlador = !!navigator.serviceWorker.controller; let recargado = false;
  const seguro = () => !document.querySelector(".pf, .modal, [role=dialog]");
  const aplicar = (w) => { if (habiaControlador && seguro()) w.postMessage({ tipo: "activar" }); };
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (habiaControlador && !recargado) { recargado = true; location.reload(); } });
  navigator.serviceWorker.register("/sw.js").then((reg) => {
    const seguir = (w) => { if (!w) return; if (w.state === "installed") aplicar(w); else w.addEventListener("statechange", () => { if (w.state === "installed") aplicar(w); }); };
    seguir(reg.waiting); seguir(reg.installing);   // la versión nueva puede estar ya descargándose o esperando cuando la página termina de arrancar
    reg.addEventListener("updatefound", () => seguir(reg.installing));
  }).catch(() => { /* sin service worker la aplicación funciona igual */ });
}
arrancar().catch(mostrar);
