// deno-lint-ignore-file no-explicit-any
// Pruebas de la función hotel-fel (supabase/functions/hotel-fel) contra PostgreSQL REAL y un Digifact TEST SIMULADO. Lo arranca test_hotel_fel_funcion.sh.
import postgres from "npm:postgres@3.4.5";
import { assert, assertEquals } from "jsr:@std/assert@1";
import { manejar, type CtxHotel, type CtxBusqueda, type Deps } from "../../supabase/functions/hotel-fel/handler.ts";
import { canalDesdeEntorno } from "../../supabase/functions/hotel-fel/entorno.ts";
import { huellaEmisor, type DatosEmisor } from "../../supabase/functions/hotel-fel/_fel/datos_emisor.ts";

const sql = postgres(Deno.env.get("HOTEL_FEL_PG")!, { max: 4, prepare: false, onnotice: () => {} });
const CLAVE = "clave-secreta-de-prueba-123";
const EMISOR: DatosEmisor = { nit: "5888492", nombre: "EMISOR DE PRUEBA", nombreComercial: "HOTEL DEL RIO PR", afiliacionIva: "GEN", codigoEstablecimiento: "2", correo: "",
  direccion: { direccion: "4 AVENIDA 15-70 ZONA 10", codigoPostal: "01010", municipio: "Guatemala", departamento: "Guatemala", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };
const HUELLA = await huellaEmisor(EMISOR);
const e1 = (await sql`select id::text from t.ids where clave = 'e1'`)[0].id as string;
const H1 = Number((await sql`select id from hot.hoteles order by id limit 1`)[0].id);
const reservas = (await sql`select id::int from hot.reservas order by id`).map((r) => Number(r.id));

// ---------- Digifact TEST simulado (mismas rutas y formas que usa el cliente de FEL)
const sim = { ultimo: null as any, rechazaTurismo: false, nuc: 0, formato: "", getdoc: 0, login: 0, caido: false, certificados: new Map<string, { aut: string; serie: string; numero: string }>(), pendientes: new Map<string, { aut: string; serie: string; numero: string }>() };
const b64 = (s: string) => btoa(s);
const fetchFalso: typeof fetch = async (input, init) => {
  const u = new URL(String(input)); const body = init?.body ? String(init.body) : "";
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (u.pathname.endsWith("/login/get_token")) { sim.login++; const j = JSON.parse(body); if (j.Password !== CLAVE) return json({ message: "no" }, 401); return json({ token: "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.firma" }); }
  if (u.pathname.endsWith("/v2/transform/nuc_json")) {
    sim.nuc++; sim.formato = u.searchParams.get("FORMAT") ?? ""; const nuc = JSON.parse(body); sim.ultimo = nuc; if (sim.rechazaTurismo && body.includes("TURISMO HOSPEDAJE")) return json({ code: 2, message: "Impuesto no permitido para el emisor" }, 400); const ref = String(JSON.stringify(nuc).match(/[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? "");
    const aut = crypto.randomUUID().toUpperCase(), serie = "A1B2C3D4", numero = String(1000 + sim.nuc);
    if (sim.caido) { sim.pendientes.set(ref.toUpperCase(), { aut, serie, numero }); return new Response("caído", { status: 503 }); }   // Digifact SÍ lo certificó, pero la respuesta se perdió
    sim.certificados.set(ref.toUpperCase(), { aut, serie, numero });
    return json({ code: 1, message: "OK", authNumber: aut, batch: serie, serial: numero, enrolledTimeStamp: "2026-12-03T10:00:00", responseData1: b64(`<?xml version="1.0"?><dte numero="${aut}"/>`), ...(sim.formato.includes("PDF") ? { responseData3: b64("%PDF-1.4\nprueba\n%%EOF") } : {}) });
  }
  if (u.pathname.endsWith("/GetDocument")) { sim.getdoc++; return json({ RESPONSE: [{ responseData1: u.searchParams.get("FORMAT")!.includes("XML") ? b64('<?xml version="1.0"?><dte/>') : "", responseData3: u.searchParams.get("FORMAT")!.includes("PDF") ? b64("%PDF-1.4\nprueba\n%%EOF") : "" }] }); }
  if (u.pathname.endsWith("/Shared")) {
    const d1 = u.searchParams.get("DATA1"), d2 = u.searchParams.get("DATA2") ?? "";
    if (d1 === "SHARED_GETINFOCUI") return json({ RESPONSE: [{ CUI: d2.split("|")[1], NOMBRE: "JUAN PEREZ DE PRUEBA" }] });
    if (d1 === "SHARED_GETINFONITcom") return json({ RESPONSE: [{ NIT: d2.split("|")[1], NOMBRE: "CLIENTE DE PRUEBA, S.A." }] });
    if (d1 === "SHARED_GETREPORTDAILYACUSES") {
      const filas = [...sim.certificados].map(([ref, c]) => ({ GUID: c.aut, SERIE: c.serie, NUMERO: c.numero, TIPO_DTE: "FACT", FECHA_DE_CERTIFICACION: "2026-12-03", REFERENCIA_INTERNA: ref, ACUSE_RECEPCION_ESTADO: "ACEPTADO_SAT", ESTATUS: "", TOTAL: "1" }));
      return json({ REQUEST_DATA: [{ Respuesta: "0" }], RESPONSE: filas });
    }
  }
  return json({ message: "ruta no simulada" }, 404);
};
const entorno = (empresa: string) => ({ HOTEL_FEL_TEST: "habilitado", HOTEL_FEL_EMPRESA: empresa, DIGIFACT_TEST_USERNAME: "USUARIO", DIGIFACT_TEST_PASSWORD: CLAVE, DIGIFACT_TEST_NIT: "000005888492", FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(EMISOR), FEL_DIGIFACT_TEST_HUELLA: HUELLA } as Record<string, string>);
function deps(empresa = e1): Deps {
  const canal = canalDesdeEntorno((k) => entorno(empresa)[k], fetchFalso);
  return {
    // en producción es hot.fel_contexto por la Data API con el JWT de la persona; aquí, la misma función con la sesión simulada de esa persona
    async contexto(jwt, reserva) { return await sql.begin(async (tx) => { await tx`select t.como(${jwt})`; const r = await tx`select hot.fel_contexto(${reserva}) as c`; return r[0].c as CtxHotel; }) as unknown as CtxHotel; },
    async contextoHotel(jwt, hotel) { return await sql.begin(async (tx) => { await tx`select t.como(${jwt})`; const r = await tx`select hot.fel_contexto_hotel(${hotel}) as c`; return r[0].c as CtxBusqueda; }) as unknown as CtxBusqueda; },
    filas: (q, p) => sql.unsafe(q, (p ?? []) as never[]) as never,
    canal: () => canal,
    regiones: () => ({ funcion: "us-east-1", base: "us-west-2" }),
  };
}
const D = deps();
// deno-lint-ignore no-explicit-any
const llamar = (quien: string, cuerpo: Record<string, unknown>, d = D) => manejar("Bearer " + quien, JSON.stringify(cuerpo), d) as Promise<{ status: number; json: any }>;
const [R1, R2, R3] = reservas;
let todas = "";
const T = (name: string, fn: () => Promise<void>) => Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });
const anota = (x: unknown) => { todas += JSON.stringify(x); return x; };

T("estado: habilitado para la empresa de pruebas, con la cuenta de la reserva", async () => {
  const r = anota(await llamar("dueno@t.co", { accion: "estado", reserva: R1 })) as { status: number; json: any };
  assertEquals(r.status, 200); assert(r.json.habilitado); assertEquals(r.json.documento, null); assertEquals(r.json.reserva.lineas.length, 2); assertEquals(Number(r.json.reserva.cargos), 1525);
});
T("H27: al activar Hotel la empresa queda con factura aunque no esté en HOTEL_FEL_EMPRESA, y consulta clientes", async () => {
  assertEquals(Number((await sql`select count(*) from hot.fel_habilitadas where empresa_id = ${e1}::uuid`)[0].count), 1);
  const d = deps(crypto.randomUUID());
  assert((await llamar("dueno@t.co", { accion: "estado", reserva: R1 }, d)).json.habilitado);
  assertEquals((await llamar("caja@t.co", { accion: "nit", reserva: R1, nit: "1234567" }, d)).json.nombre, "CLIENTE DE PRUEBA, S.A.");
  await sql`delete from hot.fel_habilitadas where empresa_id = ${e1}::uuid`;   // las pruebas siguientes comprueban la lista de HOTEL_FEL_EMPRESA
});
T("otra empresa: no habilitado (ni en HOTEL_FEL_EMPRESA ni en hot.fel_habilitadas)", async () => {
  const r = await llamar("dueno@t.co", { accion: "estado", reserva: R1 }, deps(crypto.randomUUID()));
  assertEquals(r.status, 200); assertEquals(r.json.habilitado, false);
  assertEquals((await llamar("dueno@t.co", { accion: "preparar", reserva: R1, receptor: { tipoId: "CF" } }, deps(crypto.randomUUID()))).status, 409);
});
T("varias empresas de pruebas (cuenta de prueba, 9-dic): cualquiera de la lista queda habilitada; más de 3 o un valor malo, ninguna", async () => {
  assert((await llamar("dueno@t.co", { accion: "estado", reserva: R1 }, deps(crypto.randomUUID() + ", " + e1))).json.habilitado);
  assertEquals((await llamar("dueno@t.co", { accion: "estado", reserva: R1 }, deps([1, 2, 3].map(() => crypto.randomUUID()).join(",") + "," + e1))).json.habilitado, false);
  assertEquals((await llamar("dueno@t.co", { accion: "estado", reserva: R1 }, deps(e1 + ",x"))).json.habilitado, false);
});
T("sin sesión, reserva ajena o rol sin caja.cobrar: rechazado", async () => {
  assertEquals((await manejar(null, "{}", D)).status, 401);
  assertEquals((await llamar("recep@t.co", { accion: "preparar", reserva: R1, receptor: { tipoId: "CF" } })).status, 403);
  assertEquals((await llamar("dueno@t.co", { accion: "estado", reserva: 999999 })).status, 404);
});
T("consulta de NIT en Digifact (solo lectura)", async () => {
  const r = await llamar("caja@t.co", { accion: "nit", reserva: R1, nit: "1234567" });
  assertEquals(r.status, 200); assertEquals(r.json.nombre, "CLIENTE DE PRUEBA, S.A.");
});
T("consulta de DPI (CUI) en Digifact: nombre real; DPI inválido rechazado", async () => {
  const r = await llamar("caja@t.co", { accion: "cui", reserva: R1, cui: "1234 56789 0101" });
  assertEquals(r.status, 200); assertEquals(r.json.encontrado, true); assertEquals(r.json.nombre, "JUAN PEREZ DE PRUEBA");
  assertEquals((await llamar("caja@t.co", { accion: "cui", reserva: R1, cui: "123" })).status, 400);
});
T("NIT y DPI por HOTEL (alta de huésped sin reserva): mismo permiso, mismo tope y bitácora", async () => {
  const n = await llamar("caja@t.co", { accion: "nit", hotel: H1, nit: "1234567" });
  assertEquals(n.status, 200, JSON.stringify(n.json)); assertEquals(n.json.nombre, "CLIENTE DE PRUEBA, S.A.");
  const antes = Number((await sql`select count(*) from hot.fel_bitacora where evento = 'digifact_test.cui_consultado'`)[0].count);
  const c = await llamar("dueno@t.co", { accion: "cui", hotel: H1, cui: "1234567890101" });
  assertEquals(c.status, 200, JSON.stringify(c.json)); assertEquals(c.json.nombre, "JUAN PEREZ DE PRUEBA");
  assertEquals(Number((await sql`select count(*) from hot.fel_bitacora where evento = 'digifact_test.cui_consultado'`)[0].count), antes + 1, "queda en la bitácora");
  assertEquals((await llamar("recep@t.co", { accion: "cui", hotel: H1, cui: "1234567890101" })).status, 403, "recepción sin caja.cobrar no consulta DPI");
  assertEquals((await llamar("recep@t.co", { accion: "nit", hotel: H1, nit: "1234567" })).status, 403, "ni NIT");
  assertEquals((await llamar("caja@t.co", { accion: "cui", hotel: 999999, cui: "1234567890101" })).status, 404, "hotel ajeno o inexistente");
  assertEquals((await llamar("caja@t.co", { accion: "nit", hotel: H1, nit: "1234567" }, deps(crypto.randomUUID()))).status, 409, "otra empresa no habilitada");
  assertEquals((await llamar("caja@t.co", { accion: "preparar", hotel: H1, receptor: { tipoId: "CF" } })).status, 400, "por hotel solo nit/cui");
  assertEquals((await llamar("caja@t.co", { accion: "cui", hotel: "x", cui: "1234567890101" })).status, 400);
  let r429 = 0; for (let i = 0; i < 6; i++) if ((await llamar("caja@t.co", { accion: "cui", hotel: H1, cui: "1234567890101" })).status === 429) r429++;
  assert(r429 >= 1, "el tope de 5 por minuto por empresa también aplica por hotel");
});
T("preparar → certificar: UN envío; repetir no reenvía; serie y número quedan en la reserva; PDF descargable", async () => {
  const p = anota(await llamar("caja@t.co", { accion: "preparar", reserva: R1, receptor: { tipoId: "NIT", id: "1234567", nombre: "Cliente de Prueba, S.A." } })) as { status: number; json: any };
  assertEquals(p.status, 200, JSON.stringify(p.json)); assertEquals(sim.nuc, 0, "preparar no envía nada");
  const pr = p.json.preparacion; assertEquals(pr.total, "1525.000000");
  const mala = await llamar("caja@t.co", { accion: "certificar", reserva: R1, operacionId: pr.operacionId, referencia: pr.referencia, huellaEmisor: pr.huellaEmisor, confirmacion: "si" });
  assertEquals(mala.status, 400); assertEquals(sim.nuc, 0);
  const c = anota(await llamar("caja@t.co", { accion: "certificar", reserva: R1, operacionId: pr.operacionId, referencia: pr.referencia, huellaEmisor: pr.huellaEmisor, confirmacion: "CERTIFICAR-TEST" })) as { status: number; json: any };
  assertEquals(c.status, 200, JSON.stringify(c.json)); assertEquals(c.json.operacion.estado, "certificada"); assertEquals(sim.nuc, 1);
  assertEquals(c.json.documento.estadoFiscal, "certificado"); assertEquals(c.json.documento.serie, "A1B2C3D4"); assert(c.json.documento.autorizacion);
  const otra = await llamar("caja@t.co", { accion: "certificar", reserva: R1, operacionId: pr.operacionId, referencia: pr.referencia, huellaEmisor: pr.huellaEmisor, confirmacion: "CERTIFICAR-TEST" });
  assertEquals(otra.json.reutilizada, true); assertEquals(sim.nuc, 1, "repetir NO reenvía");
  const p2 = await llamar("dueno@t.co", { accion: "preparar", reserva: R1, receptor: { tipoId: "CF" } });
  assertEquals(p2.status, 409); assertEquals(sim.nuc, 1, "una reserva certificada no se vuelve a facturar");
  const pdf = await llamar("dueno@t.co", { accion: "descargar", reserva: R1, tipo: "pdf" });
  assertEquals(pdf.status, 200); assert(String(pdf.json.base64).startsWith("JVBER")); assertEquals(pdf.json.mime, "application/pdf");
  for (const tipo of ["carta", "ticket", "ticket58"]) {   // impresión como NEXA FEL: hoja carta y ticket térmico 80/58 mm, con los datos guardados y rótulo de PRUEBAS
    const t = await llamar("recep@t.co", { accion: "descargar", reserva: R1, tipo });
    assertEquals(t.status, 200, JSON.stringify(t.json)); assertEquals(t.json.mime, "application/pdf"); assert(t.json.nombre.includes(c.json.documento.numero) && t.json.nombre.endsWith(`${tipo.toUpperCase()}.pdf`));
    const txt = atob(t.json.base64); assert(txt.startsWith("%PDF") && txt.includes("PRUEBAS") && txt.includes(c.json.documento.serie) && txt.includes("/Im1 Do") && txt.includes("/DCTDecode"), "PDF de " + tipo + " con serie, rótulo de pruebas y logo del hotel");
  }
  assertEquals(Number((await sql`select count(*) from hot.fel_bitacora where evento = 'documento.impreso'`)[0].count), 3, "cada impresión queda en la bitácora");
  assertEquals((await llamar("dueno@t.co", { accion: "descargar", reserva: R2, tipo: "ticket" })).status, 404, "sin factura no hay ticket");
  const e = await llamar("recep@t.co", { accion: "estado", reserva: R1 });
  assertEquals(e.json.documento.numero, c.json.documento.numero, "recepción ve la factura emitida");
});
T("la cuenta cambia después de revisar: no se certifica lo que ya no corresponde", async () => {
  const p = await llamar("dueno@t.co", { accion: "preparar", reserva: R2, receptor: { tipoId: "CF" } }); assertEquals(p.status, 200, JSON.stringify(p.json));
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`; await tx`insert into hot.consumos (empresa_id, reserva_id, concepto, monto) values (${e1}, ${R2}, 'Minibar', 30)`; });
  const pr = p.json.preparacion;
  const c = await llamar("dueno@t.co", { accion: "certificar", reserva: R2, operacionId: pr.operacionId, referencia: pr.referencia, huellaEmisor: pr.huellaEmisor, confirmacion: "CERTIFICAR-TEST" });
  assertEquals(c.status, 409); assertEquals(c.json.codigo, "DOCUMENTO_CAMBIO"); assertEquals(sim.nuc, 1);
});
T("respuesta perdida (Digifact caído tras certificar): queda «desconocida», NO se reenvía y se concilia por la referencia", async () => {
  const p = await llamar("dueno@t.co", { accion: "preparar", reserva: R2, receptor: { tipoId: "CF" } }); const pr = p.json.preparacion;
  assertEquals(pr.total, "510.000000");
  sim.caido = true;
  const c = await llamar("dueno@t.co", { accion: "certificar", reserva: R2, operacionId: pr.operacionId, referencia: pr.referencia, huellaEmisor: pr.huellaEmisor, confirmacion: "CERTIFICAR-TEST" });
  sim.caido = false; assertEquals(c.json.operacion.estado, "desconocida"); assertEquals(sim.nuc, 2);
  const p2 = await llamar("dueno@t.co", { accion: "preparar", reserva: R2, receptor: { tipoId: "CF" } });
  assertEquals(p2.status, 409, "con un resultado incierto no se prepara otro envío");
  // Digifact termina de registrarlo y aparece en su reporte: la conciliación adopta ESE resultado (sin reenviar)
  for (const [k, v] of sim.pendientes) sim.certificados.set(k, v);
  const k = await llamar("caja@t.co", { accion: "conciliar", reserva: R2, operacionId: pr.operacionId });
  assertEquals(k.status, 200, JSON.stringify(k.json)); assertEquals(k.json.resultado, "certificada"); assertEquals(k.json.documento.estadoFiscal, "certificado"); assertEquals(sim.nuc, 2);
});
T("calentar (como NEXA FEL): solo el token y UNA consulta de solo lectura; no envía ni crea documentos; sin caja.cobrar no hace nada", async () => {
  const antes = { nuc: sim.nuc, docs: Number((await sql`select count(*) from hot.fel_documentos`)[0].count) }, l0 = sim.login;
  let pings = 0; const dC: Deps = { ...D, ping: async () => { pings++; return 3; } };
  const r = await llamar("caja@t.co", { accion: "calentar", reserva: R3, consulta: true }, dC);
  assertEquals(pings, 1, "calentar también abre la conexión a la base (select 1)");
  assertEquals(r.status, 200, JSON.stringify(r.json)); assertEquals(r.json.ok, true); assertEquals(r.json.regiones?.base, "us-west-2", "devuelve la región de la base (solo el nombre)");
  const r2 = await llamar("recep@t.co", { accion: "calentar", reserva: R3, consulta: true });
  assertEquals(r2.status, 200); assertEquals(sim.nuc, antes.nuc, "no certifica"); assert(sim.login - l0 <= 1, "a lo más un inicio de sesión");
  assertEquals(Number((await sql`select count(*) from hot.fel_documentos`)[0].count), antes.docs, "no crea documentos");
});
T("sondeo de región (v563): solo mide (token, select 1 y una consulta de solo lectura), no envía ni crea documentos; sin caja.cobrar no mide", async () => {
  const antes = { nuc: sim.nuc, docs: Number((await sql`select count(*) from hot.fel_documentos`)[0].count) }, dP: Deps = { ...D, ping: async () => 7 };
  const r = await llamar("caja@t.co", { accion: "calentar", reserva: R3, sondeo: true }, dP);
  assertEquals(r.status, 200, JSON.stringify(r.json)); assertEquals(r.json.sondeo.region, "us-east-1"); assertEquals(r.json.sondeo.dbMs, 7); assert(typeof r.json.sondeo.contextoMs === "number");
  assert(r.json.sondeo.digifactMs === null || typeof r.json.sondeo.digifactMs === "number");
  const r2 = await llamar("recep@t.co", { accion: "calentar", reserva: R3, sondeo: true }, dP);
  assertEquals(r2.status, 200); assertEquals(r2.json.sondeo, undefined, "recepción no mide");
  assertEquals(sim.nuc, antes.nuc, "no certifica"); assertEquals(Number((await sql`select count(*) from hot.fel_documentos`)[0].count), antes.docs, "no crea documentos");
  const b = await sql`select detalle from hot.fel_bitacora where evento = 'hotel.sondeo'`; assertEquals(b.length, 1); assertEquals(Object.keys(b[0].detalle).sort(), ["contextoMs", "dbMs", "digifactMs", "region"], "en la bitácora solo milisegundos y la región");
});
T("emitir = preparar + certificar en UNA llamada: exige la confirmación, un solo envío, repetir no reenvía y devuelve los tiempos", async () => {
  const sin = await llamar("caja@t.co", { accion: "emitir", reserva: R3, receptor: { tipoId: "CF" } });
  assertEquals(sin.status, 400); assertEquals(Number((await sql`select count(*) from hot.fel_documentos where reserva_id = ${R3}`)[0].count), 0, "sin confirmación no prepara nada");
  assertEquals((await llamar("recep@t.co", { accion: "emitir", reserva: R3, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST" })).status, 403, "recepción no emite");
  const n0 = sim.nuc;
  const tareas: Promise<unknown>[] = [], dSP: Deps = { ...D, enSegundoPlano: (p) => { tareas.push(p); } };
  const c = anota(await llamar("caja@t.co", { accion: "emitir", reserva: R3, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST", cliente: { antesMs: 1234.4, region: "us-west-2", ultimo: { fnMs: 3100, totalMs: 2600, antesMs: 500 } } }, dSP)) as { status: number; json: any };
  assertEquals(tareas.length, 1, "la medición se guarda después de responder (segundo plano)"); await Promise.all(tareas);
  { const f = (await sql`select serie, numero, autorizacion, fecha_certificacion, estado_fiscal from hot.fel_documentos where reserva_id = ${R3}`)[0]; const dd = c.json.documento;
    assertEquals([dd.estadoFiscal, dd.serie, dd.numero, dd.autorizacion, dd.fechaCertificacion], [f.estado_fiscal, f.serie, f.numero, f.autorizacion, f.fecha_certificacion], "el documento devuelto (sin releerlo) es idéntico al guardado"); }
  { const m = (await sql`select detalle from hot.fel_bitacora where evento = 'hotel.tiempos'`)[0].detalle; assertEquals([m.clienteAntesMs, m.regionPedida, m.ultimoFnMs, m.ultimoTotalMs, m.ultimoAntesMs], [1234, "us-west-2", 3100, 2600, 500], "guarda lo que tardó el teléfono antes de pedirla (solo ms y región)"); }
  assertEquals(c.status, 200, JSON.stringify(c.json)); assertEquals(c.json.operacion.estado, "certificada"); assertEquals(sim.nuc, n0 + 1);
  assertEquals(c.json.documento.estadoFiscal, "certificado"); assert(typeof c.json.tiempoDigifactMs === "number" && typeof c.json.prevueloMs === "number"); const t = c.json.tiempos; assert(t && [t.contextoMs, t.prepararMs, t.digifactMs, t.prevueloMs, t.totalMs].every((x) => typeof x === "number" && x >= 0) && t.totalMs >= t.digifactMs, "devuelve la medición por tramo");
  assertEquals(sim.formato, "XML", "emitir pide a Digifact solo el XML (el PDF de Digifact se trae al pedirlo)");
  assertEquals(Number((await sql`select count(*) from hot.fel_bitacora where evento = 'hotel.tiempos'`)[0].count), 1, "la medición queda en la bitácora");
  const g0 = sim.getdoc, pdf = await llamar("caja@t.co", { accion: "descargar", reserva: R3, tipo: "pdf" });
  assertEquals(pdf.status, 200, JSON.stringify(pdf.json)); assert(atob(pdf.json.base64).startsWith("%PDF")); assertEquals(sim.getdoc, g0 + 1, "el PDF de Digifact se pide una vez");
  assertEquals((await llamar("caja@t.co", { accion: "descargar", reserva: R3, tipo: "pdf" })).status, 200); assertEquals(sim.getdoc, g0 + 1, "y queda guardado");
  const otra = await llamar("caja@t.co", { accion: "emitir", reserva: R3, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST" });
  assertEquals(otra.status, 409); assertEquals(sim.nuc, n0 + 1, "una reserva certificada no se vuelve a enviar");
});
// ---------- H20 · una factura por cada pago (decisión de Carlos 2026-12-05)
Deno.test("una factura por cada pago: solo lo pagado, una parte por pago, lo pendiente al final y la suma nunca pasa de la cuenta", async () => {
  const R4 = reservas[3]; const rec = { tipoId: "NIT", id: "1234567", nombre: "CLIENTE DE PRUEBA, S.A." };
  let r = await llamar("dueno@t.co", { accion: "estado", reserva: R4 });
  assertEquals([r.status, r.json.documentos.length, r.json.facturado, r.json.porFacturar], [200, 0, "0.00", "1440.00"]);
  r = await llamar("dueno@t.co", { accion: "emitir", reserva: R4, receptor: rec, monto: 600, concepto: "Hospedaje", confirmacion: "CERTIFICAR-TEST" });
  assert(!r.json.ok && /lo pagado/.test(r.json.error), "no se factura más de lo pagado (pagó Q480)");
  const antes = sim.nuc;
  r = await llamar("dueno@t.co", { accion: "emitir", reserva: R4, receptor: rec, monto: 480, concepto: "Hospedaje 1 noche · hasta la noche del 06/12", confirmacion: "CERTIFICAR-TEST" });
  assertEquals([r.status, r.json.operacion?.estado, r.json.documento?.parte, r.json.documento?.total, sim.nuc - antes], [200, "certificada", 1, "480.00", 1]);
  const d1 = (await sql`select lineas, concepto, total::text from hot.fel_documentos where reserva_id = ${R4} and parte = 1`)[0];
  assert(d1.concepto === "Hospedaje 1 noche · hasta la noche del 06/12" && d1.lineas.length === 1 && d1.lineas[0].precioUnitario === "480.00" && String(d1.lineas[0].descripcion).includes("R-"), "la factura del pago lleva una línea con el concepto de las noches pagadas y el código de la reserva");
  r = await llamar("dueno@t.co", { accion: "emitir", reserva: R4, receptor: rec, monto: 480, confirmacion: "CERTIFICAR-TEST" });
  assert(!r.json.ok && sim.nuc - antes === 1, "el mismo pago no se factura dos veces (no hay pagado sin factura)");
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`; await tx`insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto, concepto) select empresa_id, hotel_id, (select id from hot.cajas where cerrada_en is null limit 1), id, 'pago', 'Tarjeta', 960, 'Pago 2 noches' from hot.reservas where id = ${R4}`; });
  r = await llamar("caja@t.co", { accion: "emitir", reserva: R4, receptor: rec, todoPagado: true, concepto: "Hospedaje 2 noches", confirmacion: "CERTIFICAR-TEST" });   // «todoPagado»: lo pagado sin factura (Q960)
  assertEquals([r.json.operacion?.estado, r.json.documento?.parte, r.json.documento?.total], ["certificada", 2, "960.00"]);
  r = await llamar("dueno@t.co", { accion: "emitir", reserva: R4, receptor: rec, todoPagado: true, confirmacion: "CERTIFICAR-TEST" });
  assert(!r.json.ok && /sin factura/.test(r.json.error), "sin pagos nuevos, «todoPagado» no emite nada");
  r = await llamar("dueno@t.co", { accion: "estado", reserva: R4 });
  assertEquals([r.json.documentos.map((x: any) => `${x.parte}:${x.total}`).join(","), r.json.facturado, r.json.porFacturar], ["1:480.00,2:960.00", "1440.00", "0.00"]);
  r = await llamar("dueno@t.co", { accion: "emitir", reserva: R4, receptor: rec, confirmacion: "CERTIFICAR-TEST" });
  assert(!r.json.ok && /facturada completa/.test(r.json.error), "sin nada pendiente no se emite otra factura");
  // un consumo después: «lo pendiente» factura solo eso (sin monto), y requiere que esté en la cuenta
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`; await tx`insert into hot.consumos (empresa_id, reserva_id, concepto, monto) select empresa_id, id, 'Restaurante', 145 from hot.reservas where id = ${R4}`; });
  r = await llamar("dueno@t.co", { accion: "emitir", reserva: R4, receptor: rec, confirmacion: "CERTIFICAR-TEST" });
  assertEquals([r.json.operacion?.estado, r.json.documento?.parte, r.json.documento?.total], ["certificada", 3, "145.00"]);
  r = await llamar("dueno@t.co", { accion: "descargar", reserva: R4, parte: 1, tipo: "ticket" });
  assert(r.json.ok && r.json.nombre.includes(d1 ? "TICKET" : ""), "cada factura se imprime por su parte");
  const suma = (await sql`select sum(total)::text as s from hot.fel_documentos where reserva_id = ${R4}`)[0].s;
  assertEquals(suma, "1585.00", "la suma de las facturas es exactamente la cuenta (hospedaje + restaurante)");
});
Deno.test("v640 · WhatsApp: envío manual y automático al certificar, registro en hot.fel_envios, máximo por factura y estado con el historial", async () => {
  const R4 = reservas[3]; const enviados: { telefono: string; pdf: number; parametros: string[] }[] = []; let respuesta: "aceptado" | "rechazado" = "aceptado";
  const waFalso = { async enviar(m: { telefono: string; pdf: { contenido: Uint8Array }; parametros: string[] }) { enviados.push({ telefono: m.telefono, pdf: m.pdf.contenido.length, parametros: m.parametros }); return respuesta === "aceptado" ? { estado: "aceptado" as const, mensajeId: "wamid.X" + enviados.length } : { estado: "rechazado" as const, codigo: "no_tiene_whatsapp" }; } };
  const DW: Deps = { ...D, whatsapp: () => waFalso };
  let r = await llamar("dueno@t.co", { accion: "whatsapp", reserva: R4, parte: 1, telefono: "4011 2233" }, D);
  assert(!r.json.ok && /no está habilitado/.test(r.json.error), "sin WhatsApp en el servidor, lo dice");
  r = await llamar("recep@t.co", { accion: "whatsapp", reserva: R4, parte: 1, telefono: "40112233" }, DW);
  assertEquals(r.status, 403, "recepción sin caja.cobrar no envía facturas");
  r = await llamar("dueno@t.co", { accion: "whatsapp", reserva: R4, parte: 1, telefono: "12" }, DW);
  assertEquals(r.status, 400, "teléfono inválido");
  r = await llamar("dueno@t.co", { accion: "whatsapp", reserva: R4, parte: 1, telefono: "4011 2233" }, DW);
  assertEquals([r.status, r.json.telefono, r.json.enviados], [200, "+502 4011 2233", 1]);
  assert(enviados[0].telefono === "50240112233" && enviados[0].pdf > 1000 && enviados[0].parametros[4] === "Q480.00", "manda el PDF de Nexa de la parte 1 con su total");
  respuesta = "rechazado";
  r = await llamar("dueno@t.co", { accion: "whatsapp", reserva: R4, parte: 2, telefono: "55556666" }, DW);
  assert(!r.json.ok && /no tiene WhatsApp/.test(r.json.error), "un rechazo de Meta se explica");
  respuesta = "aceptado";
  // automático: al emitir con «whatsapp», la factura certificada se manda sola (en segundo plano; aquí se espera)
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`; await tx`insert into hot.consumos (empresa_id, reserva_id, concepto, monto) select empresa_id, id, 'Lavandería', 55 from hot.reservas where id = ${R4}`; });
  r = await llamar("dueno@t.co", { accion: "emitir", reserva: R4, receptor: { tipoId: "CF" }, whatsapp: "40112233", confirmacion: "CERTIFICAR-TEST" }, DW);
  assertEquals([r.json.operacion?.estado, r.json.documento?.parte, r.json.whatsapp?.pendiente, r.json.whatsapp?.telefono], ["certificada", 4, true, "+502 4011 2233"]);
  assertEquals(enviados.length, 3, "la factura nueva se envió sola");
  r = await llamar("caja@t.co", { accion: "estado", reserva: R4 }, DW);
  assertEquals([r.json.whatsapp, r.json.envios.length, r.json.envios.map((e: any) => `${e.parte}:${e.estado}:${e.automatico}`).join(",")], [true, 3, "1:aceptado:false,2:rechazado:false,4:aceptado:true"]);
  assert(r.json.envios[1].motivo && r.json.envios[0].telefono === "+502 4011 2233", "el estado trae el historial con número visible y motivo");
  for (let i = 0; i < 4; i++) await sql`insert into hot.fel_envios (empresa_id, reserva_id, documento_id, telefono, estado, creado_en) select empresa_id, reserva_id, id, '50240112233', 'aceptado', now() - interval '1 hour' from hot.fel_documentos where reserva_id = ${R4} and parte = 1`;
  r = await llamar("dueno@t.co", { accion: "whatsapp", reserva: R4, parte: 1, telefono: "40112233" }, DW);
  assertEquals([r.status, r.json.enviados], [429, 5], "máximo 5 envíos por factura");
});
Deno.test("v727 · Formato de factura: el estilo guardado en hot.config sale al imprimir y por WhatsApp; sin formato o con uno dañado, la factura de siempre", async () => {
  const R4 = reservas[3], pdfs: string[] = [];
  const texto = (u: Uint8Array) => { let s = ""; for (const c of u) s += String.fromCharCode(c); return s; };
  const DW: Deps = { ...D, whatsapp: () => ({ async enviar(m: { pdf: { contenido: Uint8Array } }) { pdfs.push(texto(m.pdf.contenido)); return { estado: "aceptado" as const, mensajeId: "wamid.F" + pdfs.length }; } }) as never };
  const baja = async (tipo: string) => { const r = await llamar("recep@t.co", { accion: "descargar", reserva: R4, parte: 1, tipo }); assertEquals(r.status, 200, JSON.stringify(r.json)); return atob(r.json.base64); };
  const hoja = (t: string) => (/\/MediaBox\s*\[\s*0 0 ([\d.]+)/.exec(t) ?? [])[1];
  const fijar = (f: unknown) => sql`insert into hot.config (empresa_id, datos) select empresa_id, jsonb_build_object('hora_checkin', '15:00', 'formato_factura', ${sql.json(f as never)}::jsonb) from hot.reservas where id = ${R4} on conflict (empresa_id) do update set datos = excluded.datos`;
  await sql`update hot.config set datos = datos - 'formato_factura'`;
  const siempre = await baja("carta");
  await fijar({ carta: "C", ticket: "3", color: "#1E7F4F", papel: "mediacarta", envio: "ticket" });
  const banda = await baja("carta"), media = await baja("mediacarta"), ticket = await baja("ticket");
  assert(banda !== siempre && banda.includes("PRUEBAS"), "la carta cambia de estilo y conserva el rótulo de PRUEBAS");
  assert(media.startsWith("%PDF") && media.includes("PRUEBAS") && media !== banda, "media carta");
  let r = await llamar("dueno@t.co", { accion: "whatsapp", reserva: R4, parte: 4, telefono: "40112233" }, DW);
  assertEquals(r.status, 200, JSON.stringify(r.json)); assertEquals(hoja(pdfs[0]), hoja(ticket), "por WhatsApp va el ticket que eligió la empresa"); assert(hoja(ticket) !== hoja(banda));
  await fijar({ carta: "C", envio: "carta" });
  r = await llamar("dueno@t.co", { accion: "whatsapp", reserva: R4, parte: 4, telefono: "40112233" }, DW);
  assertEquals([r.status, hoja(pdfs[1])], [200, hoja(banda)], "o la carta");
  await fijar("dañado"); assertEquals((await baja("carta")).length, siempre.length, "un formato dañado no impide la factura");
  await sql`update hot.config set datos = datos - 'formato_factura'`; assertEquals((await baja("carta")).length, siempre.length, "sin formato, la de siempre");
});
const LOGO_PRUEBA = "/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAUACgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAQG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AngEzZgAAAAAAAAAP/9k=";   // JPEG rojo de 40×20
Deno.test("v729 · logotipo subido por la empresa: sale en carta, media carta y ticket en vez del fijo; «sin logotipo» lo quita y uno dañado no impide la factura", async () => {
  const R4 = reservas[3]; const jpeg = LOGO_PRUEBA;
  const baja = async (tipo: string) => { const r = await llamar("recep@t.co", { accion: "descargar", reserva: R4, parte: 1, tipo }); assertEquals(r.status, 200, JSON.stringify(r.json)); return atob(r.json.base64); };
  const fijar = (x: unknown) => sql`insert into hot.config (empresa_id, datos) select empresa_id, ${sql.json(x as never)}::jsonb from hot.reservas where id = ${R4} on conflict (empresa_id) do update set datos = excluded.datos`;
  await fijar({}); const antes = await baja("carta"); assert(!antes.includes(atob(jpeg)), "sin subir nada, el logo de siempre");
  await fijar({ logo_factura: { jpeg, w: 999, h: 1 } });
  assert((await baja("carta")).includes(atob(jpeg)), "sale el logo subido aunque no haya elegido estilo"); assert(/Width 40 \/Height 20/.test(await baja("carta")), "con las medidas reales del archivo, no las declaradas");
  for (const carta of ["A", "C", "D", "H", "K"]) { await fijar({ formato_factura: { carta, ticket: "2" }, logo_factura: { jpeg } }); for (const t of ["carta", "mediacarta", "ticket", "ticket58"]) assert((await baja(t)).includes(atob(jpeg)), `logo en ${t} estilo ${carta}`); }
  await fijar({ formato_factura: { sinLogo: true }, logo_factura: { jpeg } }); assert(!(await baja("carta")).includes(atob(jpeg)), "«no poner el logotipo» manda");
  for (const malo of [{ jpeg: "/9j/%%%" }, { jpeg: "iVBORw0KGgo=" }, { jpeg: "/9j/" + "A".repeat(200_001) }, "x", { jpeg: 5 }]) { await fijar({ logo_factura: malo }); assertEquals((await baja("carta")).length, antes.length, "uno dañado se ignora"); }
  // logotipo de Villa Huehuet: solo esa empresa, sin tocar otros ajustes y sin pisar uno ya subido
  const villa = await Deno.readTextFile(new URL("../../supabase/auto/hotel_logo_villa_huehuet.sql", import.meta.url)), logoGuardado = async () => (await sql`select datos->'logo_factura'->>'jpeg' as j, datos->>'hora_checkin' as h, datos->'formato_factura'->>'carta' as f from hot.config where empresa_id = (select empresa_id from hot.reservas where id = ${R4})`)[0];
  await fijar({ hora_checkin: "15:00" }); await sql.unsafe(villa); { const o = await logoGuardado(); assertEquals([o.j, o.f], [null, null], "otro hotel no cambia"); }
  await sql.begin(async (tx) => { const [h] = await tx`select h.id, h.nombre from hot.hoteles h join hot.reservas r on r.hotel_id = h.id where r.id = ${R4}`; await tx`alter table hot.hoteles disable trigger user`; await tx`update hot.hoteles set nombre = 'Hotel Villa Huehuet' where id = ${h.id}`; await tx.unsafe(villa); await tx.unsafe(villa); await tx`update hot.hoteles set nombre = ${h.nombre} where id = ${h.id}`; await tx`alter table hot.hoteles enable trigger user`; });
  const g = await logoGuardado(); assert(g.j.length > 10000 && g.h === "15:00" && g.f === "H", "Villa Huehuet queda con su logo y sus ajustes"); assert((await baja("carta")).includes(atob(g.j)), "y sale en su factura");
  const dir = Deno.env.get("MUESTRAS"); if (dir) for (const [n, f] of [["siempre", null], ["H", { carta: "H" }], ["C", { carta: "C", color: "#1D1D1F" }]] as const) { await fijar({ logo_factura: { jpeg: g.j }, ...(f ? { formato_factura: f } : {}) }); for (const t of ["carta", "ticket"]) await Deno.writeFile(`${dir}/${n}-${t}.pdf`, Uint8Array.from(await baja(t), (c) => c.charCodeAt(0))); }
  await fijar({ logo_factura: { jpeg } }); 
  await fijar({});
});
Deno.test("v661 · no show: la noche retenida del anticipo se factura como hospedaje; una cancelada no se factura", async () => {
  const rec = { tipoId: "CF" };
  const [ns] = await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`;
    const r = await tx`insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje, estado) select empresa_id, hotel_id, huesped_id, habitacion_id, current_date + 90, current_date + 92, 1, 1440, 'confirmada' from hot.reservas where id = ${R1} returning id::int`;
    await tx`insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto, concepto) select empresa_id, hotel_id, (select id from hot.cajas where cerrada_en is null limit 1), id, 'anticipo', 'Efectivo', 600, 'Anticipo' from hot.reservas where id = ${r[0].id}`;
    // como la pantalla: se retiene 1 noche (Q480) como hospedaje, la reserva queda de 1 noche y se devuelve lo demás (Q120) en efectivo
    await tx`update hot.reservas set estado = 'no_show', motivo = 'No se presentó (no show) · se retiene 1 noche', ultima_noche = primera_noche, total_hospedaje = 480 where id = ${r[0].id}`;
    await tx`insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto, concepto) select empresa_id, hotel_id, (select id from hot.cajas where cerrada_en is null limit 1), id, 'devolucion', 'Efectivo', 120, 'Devolución de anticipo' from hot.reservas where id = ${r[0].id}`;
    return r; });
  let r = await llamar("caja@t.co", { accion: "emitir", reserva: ns.id, receptor: rec, todoPagado: true, concepto: "Hospedaje 1 noche (no se presentó)", confirmacion: "CERTIFICAR-TEST" });
  assertEquals([r.status, r.json.operacion?.estado, r.json.documento?.total], [200, "certificada", "480.00"], JSON.stringify(r.json));
  const [cn] = await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`;
    return await tx`insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje, estado, motivo) select empresa_id, hotel_id, huesped_id, habitacion_id, current_date + 95, current_date + 95, 1, 480, 'cancelada', 'Cancelada por el huésped' from hot.reservas where id = ${R1} returning id::int`; });
  r = await llamar("caja@t.co", { accion: "emitir", reserva: cn.id, receptor: rec, todoPagado: true, confirmacion: "CERTIFICAR-TEST" });
  assertEquals(r.status, 409, "una reservación cancelada no se factura");
});
// ---------- v731 · TURISMO HOSPEDAJE en el hospedaje (Carlos, 29-dic-2026: «para que se vea real la prueba»)
const estadia = async (dia: number, noches: number, total: number, consumos: [string, number][], pagado: number) => {
  let id = 0;
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`;
    id = (await tx`insert into hot.reservas (empresa_id, hotel_id, huesped_id, habitacion_id, primera_noche, ultima_noche, adultos, total_hospedaje, estado) select empresa_id, hotel_id, huesped_id, habitacion_id, current_date + ${dia}::int, current_date + ${dia + noches - 1}::int, 1, ${total}, 'confirmada' from hot.reservas where id = ${R1} returning id::int`)[0].id;
  });
  await sql.begin(async (tx) => { await tx`alter table hot.reservas disable trigger user`; await tx`update hot.reservas set estado = 'en_casa' where id = ${id}`; await tx`alter table hot.reservas enable trigger user`; });
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`;
    for (const [c, m] of consumos) await tx`insert into hot.consumos (empresa_id, reserva_id, concepto, monto) select empresa_id, id, ${c}, ${m} from hot.reservas where id = ${id}`;
    if (pagado) await tx`insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto, concepto) select empresa_id, hotel_id, (select id from hot.cajas where cerrada_en is null limit 1), id, 'pago', 'Efectivo', ${pagado}, 'Pago' from hot.reservas where id = ${id}`; });
  return id;
};
const emitirT = (id: number, x: Record<string, unknown> = {}) => llamar("dueno@t.co", { accion: "emitir", reserva: id, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST", ...x });
const taxes = (i: number) => sim.ultimo.Items[i].Taxes.Tax.map((x: any) => `${x.Code}|${x.Description}|${x.TaxableAmount}|${x.Amount}`);
const textoPdf = async (id: number, tipo: string, parte = 1) => atob((await llamar("dueno@t.co", { accion: "descargar", reserva: id, parte, tipo })).json.base64);
T("v731 · hospedaje con IVA y turismo: mismas cifras que una factura real de Q500, total exacto y consumos solo con IVA", async () => {
  const id = await estadia(200, 2, 500, [["Restaurante", 112]], 612);
  const r = await emitirT(id); assertEquals([r.status, r.json.operacion?.estado, r.json.documento?.total], [200, "certificada", "612.00"], JSON.stringify(r.json));
  const [a, b] = sim.ultimo.Items;
  assertEquals([a.Qty, a.Price, a.Totals.TotalItem], ["1.000000", "459.016393", "500.000000"]);
  assertEquals(taxes(0), ["1|IVA|409.836065|49.180328", "1|TURISMO HOSPEDAJE|409.836065|40.983607"]);
  assertEquals([b.Price, b.Totals.TotalItem, ...taxes(1)], ["112.000000", "112.000000", "1|IVA|100.000000|12.000000"], "el consumo no lleva turismo");
  assertEquals(sim.ultimo.Totals, { TotalTaxes: { TotalTax: [{ Description: "IVA", Amount: "61.180328" }, { Description: "TURISMO HOSPEDAJE", Amount: "40.983607" }] }, GrandTotal: { InvoiceTotal: "612.000000" } });
  for (const t of ["carta", "ticket", "ticket58"]) { const p = await textoPdf(id, t); for (const x of ["459.02", "500.00", "61.18", "40.98", "612.00", "509.84"]) assert(p.includes(x), `${t}: falta ${x}`); assert(/Turismo hospedaje/i.test(p), t); }
  const dir = Deno.env.get("MUESTRAS");
  if (dir) {
    const jpeg = (await Deno.readTextFile(new URL("../../supabase/auto/hotel_logo_villa_huehuet.sql", import.meta.url))).match(/\/9j\/[A-Za-z0-9+/=]+/)![0];
    for (const [n, x] of [["simple", {}], ["H", { logo_factura: { jpeg }, formato_factura: { carta: "H", ticket: "1" } }]] as const) {
      await sql`insert into hot.config (empresa_id, datos) values (${e1}::uuid, ${sql.json(x as never)}::jsonb) on conflict (empresa_id) do update set datos = excluded.datos`;
      for (const t of ["carta", "mediacarta", "ticket"]) await Deno.writeFile(`${dir}/turismo-${n}-${t}.pdf`, Uint8Array.from(await textoPdf(id, t), (c) => c.charCodeAt(0)));
    }
    await sql`update hot.config set datos = '{}'::jsonb where empresa_id = ${e1}::uuid`;
  }
});
T("v731 · pagos por partes: el turismo cubre el hospedaje completo y nunca más que eso; los consumos van aparte", async () => {
  const id = await estadia(210, 2, 500, [["Lavandería", 100]], 250);
  let r = await emitirT(id, { todoPagado: true, concepto: "Hospedaje 1 noche" }); assertEquals(r.json.documento?.total, "250.00"); assertEquals([sim.ultimo.Items.length, taxes(0).length], [1, 2]);
  r = await emitirT(id); assertEquals([r.json.operacion?.estado, r.json.documento?.total], ["certificada", "350.00"], JSON.stringify(r.json));
  assertEquals(sim.ultimo.Items.map((i: any) => [i.Description.split(" · ")[0], i.Totals.TotalItem, i.Taxes.Tax.length]), [["Hospedaje pendiente", "250.000000", 2], ["Consumos de la estadía", "100.000000", 1]]);
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`; await tx`insert into hot.consumos (empresa_id, reserva_id, concepto, monto) select empresa_id, id, 'Bar', 50 from hot.reservas where id = ${id}`; });
  r = await emitirT(id); assertEquals([r.json.documento?.total, taxes(0).length], ["50.00", 1], "ya facturado el hospedaje, lo demás no lleva turismo");
});
T("v731 · revisar y certificar (dos pasos) acepta la marca de turismo; con turismo 0 % el envío es el de siempre", async () => {
  let id = await estadia(220, 1, 366, [], 0);
  const p = await llamar("dueno@t.co", { accion: "preparar", reserva: id, receptor: { tipoId: "CF" } }); const o = p.json.preparacion;
  const c = await llamar("dueno@t.co", { accion: "certificar", reserva: id, operacionId: o.operacionId, referencia: o.referencia, huellaEmisor: o.huellaEmisor, confirmacion: "CERTIFICAR-TEST" });
  assertEquals([c.status, c.json.operacion?.estado], [200, "certificada"], JSON.stringify(c.json)); assertEquals(taxes(0), ["1|IVA|300.000000|36.000000", "1|TURISMO HOSPEDAJE|300.000000|30.000000"]);
  await sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`; await tx`insert into hot.politicas (empresa_id, hotel_id, turismo) select empresa_id, id, 0 from hot.hoteles where id = ${H1} on conflict (hotel_id) do update set turismo = 0`; });
  id = await estadia(230, 1, 480, [], 0); await emitirT(id);
  assertEquals([sim.ultimo.Items[0].Price, ...taxes(0)], ["480.000000", "1|IVA|428.571429|51.428571"]); assertEquals(sim.ultimo.Totals.TotalTaxes.TotalTax.length, 1); assert(!/Turismo/i.test(await textoPdf(id, "carta")));
  await sql`update hot.politicas set turismo = 10 where hotel_id = ${H1}`;
});
T("v731 · si el certificador rechaza el turismo: un solo intento más, solo con IVA, con aviso; y en dos pasos se vuelve a revisar", async () => {
  sim.rechazaTurismo = true; let n = sim.nuc;
  try {
    let id = await estadia(240, 1, 500, [], 0); const r = await emitirT(id);
    assertEquals([r.json.operacion?.estado, r.json.documento?.total, sim.nuc - n, taxes(0).length], ["certificada", "500.00", 2, 1], JSON.stringify(r.json));
    assert(/solo con IVA.*Impuesto no permitido/.test(r.json.avisoTurismo)); assert(!/Turismo/i.test(await textoPdf(id, "carta")), "lo impreso es lo certificado");
    assertEquals((await sql`select detalle->>'soloIva' as s from hot.fel_bitacora where evento = 'hotel.turismo_rechazado'`).map((x) => x.s), ["true"]);
    id = await estadia(250, 1, 500, [], 0); const dos = async () => { const p = (await llamar("dueno@t.co", { accion: "preparar", reserva: id, receptor: { tipoId: "CF" } })).json.preparacion; return await llamar("dueno@t.co", { accion: "certificar", reserva: id, operacionId: p.operacionId, referencia: p.referencia, huellaEmisor: p.huellaEmisor, confirmacion: "CERTIFICAR-TEST" }); };
    assertEquals((await dos()).json.operacion?.estado, "rechazada"); assertEquals((await dos()).json.operacion?.estado, "certificada");
    // caído (resultado incierto): nunca se reenvía
    id = await estadia(260, 1, 500, [], 0); sim.rechazaTurismo = false; sim.caido = true; n = sim.nuc; const x = await emitirT(id); assertEquals([x.json.operacion?.estado, sim.nuc - n], ["desconocida", 1]);
  } finally { sim.rechazaTurismo = false; sim.caido = false; }
});
T("la bitácora queda escrita y ninguna respuesta ni registro contiene la contraseña", async () => {
  const n = await sql`select count(*)::int as n, bool_or(detalle::text like ${"%" + CLAVE + "%"}) as fuga from hot.fel_bitacora`;
  assert(n[0].n >= 6); assertEquals(n[0].fuga, false); assert(!todas.includes(CLAVE));
  const ops = await sql`select estado, count(*)::int n from hot.fel_operaciones group by 1 order by 1`;
  assertEquals(ops.filter((o) => o.estado === "certificada").reduce((a, o) => a + o.n, 0), 16);   // 8 de v731 (turismo) + 3 de las reservas de una factura + 3 de la estadía que paga por noches (H20) + 1 del no show (v661) + 1 con WhatsApp (v640)
  await sql.end();
});

