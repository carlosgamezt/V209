// CONCILIACIÓN EXTERNA (SOLO LECTURA): consulta a Digifact TEST (SHARED_GETDTEINFO, por autorización) cada documento recibido y lo compara con lo guardado en NEXA.
// Entrada (entorno FEL_CONC_DOCS): líneas «BR|autorizacion|serie|numero|importe|fecha_certificacion|estado_fiscal». Nunca imprime credenciales, NIT del comprador ni XML; ante un error muestra su mensaje (sin secretos).
import { crearDigifactGt, ErrorDigifact } from "../../proveedores/src/digifact_gt.ts";
const env = (k: string) => Deno.env.get(k) ?? "";
const filas = env("FEL_CONC_DOCS").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split("|"));
const c = crearDigifactGt({ ambiente: "test", nit: env("DIGIFACT_TEST_NIT").trim(), usuario: env("DIGIFACT_TEST_USERNAME"), obtenerClave: () => env("DIGIFACT_TEST_PASSWORD") });
const num = (x: string) => { const n = Number(x); return Number.isFinite(n) ? n : NaN; };
let pendientes = 0;
for (const [br, aut, serie, numero, importe, fechaCert, estado] of filas) {
  console.log(`-- BR-${br.padStart(4, "0")}  autorización ${aut}  (NEXA: serie ${serie}, número ${numero}, importe ${importe}, certificada ${fechaCert}, estado ${estado})`);
  try {
    const r = await c.consultarDte(aut);
    if (!r.encontrado) { pendientes++; console.log("   DIGIFACT: NO ENCONTRADO por SHARED_GETDTEINFO (respuesta sin filas con GUID)"); continue; }
    const ok = (b: boolean) => (b ? "coincide" : "DIFERENTE");
    console.log(`   DIGIFACT: encontrado · tipo ${r.tipoDte} · autorización ${ok(r.autorizacion.toUpperCase() === aut.toUpperCase())} · serie ${r.serie} (${ok(r.serie === serie)}) · número ${r.numero} (${ok(r.numero === numero)}) · total ${r.total} (${ok(num(r.total) === num(importe))}) · fecha de emisión ${r.fechaEmision} · anulado ${r.anulado === null ? "no informado" : r.anulado}`);
  } catch (e) { pendientes++; console.log(`   DIGIFACT: ERROR ${e instanceof ErrorDigifact ? `[${e.tipo}${e.estadoHttp ? ` ${e.estadoHttp}` : ""}] ` : ""}${(e instanceof Error ? e.message : String(e)).slice(0, 240)}`); }
}
console.log(pendientes === 0 ? "RESULTADO: todos encontrados en Digifact TEST" : `RESULTADO: ${pendientes} sin confirmar (no encontrado o con error)`);
