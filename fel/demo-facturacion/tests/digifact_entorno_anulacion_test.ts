// FÁBRICA DE DESPLIEGUE (digifact_entorno.ts) y anulación en TEST: apagada por omisión; solo FEL_DIGIFACT_ANULACION=test (valor exacto), solo con Digifact TEST habilitado, solo para la empresa de la prueba y el ambiente TEST,
// y solo con un almacén de anulaciones; producción sigue bloqueada. Nada toca la red: el fetch es simulado y registra a qué servidor iría cada petición.
// Uso: deno test -A tests/digifact_entorno_anulacion_test.ts
import assert from "node:assert/strict";
import { crearDigifactDesdeEntorno } from "../src/digifact_entorno.ts";
import { huellaEmisor, type DatosEmisor } from "../../proveedores/src/datos_emisor.ts";
import { AlmacenAnulacionMemoria, AlmacenGtMemoria, ErrorFelGt } from "../../proveedores/src/felgt_servicio.ts";

const EMPRESA = "10000000-0000-0000-0000-0000000000d0", OTRA = "10000000-0000-0000-0000-0000000000d1";
const D: DatosEmisor = { nit: "5888492", nombre: "TEST GENS", nombreComercial: "TEST", afiliacionIva: "GEN", codigoEstablecimiento: "2", correo: "", direccion: { direccion: "CIUDAD 1", codigoPostal: "01021", municipio: "Guatemala", departamento: "GUATEMALA", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };
const base = async (extra: Record<string, string> = {}) => ({ FEL_DIGIFACT_TEST: "habilitado", FEL_DIGIFACT_TEST_EMPRESA: EMPRESA, DIGIFACT_TEST_USERNAME: "USUARIO_TEST", DIGIFACT_TEST_PASSWORD: "clave-inventada", DIGIFACT_TEST_NIT: "5888492",
  FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(D), FEL_DIGIFACT_TEST_HUELLA: await huellaEmisor(D), ...extra }) as Record<string, string>;
const sim = () => { const hosts: string[] = []; const f = (async (url: string | URL | Request) => { hosts.push(new URL(String(url)).hostname); return new Response(JSON.stringify({ Token: "a.b.c" + "x".repeat(10) }), { status: 200 }); }) as typeof fetch; return { f, hosts }; };

Deno.test("interruptor de anulación: apagado por omisión y con CUALQUIER valor distinto de «test»; solo con almacén; solo para la empresa de la prueba", async () => {
  const alm = AlmacenAnulacionMemoria.persistenteSimulado();
  const con = async (extra: Record<string, string>, o: { sinAlmacen?: boolean } = {}) => { const m = await base(extra); const r = await crearDigifactDesdeEntorno((k) => m[k], { almacen: AlmacenGtMemoria.persistenteSimulado(), ...(o.sinAlmacen ? {} : { almacenAnulacion: alm }) }); assert.ok(r.servicio, r.motivo); return r; };
  const omision = await con({}); assert.equal(omision.servicio!.anulacionHabilitada(EMPRESA), false, "por omisión apagada"); assert.doesNotMatch(omision.motivo, /anulación/);
  for (const v of ["", "produccion", "producción", "habilitado", "si", "sí", "TEST", "Test", " test", "test ", "true", "1", "on", "test,produccion", "prod"]) assert.equal((await con({ FEL_DIGIFACT_ANULACION: v })).servicio!.anulacionHabilitada(EMPRESA), false, `«${v}» no la enciende`);
  const on = await con({ FEL_DIGIFACT_ANULACION: "test" }); assert.equal(on.servicio!.anulacionHabilitada(EMPRESA), true); assert.match(on.motivo, /anulación en TEST habilitada/);
  assert.equal(on.servicio!.anulacionHabilitada(OTRA), false, "solo la empresa de la prueba"); assert.equal(on.servicio!.anulacionHabilitada(EMPRESA.toUpperCase()), false, "ni por otra grafía: el identificador es el exacto");
  assert.equal((await con({ FEL_DIGIFACT_ANULACION: "test" }, { sinAlmacen: true })).servicio!.anulacionHabilitada(EMPRESA), false, "sin almacén de anulaciones no hay anulación");
  // sin Digifact TEST habilitado no existe servicio, aunque el interruptor de anulación esté en «test»
  const m = await base({ FEL_DIGIFACT_ANULACION: "test", FEL_DIGIFACT_TEST: "no" }); assert.equal((await crearDigifactDesdeEntorno((k) => m[k], { almacenAnulacion: alm })).servicio, undefined);
  const m2 = await base({ FEL_DIGIFACT_ANULACION: "test", FEL_DIGIFACT_TEST_HUELLA: "ffffffffffffffff" }); assert.equal((await crearDigifactDesdeEntorno((k) => m2[k], { almacenAnulacion: alm })).servicio, undefined, "huella incorrecta: nada se habilita");
});

Deno.test("apagado: ni siquiera se llama a Digifact; encendido pero ambiente de producción pedido por variables: todo sigue yendo SOLO a testnucgt.digifact.com", async () => {
  const s = sim(); const m = await base({ FEL_DIGIFACT_ANULACION: "test" });
  const r = await crearDigifactDesdeEntorno((k) => m[k], { almacen: AlmacenGtMemoria.persistenteSimulado(), fetchImpl: s.f }); const ctx = { empresaId: EMPRESA, actorId: "u", permisos: ["fiscal.anular", "fiscal.ver", "clientes.ver"] };
  const doc = { id: "d", empresaId: EMPRESA, estadoPreparacion: "revisado", estadoFiscal: "certificado", receptor: { tipoId: "CF" as const, id: "CF", nombre: "CONSUMIDOR FINAL" }, lineas: [] };
  await assert.rejects(() => r.servicio!.anular(ctx, doc, { motivo: "Error en datos", confirmacion: "ANULAR" }), (e: unknown) => e instanceof ErrorFelGt && e.codigo === "ANULACION_NO_HABILITADA", "encendido pero sin almacén de anulaciones: no se anula"); assert.equal(s.hosts.length, 0);
  // variables que un despliegue descuidado podría intentar usar para producción: no existen en el código, el ambiente es solo TEST
  const prod = await base({ FEL_DIGIFACT_ANULACION: "test", DIGIFACT_AMBIENTE: "produccion", FEL_DIGIFACT_AMBIENTE: "produccion", FEL_DIGIFACT_PRODUCCION: "habilitado", DIGIFACT_URL: "https://nucgt.digifact.com/gt.com.apinuc/api" });
  const sp = sim(); const rp = await crearDigifactDesdeEntorno((k) => prod[k], { almacen: AlmacenGtMemoria.persistenteSimulado(), almacenAnulacion: AlmacenAnulacionMemoria.persistenteSimulado(), fetchImpl: sp.f });
  assert.equal(rp.servicio, undefined, "TEST y PRODUCCIÓN encendidos a la vez: no se habilita ninguno"); assert.match(rp.motivo, /mismo despliegue/); assert.equal(sp.hosts.length, 0);
  // variables sueltas que no son las de producción (ambiente, URL): no existen en el código, todo sigue yendo SOLO a TEST
  const suelto = await base({ DIGIFACT_AMBIENTE: "produccion", FEL_DIGIFACT_AMBIENTE: "produccion", DIGIFACT_URL: "https://nucgt.digifact.com/gt.com.apinuc/api" });
  const ss = sim(); const rs = await crearDigifactDesdeEntorno((k) => suelto[k], { almacen: AlmacenGtMemoria.persistenteSimulado(), fetchImpl: ss.f });
  await rs.servicio!.consultarNit(ctx, "44653948").catch(() => {}); assert.ok(ss.hosts.length > 0); assert.ok(ss.hosts.every((h) => h === "testnucgt.digifact.com"), `todas las peticiones a TEST: ${ss.hosts.join()}`);
});

// PRODUCCIÓN: despliegue propio con sus variables; solo con almacén persistente; va a nucgt.digifact.com; la empresa y la autorización son las suyas.
const PROD_EMP = "10000000-0000-0000-0000-0000000000e0";
const baseProd = async (extra: Record<string, string> = {}) => ({ FEL_DIGIFACT_PRODUCCION: "habilitado", FEL_DIGIFACT_PROD_EMPRESA: PROD_EMP, DIGIFACT_PROD_USERNAME: "USUARIO_PROD", DIGIFACT_PROD_PASSWORD: "clave-inventada-prod", DIGIFACT_PROD_NIT: "5888492",
  FEL_DIGIFACT_PROD_EMISOR: JSON.stringify(D), FEL_DIGIFACT_PROD_HUELLA: await huellaEmisor(D), ...extra }) as Record<string, string>;
Deno.test("producción: cerrada sin su interruptor exacto, sin almacén persistente o con la huella equivocada; abierta va SOLO a nucgt.digifact.com y solo para su empresa", async () => {
  for (const v of ["", "si", "test", "HABILITADO", " habilitado", "produccion"]) { const m = await baseProd({ FEL_DIGIFACT_PRODUCCION: v }); assert.equal((await crearDigifactDesdeEntorno((k) => m[k], { almacen: AlmacenGtMemoria.persistenteSimulado() })).servicio, undefined, `«${v}» no abre producción`); }
  const m = await baseProd();
  const sinAlm = await crearDigifactDesdeEntorno((k) => m[k], {}); assert.equal(sinAlm.servicio, undefined); assert.match(sinAlm.motivo, /persistente/);
  assert.equal((await crearDigifactDesdeEntorno((k) => m[k], { almacen: new AlmacenGtMemoria() })).servicio, undefined, "almacén en memoria: producción no se habilita");
  const mal = await baseProd({ FEL_DIGIFACT_PROD_HUELLA: "ffffffffffffffff" }); assert.equal((await crearDigifactDesdeEntorno((k) => mal[k], { almacen: AlmacenGtMemoria.persistenteSimulado() })).servicio, undefined, "huella equivocada");
  const s = sim(); const r = await crearDigifactDesdeEntorno((k) => m[k], { almacen: AlmacenGtMemoria.persistenteSimulado(), fetchImpl: s.f }); assert.ok(r.servicio, r.motivo); assert.match(r.motivo, /PRODUCCIÓN habilitado/);
  const ctx = { empresaId: PROD_EMP, actorId: "u", permisos: ["fiscal.ver", "clientes.ver"] };
  await r.servicio!.consultarNit(ctx, "44653948").catch(() => {}); assert.ok(s.hosts.length > 0); assert.ok(s.hosts.every((h) => h === "nucgt.digifact.com"), `todas las peticiones a PRODUCCIÓN: ${s.hosts.join()}`);
  assert.equal(r.servicio!.anulacionHabilitada(PROD_EMP), false, "anulación en producción apagada por omisión");
  const an = await baseProd({ FEL_DIGIFACT_PROD_ANULACION: "habilitado" }); const ra = await crearDigifactDesdeEntorno((k) => an[k], { almacen: AlmacenGtMemoria.persistenteSimulado(), almacenAnulacion: AlmacenAnulacionMemoria.persistenteSimulado() });
  assert.equal(ra.servicio!.anulacionHabilitada(PROD_EMP), true); assert.equal(ra.servicio!.anulacionHabilitada(EMPRESA), false, "solo su empresa");
  const t = await base({ FEL_DIGIFACT_ANULACION: "test" }); const rt = await crearDigifactDesdeEntorno((k) => t[k], { almacen: AlmacenGtMemoria.persistenteSimulado(), almacenAnulacion: AlmacenAnulacionMemoria.persistenteSimulado() });
  assert.equal(rt.servicio!.anulacionHabilitada(PROD_EMP), false, "TEST no conoce la empresa de producción");
});
