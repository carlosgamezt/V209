// ENVÍO POSTERIOR por Digifact (documento YA certificado): puerto con implementación «no disponible» por omisión y adaptador simulado SOLO para pruebas/demo; estados, anti-duplicados (documento + destinatario,
// REENVIAR), corrección del destinatario sin recertificar, límites, permisos, aislamiento, TEST vs producción y auditoría. API real en el mismo proceso; Digifact con transporte SIMULADO; nada sale a la red.
// Uso: deno test -A tests/correo_digifact_posterior_test.ts
import assert from "node:assert/strict";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { Sesiones } from "../src/sesiones.ts";
import { AlmacenMemoria } from "../src/almacen.ts";
import { PERSONAS, CLAVE_DEMO } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";
import { crearPoliticaCorreoDigifactDesdeEntorno } from "../src/digifact_correo_entorno.ts";
import { crearReglaDesdeEntorno, ReglaDestinatarios, type FuenteCorreo } from "../src/correo/destinatarios.ts";
import { crearCorreoDesdeEntorno } from "../src/correo/entorno.ts";
import { EnvioPosteriorNoDisponible, EnvioPosteriorSimulado, MENSAJE_PENDIENTE, MENSAJE_PENDIENTE_UI, type PuertoCorreoDigifact } from "../../proveedores/src/correo_digifact_posterior.ts";
import { DigifactGt } from "../../proveedores/src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../../proveedores/src/digifact.ts";
import { AUTORIZACION_CICLO, ServicioFelGt } from "../../proveedores/src/felgt_servicio.ts";
import { AlmacenGtPg } from "../../proveedores/src/almacen_gt_pg.ts";
import { facturaPrueba } from "../../proveedores/pruebas/digifact_gt_fixture.ts";
import { COOLDOWN_REENVIO_MS, MAX_SOLICITUDES_POR_DOCUMENTO } from "../src/api_digifact.ts";

type J = Record<string, any>; // deno-lint-ignore no-explicit-any
const GUATE = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", HUELLA = "0123456789abcdef", DEST = "yulisa5053@gmail.com";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const okR = (o: unknown, estado = 200): RespuestaHttp => ({ estado, cuerpo: JSON.stringify(o) });
const R = (id: string, x: string) => `/api/documentos/${id}/digifact${x}`;

async function montar(o: { puerto?: PuertoCorreoDigifact | null; fuente?: (b: FuenteCorreo) => FuenteCorreo; envDg?: Record<string, string> } = {}) {
  const bd = await crearBd(); if (bd.tipo === "pglite") { await bd.db!.exec(await Deno.readTextFile(new URL("../../docs/migracion-correo/20261121000100_fel_correo_envios.sql", import.meta.url))); await bd.db!.exec(await Deno.readTextFile(new URL("../../docs/multiempresa/propuesta/M-X_correo_destinatarios_prueba.sql", import.meta.url))); }   // permisos correos.* y lista de pruebas
  const mundo = await prepararBase(bd, { sembrar: true });
  const sesiones = new Sesiones(undefined, new AlmacenMemoria(PERSONAS)); sesiones.claveDemoPublica = CLAVE_DEMO; for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  const nucs: J[] = [];
  const transporte = async (p: PeticionHttp): Promise<RespuestaHttp> => {
    if (p.ruta === "/login/get_token") return okR({ token: TOKEN });
    if (p.ruta.startsWith("/v2/transform/nuc_json")) { nucs.push(JSON.parse(p.cuerpo!)); const aut = crypto.randomUUID().toUpperCase(), num = String(198134837 + nucs.length), xml = `<?xml version="1.0" encoding="UTF-8"?><dte:GTDocumento><dte:NumeroAutorizacion Numero="${num}" Serie="A7220268">${aut}</dte:NumeroAutorizacion></dte:GTDocumento>`;
      return okR({ code: "1", message: "Procesado Correctamente", authNumber: aut, batch: "A7220268", serial: num, enrolledTimeStamp: "2026-11-16T10:00:05", responseData1: btoa(xml), responseData3: btoa("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n") }); }
    if (p.ruta.startsWith("/Shared")) return okR({ REQUEST_DATA: [{ Respuesta: "0" }], RESPONSE: [] }); return okR({}, 404);
  };
  const cliente = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, transporte });
  const svc = new ServicioFelGt({ clienteDe: (e) => (e === EMPRESA ? cliente : null), emisorDe: (e) => (e === EMPRESA ? { emisor: facturaPrueba().emisor, huella: HUELLA } : null), almacen: new AlmacenGtPg(bd.filas, bd.rpc), autorizaPrueba: () => AUTORIZACION_CICLO,
    auditar: async (evento, ctx, d) => { await bd.filas("select public.fel_auditar($1, $2, $3, 'documento', $4, $5::jsonb)", [ctx.empresaId, ctx.actorId, evento, String(d.documento ?? d.operacion ?? ""), JSON.stringify(d)]); } });
  const envDg: Record<string, string> = o.envDg ?? { FEL_DIGIFACT_CORREO: "habilitado", FEL_DIGIFACT_CORREO_EMPRESA: EMPRESA };
  const r0 = crearReglaDesdeEntorno((k) => envDg[k], bd), regla = o.fuente ? new ReglaDestinatarios({ fuente: o.fuente(r0.fuente!), listaEntorno: {} }) : r0, pol = crearPoliticaCorreoDigifactDesdeEntorno((k) => envDg[k], regla);
  const puerto = o.puerto === undefined ? new EnvioPosteriorSimulado() : o.puerto;
  const api = crearApi(bd, mundo, { sesiones, practico: true, digifact: svc, digifactCorreo: pol.politica, reglaDestinatarios: regla, ...(puerto ? { correoDigifactPosterior: puerto } : {}) });
  class Cli { cookie = ""; constructor(public usuario: string) {}
    async llamar(m: string, ruta: string, cuerpo?: unknown) { const r = await api(new Request("http://127.0.0.1" + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
      const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]; const t = await r.text(); let json: J = {}; try { json = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json, texto: t }; }
    async entrar() { assert.equal((await this.llamar("POST", "/api/sesion/entrar", { usuario: this.usuario, clave: CLAVE_DEMO })).status, 200); return this; } }
  const ana = await new Cli("ana").entrar(), est = (await ana.llamar("GET", "/api/estado")).json, cli = est.clientes.find((c: J) => c.tipo_identificacion === "NIT"), es = est.establecimientos[0];
  const crear = async () => { const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, lineas: [{ descripcion: "Supervisión de obra", cantidad: "2", precio_unitario: "500" }], fecha: GUATE() }); assert.equal(d.status, 200, d.texto); return d.json.documento as J; };
  const certificar = async (extra: J = {}) => { const d = await crear(), r = await ana.llamar("POST", R(d.id, "/certificar-todo"), { version: d.version, confirmacion: "CERTIFICAR-TEST", ...extra }); assert.equal(r.status, 200, r.texto); return d.id as string; };
  const lista = (c: Cli, d: string) => c.llamar("POST", "/api/correo/destinatarios-prueba", { destinatario: d });
  const posterior = (c: Cli, id: string, cuerpo: J) => c.llamar("POST", R(id, "/correo-posterior"), cuerpo);
  const auditoria = (accion: string) => bd.filas<{ datos: J }>("select datos from public.auditoria where accion = $1 order by id", [accion]);
  return { bd, Cli, ana, nucs, puerto: puerto as EnvioPosteriorSimulado, crear, certificar, lista, posterior, auditoria, api };
}
const MAL: string[] = ["a@x.com,b@x.com", "a@x.com;b@x.com", "a@x.com b@x.com", "<a@x.com>", "a@x.com\r\nBcc: z@x.com", "ñ@x.com", "sin-arroba", ""];

Deno.test("puerto: «no disponible» por omisión dice «Pendiente de documentación del proveedor»; el simulado cumple el contrato (deduplica por clave, cola de resultados, apagable)", async () => {
  const n = new EnvioPosteriorNoDisponible(); assert.deepEqual(n.capacidades(), { envioPosterior: false }); assert.equal(n.nombre, "no_disponible");
  assert.deepEqual(await n.enviarDteCertificado({ autorizacion: "A".repeat(36), destinatario: DEST, clave: "k1" }), { estado: "no_disponible", mensaje: MENSAJE_PENDIENTE }); assert.equal(MENSAJE_PENDIENTE, "Pendiente de documentación del proveedor"); assert.equal(MENSAJE_PENDIENTE_UI, "Envío posterior pendiente de habilitar con Digifact");
  const s = new EnvioPosteriorSimulado(), p = { autorizacion: "A".repeat(36), destinatario: DEST, clave: "k1" }; assert.deepEqual(s.capacidades(), { envioPosterior: true }); assert.equal(s.nombre, "simulado");
  assert.deepEqual(await s.enviarDteCertificado(p), { estado: "solicitado" }); await s.enviarDteCertificado(p); assert.equal(s.solicitudes.length, 1, "la misma clave no se solicita dos veces"); await s.enviarDteCertificado({ ...p, clave: "k2" }); assert.equal(s.solicitudes.length, 2);
  s.cola.push({ estado: "fallido", codigo: "http_503" }); assert.deepEqual(await s.enviarDteCertificado({ ...p, clave: "k3" }), { estado: "fallido", codigo: "http_503" }); assert.equal(s.solicitudes.length, 2, "un fallo no cuenta");
  assert.deepEqual(await s.enviarDteCertificado({ ...p, clave: "k3" }), { estado: "solicitado" }, "reintento con la misma clave tras un fallo"); s.habilitado = false; assert.equal(s.capacidades().envioPosterior, false); assert.equal((await s.enviarDteCertificado({ ...p, clave: "k9" })).estado, "no_disponible");
});
Deno.test({ name: "sin adaptador real: el envío posterior está «pendiente»; nada se envía ni se ofrece; no se recertifica; Resend sigue apagado", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar({ puerto: null }); const { ana } = m; await m.lista(ana, "@gmail.com"); const id = await m.certificar();
  const est = (await ana.llamar("GET", "/api/digifact/estado")).json; assert.deepEqual(est.correoPosterior, { disponible: false, proveedor: "no_disponible", mensaje: "Envío posterior pendiente de habilitar con Digifact" });
  const g = (await ana.llamar("GET", R(id, "/correo"))).json; assert.equal(g.posterior, null); assert.equal(g.solicitudesPosteriores, undefined, "otra empresa o sin solicitudes: nada que contar");
  const r = await m.posterior(ana, id, { destinatario: DEST }); assert.equal(r.status, 409); assert.equal(r.json.codigo, "envio_posterior_pendiente"); assert.equal(r.json.mensaje, MENSAJE_PENDIENTE_UI); assert.equal(m.nucs.length, 1, "no se recertificó para enviar");
  assert.equal((await m.auditoria("correo.solicitud_rechazada")).length, 1, "el rechazo queda auditado");
  assert.equal((await ana.llamar("GET", "/api/correo/estado")).json.habilitado, false, "el módulo de correo propio (Resend) está apagado por defecto"); assert.equal(crearCorreoDesdeEntorno(() => undefined, m.bd).servicio, undefined);
  assert.equal(crearCorreoDesdeEntorno((k) => ({ FEL_CORREO: "no" } as Record<string, string>)[k], m.bd).servicio, undefined);
}});
Deno.test({ name: "envío posterior (adaptador simulado): enviar, anti-duplicados, REENVIAR, corregir destinatario, enfriamiento, sin recertificar, sin «entregado»", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; await m.lista(ana, "@gmail.com"); const id = await m.certificar();   // certificada SIN pedir correo
  assert.equal((await ana.llamar("GET", "/api/digifact/estado")).json.correoPosterior.disponible, true);
  const p1 = await m.posterior(ana, id, { destinatario: " Yulisa5053@Gmail.com " }); assert.equal(p1.status, 201, p1.texto); assert.equal(p1.json.estado, "solicitado"); assert.equal(p1.json.entrega, "sin_confirmacion"); assert.equal(p1.json.destinatario, "Y***@gmail.com"); assert.equal(p1.json.reenvio, false); assert.equal(p1.json.correccion, false);
  assert.equal(m.puerto.solicitudes.length, 1); assert.equal(m.puerto.solicitudes[0].destinatario, "Yulisa5053@Gmail.com", "al puerto llega la dirección ya recortada"); assert.match(m.puerto.solicitudes[0].autorizacion, /^[0-9A-F-]{36}$/); assert.equal(m.nucs.length, 1, "no se recertifica");
  const g = (await ana.llamar("GET", R(id, "/correo"))).json; assert.equal(g.posterior.estado, "solicitado"); assert.equal(g.posterior.destinatario, "Y***@gmail.com"); assert.equal(g.posterior.entrega, "sin_confirmacion"); assert.equal(g.solicitudesPosteriores, 1); assert.ok(!JSON.stringify(g).includes("yulisa5053"), "nunca la dirección completa"); assert.ok(!/entregad/i.test(JSON.stringify(g)));
  // mismo destinatario: duplicado → exige REENVIAR (con confirmación escrita)
  const dup = await m.posterior(ana, id, { destinatario: DEST }); assert.equal(dup.status, 409); assert.equal(dup.json.codigo, "ya_solicitado"); assert.equal(m.puerto.solicitudes.length, 1);
  assert.equal((await m.posterior(ana, id, { destinatario: DEST, reenvio: true })).json.codigo, "confirmacion_requerida");
  assert.equal((await m.posterior(ana, id, { destinatario: "otra@gmail.com", reenvio: true, confirmacion: "REENVIAR" })).json.codigo, "sin_envio_previo", "no se reenvía a una dirección a la que nunca se pidió");
  const re = await m.posterior(ana, id, { destinatario: DEST, reenvio: true, confirmacion: "REENVIAR" }); assert.equal(re.status, 201, re.texto); assert.equal(re.json.reenvio, true); assert.equal(m.puerto.solicitudes.length, 2);
  const cool = await m.posterior(ana, id, { destinatario: DEST, reenvio: true, confirmacion: "REENVIAR" }); assert.equal(cool.status, 429); assert.equal(cool.json.codigo, "enfriamiento"); assert.equal(m.puerto.solicitudes.length, 2); assert.ok(COOLDOWN_REENVIO_MS >= 5000);
  // corregir destinatario: otra dirección, sin tocar el documento fiscal
  const antes = JSON.stringify(await m.bd.filas("select * from public.documentos where id = $1", [id])), ops = (await m.bd.filas<{ n: number }>("select count(*)::int n from public.digifact_operaciones"))[0].n;
  const c = await m.posterior(ana, id, { destinatario: "correcta@gmail.com" }); assert.equal(c.status, 201, c.texto); assert.equal(c.json.correccion, true); assert.equal(m.puerto.solicitudes.length, 3);
  assert.equal(JSON.stringify(await m.bd.filas("select * from public.documentos where id = $1", [id])), antes, "el documento fiscal no cambia"); assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int n from public.digifact_operaciones"))[0].n, ops); assert.equal(m.nucs.length, 1);
  const aud = await m.auditoria("digifact.correo_posterior_solicitado"); assert.equal(aud.length, 3); assert.ok(aud.every((x) => /^\w\*\*\*@gmail\.com$/.test(x.datos.destinatario)), "auditoría enmascarada");
  // el destinatario pedido AL CERTIFICAR también cuenta como ya solicitado (Buyer.Contact)
  const id2 = await m.certificar({ enviar_correo: true, correo: "cert@gmail.com" }); assert.equal(m.nucs.at(-1)!.Buyer.Contact.EmailList.Email[0], "cert@gmail.com");
  assert.equal((await m.posterior(ana, id2, { destinatario: "cert@gmail.com" })).json.codigo, "ya_solicitado", "Digifact ya recibió esa dirección al certificar: se exige REENVIAR");
  assert.equal((await m.posterior(ana, id2, { destinatario: "otra.dir@gmail.com" })).json.correccion, true, "otra dirección tras certificar con correo = corrección");
  assert.equal(m.puerto.solicitudes.length, 4);
}});
Deno.test({ name: "envío posterior: solo facturas certificadas de la empresa de la sesión; permisos; formato estricto; TEST con lista y producción sin lista; límites; auditoría de rechazos", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; const marta = await new m.Cli("marta").entrar(), pedro = await new m.Cli("pedro").entrar(), sofia = await new m.Cli("sofia").entrar(), luis = await new m.Cli("luis").entrar();
  const id = await m.certificar(); const borrador = await m.crear();
  // TEST: sin consentimiento se pide confirmar (409); con la lista/consentimiento sale
  const t = await m.posterior(ana, id, { destinatario: DEST }); assert.equal(t.status, 409); assert.equal(t.json.codigo, "consentimiento_requerido"); assert.equal(t.json.consentimiento.motivo, "nuevo"); assert.ok(!t.texto.includes(DEST), "sin la dirección completa"); assert.equal(m.puerto.solicitudes.length, 0);
  await m.lista(ana, "@gmail.com");
  // no certificado / otra empresa / sin permiso
  const nc = await m.posterior(ana, borrador.id, { destinatario: DEST }); assert.equal(nc.status, 409); assert.equal(nc.json.codigo, "no_certificada"); assert.equal(m.nucs.length, 1, "jamás se certifica para enviar");
  assert.equal((await m.posterior(sofia, id, { destinatario: DEST })).status >= 400, true); assert.equal((await m.posterior(sofia, id, { destinatario: DEST })).status === 201, false);
  assert.equal((await m.posterior(pedro, id, { destinatario: DEST })).status, 403, "el lector no envía");
  assert.equal((await m.posterior(marta, id, { destinatario: DEST, reenvio: true, confirmacion: "REENVIAR" })).status, 403, "sin correos.reenviar no se reenvía"); assert.equal(m.puerto.solicitudes.length, 0);
  // formato estricto: múltiples, cabeceras, IDN
  for (const mal of MAL) { const r = await m.posterior(luis, id, { destinatario: mal }); assert.equal(r.status, 400, JSON.stringify(mal)); assert.equal(r.json.codigo, "correo_invalido"); } assert.equal(m.puerto.solicitudes.length, 0);
  assert.equal((await m.posterior(luis, id, { destinatario: 5 })).status, 400); assert.equal((await m.posterior(luis, id, {})).status, 400);
  // rechazos auditados sin correos completos ni cabeceras inyectadas
  const rech = await m.auditoria("correo.solicitud_rechazada"); assert.ok(rech.length >= 8); assert.ok(rech.every((x) => !/Bcc|\r|\n/.test(JSON.stringify(x.datos)) && (!x.datos.destinatario || /^\w\*\*\*@/.test(x.datos.destinatario))), "auditoría sin correos completos");
  // marta (emisora) puede ENVIAR (correos.enviar) por la API
  assert.equal((await m.posterior(marta, id, { destinatario: DEST })).status, 201);
  // máximo de solicitudes por documento
  for (let i = 0; i < MAX_SOLICITUDES_POR_DOCUMENTO - 1; i++) assert.equal((await m.posterior(luis, id, { destinatario: `dir${i}@gmail.com` })).status, 201, `solicitud ${i}`);
  const tope = await m.posterior(luis, id, { destinatario: "una.mas@gmail.com" }); assert.equal(tope.status, 429); assert.equal(tope.json.codigo, "limite_documento"); assert.equal(m.puerto.solicitudes.length, MAX_SOLICITUDES_POR_DOCUMENTO);
  assert.ok((await m.auditoria("correo.alerta_rafaga")).some((x) => x.datos.codigo === "limite_documento"), "alerta de ráfaga registrada");
  // PRODUCCION: cualquier dirección válida, sin lista ni mensajes de autorización
  const prod = await montar({ fuente: (b) => ({ contexto: async (e) => ({ ...(await b.contexto(e))!, ambiente: "PRODUCCION" as const }), permite: b.permite }) }); const idp = await prod.certificar();
  const ok = await prod.posterior(prod.ana, idp, { destinatario: "Cliente.Real+fact@Dominio-Cualquiera.com.gt" }); assert.equal(ok.status, 201, ok.texto); assert.doesNotMatch(ok.texto, /autoriz|lista/i);
  const mal = await prod.posterior(prod.ana, idp, { destinatario: "a@x.com,b@x.com" }); assert.equal(mal.status, 400); assert.doesNotMatch(mal.json.mensaje, /autoriz|lista|prueba/i);
}});
Deno.test({ name: "envío posterior: concurrencia (8 simultáneos = una solicitud), fallo con reintento seguro, rechazo del proveedor, límite por persona", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const puerto = new EnvioPosteriorSimulado(); puerto.retardoMs = 30; const m = await montar({ puerto }); const { ana } = m; await m.lista(ana, "@gmail.com"); const id = await m.certificar();
  const rs = await Promise.all(Array.from({ length: 8 }, () => m.posterior(ana, id, { destinatario: DEST }))); assert.equal(puerto.solicitudes.length, 1, `una sola solicitud (${rs.map((r) => r.status)})`); assert.equal(rs.filter((r) => r.status === 201).length, 1); assert.ok(rs.every((r) => [201, 409].includes(r.status)));
  const dup = rs.filter((r) => r.status === 409).map((r) => r.json.codigo); assert.ok(dup.every((c) => c === "en_curso" || c === "ya_solicitado"), String(dup));
  // fallo del proveedor: 502 «fallido»; se reintenta con la misma clave y solo cuenta una vez
  puerto.cola.push({ estado: "fallido", codigo: "http_503" }); const f = await m.posterior(ana, id, { destinatario: "falla@gmail.com" }); assert.equal(f.status, 502); assert.equal(f.json.estado, "fallido"); assert.equal(puerto.solicitudes.length, 1);
  let g = (await ana.llamar("GET", R(id, "/correo"))).json; assert.equal(g.posterior.estado, "fallido"); assert.equal(g.posterior.codigo, "http_503"); assert.equal(g.posterior.destinatario, "f***@gmail.com");
  const r2 = await m.posterior(ana, id, { destinatario: "falla@gmail.com" }); assert.equal(r2.status, 201, "reintento tras fallo (no es duplicado: nunca se solicitó)"); assert.equal(puerto.solicitudes.length, 2);
  g = (await ana.llamar("GET", R(id, "/correo"))).json; assert.equal(g.posterior.estado, "solicitado");
  puerto.cola.push({ estado: "rechazado", codigo: "direccion_invalida" }); const rj = await m.posterior(ana, id, { destinatario: "mala@gmail.com" }); assert.equal(rj.status, 422); assert.equal(rj.json.estado, "rechazado"); assert.equal(puerto.solicitudes.length, 2);
  assert.equal((await m.auditoria("digifact.correo_posterior_fallido")).length, 1); assert.equal((await m.auditoria("digifact.correo_posterior_rechazado")).length, 1);
  // ráfaga por persona: 30/min
  const marta = await new m.Cli("marta").entrar(); let n429 = 0; for (let i = 0; i < 36; i++) { const r = await m.posterior(marta, id, { destinatario: "no-es-correo" }); if (r.status === 429) { n429++; assert.equal(r.json.codigo, "demasiados_envios"); } } assert.ok(n429 >= 5, `ráfaga rechazada (${n429})`);
  assert.ok((await m.auditoria("correo.alerta_rafaga")).some((x) => x.datos.codigo === "demasiados_envios"));
  assert.equal((await m.posterior(ana, id, { destinatario: "sigue.ok@gmail.com" })).status, 201, "otra persona no queda bloqueada");
  puerto.habilitado = false; assert.equal((await m.posterior(ana, id, { destinatario: "x@gmail.com" })).json.codigo, "envio_posterior_pendiente"); assert.equal(m.nucs.length, 1);
}});
Deno.test({ name: "solicitud de correo AL CERTIFICAR: límite por persona (30/min) con auditoría de rechazos y alerta de ráfaga; el rechazo ocurre antes de tocar nada fiscal", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; await m.lista(ana, "@gmail.com"); const d = await m.crear(); let n429 = 0;
  for (let i = 0; i < 36; i++) { const r = await ana.llamar("POST", R(d.id, "/validar"), { enviar_correo: true, correo: i < 34 ? "ok@gmail.com" : "ok@gmail.com" }); if (r.status === 429) { n429++; assert.equal(r.json.codigo, "demasiados_envios"); } }
  assert.ok(n429 >= 5, `ráfaga rechazada (${n429})`); assert.equal(m.nucs.length, 0, "nada salió hacia Digifact");
  assert.ok((await m.auditoria("correo.alerta_rafaga")).some((x) => x.datos.proveedor === "digifact" && x.datos.codigo === "demasiados_envios")); assert.ok((await m.auditoria("correo.solicitud_rechazada")).every((x) => !x.datos.destinatario || /^\w\*\*\*@/.test(x.datos.destinatario)));
  const malo = await ana.llamar("POST", R(d.id, "/validar"), { enviar_correo: true, correo: "a@x.com,b@x.com" }); assert.ok([400, 429].includes(malo.status));
}});
Deno.test({ name: "un puerto que NO declara la capacidad no recibe NINGUNA llamada aunque pudiera enviar (defensa en profundidad)", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  let llamadas = 0; const falso: PuertoCorreoDigifact = { nombre: "simulado", capacidades: () => ({ envioPosterior: false }), enviarDteCertificado: async () => { llamadas++; return { estado: "solicitado" as const }; } };
  const m = await montar({ puerto: falso }); await m.lista(m.ana, "@gmail.com"); const id = await m.certificar();
  const r = await m.posterior(m.ana, id, { destinatario: DEST }); assert.equal(r.status, 409); assert.equal(r.json.codigo, "envio_posterior_pendiente"); assert.equal(llamadas, 0, "el puerto sin capacidad nunca se invoca");
  assert.equal((await m.ana.llamar("GET", "/api/digifact/estado")).json.correoPosterior.disponible, false);
}});
