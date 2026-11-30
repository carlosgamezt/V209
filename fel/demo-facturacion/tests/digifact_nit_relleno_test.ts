// El NIT de las credenciales puede traer ceros a la izquierda (12 dígitos) y la huella aprobada salió del DTE sin relleno: es el MISMO NIT y debe habilitarse; otro NIT, no.
import { assert } from "jsr:@std/assert@1";
import { crearDigifactDesdeEntorno } from "../src/digifact_entorno.ts";
import { huellaEmisor } from "../../proveedores/src/datos_emisor.ts";
const emisor = { nombre: "EMISOR DE PRUEBA", nombreComercial: "PRUEBA", afiliacionIva: "GEN", codigoEstablecimiento: "2", correo: "", direccion: { direccion: "CALLE 1", codigoPostal: "01001", municipio: "GUATEMALA", departamento: "GUATEMALA", pais: "GT" }, frases: [{ tipo: 1, escenario: 2 }] };
const empresa = "10000000-0000-0000-0000-0000000000d0";
const arma = async (nitCred: string, nitDte: string) => { const huella = await huellaEmisor({ ...emisor, nit: nitDte } as never);
  const v: Record<string, string> = { FEL_DIGIFACT_TEST: "habilitado", FEL_DIGIFACT_TEST_EMPRESA: empresa, DIGIFACT_TEST_USERNAME: "USUARIO", DIGIFACT_TEST_PASSWORD: "clave", DIGIFACT_TEST_NIT: nitCred, FEL_DIGIFACT_TEST_EMISOR: JSON.stringify(emisor), FEL_DIGIFACT_TEST_HUELLA: huella };
  return crearDigifactDesdeEntorno((k) => v[k]); };
Deno.test("NIT con ceros a la izquierda reproduce la huella del DTE sin relleno", async () => { assert(!!(await arma("000005888492", "5888492")).servicio); });
Deno.test("NIT sin relleno y huella con el mismo NIT", async () => { assert(!!(await arma("5888492", "5888492")).servicio); });
Deno.test("un NIT distinto NO habilita", async () => { assert(!(await arma("000005888493", "5888492")).servicio); });
