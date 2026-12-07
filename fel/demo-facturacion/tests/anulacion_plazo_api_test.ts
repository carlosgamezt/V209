// PLAZO DE ANULACIÓN por la API REAL de la demostración (PostgreSQL real en memoria; con FEL_TEST_PG_ADMIN, PostgreSQL real): documento SIMULADO y documento de Digifact TEST (simulado a nivel HTTP).
// Cubre: rechazo con código estable y SIN efectos (ni operación, ni consulta, ni llamada), plazo informativo para la pantalla, parámetros de la plataforma (tabla plataforma_parametros) que rigen de inmediato,
// valores no válidos, apagado, feriados de la variable de entorno y que lo demás (confirmación, permisos) sigue igual. Ninguna prueba toca la red ni usa credenciales reales.
// Uso: deno test -A tests/anulacion_plazo_api_test.ts
import assert from "node:assert/strict";
import { crearBd } from "../src/bd_memoria.ts";
import { crearBdPg, type BdDemo } from "../src/bd.ts";
import { baseDePrueba } from "./bd_prueba.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { Sesiones } from "../src/sesiones.ts";
import { AlmacenMemoria } from "../src/almacen.ts";
import { PERSONAS, CLAVE_DEMO } from "../src/mundo_practico.ts";
import { EMPRESA } from "../src/mundo_demo.ts";
import { crearDigifactDesdeEntorno, crearDigifactParaBd } from "../src/digifact_entorno.ts";
import { leerParametrosPlazo, parametrosDeFilas } from "../src/anulacion_plazo.ts";
import { AlmacenGtPg } from "../../proveedores/src/almacen_gt_pg.ts";
import { AlmacenAnulacionPg } from "../../proveedores/src/almacen_anulacion_pg.ts";
import { AlmacenGtMemoria, type OperacionGt } from "../../proveedores/src/felgt_servicio.ts";
import { huellaEmisor } from "../../proveedores/src/datos_emisor.ts";
import { hoyGt, sumarDias } from "../../proveedores/src/fecha_emision.ts";
import { limiteIva, normalizarParametrosPlazo, PARAMETROS_PLAZO_ANULACION_POR_OMISION } from "../../proveedores/src/plazo_anulacion.ts";

type J = Record<string, any>; // deno-lint-ignore no-explicit-any
const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const XML = (a: string) => `<?xml version="1.0" encoding="UTF-8"?><dte:GTDocumento><dte:NumeroAutorizacion Numero="198134837" Serie="A7220268">${a}</dte:NumeroAutorizacion></dte:GTDocumento>`, PDF = "%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n";
const DATOS = { nit: "5888492", nombre: "TEST GENS", nombreComercial: "ESTABLECIMIENTO TEST", afiliacionIva: "GEN", codigoEstablecimiento: "2", correo: "", direccion: { direccion: "0 AVENIDA APTO. 108 ZONA 21", codigoPostal: "01021", municipio: "Guatemala", departamento: "GUATEMALA", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };
const A = { motivo: "Error en los datos del receptor", confirmacion: "ANULAR" };
const poner = (bd: BdDemo, clave: string, valor: number | null) => valor === null ? bd.ejecutar("delete from public.plataforma_parametros where clave = $1", [clave])
  : bd.ejecutar("insert into public.plataforma_parametros (clave, valor, descripcion) values ($1, $2, 'prueba del plazo de anulación') on conflict (clave) do update set valor = excluded.valor", [clave, valor]);

async function crearBase() {
  const pg = Deno.env.get("FEL_TEST_PG_ADMIN") ? await baseDePrueba() : null;
  let bd: BdDemo; if (pg) bd = crearBdPg(pg.url!); else { bd = await crearBd(); await (bd as unknown as { db: { exec(sql: string): Promise<unknown> } }).db.exec(await Deno.readTextFile(new URL("../../docs/migracion-32/20261126000100_fel_digifact_anulaciones.sql", import.meta.url))); }
  const mundo = await prepararBase(bd, { sembrar: true });
  const sesiones = new Sesiones(undefined, new AlmacenMemoria(PERSONAS)); sesiones.claveDemoPublica = CLAVE_DEMO;
  for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  return { bd, mundo, sesiones, cerrar: async () => { await bd.cerrar?.(); await pg?.limpiar(); } };
}
function cliente(api: (r: Request) => Promise<Response>) {
  return class Cli { cookie = ""; constructor(public usuario: string) {}
    async llamar(m: string, ruta: string, cuerpo?: unknown) { const r = await api(new Request("http://127.0.0.1" + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
      const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]; const t = await r.text(); let json: J = {}; try { json = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json, texto: t }; }
    async entrar() { assert.equal((await this.llamar("POST", "/api/sesion/entrar", { usuario: this.usuario, clave: CLAVE_DEMO })).status, 200); return this; } };
}

Deno.test({ name: "plazo de anulación SIMULADA: rechazo con código estable y sin efectos, plazo para la pantalla, parámetros de la plataforma, valores no válidos y apagado", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, mundo, sesiones, cerrar } = await crearBase();
  try {
    const Cli = cliente(crearApi(bd, mundo, { sesiones, practico: true })), ana = await new Cli("ana").entrar(), pedro = await new Cli("pedro").entrar();
    const est = (await ana.llamar("GET", "/api/estado")).json, cfCli = est.clientes.find((c: J) => c.tipo_identificacion === "CF"), nitCli = est.clientes.find((c: J) => c.nombre.startsWith("Comercial") || c.nombre.startsWith("Distribuidora")), es = est.establecimientos[0];
    const hoy = hoyGt(new Date()); let n = 0;
    const certificado = async (cli: J, fecha: string) => {   // documento nuevo → revisado → certificado con el certificador SIMULADO
      const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha, lineas: [{ descripcion: "Servicio de prueba", cantidad: "1", precio_unitario: "100" }] }); assert.equal(d.status, 200, d.texto);
      assert.equal((await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200);
      const c = await ana.llamar("POST", `/api/documentos/${d.json.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave: `clave-plazo-sim-${++n}-${crypto.randomUUID().slice(0, 8)}` }); assert.equal(c.status, 200, c.texto); assert.equal(c.json.documento.estado_fiscal, "certificado");
      return d.json.documento.id as string;
    };
    const anular = (id: string, extra: J = {}) => ana.llamar("POST", `/api/documentos/${id}/anular`, { clave: `clave-anula-plazo-${++n}-${crypto.randomUUID().slice(0, 8)}`, ...A, ...extra });
    const ops = async (id: string) => Number((await bd.filas<{ n: string }>("select count(*)::text as n from public.operaciones_fiscales where documento_id = $1 and tipo = 'anulacion'", [id]))[0].n);
    const estado = async (id: string) => (await bd.filas<{ e: string }>("select estado_fiscal as e from public.documentos where id = $1", [id]))[0].e;
    const plazo = async (id: string) => ((await ana.llamar("GET", `/api/documentos/${id}`)).json.plazoAnulacion ?? null) as J | null;   // sin «anulable» la clave no viene: sin plazo
    for (const k of ["anulacion_plazo_aplicar", "anulacion_iva_modo", "anulacion_margen_dias", "anulacion_margen_seg", "anulacion_cf_dias"]) await poner(bd, k, null);   // la base de prueba parte SIN las claves: valores de omisión

    // ---- 1. CON NIT y emitido hoy: vigente; la pantalla recibe hasta cuándo; se anula
    const nitHoy = await certificado(nitCli, hoy), p1 = await plazo(nitHoy);
    assert.equal(p1?.estado, "vigente"); assert.equal(p1?.regla, "iva"); assert.equal(p1?.aplicar, true); assert.equal(p1?.hoy, hoy); assert.equal(p1?.venceDia, limiteIva(hoy, { aplicar: true, modoIva: "ultimo_dia_habil", margenDias: 0, margenSegundos: 30, cfDiasDespues: 1, feriados: [], calendarioGt: true }));
    assert.equal(p1?.inferido, true); assert.ok(p1?.advertencias.length > 0, "avisa que el día del IVA es un supuesto");
    assert.equal((await anular(nitHoy)).json.documento.estado_fiscal, "anulado");

    // ---- 2. CONSUMIDOR FINAL emitido hace 3 días (la fecha de emisión admite hasta 5): fuera de plazo (solo emisión y día siguiente)
    const cfViejo = await certificado(cfCli, sumarDias(hoy, -3)), p2 = await plazo(cfViejo);
    assert.equal(p2?.estado, "vencido"); assert.equal(p2?.regla, "cf"); assert.equal(p2?.venceDia, sumarDias(hoy, -2)); assert.equal(p2?.sugerencia.notaCredito, false, "a CF la SAT no admite nota de crédito (regla 5004)"); assert.equal(p2?.codigo, "ANULACION_FUERA_DE_PLAZO");
    // la confirmación y el motivo se piden ANTES (400), como siempre; nada se crea
    assert.equal((await ana.llamar("POST", `/api/documentos/${cfViejo}/anular`, { clave: "clave-anula-plazo-sc-0001", motivo: A.motivo })).json.codigo, "confirmacion_requerida");
    assert.equal((await pedro.llamar("POST", `/api/documentos/${cfViejo}/anular`, { clave: "clave-anula-plazo-pe-0001", ...A })).status, 403, "sin permiso: 403, no 422");
    const r2 = await anular(cfViejo); assert.equal(r2.status, 422, r2.texto); assert.equal(r2.json.codigo, "anulacion_fuera_de_plazo"); assert.match(r2.json.mensaje, /Fuera de plazo para anular/); assert.match(r2.json.mensaje, /Consumidor Final/);
    assert.equal(r2.json.detalle.plazo.estado, "vencido"); assert.equal(r2.json.detalle.plazo.sugerencia.notaCredito, false);
    assert.equal(await ops(cfViejo), 0, "ninguna operación de anulación"); assert.equal(await estado(cfViejo), "certificado");
    assert.equal(Number((await bd.filas<{ n: string }>("select count(*)::text as n from public.consumos where documento_id = $1 and evento_tipo = 'anulacion'", [cfViejo]))[0].n), 0, "ni se reservó consumo");

    // ---- 3. PARÁMETRO DE LA PLATAFORMA: con 5 días posteriores para CF, el mismo documento ya está en plazo, y rige en la SIGUIENTE petición
    await poner(bd, "anulacion_cf_dias", 5); assert.equal((await plazo(cfViejo))?.estado, "vigente");
    assert.equal((await anular(cfViejo)).json.documento.estado_fiscal, "anulado"); await poner(bd, "anulacion_cf_dias", null);

    // ---- 4. EL OTRO EXTREMO: CF emitido AYER con 0 días posteriores = solo el día de la emisión → vencido; con el plazo APAGADO por la plataforma no se bloquea (la pantalla lo sigue viendo vencido)
    const cfAyer = await certificado(cfCli, sumarDias(hoy, -1)); assert.equal((await plazo(cfAyer))?.estado, "vigente", "por omisión, emitido ayer aún vale");
    await poner(bd, "anulacion_cf_dias", 0); assert.equal((await plazo(cfAyer))?.estado, "vencido"); const r4 = await anular(cfAyer); assert.equal(r4.status, 422); assert.equal(await ops(cfAyer), 0);
    await poner(bd, "anulacion_plazo_aplicar", 0); const p4 = await plazo(cfAyer); assert.equal(p4?.estado, "vencido"); assert.equal(p4?.aplicar, false);
    assert.equal((await anular(cfAyer)).json.documento.estado_fiscal, "anulado", "con «aplicar» = 0 el servidor deja pasar"); await poner(bd, "anulacion_plazo_aplicar", null); await poner(bd, "anulacion_cf_dias", null);

    // ---- 5. VALORES NO VÁLIDOS en la plataforma: se avisan y se usa la omisión (el plazo SIGUE aplicándose)
    const cf3 = await certificado(cfCli, sumarDias(hoy, -3));
    await poner(bd, "anulacion_cf_dias", 99); await poner(bd, "anulacion_plazo_aplicar", 7); await poner(bd, "anulacion_iva_modo", 9);
    const p5 = await plazo(cf3); assert.equal(p5?.estado, "vencido"); assert.equal(p5?.aplicar, true, "7 no es 0 ni 1: no se interpreta «a la buena»"); assert.ok(p5?.advertencias.some((a: string) => a.includes("cfDiasDespues")) && p5?.advertencias.some((a: string) => a.includes("aplicar")) && p5?.advertencias.some((a: string) => a.includes("modoIva")));
    assert.equal((await anular(cf3)).status, 422); assert.equal(await ops(cf3), 0);
    for (const k of ["anulacion_cf_dias", "anulacion_plazo_aplicar", "anulacion_iva_modo"]) await poner(bd, k, null);

    // ---- 6. un documento NO certificado o ya anulado no trae plazo; la anulación sigue respondiendo lo de siempre
    assert.equal(await plazo(nitHoy), null, "anulado: sin plazo");
    const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cfCli.id, establecimiento_id: es.id, fecha: hoy, lineas: [{ descripcion: "Sin certificar", cantidad: "1", precio_unitario: "100" }] });
    assert.equal(await plazo(d.json.documento.id), null, "borrador: sin plazo"); assert.ok((await anular(d.json.documento.id)).status >= 400);
  } finally { await cerrar(); }
} });

Deno.test({ name: "plazo de anulación en Digifact TEST por la API: rechazo ANTES de consultar o enviar, plazo en el panel, parámetros de la plataforma, feriados de entorno y auditoría", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, mundo, sesiones, cerrar } = await crearBase();
  try {
    type Dte = { ref: string; anulado: boolean }; const dtes = new Map<string, Dte>(); const cancelaciones: J[] = []; let consultas = 0;
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url)); assert.equal(u.hostname, "testnucgt.digifact.com", "solo el ambiente TEST de Digifact");
      if (u.pathname.endsWith("/login/get_token")) return json({ Token: TOKEN });
      if (u.pathname.endsWith("/v2/transform/nuc_json")) { const nuc = JSON.parse(String(init?.body)), aut = crypto.randomUUID().toUpperCase(); dtes.set(aut, { ref: nuc.AdditionalDocumentInfo.AdditionalInfo[0].Code, anulado: false });
        return json({ code: "1", message: "Proceso realizado", authNumber: aut, batch: "A7220268", serial: "198134837", enrolledTimeStamp: new Date().toISOString().slice(0, 19), responseData1: btoa(XML(aut)), responseData3: btoa(PDF) }); }
      if (u.pathname.endsWith("/CancelFelGT")) { const c = JSON.parse(String(init?.body)); cancelaciones.push(c); const d = dtes.get(String(c.Autorizacion).toUpperCase()); if (d) d.anulado = true; return json({ Codigo: "1", Mensaje: "Anulación Exitosa", Autorizacion: c.Autorizacion }); }
      if (u.pathname.endsWith("/GetDocument")) return json({ RESPONSE: [] });
      if (u.pathname.endsWith("/Shared")) {
        const d1 = u.searchParams.get("DATA1"), d2 = String(u.searchParams.get("DATA2"));
        if (d1 === "SHARED_GETDTEINFO") { consultas++; const aut = d2.split("|")[1], d = dtes.get(aut); return json({ RESPONSE: d ? [{ GUID: aut, SERIE: "A7220268", NUMERO: "198134837", TIPO_DTE: "FACT", NIT_COMPRADOR: "CF", TOTAL: "112", FECHA_DE_EMISION: "x", ESTATUS: d.anulado ? "ANULADO" : "" }] : [] }); }
        const filas = [...dtes.entries()].map(([aut, d]) => ({ GUID: aut, SERIE: "A7220268", NUMERO: "198134837", TIPO_DTE: "FACT", FECHA_DE_CERTIFICACION: "x", REFERENCIA_INTERNA: d.ref, ACUSE_RECEPCION_ESTADO: "ACEPTADO_SAT", ESTATUS: d.anulado ? "ANULADO" : "", TOTAL: "112" }));
        return json({ REQUEST_DATA: [{ Respuesta: filas.length ? "1" : "0" }], RESPONSE: filas });
      }
      return json({ mensaje: "ruta no permitida" }, 404);
    }) as typeof fetch;
    const ENV: Record<string, string> = { FEL_DIGIFACT_TEST: "habilitado", FEL_DIGIFACT_TEST_EMPRESA: EMPRESA, DIGIFACT_TEST_USERNAME: "USUARIO_TEST", DIGIFACT_TEST_PASSWORD: CLAVE, DIGIFACT_TEST_NIT: "5888492",
      FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(DATOS), FEL_DIGIFACT_TEST_HUELLA: await huellaEmisor(DATOS), FEL_DIGIFACT_AUTORIZA_REFERENCIA: "CICLO-TEST", FEL_DIGIFACT_ANULACION: "test" };
    const auditar = async (evento: string, ctx: { empresaId: string; actorId: string }, d: Record<string, unknown>) => { await bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: evento, p_entidad: "documento", p_entidad_id: String(d.documento ?? d.operacion ?? ""), p_datos: JSON.stringify(d) }); };
    // el servicio se arma como en el despliegue; la lectura de parámetros es la MISMA que usa `crearDigifactParaBd` (tabla plataforma_parametros + FEL_ANULACION_FERIADOS)
    // con PostgreSQL REAL (FEL_TEST_PG_ADMIN) se usa la fábrica del despliegue TAL CUAL (`crearDigifactParaBd`: almacenes persistentes, auditoría y lector de plataforma_parametros); en memoria (PGlite), el mismo cableado a mano
    const r = bd.tipo === "pg" ? await crearDigifactParaBd((k) => ENV[k], bd, fetchImpl) : await crearDigifactDesdeEntorno((k) => ENV[k], { almacen: new AlmacenGtPg(bd.filas), almacenAnulacion: new AlmacenAnulacionPg(bd.filas), fetchImpl, auditar, esperaAnulacionMs: 0, parametrosPlazoAnulacion: () => leerParametrosPlazo(bd, (k) => ENV[k]) }); assert.ok(r.servicio, r.motivo);
    const Cli = cliente(crearApi(bd, mundo, { sesiones, practico: true, digifact: r.servicio })), ana = await new Cli("ana").entrar(), pedro = await new Cli("pedro").entrar();
    const R = (id: string, x: string) => `/api/documentos/${id}/digifact${x}`;
    const est = (await ana.llamar("GET", "/api/estado")).json, cf = est.clientes.find((c: J) => c.tipo_identificacion === "CF"), nitCli = est.clientes.find((c: J) => c.nombre.startsWith("Comercial") || c.nombre.startsWith("Distribuidora")), es = est.establecimientos[0];
    const hoy = hoyGt(new Date());
    const certificarNuevo = async (cli: J, fecha: string) => {
      const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha, lineas: [{ descripcion: "Servicio de prueba NEXA FEL (TEST)", cantidad: "1", precio_unitario: "112" }] }); assert.equal(d.status, 200, d.texto);
      const id = d.json.documento.id as string; assert.equal((await ana.llamar("POST", `/api/documentos/${id}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200);
      const p = (await ana.llamar("POST", R(id, "/preparar"), {})).json; const c = await ana.llamar("POST", R(id, "/certificar"), { operacionId: p.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: p.referencia, huellaEmisor: p.huellaEmisor }); assert.equal(c.status, 200, c.texto); return id;
    };
    const estado = async (id: string) => (await bd.filas<{ e: string }>("select estado_fiscal as e from public.documentos where id = $1", [id]))[0].e;
    const filas = async (id: string) => Number((await bd.filas<{ n: string }>("select count(*)::text as n from public.digifact_anulaciones where documento_id = $1", [id]))[0].n);
    const plazo = async (id: string) => (await ana.llamar("GET", R(id, ""))).json.plazoAnulacion as J | null;
    for (const k of ["anulacion_plazo_aplicar", "anulacion_iva_modo", "anulacion_margen_dias", "anulacion_margen_seg", "anulacion_cf_dias"]) await poner(bd, k, null);

    // ---- 1. CF emitido hace 3 días y certificado en TEST: el panel recibe el plazo VENCIDO y anular se rechaza sin tocar a Digifact ni la base
    const viejo = await certificarNuevo(cf, sumarDias(hoy, -3)); const p1 = await plazo(viejo);
    assert.equal(p1?.estado, "vencido"); assert.equal(p1?.regla, "cf"); assert.equal(p1?.venceDia, sumarDias(hoy, -2)); assert.equal(p1?.fechaEmision, sumarDias(hoy, -3)); assert.equal(p1?.sugerencia.notaCredito, false, "a CF la SAT no admite nota de crédito (regla 5004)");
    const antesC = cancelaciones.length, antesQ = consultas;
    const rech = await ana.llamar("POST", R(viejo, "/anular"), A); assert.equal(rech.status, 422, rech.texto); assert.equal(rech.json.codigo, "anulacion_fuera_de_plazo"); assert.match(rech.json.mensaje, /Fuera de plazo para anular/); assert.match(rech.json.mensaje, /No se envió nada/); assert.equal(rech.json.detalle.plazo.estado, "vencido");
    assert.equal(cancelaciones.length, antesC, "nada se envió a /CancelFelGT"); assert.equal(consultas, antesQ, "ni siquiera la consulta previa"); assert.equal(await filas(viejo), 0); assert.equal(await estado(viejo), "certificado");
    // confirmación y permisos: lo de siempre, antes del plazo
    assert.equal((await ana.llamar("POST", R(viejo, "/anular"), { motivo: A.motivo })).json.codigo, "confirmacion"); assert.equal((await pedro.llamar("POST", R(viejo, "/anular"), A)).status, 403);
    // auditoría: el rechazo queda registrado SIN el texto del motivo
    const aud = await bd.filas<{ datos: string }>("select datos::text as datos from public.auditoria where accion = 'digifact_test.anulacion_fuera_de_plazo'"); assert.ok(aud.length >= 1); assert.ok(!JSON.stringify(aud).includes(A.motivo)); const dato = (t: string): J => { let x: unknown = JSON.parse(t); if (typeof x === "string") x = JSON.parse(x); return x as J; };   // PostgreSQL real puede guardar el objeto como cadena JSON
    assert.equal(dato(aud[0].datos).regla, "cf"); assert.equal(dato(aud[0].datos).estado, "vencido");

    // ---- 2. PARÁMETROS DE LA PLATAFORMA (tabla): con 5 días el mismo documento ya está en plazo y se anula; en la SIGUIENTE petición
    await poner(bd, "anulacion_cf_dias", 5); assert.equal((await plazo(viejo))?.estado, "vigente");
    const ok = await ana.llamar("POST", R(viejo, "/anular"), A); assert.equal(ok.status, 200, ok.texto); assert.equal(ok.json.anulacion.estado, "anulada"); assert.equal(cancelaciones.length, antesC + 1); assert.equal(await estado(viejo), "anulado"); await poner(bd, "anulacion_cf_dias", null);
    assert.equal(await plazo(viejo), null, "anulado: el panel ya no recibe plazo");

    // ---- 3. EMITIDO HOY: vigente hasta mañana (CF); con NIT, el límite del IVA; la sugerencia no aparece mientras haya plazo
    const hoyCf = await certificarNuevo(cf, hoy), p3 = await plazo(hoyCf); assert.equal(p3?.estado, "vigente"); assert.equal(p3?.venceDia, sumarDias(hoy, 1)); assert.equal(p3?.sugerencia, undefined);
    assert.equal(await plazo(hoyCf).then((x) => x?.hoy), hoy);
    const conNit = await certificarNuevo(nitCli, hoy); const p3b = await plazo(conNit); assert.equal(p3b?.regla, "iva"); assert.equal(p3b?.estado, "vigente"); const sinFer = p3b!.venceDia as string;

    // ---- 4. FERIADOS de la variable de entorno: el último día hábil retrocede cuando coincide con un feriado configurado; una lista no válida se ignora CON aviso y el plazo sigue aplicándose
    ENV.FEL_ANULACION_FERIADOS = sinFer; const p4 = await plazo(conNit); assert.ok((p4!.venceDia as string) < sinFer, `con ${sinFer} como feriado el límite retrocede (${p4!.venceDia})`); assert.ok(p4!.advertencias.some((a: string) => a.includes("1 feriado")));
    ENV.FEL_ANULACION_FERIADOS = "no-es-fecha, 2026-02-30"; const p4b = await plazo(conNit); assert.equal(p4b?.venceDia, sinFer, "lista no válida: se ignora"); assert.ok(p4b!.advertencias.some((a: string) => a.includes("feriados")));
    delete ENV.FEL_ANULACION_FERIADOS;

    // ---- 5. margen en días de la plataforma (no CF): restar días adelanta el límite, y puede dejar el documento fuera de plazo sin tocar nada
    await poner(bd, "anulacion_margen_dias", 28); const p5 = await plazo(conNit); assert.equal(p5?.venceDia, sumarDias(sinFer, -28)); await poner(bd, "anulacion_margen_dias", null);
    assert.equal((await plazo(conNit))?.venceDia, sinFer, "al quitar el parámetro vuelve la omisión");
  } finally { await cerrar(); }
} });

Deno.test("lectura de parámetros: filas → parámetros (1/0, modos, números); lo que no se entiende pasa TAL CUAL para que la validación avise; feriados de la variable de entorno; sin tabla o sin permiso = omisión", async () => {
  assert.deepEqual(parametrosDeFilas([]), {});
  assert.deepEqual(parametrosDeFilas([{ clave: "anulacion_plazo_aplicar", valor: "1" }, { clave: "anulacion_iva_modo", valor: "2" }, { clave: "anulacion_margen_dias", valor: "3" }, { clave: "anulacion_margen_seg", valor: "45.0" }, { clave: "anulacion_cf_dias", valor: "2" }]), { aplicar: true, modoIva: "ultimo_dia_calendario", margenDias: 3, margenSegundos: 45, cfDiasDespues: 2 });
  assert.deepEqual(parametrosDeFilas([{ clave: "anulacion_plazo_aplicar", valor: "0" }, { clave: "anulacion_iva_modo", valor: "0" }]), { aplicar: false, modoIva: "fin_mes_emision" }); assert.equal(parametrosDeFilas([{ clave: "anulacion_iva_modo", valor: "1" }]).modoIva, "ultimo_dia_habil");
  const malo = parametrosDeFilas([{ clave: "anulacion_plazo_aplicar", valor: "2" }, { clave: "anulacion_iva_modo", valor: "7" }, { clave: "anulacion_margen_dias", valor: "1.5" }, { clave: "anulacion_cf_dias", valor: "abc" }, { clave: "otra_clave", valor: "1" }]);
  assert.deepEqual(malo, { aplicar: "2", modoIva: "7", margenDias: "1.5", cfDiasDespues: "abc" } as never, "no se interpreta «a la buena»");
  const fake = (rows: { clave: string; valor: string }[]) => ({ filas: async () => rows }) as unknown as BdDemo;
  assert.deepEqual(await leerParametrosPlazo(fake([{ clave: "anulacion_cf_dias", valor: "3" }]), () => undefined), { cfDiasDespues: 3 });
  assert.deepEqual(await leerParametrosPlazo(fake([]), (k) => k === "FEL_ANULACION_FERIADOS" ? "2026-12-25, 2026-06-30;2026-01-01" : undefined), { feriados: ["2026-12-25", "2026-06-30", "2026-01-01"] });
  assert.deepEqual(await leerParametrosPlazo({ filas: async () => { throw new Error("relation does not exist"); } } as unknown as BdDemo, () => undefined), {}, "sin tabla o sin permiso: omisión");
});

Deno.test({ name: "la fábrica del despliegue conecta los feriados de FEL_ANULACION_FERIADOS al servicio aunque no haya base de parámetros", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const ENV: Record<string, string> = { FEL_DIGIFACT_TEST: "habilitado", FEL_DIGIFACT_TEST_EMPRESA: EMPRESA, DIGIFACT_TEST_USERNAME: "USUARIO_TEST", DIGIFACT_TEST_PASSWORD: CLAVE, DIGIFACT_TEST_NIT: "5888492", FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(DATOS), FEL_DIGIFACT_TEST_HUELLA: await huellaEmisor(DATOS), FEL_DIGIFACT_AUTORIZA_REFERENCIA: "CICLO-TEST" };
  const almacen = AlmacenGtMemoria.persistenteSimulado(); const hoy = hoyGt(new Date());
  const op: OperacionGt = { id: "op-1", empresaId: EMPRESA, documentoId: "d1", referencia: "11111111-2222-4333-8444-555555555555", hash: "h", huellaEmisor: "x", fechaEmision: `${hoy}T10:00:00-06:00`, establecimiento: 2, total: "100", estado: "certificada", creada: 0, actualizada: 0, actorId: "u", intentoDelDocumento: 1, intentosConciliacion: 0, resultado: { autorizacion: "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764", serie: "A", numero: "1" } };
  await almacen.crear(op);
  const doc = { id: "d1", empresaId: EMPRESA, estadoPreparacion: "revisado", estadoFiscal: "certificado", receptor: { tipoId: "NIT" as const, id: "44653948", nombre: "R" }, tipoDte: "FACT", lineas: [] };
  const ctx = { empresaId: EMPRESA, actorId: "u", permisos: ["fiscal.ver"] };
  const s0 = (await crearDigifactDesdeEntorno((k) => ENV[k], { almacen })).servicio!, sinFer = (await s0.plazoAnulacion(ctx, doc))!.venceDia!;
  const s1 = (await crearDigifactDesdeEntorno((k) => ({ ...ENV, FEL_ANULACION_FERIADOS: sinFer })[k], { almacen })).servicio!; const p1 = (await s1.plazoAnulacion(ctx, doc))!;
  assert.ok(p1.venceDia! < sinFer, "el feriado de la variable de entorno llegó al servicio"); assert.ok(p1.advertencias.some((a) => a.includes("1 feriado")));
  // con el lector de parámetros de la base y los feriados de entorno, ambos se combinan (los de entorno no se pierden)
  const s2 = (await crearDigifactDesdeEntorno((k) => ({ ...ENV, FEL_ANULACION_FERIADOS: sinFer })[k], { almacen, parametrosPlazoAnulacion: async () => ({ margenDias: 1 }) })).servicio!; const p2 = (await s2.plazoAnulacion(ctx, doc))!;
  assert.ok(p2.venceDia! < p1.venceDia!, "margen de 1 día sobre el límite con feriado"); assert.ok(p2.advertencias.some((a) => a.includes("1 día(s) de margen")));
} });

Deno.test({ name: "propuesta de parámetros (docs/migracion-plazo-anulacion): sus valores coinciden con los de omisión del código, es idempotente y la reversión quita solo sus cinco filas", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, cerrar } = await crearBase();
  try {
    const dir = new URL("../../docs/migracion-plazo-anulacion/", import.meta.url), sql = await Deno.readTextFile(new URL("20261129000100_fel_parametros_plazo_anulacion.sql", dir)), rev = await Deno.readTextFile(new URL("reversion.sql", dir));
    const claves = ["anulacion_plazo_aplicar", "anulacion_iva_modo", "anulacion_margen_dias", "anulacion_margen_seg", "anulacion_cf_dias"]; for (const k of claves) await poner(bd, k, null);
    const total = async () => Number((await bd.filas<{ n: string }>("select count(*)::text as n from public.plataforma_parametros"))[0].n), antes = await total();
    assert.deepEqual(await leerParametrosPlazo(bd, () => undefined), {}, "sin la migración no hay claves: el servidor usa la omisión");
    await bd.ejecutar(sql); await bd.ejecutar(sql);   // idempotente
    assert.equal(await total(), antes + 5, "cinco filas, sin repetir");
    const n = normalizarParametrosPlazo(await leerParametrosPlazo(bd, () => undefined));
    assert.deepEqual(n.advertencias, [], "los valores de la propuesta son válidos"); assert.deepEqual(n.parametros, { ...PARAMETROS_PLAZO_ANULACION_POR_OMISION }, "la propuesta y el código parten del MISMO valor");
    await poner(bd, "anulacion_cf_dias", 3); await bd.ejecutar(sql); assert.equal((await leerParametrosPlazo(bd, () => undefined)).cfDiasDespues, 3, "volver a aplicarla NO pisa un valor ya ajustado");
    await bd.ejecutar(rev); assert.equal(await total(), antes, "la reversión deja la tabla como estaba (las demás filas se conservan)"); assert.deepEqual(await leerParametrosPlazo(bd, () => undefined), {});
  } finally { await cerrar(); }
} });
