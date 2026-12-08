// LECTURA DEL XML CERTIFICADO (DTE de la SAT, GT_Documento 0.2.x) que devuelve el certificador. Pura: sin red, sin base.
// Regla de Carlos (7-dic-2026): los formatos de NEXA (carta, ticket) toman el contenido FISCAL del documento certificado, para cualquier tipo de negocio:
// impuestos y totales tal como vienen (IVA, TURISMO HOSPEDAJE…), frases con el texto oficial del catálogo de la SAT, autorización, serie, número y fechas.
// No se agrega ni se quita nada que el XML no tenga. Si el XML no se puede leer, quien llama usa sus propios datos (nunca inventa).
import { FRASES_SAT } from "./frases_sat.ts";

interface Nodo { nombre: string; attrs: Record<string, string>; hijos: Nodo[]; texto: string }

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const desescapar = (s: string) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e]);
const local = (n: string) => n.includes(":") ? n.slice(n.indexOf(":") + 1) : n;

/** Analizador mínimo de XML (elementos, atributos, texto, CDATA; sin DTD ni entidades externas: no se resuelve nada fuera del documento). Los prefijos de espacio de nombres se ignoran. */
export function analizarXml(xml: string): Nodo | null {
  if (typeof xml !== "string" || xml.length > 5_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  const raiz: Nodo = { nombre: "#raiz", attrs: {}, hijos: [], texto: "" }, pila: Nodo[] = [raiz];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const cima = pila[pila.length - 1];
    if (m[1] !== undefined) cima.texto += m[1];
    else if (m[2] !== undefined) { if (pila.length < 2 || cima.nombre !== local(m[2])) return null; pila.pop(); }
    else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {}; const ra = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a: RegExpExecArray | null;
      while ((a = ra.exec(m[4] ?? ""))) attrs[local(a[1])] = desescapar(a[2] ?? a[3] ?? "");
      const n: Nodo = { nombre: local(m[3]), attrs, hijos: [], texto: "" }; cima.hijos.push(n);
      if (m[5] !== "/") { if (pila.length > 64) return null; pila.push(n); }
    } else if (m[6] !== undefined && m[6].trim()) cima.texto += desescapar(m[6]);
  }
  return pila.length === 1 ? raiz : null;
}

const hijo = (n: Nodo | undefined, nombre: string) => n?.hijos.find((h) => h.nombre === nombre);
const hijos = (n: Nodo | undefined, nombre: string) => n?.hijos.filter((h) => h.nombre === nombre) ?? [];
const txt = (n: Nodo | undefined, nombre: string) => (hijo(n, nombre)?.texto ?? "").trim();
function buscar(n: Nodo, nombre: string): Nodo | undefined { for (const h of n.hijos) { if (h.nombre === nombre) return h; const x = buscar(h, nombre); if (x) return x; } return undefined; }

export interface ImpuestoDte { nombre: string; codigoUnidadGravable: string; gravable: string; monto: string }
export interface ItemDte { linea: string; bienOServicio: string; cantidad: string; unidad: string; descripcion: string; precioUnitario: string; precio: string; descuento: string; impuestos: ImpuestoDte[]; total: string }
export interface FraseDte { tipo: number; escenario: number; resolucion?: string; fechaResolucion?: string; /** Texto oficial del catálogo de la SAT (con la resolución si la lleva). null si la SAT no publica esa combinación en el catálogo vigente. */ texto: string | null }
export interface DteCertificado {
  tipo: string; fechaEmision: string; moneda: string;
  emisor: { nit: string; nombre: string; nombreComercial: string; establecimiento: string; afiliacionIva: string; /** Dirección del establecimiento según el XML (Dirección, municipio, departamento). */ direccion?: string };
  receptor: { id: string; nombre: string; direccion?: string };
  frases: FraseDte[]; items: ItemDte[];
  totales: { impuestos: { nombre: string; monto: string }[]; granTotal: string };
  certificacion: { nit: string; nombre: string; autorizacion: string; serie: string; numero: string; fecha: string };
  referenciaNota?: { autorizacion: string; serie: string; numero: string; fechaEmision: string; motivo: string };
  abonos?: { numero: string; vencimiento: string; monto: string }[];
}

/** Texto oficial de una frase (catálogo de la SAT). La resolución, si el escenario la exige y el XML la trae, se agrega al final. */
export function textoFrase(tipo: number, escenario: number, resolucion?: string, fechaResolucion?: string): string | null {
  const f = FRASES_SAT[`${tipo}/${escenario}`]; if (!f) return null;
  return f[1] && resolucion ? `${f[0].trim()} · Resolución ${resolucion}${fechaResolucion ? ` de fecha ${fechaResolucion.split("-").reverse().join("/")}` : ""}` : f[0];
}

/** Lee un XML certificado. null si no es un DTE certificado legible y completo (sin autorización, sin líneas o sin total): entonces no se usa. */
export function leerDteCertificado(xml: string): DteCertificado | null {
  const raiz = analizarXml(xml); if (!raiz) return null;
  const emision = buscar(raiz, "DatosEmision"), cert = buscar(raiz, "Certificacion"); if (!emision || !cert) return null;
  const aut = hijo(cert, "NumeroAutorizacion"); if (!aut || !aut.texto.trim()) return null;
  const gen = hijo(emision, "DatosGenerales"), emi = hijo(emision, "Emisor"), rec = hijo(emision, "Receptor");
  const frases: FraseDte[] = hijos(hijo(emision, "Frases"), "Frase").map((f) => { const tipo = Number(f.attrs.TipoFrase), escenario = Number(f.attrs.CodigoEscenario);
    return { tipo, escenario, ...(f.attrs.NumeroResolucion ? { resolucion: f.attrs.NumeroResolucion } : {}), ...(f.attrs.FechaResolucion ? { fechaResolucion: f.attrs.FechaResolucion } : {}), texto: textoFrase(tipo, escenario, f.attrs.NumeroResolucion, f.attrs.FechaResolucion) }; });
  const items: ItemDte[] = hijos(hijo(emision, "Items"), "Item").map((i) => ({ linea: i.attrs.NumeroLinea ?? "", bienOServicio: i.attrs.BienOServicio ?? "", cantidad: txt(i, "Cantidad"), unidad: txt(i, "UnidadMedida"), descripcion: txt(i, "Descripcion"),
    precioUnitario: txt(i, "PrecioUnitario"), precio: txt(i, "Precio"), descuento: txt(i, "Descuento") || "0", total: txt(i, "Total"),
    impuestos: hijos(hijo(i, "Impuestos"), "Impuesto").map((x) => ({ nombre: txt(x, "NombreCorto"), codigoUnidadGravable: txt(x, "CodigoUnidadGravable"), gravable: txt(x, "MontoGravable"), monto: txt(x, "MontoImpuesto") || "0" })) }));
  const tot = hijo(emision, "Totales");
  if (!items.length || !txt(tot, "GranTotal")) return null;   // sin líneas o sin total no es un DTE completo: no se usa
  const r: DteCertificado = {
    tipo: gen?.attrs.Tipo ?? "", fechaEmision: gen?.attrs.FechaHoraEmision ?? "", moneda: gen?.attrs.CodigoMoneda ?? "GTQ",
    emisor: { nit: emi?.attrs.NITEmisor ?? "", nombre: emi?.attrs.NombreEmisor ?? "", nombreComercial: emi?.attrs.NombreComercial ?? "", establecimiento: emi?.attrs.CodigoEstablecimiento ?? "", afiliacionIva: emi?.attrs.AfiliacionIVA ?? "" },
    receptor: { id: rec?.attrs.IDReceptor ?? "", nombre: rec?.attrs.NombreReceptor ?? "" },
    frases, items,
    totales: { impuestos: hijos(hijo(tot, "TotalImpuestos"), "TotalImpuesto").map((x) => ({ nombre: x.attrs.NombreCorto ?? "", monto: x.attrs.TotalMontoImpuesto ?? "0" })), granTotal: txt(tot, "GranTotal") },
    certificacion: { nit: txt(cert, "NITCertificador"), nombre: txt(cert, "NombreCertificador"), autorizacion: aut.texto.trim(), serie: aut.attrs.Serie ?? "", numero: aut.attrs.Numero ?? "", fecha: txt(cert, "FechaHoraCertificacion") },
  };
  const dir = (n: Nodo | undefined) => n ? [txt(n, "Direccion"), txt(n, "Municipio"), txt(n, "Departamento")].map((x) => x.trim()).filter(Boolean).join(", ") : "";
  const de = dir(hijo(emi, "DireccionEmisor")), dr = dir(hijo(rec, "DireccionReceptor")); if (de) r.emisor.direccion = de; if (dr) r.receptor.direccion = dr;
  const ref = buscar(emision, "ReferenciasNota");
  if (ref) r.referenciaNota = { autorizacion: ref.attrs.NumeroAutorizacionDocumentoOrigen ?? "", serie: ref.attrs.SerieDocumentoOrigen ?? "", numero: ref.attrs.NumeroDocumentoOrigen ?? "", fechaEmision: ref.attrs.FechaEmisionDocumentoOrigen ?? "", motivo: ref.attrs.MotivoAjuste ?? "" };
  const ab = buscar(emision, "AbonosFacturaCambiaria");
  if (ab) r.abonos = hijos(ab, "Abono").map((a) => ({ numero: txt(a, "NumeroAbono"), vencimiento: txt(a, "FechaVencimiento"), monto: txt(a, "MontoAbono") }));
  return r;
}
