// PDF de NEXA (carta y ticket) de un documento CERTIFICADO: el contenido fiscal sale del XML certificado (regla de Carlos, 7-dic-2026). Basado en digifact_api_test.ts.
// Digifact TEST a través de la API REAL de la demostración (en el mismo proceso, PostgreSQL real en memoria con las migraciones del proyecto).
// El cliente de Digifact es el REAL con un transporte SIMULADO: ninguna prueba toca la red ni usa credenciales reales.
// Uso: deno test -A tests/digifact_api_test.ts
import assert from "node:assert/strict";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { Sesiones } from "../src/sesiones.ts";
import { AlmacenMemoria } from "../src/almacen.ts";
import { PERSONAS, CLAVE_DEMO, EMPRESA2 } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";
import { crearDigifactDesdeEntorno } from "../src/digifact_entorno.ts";
import { DigifactGt } from "../../proveedores/src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../../proveedores/src/digifact.ts";
import { AlmacenGtMemoria, ServicioFelGt } from "../../proveedores/src/felgt_servicio.ts";
import { AlmacenGtPg } from "../../proveedores/src/almacen_gt_pg.ts";
import { facturaPrueba } from "../../proveedores/pruebas/digifact_gt_fixture.ts";

const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", AUT = "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764", HUELLA = "0123456789abcdef";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const ok = (o: unknown, estado = 200): RespuestaHttp => ({ estado, cuerpo: JSON.stringify(o) });
const XML_REAL = `<?xml version="1.0" encoding="UTF-8"?><dte:GTDocumento><dte:NumeroAutorizacion Numero="5" Serie="A001">${AUT}</dte:NumeroAutorizacion></dte:GTDocumento>`, PDF_REAL = "%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n";
const XML_HOTEL = `<?xml version="1.0" encoding="UTF-8"?><dte:GTDocumento xmlns:dte="http://www.sat.gob.gt/dte/fel/0.2.0" Version="0.1"><dte:SAT ClaseDocumento="dte"><dte:DTE ID="DatosCertificados"><dte:DatosEmision ID="DatosEmision"><dte:DatosGenerales CodigoMoneda="GTQ" FechaHoraEmision="2026-11-16T10:00:00-06:00" Tipo="FACT"/><dte:Emisor AfiliacionIVA="GEN" CodigoEstablecimiento="1" NITEmisor="5888492" NombreComercial="HOTEL" NombreEmisor="EMPRESA DE PRUEBA, S.A."/><dte:Receptor IDReceptor="44653948" NombreReceptor="CLIENTE DEL XML"/><dte:Frases><dte:Frase CodigoEscenario="1" TipoFrase="1"/></dte:Frases><dte:Items><dte:Item BienOServicio="S" NumeroLinea="1"><dte:Cantidad>2</dte:Cantidad><dte:UnidadMedida>UNI</dte:UnidadMedida><dte:Descripcion>Habitación doble</dte:Descripcion><dte:PrecioUnitario>500.00</dte:PrecioUnitario><dte:Precio>1000.00</dte:Precio><dte:Descuento>0.00</dte:Descuento><dte:Impuestos><dte:Impuesto><dte:NombreCorto>IVA</dte:NombreCorto><dte:CodigoUnidadGravable>1</dte:CodigoUnidadGravable><dte:MontoGravable>819.67</dte:MontoGravable><dte:MontoImpuesto>98.36</dte:MontoImpuesto></dte:Impuesto><dte:Impuesto><dte:NombreCorto>TURISMO HOSPEDAJE</dte:NombreCorto><dte:CodigoUnidadGravable>1</dte:CodigoUnidadGravable><dte:MontoGravable>819.67</dte:MontoGravable><dte:MontoImpuesto>81.97</dte:MontoImpuesto></dte:Impuesto></dte:Impuestos><dte:Total>1000.00</dte:Total></dte:Item></dte:Items><dte:Totales><dte:TotalImpuestos><dte:TotalImpuesto NombreCorto="IVA" TotalMontoImpuesto="98.36"/><dte:TotalImpuesto NombreCorto="TURISMO HOSPEDAJE" TotalMontoImpuesto="81.97"/></dte:TotalImpuestos><dte:GranTotal>1000.00</dte:GranTotal></dte:Totales></dte:DatosEmision><dte:Certificacion><dte:NITCertificador>77454820</dte:NITCertificador><dte:NombreCertificador>DIGIFACT</dte:NombreCertificador><dte:NumeroAutorizacion Numero="5" Serie="A001">${AUT}</dte:NumeroAutorizacion><dte:FechaHoraCertificacion>2026-11-16T10:00:05-06:00</dte:FechaHoraCertificacion></dte:Certificacion></dte:DTE></dte:SAT></dte:GTDocumento>`;
const b64u8 = (s: string) => { let x = ""; for (const b of new TextEncoder().encode(s)) x += String.fromCharCode(b); return btoa(x); };
type J = Record<string, any>; // deno-lint-ignore no-explicit-any

Deno.test({ name: "PDF de NEXA desde el XML certificado: impuestos (IVA y TURISMO HOSPEDAJE), total y frases con el texto de la SAT, en carta y ticket", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const bd = await crearBd(); const mundo = await prepararBase(bd, { sembrar: true });
  const sesiones = new Sesiones(undefined, new AlmacenMemoria(PERSONAS)); sesiones.claveDemoPublica = CLAVE_DEMO;
  for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  // servicio con cliente REAL de Digifact y transporte simulado; SOLO la empresa 1 tiene canal
  const llamadas: PeticionHttp[] = []; let autorizada: string | null = null; const salidaCruda: string[] = [];
  const transporte = async (p: PeticionHttp): Promise<RespuestaHttp> => {
    llamadas.push(p);
    if (p.ruta === "/login/get_token") return ok({ token: TOKEN });
    if (p.ruta.startsWith("/v2/transform/nuc_json")) return ok({ code: "1", message: "Procesado Correctamente", authNumber: AUT, batch: "A001", serial: "5", enrolledTimeStamp: "2026-11-16T10:00:05", responseData1: b64u8(XML_HOTEL), responseData3: btoa(PDF_REAL) });
    if (p.ruta.startsWith("/Shared")) return ok({ RESPONSE: [{ NIT: "44653948", NOMBRE: "EMPRESA DE PRUEBA, S.A." }] });
    return ok({}, 404);
  };
  const cliente = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, transporte });
  const emisor = { emisor: facturaPrueba().emisor, huella: HUELLA };
  const svc = new ServicioFelGt({ clienteDe: (e) => (e === EMPRESA ? cliente : null), emisorDe: (e) => (e === EMPRESA ? emisor : null), almacen: new AlmacenGtPg(bd.filas, bd.rpc), autorizaPrueba: () => autorizada,
    auditar: async (evento, ctx, d) => { await bd.filas("select public.fel_auditar($1, $2, $3, 'documento', $4, $5::jsonb)", [ctx.empresaId, ctx.actorId, evento, String(d.documento ?? d.operacion ?? ""), JSON.stringify(d)]); } });
  const api = crearApi(bd, mundo, { sesiones, practico: true, digifact: svc });
  const sinDigifact = crearApi(bd, mundo, { sesiones, practico: true });

  class Cli { cookie = ""; constructor(public usuario: string, public h = api) {}
    async llamar(m: string, ruta: string, cuerpo?: unknown, cab: Record<string, string> = { "x-demo": "1" }) {
      const r = await this.h(new Request("http://127.0.0.1" + ruta, { method: m, headers: { ...cab, "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
      const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0];
      const t = await r.text(); salidaCruda.push(t); let json: J = {}; try { json = JSON.parse(t); } catch { /* sin cuerpo */ }
      return { status: r.status, json, texto: t };
    }
    async entrar() { const r = await this.llamar("POST", "/api/sesion/entrar", { usuario: this.usuario, clave: CLAVE_DEMO }); assert.equal(r.status, 200, `login ${this.usuario}`); return this; } }
  const ana = await new Cli("ana").entrar(), marta = await new Cli("marta").entrar(), pedro = await new Cli("pedro").entrar(), sofia = await new Cli("sofia").entrar(), anon = new Cli("ana");

  const est = (await ana.llamar("GET", "/api/estado")).json, cli = est.clientes.find((c: J) => c.tipo_identificacion === "NIT"), es = est.establecimientos[0];
  const bien = (est.conceptos as J[]).find((c) => c.tipo === "bien"); assert.ok(bien, "hay un producto «bien» en el catálogo de prueba");
  const d = await marta.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, lineas: [{ descripcion: "Supervisión de obra", cantidad: "2", precio_unitario: "500" }, ...(bien ? [{ descripcion: bien.descripcion, cantidad: "1", precio_unitario: "10", concepto_id: bien.id }] : [])], fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date()) }); assert.equal(d.status, 200, JSON.stringify(d.json));
  const docId = d.json.documento.id as string;
  assert.equal((await ana.llamar("POST", `/api/documentos/${docId}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200);
  const R = (id: string, x: string) => `/api/documentos/${id}/digifact${x}`;
  // antes de certificar: el PDF es el de siempre (estimado), sin datos de ningún XML
  const antes = await ana.llamar("GET", `/api/documentos/${docId}/pdf-demo?formato=carta`); assert.equal(antes.status, 200); assert.ok(!antes.texto.includes("TURISMO HOSPEDAJE"));
  const p = await ana.llamar("POST", R(docId, "/preparar"), {}); assert.equal(p.status, 200, JSON.stringify(p.json));
  const c = { operacionId: p.json.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: p.json.referencia, huellaEmisor: p.json.huellaEmisor };
  autorizada = p.json.referencia;
  assert.equal((await ana.llamar("POST", R(docId, "/certificar"), c)).status, 200);
  { const env = llamadas.find((l) => l.ruta.startsWith("/v2/transform/nuc_json")); const cuerpo = String(env?.cuerpo ?? "");   // la línea que salió del catálogo viaja como Bien; la escrita a mano, como Servicio
    assert.match(cuerpo, /"Type":"Bien"/, "el producto «bien» del catálogo se certifica como Bien"); assert.match(cuerpo, /"Type":"Servicio"/, "la línea sin producto sigue como Servicio"); }
  for (const f of ["carta", "ticket", "ticket58"]) {
    const r = await ana.llamar("GET", `/api/documentos/${docId}/pdf-demo?formato=${f}`); assert.equal(r.status, 200, f);
    assert.ok(r.texto.includes("TURISMO HOSPEDAJE"), `${f}: el impuesto de hospedaje del XML`); assert.ok(r.texto.includes("81.97") && r.texto.includes("98.36"), `${f}: montos del XML`);
    assert.ok(r.texto.includes("Sujeto a pagos trimestrales ISR"), `${f}: la frase 1/1 con el texto del catálogo de la SAT`);
    assert.ok(r.texto.includes("CLIENTE DEL XML"), `${f}: el receptor del documento certificado`); assert.ok(r.texto.includes("Importes y frases"), `${f}: dice de dónde salen los importes`);
    assert.ok(!r.texto.includes("IVA 12 % (incluido)"), `${f}: ya no muestra el IVA estimado`); assert.ok(r.texto.includes("SIN VALOR FISCAL"), `${f}: sigue rotulado como pruebas`);
    assert.ok(r.texto.includes(f === "carta" ? "Verifica este documento" : "Verifica en el portal de la SAT"), `${f}: QR del verificador de la SAT`); assert.ok((r.texto.match(/ re /g) ?? []).length > 200, `${f}: el QR está dibujado`);
  }
  assert.equal(llamadas.filter((l) => l.ruta.startsWith("/v2/transform/nuc_json")).length, 1, "leer el XML no vuelve a llamar a Digifact (quedó guardado al certificar)");
} });
