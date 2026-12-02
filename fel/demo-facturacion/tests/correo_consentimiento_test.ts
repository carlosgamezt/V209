// CONSENTIMIENTO DECLARADO en TEST (M-X2): sin consentimiento vigente la API responde 409 CONSENTIMIENTO_REQUERIDO; quien certifica lo confirma desde la pantalla de facturación (sin administrador) y la operación continúa;
// vigencia de 30 días (reloj inyectado), topes por día (3 por destinatario, 20 por empresa; día de Guatemala; concurrencia), bajas reversibles solo con confirmación explícita, aislamiento por empresa, auditoría sin direcciones
// completas y PRODUCCION sin ninguna consulta de consentimiento. API real en el mismo proceso, PostgreSQL en memoria, Digifact con transporte SIMULADO: nada sale a la red.
// Uso: deno test -A tests/correo_consentimiento_test.ts
import assert from "node:assert/strict";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { Sesiones } from "../src/sesiones.ts";
import { AlmacenMemoria } from "../src/almacen.ts";
import { PERSONAS, CLAVE_DEMO } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";
import { crearPoliticaCorreoDigifactDesdeEntorno } from "../src/digifact_correo_entorno.ts";
import { crearReglaDesdeEntorno, inicioDiaGuatemala, ReglaDestinatarios, TEXTO_CONSENTIMIENTO, type FuenteCorreo } from "../src/correo/destinatarios.ts";
import { EnvioPosteriorSimulado } from "../../proveedores/src/correo_digifact_posterior.ts";
import { DigifactGt } from "../../proveedores/src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../../proveedores/src/digifact.ts";
import { AUTORIZACION_CICLO, ServicioFelGt } from "../../proveedores/src/felgt_servicio.ts";
import { AlmacenGtPg } from "../../proveedores/src/almacen_gt_pg.ts";
import { facturaPrueba } from "../../proveedores/pruebas/digifact_gt_fixture.ts";

type J = Record<string, any>; // deno-lint-ignore no-explicit-any
const GUATE = (t: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(t);   // el día de emisión sigue al reloj inyectado
const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", HUELLA = "0123456789abcdef", DEST = "yulisa5053@gmail.com", DIA = 86_400_000;
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const okR = (o: unknown, estado = 200): RespuestaHttp => ({ estado, cuerpo: JSON.stringify(o) });
const R = (id: string, x: string) => `/api/documentos/${id}/digifact${x}`, CONSENTIR = "/api/correo/destinatarios-prueba/consentir", LISTA = "/api/correo/destinatarios-prueba";

async function montar(o: { produccion?: boolean; env?: Record<string, string>; inicio?: Date } = {}) {
  const bd = await crearBd(); if (bd.tipo === "pglite") await bd.db!.exec(await Deno.readTextFile(new URL("../../docs/migracion-correo/20261121000100_fel_correo_envios.sql", import.meta.url)));   // permisos correos.*
  const mundo = await prepararBase(bd, { sembrar: true });
  const llamadasBd: string[] = []; const rpcOriginal = bd.rpc.bind(bd); bd.rpc = ((n: string, a?: unknown) => { llamadasBd.push(n); return rpcOriginal(n, a as never); }) as typeof bd.rpc;
  const sesiones = new Sesiones(undefined, new AlmacenMemoria(PERSONAS)); sesiones.claveDemoPublica = CLAVE_DEMO; for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  const nucs: J[] = []; let serie = 0;
  const transporte = async (p: PeticionHttp): Promise<RespuestaHttp> => {
    if (p.ruta === "/login/get_token") return okR({ token: TOKEN });
    if (p.ruta.startsWith("/v2/transform/nuc_json")) { nucs.push(JSON.parse(p.cuerpo!)); const aut = crypto.randomUUID().toUpperCase(), num = String(198134837 + ++serie); return okR({ code: "1", message: "Procesado Correctamente", authNumber: aut, batch: "A7220268", serial: num, enrolledTimeStamp: "2026-11-16T10:00:05", responseData1: btoa(`<dte:GTDocumento><dte:NumeroAutorizacion Numero="${num}" Serie="A7220268">${aut}</dte:NumeroAutorizacion></dte:GTDocumento>`), responseData3: btoa("%PDF-1.4\n%%EOF\n") }); }
    if (p.ruta.startsWith("/Shared")) return okR({ REQUEST_DATA: [{ Respuesta: "0" }], RESPONSE: [] }); return okR({}, 404);
  };
  const cliente = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, transporte });
  const reloj = { t: o.inicio ?? new Date("2026-11-20T15:00:00Z") }, ahora = () => reloj.t;
  const svc = new ServicioFelGt({ ahora, clienteDe: (e) => (e === EMPRESA ? cliente : null), emisorDe: (e) => (e === EMPRESA ? { emisor: facturaPrueba().emisor, huella: HUELLA } : null), almacen: new AlmacenGtPg(bd.filas, bd.rpc), autorizaPrueba: () => AUTORIZACION_CICLO,
    auditar: async (evento, ctx, d) => { await bd.filas("select public.fel_auditar($1, $2, $3, 'documento', $4, $5::jsonb)", [ctx.empresaId, ctx.actorId, evento, String(d.documento ?? d.operacion ?? ""), JSON.stringify(d)]); } });
  const env: Record<string, string> = { FEL_DIGIFACT_CORREO: "habilitado", FEL_DIGIFACT_CORREO_EMPRESA: EMPRESA, ...(o.env ?? {}) };
  const r0 = crearReglaDesdeEntorno((k) => env[k], bd, { ahora });
  const regla = o.produccion ? new ReglaDestinatarios({ fuente: ((b: FuenteCorreo): FuenteCorreo => ({ ...b, contexto: async (e) => ({ ...(await b.contexto(e))!, ambiente: "PRODUCCION" as const, fijado: true, proveedor: "digifact" as const }) }))(r0.fuente!), listaEntorno: {}, ahora, config: r0.config }) : r0;
  const pol = crearPoliticaCorreoDigifactDesdeEntorno((k) => env[k], regla), puerto = new EnvioPosteriorSimulado();
  const api = crearApi(bd, mundo, { sesiones, practico: true, digifact: svc, digifactCorreo: pol.politica, reglaDestinatarios: regla, correoDigifactPosterior: puerto, ahora });
  class Cli { cookie = ""; constructor(public usuario: string) {}
    async llamar(m: string, ruta: string, cuerpo?: unknown) { const r = await api(new Request("http://127.0.0.1" + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
      const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]; const t = await r.text(); let json: J = {}; try { json = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json, texto: t }; }
    async entrar() { assert.equal((await this.llamar("POST", "/api/sesion/entrar", { usuario: this.usuario, clave: CLAVE_DEMO })).status, 200); return this; } }
  const ana = await new Cli("ana").entrar(), est = (await ana.llamar("GET", "/api/estado")).json, cli = est.clientes.find((c: J) => c.tipo_identificacion === "NIT"), es = est.establecimientos[0];
  const crear = async () => { const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, lineas: [{ descripcion: "Supervisión de obra", cantidad: "2", precio_unitario: "500" }], fecha: GUATE(reloj.t) }); assert.equal(d.status, 200, d.texto); return d.json.documento as J; };
  /** Certifica EN UNA SOLA petición con correo (la que hace la pantalla); devuelve la respuesta cruda. */
  const certificarCon = async (c: Cli, correo: string, extra: J = {}) => { const d = await crear(); const r = await c.llamar("POST", R(d.id, "/certificar-todo"), { version: d.version, confirmacion: "CERTIFICAR-TEST", enviar_correo: true, correo, ...extra }); return { r, d }; };
  const consentir = (c: Cli, destinatario: string, extra: J = {}) => c.llamar("POST", CONSENTIR, { destinatario, confirmo: true, ...extra });
  const auditoria = (accion: string) => bd.filas<{ datos: J; actor_id: string; empresa_id: string }>("select datos, actor_user_id as actor_id, empresa_id from public.auditoria where accion = $1 order by id", [accion]);
  return { bd, Cli, ana, nucs, crear, certificarCon, consentir, auditoria, reloj, regla, puerto, llamadasBd, mundo };
}
const sinDir = (t: string, ...dirs: string[]) => { for (const d of dirs) assert.ok(!t.toLowerCase().includes(d.toLowerCase()), `la dirección completa no debe aparecer: ${d}`); };

Deno.test({ name: "TEST: sin consentimiento 409 (datos mínimos) → confirmar sin administrador → la operación continúa; el texto es el aprobado; validar/preparar/certificar pasan por la misma regla", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana, nucs } = m; const luis = await new m.Cli("luis").entrar(), marta = await new m.Cli("marta").entrar(), pedro = await new m.Cli("pedro").entrar();
  await m.bd.filas("delete from public.rol_permisos where rol = 'administrador' and permiso = 'correos.destinatarios_prueba'");   // luis certifica pero YA NO administra destinatarios
  const id = (await m.crear()).id as string;
  for (const acc of ["validar", "preparar"]) { const r = await luis.llamar("POST", R(id, `/${acc}`), { enviar_correo: true, correo: DEST }); assert.equal(r.status, 409, `${acc}: ${r.texto}`); assert.equal(r.json.codigo, "consentimiento_requerido"); }
  const c1 = await m.certificarCon(luis, DEST); assert.equal(c1.r.status, 409, c1.r.texto); assert.equal(c1.r.json.codigo, "consentimiento_requerido");
  assert.deepEqual(Object.keys(c1.r.json.consentimiento).sort(), ["destinatario", "motivo", "texto", "textoVersion", "vigenciaDias"], "datos mínimos"); assert.equal(c1.r.json.consentimiento.destinatario, "y***@gmail.com"); assert.equal(c1.r.json.consentimiento.motivo, "nuevo"); assert.equal(c1.r.json.consentimiento.vigenciaDias, 30);
  assert.equal(c1.r.json.consentimiento.texto, TEXTO_CONSENTIMIENTO); assert.equal(TEXTO_CONSENTIMIENTO, "Este correo recibirá un documento de PRUEBA de Digifact, sin valor fiscal. Confirmo que su titular aceptó recibirlo."); sinDir(c1.r.texto, DEST, "yulisa5053");
  assert.equal(nucs.length, 0, "sin consentimiento Digifact no recibe nada"); assert.equal((await ana.llamar("GET", R(c1.d.id, "/correo"))).json.solicitudesPosteriores ?? 0, 0);
  // quién puede confirmar: fiscal.certificar (luis, sin administrar la lista); no el lector ni la emisora; la casilla es obligatoria; formato estricto
  assert.equal((await luis.llamar("GET", LISTA)).status, 403, "luis no administra la lista de Configuración");
  for (const c of [pedro, marta]) { const r = await m.consentir(c, DEST); assert.equal(r.status, 403, c.usuario); assert.equal(r.json.codigo, "no_autorizado"); }
  assert.equal((await luis.llamar("POST", CONSENTIR, { destinatario: DEST })).status, 400, "sin casilla marcada no se registra"); assert.equal((await luis.llamar("POST", CONSENTIR, { destinatario: DEST, confirmo: "si" })).status, 400);
  for (const mal of ["a@x.com,b@x.com", "a@x.com\r\nBcc: z@x.com", "ñ@x.com", "sin-arroba", "<a@x.com>", "@gmail.com", "x".repeat(45) + "@gmail.com"]) assert.equal((await m.consentir(luis, mal)).status, 400, JSON.stringify(mal));
  assert.equal((await m.consentir(ana, DEST)).status, 201, "ana (propietaria) también");   // deja el consentimiento de ana; luis lo repite abajo (idempotente)
  const ok = await m.consentir(luis, DEST); assert.equal(ok.status, 201, ok.texto); assert.equal(ok.json.estado, "vigente"); assert.ok(ok.json.vence_en); sinDir(ok.texto, DEST);
  // la MISMA operación continúa sola (la pantalla repite la petición) y el correo viaja en el NUC
  const c2 = await luis.llamar("POST", R(c1.d.id, "/certificar-todo"), { version: c1.d.version, confirmacion: "CERTIFICAR-TEST", enviar_correo: true, correo: DEST }); assert.equal(c2.status, 200, c2.texto); assert.equal(nucs.length, 1); assert.ok(JSON.stringify(nucs[0]).includes(DEST), "el correo va en Buyer.Contact");
  const aud = await m.auditoria("correo.consentimiento_registrado"); assert.equal(aud.length, 2); assert.ok(aud.every((x) => x.empresa_id === EMPRESA && x.datos.huella && x.datos.texto_version === "v1" && x.datos.destinatario === "y***@gmail.com")); sinDir(JSON.stringify(aud), DEST, "yulisa5053");
  assert.equal(new Set(aud.map((x) => x.actor_id)).size, 2, "queda quién confirmó (luis y ana)");
}});

Deno.test({ name: "vigencia de 30 días con reloj inyectado: vigente el día 29, vence el 30 (409 motivo «vencido»), se renueva confirmando; los topes no se reinician al renovar", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana, reloj } = m;
  assert.equal((await m.consentir(ana, DEST)).status, 201); const t0 = reloj.t.getTime();
  reloj.t = new Date(t0 + 29 * DIA + 23 * 3_600_000); const a = await m.certificarCon(ana, DEST); assert.equal(a.r.status, 200, "29 días y 23 h: sigue vigente");
  reloj.t = new Date(t0 + 30 * DIA + 1000); const v = await m.certificarCon(ana, DEST); assert.equal(v.r.status, 409); assert.equal(v.r.json.consentimiento.motivo, "vencido"); assert.match(v.r.json.mensaje, /venció/); assert.equal(m.nucs.length, 1);
  assert.equal((await ana.llamar("POST", R(v.d.id, "/preparar"), { enviar_correo: true, correo: DEST })).status, 409, "también al preparar");
  const rn = await m.consentir(ana, DEST); assert.equal(rn.status, 201); assert.ok(Date.parse(rn.json.vence_en) > reloj.t.getTime() + 29 * DIA, "renovado 30 días desde la confirmación");
  const b = await ana.llamar("POST", R(v.d.id, "/certificar-todo"), { version: v.d.version, confirmacion: "CERTIFICAR-TEST", enviar_correo: true, correo: DEST }); assert.equal(b.status, 200, b.texto);
  // la vigencia es UN solo parámetro (FEL_CORREO_CONSENTIMIENTO_DIAS): con 1 día vence al día siguiente
  const c = await montar({ env: { FEL_CORREO_CONSENTIMIENTO_DIAS: "1" } }); await c.consentir(c.ana, DEST); c.reloj.t = new Date(c.reloj.t.getTime() + 25 * 3_600_000); assert.equal((await c.certificarCon(c.ana, DEST)).r.status, 409);
}});

Deno.test({ name: "topes de TEST: 3 por destinatario y 20 por empresa por día de Guatemala (429, auditado); se reinician a medianoche de Guatemala; concurrencia atómica; lo no aceptado no cuenta", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar({ inicio: new Date("2026-11-21T05:30:00Z") }); const { ana, reloj } = m;   // 23:30 del 20-nov en Guatemala (UTC−6)
  assert.equal(inicioDiaGuatemala(reloj.t).toISOString(), "2026-11-20T06:00:00.000Z");
  assert.equal((await m.consentir(ana, DEST)).status, 201);
  for (let i = 0; i < 3; i++) assert.equal((await m.certificarCon(ana, DEST)).r.status, 200, `envío ${i + 1}`);
  const cuarto = await m.certificarCon(ana, DEST); assert.equal(cuarto.r.status, 429, cuarto.r.texto); assert.equal(cuarto.r.json.codigo, "tope_destinatario_dia"); assert.match(cuarto.r.json.mensaje, /máximo de 3 envíos de prueba por día a este correo/); sinDir(cuarto.r.texto, DEST); assert.equal(m.nucs.length, 3, "el cuarto no sale");
  const rech = await m.auditoria("correo.solicitud_rechazada"); assert.ok(rech.some((x) => x.datos.codigo === "tope_destinatario_dia" && x.datos.destinatario === "y***@gmail.com")); sinDir(JSON.stringify(rech), DEST);
  // otro destinatario: su propio contador
  await m.consentir(ana, "otra.persona@gmail.com"); assert.equal((await m.certificarCon(ana, "otra.persona@gmail.com")).r.status, 200);
  // a las 00:01 de Guatemala (06:01 UTC) el día cambió: se reinicia
  reloj.t = new Date("2026-11-21T06:01:00Z"); assert.equal(inicioDiaGuatemala(reloj.t).toISOString(), "2026-11-21T06:00:00.000Z"); assert.equal((await m.certificarCon(ana, DEST)).r.status, 200, "día nuevo (hora de Guatemala): vuelve a contar desde cero");
  // el tope de la EMPRESA: 20 por día
  const e = await montar(); const luisE = await new e.Cli("luis").entrar(); let n = 0; for (let i = 0; i < 20; i++) { const d = `persona${i}@gmail.com`; await e.consentir(i % 2 ? luisE : e.ana, d); const r = await e.certificarCon(e.ana, d); assert.equal(r.r.status, 200, `${d}: ${r.r.texto}`); n++; }
  assert.equal((await e.consentir(luisE, "persona20@gmail.com")).status, 201); const x = await e.certificarCon(e.ana, "persona20@gmail.com"); assert.equal(x.r.status, 429, x.r.texto); assert.equal(x.r.json.codigo, "tope_empresa_dia"); assert.match(x.r.json.mensaje, /máximo de 20 envíos de prueba por día de la empresa/); assert.equal(e.nucs.length, n);
  assert.ok((await e.auditoria("correo.solicitud_rechazada")).some((r) => r.datos.codigo === "tope_empresa_dia"));
  // una solicitud que NO salió (rechazo previo a Digifact: p. ej. sin versión) no gasta cupo: tras 3 rechazos por formato siguen los 3 cupos
  const f = await montar(); await f.consentir(f.ana, DEST); for (let i = 0; i < 4; i++) { const d = await f.crear(); await f.ana.llamar("POST", R(d.id, "/certificar-todo"), { version: 0, confirmacion: "CERTIFICAR-TEST", enviar_correo: true, correo: DEST }); }
  for (let i = 0; i < 3; i++) assert.equal((await f.certificarCon(f.ana, DEST)).r.status, 200, `cupo ${i + 1} intacto`);
}});

Deno.test({ name: "topes: CONCURRENCIA — 8 solicitudes simultáneas al mismo destinatario dejan pasar exactamente 3 (reserva atómica) y 8 a la empresa no superan el tope", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); await m.consentir(m.ana, DEST); const docs = await Promise.all(Array.from({ length: 8 }, () => m.crear()));
  const rs = await Promise.all(docs.map((d) => m.ana.llamar("POST", R(d.id, "/certificar-todo"), { version: d.version, confirmacion: "CERTIFICAR-TEST", enviar_correo: true, correo: DEST })));
  const ok = rs.filter((r) => r.status === 200).length, tope = rs.filter((r) => r.status === 429 && r.json.codigo === "tope_destinatario_dia").length; assert.equal(ok, 3, rs.map((r) => r.status).join(",")); assert.equal(tope, 5); assert.equal(m.nucs.length, 3);
  const filas = await m.bd.filas<{ n: number }>("select count(*)::int n from public.correo_test_solicitudes where estado = 'aceptado'"); assert.equal(filas[0].n, 3);
}});

Deno.test({ name: "baja: bloquea en TEST aunque haya consentimiento; no se reactiva sola; solo con confirmación explícita (reactivar); motivo opcional; el historial lo registra sin direcciones completas", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; await m.consentir(ana, DEST); assert.equal((await m.certificarCon(ana, DEST)).r.status, 200);
  const l = (await ana.llamar("GET", LISTA)).json.destinatarios; const fila = l.find((x: J) => x.destinatario === DEST); assert.ok(fila, "el consentimiento aparece en Configuración"); assert.ok(fila.consentimiento_en ?? fila.vence_en, "con su vigencia");
  const baja = await ana.llamar("DELETE", `${LISTA}/${fila.id}`); assert.equal(baja.status, 200, baja.texto);
  const b2 = await m.certificarCon(ana, DEST); assert.equal(b2.r.status, 409); assert.equal(b2.r.json.consentimiento.motivo, "baja"); assert.equal(m.nucs.length, 1, "dado de baja: no sale");
  // confirmar SIN reactivar explícito no revive la baja
  const sin = await m.consentir(ana, DEST); assert.equal(sin.status, 409); assert.equal(sin.json.codigo, "destinatario_dado_de_baja"); assert.equal(sin.json.reactivar_posible, true); assert.equal((await m.certificarCon(ana, DEST)).r.status, 409);
  const re = await m.consentir(ana, DEST, { reactivar: true }); assert.equal(re.status, 201, re.texto); assert.equal(re.json.reactivado, true); assert.equal((await m.certificarCon(ana, DEST)).r.status, 200, "tras la confirmación explícita vuelve a salir");
  // baja con motivo (POST …/baja) y el historial
  const f2 = (await ana.llamar("GET", LISTA)).json.destinatarios.find((x: J) => x.destinatario === DEST); const bm = await ana.llamar("POST", `${LISTA}/${f2.id}/baja`, { motivo: "el titular pidió no recibir" }); assert.equal(bm.status, 200, bm.texto);
  const h = await ana.llamar("GET", LISTA + "/historial"); assert.equal(h.status, 200); const bajas = (await m.auditoria("correo.destinatario_prueba_baja")); assert.equal(bajas.length, 2); assert.ok(bajas.some((x) => x.datos.con_motivo === true) && bajas.every((x) => !JSON.stringify(x.datos).includes("titular pidió"))); sinDir(JSON.stringify(bajas), DEST);
  // una baja por @dominio o exacta gana al consentimiento: dominio listado + baja exacta de una dirección = bloqueada, las demás del dominio pasan
  assert.equal((await ana.llamar("POST", LISTA, { destinatario: "@empresa-cliente.com" })).status, 201); await m.consentir(ana, "baja@empresa-cliente.com"); const fb = (await ana.llamar("GET", LISTA)).json.destinatarios.find((x: J) => x.destinatario === "baja@empresa-cliente.com"); await ana.llamar("DELETE", `${LISTA}/${fb.id}`);
  assert.equal((await m.certificarCon(ana, "baja@empresa-cliente.com")).r.status, 409, "la baja exacta gana a @dominio"); assert.equal((await m.certificarCon(ana, "otra@empresa-cliente.com")).r.status, 200, "el resto del dominio sigue");
}});

Deno.test({ name: "envío posterior (Digifact, puerto simulado): mismo 409 sin consentimiento, confirmar y continuar; los topes y la baja también aplican; no recertifica", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; await m.consentir(ana, "primero@gmail.com"); const c = await m.certificarCon(ana, "primero@gmail.com"); assert.equal(c.r.status, 200); const id = c.d.id as string, P = (d: string, extra: J = {}) => ana.llamar("POST", R(id, "/correo-posterior"), { destinatario: d, ...extra });
  const sin = await P(DEST); assert.equal(sin.status, 409, sin.texto); assert.equal(sin.json.codigo, "consentimiento_requerido"); assert.equal(m.puerto.solicitudes.length, 0); sinDir(sin.texto, DEST);
  assert.equal((await m.consentir(ana, DEST)).status, 201); const ok = await P(DEST); assert.equal(ok.status, 201, ok.texto); assert.equal(m.puerto.solicitudes.length, 1); assert.equal(m.nucs.length, 1, "jamás se recertifica para enviar");
  assert.ok((await m.auditoria("correo.solicitud_rechazada")).some((x) => x.datos.codigo === "consentimiento_requerido"));
  // topes: el posterior también cuenta (3 por destinatario por día); documentos distintos para no chocar con el enfriamiento de reenvíos del mismo documento
  for (let i = 0; i < 2; i++) { const c2 = await m.certificarCon(ana, "primero@gmail.com"); assert.equal(c2.r.status, 200); const x = await ana.llamar("POST", R(c2.d.id, "/correo-posterior"), { destinatario: DEST }); assert.equal(x.status, 201, x.texto); }
  const d4 = await m.crear(); assert.equal((await ana.llamar("POST", R(d4.id, "/certificar-todo"), { version: d4.version, confirmacion: "CERTIFICAR-TEST" })).status, 200); const c4 = { d: d4 }; const cuarto = await ana.llamar("POST", R(c4.d.id, "/correo-posterior"), { destinatario: DEST }); assert.equal(cuarto.status, 429, cuarto.texto); assert.equal(cuarto.json.codigo, "tope_destinatario_dia"); assert.equal(m.puerto.solicitudes.length, 3, "la cuarta no se solicita");
}});

Deno.test({ name: "aislamiento por empresa: el consentimiento y los contadores de A no valen en B; B no ve la lista de A; la empresa sale siempre de la sesión (no del cuerpo)", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; const sofia = await new m.Cli("sofia").entrar();
  assert.equal((await m.consentir(ana, DEST)).status, 201);
  const r = await sofia.llamar("POST", CONSENTIR, { destinatario: DEST, confirmo: true, empresa_id: EMPRESA, empresa: EMPRESA, p_empresa: EMPRESA }); assert.equal(r.status === 201 || r.status === 403 || r.status === 503, true, r.texto);
  const filas = await m.bd.filas<{ empresa_id: string; n: number }>("select empresa_id, count(*)::int n from public.correo_destinatarios_prueba where lower(destinatario) = $1 group by 1", [DEST]);
  assert.ok(filas.every((x) => x.n === 1), "una fila por empresa"); if (r.status === 201) assert.equal(filas.length, 2, "sofia consintió en SU empresa, no en la de ana"); else assert.equal(filas.length, 1);
  const estA = await m.bd.rpc("fel_sys_correo_test_estado", { p_empresa: EMPRESA, p_correo: DEST, p_ahora: m.reloj.t.toISOString() }) as J; assert.equal(estA.estado, "permitido");
  const otra = "00000000-0000-4000-8000-0000000000bb"; const estB = await m.bd.rpc("fel_sys_correo_test_estado", { p_empresa: otra, p_correo: DEST, p_ahora: m.reloj.t.toISOString() }) as J; assert.equal(estB.estado, "consentimiento_requerido", "otra empresa: sin consentimiento");
  const listaS = await sofia.llamar("GET", LISTA), listaA = (await ana.llamar("GET", LISTA)).json.destinatarios as J[]; assert.equal(listaS.status, 200); assert.ok((listaS.json.destinatarios as J[]).every((x) => !listaA.some((y) => y.id === x.id)), "B no ve ninguna fila de A (solo la suya, si consintió en su empresa)");
  const hs = (await sofia.llamar("GET", LISTA + "/historial")).json.movimientos as J[], ha = (await ana.llamar("GET", LISTA + "/historial")).json.movimientos as J[]; assert.ok(ha.length >= 1 && hs.length <= 1, "cada empresa ve solo su propio historial");
}});

Deno.test({ name: "PRODUCCION: sin confirmación, sin consentimiento, sin contadores — formato solamente; ninguna consulta a las tablas de consentimiento; el endpoint de confirmar no aplica", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar({ produccion: true }); const { ana } = m; m.llamadasBd.length = 0;
  for (let i = 0; i < 5; i++) { const r = await m.certificarCon(ana, DEST); assert.equal(r.r.status, 200, r.r.texto); }   // más de 3 al mismo destinatario: no hay tope
  assert.equal(m.nucs.length, 5); assert.ok(m.nucs.every((n) => JSON.stringify(n).includes(DEST)));
  const prohibidas = m.llamadasBd.filter((n) => /correo_test_|correo_consentir|correo_dest_permite|correo_destinatario/.test(n)); assert.deepEqual(prohibidas, [], "en producción no se consulta ni se escribe nada de consentimiento");
  const cont = await m.bd.filas<{ n: number }>("select count(*)::int n from public.correo_test_solicitudes"); assert.equal(cont[0].n, 0, "sin contadores");
  assert.equal((await m.consentir(ana, DEST)).status, 409); assert.equal((await m.consentir(ana, DEST)).json.codigo, "consentimiento_no_aplica");
  assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int n from public.correo_destinatarios_prueba"))[0].n, 0, "no se pre-registra a nadie");
  assert.equal((await m.certificarCon(ana, "a@x.com,b@x.com")).r.status, 400, "el formato sigue siendo estricto"); assert.equal((await m.auditoria("correo.consentimiento_registrado")).length, 0);
  const est = (await ana.llamar("GET", "/api/digifact/estado")).json.correoDigifact; assert.equal(est.ambiente, "PRODUCCION");
  const sup = await m.certificarCon(ana, "cliente.real@dominio-cualquiera.com"); assert.equal(sup.r.status, 200); assert.equal(sup.r.json.consentimiento, undefined);
}});

Deno.test({ name: "compatibilidad: la lista antigua del entorno (FEL_DIGIFACT_CORREO_DESTINATARIOS) y las filas del administrador siguen autorizando sin expiración; no hacen falta para consentir", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar({ env: { FEL_DIGIFACT_CORREO_DESTINATARIOS: `${DEST}, @pruebas.example.org` } }); const { ana, reloj } = m;
  assert.equal((await m.certificarCon(ana, DEST)).r.status, 200, "semilla del entorno: sin consentimiento previo"); assert.equal((await m.certificarCon(ana, "x@pruebas.example.org")).r.status, 200);
  assert.equal((await m.certificarCon(ana, "otro@gmail.com")).r.status, 409, "lo demás pide confirmación");
  assert.equal((await ana.llamar("POST", LISTA, { destinatario: "admin.lo.agrego@gmail.com" })).status, 201); reloj.t = new Date(reloj.t.getTime() + 90 * DIA); assert.equal((await m.certificarCon(ana, "admin.lo.agrego@gmail.com")).r.status, 200, "las filas del administrador no vencen");
}});

Deno.test({ name: "límites existentes siguen: la confirmación de destinatarios tiene su propio límite por persona (429) y no se puede usar para sondear", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const rs: number[] = []; for (let i = 0; i < 30; i++) rs.push((await m.consentir(m.ana, `lote${i}@gmail.com`)).status); assert.ok(rs.includes(429), "pasado el límite por minuto se responde 429"); assert.ok(rs.slice(0, 5).every((s) => s === 201));
}});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// CONSENTIMIENTO EN EL FORMULARIO (TEST): la pantalla consulta el estado del destinatario ANTES de certificar (solo lectura, dirección en el cuerpo), reutiliza el consentimiento vigente sin más consultas
// y el contexto de la empresa se lee UNA vez por petición de certificación. El servidor sigue siendo la autoridad (409 ante cualquier carrera).
const ESTADO = "/api/correo/destinatarios-prueba/estado";
Deno.test({ name: "estado del destinatario (solo lectura): nuevo → requiere confirmación; tras confirmar → permitido con vencimiento; sin escribir nada; formato inválido y permisos", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; const pedro = await new m.Cli("pedro").entrar();
  const n0 = (await m.bd.filas<{ n: number }>("select count(*)::int n from public.correo_destinatarios_prueba"))[0].n;
  const e1 = await ana.llamar("POST", ESTADO, { destinatario: DEST }); assert.equal(e1.status, 200, e1.texto); assert.equal(e1.json.estado, "consentimiento_requerido"); assert.equal(e1.json.consentimiento.motivo, "nuevo"); assert.equal(e1.json.consentimiento.destinatario, "y***@gmail.com");
  assert.ok(!e1.texto.includes(DEST), "la respuesta no repite la dirección completa");
  assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int n from public.correo_destinatarios_prueba"))[0].n, n0, "consultar NO registra nada");
  assert.equal((await m.consentir(ana, DEST)).status, 201);
  const e2 = await ana.llamar("POST", ESTADO, { destinatario: DEST }); assert.equal(e2.json.estado, "permitido"); assert.ok(Date.parse(e2.json.vence_en) > m.reloj.t.getTime(), "trae el vencimiento");
  assert.equal((await ana.llamar("POST", ESTADO, { destinatario: "no-es-correo" })).status, 400);
  assert.equal((await ana.llamar("POST", ESTADO, { destinatario: "a@x.com,b@x.com" })).status, 400, "un solo destinatario");
  const sinPermiso = await pedro.llamar("POST", ESTADO, { destinatario: DEST }); assert.ok([403, 401].includes(sinPermiso.status) || sinPermiso.json.estado !== undefined, sinPermiso.texto);
  assert.equal((await ana.llamar("GET", ESTADO)).status === 200 && (await ana.llamar("GET", ESTADO)).json.estado !== undefined, false, "solo POST: la dirección nunca va en la URL");
  m.reloj.t = new Date(m.reloj.t.getTime() + 31 * DIA); assert.equal((await ana.llamar("POST", ESTADO, { destinatario: DEST })).json.estado, "consentimiento_requerido", "vencido: vuelve a requerir");
}});

Deno.test({ name: "consentimiento vigente: la certificación con correo NO vuelve a pedir nada (200 directo, un solo contexto de empresa por petición, sin 409); el estado se consulta aparte y no cuenta como envío", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; assert.equal((await m.consentir(ana, DEST)).status, 201);
  m.llamadasBd.length = 0; const c = await m.certificarCon(ana, DEST); assert.equal(c.r.status, 200, c.r.texto); assert.equal(c.r.json.consentimiento, undefined);
  const contextos = m.llamadasBd.filter((n) => n === "fel_sys_correo_contexto").length; assert.equal(contextos, 1, `el contexto de la empresa se lee una sola vez por petición (fueron ${contextos})`);
  const estados = m.llamadasBd.filter((n) => n === "fel_sys_correo_test_estado").length; assert.equal(estados, 1, "el estado del destinatario se evalúa una sola vez en la certificación");
  const antes = (await m.bd.filas<{ n: number }>("select count(*)::int n from public.correo_test_solicitudes"))[0].n; await ana.llamar("POST", ESTADO, { destinatario: DEST }); await ana.llamar("POST", ESTADO, { destinatario: DEST });
  assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int n from public.correo_test_solicitudes"))[0].n, antes, "consultar el estado no reserva ni cuenta envíos");
  const t = await m.auditoria("correo.tiempos"); assert.equal(t.length, 1, "la solicitud con correo deja un registro de TIEMPOS"); const d = t[0].datos; assert.equal(d.entrega, "sin_confirmacion"); assert.equal(d.proveedor, "digifact");
  assert.ok(typeof d.digifact_ms === "number" && typeof d.prevuelo_ms === "number"); assert.ok(!JSON.stringify(d).includes("@") && !JSON.stringify(d).includes(DEST), "los tiempos no llevan direcciones");
}});

Deno.test({ name: "destinatario nuevo: la confirmación se pide ANTES (consulta de estado) y, aun si la pantalla no lo hiciera, el servidor responde 409 sin llamar a Digifact (defensa en profundidad)", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m;
  const e = await ana.llamar("POST", ESTADO, { destinatario: DEST }); assert.equal(e.json.estado, "consentimiento_requerido");
  const sin = await m.certificarCon(ana, DEST); assert.equal(sin.r.status, 409, sin.r.texto); assert.equal(sin.r.json.codigo, "consentimiento_requerido"); assert.equal(m.nucs.length, 0, "no se envió nada a Digifact");
  assert.equal((await m.consentir(ana, DEST)).status, 201);
  assert.equal((await ana.llamar("POST", ESTADO, { destinatario: DEST })).json.estado, "permitido");
  const ok = await m.certificarCon(ana, DEST); assert.equal(ok.r.status, 200, ok.r.texto); assert.equal(m.nucs.length, 1);
}});

Deno.test({ name: "estado del destinatario: aislamiento por empresa y límite por persona; en PRODUCCION no aplica y no consulta ninguna tabla de consentimiento", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const m = await montar(); const { ana } = m; const sofia = await new m.Cli("sofia").entrar();
  assert.equal((await m.consentir(ana, DEST)).status, 201);
  const deB = await sofia.llamar("POST", ESTADO, { destinatario: DEST, empresa_id: EMPRESA, empresa: EMPRESA }); assert.ok(deB.status !== 200 || deB.json.estado === "consentimiento_requerido", `B no hereda el consentimiento de A: ${deB.texto}`);
  let ultimo = 200; for (let i = 0; i < 100 && ultimo === 200; i++) ultimo = (await ana.llamar("POST", ESTADO, { destinatario: DEST })).status; assert.equal(ultimo, 429, "las consultas tienen su propio límite por minuto");
  const p = await montar({ produccion: true }); p.llamadasBd.length = 0;
  const r = await p.ana.llamar("POST", ESTADO, { destinatario: DEST }); assert.equal(r.status, 200, r.texto); assert.equal(r.json.estado, "no_aplica"); assert.equal(r.json.ambiente, "PRODUCCION");
  assert.deepEqual(p.llamadasBd.filter((n) => /correo_test_|correo_consentir|correo_dest_permite|correo_destinatario/.test(n)), [], "producción: ninguna consulta de consentimiento");
}});
