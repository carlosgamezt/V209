// deno-lint-ignore-file no-explicit-any
// Pruebas de la función stg-fel (supabase/functions/stg-fel) contra PostgreSQL REAL (CORE + PI00 + PI01 + S01) y un Digifact TEST y WhatsApp SIMULADOS. Lo arranca test_felstg_fel.sh.
import postgres from "npm:postgres@3.4.5";
import { assert, assertEquals } from "jsr:@std/assert@1";
import { manejar, lineasDe, type CtxEmpresa, type Deps } from "../../supabase/functions/stg-fel/handler.ts";
import { canalDesdeEntorno } from "../../supabase/functions/stg-fel/entorno.ts";
import { whatsappDesdeEntorno, type EnvioWa } from "../../supabase/functions/stg-fel/whatsapp.ts";
import { huellaEmisor, type DatosEmisor } from "../../supabase/functions/hotel-fel/_fel/datos_emisor.ts";

const sql = postgres(Deno.env.get("PIS_FEL_PG")!, { max: 4, prepare: false, onnotice: () => {} });
const CLAVE = "clave-secreta-de-prueba-123", TOKEN_WA = "EAAG" + "x".repeat(60);
const EMISOR: DatosEmisor = { nit: "5888492", nombre: "EMISOR DE PRUEBA", nombreComercial: "EL PUNTO PR", afiliacionIva: "GEN", codigoEstablecimiento: "1", correo: "",
  direccion: { direccion: "4 AVENIDA 15-70 ZONA 10", codigoPostal: "01010", municipio: "Guatemala", departamento: "Guatemala", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };
const HUELLA = await huellaEmisor(EMISOR);
const ids = Object.fromEntries((await sql`select clave, id from t.pis_ids`).map((r) => [r.clave, String(r.id)]));

const sim = { nuc: 0, formato: "", caido: false };
const b64 = (s: string) => btoa(s);
const fetchFalso: typeof fetch = async (input, init) => {
  const u = new URL(String(input)); const body = init?.body ? String(init.body) : "";
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (u.pathname.endsWith("/login/get_token")) { const j = JSON.parse(body); if (j.Password !== CLAVE) return json({ message: "no" }, 401); return json({ token: "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.firma" }); }
  if (u.pathname.endsWith("/v2/transform/nuc_json")) {
    sim.nuc++; sim.formato = u.searchParams.get("FORMAT") ?? "";
    if (sim.caido) return new Response("caído", { status: 503 });
    return json({ code: 1, message: "OK", authNumber: crypto.randomUUID().toUpperCase(), batch: "A1B2C3D4", serial: String(1000 + sim.nuc), enrolledTimeStamp: "2026-12-10T10:00:00", responseData1: b64(`<?xml version="1.0"?><dte/>`) });
  }
  if (u.pathname.endsWith("/Shared")) {
    const d1 = u.searchParams.get("DATA1"), d2 = u.searchParams.get("DATA2") ?? "";
    if (d1 === "SHARED_GETINFOCUI") return json({ RESPONSE: [{ CUI: d2.split("|")[1], NOMBRE: "JUAN PEREZ DE PRUEBA" }] });
    if (d1 === "SHARED_GETINFONITcom") return json({ RESPONSE: [{ NIT: d2.split("|")[1], NOMBRE: "CLIENTE DE PRUEBA, S.A." }] });
    if (d1 === "SHARED_GETREPORTDAILYACUSES") return json({ REQUEST_DATA: [{ Respuesta: "0" }], RESPONSE: [] });
  }
  return json({ message: "ruta no simulada" }, 404);
};
const ENT: Record<string, string> = { DIGIFACT_TEST_USERNAME: "USUARIO", DIGIFACT_TEST_PASSWORD: CLAVE, DIGIFACT_TEST_NIT: "000005888492", FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(EMISOR), FEL_DIGIFACT_TEST_HUELLA: HUELLA };
const enviados: EnvioWa[] = [];
let waResp: { estado: "aceptado"; mensajeId: string } | { estado: "rechazado" | "fallido"; codigo: string } = { estado: "aceptado", mensajeId: "wamid.PRUEBA" };
function deps(ent = ENT): Deps {
  const canal = canalDesdeEntorno((k) => ent[k], fetchFalso);
  return {
    async contextoEmpresa(jwt, emp) { return await sql.begin(async (tx) => { await tx`select t.como(${jwt})`; return (await tx`select pis.fel_contexto_empresa(${emp}::uuid) as c`)[0].c as CtxEmpresa; }) as unknown as CtxEmpresa; },
    filas: (q, p) => sql.unsafe(q, (p ?? []) as never[]) as never,
    canal: () => canal,
    whatsapp: () => ({ async enviar(m) { enviados.push(m); return waResp; } }),
  };
}
const D = deps();
let todas = "";
const llamar = async (quien: string, cuerpo: Record<string, unknown>, d = D) => { const r = await manejar("Bearer " + quien, JSON.stringify(cuerpo), d) as { status: number; json: any }; todas += JSON.stringify(r); return r; };
const T = (name: string, fn: () => Promise<void>) => Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });
const C = "CERTIFICAR-TEST";
const LIN = [{ descripcion: "Tubo PVC 1/2\" x 6 m", cantidad: "4", precio: "28.50", descuento: "2.28" }, { descripcion: "Codo PVC 1/2\"", cantidad: "10", precio: "3.25", descuento: "0" }];
const REC = { tipoId: "NIT", id: "2931045-K", nombre: "Ferretería El Remate" };

T("estado: habilitado con WhatsApp; otra empresa no habilitada; bodega y sin sesión no", async () => {
  let r = await llamar("vende@t.co", { accion: "estado", empresa: ids.e1 });
  assertEquals([r.status, r.json.habilitado, r.json.whatsapp, r.json.ambiente], [200, true, true, "test"], JSON.stringify(r.json));
  r = await llamar("otro@t.co", { accion: "estado", empresa: ids.e2 }); assertEquals([r.status, r.json.habilitado], [200, false]);
  assertEquals((await llamar("otro@t.co", { accion: "emitir", empresa: ids.e2, ref: "ref-otro-0001", receptor: REC, lineas: LIN, confirmacion: C })).status, 409);
  assertEquals((await llamar("bodega@t.co", { accion: "estado", empresa: ids.e1 })).status, 403);
  assertEquals((await llamar("otro@t.co", { accion: "estado", empresa: ids.e1 })).status, 403, "no cobra en la empresa de otro");
  assertEquals((await manejar(null, "{}", D)).status, 401);
  assertEquals((await llamar("vende@t.co", { accion: "nit", empresa: ids.e1 })).status, 400);
  assertEquals((await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "x" })).status, 400, "ref inválida");
});
T("interruptores de apagado", async () => {
  const r = await llamar("vende@t.co", { accion: "estado", empresa: ids.e1 }, deps({ ...ENT, STG_FEL_TEST: "apagado" }));
  assertEquals(r.json.habilitado, false); assert(/FEL STG/.test(r.json.motivo));
  assert("motivo" in whatsappDesdeEntorno((k) => ({ STG_WHATSAPP: "apagado", FEL_WHATSAPP: "habilitado" } as any)[k]));
});
T("líneas: cantidad 0, descuento mayor y total grande se rechazan; total exacto", async () => {
  assertEquals(lineasDe(LIN).total, "144.22");
  for (const mal of [[], [{ descripcion: "X item", cantidad: "0", precio: "5" }], [{ descripcion: "X item", cantidad: "1", precio: "5", descuento: "6" }], [{ descripcion: "X item", cantidad: "1", precio: "900000" }], [{ descripcion: "", cantidad: "1", precio: "5" }]]) {
    const r = await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-mal-00001", receptor: REC, lineas: mal, confirmacion: C });
    assertEquals(r.status, 400, JSON.stringify(mal) + JSON.stringify(r.json));
  }
  const cf = await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-cf-grande1", receptor: { tipoId: "CF" }, lineas: [{ descripcion: "Bomba", cantidad: "1", precio: "2500" }], confirmacion: C });
  assertEquals(cf.status, 400); assert(/2,500/.test(cf.json.error)); assertEquals(sim.nuc, 0);
});
T("emitir: confirmación, UN envío; repetir la misma ref no reenvía; NIT con guion", async () => {
  assertEquals((await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-fac-00001", receptor: REC, lineas: LIN })).status, 400); assertEquals(sim.nuc, 0);
  const c = await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-fac-00001", receptor: REC, lineas: LIN, confirmacion: C });
  assertEquals([c.status, c.json.operacion, sim.nuc], [200, "certificada", 1], JSON.stringify(c.json));
  assertEquals([c.json.documento.estadoFiscal, c.json.documento.serie, c.json.documento.total, c.json.documento.receptor.id], ["certificado", "A1B2C3D4", "144.22", "2931045K"]);
  const otra = await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-fac-00001", receptor: { tipoId: "CF" }, lineas: LIN, confirmacion: C });
  assertEquals([otra.status, otra.json.yaEstaba, sim.nuc], [200, true, 1], "un documento, una factura");
  const cf = await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-fac-00002", receptor: { tipoId: "CF", nombre: "Juan Pérez" }, lineas: LIN, confirmacion: C });
  assertEquals([cf.status, cf.json.documento?.receptor?.nombre], [200, "Juan Pérez"]);
  const dpi = await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-fac-00003", receptor: { tipoId: "CUI", id: "1234 56789 0101", nombre: "JUAN PEREZ" }, lineas: LIN, confirmacion: C });
  assertEquals([dpi.status, dpi.json.documento?.receptor?.tipoId], [200, "CUI"], JSON.stringify(dpi.json));
  assertEquals((await sql`select count(*)::int n from pis.fel_documentos`)[0].n, 0, "nada se escribe en Pisos");
  const fuga = await sql.begin(async (tx) => { await tx`select t.como('vende@t.co')`; await tx`select count(*) from felstg.fel_documentos`; return "leyó"; }).catch(() => "denegado");
  assertEquals(fuga, "denegado", "el cliente no lee felstg");
});
T("descargar: PDF de PRUEBAS; otra empresa no lo ve; sin factura no hay PDF", async () => {
  for (const tipo of ["ticket", "carta"]) {
    const r = await llamar("dueno@t.co", { accion: "descargar", empresa: ids.e1, ref: "ref-fac-00001", tipo });
    assertEquals(r.status, 200, JSON.stringify(r.json)); const txt = atob(r.json.base64); assert(txt.startsWith("%PDF") && txt.includes("PRUEBAS") && txt.includes("A1B2C3D4"), tipo);
  }
  assertEquals((await llamar("dueno@t.co", { accion: "descargar", empresa: ids.e1, ref: "ref-no-existe1" })).status, 409);
  assertEquals((await llamar("otro@t.co", { accion: "descargar", empresa: ids.e2, ref: "ref-fac-00001" })).status, 409, "la ref es por empresa");
});
T("WhatsApp: PDF y 5 datos; tope por minuto; tope de 5 por número por factura", async () => {
  assertEquals((await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-no-existe1", telefono: "55551234" })).status, 409);
  assertEquals((await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "123" })).status, 400);
  const r = await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "5555 1234" });
  assertEquals([r.status, r.json.enviado, r.json.envios, r.json.telefono], [200, true, 1, "…1234"], JSON.stringify(r.json));
  const m = enviados.at(-1)!; assertEquals(m.telefono, "50255551234"); assert(m.pdf.nombre.startsWith("FACTURA-PRUEBAS-A1B2C3D4-"));
  assertEquals([m.parametros.length, m.parametros[0], m.parametros[2], m.parametros[4]], [5, "Ferretería El Remate", "A1B2C3D4", "Q144.22"]);
  await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55551234" }); await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55551234" });
  const t = await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55551234" }); assertEquals(t.status, 429); assert(/minuto/.test(t.json.error));
  await sql`update felstg.fel_envios set creado_en = creado_en - interval '2 minutes'`.catch(() => {});
});
T("tope de 5 envíos aceptados al mismo número", async () => {
  // los registros son de solo inserción: se agregan 2 aceptados antiguos para llegar a 5
  await sql`alter table felstg.fel_envios disable trigger fel_envios_solo_insercion`; await sql`update felstg.fel_envios set creado_en = now() - interval '5 minutes'`; await sql`alter table felstg.fel_envios enable trigger fel_envios_solo_insercion`;
  const r4 = await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55551234" });
  const r5 = await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55551234" });
  assertEquals([r4.json.envios, r5.json.envios], [4, 5], JSON.stringify([r4.json, r5.json]));
  const r6 = await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55551234" });
  assertEquals(r6.status, 429); assert(/5 envíos/.test(r6.json.error));
  const otro = await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55559876" });
  assertEquals([otro.status, otro.json.envios], [200, 1], "el tope es por número: otro número sí se envía");
  waResp = { estado: "rechazado", codigo: "no_tiene_whatsapp" };
  await sql`alter table felstg.fel_envios disable trigger fel_envios_solo_insercion`; await sql`update felstg.fel_envios set creado_en = now() - interval '5 minutes'`; await sql`alter table felstg.fel_envios enable trigger fel_envios_solo_insercion`;
  const rech = await llamar("vende@t.co", { accion: "whatsapp", empresa: ids.e1, ref: "ref-fac-00001", telefono: "55550000" });
  assertEquals(rech.status, 502); assert(/no tiene WhatsApp/.test(rech.json.error)); waResp = { estado: "aceptado", mensajeId: "wamid.PRUEBA" };
});
T("Digifact sin respuesta: queda incierta y NO se reenvía", async () => {
  sim.caido = true; const n0 = sim.nuc;
  const c = await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-caido-0001", receptor: { tipoId: "CF" }, lineas: LIN, confirmacion: C });
  sim.caido = false; assertEquals(sim.nuc, n0 + 1); assertEquals(c.json.operacion, "desconocida", JSON.stringify(c.json));
  await llamar("vende@t.co", { accion: "emitir", empresa: ids.e1, ref: "ref-caido-0001", receptor: { tipoId: "CF" }, lineas: LIN, confirmacion: C });
  assertEquals(sim.nuc, n0 + 1, "con resultado incierto no se envía otra vez");
});
T("bitácora escrita, sin contraseña ni token en respuestas ni registros", async () => {
  const n = await sql`select count(*)::int as n, bool_or(detalle::text like ${"%" + CLAVE + "%"}) as fuga from felstg.fel_bitacora`;
  assert(n[0].n >= 3); assertEquals(n[0].fuga, false); assert(!todas.includes(CLAVE) && !todas.includes(TOKEN_WA));
  await sql.end();
});
