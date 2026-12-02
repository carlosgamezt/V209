// «Certificar en TEST» en UNA petición (revisar + preparar + certificar): mismos controles, una sola vez, sin reenvíos.
// migración, la nota de crédito se prepara y se certifica una sola vez contra un Digifact SIMULADO (con su referencia al origen), y que NDEB, RECI y los pendientes siguen bloqueados; y que SIN la
// migración (estado actual) la NCRE sigue bloqueada. La pantalla recibe `certificacion_test` desde el servidor. Nada toca la red real.
// Uso: deno test -A tests/ncre_test_api_test.ts
import assert from "node:assert/strict";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { Sesiones } from "../src/sesiones.ts";
import { AlmacenMemoria } from "../src/almacen.ts";
import { PERSONAS, CLAVE_DEMO } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";
import { DigifactGt } from "../../proveedores/src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../../proveedores/src/digifact.ts";
import { AlmacenGtMemoria, AUTORIZACION_CICLO, ServicioFelGt } from "../../proveedores/src/felgt_servicio.ts";
import { facturaPrueba } from "../../proveedores/pruebas/digifact_gt_fixture.ts";

const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", HUELLA = "0123456789abcdef", AUT_ORIGEN = "62496FB5-75B4-4C75-83FA-DFBEF92DE92D", AUT_NOTA = "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const ok = (o: unknown, estado = 200): RespuestaHttp => ({ estado, cuerpo: JSON.stringify(o) });
type J = Record<string, any>; // deno-lint-ignore no-explicit-any

Deno.env.set("FEL_PROPUESTA_Z9", "1");   // M-Z9 (idempotencia por solicitud) se aplica a la base EN MEMORIA de estas pruebas
async function entorno(opc: { certificar?: () => RespuestaHttp; reporte?: () => RespuestaHttp } = {}) {
  const bd = await crearBd(); const mundo = await prepararBase(bd, { sembrar: true });
  const sesiones = new Sesiones(undefined, new AlmacenMemoria(PERSONAS)); sesiones.claveDemoPublica = CLAVE_DEMO;
  for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  const llamadas: PeticionHttp[] = []; let envios = 0;
  const transporte = async (p: PeticionHttp): Promise<RespuestaHttp> => {
    llamadas.push(p);
    if (p.ruta === "/login/get_token") return ok({ token: TOKEN });
    if (p.ruta.startsWith("/v2/transform/nuc_json")) { envios++; if (opc.certificar) return opc.certificar(); return ok({ code: "1", message: "Procesado Correctamente", authNumber: AUT_NOTA, batch: "BDE0DEC2", serial: "5", enrolledTimeStamp: "2026-11-25T10:00:05", responseData1: "PD94bWw=", responseData3: "JVBERi0x" }); }
    if (p.ruta.startsWith("/GetDocument")) return ok({ RESPONSE: [] });
    if (p.ruta.startsWith("/Shared")) return opc.reporte ? opc.reporte() : ok({ REQUEST_DATA: [{ Respuesta: "0" }], RESPONSE: [] });
    return ok({}, 404);
  };
  const cliente = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, transporte });
  const svc = new ServicioFelGt({ clienteDe: (e) => (e === EMPRESA ? cliente : null), emisorDe: (e) => (e === EMPRESA ? { emisor: facturaPrueba().emisor, huella: HUELLA } : null), almacen: AlmacenGtMemoria.persistenteSimulado(), autorizaPrueba: () => AUTORIZACION_CICLO,
    auditar: async (evento, ctx, d) => { await bd.filas("select public.fel_auditar($1, $2, $3, 'documento', $4, $5::jsonb)", [ctx.empresaId, ctx.actorId, evento, String(d.documento ?? d.operacion ?? ""), JSON.stringify(d)]); } });
  const api = crearApi(bd, mundo, { sesiones, practico: true, digifact: svc });
  class Cli { cookie = ""; constructor(public usuario: string, private apiX: typeof api = api) {}
    async llamar(m: string, ruta: string, cuerpo?: unknown) {
      const r = await this.apiX(new Request("http://127.0.0.1" + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
      const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]; const t = await r.text(); let json: J = {}; try { json = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json };
    }
    async entrar() { assert.equal((await this.llamar("POST", "/api/sesion/entrar", { usuario: this.usuario, clave: CLAVE_DEMO })).status, 200); return this; } }
  const ana = await new Cli("ana").entrar(), pedro = await new Cli("pedro").entrar();
  const est = (await ana.llamar("GET", "/api/estado")).json, cf = est.clientes.find((c: J) => c.tipo_identificacion === "CF") ?? est.clientes[0], es = est.establecimientos[0];
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
  const nuevo = async () => { const r = await ana.llamar("POST", "/api/documentos", { cliente_id: cf.id, establecimiento_id: es.id, lineas: [{ descripcion: "Servicio de prueba", cantidad: "1", precio_unitario: "100" }], fecha: hoy }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.documento as J; };
  const otraInstancia = async () => new Cli("ana", crearApi(bd, mundo, { sesiones, practico: true, digifact: svc })).entrar();   // OTRA instancia de la función: misma base, memoria propia
  return { ana, pedro, bd, llamadas, envios: () => envios, nuevo, svc, otraInstancia };
}
const CONF = { confirmacion: "CERTIFICAR-TEST" };
const certTodo = (c: { llamar: (m: string, r: string, b?: unknown) => Promise<{ status: number; json: J }> }, d: J, extra: J = {}) => c.llamar("POST", `/api/documentos/${d.id}/digifact/certificar-todo`, { version: d.version, ...CONF, ...extra });

Deno.test("certificar-todo: revisa, prepara y certifica en UNA petición; UNA sola vez; repetir no reenvía; sin confirmación no sale nada; un lector no puede", async () => {
  const e = await entorno(); const d = await e.nuevo();
  const sin = await certTodo(e.ana, d, { confirmacion: "otra cosa" }); assert.ok(sin.status >= 400 || sin.json.error || sin.json.codigo, JSON.stringify(sin.json)); assert.equal(e.envios(), 0, "sin la confirmación explícita no se envía nada");
  const d2 = await e.nuevo(); const lector = await certTodo(e.pedro, d2); assert.ok(lector.status === 403 || lector.status === 401 || lector.status === 422, `lector: ${lector.status} ${JSON.stringify(lector.json).slice(0, 120)}`); assert.equal(e.envios(), 0);
  const r = await certTodo(e.ana, d); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.operacion.estado, "certificada"); assert.equal(e.envios(), 1); assert.ok(r.json.documento_actualizado?.documento?.id === d.id, "devuelve el documento actualizado");
  const otra = await certTodo(e.ana, { ...d, version: r.json.documento_actualizado.documento.version }); assert.ok(otra.status >= 400, "repetir una certificación ya hecha se rechaza"); assert.equal(e.envios(), 1, "NO se reenvía");
});

Deno.test("certificar-todo: tres peticiones simultáneas del mismo documento envían UNA sola vez", async () => {
  const e = await entorno(); const d = await e.nuevo();
  const rs = await Promise.all([certTodo(e.ana, d), certTodo(e.ana, d), certTodo(e.ana, d)]);
  assert.equal(e.envios(), 1, "un solo NUC enviado"); assert.equal(rs.filter((x) => x.status === 200 && x.json.operacion?.estado === "certificada").length, 1, "una sola certificación exitosa");
});

Deno.test("certificar-todo: resultado incierto (corte tras enviar) → «desconocida»; repetir NO reenvía; con duda en el chequeo previo no se envía nada", async () => {
  const u = await entorno({ certificar: () => { throw new Error("corte"); } }); const d = await u.nuevo();
  const r = await certTodo(u.ana, d); assert.equal(r.status, 200); assert.equal(r.json.operacion.estado, "desconocida"); assert.equal(u.envios(), 1);
  const dv = (await u.ana.llamar("GET", `/api/documentos/${d.id}`)).json.documento; const otra = await certTodo(u.ana, dv); assert.ok(otra.status >= 400); assert.equal(u.envios(), 1, "repetir NO reenvía (solo se concilia)");
  const q = await entorno({ reporte: () => ok({}, 500) }); const dq = await q.nuevo(); const rq = await certTodo(q.ana, dq); assert.ok(rq.status >= 400 || rq.json.codigo, JSON.stringify(rq.json).slice(0, 160)); assert.equal(q.envios(), 0, "chequeo previo dudoso: no se envía");
});

Deno.test("certificar-todo: pide a Digifact solo el XML cuando se indica (el PDF de Digifact se recupera al descargarlo) y por defecto XML y PDF", async () => {
  const e = await entorno(); const d1 = await e.nuevo(), d2 = await e.nuevo();
  await certTodo(e.ana, d1, { formatos: ["XML"] }); await certTodo(e.ana, d2);
  const envio = e.llamadas.filter((l) => l.ruta.startsWith("/v2/transform/nuc_json")).map((l) => decodeURIComponent(l.ruta));
  assert.equal(envio.length, 2); assert.match(envio[0], /FORMAT=XML(&|$)/); assert.match(envio[1], /FORMAT=XML\|PDF/);
});

Deno.test("rendimiento: el precalentamiento de la sesión de Digifact corre en paralelo pero NO duplica el inicio de sesión, no envía nada por sí solo y exige el permiso de certificar", async () => {
  const e = await entorno(); const logins = () => e.llamadas.filter((p) => p.ruta === "/login/get_token").length;
  // sin permiso de certificar: no toca Digifact y no falla hacia afuera
  await e.svc.precalentarSesion({ empresaId: EMPRESA, actorId: "00000000-0000-0000-0000-0000000000aa", permisos: ["fiscal.ver"] } as never);
  assert.equal(logins(), 0, "sin el permiso de certificar no se inicia sesión en Digifact"); assert.equal(e.envios(), 0);
  // con permiso: un solo login aunque se llame varias veces a la vez (la autenticación pendiente se comparte) y nada se envía
  const ctx = { empresaId: EMPRESA, actorId: "00000000-0000-0000-0000-0000000000aa", permisos: ["fiscal.certificar", "fiscal.ver"] } as never;
  await Promise.all([e.svc.precalentarSesion(ctx), e.svc.precalentarSesion(ctx), e.svc.precalentarSesion(ctx)]);
  assert.equal(logins(), 1, "un solo inicio de sesión aunque el precalentamiento se pida varias veces a la vez"); assert.equal(e.envios(), 0, "precalentar nunca envía");
  // la certificación posterior reutiliza ese token (sin otro login) y certifica UNA vez
  const d = await e.nuevo(); const r = await certTodo(e.ana, d); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.operacion.estado, "certificada");
  assert.equal(logins(), 1, "la certificación reutilizó el token precalentado"); assert.equal(e.envios(), 1);
  // la siguiente certificación tampoco inicia sesión de nuevo (token vigente en memoria)
  const d2 = await e.nuevo(); const r2 = await certTodo(e.ana, d2); assert.equal(r2.status, 200); assert.equal(logins(), 1); assert.equal(e.envios(), 2);
});

Deno.test("rendimiento: las auditorías y el sellado en paralelo dejan EXACTAMENTE los mismos registros fiscales (envío iniciado, certificada, aplicada y artefactos) y la operación queda certificada", async () => {
  const e = await entorno(); const d = await e.nuevo(); const r = await certTodo(e.ana, d); assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.aplicacion, "aplicada"); assert.ok(["invalidos", "pendientes", "guardados"].includes(r.json.artefactos), "con el Digifact simulado de esta prueba los artefactos no son los reales: se reportan como inválidos sin perder lo fiscal");
  const acciones = (await e.bd.filas<{ accion: string }>("select accion from public.auditoria where accion like 'digifact_test.%'")).map((x) => x.accion);
  for (const a of ["digifact_test.envio_iniciado", "digifact_test.certificada", "digifact_test.aplicada_al_documento"]) assert.equal(acciones.filter((x) => x === a).length, 1, `una sola auditoría «${a}»`);
  assert.ok(acciones.some((x) => ["digifact_test.artefacto_invalido", "digifact_test.artefactos_guardados", "digifact_test.artefactos_pendientes"].includes(x)), "el resultado de los artefactos queda auditado");
});

// ---------------------------------------------------------------- «Guardar y certificar» en UNA solicitud (POST /api/documentos/guardar-certificar)
const cuerpoNuevo = async (e: Awaited<ReturnType<typeof entorno>>) => {
  const est = (await e.ana.llamar("GET", "/api/estado")).json, cf = est.clientes.find((c: J) => c.tipo_identificacion === "CF") ?? est.clientes[0], es = est.establecimientos[0];
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
  return { cliente_id: cf.id, establecimiento_id: es.id, lineas: [{ descripcion: "Servicio de prueba", cantidad: "1", precio_unitario: "100" }], fecha: hoy } as J;
};
const contar = async (e: Awaited<ReturnType<typeof entorno>>, f: () => Promise<unknown>) => {   // consultas a PostgreSQL de una operación (simulado, local): rpc + filas + ejecutar
  let n = 0; const b = e.bd as unknown as Record<string, (...a: unknown[]) => unknown>, o: Record<string, (...a: unknown[]) => unknown> = {};
  for (const k of ["rpc", "filas", "ejecutar"]) if (typeof b[k] === "function") { o[k] = b[k]; b[k] = (...a: unknown[]) => { n++; return o[k].apply(e.bd, a); }; }
  try { await f(); } finally { for (const k of Object.keys(o)) b[k] = o[k]; } return n;
};
const lista = async (e: Awaited<ReturnType<typeof entorno>>) => { const j = (await e.ana.llamar("GET", "/api/documentos?pagina=1&tam=100")).json; return (Array.isArray(j) ? j : j.items ?? []) as J[]; };

Deno.test("guardar-certificar: UNA solicitud guarda, revisa, prepara y certifica UNA vez; el documento queda persistido; repetir la MISMA solicitud no duplica ni reenvía; sin confirmación guarda pero NO envía", async () => {
  const e = await entorno(); const cu = await cuerpoNuevo(e), antes = (await lista(e)).length;
  const r = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu, solicitud: crypto.randomUUID(), certificacion: CONF });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.operacion.estado, "certificada"); assert.equal(e.envios(), 1, "UN solo envío a Digifact");
  const id = r.json.documento_actualizado?.documento?.id; assert.ok(id, "la respuesta trae el documento actualizado (sin otra lectura)");
  assert.equal((await lista(e)).length, antes + 1, "un solo documento nuevo");
  // misma solicitud (reintento tras perder la conexión): mismo resultado, sin documento nuevo ni segundo envío
  const sol = crypto.randomUUID(), cu2 = await cuerpoNuevo(e);
  const a = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu2, solicitud: sol, certificacion: CONF }), n1 = (await lista(e)).length, env1 = e.envios();
  const b = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu2, solicitud: sol, certificacion: CONF });
  assert.equal(b.status, a.status); assert.equal(b.json.documento_actualizado?.documento?.id, a.json.documento_actualizado?.documento?.id, "mismo documento"); assert.equal(e.envios(), env1, "el reintento NO envía otra vez"); assert.equal((await lista(e)).length, n1, "el reintento NO guarda otro documento");
  // sin la confirmación explícita: el documento SÍ queda guardado (recuperable) y NO sale nada a Digifact; la respuesta lo trae
  const env2 = e.envios(), n2 = (await lista(e)).length, cu3 = await cuerpoNuevo(e);
  const mal = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu3, solicitud: crypto.randomUUID(), certificacion: { confirmacion: "otra cosa" } });
  assert.ok(mal.status >= 400 || mal.json.error, JSON.stringify(mal.json)); assert.equal(e.envios(), env2, "sin confirmación no sale nada"); assert.equal((await lista(e)).length, n2 + 1, "el documento quedó guardado");
  const gid = mal.json.documento_guardado?.documento?.id; assert.ok(gid, "la respuesta de error lleva el documento guardado para recuperarlo");
  const rec = await certTodo(e.ana, mal.json.documento_guardado.documento); assert.equal(rec.status, 200, JSON.stringify(rec.json)); assert.equal(rec.json.operacion.estado, "certificada"); assert.equal(e.envios(), env2 + 1, "recuperado con el camino de siempre: UN envío");
  // falta la parte de certificación → 400, y NO guarda nada
  const n3 = (await lista(e)).length; const sinCert = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...(await cuerpoNuevo(e)) }); assert.equal(sinCert.status, 400); assert.equal((await lista(e)).length, n3, "una solicitud mal formada no guarda");
});

Deno.test("guardar-certificar: Digifact rechaza → documento guardado y resultado «rechazada» (sin segundo envío); un lector no puede guardar ni certificar", async () => {
  const e = await entorno({ certificar: () => ok({ code: "0", message: "NIT inválido" }, 200) }); const cu = await cuerpoNuevo(e), n0 = (await lista(e)).length;
  const r = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu, solicitud: crypto.randomUUID(), certificacion: CONF });
  assert.ok(r.json.operacion?.estado === "rechazada" || r.status >= 400, JSON.stringify(r.json).slice(0, 200)); assert.equal(e.envios(), 1); assert.equal((await lista(e)).length, n0 + 1, "el documento quedó guardado");
  const l = await e.pedro.llamar("POST", "/api/documentos/guardar-certificar", { ...(await cuerpoNuevo(e)), solicitud: crypto.randomUUID(), certificacion: CONF }); assert.ok(l.status === 403 || l.status === 401 || l.status === 422, `lector: ${l.status}`); assert.equal(e.envios(), 1, "el lector no envía nada");
});

Deno.test("guardar-certificar: reduce invocaciones y consultas frente a «guardar» + «certificar-todo» (medición local, simulada)", async () => {
  const e = await entorno(); await e.ana.llamar("GET", "/api/estado");
  const separado = await contar(e, async () => { const cu = await cuerpoNuevo(e); const g = await e.ana.llamar("POST", "/api/documentos", cu); await certTodo(e.ana, g.json.documento); });
  const unico = await contar(e, async () => { const cu = await cuerpoNuevo(e); await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu, solicitud: crypto.randomUUID(), certificacion: CONF }); });
  console.log(`MEDICION guardar+certificar (simulado, local): separado = 2 invocaciones y ${separado} consultas a la base; unificado = 1 invocación y ${unico} consultas (incluye la lectura del estado para armar el cuerpo en ambos casos)`);
  assert.ok(unico <= separado, `la unificada no hace más consultas (${unico} vs ${separado})`);
});

// ---------------------------------------------------------------- IDEMPOTENCIA PERSISTENTE (M-Z9): la garantía vive en la BASE, no en la memoria de una instancia
Deno.test("idempotencia persistente: OTRA instancia, reinicio, solicitudes simultáneas y contenido distinto → un solo documento y UNA certificación", async () => {
  const e = await entorno(); const otra = await e.otraInstancia(), cu = await cuerpoNuevo(e), sol = crypto.randomUUID(), n0 = (await lista(e)).length;
  const r1 = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu, solicitud: sol, certificacion: CONF });
  assert.equal(r1.status, 200, JSON.stringify(r1.json)); assert.equal(e.envios(), 1); const id = r1.json.documento_actualizado.documento.id;
  // la misma solicitud llega a OTRA instancia (memoria vacía): mismo documento, sin segundo envío ni documento nuevo
  const r2 = await otra.llamar("POST", "/api/documentos/guardar-certificar", { ...cu, solicitud: sol, certificacion: CONF });
  assert.equal(r2.status, 200, JSON.stringify(r2.json).slice(0, 200)); assert.equal((r2.json.documento_actualizado ?? r2.json.documento_guardado).documento.id, id, "el mismo documento"); assert.equal(e.envios(), 1, "NO se certifica otra vez"); assert.equal((await lista(e)).length, n0 + 1, "un solo documento");
  // el mismo identificador con OTRO contenido se rechaza y no guarda ni envía nada
  const dist = { ...cu, lineas: [{ descripcion: "Otro servicio", cantidad: "2", precio_unitario: "55" }] };
  const r3 = await otra.llamar("POST", "/api/documentos/guardar-certificar", { ...dist, solicitud: sol, certificacion: CONF });
  assert.equal(r3.status, 409, JSON.stringify(r3.json)); assert.equal(e.envios(), 1); assert.equal((await lista(e)).length, n0 + 1, "contenido distinto: no se creó nada");
  // dos solicitudes IDÉNTICAS simultáneas desde dos instancias: un documento y una sola certificación
  const cu2 = await cuerpoNuevo(e), sol2 = crypto.randomUUID(), env0 = e.envios(), n1 = (await lista(e)).length;
  const [a, b] = await Promise.all([e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu2, solicitud: sol2, certificacion: CONF }), otra.llamar("POST", "/api/documentos/guardar-certificar", { ...cu2, solicitud: sol2, certificacion: CONF })]);
  assert.equal((await lista(e)).length, n1 + 1, "simultáneas: UN solo documento"); assert.equal(e.envios(), env0 + 1, "simultáneas: UNA sola certificación");
  assert.ok([a, b].some((x) => x.status === 200 && x.json.operacion?.estado === "certificada"), `una de las dos certifica: ${a.status}/${b.status}`);
  const ids = [a, b].map((x) => (x.json.documento_actualizado ?? x.json.documento_guardado)?.documento?.id).filter(Boolean); assert.ok(ids.every((x) => x === ids[0]), "ambas hablan del mismo documento");
  // receptor nuevo dentro de la solicitud: se crea una sola vez aunque se repita
  const nombre = "RECEPTOR UNICO " + sol2.slice(0, 6), { cliente_id: _c, ...sinCli } = await cuerpoNuevo(e), cu3 = { ...sinCli, cliente_nuevo: { tipo_identificacion: "CF", numero_identificacion: "CF", nombre } }, sol3 = crypto.randomUUID();
  const k0 = ((await e.ana.llamar("GET", "/api/estado")).json.clientes as J[]).length;
  const c1 = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu3, solicitud: sol3, certificacion: CONF }), c2 = await otra.llamar("POST", "/api/documentos/guardar-certificar", { ...cu3, solicitud: sol3, certificacion: CONF }); assert.equal(c1.status, 200, JSON.stringify(c1.json).slice(0, 300)); assert.equal(c2.status, 200, JSON.stringify(c2.json).slice(0, 300));
  { const q = await e.bd.filas<{ n: number }>("select count(*)::int as n from public.clientes where nombre = $1", [nombre.toUpperCase()]); assert.equal(q[0].n, 1, "el receptor nuevo se creó UNA vez"); } assert.ok(k0 >= 1);
});

Deno.test("M-Z9: reversión conserva los identificadores; sin la función la operación unificada FALLA CERRADO (503); los endpoints anteriores siguen igual", async () => {
  const e = await entorno(), cu = await cuerpoNuevo(e), sol = crypto.randomUUID();
  const r1 = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...cu, solicitud: sol, certificacion: CONF }); assert.equal(r1.status, 200, JSON.stringify(r1.json));
  const antes = await e.bd.filas<{ n: number }>("select count(*)::int as n from public.documentos where solicitud_id is not null"); assert.ok(antes[0].n >= 1, "hay identificadores registrados");
  for (const sentencia of (await Deno.readTextFile(new URL("../../docs/multiempresa/propuesta/reversion-M-Z9.sql", import.meta.url).pathname)).split("\n").filter((l) => /^drop /.test(l))) await e.bd.ejecutar(sentencia);   // el archivo real, una sentencia por vez
  assert.equal((await e.bd.filas<{ f: string | null }>("select to_regprocedure('public.fel_op_documento_guardar_solicitud(uuid,uuid,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)')::text as f"))[0].f, null, "la función se retiró");
  assert.equal((await e.bd.filas<{ n: number }>("select count(*)::int as n from public.documentos where solicitud_id is not null"))[0].n, antes[0].n, "las claves de idempotencia ya registradas se CONSERVAN");
  const env0 = e.envios(), n0 = (await lista(e)).length, r2 = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...(await cuerpoNuevo(e)), solicitud: crypto.randomUUID(), certificacion: CONF });
  assert.equal(r2.status, 503, JSON.stringify(r2.json).slice(0, 200)); assert.equal(r2.json.codigo, "idempotencia_no_disponible"); assert.equal(e.envios(), env0, "sin la protección persistente NO se certifica"); assert.equal((await lista(e)).length, n0, "ni se guarda: falla CERRADO (nunca se degrada a un guardado sin idempotencia)");
  const g = await e.ana.llamar("POST", "/api/documentos", await cuerpoNuevo(e)); assert.equal(g.status, 200, "el endpoint de guardado anterior sigue igual");
});

Deno.test("guardar-certificar: sin identificador de solicitud se rechaza (400) y no guarda nada; con solicitud la respuesta declara la protección persistente", async () => {
  const e = await entorno(), n0 = (await lista(e)).length;
  const sin = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...(await cuerpoNuevo(e)), certificacion: CONF }); assert.equal(sin.status, 400); assert.equal(sin.json.codigo, "solicitud_requerida"); assert.equal((await lista(e)).length, n0); assert.equal(e.envios(), 0);
  const con = await e.ana.llamar("POST", "/api/documentos/guardar-certificar", { ...(await cuerpoNuevo(e)), solicitud: crypto.randomUUID(), certificacion: CONF }); assert.equal(con.status, 200, JSON.stringify(con.json).slice(0, 200));
  assert.deepEqual(con.json.idempotencia, { persistente: true, repetida: false }, "uso efectivo de la idempotencia persistente");
  const docs = await e.bd.filas<{ n: number }>("select count(*)::int as n from public.documentos where solicitud_id is not null and solicitud_huella ~ '^[0-9a-f]{64}$'"); assert.ok(docs[0].n >= 1, "los documentos nuevos contienen solicitud_id y solicitud_huella");
});

Deno.test("arranque: /api/arranque entrega lo indispensable SIN catálogos y con el contador de pendientes; /api/estado completo no cambia; sin sesión 401", async () => {
  const e = await entorno(), a = await e.ana.llamar("GET", "/api/arranque"), f = await e.ana.llamar("GET", "/api/estado");
  assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 160)); assert.ok(a.json.permisos?.length > 0 && a.json.usuario && a.json.empresa && a.json.establecimientos?.length >= 1, "persona, empresa, permisos y establecimientos");
  assert.ok(!("clientes" in a.json) && !("conceptos" in a.json) && a.json.catalogos === false, "sin catálogos completos");
  assert.equal(typeof a.json.pendientes_total, "number", "contador de pendientes");
  const p = await e.ana.llamar("GET", "/api/documentos?pagina=1&tam=25&categoria=pendientes"); assert.equal(a.json.pendientes_total, p.json.total, "coincide con el total del listado de pendientes");
  assert.equal(f.status, 200); assert.ok(Array.isArray(f.json.clientes) && Array.isArray(f.json.conceptos) && "clientes_total" in f.json, "el estado completo conserva los catálogos");
  assert.deepEqual(a.json.establecimientos, f.json.establecimientos, "mismos establecimientos");
  const sin = new (Object.getPrototypeOf(e.ana).constructor)("ana", undefined); assert.equal((await sin.llamar("GET", "/api/arranque")).status, 401, "sin sesión: 401");
});
