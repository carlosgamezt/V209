// Cliente HTTP de la demostración. Todas las operaciones pasan por el servidor local, que usa las funciones SQL y el orquestador reales.
export class ErrorApi extends Error {
  constructor(mensaje, codigo = "error", status = 0) { super(mensaje); this.codigo = codigo; this.status = status; }
}
let usuario = "ana";
try { const g = localStorage.getItem("fel_demo_usuario"); if (g && ["ana", "luis", "marta", "pedro"].includes(g)) usuario = g; } catch { /* sin almacenamiento: se usa el predeterminado */ }
export const usuarioActual = () => usuario;
// Con Supabase Auth (W6) la persona la decide el servidor por la sesión: no hay selector de personas y no se envía `x-demo-usuario` (el servidor lo rechazaría). Los tokens viven solo en cookies HttpOnly: este código nunca los ve.
let modoAuth = false;
export const fijarModoAuth = (v) => { modoAuth = !!v; try { globalThis.localStorage?.setItem("nexa_fel_modo", v ? "supabase" : "demo"); } catch { /* sin almacenamiento */ } };   // el modo confirmado por el servidor se recuerda: la próxima apertura sabe si debe (o no) enviar la cabecera de personas de la demostración
export const modoConocido = () => { try { const m = globalThis.localStorage?.getItem("nexa_fel_modo"); return m === "supabase" || m === "demo" ? m : null; } catch { return null; } };
export const suponerModoAuth = (v) => { modoAuth = !!v; };   // solo en memoria: antes de la primera respuesta se actúa según el modo recordado; el servidor lo confirma o se vuelve al camino de siempre
export function cambiarUsuario(u) { usuario = u; generacion++; CACHE.clear(); ENVUELO.clear(); try { localStorage.setItem("fel_demo_usuario", u); } catch { /* ignorado */ } }

// ---------------------------------------------------------------- caché segura en MEMORIA (nunca en disco, localStorage ni cachés compartidas)
// Solo para lecturas con TTL corto (catálogos y estado del canal). Está atada a UNA sesión: se vacía al entrar, salir, vencer la sesión, cambiar de persona y tras cualquier escritura que
// pueda cambiar lo leído. Además, las lecturas idénticas simultáneas comparten una sola solicitud. Los documentos y datos fiscales jamás se cachean.
const CACHE = new Map(), ENVUELO = new Map();
const TTL_MS = { "/api/tipos-documento": 300000, "/api/correo/estado": 300000, "/api/digifact/estado": 60000, "/api/fecha-emision": 60000 };
let generacion = 0;
export let escrituras = 0;   // cuenta las escrituras: quien guarda datos derivados (p. ej. pendientes) sabe cuándo refrescarlos
export function vaciarCache() { generacion++; CACHE.clear(); ENVUELO.clear(); }
if (typeof document !== "undefined") document.addEventListener("fel-sesion-vencida", vaciarCache);
export const estadisticasCache = { aciertos: 0, fallos: 0, compartidas: 0 };

// MEDICIÓN LIGERA del flujo «Guardar y certificar» (solo si factura.js abrió `globalThis.__felMedida`): por petición guarda clase, milisegundos y, si el servidor las manda, las etapas de «Server-Timing» (solo números). Nunca rutas con identificadores, cuerpos ni cabeceras.
function registrar(metodo, ruta, ms, st) {
  const M = globalThis.__felMedida; if (!M) return;
  const c = metodo === "POST" && ruta === "/api/documentos" ? "guardar" : ruta === "/api/documentos/guardar-certificar" ? "unificada" : /\/digifact\/certificar-todo$/.test(ruta) ? "cert" : ruta === "/api/estado" ? "estado" : metodo === "GET" && /^\/api\/documentos\/[^/]+$/.test(ruta) ? "doc" : ruta === "/api/digifact/calentar" ? "calentar" : "otra";
  const e = { c, ms: Math.round(ms), fin: performance.now(), n: `${metodo}_${ruta}`.toLowerCase().replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "id").replace(/\?.*$/, "").replace(/^(get|post|put|delete)_\/api\//, "$1_").replace(/[^a-z0-9]+/g, "_").slice(0, 50) }; if ((c === "guardar" || c === "cert" || c === "unificada") && st) { e.st = {}; e.sn = {}; for (const p of String(st).split(",")) { const m = /^\s*([a-z_0-9]+);dur=([\d.]+)(?:;desc="?(\d+))?/.exec(p); if (m) { e.st[m[1]] = Math.round(Number(m[2])); e.sn[m[1]] = Number(m[3] ?? 1); } } }
  M.reg.push(e);
}
async function pedir(metodo, ruta, cuerpo, opciones) {
  const tIni = performance.now();
  let r;
  try {
    const bruto = typeof Blob !== "undefined" && cuerpo instanceof Blob;   // el logotipo viaja en bruto (sin base64) con su propio Content-Type
    r = await fetch(ruta, { method: metodo, headers: { "x-demo": "1", ...(modoAuth ? {} : { "x-demo-usuario": usuario }), "content-type": bruto ? cuerpo.type : "application/json" }, body: cuerpo === undefined ? undefined : bruto ? cuerpo : JSON.stringify(cuerpo), signal: opciones.signal });
  } catch (e) { if (e?.name === "AbortError") throw e; throw new ErrorApi("No hay conexión con el servidor de la demostración.", "red", 0); }
  let datos = null; try { datos = await r.json(); } catch { /* sin cuerpo */ }
  registrar(metodo, ruta, performance.now() - tIni, r.headers.get("server-timing"));
  if (!opciones?.silencioso && r.status === 401 && (datos?.codigo === "no_sesion" || (modoAuth && datos?.codigo === "mfa_requerido"))) document.dispatchEvent(new Event("fel-sesion-vencida"));
  if (!opciones?.silencioso && r.status === 403 && modoAuth && datos?.codigo === "refuerzo_requerido") document.dispatchEvent(new Event("fel-refuerzo-requerido"));   // el servidor pide confirmar el código del correo: main.js muestra su pantalla
  if (!r.ok) {
    let msg = datos?.mensaje || "No se pudo completar la operación.";
    // La base niega lo sensible sin verificación suficiente: se le dice a la persona QUÉ hacer, no el texto técnico
    if (modoAuth && /exige verificación en dos pasos \(aal2\)/i.test(msg)) msg = "Esta operación necesita una verificación reciente. Abre «Mi cuenta → Seguridad», confirma un código de tu correo (si tu empresa lo usa) o escribe el código de tu aplicación de autenticación, y vuelve a intentarlo.";
    const err = new ErrorApi(msg, datos?.codigo || "error", r.status); err.detalle = datos; const ra = Number(r.headers.get("retry-after")); if (r.status === 429 && ra > 0) err.reintentarEn = Math.min(Math.ceil(ra), 3600); throw err;
  }
  return datos;
}
export async function llamar(metodo, ruta, cuerpo, opciones = {}) {
  if (metodo !== "GET") {
    escrituras++;
    const antes = generacion;
    try { return await pedir(metodo, ruta, cuerpo, opciones); }
    finally { if (antes === generacion && !/^\/api\/(documentos(\/|$)|digifact\/calentar$)/.test(ruta)) vaciarCache(); else if (/^\/api\/(sesion|auth)\//.test(ruta)) vaciarCache(); }   // una escritura de configuración, clientes, sesión… invalida lo leído
  }
  const ttl = TTL_MS[ruta.split("?")[0]], clave = `${generacion}|${usuario}|${ruta}`;
  if (ttl && !opciones.signal) { const c = CACHE.get(clave); if (c && c.hasta > Date.now()) { estadisticasCache.aciertos++; return structuredClone(c.datos); } }
  if (!opciones.signal && ENVUELO.has(clave)) { estadisticasCache.compartidas++; return structuredClone(await ENVUELO.get(clave)); }
  estadisticasCache.fallos++;
  const gen = generacion, vuelo = pedir("GET", ruta, undefined, opciones);
  if (!opciones.signal) { ENVUELO.set(clave, vuelo); vuelo.then(() => {}, () => {}).finally(() => { if (ENVUELO.get(clave) === vuelo) ENVUELO.delete(clave); }); }
  const datos = await vuelo;
  if (ttl && gen === generacion && !opciones.signal) CACHE.set(clave, { datos: structuredClone(datos), hasta: Date.now() + ttl });
  return structuredClone(datos);
}
export const api = {
  estado: () => llamar("GET", "/api/estado"),
  arranque: () => llamar("GET", "/api/arranque", undefined, { silencioso: true }),   // sesión + estado INDISPENSABLE en UNA solicitud (sin catálogos completos); «silencioso»: sin sesión no avisa «tu sesión terminó», quien llama decide
  clientes: () => llamar("GET", "/api/clientes"),
  clientesPagina: (p) => llamar("GET", `/api/clientes?${new URLSearchParams(p)}`),   // paginado en el servidor (solo con más clientes que el conjunto de trabajo)
  conceptosPagina: (p) => llamar("GET", `/api/conceptos?${new URLSearchParams(p)}`),
  guardarCliente: (c) => llamar("POST", "/api/clientes", c),
  frecuenteCliente: (id, frecuente) => llamar("POST", `/api/clientes/${id}/frecuente`, { frecuente }),
  estadoCliente: (id, activo) => llamar("POST", `/api/clientes/${id}/estado`, { activo }),
  estadoConcepto: (id, activo) => llamar("POST", `/api/conceptos/${id}/estado`, { activo }),
  guardarEmpresa: (e) => llamar("POST", "/api/empresa", e),
  conceptos: () => llamar("GET", "/api/conceptos"),
  guardarConcepto: (c) => llamar("POST", "/api/conceptos", c),
  configuracion: () => llamar("GET", "/api/configuracion"),
  tiposDocumento: (o) => llamar("GET", "/api/tipos-documento", undefined, o),
  ventanaFecha: () => llamar("GET", "/api/fecha-emision"),   // hoy en Guatemala (reloj del servidor) y la fecha de emisión más antigua permitida
  guardarTipoEmpresa: (c) => llamar("POST", "/api/tipos-documento", c),
  origenes: (tipo, cliente, q) => llamar("GET", `/api/documentos/origenes?tipo=${encodeURIComponent(tipo)}${cliente ? `&cliente=${encodeURIComponent(cliente)}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  guardarEstablecimiento: (e) => llamar("POST", "/api/establecimientos", e),
  documentos: () => llamar("GET", "/api/documentos"),
  documentosPagina: (qs, o) => llamar("GET", "/api/documentos?" + qs, undefined, o),
  documento: (id) => llamar("GET", `/api/documentos/${id}`),
  guardar: (d) => llamar("POST", "/api/documentos", d),
  estadoPreparacion: (id, estado, version, motivo) => llamar("POST", `/api/documentos/${id}/estado`, { estado, version, motivo }),
  reabrir: (id, version) => llamar("POST", `/api/documentos/${id}/reabrir`, { version }),
  validar: (id) => llamar("POST", `/api/documentos/${id}/validar`, {}),
  certificar: (id, clave, escenario, proveedor, enviarCorreo, extraWa) => llamar("POST", `/api/documentos/${id}/certificar`, { clave, escenario, ...(proveedor ? { proveedor } : {}), ...(enviarCorreo ? { enviar_correo: true } : {}), ...(extraWa ?? {}) }),
  consultarProveedor: (id) => llamar("GET", `/api/documentos/${id}/consultar-proveedor`),
  anular: (id, clave, motivo, escenario, confirmacion) => llamar("POST", `/api/documentos/${id}/anular`, { clave, motivo, escenario, confirmacion }),
  // correo de facturas (nuestro propio servicio; Digifact solo certifica): estado del módulo, historial de un documento y envío / reenvío
  correoEstado: () => llamar("GET", "/api/correo/estado"),
  // WhatsApp (Cloud API de Meta; el servidor envía): estado del módulo, historial de un documento y envío / reenvío
  whatsappEstado: () => llamar("GET", "/api/whatsapp/estado"),
  whatsapps: (id) => llamar("GET", `/api/documentos/${id}/whatsapp`),
  enviarWhatsApp: (id, cuerpo) => llamar("POST", `/api/documentos/${id}/whatsapp`, cuerpo),
  // destinatarios de prueba y proveedor del correo POR EMPRESA (permiso exigido en el servidor; el intermediario de la nube solo deja pasar GET y POST: la baja usa POST …/baja)
  correoConfig: () => llamar("GET", "/api/correo/configuracion"),
  guardarCorreoConfig: (c) => llamar("POST", "/api/correo/configuracion", c),
  destinatariosPrueba: () => llamar("GET", "/api/correo/destinatarios-prueba"),
  agregarDestinatarioPrueba: (destinatario) => llamar("POST", "/api/correo/destinatarios-prueba", { destinatario }),
  quitarDestinatarioPrueba: (id) => llamar("POST", `/api/correo/destinatarios-prueba/${encodeURIComponent(id)}/baja`, {}),
  importarDestinatariosPrueba: (texto) => llamar("POST", "/api/correo/destinatarios-prueba/importar", { texto }),
  historialDestinatariosPrueba: () => llamar("GET", "/api/correo/destinatarios-prueba/historial"),
  // logotipo de la empresa (PNG/JPEG/WebP): cualquier rol con «empresa.ver» lo ve; administrarlo exige «empresa.logotipo». El archivo viaja en bruto; la dirección de la imagen lleva el hash vigente (el navegador no la vuelve a pedir mientras no cambie).
  logotipoEstado: () => llamar("GET", "/api/empresa/logotipo/estado"),
  formatoFactura: () => llamar("GET", "/api/empresa/formato-factura"),
  guardarFormatoFactura: (f) => llamar("POST", "/api/empresa/formato-factura", f),
  logotipoUrl: (sha) => `/api/empresa/logotipo?v=${encodeURIComponent(sha)}`,
  subirLogotipo: (archivo) => llamar("POST", "/api/empresa/logotipo", archivo),
  quitarLogotipo: () => llamar("POST", "/api/empresa/logotipo/quitar", {}),
  correos: (id) => llamar("GET", `/api/documentos/${id}/correos`),
  enviarCorreo: (id, cuerpo) => llamar("POST", `/api/documentos/${id}/correo`, cuerpo),
  conciliarAnulacion: (op) => llamar("POST", `/api/operaciones/${op}/conciliar-anulacion`, {}),
  plan: () => llamar("GET", "/api/plan"),
  cambiarClave: (actual, nueva) => llamar("POST", "/api/cuenta/clave", { actual, nueva }),
  adminEstablecimientos: () => llamar("GET", "/api/admin/establecimientos"), adminNombreEstablecimiento: (id, nombre) => llamar("POST", `/api/admin/establecimientos/${id}/nombre`, { nombre }),
  adminAsignar: (usuario, establecimiento_id, predeterminado, motivo) => llamar("POST", "/api/admin/asignaciones", { usuario, establecimiento_id, predeterminado, motivo }), adminSupervisor: (usuario, valor, motivo) => llamar("POST", "/api/admin/supervisor", { usuario, valor, motivo }),
  panel: () => llamar("GET", "/api/panel"), usuarios: () => llamar("GET", "/api/usuarios"), crearUsuario: (u) => llamar("POST", "/api/usuarios", u), actualizarUsuario: (id, cambios) => llamar("POST", `/api/usuarios/${id}/actualizar`, cambios),
  // Digifact TEST: el navegador solo habla con NEXA; el servidor es quien llama a Digifact
  digifactCalentar: (consulta) => llamar("POST", "/api/digifact/calentar", consulta ? { consulta: true } : {}),
  digifactEstado: () => llamar("GET", "/api/digifact/estado"),
  digifactTelemetria: (datos) => llamar("POST", "/api/digifact/telemetria", datos),
  digifactNit: (nit) => llamar("POST", "/api/digifact/nit", { nit }),
  /** Autollenado del receptor: la consulta la hace el SERVIDOR (CF local, Digifact TEST o simulador con datos ficticios). */
  receptorNit: (nit, opciones) => llamar("POST", "/api/receptores/nit", { nit }, opciones),
  receptorCui: (cui, opciones) => llamar("POST", "/api/receptores/cui", { cui }, opciones),
  digifactDocumento: (id) => llamar("GET", `/api/documentos/${id}/digifact`),
  // «extra» = { enviar_correo: true, correo } solo si la persona marcó «Enviar factura por correo» (lo envía DIGIFACT al certificar)
  digifactValidar: (id, extra = {}) => llamar("POST", `/api/documentos/${id}/digifact/validar`, extra),
  digifactPreparar: (id, extra = {}) => llamar("POST", `/api/documentos/${id}/digifact/preparar`, extra),
  digifactGuardarCertificar: (c) => llamar("POST", "/api/documentos/guardar-certificar", c),   // UNA solicitud: guarda el documento y certifica en Digifact TEST (el servidor reutiliza «guardar» y «certificar-todo»)
  digifactCertificarTodo: (id, c) => llamar("POST", `/api/documentos/${id}/digifact/certificar-todo`, c),
  digifactCertificar: (id, c, extra = {}) => llamar("POST", `/api/documentos/${id}/digifact/certificar`, { ...c, ...extra }),
  // envío POSTERIOR por Digifact (factura ya certificada): enviar, reenviar (REENVIAR) o corregir el destinatario; sin recertificar
  // consentimiento declarado en TEST (quien certifica confirma que el titular del correo aceptó recibir un documento de PRUEBA); reactivar = levantar una baja con una confirmación explícita
  estadoDestinatario: (destinatario) => llamar("POST", "/api/correo/destinatarios-prueba/estado", { destinatario }),   // ¿hace falta confirmar a este destinatario? (solo lectura; la dirección va en el cuerpo)
  consentirDestinatario: (destinatario, reactivar) => llamar("POST", "/api/correo/destinatarios-prueba/consentir", { destinatario, confirmo: true, ...(reactivar ? { reactivar: true } : {}) }),
  enviarCorreoPosterior: (id, cuerpo) => llamar("POST", `/api/documentos/${id}/digifact/correo-posterior`, cuerpo),
  correoDeDigifact: (id) => llamar("GET", `/api/documentos/${id}/digifact/correo`),
  // el correo REGISTRADO del cliente de este documento (solo de la empresa de la sesión): prellena la casilla «Enviar factura por correo»
  destinatarioDigifact: (id) => llamar("GET", `/api/documentos/${id}/digifact/destinatario`),
  documentoRevision: (id) => llamar("GET", `/api/documentos/${id}/revision`),
  documentoRevisado: (id, nota) => llamar("POST", `/api/documentos/${id}/revisado`, { nota }),
  digifactConciliar: (id, operacionId) => llamar("POST", `/api/documentos/${id}/digifact/conciliar`, { operacionId }),
  digifactAnular: (id, motivo, confirmacion) => llamar("POST", `/api/documentos/${id}/digifact/anular`, { motivo, confirmacion }),   // anulación en TEST (apagada por omisión; el servidor exige permiso, ANULAR, motivo y documento certificado en TEST)
  digifactConciliarAnulacion: (id, anulacionId) => llamar("POST", `/api/documentos/${id}/digifact/conciliar-anulacion`, { anulacionId }),
  sesion: () => llamar("GET", "/api/sesion"),
  entrar: (usuario, clave, recordar, codigo) => llamar("POST", "/api/sesion/entrar", { usuario, clave, recordar, codigo }),
  salir: () => llamar("POST", modoAuth ? "/api/auth/logout" : "/api/sesion/salir", {}),
  // Supabase Auth (BFF): correo + contraseña, y el código de la aplicación de autenticación cuando la cuenta lo exige
  entrarAuth: (correo, clave) => llamar("POST", "/api/auth/login", { correo, clave }),
  verificarMfa: (codigo) => llamar("POST", "/api/auth/mfa", { codigo }),
  // Cuenta con Supabase Auth: verificación en dos pasos, contraseña, recuperación e invitaciones (W6 · cuentas)
  cuentaAuth: () => llamar("GET", "/api/auth/cuenta"),
  // verificación reforzada por código de correo, dispositivos reconocidos y sesiones (auth_refuerzo.ts; apagado por omisión → 404)
  nivelAuth: () => llamar("GET", "/api/auth/nivel"),
  refuerzoSolicitar: () => llamar("POST", "/api/auth/refuerzo/solicitar", {}),
  refuerzoVerificar: (codigo) => llamar("POST", "/api/auth/refuerzo/verificar", { codigo }),
  dispositivosAuth: () => llamar("GET", "/api/auth/dispositivos"),
  dispositivosEmpresaAuth: () => llamar("GET", "/api/auth/dispositivos/empresa"),
  dispositivoRegistrar: (etiqueta) => llamar("POST", "/api/auth/dispositivos/registrar", { etiqueta }),
  dispositivoRevocar: (id) => llamar("POST", "/api/auth/dispositivos/revocar", { id }),
  sesionesRevocar: (usuario) => llamar("POST", "/api/auth/sesiones/revocar", usuario ? { usuario } : {}),
  correoEstadoAuth: () => llamar("GET", "/api/auth/correo/estado"),
  mfaInscribir: () => llamar("POST", "/api/auth/mfa/inscribir", {}),
  mfaCancelar: (factor_id) => llamar("POST", "/api/auth/mfa/cancelar", { factor_id }),
  mfaActivar: (factor_id, codigo) => llamar("POST", "/api/auth/mfa/activar", { factor_id, codigo }),
  mfaBaja: (factor_id) => llamar("POST", "/api/auth/mfa/baja", { factor_id }),
  claveAuth: (actual, nueva) => llamar("POST", "/api/auth/clave/cambiar", { actual, nueva }),
  recuperarClave: (correo) => llamar("POST", "/api/auth/recuperar", { correo }),
  restablecerClave: (token, nueva, esAcceso = false) => llamar("POST", "/api/auth/recuperar/restablecer", esAcceso ? { acceso: token, nueva } : { token, nueva }),
  invitarAuth: (correo, rol, establecimiento_id) => llamar("POST", "/api/auth/invitaciones", { correo, rol, ...(establecimiento_id ? { establecimiento_id } : {}) }),
  revocarInvitacion: (id) => llamar("POST", "/api/auth/invitaciones/revocar", { id }),
  aceptarInvitacion: (token, clave, nombre) => llamar("POST", "/api/auth/invitacion/aceptar", { token, clave, nombre }),
  pl: {
    resumen: () => llamar("GET", "/api/plataforma/resumen"), planes: () => llamar("GET", "/api/plataforma/planes"), empresaPlan: (id) => llamar("GET", `/api/plataforma/empresas/${id}/plan`),
    crearEmpresa: (d) => llamar("POST", "/api/plataforma/empresas", d), estadoEmpresa: (id, estado, motivo) => llamar("POST", `/api/plataforma/empresas/${id}/estado`, { estado, motivo }),
    crearPlan: (d) => llamar("POST", "/api/plataforma/planes", d), crearVersion: (codigo, d) => llamar("POST", `/api/plataforma/planes/${codigo}/versiones`, d),
    contrato: (empresa, plan_version) => llamar("POST", "/api/plataforma/contratos", { empresa, plan_version }), pago: (empresa, monto, referencia, clave) => llamar("POST", "/api/plataforma/pagos", { empresa, monto, referencia, clave }),
    cuenta: (empresa, estado, cupo, motivo) => llamar("POST", "/api/plataforma/cuentas", { empresa, estado, cupo, motivo }),
    cobroGenerar: (empresa) => llamar("POST", "/api/plataforma/cobros/generar", { empresa }), cobroEmitir: (cobro, referencia, monto_total) => llamar("POST", "/api/plataforma/cobros/emitir", { cobro, referencia, monto_total }),
    bolson: () => llamar("GET", "/api/plataforma/bolson"), lote: (cuenta, unidades, costo_total, referencia) => llamar("POST", "/api/plataforma/bolson/lotes", { cuenta, unidades, costo_total, referencia }),
    conciliaciones: () => llamar("GET", "/api/plataforma/bolson/conciliaciones"), importarExtracto: (cuenta) => llamar("POST", "/api/plataforma/bolson/extractos/importar", { cuenta }),
    proponer: (extracto) => llamar("POST", "/api/plataforma/bolson/conciliaciones/proponer", { extracto }), decidir: (id, aprobar, nota) => llamar("POST", `/api/plataforma/bolson/conciliaciones/${id}/decidir`, { aprobar, nota }),
    resolverPartida: (id, accion, empresa, motivo) => llamar("POST", `/api/plataforma/bolson/partidas/${id}/resolver`, { accion, empresa, motivo }), simulador: (accion, proveedor) => llamar("POST", "/api/plataforma/bolson/simulador", { accion, proveedor }),
    resolverAlerta: (id, nota) => llamar("POST", `/api/plataforma/bolson/alertas/${id}/resolver`, { nota }), revisar: () => llamar("POST", "/api/plataforma/bolson/revisar", {}),
  },
  conciliar: (op) => llamar("POST", `/api/operaciones/${op}/conciliar`, {}),
  proponer: (op, tipo, evidencia, datos) => llamar("POST", `/api/operaciones/${op}/conciliacion`, { tipo, evidencia, datos }),
  decidir: (id, aprobar, nota) => llamar("POST", `/api/conciliaciones/${id}/decidir`, { aprobar, nota }),
  resolverAlerta: (id, nota) => llamar("POST", `/api/alertas/${id}/resolver`, { nota }),
  liberarTardios: () => llamar("POST", "/api/demo/liberar-tardios", {}),
  auditar: () => llamar("POST", "/api/demo/auditar", {}),
  recuperar: () => llamar("POST", "/api/demo/recuperar", {}),
  completarHumana: (operacion) => llamar("POST", "/api/demo/completar-humana", { operacion }),
  caida: (documento, clave, escenario, punto) => llamar("POST", "/api/demo/caida", { documento, clave, escenario, punto }),
};
