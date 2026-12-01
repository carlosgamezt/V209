// PRUEBA HOSPEDADA del rol EMISOR con aal1 (política de autenticación por rol, M-Z2), contra la página publicada de nexa-fel-test (solo TEST; documentos de PRUEBA sin valor fiscal; SIN correo):
//   FEL_PRUEBA_URL=https://<página>.pages.dev FEL_PRUEBA_EMISOR='correo|clave' FEL_PRUEBA_ADMIN='correo|clave' deno run -A nube/prueba_emisor_aal1.ts
// Recorre por HTTP real (BFF /api/auth/login, cookies HttpOnly): el emisor entra SIN inscribir TOTP → ve solo su empresa → crea un borrador de PRUEBA → lo revisa → prepara → CERTIFICA en Digifact TEST (sin correo) → XML/PDF.
// El administrador de la misma empresa, sin factor, NO entra a la aplicación (el rol exige MFA). No imprime contraseñas, tokens ni cookies.
import { JarraCookies } from "./jarra_cookies.ts";
const url = (Deno.env.get("FEL_PRUEBA_URL") ?? "").replace(/\/$/, ""); if (!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(url) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) { console.error("FEL_PRUEBA_URL debe ser la página https://….pages.dev de pruebas."); Deno.exit(1); }
const par = (n: string) => { const [correo, clave] = (Deno.env.get(n) ?? "").split("|"); return { correo, clave }; };
const emisor = par("FEL_PRUEBA_EMISOR"), admin = par("FEL_PRUEBA_ADMIN"), emisorB = par("FEL_PRUEBA_EMISOR_B"); if (!emisor.correo || !emisor.clave || !admin.correo || !admin.clave) { console.error("Faltan FEL_PRUEBA_EMISOR / FEL_PRUEBA_ADMIN (correo|clave)."); Deno.exit(1); }
const fallos: string[] = []; const ok = (c: boolean, m: string) => { console.log(`${c ? "OK   " : "FALLO"} ${m}`); if (!c) fallos.push(m); };
type J = Record<string, any>; // deno-lint-ignore no-explicit-any
class Cli { jarra = new JarraCookies();
  async ll(m: string, ruta: string, cuerpo?: unknown) {
    const r = await fetch(url + ruta, { method: m, redirect: "manual", headers: { "x-demo": "1", "content-type": "application/json", ...(this.jarra.cabecera() ? { cookie: this.jarra.cabecera() } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    this.jarra.guardar(r.headers.getSetCookie()); const buf = new Uint8Array(await r.arrayBuffer()); let json: J = {}; try { json = JSON.parse(new TextDecoder().decode(buf)); } catch { /* binario */ }
    return { status: r.status, json, buf };
  }
  entrar(p: { correo: string; clave: string }) { return this.ll("POST", "/api/auth/login", { correo: p.correo, clave: p.clave }); } }
const hoyGt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());

// ---- 0) un borrador de la OTRA empresa (lo crea su emisor): el emisor de la primera no debe poder distinguirlo de un documento inexistente
let docOtraEmpresa = "";
if (emisorB.correo && emisorB.clave) {
  const b0 = new Cli(); const l0 = await b0.entrar(emisorB);
  if (l0.json.autenticado === true) { const e0 = ((await b0.ll("GET", "/api/estado")).json.establecimientos ?? []) as J[];
    const d0 = await b0.ll("POST", "/api/documentos", { cliente_nuevo: { tipo_identificacion: "CF", numero_identificacion: "CF", nombre: "Consumidor Final" }, establecimiento_id: e0[0]?.id, fecha: hoyGt, observaciones: "PRUEBA otra empresa", lineas: [{ descripcion: "Servicio de la otra empresa", cantidad: "1", precio_unitario: "10.00" }] });
    docOtraEmpresa = d0.status === 200 ? String(d0.json.documento?.id ?? "") : ""; await b0.ll("POST", "/api/auth/logout", {}); }
  ok(!!docOtraEmpresa, "se creó un borrador en la OTRA empresa para la prueba de aislamiento");
}
// ---- 1) el emisor entra con correo y contraseña, SIN inscripción de TOTP
const e = new Cli(); const le = await e.entrar(emisor);
ok(le.status === 200 && le.json.autenticado === true, "emisor: entra con correo y contraseña (aal1)");
ok(!le.json.mfa_inscripcion && !le.json.mfa_requerido, "emisor: NO se le pide inscribir ni usar TOTP");
if (!(le.status === 200 && le.json.autenticado === true)) { console.error("No se continúa: el emisor no pudo entrar.", { status: le.status, codigo: le.json.codigo }); Deno.exit(1); }
// ---- 2) alcance: solo su empresa
const est = (await e.ll("GET", "/api/estado")); ok(est.status === 200, `emisor: /api/estado responde 200 (HTTP ${est.status}${est.status === 200 ? "" : ` · ${String(est.json.codigo ?? "").slice(0, 40)} · ${String(est.json.mensaje ?? "").slice(0, 120)}`})`);
{ // regresión corregida: las consultas de NIT y CUI deben ir a Digifact TEST (origen digifact_test), nunca al simulador (solo se registra el origen, nunca NIT, CUI ni nombres)
  const rn = await e.ll("POST", "/api/receptores/nit", { nit: "1000000-9" }); ok(rn.status === 200 && rn.json.origen === "digifact_test" && rn.json.simulado === false, `consulta de NIT: origen=${String(rn.json.origen)} simulado=${String(rn.json.simulado)} (HTTP ${rn.status})`);
  const rc = await e.ll("POST", "/api/receptores/cui", { cui: "2000000000101" }); ok(rc.status === 200 && rc.json.origen === "digifact_test" && rc.json.simulado === false, `consulta de CUI: origen=${String(rc.json.origen)} simulado=${String(rc.json.simulado)} (HTTP ${rc.status})`); }
const estab = (est.json.establecimientos ?? []) as J[]; ok(estab.length >= 1 && estab.every((x) => !/Sucursal B/i.test(String(x.nombre))), `emisor: ve solo los establecimientos de su empresa (${estab.length})`);
{ const inexistente = await e.ll("GET", "/api/documentos/00000000-0000-4000-8000-0000000000ff"); ok(inexistente.status === 404 && !inexistente.json.documento, `emisor: un documento INEXISTENTE responde 404 genérico (HTTP ${inexistente.status} ${String(inexistente.json.codigo ?? "").slice(0, 30)} detalle ${String(inexistente.json.detalle ?? "-").slice(0, 60)})`);
  if (docOtraEmpresa) { const ajeno = await e.ll("GET", `/api/documentos/${docOtraEmpresa}`); ok(ajeno.status === 404 && !ajeno.json.documento, `emisor: un documento de OTRA empresa responde 404 (HTTP ${ajeno.status})`);
    ok(JSON.stringify(ajeno.json) === JSON.stringify(inexistente.json), "la respuesta de un documento ajeno es IDÉNTICA a la de uno inexistente (no revela que existe)");
    ok((await e.ll("POST", `/api/documentos/${docOtraEmpresa}/estado`, { estado: "revisado", version: 1 })).status === 404, "emisor: tampoco puede cambiar el estado de un documento ajeno (404)"); } }
const dg = (await e.ll("GET", "/api/digifact/estado")).json;
ok(dg.habilitado === true && dg.ambiente === "TEST" && dg.produccion === "bloqueada" && dg.certificacion === true, "Digifact: habilitado SOLO en TEST, producción bloqueada");
if (fallos.length) { console.error(`\nNo se continúa: ${fallos.length} condición(es) previas fallaron.`, fallos); Deno.exit(1); }
// ---- 3) crea, revisa, prepara y CERTIFICA en Digifact TEST (sin correo)
const cliente = ((await e.ll("GET", "/api/estado")).json.clientes ?? []).find((c: J) => c.tipo_identificacion === "CF");
const d = await e.ll("POST", "/api/documentos", { ...(cliente ? { cliente_id: cliente.id } : { cliente_nuevo: { tipo_identificacion: "CF", numero_identificacion: "CF", nombre: "Consumidor Final" } }), establecimiento_id: estab[0].id, fecha: hoyGt, observaciones: "PRUEBA TEST emisor aal1", lineas: [{ descripcion: "Servicio de prueba TEST (emisor aal1)", cantidad: "1", precio_unitario: "100.00" }] });
ok(d.status === 200, `emisor: crea el borrador de PRUEBA (HTTP ${d.status}${d.status === 200 ? "" : " " + String(d.json.codigo ?? d.json.error ?? "").slice(0, 60)})`);
if (d.status === 200) {
  const id = d.json.documento.id as string;
  { const r = await e.ll("POST", `/api/documentos/${id}/estado`, { estado: "revisado", version: d.json.documento.version }); ok(r.status === 200, `emisor: lo marca como revisado (HTTP ${r.status}${r.status === 200 ? "" : ` · ${String(r.json.codigo ?? "").slice(0, 40)} · ${String(r.json.mensaje ?? "").slice(0, 140)}`})`); }
  const prep = await e.ll("POST", `/api/documentos/${id}/digifact/preparar`, {}); ok(prep.status === 200 && !!prep.json.referencia, `emisor: lo prepara (HTTP ${prep.status}; no se envía nada${prep.status === 200 ? "" : ` · ${String(prep.json.codigo ?? "").slice(0, 40)} · ${String(prep.json.mensaje ?? "").slice(0, 140)} · detalle ${String(prep.json.detalle ?? "-").slice(0, 120)}`})`);
  if (prep.status === 200) {
    const cer = await e.ll("POST", `/api/documentos/${id}/digifact/certificar`, { operacionId: prep.json.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: prep.json.referencia, huellaEmisor: prep.json.huellaEmisor });
    const op = cer.json.operacion ?? {}, res = op.resultado ?? {};
    console.log(`      (certificar: HTTP ${cer.status}, estado ${op.estado ?? "?"}${cer.json.codigo ? `, código ${String(cer.json.codigo).slice(0, 40)}` : ""}${cer.json.error ? `, ${String(cer.json.error.tipo ?? "")}: ${String(cer.json.error.mensaje ?? "").slice(0, 120)}` : ""})`);
    ok(op.estado === "certificada", "EMISOR CON aal1: certificada por Digifact TEST");
    if (op.estado === "certificada") {
      ok(!!res.autorizacion && !String(res.autorizacion).toUpperCase().startsWith("SIM-"), "el certificador entregó una autorización real de TEST (no simulada)");
      const xml = await e.ll("GET", `/api/documentos/${id}/digifact/xml`); ok(xml.status === 200 && /<(\w+:)?GranTotal>/.test(new TextDecoder().decode(xml.buf)), "emisor: XML certificado descargable");
      const pdf = await e.ll("GET", `/api/documentos/${id}/digifact/pdf`); ok(pdf.status === 200 && new TextDecoder().decode(pdf.buf.slice(0, 4)) === "%PDF", "emisor: PDF del certificador descargable");
      const otra = await e.ll("POST", `/api/documentos/${id}/digifact/certificar`, { operacionId: prep.json.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: prep.json.referencia, huellaEmisor: prep.json.huellaEmisor });
      ok(otra.json.reutilizada === true, "certificar de nuevo NO reenvía (misma autorización)");
    }
  }
}
// ---- 4) lo que el emisor NO puede (a nivel de rutas; la matriz completa por función de la base la comprueba el flujo con SQL)
for (const [ruta, cuerpo] of [["/api/digifact/anular", {}], ["/api/auth/invitaciones", { correo: "x@nexa-test.example", rol: "emisor" }]] as const) {
  const r = await e.ll("POST", ruta, cuerpo); ok(r.status !== 200, `emisor: ${ruta} NO se atiende como éxito (HTTP ${r.status})`); }
await e.ll("POST", "/api/auth/logout", {});
// ---- 4b) aislamiento multiempresa: el emisor de la OTRA empresa ve solo lo suyo y no puede leer los documentos de la primera
if (emisorB.correo && emisorB.clave) {
  const b = new Cli(); const lb = await b.entrar(emisorB); ok(lb.status === 200 && lb.json.autenticado === true, "emisor de la otra empresa: entra con correo y contraseña");
  const eb = ((await b.ll("GET", "/api/estado")).json.establecimientos ?? []) as J[]; ok(eb.length >= 1 && eb.every((x) => !estab.some((y) => y.id === x.id)), "emisor de la otra empresa: ningún establecimiento coincide con los de la primera");
  const docsB = ((await b.ll("GET", "/api/documentos")).json ?? []) as J[]; ok(Array.isArray(docsB) && docsB.every((x) => !String(x.observaciones ?? "").includes("emisor aal1")), "emisor de la otra empresa: no ve los documentos de la primera");
  await b.ll("POST", "/api/auth/logout", {}); }
// ---- 5) un administrador sin factor sigue necesitando MFA: no entra a la aplicación
const a = new Cli(); const la = await a.entrar(admin);
ok(la.status === 200 && la.json.autenticado !== true && (la.json.mfa_inscripcion === true || la.json.mfa_requerido === true), "administrador: la contraseña sola NO basta (su rol exige TOTP / aal2)");
ok((await a.ll("GET", "/api/estado")).status === 403 || (await a.ll("GET", "/api/estado")).status === 401, "administrador sin factor: la aplicación no sirve datos");
if (fallos.length) { console.error(`\n${fallos.length} comprobación(es) fallaron:`, fallos); Deno.exit(1); }
console.log("\nPRUEBA HOSPEDADA DEL EMISOR CON aal1 OK (Digifact TEST; sin correo; sin valor fiscal)");
