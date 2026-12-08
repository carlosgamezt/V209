// XML CERTIFICADO → datos fiscales para el formato de NEXA (regla de Carlos, 7-dic-2026): lo que se imprime sale del documento certificado, sin agregar ni quitar.
import assert from "node:assert/strict";
import { analizarXml, leerDteCertificado, textoFrase } from "../src/xml_certificado.ts";

const NS = 'xmlns:dte="http://www.sat.gob.gt/dte/fel/0.2.0" xmlns:cno="http://www.sat.gob.gt/fel/notas.xsd" xmlns:cfc="http://www.sat.gob.gt/dte/fel/CompCambiaria/0.1.0"';
const cert = `<dte:Certificacion><dte:NITCertificador>77454820</dte:NITCertificador><dte:NombreCertificador>DIGIFACT SERVICIOS, S.A.</dte:NombreCertificador><dte:NumeroAutorizacion Numero="1234567890" Serie="E79E0F13">E79E0F13-4996-4D2A-9C1B-0123456789AB</dte:NumeroAutorizacion><dte:FechaHoraCertificacion>2026-12-07T10:15:00-06:00</dte:FechaHoraCertificacion></dte:Certificacion>`;
const HOTEL = `<?xml version="1.0" encoding="UTF-8"?><dte:GTDocumento ${NS} Version="0.1"><dte:SAT ClaseDocumento="dte"><dte:DTE ID="DatosCertificados"><dte:DatosEmision ID="DatosEmision">
<dte:DatosGenerales CodigoMoneda="GTQ" FechaHoraEmision="2026-12-07T10:14:00-06:00" Tipo="FACT"/>
<dte:Emisor AfiliacionIVA="GEN" CodigoEstablecimiento="2" NITEmisor="44653948" NombreComercial="HOTEL DEL RIO" NombreEmisor="EMPRESA &amp; HIJOS, S.A."><dte:DireccionEmisor><dte:Direccion>CIUDAD</dte:Direccion></dte:DireccionEmisor></dte:Emisor>
<dte:Receptor IDReceptor="84000161" NombreReceptor="CLIENTE PRUEBA"/>
<dte:Frases><dte:Frase CodigoEscenario="1" TipoFrase="1"/><dte:Frase CodigoEscenario="3" TipoFrase="1" NumeroResolucion="2019-1-58-123" FechaResolucion="2019-05-10"/></dte:Frases>
<dte:Items><dte:Item BienOServicio="S" NumeroLinea="1"><dte:Cantidad>2</dte:Cantidad><dte:UnidadMedida>UNI</dte:UnidadMedida><dte:Descripcion>Habitación doble (2 noches)</dte:Descripcion><dte:PrecioUnitario>500.00</dte:PrecioUnitario><dte:Precio>1000.00</dte:Precio><dte:Descuento>0.00</dte:Descuento>
<dte:Impuestos><dte:Impuesto><dte:NombreCorto>IVA</dte:NombreCorto><dte:CodigoUnidadGravable>1</dte:CodigoUnidadGravable><dte:MontoGravable>819.67</dte:MontoGravable><dte:MontoImpuesto>98.36</dte:MontoImpuesto></dte:Impuesto>
<dte:Impuesto><dte:NombreCorto>TURISMO HOSPEDAJE</dte:NombreCorto><dte:CodigoUnidadGravable>1</dte:CodigoUnidadGravable><dte:MontoGravable>819.67</dte:MontoGravable><dte:MontoImpuesto>81.97</dte:MontoImpuesto></dte:Impuesto></dte:Impuestos><dte:Total>1000.00</dte:Total></dte:Item></dte:Items>
<dte:Totales><dte:TotalImpuestos><dte:TotalImpuesto NombreCorto="IVA" TotalMontoImpuesto="98.36"/><dte:TotalImpuesto NombreCorto="TURISMO HOSPEDAJE" TotalMontoImpuesto="81.97"/></dte:TotalImpuestos><dte:GranTotal>1000.00</dte:GranTotal></dte:Totales>
</dte:DatosEmision>${cert}</dte:DTE></dte:SAT></dte:GTDocumento>`;
const RECIBO = HOTEL.replace('Tipo="FACT"', 'Tipo="RECI"').replace(/<dte:Frases>[\s\S]*?<\/dte:Frases>/, '<dte:Frases><dte:Frase CodigoEscenario="2" TipoFrase="8"/><dte:Frase CodigoEscenario="8" TipoFrase="4"/></dte:Frases>')
  .replace(/<dte:Impuestos>[\s\S]*?<\/dte:Impuestos>/, '<dte:Impuestos><dte:Impuesto><dte:NombreCorto>IVA</dte:NombreCorto><dte:CodigoUnidadGravable>2</dte:CodigoUnidadGravable><dte:MontoGravable>1000.00</dte:MontoGravable><dte:MontoImpuesto>0</dte:MontoImpuesto></dte:Impuesto></dte:Impuestos>')
  .replace(/<dte:TotalImpuestos>[\s\S]*?<\/dte:TotalImpuestos>/, '<dte:TotalImpuestos><dte:TotalImpuesto NombreCorto="IVA" TotalMontoImpuesto="0.00"/></dte:TotalImpuestos>');

Deno.test("hotel: impuestos por nombre tal como vienen (IVA y TURISMO HOSPEDAJE), totales, autorización y frases con el texto oficial", () => {
  const d = leerDteCertificado(HOTEL)!;
  assert.equal(d.tipo, "FACT"); assert.equal(d.emisor.nombre, "EMPRESA & HIJOS, S.A.", "entidades XML"); assert.equal(d.receptor.id, "84000161");
  assert.deepEqual(d.totales.impuestos, [{ nombre: "IVA", monto: "98.36" }, { nombre: "TURISMO HOSPEDAJE", monto: "81.97" }]); assert.equal(d.totales.granTotal, "1000.00");
  assert.equal(d.items.length, 1); assert.equal(d.items[0].descripcion, "Habitación doble (2 noches)"); assert.equal(d.items[0].impuestos[1].nombre, "TURISMO HOSPEDAJE");
  assert.deepEqual(d.certificacion, { nit: "77454820", nombre: "DIGIFACT SERVICIOS, S.A.", autorizacion: "E79E0F13-4996-4D2A-9C1B-0123456789AB", serie: "E79E0F13", numero: "1234567890", fecha: "2026-12-07T10:15:00-06:00" });
  assert.equal(d.frases[0].texto, "Sujeto a pagos trimestrales ISR");
  assert.equal(d.frases[1].texto, "Sujeto a pago directo ISR · Resolución 2019-1-58-123 de fecha 10/05/2019", "la frase con resolución lleva la del XML");
});

Deno.test("recibo de colegio: frases 8/2 y 4/8 con el texto del catálogo de la SAT y el IVA en 0, sin que nadie las escriba a mano", () => {
  const d = leerDteCertificado(RECIBO)!;
  assert.equal(d.tipo, "RECI");
  assert.deepEqual(d.frases.map((f) => f.texto), ["Exenciones generales centros educativos privados. Exenta del ISR (art. 8 núm. 3 Ley de Actualización Tributaria)", "Cuotas centros educativos. Exenta del IVA (art. 8 núm. 1 Ley del IVA)"]);
  assert.deepEqual(d.totales.impuestos, [{ nombre: "IVA", monto: "0.00" }]); assert.equal(d.items[0].impuestos[0].codigoUnidadGravable, "2");
});

Deno.test("nota de crédito y factura cambiaria: referencia al origen y abonos del complemento", () => {
  const nota = HOTEL.replace('Tipo="FACT"', 'Tipo="NCRE"').replace("</dte:Totales>", '</dte:Totales><dte:Complementos><dte:Complemento IDComplemento="1" NombreComplemento="NCRE"><cno:ReferenciasNota FechaEmisionDocumentoOrigen="2026-12-01" MotivoAjuste="Devolución" NumeroAutorizacionDocumentoOrigen="AAAA-1" NumeroDocumentoOrigen="99" SerieDocumentoOrigen="AAAA" Version="1"/></dte:Complemento></dte:Complementos>');
  assert.deepEqual(leerDteCertificado(nota)!.referenciaNota, { autorizacion: "AAAA-1", serie: "AAAA", numero: "99", fechaEmision: "2026-12-01", motivo: "Devolución" });
  const fcam = HOTEL.replace('Tipo="FACT"', 'Tipo="FCAM"').replace("</dte:Totales>", '</dte:Totales><dte:Complementos><dte:Complemento IDComplemento="1" NombreComplemento="AbonosFacturaCambiaria"><cfc:AbonosFacturaCambiaria Version="1"><cfc:Abono><cfc:NumeroAbono>1</cfc:NumeroAbono><cfc:FechaVencimiento>2027-01-07</cfc:FechaVencimiento><cfc:MontoAbono>500.00</cfc:MontoAbono></cfc:Abono><cfc:Abono><cfc:NumeroAbono>2</cfc:NumeroAbono><cfc:FechaVencimiento>2027-02-07</cfc:FechaVencimiento><cfc:MontoAbono>500.00</cfc:MontoAbono></cfc:Abono></cfc:AbonosFacturaCambiaria></dte:Complemento></dte:Complementos>');
  assert.deepEqual(leerDteCertificado(fcam)!.abonos, [{ numero: "1", vencimiento: "2027-01-07", monto: "500.00" }, { numero: "2", vencimiento: "2027-02-07", monto: "500.00" }]);
});

Deno.test("lo que no es un DTE certificado legible NO se usa (null): sin autorización, mal formado, con DOCTYPE/entidades, vacío", () => {
  assert.equal(leerDteCertificado(HOTEL.replace(/<dte:Certificacion>[\s\S]*<\/dte:Certificacion>/, "")), null);
  assert.equal(leerDteCertificado(HOTEL.replace("</dte:Items>", "")), null);
  assert.equal(leerDteCertificado('<!DOCTYPE x [<!ENTITY a "b">]>' + HOTEL), null);
  assert.equal(leerDteCertificado(HOTEL.replace(/<dte:Items>[\s\S]*<\/dte:Items>/, "<dte:Items></dte:Items>")), null, "sin líneas");
  assert.equal(leerDteCertificado(""), null); assert.equal(analizarXml("<a><b></a>"), null);
  assert.equal(textoFrase(99, 1), null, "una frase que la SAT no publica no se inventa");
});

Deno.test("XML certificado: dirección del emisor y del receptor (para la representación impresa)", () => {
  const x = `<dte:GTDocumento xmlns:dte="http://www.sat.gob.gt/dte/fel/0.2.0"><dte:SAT><dte:DTE><dte:DatosEmision><dte:DatosGenerales Tipo="FPEQ" FechaHoraEmision="2026-12-08T10:15:00-06:00" CodigoMoneda="GTQ"/>
  <dte:Emisor NITEmisor="1234567" NombreEmisor="EMISOR" NombreComercial="COMERCIAL" CodigoEstablecimiento="1" AfiliacionIVA="PEQ"><dte:DireccionEmisor><dte:Direccion>4a calle 2-15</dte:Direccion><dte:CodigoPostal>01001</dte:CodigoPostal><dte:Municipio>Santa Cruz del Quiché</dte:Municipio><dte:Departamento>Quiché</dte:Departamento><dte:Pais>GT</dte:Pais></dte:DireccionEmisor></dte:Emisor>
  <dte:Receptor IDReceptor="CF" NombreReceptor="CONSUMIDOR FINAL"><dte:DireccionReceptor><dte:Direccion>Ciudad</dte:Direccion></dte:DireccionReceptor></dte:Receptor>
  <dte:Items><dte:Item NumeroLinea="1" BienOServicio="B"><dte:Cantidad>1</dte:Cantidad><dte:Descripcion>X</dte:Descripcion><dte:PrecioUnitario>1</dte:PrecioUnitario><dte:Precio>1</dte:Precio><dte:Descuento>0</dte:Descuento><dte:Total>1</dte:Total></dte:Item></dte:Items>
  <dte:Totales><dte:GranTotal>1.00</dte:GranTotal></dte:Totales></dte:DatosEmision></dte:DTE><dte:Certificacion><dte:NITCertificador>77454820</dte:NITCertificador><dte:NombreCertificador>CERT</dte:NombreCertificador><dte:NumeroAutorizacion Serie="A1" Numero="2">A1B2C3D4-0BCF-4C35-9661-6791E5ADF2DC</dte:NumeroAutorizacion><dte:FechaHoraCertificacion>2026-12-08T10:15:30-06:00</dte:FechaHoraCertificacion></dte:Certificacion></dte:SAT></dte:GTDocumento>`;
  const d = leerDteCertificado(x)!;
  if (d.emisor.direccion !== "4a calle 2-15, Santa Cruz del Quiché, Quiché") throw new Error(`emisor: ${d.emisor.direccion}`);
  if (d.receptor.direccion !== "Ciudad") throw new Error(`receptor: ${d.receptor.direccion}`);
});
