// El tope de CONSUMIDOR FINAL (facturas MENORES a Q2,500.00) lo aplica el SERVIDOR, sin depender de los avisos de la pantalla (que pueden saltarse llamando a la API directamente). Local y simulado.
// Uso: deno test -A tests/cf_tope_servidor_test.ts
import assert from "node:assert/strict";
import { montar, type J } from "./ayudas_receptor.ts";

const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
Deno.test({ name: "CF: el servidor rechaza una factura de Q2,500.00 o más (receptor CF nuevo o ya guardado) y acepta Q2,499.99, aunque la pantalla no se lo diga", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { Cli, bd } = await montar(); const ana = await new Cli("ana").entrar(); const est = (await ana.llamar("GET", "/api/estado")).json, es = est.establecimientos[0];
  const guardar = (cuerpo: J, precio: string) => ana.llamar("POST", "/api/documentos", { establecimiento_id: es.id, fecha: hoy(), lineas: [{ descripcion: "Producto de prueba", cantidad: "1", precio_unitario: precio }], ...cuerpo });
  const cfNuevo = { cliente_nuevo: { tipo_identificacion: "CF", numero_identificacion: "CF", nombre: "CONSUMIDOR FINAL" } };
  // por encima y justo en el tope: rechazado con 422 «regla» y sin crear el borrador
  const antes = (await bd.filas<{ n: number }>("select count(*)::int as n from public.documentos"))[0].n;
  for (const monto of ["2500", "2500.00", "9999.99"]) { const r = await guardar(cfNuevo, monto); assert.equal(r.status, 422, `${monto}: ${r.texto}`); assert.equal(r.json.codigo, "regla"); assert.match(r.json.mensaje, /Q2,500\.00/); }
  assert.equal((await bd.filas<{ n: number }>("select count(*)::int as n from public.documentos"))[0].n, antes, "ningún borrador se creó con CF por encima del tope");
  // «cf» escrito de otra forma (mayúsculas, espacios) también es CF: mismo rechazo
  for (const num of ["cf", " C F ", "Cf"]) { const r = await guardar({ cliente_nuevo: { tipo_identificacion: "NIT", numero_identificacion: num, nombre: "X" } }, "3000"); assert.equal(r.status, 422, `«${num}»: ${r.texto}`); }
  // justo por debajo: se acepta
  const ok = await guardar(cfNuevo, "2499.99"); assert.equal(ok.status, 200, ok.texto);
  // receptor CF YA guardado: se reutiliza su id y el tope también rige
  const cid = ok.json.documento.cliente_id; assert.ok(cid);
  const r2 = await guardar({ cliente_nuevo: undefined, cliente_id: cid }, "2500"); assert.equal(r2.status, 422, r2.texto);
  // editar un borrador CF para subirlo por encima del tope también se rechaza
  const doc = ok.json.documento; const r3 = await ana.llamar("POST", "/api/documentos", { id: doc.id, version: doc.version, cliente_id: cid, establecimiento_id: es.id, fecha: hoy(), lineas: [{ descripcion: "Producto de prueba", cantidad: "2", precio_unitario: "2499.99" }] }); assert.equal(r3.status, 422, r3.texto);
  // con un NIT real el mismo monto sí se acepta (el tope es solo de CF)
  const nitOk = await guardar({ cliente_nuevo: { tipo_identificacion: "NIT", numero_identificacion: "9876543-2", nombre: "Empresa de Prueba, S.A." } }, "9999.99"); assert.equal(nitOk.status, 200, nitOk.texto);
}});
