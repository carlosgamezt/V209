// deno-lint-ignore-file no-explicit-any
// v663 · factura programada (H26): correrProgramadas (función hotel-fel-programada) contra PostgreSQL REAL y un Digifact TEST SIMULADO. Lo arranca test_hotel_fel_programada.sh.
import postgres from "npm:postgres@3.4.5";
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type CtxHotel, type CtxBusqueda, type Deps } from "../../supabase/functions/hotel-fel/handler.ts";
import { correrProgramadas } from "../../supabase/functions/hotel-fel/programada.ts";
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
const sim = { nuc: 0, formato: "", getdoc: 0, login: 0, caido: false, certificados: new Map<string, { aut: string; serie: string; numero: string }>(), pendientes: new Map<string, { aut: string; serie: string; numero: string }>() };
const b64 = (s: string) => btoa(s);
const fetchFalso: typeof fetch = async (input, init) => {
  const u = new URL(String(input)); const body = init?.body ? String(init.body) : "";
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (u.pathname.endsWith("/login/get_token")) { sim.login++; const j = JSON.parse(body); if (j.Password !== CLAVE) return json({ message: "no" }, 401); return json({ token: "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.firma" }); }
  if (u.pathname.endsWith("/v2/transform/nuc_json")) {
    sim.nuc++; sim.formato = u.searchParams.get("FORMAT") ?? ""; const nuc = JSON.parse(body); const ref = String(JSON.stringify(nuc).match(/[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? "");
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

Deno.test("v663 · factura programada: certifica sola las pagadas con la hora pasada, envía WhatsApp, espera saldo y no repite", async () => {
  const [V1, V2, V3] = reservas;
  const enviados: string[] = [];
  const DW: Deps = { ...deps(), whatsapp: () => ({ async enviar(m: { telefono: string }) { enviados.push(m.telefono); return { estado: "aceptado" as const, mensajeId: "wamid.P" + enviados.length }; } }) };
  const est = async (v: number) => (await sql`select estado, error, resultado, intentos, programado_por::text from hot.fel_programadas where reserva_id = ${v}`)[0] as any;
  let r = await correrProgramadas(DW);
  assertEquals([r.tomadas, r.certificadas], [2, 2], "toma solo las 2 pagadas (la de saldo pendiente espera)");
  const a = await est(V1), b = await est(V2), c = await est(V3);
  assertEquals([a.estado, b.estado, c.estado], ["certificada", "certificada", "programada"]);
  assert(a.resultado.numero && a.resultado.serie, "guarda serie y número");
  assertEquals(enviados, ["50242265795"], "WhatsApp solo a quien tiene teléfono (+502 4226 5795)");
  assertEquals(a.resultado.whatsapp?.telefono, "+502 4226 5795");
  const doc = (await sql`select receptor, estado_fiscal, total::text from hot.fel_documentos where reserva_id = ${V1}`)[0] as any;
  assertEquals([doc.receptor.tipoId, doc.receptor.id, doc.receptor.nombre, doc.estado_fiscal, doc.total], ["NIT", "45123871", "CLIENTE DE PRUEBA, S.A.", "certificado", "480.00"]);
  const env = (await sql`select automatico, actor_id::text from hot.fel_envios where reserva_id = ${V1}`)[0] as any;
  assertEquals(env.automatico, true);
  assertEquals(env.actor_id, "00000000-0000-0000-0000-0000000000b1", "recepción no cobra: certifica a nombre de quien encendió la opción");
  // segunda vuelta: nada que hacer (no se repite)
  r = await correrProgramadas(DW); assertEquals(r.tomadas, 0, "no vuelve a certificar");
  assertEquals((await sql`select count(*)::int as n from hot.fel_documentos where reserva_id in (${V1}, ${V2})`)[0].n, 2, "una sola factura por estadía");
  // paga la tercera: se certifica en la siguiente vuelta; Digifact caído ⇒ reintento en 5 min, no revisar
  await sql.begin(async (tx) => { await tx`select t.como('caja@t.co')`; await tx`insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto) select r.empresa_id, r.hotel_id, (select id from hot.cajas limit 1), r.id, 'pago', 'Efectivo', 480 from hot.reservas r where r.id = ${V3}`; });
  // ya facturada a mano antes de la hora: la programada no duplica
  await sql`update hot.fel_programadas set estado = 'programada', cuando = now() - interval '1 minute' where reserva_id = ${V1}`;
  r = await correrProgramadas(DW);
  assertEquals((await est(V1)).estado, "ya_facturada", "si ya se facturó (a mano), no se duplica");
  assertEquals((await est(V3)).estado, "certificada", "la que esperaba saldo se certifica al quedar pagada");
  assertEquals((await sql`select count(*)::int as n from hot.fel_documentos where reserva_id = ${V1}`)[0].n, 1);
});
Deno.test("v663 · factura programada: NIT inválido queda «revisar» con el motivo; nadie con caja.cobrar ⇒ revisar", async () => {
  const V2 = reservas[1];
  await sql`update hot.huespedes set nit = 'ABC', nit_nombre = 'EMPRESA X' where id = (select huesped_id from hot.reservas where id = ${V2})`;
  await sql.begin(async (tx) => { await tx`select t.como('caja@t.co')`; await tx`insert into hot.consumos (empresa_id, reserva_id, concepto, monto) select empresa_id, id, 'Minibar', 30 from hot.reservas where id = ${V2}`; await tx`insert into hot.movimientos (empresa_id, hotel_id, caja_id, reserva_id, tipo, metodo, monto) select r.empresa_id, r.hotel_id, (select id from hot.cajas limit 1), r.id, 'pago', 'Efectivo', 30 from hot.reservas r where r.id = ${V2}`; });
  await sql`update hot.fel_programadas set estado = 'programada', cuando = now() - interval '1 minute' where reserva_id = ${V2}`;
  await correrProgramadas(deps());
  const p = (await sql`select estado, error from hot.fel_programadas where reserva_id = ${V2}`)[0] as any;
  assertEquals(p.estado, "revisar"); assert(/NIT/.test(p.error), "explica el motivo: " + p.error);
  await sql`update hot.huespedes set nit = null where id = (select huesped_id from hot.reservas where id = ${V2})`;
  await sql`update hot.politicas set fac_prog_por = null`; await sql`update hot.fel_programadas set estado = 'programada', programado_por = '00000000-0000-0000-0000-0000000000b2' where reserva_id = ${V2}`;
  await correrProgramadas(deps());
  const q = (await sql`select estado, error from hot.fel_programadas where reserva_id = ${V2}`)[0] as any;
  assertEquals(q.estado, "revisar"); assert(/permiso de cobrar/.test(q.error), q.error);
  await sql.end();
});
