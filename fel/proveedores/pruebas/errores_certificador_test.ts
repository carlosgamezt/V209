// BRECHA «errores del certificador (todos los códigos)»: tabla de códigos × estados HTTP contra el cliente REAL con transporte simulado, para CERTIFICAR y para ANULAR.
// Invariantes (no lista de significados inventados: la documentación pública no publica el catálogo completo de códigos):
//  · solo el código «1» con HTTP 200 (y, al certificar, con UUID, serie y número) es éxito; jamás otro;
//  · 401/403 (HTTP o código 401 en el cuerpo) ⇒ «no procesado» (error, nunca «desconocido»);
//  · 408, 429, 5xx, código «500», código ausente y respuesta ilegible con HTTP 2xx ⇒ «desconocido» (NUNCA rechazo confirmado ni éxito);
//  · cualquier otro código (0, 2, 99, texto…) con respuesta legible ⇒ rechazo confirmado, con mensaje limpio y acotado; ninguna combinación lanza una excepción inesperada ni se reintenta.
import assert from "node:assert/strict";
import { DigifactGt, ErrorDigifact } from "../src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../src/digifact.ts";
import { construirNuc } from "../src/nuc_gt.ts";
import { facturaPrueba, REF_PRUEBA } from "./digifact_gt_fixture.ts";

const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", AUT = "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const CODIGOS: unknown[] = ["1", 1, "0", 0, "2", "3", "4", "5", "10", "99", "100", "400", "401", "403", "404", "406", "415", "422", "429", "500", "501", "502", "503", "999", "-1", "abc", "ÉXITO", "", null, undefined, true, 1.5];
const ESTADOS = [200, 201, 204, 301, 400, 401, 403, 404, 406, 408, 415, 422, 429, 500, 502, 503];
function cliente(respuesta: RespuestaHttp) {
  const llamadas: PeticionHttp[] = [];
  const c = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, permitirAnulacion: true, transporte: async (p) => { llamadas.push(p); return p.ruta === "/login/get_token" ? { estado: 200, cuerpo: JSON.stringify({ token: TOKEN }) } : respuesta; } });
  return { c, envios: () => llamadas.filter((l) => l.ruta !== "/login/get_token").length };
}
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

Deno.test("CERTIFICAR: todos los códigos × estados HTTP — solo «1»/200 con datos completos certifica; dudoso = desconocido; 401/403 = no procesado; UN solo envío siempre", async () => {
  const nuc = construirNuc(facturaPrueba()); let combinaciones = 0;
  for (const estado of ESTADOS) for (const codigo of CODIGOS) for (const completo of [true, false]) {
    const cuerpo = { ...(codigo === undefined ? {} : { code: codigo }), message: "texto del certificador", ...(completo ? { authNumber: AUT, batch: "A001", serial: "5" } : {}) };
    const m = cliente({ estado, cuerpo: JSON.stringify(cuerpo) }); combinaciones++;
    let r: Awaited<ReturnType<DigifactGt["certificar"]>> | undefined, err: unknown;
    try { r = await m.c.certificar(nuc, { referencia: REF_PRUEBA }); } catch (e) { err = e; }
    const cod = str(codigo), etiqueta = `HTTP ${estado} código ${JSON.stringify(codigo)} ${completo ? "con" : "sin"} datos`;
    if (estado === 401 || estado === 403) { assert.ok(err instanceof ErrorDigifact && err.tipo !== "tiempo_agotado", etiqueta); assert.ok(m.envios() <= 2, etiqueta); continue; }   // un 401 es «no procesada»: se repite UNA vez con token nuevo (regla documentada del cliente)
    assert.equal(m.envios(), 1, `${etiqueta}: un solo envío (sin reintento)`);
    if (estado >= 500 || estado === 429 || estado === 408) { assert.equal(r?.tipo, "desconocido", etiqueta); continue; }
    if (cod === "401") { assert.ok(err instanceof ErrorDigifact && err.tipo === "no_autorizado", etiqueta); continue; }
    if (cod === "1" && estado === 200 && completo) { assert.equal(r?.tipo, "certificado", etiqueta); continue; }
    if (cod === "" || cod === "500" || (cod === "1" && estado === 200 && !completo)) { assert.equal(r?.tipo, "desconocido", etiqueta); continue; }
    assert.equal(r?.tipo, "rechazado_confirmado", etiqueta); assert.ok(!JSON.stringify(r).includes(CLAVE) && !JSON.stringify(r).includes("firma-secreta"));
  }
  assert.ok(combinaciones > 1000);
  // cuerpos que no son JSON: con HTTP 2xx = desconocido; con 4xx = rechazo confirmado (salvo 408); con 5xx = desconocido
  for (const [estado, esperado] of [[200, "desconocido"], [400, "rechazado_confirmado"], [404, "rechazado_confirmado"], [408, "desconocido"], [500, "desconocido"], [429, "desconocido"]] as const) {
    const m = cliente({ estado, cuerpo: "<html>no es json</html>" }); assert.equal((await m.c.certificar(nuc, { referencia: REF_PRUEBA })).tipo, esperado, `no JSON · HTTP ${estado}`);
  }
});

Deno.test("ANULAR: todos los códigos × estados HTTP — solo «1»/200 anula; dudoso = desconocido; 401/403 = no procesado; UNA sola llamada siempre", async () => {
  const datos = { autorizacion: AUT, nitReceptor: "CF", fechaEmision: "2026-11-16T10:00:00", motivo: "Error en los datos", confirmacion: "ANULAR" };
  for (const estado of ESTADOS) for (const codigo of CODIGOS) for (const clave of ["Codigo", "code"]) {
    const cuerpo = { ...(codigo === undefined ? {} : { [clave]: codigo }), Mensaje: "texto del certificador", Autorizacion: AUT };
    const m = cliente({ estado, cuerpo: JSON.stringify(cuerpo) });
    let r: Awaited<ReturnType<DigifactGt["anular"]>> | undefined, err: unknown;
    try { r = await m.c.anular(datos); } catch (e) { err = e; }
    const cod = str(codigo), etiqueta = `HTTP ${estado} ${clave}=${JSON.stringify(codigo)}`;
    if (estado === 401 || estado === 403) { assert.ok(err instanceof ErrorDigifact && err.tipo !== "tiempo_agotado", etiqueta); continue; }
    assert.equal(m.envios(), 1, `${etiqueta}: UNA sola llamada`);
    if (estado >= 500 || estado === 429 || estado === 408) { assert.equal(r?.tipo, "desconocido", etiqueta); continue; }
    if (cod === "401") { assert.ok(err instanceof ErrorDigifact && err.tipo === "no_autorizado", etiqueta); continue; }
    if (cod === "1" && estado === 200) { assert.equal(r?.tipo, "anulado", etiqueta); continue; }
    if (cod === "" || cod === "500" || (estado !== 200 && estado < 400)) { assert.equal(r?.tipo, "desconocido", etiqueta); continue; }
    assert.equal(r?.tipo, "rechazado_confirmado", etiqueta);
  }
  for (const [estado, esperado] of [[200, "desconocido"], [400, "rechazado_confirmado"], [408, "desconocido"], [503, "desconocido"]] as const) { const m = cliente({ estado, cuerpo: "no json" }); assert.equal((await m.c.anular(datos)).tipo, esperado, `no JSON · HTTP ${estado}`); }
});

Deno.test("tiempo agotado y caída de red (certificar y anular): «desconocido» con motivo, sin reintento; un 401 se repite UNA vez con token nuevo y solo eso", async () => {
  const nuc = construirNuc(facturaPrueba()), datos = { autorizacion: AUT, nitReceptor: "CF", fechaEmision: "2026-11-16T10:00:00", motivo: "Error en los datos", confirmacion: "ANULAR" };
  for (const [nombre, motivo] of [["TiempoAgotado", "timeout"], ["Error", "corte"]] as const) {
    for (const op of ["certificar", "anular"] as const) {
      let envios = 0; const c = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, permitirAnulacion: true, transporte: async (p) => { if (p.ruta === "/login/get_token") return { estado: 200, cuerpo: JSON.stringify({ token: TOKEN }) }; envios++; throw Object.assign(new Error("x"), { name: nombre }); } });
      const r = op === "certificar" ? await c.certificar(nuc, { referencia: REF_PRUEBA }) : await c.anular(datos); assert.deepEqual(r, { tipo: "desconocido", motivo }, `${op} ${nombre}`); assert.equal(envios, 1, `${op}: sin reintento`);
    }
  }
  let n = 0; const c = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, permitirAnulacion: true, transporte: async (p) => { if (p.ruta === "/login/get_token") return { estado: 200, cuerpo: JSON.stringify({ token: TOKEN + (n++ ? "b" : "a") }) }; return { estado: 401, cuerpo: "{}" }; } });
  await assert.rejects(() => c.anular(datos), (e: unknown) => e instanceof ErrorDigifact && e.tipo === "no_autorizado");
});
