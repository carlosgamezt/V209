// REGLA del propietario: ningún cambio de entorno, rediseño u optimización puede quitar una funcionalidad aprobada sin su autorización expresa.
// Guarda: el flujo hospedado (nexa-fel-test) debe configurar las consultas REALES de NIT y de CUI que el flujo anterior (publicar-nube) ya configuraba; sin ellas el receptor cae al simulador.
import { assert } from "jsr:@std/assert@1";
const leer = (r: string) => Deno.readTextFile(new URL(`../../${r}`, import.meta.url));
Deno.test("paridad de funcionalidades: el flujo hospedado conserva las consultas reales de NIT y CUI (y se retiran al apagar Digifact)", async () => {
  const antes = await leer("tools/publicar-nube.sh"), sec = await leer("tools/hospedado-secretos.sh"), com = await leer("tools/hospedado-comun.sh");
  for (const v of ["FEL_DIGIFACT_NIT", "FEL_DIGIFACT_NIT_EMPRESA", "FEL_DIGIFACT_CUI", "FEL_DIGIFACT_CUI_EMPRESA"]) {
    assert(antes.includes(v), `el flujo anterior configuraba ${v}`);
    assert(sec.includes(v), `el flujo hospedado debe configurar ${v} (funcionalidad aprobada: consulta real de NIT/CUI)`);
    assert(com.includes(v), `${v} debe retirarse de la función cuando Digifact se apaga`);
  }
});
