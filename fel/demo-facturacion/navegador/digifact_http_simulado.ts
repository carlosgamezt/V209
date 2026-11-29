// DIGIFACT TEST SIMULADO A NIVEL HTTP, DENTRO DEL NAVEGADOR (Web Worker). Es el «fetchImpl» que se inyecta en el cliente real de Digifact (proveedores/src/digifact_gt.ts):
// el código de NEXA FEL que certifica, consulta y anula es el MISMO del producto; solo cambia quién contesta. Nada sale a la red: la función no usa fetch() ni sockets, y
// rechaza cualquier host distinto de testnucgt.digifact.com (que tampoco se contacta: lo contesta este archivo).
// Contrato que responde (el mismo de tests/certificar_desde_app_test.ts y tests/anulacion_digifact_api_test.ts):
//   POST /login/get_token · POST /v2/transform/nuc_json (certificar) · GET /GetDocument (descargar XML/PDF) · GET /Shared (por DTE y reporte de acuses) · POST /CancelFelGT (anular).
// El «servidor» recuerda lo certificado y anulado en la tabla public.nav_sim_digifact de la base local (así sobrevive a la recarga en el modo IndexedDB y la consulta por referencia funciona).
// Todo lo que produce lleva «SIMULADO - SIN VALOR FISCAL»; las autorizaciones son GUID aleatorios que NO existen en SAT.
// @ts-nocheck
const enc = new TextEncoder(), HOST = "testnucgt.digifact.com", RAYA = "SIMULADO - SIN VALOR FISCAL";
const b64u = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const aB64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return btoa(s); };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** PDF mínimo pero VÁLIDO (con tabla xref), una página, texto en Helvetica. */
export function pdfSimulado(lineas) {
  const limpio = (t) => String(t).replace(/[^\x20-\x7e]/g, "?").replace(/[()\\]/g, "");
  const flujo = `BT /F1 12 Tf 40 760 Td 16 TL ${lineas.map((l) => `(${limpio(l)}) Tj T*`).join(" ")} ET`;
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${flujo.length}>>\nstream\n${flujo}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let s = "%PDF-1.4\n"; const pos = [];
  objs.forEach((o, i) => { pos.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length; s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return enc.encode(s);
}

export async function prepararTablaSimulador(bd) {
  await bd.ejecutar("create table if not exists public.nav_sim_digifact (aut text primary key, ref text not null, serie text not null, numero text not null, tipo text not null default 'FACT', fecha text not null, total text, xml text not null, pdf text not null, anulado boolean not null default false)");
}

/** @param bd base local (filas/ejecutar). Devuelve un `fetch` que contesta como Digifact TEST. */
export function crearFetchDigifactSimulado(bd) {
  const TOKEN = () => `${b64u({ alg: "HS256" })}.${b64u({ sub: "simulado", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-simulada-sin-valor`;
  return async (url, init) => {
    const u = new URL(String(url)); if (u.hostname !== HOST) throw new TypeError("Failed to fetch");   // jamas otro destino
    const p = u.pathname;
    if (p.endsWith("/login/get_token")) return json({ Token: TOKEN() });
    if (p.endsWith("/v2/transform/nuc_json")) {
      const nuc = JSON.parse(String(init?.body ?? "{}")), ref = String(nuc?.AdditionalDocumentInfo?.AdditionalInfo?.[0]?.Code ?? "");
      const previo = (await bd.filas("select aut, serie, numero, fecha, xml, pdf from public.nav_sim_digifact where ref = $1", [ref]))[0];
      if (previo) return json({ code: "1", message: "Proceso de certificacion realizado correctamente!", authNumber: previo.aut, batch: previo.serie, serial: previo.numero, enrolledTimeStamp: previo.fecha, responseData1: previo.xml, responseData3: previo.pdf });   // misma referencia: mismo resultado (idempotente)
      const aut = crypto.randomUUID().toUpperCase(), n = Number((await bd.filas("select count(*)::int as n from public.nav_sim_digifact"))[0].n) + 1, serie = "SIM" + String(1000 + Math.floor(n / 1000)), numero = String(100000000 + n), fecha = new Date().toISOString().slice(0, 19);
      const total = String(nuc?.Totals?.GrandTotal ?? nuc?.GrandTotal ?? "");
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${RAYA} · Digifact TEST simulado en el navegador -->\n<dte:GTDocumento Version="0.1" xmlns:dte="http://www.sat.gob.gt/dte/fel/0.2.0"><dte:SAT ClaseDocumento="dte"><dte:DTE ID="DatosCertificados"><dte:DatosEmision ID="DatosEmision"><dte:Comentario>${RAYA}</dte:Comentario></dte:DatosEmision><dte:Certificacion><dte:NumeroAutorizacion Numero="${numero}" Serie="${serie}">${aut}</dte:NumeroAutorizacion><dte:FechaHoraCertificacion>${fecha}</dte:FechaHoraCertificacion></dte:Certificacion></dte:DTE></dte:SAT></dte:GTDocumento>`;
      const pdf = pdfSimulado([RAYA, "Digifact TEST SIMULADO (en el navegador)", `Autorizacion: ${aut}`, `Serie: ${serie}  Numero: ${numero}`, `Fecha: ${fecha}`, `Referencia: ${esc(ref)}`, "Este documento NO existe en SAT."]);
      const x64 = btoa(unescape(encodeURIComponent(xml))), p64 = aB64(pdf);
      await bd.ejecutar("insert into public.nav_sim_digifact (aut, ref, serie, numero, fecha, total, xml, pdf) values ($1,$2,$3,$4,$5,$6,$7,$8)", [aut, ref, serie, numero, fecha, total, x64, p64]);
      return json({ code: "1", message: "Proceso de certificacion realizado correctamente!", authNumber: aut, batch: serie, serial: numero, enrolledTimeStamp: fecha, responseData1: x64, responseData3: p64 });
    }
    if (p.endsWith("/GetDocument")) {
      const aut = String(u.searchParams.get("AUTHNUMBER") ?? "").toUpperCase(), d = (await bd.filas("select xml, pdf from public.nav_sim_digifact where aut = $1", [aut]))[0];
      return json({ RESPONSE: d ? [{ ResponseData1: d.xml, ResponseData3: d.pdf }] : [] });
    }
    if (p.endsWith("/Shared")) {
      const d1 = u.searchParams.get("DATA1"), d2 = String(u.searchParams.get("DATA2") ?? "");
      if (d1 === "SHARED_GETDTEINFO") { const aut = (d2.split("|")[1] ?? "").toUpperCase(), d = (await bd.filas("select aut, serie, numero, fecha, total, anulado from public.nav_sim_digifact where aut = $1", [aut]))[0];
        return json({ RESPONSE: d ? [{ GUID: d.aut, SERIE: d.serie, NUMERO: d.numero, TIPO_DTE: "FACT", NIT_COMPRADOR: "CF", TOTAL: d.total || "0", FECHA_DE_EMISION: d.fecha, ESTATUS: d.anulado ? "ANULADO" : "" }] : [] }); }
      const filas = (await bd.filas("select aut, ref, serie, numero, fecha, total, anulado from public.nav_sim_digifact order by fecha desc limit 500")).map((d) => ({ GUID: d.aut, SERIE: d.serie, NUMERO: d.numero, TIPO_DTE: "FACT", FECHA_DE_CERTIFICACION: d.fecha, REFERENCIA_INTERNA: d.ref, ESTADO_ACUSE: "ACEPTADO_SAT", ACUSE_RECEPCION_ESTADO: "ACEPTADO_SAT", ANULADO: d.anulado ? "1" : "0", ESTATUS: d.anulado ? "ANULADO" : "", TOTAL: d.total || "0", NE: "1", NOMBRE: "SIMULADO" }));
      return json({ REQUEST_DATA: [{ Respuesta: filas.length ? "1" : "0" }], RESPONSE: filas });
    }
    if (p.endsWith("/CancelFelGT")) {
      const c = JSON.parse(String(init?.body ?? "{}")), aut = String(c.Autorizacion ?? "").toUpperCase(), d = (await bd.filas("select aut, anulado from public.nav_sim_digifact where aut = $1", [aut]))[0];
      if (!d) return json({ Codigo: "0", Mensaje: "El documento no existe (simulado)" });
      if (!d.anulado) await bd.ejecutar("update public.nav_sim_digifact set anulado = true where aut = $1", [aut]);
      return json({ Codigo: "1", Mensaje: "Anulación Exitosa (simulada)", Autorizacion: c.Autorizacion });
    }
    return json({ mensaje: "ruta no permitida (simulador)" }, 404);
  };
}
