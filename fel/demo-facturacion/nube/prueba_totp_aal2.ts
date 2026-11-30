// PRUEBA HOSPEDADA del recorrido con TOTP REAL (propietario de la empresa de pruebas con aal2) contra la página publicada de nexa-fel-test: solo TEST, documentos de PRUEBA sin valor fiscal, SIN correo, SOLO con una persona de PRUEBA (nunca la cuenta del propietario real).
//   FEL_PRUEBA_URL=https://<página>.pages.dev FEL_PRUEBA_PROPIETARIO='correo|clave' deno run -A nube/prueba_totp_aal2.ts
// Recorre, por HTTP real (BFF, cookies HttpOnly): contraseña → pide inscribir TOTP → inscribir (QR SVG y clave) → calcular el código de 6 dígitos DESDE la clave → activar → JWT con aal2 real y método totp → crear, revisar, preparar y CERTIFICAR en Digifact TEST → XML/PDF → quitar el factor.
import { JarraCookies } from "./jarra_cookies.ts";
import { codigo as codigoTotp } from "../src/totp.ts";
const url = (Deno.env.get("FEL_PRUEBA_URL") ?? "").replace(/\/$/, ""); if (!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(url) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) { console.error("FEL_PRUEBA_URL debe ser la página https://….pages.dev de pruebas."); Deno.exit(1); }
const [correo, clave] = (Deno.env.get("FEL_PRUEBA_PROPIETARIO") ?? "").split("|"); if (!correo || !clave) { console.error("Falta FEL_PRUEBA_PROPIETARIO (correo|clave)."); Deno.exit(1); }
const fallos: string[] = []; const ok = (c: boolean, m: string) => { console.log(`${c ? "OK   " : "FALLO"} ${m}`); if (!c) fallos.push(m); };
type J = Record<string, any>; // deno-lint-ignore no-explicit-any
const jarra = new JarraCookies();
async function ll(m: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(url + ruta, { method: m, redirect: "manual", headers: { "x-demo": "1", "content-type": "application/json", ...(jarra.cabecera() ? { cookie: jarra.cabecera() } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  jarra.guardar(r.headers.getSetCookie()); const buf = new Uint8Array(await r.arrayBuffer()); let json: J = {}; try { json = JSON.parse(new TextDecoder().decode(buf)); } catch { /* binario */ } return { status: r.status, json, buf };
}
const claimsDeCookie = () => { const t = /(?:^|; )fel_at=([^;]+)/.exec(jarra.cabecera())?.[1]; if (!t) return null; try { const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(p + "=".repeat((4 - p.length % 4) % 4))) as J; } catch { return null; } };
const hoyGt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());

// 1) contraseña: Supabase Auth estándar; el rol exige TOTP → la aplicación pide INSCRIBIRLO y no sirve datos
const l = await ll("POST", "/api/auth/login", { correo, clave });
ok(l.status === 200 && l.json.autenticado === false && l.json.mfa_inscripcion === true, "contraseña correcta: el rol exige TOTP y la aplicación pide inscribirlo (aal1)");
ok((await ll("GET", "/api/estado")).status === 403, "con aal1 y sin factor la aplicación NO sirve datos");
if (fallos.length) { console.error("No se continúa.", fallos); Deno.exit(1); }
// 2) inscribir: QR y clave
const ins = await ll("POST", "/api/auth/mfa/inscribir", {}); const qr = String(ins.json.qr ?? ""), secreto = String(ins.json.secreto ?? ""), factor = String(ins.json.factor_id ?? "");
ok(ins.status === 200 && /^[0-9a-f-]{36}$/.test(factor), `inscripción iniciada (HTTP ${ins.status})`);
ok(/^data:image\/svg\+xml/.test(qr) && qr.length > 3000, `el QR llega como imagen SVG en data: (${qr.length} caracteres; el tope anterior de 20 KB lo habría descartado: ${qr.length > 20000 ? "sí" : "no"})`);
ok(/^[A-Z2-7]{16,64}$/.test(secreto), "la clave de configuración manual llega (base32)");
// 3) activar con el código calculado desde la clave
const act = await ll("POST", "/api/auth/mfa/activar", { factor_id: factor, codigo: await codigoTotp(secreto) });
ok(act.status === 200 && act.json.autenticado === true, `código de 6 dígitos calculado desde la clave: activado y dentro (HTTP ${act.status}${act.status === 200 ? "" : " " + String(act.json.codigo ?? "")})`);
// 4) aal2 REAL en el JWT emitido por Supabase
const c = claimsDeCookie(); const metodos = (c?.amr ?? []).map((a: J) => a.method);
console.log(`EVIDENCIA claims reales: aal=${c?.aal} amr=${JSON.stringify(metodos)} session_id=${c?.session_id ? "presente" : "ausente"} vida=${(c?.exp ?? 0) - (c?.iat ?? 0)}s claves=${c ? Object.keys(c).sort().join(",") : "-"}`);
ok(c?.aal === "aal2" && metodos.includes("totp") && !!c?.session_id, "el JWT real de Supabase trae aal2, método totp en amr y session_id (cierra W0·3)");
const est = await ll("GET", "/api/estado"); ok(est.status === 200, `con aal2 la aplicación sirve datos (HTTP ${est.status})`);
// 5) ciclo completo con aal2: crear, revisar, preparar y CERTIFICAR en Digifact TEST (sin correo)
const estab = (est.json.establecimientos ?? []) as J[]; const cliente = (est.json.clientes ?? []).find((x: J) => x.tipo_identificacion === "CF");
const d = await ll("POST", "/api/documentos", { ...(cliente ? { cliente_id: cliente.id } : { cliente_nuevo: { tipo_identificacion: "CF", numero_identificacion: "CF", nombre: "Consumidor Final" } }), establecimiento_id: estab[0]?.id, fecha: hoyGt, observaciones: "PRUEBA TEST propietario aal2", lineas: [{ descripcion: "Servicio de prueba TEST (propietario aal2)", cantidad: "1", precio_unitario: "100.00" }] });
ok(d.status === 200, `crea el borrador de PRUEBA (HTTP ${d.status})`);
if (d.status === 200) {
  const id = d.json.documento.id as string;
  const rv = await ll("POST", `/api/documentos/${id}/estado`, { estado: "revisado", version: d.json.documento.version }); ok(rv.status === 200, `lo marca como revisado (HTTP ${rv.status}${rv.status === 200 ? "" : " " + String(rv.json.codigo ?? "") + " " + String(rv.json.detalle ?? "")})`);
  const prep = await ll("POST", `/api/documentos/${id}/digifact/preparar`, {}); ok(prep.status === 200 && !!prep.json.referencia, `lo prepara (HTTP ${prep.status}${prep.status === 200 ? "" : " " + String(prep.json.codigo ?? "") + " " + String(prep.json.mensaje ?? "").slice(0, 100) + " detalle " + String(prep.json.detalle ?? "-")})`);
  if (prep.status === 200) {
    const cer = await ll("POST", `/api/documentos/${id}/digifact/certificar`, { operacionId: prep.json.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: prep.json.referencia, huellaEmisor: prep.json.huellaEmisor });
    const op = cer.json.operacion ?? {}, res = op.resultado ?? {};
    console.log(`      (certificar: HTTP ${cer.status}, estado ${op.estado ?? "?"}${cer.json.codigo ? `, código ${String(cer.json.codigo).slice(0, 40)}` : ""}${cer.json.error ? `, ${String(cer.json.error.tipo ?? "")}: ${String(cer.json.error.mensaje ?? "").slice(0, 120)}` : ""}${cer.json.detalle ? ` detalle ${String(cer.json.detalle).slice(0, 50)}` : ""})`);
    ok(op.estado === "certificada", "CERTIFICADA por Digifact TEST con aal2 (sin correo)");
    if (op.estado === "certificada") {
      ok(!!res.autorizacion && !String(res.autorizacion).toUpperCase().startsWith("SIM-"), "autorización real de TEST (no simulada)");
      const xml = await ll("GET", `/api/documentos/${id}/digifact/xml`); ok(xml.status === 200 && /<(\w+:)?GranTotal>/.test(new TextDecoder().decode(xml.buf)), "XML certificado descargable");
      const pdf = await ll("GET", `/api/documentos/${id}/digifact/pdf`); ok(pdf.status === 200 && new TextDecoder().decode(pdf.buf.slice(0, 4)) === "%PDF", "PDF del certificador descargable");
    }
  }
}
// 6) limpieza: quitar el factor de la persona de PRUEBA (exige aal2: la sesión lo tiene)
const baja = await ll("POST", "/api/auth/mfa/baja", { factor_id: factor }); ok(baja.status === 200, `factor TOTP de la persona de prueba eliminado (HTTP ${baja.status})`);
await ll("POST", "/api/auth/logout", {});
if (fallos.length) { console.error(`\n${fallos.length} comprobación(es) fallaron:`, fallos); Deno.exit(1); }
console.log("\nRECORRIDO CON TOTP REAL Y aal2 OK (Digifact TEST; sin correo; persona de prueba)");
