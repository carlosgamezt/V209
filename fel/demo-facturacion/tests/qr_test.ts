// QR del verificador de la SAT (qr.ts): tamaño por versión, patrones de posición y URL armada solo con datos del XML.
// La lectura de punta a punta se comprobó con un lector externo (jsQR) sobre el PDF rasterizado en carta, ticket 80 y 58 mm.
import assert from "node:assert/strict";
import { codigoQr, urlVerificadorSat } from "../src/qr.ts";

const buscador = (m: boolean[][], x0: number, y0: number) => { for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const d = Math.max(Math.abs(x - 3), Math.abs(y - 3)); assert.equal(m[y0 + y][x0 + x], d !== 2, `módulo ${x0 + x},${y0 + y}`); } };

Deno.test("QR: la versión crece con el texto y lleva los tres patrones de posición", () => {
  for (const [t, n] of [["hola", 21], ["A".repeat(100), 41]] as const) { const m = codigoQr(t); assert.equal(m.length, n); buscador(m, 0, 0); buscador(m, n - 7, 0); buscador(m, 0, n - 7); }
  assert.deepEqual(codigoQr("NEXA"), codigoQr("NEXA"), "determinista");
  assert.throws(() => codigoQr("x".repeat(1000)));
});

Deno.test("QR: URL del verificador de la SAT con autorización, emisor, receptor y monto", () => {
  const u = urlVerificadorSat({ autorizacion: "8A3F2C1D-1234-4ABC-9DEF-0123456789AB", nitEmisor: "107346834", idReceptor: "CF", granTotal: "560.00" });
  assert.equal(u, "https://felpub.c.sat.gob.gt/verificador-web/publico/vistas/verificacionDte.jsf?tipo=autorizacion&numero=8A3F2C1D-1234-4ABC-9DEF-0123456789AB&emisor=107346834&receptor=CF&monto=560.00");
  assert.equal(codigoQr(u).length, 57, "versión 10: módulos de buen tamaño en ticket");
});
