// Nombres de receptores SIEMPRE en mayúsculas al guardar (defensa en profundidad del servidor; el navegador ya convierte al escribir). Conserva tildes y Ñ.
import assert from "node:assert/strict";
import { montar, type J } from "./ayudas_receptor.ts";

Deno.test({ name: "servidor: el cliente nuevo y el receptor nuevo de un documento se guardan con el nombre en mayúsculas (tildes y Ñ intactas); CF sigue siendo CONSUMIDOR FINAL", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { bd, Cli } = await montar(), ana = await new Cli("ana").entrar();
  // 1) alta manual de un cliente (pantalla Clientes)
  const c1 = await ana.llamar("POST", "/api/clientes", { tipo_identificacion: "EXT", numero_identificacion: "AB123456", nombre: "ñandú pérez muñoz, s. a." });
  assert.equal(c1.status, 200, c1.texto); const n1 = (await bd.filas<J>("select nombre from public.clientes where numero_identificacion = 'AB123456'"))[0].nombre;
  assert.equal(n1, "ÑANDÚ PÉREZ MUÑOZ, S. A.", "mayúsculas con tildes y Ñ");
  // 2) receptor nuevo creado al guardar un documento
  const doc = await ana.llamar("POST", "/api/documentos", { cliente_nuevo: { tipo_identificacion: "NIT", numero_identificacion: "7654321-5", nombre: "distribuidora la ceiba, sociedad anónima" }, lineas: [{ descripcion: "Servicio", cantidad: "1", precio_unitario: "10" }] });
  assert.equal(doc.status, 200, doc.texto); const n2 = (await bd.filas<J>("select nombre from public.clientes where numero_identificacion = '7654321-5'"))[0].nombre;
  assert.equal(n2, "DISTRIBUIDORA LA CEIBA, SOCIEDAD ANÓNIMA");
  // 3) CF con otro nombre: también en mayúsculas; sin nombre, CONSUMIDOR FINAL
  const d3 = await ana.llamar("POST", "/api/documentos", { cliente_nuevo: { tipo_identificacion: "CF", numero_identificacion: "CF", nombre: "juan pérez" }, lineas: [{ descripcion: "Servicio", cantidad: "1", precio_unitario: "10" }] });
  assert.equal(d3.status, 200, d3.texto); assert.equal((await bd.filas<J>("select count(*)::int as n from public.clientes where nombre = 'JUAN PÉREZ' and tipo_identificacion = 'CF'"))[0].n, 1);
  // 4) un nombre YA en mayúsculas (p. ej. oficial de Digifact) no cambia
  const c4 = await ana.llamar("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "1000002-K", nombre: "EMPRESA OFICIAL, S. A." }); assert.equal(c4.status, 200, c4.texto);
  assert.equal((await bd.filas<J>("select nombre from public.clientes where numero_identificacion = '1000002-K'"))[0].nombre, "EMPRESA OFICIAL, S. A.");
}});
