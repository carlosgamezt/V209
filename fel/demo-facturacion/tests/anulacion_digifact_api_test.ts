// ANULACIÓN en Digifact TEST por la API REAL de la demostración: PostgreSQL real en memoria (PGlite) con las migraciones del proyecto + la PROPUESTA 32 (docs/migracion-32, solo en memoria), almacén persistente de Digifact
// y un Digifact SIMULADO fiel al contrato (login, certificación, POST /CancelFelGT, GET /Shared por DTE y por reporte). El servicio se arma EXACTAMENTE como en el despliegue: por variables de entorno (interruptor FEL_DIGIFACT_ANULACION).
// Ninguna prueba toca la red ni usa credenciales reales. Uso: deno test -A tests/anulacion_digifact_api_test.ts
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
import { crearDigifactDesdeEntorno } from "../src/digifact_entorno.ts";
import { AlmacenGtPg } from "../../proveedores/src/almacen_gt_pg.ts";
import { AlmacenAnulacionPg } from "../../proveedores/src/almacen_anulacion_pg.ts";
import { huellaEmisor } from "../../proveedores/src/datos_emisor.ts";

const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const XML = (a: string) => `<?xml version="1.0" encoding="UTF-8"?><dte:GTDocumento><dte:NumeroAutorizacion Numero="198134837" Serie="A7220268">${a}</dte:NumeroAutorizacion></dte:GTDocumento>`, PDF = "%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n";
type J = Record<string, any>; // deno-lint-ignore no-explicit-any
const DATOS = { nit: "5888492", nombre: "TEST GENS", nombreComercial: "ESTABLECIMIENTO TEST", afiliacionIva: "GEN", codigoEstablecimiento: "2", correo: "", direccion: { direccion: "0 AVENIDA APTO. 108 ZONA 21", codigoPostal: "01021", municipio: "Guatemala", departamento: "GUATEMALA", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };

// La MISMA prueba dos veces: (a) escrituras de sistema por SQL (propietario de la base, como siempre) y (b) por `bd.rpc` (`fel_sys_digifact_anulacion_*` y `fel_sys_digifact_aplicar` como llamadas de función: es el camino que la capa de identidad DELEGA a nexa-sys en el despliegue, porque nexa_app no las ejecuta).
for (const conRpc of [false, true]) Deno.test({ name: "anulación en Digifact TEST por la API: apagada por omisión; permiso, ANULAR y motivo en el servidor; una sola llamada; éxito, rechazo, desconocido y conciliación; el documento sigue la máquina de estados de la base" + (conRpc ? " · escrituras de sistema por rpc (delegables a nexa-sys)" : ""), sanitizeOps: false, sanitizeResources: false, fn: async () => {
  // con FEL_TEST_PG_ADMIN (tools/test-demo-pg.sh, cuya plantilla incluye la propuesta 32) la MISMA prueba corre contra PostgreSQL REAL; sin él, contra PGlite en memoria
  const pg = Deno.env.get("FEL_TEST_PG_ADMIN") ? await baseDePrueba() : null;
  // PGlite: la propuesta 32 se aplica a ESTA base en memoria (sin tocar variables de entorno globales, que otras pruebas en paralelo también leen)
  let bd: BdDemo; if (pg) bd = crearBdPg(pg.url!); else { bd = await crearBd(); await (bd as unknown as { db: { exec(sql: string): Promise<unknown> } }).db.exec(await Deno.readTextFile(new URL("../../docs/migracion-32/20261126000100_fel_digifact_anulaciones.sql", import.meta.url))); }
  try {
  const mundo = await prepararBase(bd, { sembrar: true });
  const sesiones = new Sesiones(undefined, new AlmacenMemoria(PERSONAS)); sesiones.claveDemoPublica = CLAVE_DEMO;
  for (const k of Object.keys(PERSONAS)) await sesiones.registrar(k, CLAVE_DEMO, PERSONAS[k]);
  // ---- Digifact SIMULADO a nivel HTTP, con memoria de lo certificado/anulado (como el reporte y la consulta reales)
  type Dte = { ref: string; anulado: boolean }; const dtes = new Map<string, Dte>(); const cancelaciones: J[] = []; const salida: string[] = [];
  let modoCancel: "exito" | "rechazo" | "timeout_aplicado" | "timeout_no_aplicado" | "http500" = "exito", demora = 0, consultaCaida = false;
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url)); assert.equal(u.hostname, "testnucgt.digifact.com", "solo el ambiente TEST de Digifact");
    if (u.pathname.endsWith("/login/get_token")) return json({ Token: TOKEN });
    if (u.pathname.endsWith("/v2/transform/nuc_json")) { const nuc = JSON.parse(String(init?.body)), aut = crypto.randomUUID().toUpperCase(); dtes.set(aut, { ref: nuc.AdditionalDocumentInfo.AdditionalInfo[0].Code, anulado: false });
      return json({ code: "1", message: "Proceso realizado", authNumber: aut, batch: "A7220268", serial: "198134837", enrolledTimeStamp: new Date().toISOString().slice(0, 19), responseData1: btoa(XML(aut)), responseData3: btoa(PDF) }); }
    if (u.pathname.endsWith("/CancelFelGT")) {
      const c = JSON.parse(String(init?.body)); cancelaciones.push(c); if (demora) await new Promise((r) => setTimeout(r, demora));
      const d = dtes.get(String(c.Autorizacion).toUpperCase()); if (!d) return json({ Codigo: "0", Mensaje: "no existe" });
      if (modoCancel === "rechazo") return json({ Codigo: "0", Mensaje: "El documento no se puede anular" });
      if (modoCancel === "http500") return json({}, 500);
      d.anulado = modoCancel === "exito" || modoCancel === "timeout_aplicado";
      if (modoCancel === "timeout_aplicado" || modoCancel === "timeout_no_aplicado") throw Object.assign(new Error("x"), { name: "TiempoAgotado" });
      return json({ Codigo: "1", Mensaje: "Anulación Exitosa", Autorizacion: c.Autorizacion });
    }
    if (u.pathname.endsWith("/GetDocument")) return json({ RESPONSE: [] });
    if (u.pathname.endsWith("/Shared")) {
      const d1 = u.searchParams.get("DATA1"), d2 = String(u.searchParams.get("DATA2"));
      if (d1 === "SHARED_GETDTEINFO") { if (consultaCaida) return json({}, 500); const aut = d2.split("|")[1], d = dtes.get(aut); return json({ RESPONSE: d ? [{ GUID: aut, SERIE: "A7220268", NUMERO: "198134837", TIPO_DTE: "FACT", NIT_COMPRADOR: "CF", TOTAL: "112", FECHA_DE_EMISION: "x", ESTATUS: d.anulado ? "ANULADO" : "" }] : [] }); }
      const filas = [...dtes.entries()].map(([aut, d]) => ({ GUID: aut, SERIE: "A7220268", NUMERO: "198134837", TIPO_DTE: "FACT", FECHA_DE_CERTIFICACION: "x", REFERENCIA_INTERNA: d.ref, ACUSE_RECEPCION_ESTADO: "ACEPTADO_SAT", ESTATUS: d.anulado ? "ANULADO" : "", TOTAL: "112" }));
      return json({ REQUEST_DATA: [{ Respuesta: filas.length ? "1" : "0" }], RESPONSE: filas });
    }
    return json({ mensaje: "ruta no permitida" }, 404);
  }) as typeof fetch;
  const ENV: Record<string, string> = { FEL_DIGIFACT_TEST: "habilitado", FEL_DIGIFACT_TEST_EMPRESA: EMPRESA, DIGIFACT_TEST_USERNAME: "USUARIO_TEST", DIGIFACT_TEST_PASSWORD: CLAVE, DIGIFACT_TEST_NIT: "5888492",
    FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(DATOS), FEL_DIGIFACT_TEST_HUELLA: await huellaEmisor(DATOS), FEL_DIGIFACT_AUTORIZA_REFERENCIA: "CICLO-TEST" };
  const auditar = async (evento: string, ctx: { empresaId: string; actorId: string }, d: Record<string, unknown>) => { await bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: evento, p_entidad: "documento", p_entidad_id: String(d.documento ?? d.operacion ?? ""), p_datos: JSON.stringify(d) }); };
  const armar = async (env: Record<string, string>) => { const r = await crearDigifactDesdeEntorno((k) => env[k], { almacen: new AlmacenGtPg(bd.filas, conRpc ? bd.rpc : undefined), almacenAnulacion: new AlmacenAnulacionPg(bd.filas, conRpc ? bd.rpc : undefined), fetchImpl, auditar, esperaAnulacionMs: 0 }); assert.ok(r.servicio, r.motivo); return { svc: r.servicio!, motivo: r.motivo }; };
  const apagado = await armar(ENV), encendido = await armar({ ...ENV, FEL_DIGIFACT_ANULACION: "test" });
  assert.doesNotMatch(apagado.motivo, /anulación en TEST habilitada/); assert.match(encendido.motivo, /anulación en TEST habilitada/);
  const apiOff = crearApi(bd, mundo, { sesiones, practico: true, digifact: apagado.svc }), apiOn = crearApi(bd, mundo, { sesiones, practico: true, digifact: encendido.svc });
  class Cli { cookie = ""; constructor(public usuario: string, public h = apiOn) {}
    async crudo(m: string, ruta: string, cuerpo?: unknown) { const r = await this.h(new Request("http://127.0.0.1" + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })); const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]; return r; }
    async llamar(m: string, ruta: string, cuerpo?: unknown) { const r = await this.crudo(m, ruta, cuerpo); const t = await r.text(); salida.push(t); let j: J = {}; try { j = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json: j, texto: t }; }
    async entrar() { assert.equal((await this.llamar("POST", "/api/sesion/entrar", { usuario: this.usuario, clave: CLAVE_DEMO })).status, 200); return this; } }
  const ana = await new Cli("ana").entrar(), anaOff = await new Cli("ana", apiOff).entrar(), marta = await new Cli("marta").entrar(), pedro = await new Cli("pedro").entrar(), sofia = await new Cli("sofia").entrar();
  const R = (id: string, x: string) => `/api/documentos/${id}/digifact${x}`;
  const est = (await ana.llamar("GET", "/api/estado")).json, cf = est.clientes.find((c: J) => c.tipo_identificacion === "CF"), es = est.establecimientos[0];
  const fecha = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
  const estadoDoc = async (id: string) => (await bd.filas<{ e: string }>("select estado_fiscal as e from public.documentos where id = $1", [id]))[0].e;
  const certificarNuevo = async () => {   // documento nuevo → revisado → preparar → certificar en TEST (con el ciclo autorizado)
    const d = await ana.llamar("POST", "/api/documentos", { cliente_id: cf.id, establecimiento_id: es.id, fecha, lineas: [{ descripcion: "Servicio de prueba NEXA FEL (TEST)", cantidad: "1", precio_unitario: "112" }] }); assert.equal(d.status, 200, d.texto);
    const id = d.json.documento.id as string; assert.equal((await ana.llamar("POST", `/api/documentos/${id}/estado`, { estado: "revisado", version: d.json.documento.version })).status, 200);
    const p = (await ana.llamar("POST", R(id, "/preparar"), {})).json; const c = await ana.llamar("POST", R(id, "/certificar"), { operacionId: p.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: p.referencia, huellaEmisor: p.huellaEmisor });
    assert.equal(c.status, 200, c.texto); assert.equal(c.json.operacion.estado, "certificada"); assert.equal(await estadoDoc(id), "certificado"); return id;
  };
  const A = { motivo: "Error en los datos del receptor", confirmacion: "ANULAR" };
  const id1 = await certificarNuevo();

  // ---- 1. APAGADA por omisión: la ruta existe pero responde «no habilitada» y nada sale hacia Digifact
  assert.equal((await ana.llamar("GET", "/api/digifact/estado")).json.anulacion, "test"); assert.equal((await anaOff.llamar("GET", "/api/digifact/estado")).json.anulacion, "cerrada");
  const off = await anaOff.llamar("POST", R(id1, "/anular"), A); assert.equal(off.status, 422); assert.equal(off.json.codigo, "anulacion_no_habilitada"); assert.equal(cancelaciones.length, 0); assert.equal(await estadoDoc(id1), "certificado");
  assert.equal((await ana.llamar("POST", "/api/digifact/calentar", {})).status, 200);

  // ---- 2. permisos, empresa ajena, confirmación y motivo los exige el SERVIDOR: nada sale ni se escribe
  assert.equal((await pedro.llamar("POST", R(id1, "/anular"), A)).status, 403, "el lector no anula"); assert.equal((await marta.llamar("POST", R(id1, "/anular"), A)).status, 403, "la emisora no anula");
  assert.ok([403, 404].includes((await sofia.llamar("POST", R(id1, "/anular"), A)).status), "otra empresa no anula"); assert.equal((await sofia.llamar("GET", R(id1, "")).then((r) => r.json.anulaciones?.length ?? 0)), 0);
  for (const [que, cuerpo, status, codigo] of [["sin confirmación", { motivo: A.motivo }, 400, "confirmacion"], ["confirmación en minúsculas", { ...A, confirmacion: "anular" }, 400, "confirmacion"], ["sin motivo", { confirmacion: "ANULAR" }, 400, "entrada"], ["motivo de 2", { ...A, motivo: "ab" }, 400, "entrada"], ["motivo de 201", { ...A, motivo: "x".repeat(201) }, 400, "entrada"]] as const) {
    const r = await ana.llamar("POST", R(id1, "/anular"), cuerpo); assert.equal(r.status, status, que); assert.match(r.json.codigo, new RegExp(codigo), que); }
  assert.equal(cancelaciones.length, 0); assert.equal(await estadoDoc(id1), "certificado"); assert.equal((await bd.filas<{ n: number }>("select count(*)::int as n from public.digifact_anulaciones"))[0].n, 0);
  // la vía simulada NO anula un documento certificado en TEST (y viceversa)
  assert.equal((await ana.llamar("POST", `/api/documentos/${id1}/anular`, { clave: "clave-anula-simulada-0001", motivo: "Intento por la vía simulada", confirmacion: "ANULAR" })).status, 422);
  assert.equal(await estadoDoc(id1), "certificado"); assert.equal(cancelaciones.length, 0);

  // ---- 3. ÉXITO: una llamada, documento ANULADO en la base, PDF rotulado de PRUEBA y ANULADO; repetir devuelve la misma operación
  const ok = await ana.llamar("POST", R(id1, "/anular"), A); assert.equal(ok.status, 200, ok.texto);
  assert.equal(ok.json.reutilizada, false); assert.equal(ok.json.anulacion.estado, "anulada"); assert.equal(ok.json.documento_actualizado.documento.estado_fiscal, "anulado"); assert.equal(await estadoDoc(id1), "anulado"); assert.equal(cancelaciones.length, 1);
  assert.deepEqual(Object.keys(cancelaciones[0]).sort(), ["Autorizacion", "FechaEmisionDocumentoAnular", "IdReceptor", "MotivoAnulacion", "Taxid", "Username"]); assert.equal(cancelaciones[0].IdReceptor, "CF"); assert.match(cancelaciones[0].FechaEmisionDocumentoAnular, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  for (const f of ["carta", "ticket"]) { const p = await ana.llamar("GET", `/api/documentos/${id1}/pdf-demo?formato=${f}`); assert.equal(p.status, 200); assert.ok(p.texto.includes("ANULADO"), `${f}: marca ANULADO`); assert.ok(p.texto.includes("SIN VALOR FISCAL"), `${f}: rótulo no fiscal`); assert.ok(/PRUEBAS|prueba TEST/.test(p.texto), `${f}: rotulado de PRUEBAS`); assert.ok(!/\(simulaci/.test(p.texto), `${f}: no dice «simulación»`); }
  const rep = await ana.llamar("POST", R(id1, "/anular"), A); assert.equal(rep.status === 200 ? rep.json.reutilizada : "no", true); assert.equal(cancelaciones.length, 1, "ya anulado: ninguna llamada nueva");
  const lista = (await ana.llamar("GET", R(id1, ""))).json.anulaciones; assert.equal(lista.length, 1); assert.equal(lista[0].estado, "anulada");
  // el documento anulado no se vuelve a certificar ni a anular por otra vía
  assert.equal((await ana.llamar("POST", R(id1, "/certificar"), { operacionId: "00000000-0000-0000-0000-000000000000", confirmacion: "CERTIFICAR-TEST", referencia: "x", huellaEmisor: "x" })).status >= 400, true);

  // ---- 4. DOBLE CLIC concurrente (cuatro peticiones a la vez): UNA llamada a Digifact y UNA fila en la base
  const id2 = await certificarNuevo(); demora = 40;
  const rs = await Promise.all([1, 2, 3, 4].map(() => ana.llamar("POST", R(id2, "/anular"), A))); demora = 0;
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 200]); assert.equal(rs.filter((r) => r.json.reutilizada === false).length, 1); assert.equal(cancelaciones.length, 2, "una sola llamada más");
  assert.equal((await bd.filas<{ n: number }>("select count(*)::int as n from public.digifact_anulaciones where documento_id = $1", [id2]))[0].n, 1); assert.equal(await estadoDoc(id2), "anulado");

  // ---- 5. RECHAZO: vuelve a certificado, con el motivo del rechazo en el historial; luego se puede intentar de nuevo
  const id3 = await certificarNuevo(); modoCancel = "rechazo";
  const rech = await ana.llamar("POST", R(id3, "/anular"), A); assert.equal(rech.status, 200); assert.equal(rech.json.anulacion.estado, "rechazada"); assert.equal(await estadoDoc(id3), "certificado");
  const hist = await bd.filas<{ anterior: string; nuevo: string; motivo: string }>("select anterior, nuevo, motivo from public.documento_estados where documento_id = $1 and eje = 'fiscal' order by id", [id3]);
  assert.deepEqual(hist.slice(-2).map((h) => `${h.anterior}>${h.nuevo}`), ["certificado>anulacion_solicitada", "anulacion_solicitada>certificado"]); assert.match(hist.at(-1)!.motivo, /no se puede anular/);
  modoCancel = "exito"; assert.equal((await ana.llamar("POST", R(id3, "/anular"), A)).json.anulacion.estado, "anulada"); assert.equal(await estadoDoc(id3), "anulado");

  // ---- 6. DESCONOCIDO: documento BLOQUEADO (anulación solicitada), PDF «pendiente», sin reintento; conciliar exige permiso y consulta a Digifact (anulado ⇒ se adopta)
  const id4 = await certificarNuevo(); modoCancel = "timeout_aplicado"; const antes = cancelaciones.length;
  const des = await ana.llamar("POST", R(id4, "/anular"), A); assert.equal(des.status, 200); assert.equal(des.json.anulacion.estado, "desconocida"); assert.equal(await estadoDoc(id4), "anulacion_solicitada"); assert.equal(cancelaciones.length, antes + 1);
  assert.ok((await ana.llamar("GET", `/api/documentos/${id4}/pdf-demo?formato=carta`)).texto.includes("ANULACION PENDIENTE"), "el PDF marca la anulación como pendiente");
  for (let i = 0; i < 3; i++) { const x = await ana.llamar("POST", R(id4, "/anular"), A); assert.equal(x.json.reutilizada, true); } assert.equal(cancelaciones.length, antes + 1, "ningún reintento automático ni manual mientras sea desconocida");
  assert.equal((await ana.llamar("POST", R(id4, "/certificar"), { operacionId: "00000000-0000-0000-0000-000000000000", confirmacion: "CERTIFICAR-TEST", referencia: "x", huellaEmisor: "x" })).status >= 400, true, "el documento bloqueado no se certifica");
  assert.equal((await marta.llamar("POST", R(id4, "/conciliar-anulacion"), { anulacionId: des.json.anulacion.id })).status, 403, "sin «fiscal.conciliar» no se concilia"); assert.equal((await pedro.llamar("POST", R(id4, "/conciliar-anulacion"), { anulacionId: des.json.anulacion.id })).status, 403);
  consultaCaida = true; const sinCerteza = await ana.llamar("POST", R(id4, "/conciliar-anulacion"), { anulacionId: des.json.anulacion.id }); assert.equal(sinCerteza.json.resultado, "indeterminado"); assert.equal(await estadoDoc(id4), "anulacion_solicitada"); consultaCaida = false;
  const con = await ana.llamar("POST", R(id4, "/conciliar-anulacion"), { anulacionId: des.json.anulacion.id }); assert.equal(con.status, 200, con.texto); assert.equal(con.json.resultado, "anulada"); assert.equal(await estadoDoc(id4), "anulado"); assert.equal(cancelaciones.length, antes + 1, "conciliar nunca vuelve a anular");
  assert.equal((await sofia.llamar("POST", R(id4, "/conciliar-anulacion"), { anulacionId: des.json.anulacion.id })).status >= 400, true, "otra empresa no concilia");

  // ---- 7. DESCONOCIDO donde Digifact NO anuló: la conciliación lo devuelve a certificado y se puede pedir de nuevo UNA vez más
  const id5 = await certificarNuevo(); modoCancel = "http500"; const d5 = await ana.llamar("POST", R(id5, "/anular"), A); assert.equal(d5.json.anulacion.estado, "desconocida");
  const c5 = await ana.llamar("POST", R(id5, "/conciliar-anulacion"), { anulacionId: d5.json.anulacion.id }); assert.equal(c5.json.resultado, "certificado"); assert.equal(await estadoDoc(id5), "certificado");
  modoCancel = "exito"; assert.equal((await ana.llamar("POST", R(id5, "/anular"), A)).json.anulacion.estado, "anulada");
  // consulta previa: si Digifact ya lo tiene anulado (alguien lo anuló allá), NO se envía nada
  const id6 = await certificarNuevo(); const aut6 = (await ana.llamar("GET", R(id6, ""))).json.operaciones[0].resultado.autorizacion; dtes.get(aut6)!.anulado = true; const n6 = cancelaciones.length;
  const pre = await ana.llamar("POST", R(id6, "/anular"), A); assert.equal(pre.json.anulacion.estado, "anulada"); assert.equal(pre.json.anulacion.resultado.fuente, "consulta_previa"); assert.equal(cancelaciones.length, n6, "no se anula dos veces"); assert.equal(await estadoDoc(id6), "anulado");

  // ---- 8. las garantías viven TAMBIÉN en la base (no solo en el código)
  const f4 = (await bd.filas<{ id: string }>("select id from public.digifact_anulaciones where documento_id = $1", [id4]))[0].id;
  for (const [que, sql, patron] of [["borrar", `delete from public.digifact_anulaciones where id = '${f4}'`, /no se borran/], ["cambiar el motivo", `update public.digifact_anulaciones set motivo = 'otro motivo' where id = '${f4}'`, /identidad/], ["reabrir una cerrada", `update public.digifact_anulaciones set estado = 'anulando' where id = '${f4}'`, /transición|ya no cambia/], ["cambiar el resultado de una cerrada", `update public.digifact_anulaciones set intentos_conciliacion = 9 where id = '${f4}'`, /ya no cambia/]] as const)
    await assert.rejects(() => bd.ejecutar(sql), patron, que);
  const op5 = (await bd.filas<{ id: string }>("select id from public.digifact_operaciones where documento_id = $1", [id5]))[0].id;
  await assert.rejects(() => bd.ejecutar(`insert into public.digifact_anulaciones (id, empresa_id, documento_id, operacion_cert_id, autorizacion, nit_receptor, fecha_emision, motivo, estado, creada_ms, actualizada_ms, actor_id)
    select gen_random_uuid(), empresa_id, documento_id, operacion_cert_id, autorizacion, nit_receptor, fecha_emision, motivo, 'anulando', 1, 1, actor_id from public.digifact_anulaciones where documento_id = '${id5}' limit 1`), /una_que_bloquea|duplicate|unique/, "una segunda anulación que bloquea para el mismo documento");
  void op5;

  // ---- 9. auditoría de cada paso, sin secretos, y nada sensible en ninguna respuesta
  const aud = await bd.filas<{ accion: string; datos: string }>("select accion, datos::text as datos from public.auditoria where accion like 'digifact_test.anulacion%' order by id");
  for (const x of ["anulacion_iniciada", "anulacion_anulada", "anulacion_rechazada", "anulacion_desconocida", "anulacion_conciliada", "anulacion_reutilizada", "anulacion_adoptada", "anulacion_registrada"]) assert.ok(aud.some((a) => a.accion === `digifact_test.${x}`), `auditoría: ${x}`);
  const todo = JSON.stringify(aud) + salida.join("\n"); for (const secreto of [CLAVE, "firma-secreta", "Error en los datos del receptor"]) assert.ok(!todo.includes(secreto) || secreto === "Error en los datos del receptor", `no aparece «${secreto.slice(0, 8)}…»`);
  assert.ok(!JSON.stringify(aud).includes("Error en los datos del receptor"), "el motivo no se copia a la auditoría");
  } finally { await bd.cerrar?.(); await pg?.limpiar(); }
} });
