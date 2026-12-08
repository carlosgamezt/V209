// Representación impresa OFICIAL (documento certificado por el despliegue de PRODUCCIÓN): el contenido fiscal sale del XML certificado (impuestos, total, frases, QR) igual que en
// pruebas, pero SIN bandas, marcas de agua ni leyendas de «PRUEBAS / SIN VALOR FISCAL», y con el certificador (nombre, NIT, fecha) del XML. Carta y ticket.
import assert from "node:assert/strict";
import { pdfDemo } from "../src/pdf_demo.ts";

const texto = (pdf: Uint8Array) => new TextDecoder("latin1").decode(pdf);
const base = { empresa: "HERRERIA DE PRUEBA", nit: "1234567", receptor: "CONSUMIDOR FINAL", receptorId: "CF", fecha: "08/12/2026", numeroBorrador: "BR-0001", estado: "Certificado", subtotal: "1.00", descuento: "0", base: "1.00",
  serie: "A1B2C3D4", numero: "123456789", autorizacion: "A1B2C3D4-0BCF-4C35-9661-6791E5ADF2DC", lineas: [{ descripcion: "Servicio de prueba", cantidad: "1", precio: "1.00", neto: "1.00" }],
  fiscal: { impuestos: [], total: "1.00", frases: ["No genera derecho a crédito fiscal"] }, qr: "https://felpub.c.sat.gob.gt/verificador-web/publico/vistas/verificacionDte.jsf?tipo=autorizacion&numero=A1B2C3D4&emisor=1234567&receptor=CF&monto=1.00",
  certificador: { nombre: "CERTIFICADOR DE EJEMPLO", nit: "77454820", fecha: "2026-12-08T10:15:30-06:00" } };

Deno.test("PDF oficial (producción): contenido del XML, sin rótulos de prueba, con el certificador", () => {
  for (const formato of ["carta", "ticket", "ticket58"] as const) {
    const t = texto(pdfDemo({ ...base, formato, modo: "oficial" }));
    assert.doesNotMatch(t, /PRUEBAS|SIN VALOR FISCAL|NO FISCAL|DEMOSTRACI|SOLO PRUEBAS|TEST/, `${formato}: no lleva rótulos de prueba ni de demostración`);
    assert.match(t, /No genera derecho a cr/, `${formato}: la frase de la SAT sale del XML`);
    assert.match(t, /Certificador: CERTIFICADOR DE EJEMPLO/, `${formato}: nombre del certificador`);
    assert.match(t, /NIT 77454820/, `${formato}: NIT del certificador`);
    assert.match(t, /Representaci/, `${formato}: leyenda de representación impresa`); assert.match(t, /Tributario/);
    assert.match(t, /Verifica/, `${formato}: QR del verificador de la SAT`);
  }
  // el mismo documento en modo prueba conserva sus rótulos (nada cambia para TEST)
  assert.match(texto(pdfDemo({ ...base, formato: "carta", modo: "prueba" })), /SIN VALOR FISCAL/);
  // oficial sin datos del certificador (serie/número/autorización/total) no se genera
  assert.throws(() => pdfDemo({ ...base, formato: "carta", modo: "oficial", serie: null }), /oficial necesita/);
  assert.throws(() => pdfDemo({ ...base, formato: "carta", modo: "oficial", autorizacion: "SIM-123" }), /simulada/);
});

Deno.test("PDF oficial carta: diseño «H · Corporativa» (Carlos, 8-dic-2026) con los datos del XML, total en letras y B/S", () => {
  const xml = { comercial: "HERRERÍA DE PRUEBA", establecimiento: "1", direccion: "Ciudad, Santa Cruz del Quiché, Quiché", receptorDireccion: "Ciudad", fechaEmision: "2026-12-08T10:15:00-06:00", moneda: "GTQ" };
  const t = texto(pdfDemo({ ...base, formato: "carta", modo: "oficial", xml, receptorId: "NIT CF", tipo: { codigo: "FPEQ", titulo: "Factura Pequeño Contribuyente" }, lineas: [{ ...base.lineas[0], bs: "B", descuento: "0" }] }));
  assert.match(t, /FACTURA PEQUE/); assert.match(t, /Total en letras/); assert.match(t, /UN QUETZAL CON 00\/100/); assert.match(t, /B\/S/);
  assert.match(t, /Quich/, "dirección del emisor del XML"); assert.match(t, /NIT CF/); assert.match(t, /Moneda GTQ/); assert.match(t, /Procesado por/);
  assert.doesNotMatch(t, /PRUEBAS|SIN VALOR FISCAL|DEMOSTRACI|TEST/);
});
