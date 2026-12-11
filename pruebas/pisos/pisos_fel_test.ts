// deno-lint-ignore-file no-explicit-any
// Pruebas de la función pisos-fel (supabase/functions/pisos-fel) contra PostgreSQL REAL (CORE + PI00 + PI01) y un Digifact TEST y WhatsApp SIMULADOS. Lo arranca test_pisos_fel.sh.
import postgres from "npm:postgres@3.4.5";
import { assert, assertEquals } from "jsr:@std/assert@1";
import { manejar, telefonoE164, type CtxVenta, type CtxEmpresa, type Deps } from "../../supabase/functions/pisos-fel/handler.ts";
import { canalDesdeEntorno } from "../../supabase/functions/pisos-fel/entorno.ts";
import { whatsappDesdeEntorno, type EnvioWa } from "../../supabase/functions/pisos-fel/whatsapp.ts";
import { huellaEmisor, type DatosEmisor } from "../../supabase/functions/hotel-fel/_fel/datos_emisor.ts";

const sql = postgres(Deno.env.get("PIS_FEL_PG")!, { max: 4, prepare: false, onnotice: () => {} });
const CLAVE = "clave-secreta-de-prueba-123", TOKEN_WA = "EAAG" + "x".repeat(60);
const EMISOR: DatosEmisor = { nit: "5888492", nombre: "EMISOR DE PRUEBA", nombreComercial: "EL PUNTO PR", afiliacionIva: "GEN", codigoEstablecimiento: "1", correo: "",
  direccion: { direccion: "4 AVENIDA 15-70 ZONA 10", codigoPostal: "01010", municipio: "Guatemala", departamento: "Guatemala", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };
const HUELLA = await huellaEmisor(EMISOR);
const ids = Object.fromEntries((await sql`select clave, id from t.pis_ids`).map((r) => [r.clave, String(r.id)]));
const [V1, V2, V3, V4, V5] = [Number(ids.v1), Number(ids.v2), Number(ids.v3), Number(ids.v4), Number(ids.v5)];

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
    async contexto(jwt, venta) { return await sql.begin(async (tx) => { await tx`select t.como(${jwt})`; return (await tx`select pis.fel_contexto(${venta}) as c`)[0].c as CtxVenta; }) as unknown as CtxVenta; },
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

T("estado: empresa habilitada; la venta trae piso y accesorio con el descuento general en cada línea y cuadra con el total", async () => {
  let r = await llamar("vende@t.co", { accion: "estado", empresa: ids.e1 });
  assertEquals([r.status, r.json.habilitado, r.json.whatsapp, r.json.puedeCertificar], [200, true, true, true], JSON.stringify(r.json));
  r = await llamar("vende@t.co", { accion: "estado", venta: V1 });
  assertEquals(r.status, 200, JSON.stringify(r.json)); assertEquals(r.json.documento, null);
  const v = (await sql`select total::text, descuento::text from pis.ventas where id = ${V1}`)[0];
  const l = (await sql`select nombre, unidades, precio::text, descuento::text from pis.venta_lineas where venta_id = ${V1} order by id`);
  assertEquals(r.json.lineas.map((x: any) => `${x.tipo}:${x.descripcion}×${x.cantidad}@${x.precioUnitario}-${x.descuento}`).join("|"), l.map((x) => `Bien:${x.nombre}×${x.unidades}@${x.precio}-${x.descuento}`).join("|"));
  assertEquals(r.json.lineas.length, 2); assert(Number(v.descuento) > 0, "hubo descuento general");
  const suma = r.json.lineas.reduce((a: number, x: any) => a + Number(x.cantidad) * Number(x.precioUnitario) - Number(x.descuento), 0);
  assertEquals(suma.toFixed(2), v.total); assertEquals(Number(r.json.total).toFixed(2), v.total);
});
T("otra empresa no habilitada, roles y venta con recibo: sin factura", async () => {
  const r = await llamar("otro@t.co", { accion: "estado", empresa: ids.e2 });
  assertEquals([r.status, r.json.habilitado], [200, false]);
  assertEquals((await llamar("otro@t.co", { accion: "nit", empresa: ids.e2, nit: "1234567" })).status, 409);
  assertEquals((await manejar(null, "{}", D)).status, 401);
  assert([403, 404].includes((await llamar("bodega@t.co", { accion: "estado", venta: V1 })).status), "bodega no ve la facturación");
  assertEquals((await llamar("bodega@t.co", { accion: "nit", empresa: ids.e1, nit: "1234567" })).status, 403);
  assertEquals((await llamar("otro@t.co", { accion: "estado", venta: V1 })).status, 404, "una venta de otra empresa no existe para él (RLS)");
  const rec = await llamar("vende@t.co", { accion: "emitir", venta: V5, receptor: { tipoId: "CF" }, confirmacion: C });
  assertEquals(rec.status, 403, JSON.stringify(rec.json)); assert(/con factura/.test(rec.json.error));
  assertEquals((await llamar("vende@t.co", { accion: "borrar", venta: V1 })).status, 400);
});
T("interruptor de apagado y huella: no habilitado con motivo", async () => {
  let r = await llamar("vende@t.co", { accion: "estado", empresa: ids.e1 }, deps({ ...ENT, PISOS_FEL_TEST: "apagado" }));
  assertEquals(r.json.habilitado, false); assert(/apagada/.test(r.json.motivo));
  r = await llamar("vende@t.co", { accion: "estado", empresa: ids.e1 }, deps({ ...ENT, FEL_DIGIFACT_TEST_HUELLA: "x".repeat(64) }));
  assertEquals(r.json.habilitado, false); assert(/huella/.test(r.json.motivo));
});
T("NIT y DPI: devuelven el nombre; DPI inválido rechazado; no queda el DPI en la bitácora", async () => {
  let r = await llamar("vende@t.co", { accion: "nit", empresa: ids.e1, nit: "1234567" });
  assertEquals([r.status, r.json.nombre], [200, "CLIENTE DE PRUEBA, S.A."], JSON.stringify(r.json));
  r = await llamar("vende@t.co", { accion: "cui", empresa: ids.e1, cui: "1234 56789 0101" });
  assertEquals([r.status, r.json.nombre], [200, "JUAN PEREZ DE PRUEBA"]);
  assertEquals((await llamar("vende@t.co", { accion: "cui", empresa: ids.e1, cui: "123" })).status, 400);
  assertEquals((await sql`select count(*)::int n from pis.fel_bitacora where detalle::text like '%1234567890101%'`)[0].n, 0);
});
T("emitir: confirmación, UN envío, serie y número quedan en la venta; repetir no reenvía; bodega no ve el documento", async () => {
  const rec = { tipoId: "NIT", id: "1234567", nombre: "Constructora X" };
  assertEquals((await llamar("vende@t.co", { accion: "emitir", venta: V1, receptor: rec })).status, 400); assertEquals(sim.nuc, 0);
  assert([403, 404].includes((await llamar("bodega@t.co", { accion: "emitir", venta: V1, receptor: rec, confirmacion: C })).status));
  const c = await llamar("vende@t.co", { accion: "emitir", venta: V1, receptor: rec, confirmacion: C });
  assertEquals(c.status, 200, JSON.stringify(c.json)); assertEquals(c.json.operacion, "certificada"); assertEquals(sim.nuc, 1);
  const v = (await sql`select total::text, fel_serie, fel_numero from pis.ventas where id = ${V1}`)[0];
  assertEquals([c.json.documento.estadoFiscal, c.json.documento.serie, c.json.documento.total], ["certificado", "A1B2C3D4", v.total]);
  assertEquals([v.fel_serie, v.fel_numero], ["A1B2C3D4", c.json.documento.numero], "la venta queda facturada");
  const otra = await llamar("vende@t.co", { accion: "emitir", venta: V1, receptor: { tipoId: "CF" }, confirmacion: C });
  assertEquals([otra.status, otra.json.yaEstaba, sim.nuc], [200, true, 1], "una venta, una factura");
  const g = await sql.begin(async (tx) => { await tx`select t.como('vende@t.co')`; return await tx`select serie from pis.fel_documentos`; });
  assertEquals(g.length, 1);
  const b = await sql.begin(async (tx) => { await tx`select t.como('bodega@t.co')`; return await tx`select count(*)::int n from pis.fel_documentos`; });
  assertEquals(b[0].n, 0);
  const m = await sql.begin(async (tx) => { await tx`select t.como('vende@t.co')`; await tx`select pis.fel_marcar(${V2}, 'A1B2C3D4', '1234')`; return "marcó"; }).catch(() => "denegado");
  assertEquals(m, "denegado", "nadie marca una venta como facturada desde la app");
  assertEquals((await sql`select pis.fel_marcar(${V2}, 'ZZZZ9999', '12345') as r`)[0].r, false, "sin documento certificado no se marca");
});
T("CF con nombre", async () => {
  const c = await llamar("vende@t.co", { accion: "emitir", venta: V2, receptor: { tipoId: "CF", nombre: "Juan Pérez" }, confirmacion: C });
  assertEquals([c.status, c.json.documento?.receptor?.id, c.json.documento?.receptor?.nombre], [200, "CF", "Juan Pérez"], JSON.stringify(c.json));
});
T("descargar: ticket, ticket 58 mm y carta con rótulo de PRUEBAS; sin factura no hay PDF", async () => {
  for (const tipo of ["ticket", "ticket58", "carta"]) {
    const r = await llamar("dueno@t.co", { accion: "descargar", venta: V1, tipo });
    assertEquals(r.status, 200, JSON.stringify(r.json)); const txt = atob(r.json.base64); assert(txt.startsWith("%PDF") && txt.includes("PRUEBAS") && txt.includes("A1B2C3D4"), tipo);
  }
  assertEquals((await llamar("dueno@t.co", { accion: "descargar", venta: V3 })).status, 409);
});
T("Formato de factura de la empresa (config.datos.formato_factura): estilo elegido, media carta y marca de PRUEBAS; sin guardar, el diseño de siempre", async () => {
  const sin = atob((await llamar("dueno@t.co", { accion: "descargar", venta: V1, tipo: "carta" })).json.base64);
  assert(!sin.includes("Certificador: Digifact"), "sin formato guardado no cambia el diseño");
  await sql`update pis.config set datos = datos || '{"formato_factura":{"carta":"C","ticket":"3","color":"#B42318","papel":"mediacarta","envio":"carta"}}'::jsonb`;
  try {
    for (const tipo of ["carta", "mediacarta", "ticket", "ticket58"]) {
      const r = await llamar("dueno@t.co", { accion: "descargar", venta: V1, tipo });
      assertEquals(r.status, 200, JSON.stringify(r.json)); const txt = atob(r.json.base64);
      assert(txt.startsWith("%PDF") && txt.includes("A1B2C3D4") && txt.includes("SIN VALOR FISCAL") && txt.includes("Certificador: Digifact"), tipo);
      if (tipo === "mediacarta") assert(txt.includes("/MediaBox [0 0 612 396]"), "media carta");
    }
  } finally { await sql`update pis.config set datos = datos - 'formato_factura'`; }
});
T("WhatsApp: PDF y 5 datos; teléfono validado; registro sin exponer el número; tope por minuto", async () => {
  assertEquals((await llamar("vende@t.co", { accion: "whatsapp", venta: V3, telefono: "55551234" })).status, 409);
  assertEquals((await llamar("vende@t.co", { accion: "whatsapp", venta: V1, telefono: "123" })).status, 400);
  const r = await llamar("vende@t.co", { accion: "whatsapp", venta: V1, telefono: "5555-1234" });
  assertEquals([r.status, r.json.enviado, r.json.telefono], [200, true, "…1234"], JSON.stringify(r.json));
  const m = enviados.at(-1)!; assertEquals(m.telefono, "50255551234"); assert(m.pdf.nombre.startsWith("FACTURA-PRUEBAS-A1B2C3D4-"));
  assertEquals([m.parametros.length, m.parametros[0], m.parametros[2]], [5, "Constructora X", "A1B2C3D4"]);
  await llamar("vende@t.co", { accion: "whatsapp", venta: V1, telefono: "55551234" }); await llamar("vende@t.co", { accion: "whatsapp", venta: V1, telefono: "55551234" });
  assertEquals((await llamar("vende@t.co", { accion: "whatsapp", venta: V1, telefono: "55551234" })).status, 429);
  const fuga = await sql.begin(async (tx) => { await tx`select t.como('vende@t.co')`; await tx`select telefono from pis.fel_envios`; return "leyó"; }).catch(() => "denegado");
  assertEquals(fuga, "denegado");
  assert("motivo" in whatsappDesdeEntorno((k) => ({ PISOS_WHATSAPP: "apagado", FEL_WHATSAPP: "habilitado" } as any)[k]));
});
T("Digifact sin respuesta: queda incierta, NO se reenvía ni se marca la venta", async () => {
  sim.caido = true; const n0 = sim.nuc;
  const c = await llamar("vende@t.co", { accion: "emitir", venta: V3, receptor: { tipoId: "CF" }, confirmacion: C });
  sim.caido = false; assertEquals(sim.nuc, n0 + 1); assertEquals(c.json.operacion, "desconocida", JSON.stringify(c.json));
  await llamar("vende@t.co", { accion: "emitir", venta: V3, receptor: { tipoId: "CF" }, confirmacion: C });
  assertEquals(sim.nuc, n0 + 1, "con resultado incierto no se envía otra vez");
  assertEquals((await sql`select fel_serie from pis.ventas where id = ${V3}`)[0].fel_serie, null);
});
T("emitir con DPI (CUI) como receptor", async () => {
  const c = await llamar("vende@t.co", { accion: "emitir", venta: V4, receptor: { tipoId: "CUI", id: "1234567890101", nombre: "JUAN PEREZ DE PRUEBA" }, confirmacion: C });
  assertEquals([c.status, c.json.documento?.receptor?.tipoId, c.json.documento?.estadoFiscal], [200, "CUI", "certificado"], JSON.stringify(c.json));
});
T("bitácora escrita, sin contraseña ni token en respuestas ni registros", async () => {
  const n = await sql`select count(*)::int as n, bool_or(detalle::text like ${"%" + CLAVE + "%"}) as fuga from pis.fel_bitacora`;
  assert(n[0].n >= 3); assertEquals(n[0].fuga, false); assert(!todas.includes(CLAVE) && !todas.includes(TOKEN_WA));
  assertEquals(telefonoE164("+502 5555 1234"), "50255551234");
  await sql.end();
});
