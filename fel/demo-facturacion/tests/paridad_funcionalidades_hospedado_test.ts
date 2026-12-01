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

// Inventario de configuración (sin valores): toda variable marcada «crítica» debe estar en el generador del despliegue hospedado; así un cambio de entorno no puede quitar una funcionalidad aprobada sin que esta prueba falle.
Deno.test("inventario de configuración: toda variable crítica la configura el despliegue hospedado", async () => {
  const inv = (await leer("tools/inventario-configuracion.lista")).split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("|"));
  assert(inv.length >= 30, "el inventario se cargó");
  const gen = (await leer("tools/hospedado-secretos.sh")) + (await leer("tools/hospedado-comun.sh"));
  const faltan = inv.filter((f) => f[3] === "si" && !gen.includes(f[0])).map((f) => f[0]);
  assert(faltan.length === 0, `variables críticas que el despliegue hospedado no configura: ${faltan.join(", ")}`);
  assert(inv.every((f) => f.length === 5 && /^[A-Z0-9_]+$/.test(f[0])), "formato del inventario (sin valores)");
});
