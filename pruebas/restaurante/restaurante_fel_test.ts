// deno-lint-ignore-file no-explicit-any
// Pruebas de la función restaurante-fel (supabase/functions/restaurante-fel) contra PostgreSQL REAL (CORE + R00 + R03) y un Digifact TEST y WhatsApp SIMULADOS. Lo arranca test_restaurante_fel.sh.
import postgres from "npm:postgres@3.4.5";
import { assert, assertEquals } from "jsr:@std/assert@1";
import { manejar, telefonoE164, type CtxPago, type CtxEmpresa, type Deps } from "../../supabase/functions/restaurante-fel/handler.ts";
import { canalDesdeEntorno } from "../../supabase/functions/restaurante-fel/entorno.ts";
import { whatsappDesdeEntorno, type EnvioWa } from "../../supabase/functions/restaurante-fel/whatsapp.ts";
import { huellaEmisor, type DatosEmisor } from "../../supabase/functions/hotel-fel/_fel/datos_emisor.ts";

const sql = postgres(Deno.env.get("RES_FEL_PG")!, { max: 4, prepare: false, onnotice: () => {} });
const CLAVE = "clave-secreta-de-prueba-123", TOKEN_WA = "EAAG" + "x".repeat(60);
const EMISOR: DatosEmisor = { nit: "5888492", nombre: "EMISOR DE PRUEBA", nombreComercial: "LOS FRATELLI PR", afiliacionIva: "GEN", codigoEstablecimiento: "1", correo: "",
  direccion: { direccion: "4 AVENIDA 15-70 ZONA 10", codigoPostal: "01010", municipio: "Guatemala", departamento: "Guatemala", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };
const HUELLA = await huellaEmisor(EMISOR);
const ids = Object.fromEntries((await sql`select clave, id from t.res_ids`).map((r) => [r.clave, String(r.id)]));
const [P1, P2, P3, P4] = [Number(ids.p1), Number(ids.p2), Number(ids.p3), Number(ids.p4)];

const sim = { nuc: 0, formato: "", caido: false, anular: 0, anulados: new Set<string>() };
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
    if (d1 === "SHARED_GETDTEINFO") { const g = d2.split("|")[1]; return json({ RESPONSE: [{ GUID: g, ESTATUS: sim.anulados.has(g) ? "ANULADO" : "" }] }); }
  }
  if (u.pathname.endsWith("/CancelFelGT")) { sim.anular++; const j = JSON.parse(body); sim.anulados.add(j.Autorizacion); return json({ Codigo: 1, Mensaje: "Anulado", Autorizacion: j.Autorizacion }); }
  return json({ message: "ruta no simulada" }, 404);
};
const ENT: Record<string, string> = { DIGIFACT_TEST_USERNAME: "USUARIO", DIGIFACT_TEST_PASSWORD: CLAVE, DIGIFACT_TEST_NIT: "000005888492", FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(EMISOR), FEL_DIGIFACT_TEST_HUELLA: HUELLA };
const enviados: EnvioWa[] = [];
let waResp: { estado: "aceptado"; mensajeId: string } | { estado: "rechazado" | "fallido"; codigo: string } = { estado: "aceptado", mensajeId: "wamid.PRUEBA" };
function deps(ent = ENT): Deps {
  const canal = canalDesdeEntorno((k) => ent[k], fetchFalso);
  return {
    async contexto(jwt, pago) { return await sql.begin(async (tx) => { await tx`select t.como(${jwt})`; return (await tx`select res.fel_contexto(${pago}) as c`)[0].c as CtxPago; }) as unknown as CtxPago; },
    async contextoEmpresa(jwt, emp) { return await sql.begin(async (tx) => { await tx`select t.como(${jwt})`; return (await tx`select res.fel_contexto_empresa(${emp}::uuid) as c`)[0].c as CtxEmpresa; }) as unknown as CtxEmpresa; },
    filas: (q, p) => sql.unsafe(q, (p ?? []) as never[]) as never,
    canal: () => canal,
    whatsapp: () => ({ async enviar(m) { enviados.push(m); return waResp; } }),
  };
}
const D = deps();
let todas = "";
const llamar = async (quien: string, cuerpo: Record<string, unknown>, d = D) => { const r = await manejar("Bearer " + quien, JSON.stringify(cuerpo), d) as { status: number; json: any }; todas += JSON.stringify(r); return r; };
const T = (name: string, fn: () => Promise<void>) => Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });

T("estado por empresa y por cobro: Los Fratelli habilitada; el cobro trae sus platillos agrupados", async () => {
  let r = await llamar("caja@t.co", { accion: "estado", empresa: ids.e1 });
  assertEquals([r.status, r.json.habilitado, r.json.whatsapp, r.json.puedeCertificar], [200, true, true, true], JSON.stringify(r.json));
  r = await llamar("caja@t.co", { accion: "estado", pago: P1 });
  assertEquals(r.status, 200); assertEquals(r.json.documento, null);
  assertEquals(r.json.lineas.map((l: any) => `${l.descripcion}×${l.cantidad}@${l.precioUnitario}`).join(","), "Limonada×3@15.00,Pizza de pepperoni×2@85.00");
  assertEquals(Number(r.json.total), 215, "sin propina por defecto");
});
T("otra empresa (no está en la lista de pruebas) y roles: no habilitada / sin permiso", async () => {
  const r = await llamar("otro@t.co", { accion: "estado", empresa: ids.e2 });
  assertEquals([r.status, r.json.habilitado], [200, false]);
  assertEquals((await llamar("otro@t.co", { accion: "nit", empresa: ids.e2, nit: "1234567" })).status, 409);
  assertEquals((await manejar(null, "{}", D)).status, 401);
  assert([403, 404].includes((await llamar("mesero@t.co", { accion: "estado", pago: P1 })).status), "el mesero no ve la facturación (ni el cobro: RLS)");
  assertEquals((await llamar("mesero@t.co", { accion: "nit", empresa: ids.e1, nit: "1234567" })).status, 403);
  assertEquals((await llamar("otro@t.co", { accion: "estado", pago: P1 })).status, 404, "un cobro de otra empresa no existe para él (RLS)");
  assertEquals((await llamar("caja@t.co", { accion: "borrar", pago: P1 })).status, 400);
});
T("interruptor de apagado y credenciales faltantes: no habilitado con motivo", async () => {
  let r = await llamar("caja@t.co", { accion: "estado", empresa: ids.e1 }, deps({ ...ENT, RESTAURANTE_FEL_TEST: "apagado" }));
  assertEquals(r.json.habilitado, false); assert(/apagada/.test(r.json.motivo));
  r = await llamar("caja@t.co", { accion: "estado", empresa: ids.e1 }, deps({ ...ENT, FEL_DIGIFACT_TEST_HUELLA: "x".repeat(64) }));
  assertEquals(r.json.habilitado, false); assert(/huella/.test(r.json.motivo));
});
T("consulta de NIT: devuelve el nombre para confirmar", async () => {
  const r = await llamar("caja@t.co", { accion: "nit", empresa: ids.e1, nit: "1234567" });
  assertEquals(r.status, 200, JSON.stringify(r.json)); assertEquals(r.json.nombre, "CLIENTE DE PRUEBA, S.A.");
});
T("consulta de DPI (CUI): nombre; DPI inválido rechazado; mesero no; no queda el DPI en la bitácora", async () => {
  const r = await llamar("caja@t.co", { accion: "cui", empresa: ids.e1, cui: "1234 56789 0101" });
  assertEquals([r.status, r.json.encontrado, r.json.nombre], [200, true, "JUAN PEREZ DE PRUEBA"], JSON.stringify(r.json));
  assertEquals((await llamar("caja@t.co", { accion: "cui", empresa: ids.e1, cui: "123" })).status, 400);
  assertEquals((await llamar("mesero@t.co", { accion: "cui", empresa: ids.e1, cui: "1234567890101" })).status, 403);
  assertEquals((await sql`select count(*)::int n from res.fel_bitacora where detalle::text like '%1234567890101%'`)[0].n, 0);
});
T("emitir: exige confirmación; UN envío; serie y número quedan en el cobro; repetir no reenvía", async () => {
  const rec = { tipoId: "NIT", id: "1234567", nombre: "Cliente de Prueba, S.A." };
  assertEquals((await llamar("caja@t.co", { accion: "emitir", pago: P1, receptor: rec })).status, 400); assertEquals(sim.nuc, 0);
  assert([403, 404].includes((await llamar("mesero@t.co", { accion: "emitir", pago: P1, receptor: rec, confirmacion: "CERTIFICAR-TEST" })).status));
  assertEquals((await llamar("caja@t.co", { accion: "emitir", pago: P1, receptor: { tipoId: "NIT", id: "12-34", nombre: "X" }, confirmacion: "CERTIFICAR-TEST" })).status, 400);
  const c = await llamar("caja@t.co", { accion: "emitir", pago: P1, receptor: rec, confirmacion: "CERTIFICAR-TEST" });
  assertEquals(c.status, 200, JSON.stringify(c.json)); assertEquals(c.json.operacion, "certificada"); assertEquals(sim.nuc, 1); assertEquals(sim.formato, "XML");
  assertEquals([c.json.documento.estadoFiscal, c.json.documento.serie, c.json.documento.total], ["certificado", "A1B2C3D4", "215.00"]);
  const p = (await sql`select fel_serie, fel_numero, fel_en is not null as en from res.pagos where id = ${P1}`)[0];
  assertEquals([p.fel_serie, p.fel_numero, p.en], ["A1B2C3D4", c.json.documento.numero, true], "la caja ve el cobro como facturado");
  const otra = await llamar("caja@t.co", { accion: "emitir", pago: P1, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST" });
  assertEquals([otra.status, otra.json.yaEstaba, sim.nuc], [200, true, 1], "un cobro, una factura");
  const e = await llamar("dueno@t.co", { accion: "estado", pago: P1 });
  assertEquals(e.json.documento.numero, c.json.documento.numero);
  const v = await sql.begin(async (tx) => { await tx`select t.como('caja@t.co')`; return await tx`select serie, numero from res.fel_documentos`; });
  assertEquals(v.length, 1, "la caja lee la factura por RLS");
  const m = await sql.begin(async (tx) => { await tx`select t.como('mesero@t.co')`; return await tx`select count(*)::int n from res.fel_documentos`; });
  assertEquals(m[0].n, 0, "el mesero no la ve");
});
T("cobro por monto (sin platillos): la propina va en la factura POR OMISIÓN (R07) como Propina (Servicio); apagada no va", async () => {
  await sql`update res.config set datos = datos || '{"propina_fel":false}'::jsonb where empresa_id = ${ids.e1}::uuid`;
  const f = await llamar("caja@t.co", { accion: "estado", pago: P2 });
  assertEquals(Number(f.json.total), 50, "apagada: la propina no entra");
  await sql`update res.config set datos = datos - 'propina_fel' where empresa_id = ${ids.e1}::uuid`;
  const r = await llamar("caja@t.co", { accion: "estado", pago: P2 });
  assertEquals(r.json.lineas.map((l: any) => `${l.tipo}:${l.descripcion}:${l.precioUnitario}`).join("|"), "Bien:Consumo de alimentos y bebidas:50.00|Servicio:Propina:5.00");
  assertEquals(Number(r.json.total), 55);
  const c = await llamar("caja@t.co", { accion: "emitir", pago: P2, receptor: { tipoId: "CF", nombre: "Juan Pérez" }, confirmacion: "CERTIFICAR-TEST" });
  assertEquals([c.status, c.json.documento?.total, c.json.documento?.receptor?.id, c.json.documento?.receptor?.nombre], [200, "55.00", "CF", "Juan Pérez"], JSON.stringify(c.json));
  await sql`update res.config set datos = datos - 'propina_fel' where empresa_id = ${ids.e1}::uuid`;
});
T("descargar: ticket, ticket 58 mm y carta con rótulo de PRUEBAS; sin factura no hay PDF", async () => {
  { const r = await llamar("dueno@t.co", { accion: "descargar", pago: P1, tipo: "mediacarta" });   // v669: media carta (catálogo de formatos)
    assertEquals(r.status, 200, JSON.stringify(r.json)); assert(atob(r.json.base64).startsWith("%PDF"), "mediacarta"); }
  for (const tipo of ["ticket", "ticket58", "carta"]) {
    const r = await llamar("dueno@t.co", { accion: "descargar", pago: P1, tipo });
    assertEquals(r.status, 200, JSON.stringify(r.json)); const txt = atob(r.json.base64); assert(txt.startsWith("%PDF") && txt.includes("PRUEBAS") && txt.includes("A1B2C3D4"), tipo);
  }
  assertEquals((await llamar("dueno@t.co", { accion: "descargar", pago: P3 })).status, 409);
  assert(!atob((await llamar("dueno@t.co", { accion: "descargar", pago: P1, tipo: "ticket" })).json.base64).includes("/Im1"), "Los Fratelli no tiene logo");
  // La Casa del Marisco: su logo va en ticket y carta (mismo restaurante de prueba con otro nombre comercial)
  await sql`update core.empresas set nombre_comercial = 'La Casa del Marisco' where id = ${ids.e1}::uuid`;
  try {
    for (const tipo of ["ticket", "carta"]) {
      const r = await llamar("dueno@t.co", { accion: "descargar", pago: P1, tipo }); const txt = atob(r.json.base64);
      assert(r.status === 200 && txt.includes("/Subtype /Image") && txt.includes("/DCTDecode") && txt.includes("/Im1 Do"), "logo en " + tipo);
    }
  } finally { await sql`update core.empresas set nombre_comercial = 'Los Fratelli' where id = ${ids.e1}::uuid`; }
});
T("WhatsApp: plantilla con PDF y 5 datos; teléfono validado; registro sin exponer el número; tope por minuto", async () => {
  assertEquals((await llamar("caja@t.co", { accion: "whatsapp", pago: P3, telefono: "55551234" })).status, 409, "sin factura no se envía");
  assertEquals((await llamar("caja@t.co", { accion: "whatsapp", pago: P1, telefono: "123" })).status, 400);
  const r = await llamar("caja@t.co", { accion: "whatsapp", pago: P1, telefono: "5555-1234" });
  assertEquals([r.status, r.json.enviado, r.json.telefono, r.json.enviados, r.json.maximo], [200, true, "+502 5555 1234", 1, 5], JSON.stringify(r.json));
  const m = enviados.at(-1)!; assertEquals(m.telefono, "50255551234"); assertEquals(new TextDecoder().decode(m.pdf.contenido).includes("612 792") || m.pdf.contenido.length > 0, true); assert(m.pdf.nombre.startsWith("FACTURA-PRUEBAS-A1B2C3D4-") && new TextDecoder().decode(m.pdf.contenido.slice(0, 4)) === "%PDF");
  assertEquals(m.parametros.length, 5); assertEquals([m.parametros[0], m.parametros[2], m.parametros[4]], ["Cliente de Prueba, S.A.", "A1B2C3D4", "Q215.00"]);
  waResp = { estado: "rechazado", codigo: "no_tiene_whatsapp" };
  const x = await llamar("caja@t.co", { accion: "whatsapp", pago: P1, telefono: "55551234" }); assertEquals(x.status, 502); assert(/no tiene WhatsApp/.test(x.json.error));
  waResp = { estado: "aceptado", mensajeId: "wamid.PRUEBA" };
  await llamar("caja@t.co", { accion: "whatsapp", pago: P1, telefono: "55551234" });
  assertEquals((await llamar("caja@t.co", { accion: "whatsapp", pago: P1, telefono: "55551234" })).status, 429, "más de 3 por minuto se frena");
  const env = await sql.begin(async (tx) => { await tx`select t.como('caja@t.co')`; return await tx`select estado, codigo from res.fel_envios order by id`; });
  assertEquals(env.map((e) => e.estado).join(","), "aceptado,rechazado,aceptado");
  const est = await llamar("caja@t.co", { accion: "estado", pago: P1 }); assertEquals(est.json.whatsappEnvios, { enviados: 2, maximo: 5 }, "el estado trae el consumo de envíos");
  // máximo 5 envíos aceptados por factura (Carlos, 11-dic)
  await sql`insert into res.fel_envios (empresa_id, documento_id, telefono, estado) select empresa_id, documento_id, telefono, 'aceptado' from res.fel_envios where estado = 'aceptado' limit 1`;
  await sql`insert into res.fel_envios (empresa_id, documento_id, telefono, estado, creado_en) select empresa_id, documento_id, telefono, 'aceptado', now() - interval '1 hour' from res.fel_envios where estado = 'aceptado' limit 2`;
  const tope = await llamar("caja@t.co", { accion: "whatsapp", pago: P1, telefono: "55551234" });
  assertEquals([tope.status, tope.json.enviados, tope.json.maximo], [429, 5, 5], JSON.stringify(tope.json)); assert(/máximo/.test(tope.json.error));
  const fuga = await sql.begin(async (tx) => { await tx`select t.como('caja@t.co')`; await tx`select telefono from res.fel_envios`; return "leyó"; }).catch(() => "denegado");
  assertEquals(fuga, "denegado", "la caja no lee el teléfono completo");
  assertEquals((await sql`select count(*)::int n from res.fel_envios`)[0].n, 6, "3 envíos reales + 3 de la prueba del máximo; el rechazo por máximo no se registra");
  assert([403, 404].includes((await llamar("mesero@t.co", { accion: "whatsapp", pago: P1, telefono: "55551234" })).status));
});
T("WhatsApp desde el entorno: apagado, faltan datos, en pruebas solo la lista; en producción sube el PDF y manda la plantilla", async () => {
  assert("motivo" in whatsappDesdeEntorno((k) => ({ RESTAURANTE_WHATSAPP: "apagado", FEL_WHATSAPP: "habilitado" } as any)[k]));
  assert("motivo" in whatsappDesdeEntorno((k) => ({ FEL_WHATSAPP: "habilitado" } as any)[k]));
  const llamadas: string[] = []; let cuerpo: any = null;
  const f: typeof fetch = async (u, i) => { llamadas.push(String(u).split("/").pop()!); if (String(u).endsWith("/media")) return new Response(JSON.stringify({ id: "123456" })); cuerpo = JSON.parse(String(i!.body)); return new Response(JSON.stringify({ messages: [{ id: "wamid.X" }] })); };
  const base = { FEL_WHATSAPP: "habilitado", FEL_WHATSAPP_TOKEN: TOKEN_WA, FEL_WHATSAPP_NUMERO_ID: "1234567890", FEL_WHATSAPP_PLANTILLA: "factura_emitida", FEL_WHATSAPP_TELEFONOS: "55550000" } as Record<string, string>;
  const pr = whatsappDesdeEntorno((k) => base[k], f) as any;
  const m = { telefono: "50255551234", pdf: { nombre: "a.pdf", contenido: new TextEncoder().encode("%PDF") }, parametros: ["a", "b", "c", "d", "Q1.00"], leyenda: "x" };
  assertEquals((await pr.enviar(m)).codigo, "telefono_no_autorizado_en_prueba"); assertEquals(llamadas.length, 0);
  const prod = whatsappDesdeEntorno((k) => ({ ...base, FEL_WHATSAPP_AMBIENTE: "PRODUCCION" })[k], f) as any;
  assertEquals((await prod.enviar(m)).estado, "aceptado"); assertEquals(llamadas, ["media", "messages"]);
  assertEquals([cuerpo.template.name, cuerpo.template.language.code, cuerpo.template.components[0].parameters[0].document.id, cuerpo.template.components[1].parameters.length], ["factura_emitida", "es", "123456", 5]);
  assertEquals(telefonoE164("+502 5555 1234"), "50255551234"); assertEquals(telefonoE164("12"), null);
});
T("Digifact sin respuesta: queda incierta, NO se reenvía ni se marca el cobro", async () => {
  sim.caido = true; const n0 = sim.nuc;
  const c = await llamar("caja@t.co", { accion: "emitir", pago: P3, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST" });
  sim.caido = false; assertEquals(sim.nuc, n0 + 1); assertEquals(c.json.operacion, "desconocida", JSON.stringify(c.json));
  const c2 = await llamar("caja@t.co", { accion: "emitir", pago: P3, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST" });
  assertEquals(sim.nuc, n0 + 1, "con resultado incierto no se envía otra vez"); assert(c2.status >= 400 || c2.json.operacion === "desconocida", JSON.stringify(c2.json));
  assertEquals((await sql`select fel_serie from res.pagos where id = ${P3}`)[0].fel_serie, null);
});
T("emitir con DPI (CUI) como receptor; v668: con teléfono el WhatsApp sale en la MISMA llamada", async () => {
  const n0 = enviados.length;
  const c = await llamar("caja@t.co", { accion: "emitir", pago: P4, receptor: { tipoId: "CUI", id: "1234567890101", nombre: "JUAN PEREZ DE PRUEBA" }, confirmacion: "CERTIFICAR-TEST", telefono: "4226 5795", tipo: "ticket" });
  assertEquals([c.status, c.json.documento?.receptor?.tipoId, c.json.documento?.estadoFiscal], [200, "CUI", "certificado"], JSON.stringify(c.json));
  assertEquals([c.json.whatsapp?.ok, c.json.whatsapp?.enviado, c.json.whatsapp?.telefono, c.json.whatsapp?.enviados], [true, true, "+502 4226 5795", 1], JSON.stringify(c.json.whatsapp));
  assertEquals(enviados.length, n0 + 1); assertEquals(enviados.at(-1)!.telefono, "50242265795");
  const otra = await llamar("caja@t.co", { accion: "emitir", pago: P4, receptor: { tipoId: "CUI", id: "1234567890101", nombre: "JUAN PEREZ DE PRUEBA" }, confirmacion: "CERTIFICAR-TEST", telefono: "42265795" });
  assertEquals([otra.json.yaEstaba, otra.json.whatsapp, enviados.length], [true, undefined, n0 + 1], "repetir emitir no reenvía");
});
T("R08 anular factura y corregir: permiso del encargado, motivo y ANULAR; el cobro queda sin factura; nueva factura «Por consumo» en el mismo cobro", async () => {
  const st0 = await llamar("dueno@t.co", { accion: "estado", pago: P1 });
  assertEquals([st0.json.anulacion, st0.json.puedeAnular], [true, true], JSON.stringify(st0.json));
  assert([403, 404].includes((await llamar("mesero@t.co", { accion: "anular", pago: P1, motivo: "NIT equivocado", confirmacion: "ANULAR" })).status), "el mesero no anula (ni ve el cobro)");
  assertEquals((await llamar("caja@t.co", { accion: "estado", pago: P1 })).json.puedeAnular, true, "R09: el cajero sí puede anular");
  assert((await llamar("dueno@t.co", { accion: "anular", pago: P1, motivo: "x", confirmacion: "ANULAR" })).status >= 400, "motivo corto");
  assert((await llamar("dueno@t.co", { accion: "anular", pago: P1, motivo: "NIT equivocado" })).status >= 400, "sin ANULAR");
  assertEquals(sim.anular, 0);
  const a = await llamar("dueno@t.co", { accion: "anular", pago: P1, motivo: "NIT equivocado", confirmacion: "ANULAR" });
  assertEquals([a.status, a.json.anulacion?.estado, sim.anular], [200, "anulada", 1], JSON.stringify(a.json));
  assertEquals((await sql`select fel_serie from res.pagos where id = ${P1}`)[0].fel_serie, null, "el cobro queda sin factura vigente");
  assertEquals((await llamar("dueno@t.co", { accion: "anular", pago: P1, motivo: "NIT equivocado", confirmacion: "ANULAR" })).status, 409, "no se anula dos veces");
  assertEquals(sim.anular, 1);
  const e = await llamar("caja@t.co", { accion: "estado", pago: P1 });
  assertEquals([e.json.documento, e.json.anuladas.length], [null, 1], JSON.stringify(e.json));
  const c = await llamar("caja@t.co", { accion: "emitir", pago: P1, detalle: "consumo", texto_consumo: "  Por consumo de alimentos y bebidas\n· Almuerzo <b>equipo</b> ventas ", receptor: { tipoId: "NIT", id: "89083539", nombre: "CARLOS GAMEZ" }, confirmacion: "CERTIFICAR-TEST" });
  assertEquals([c.status, c.json.documento?.estadoFiscal, c.json.documento?.total], [200, "certificado", "215.00"], JSON.stringify(c.json));
  const docs = await sql`select estado_fiscal, lineas from res.fel_documentos where pago_id = ${P1} order by creado_en`;
  assertEquals(docs.map((x) => x.estado_fiscal).join(","), "anulado,certificado");
  assertEquals(docs[1].lineas.map((l: any) => `${l.descripcion}:${l.precioUnitario}`).join("|"), "Por consumo de alimentos y bebidas · Almuerzo b equipo /b ventas:215.00");
  assertEquals((await sql`select fel_numero from res.pagos where id = ${P1}`)[0].fel_numero, c.json.documento.numero, "la factura nueva queda en el cobro");
});
T("R08 anular cobro con factura: primero la factura; después la devolución; un cobro anulado no se factura", async () => {
  const como = (q: string) => sql.begin(async (tx) => { await tx`select t.como('dueno@t.co')`; return await tx.unsafe(q); });
  let err = ""; try { await como(`select res.anular_cobro(${P2}, 'Cliente devolvió')`); } catch (x) { err = String((x as Error).message); }
  assert(/primero anula la factura/.test(err), err);
  const a = await llamar("dueno@t.co", { accion: "anular", pago: P2, motivo: "Cobro duplicado", confirmacion: "ANULAR" });
  assertEquals(a.json.anulacion?.estado, "anulada", JSON.stringify(a.json));
  const r = await como(`select res.anular_cobro(${P2}, 'Cobro duplicado') as r`);
  assertEquals(Number(r[0].r.devolucion), 55);
  const f = await llamar("caja@t.co", { accion: "emitir", pago: P2, receptor: { tipoId: "CF" }, confirmacion: "CERTIFICAR-TEST" });
  assertEquals(f.status, 403, JSON.stringify(f.json));
});
T("bitácora escrita, sin contraseña ni token en respuestas ni registros", async () => {
  const n = await sql`select count(*)::int as n, bool_or(detalle::text like ${"%" + CLAVE + "%"}) as fuga from res.fel_bitacora`;
  assert(n[0].n >= 3); assertEquals(n[0].fuga, false); assert(!todas.includes(CLAVE) && !todas.includes(TOKEN_WA));
  await sql.end();
});
