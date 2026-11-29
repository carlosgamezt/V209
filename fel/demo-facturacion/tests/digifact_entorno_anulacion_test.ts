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
  await rp.servicio!.consultarNit(ctx, "44653948").catch(() => {}); assert.ok(sp.hosts.length > 0); assert.ok(sp.hosts.every((h) => h === "testnucgt.digifact.com"), `todas las peticiones a TEST: ${sp.hosts.join()}`);
});
