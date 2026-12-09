// Comprobación de SOLO LECTURA contra Digifact PRODUCCIÓN: un inicio de sesión con el usuario de API de UNA empresa y una consulta del NIT de esa misma empresa (no certifica, no consulta documentos, no gasta DTE).
// Lo ejecuta el flujo protegido fel-produccion.yml (fase «digifact-login»). Nunca imprime valores: solo SI/NO y la FORMA de los datos.
//   DIGIFACT_PROD_USERNAME, DIGIFACT_PROD_PASSWORD, DIGIFACT_PROD_NIT      deno run --allow-env --allow-net=nucgt.digifact.com nube/verificar_login_produccion.ts
import { crearDigifactGt, PRODUCCION_AUTORIZADA, soloUsuario } from "../../proveedores/src/digifact_gt.ts";
const env = (k: string) => (Deno.env.get(k) ?? "").trim();
let mal = 0; const fila = (ok: boolean, txt: string) => { console.log(`  ${ok ? "SI " : "NO "} ${txt}`); if (!ok) mal++; };
console.log("== Inicio de sesión en Digifact PRODUCCIÓN (solo SI/NO; sin valores; no se certifica nada)");
const u = env("DIGIFACT_PROD_USERNAME"), c = Deno.env.get("DIGIFACT_PROD_PASSWORD") ?? "", nit = env("DIGIFACT_PROD_NIT");
fila(!!u, "existe el usuario de la empresa"); fila(!!c, "existe la contraseña de la empresa"); fila(/^\d{4,12}$/.test(nit.replace(/^0+/, "")), "NIT de la empresa con forma válida");
console.log(`  --  forma del usuario (sin mostrarlo): ${soloUsuario(u).length} caracteres${u !== soloUsuario(u) ? ", traía el prefijo GT.<NIT>. (se usa solo la parte del usuario)" : ""}; contraseña: ${c.length} caracteres${/^\s|\s$/.test(c) ? ", CON espacios al inicio o al final" : ""}`);
if (mal === 0) {
  try {
    const cli = crearDigifactGt({ ambiente: "produccion", produccion: PRODUCCION_AUTORIZADA, nit, usuario: u, obtenerClave: () => c });
    const t = await cli.token(); fila(typeof t === "string" && t.length > 10, "Digifact PRODUCCIÓN aceptó el inicio de sesión (usuario de la empresa)");
    // consulta de NIT (solo lectura): el NIT de la PROPIA empresa; solo SI/NO, nunca el nombre
    try { const r = await cli.consultarNit(nit.replace(/^0+/, "")); fila(r.encontrado, "la consulta de NIT de PRODUCCIÓN responde (NIT de la propia empresa encontrado; nombre no impreso)"); }
    catch (e) { fila(false, `la consulta de NIT de PRODUCCIÓN falló — ${e instanceof Error ? e.message.slice(0, 120).replace(/\d{6,}/g, "<n>") : "error"}`); }
  } catch (e) { fila(false, `Digifact PRODUCCIÓN no aceptó el inicio de sesión — ${e instanceof Error ? e.message.slice(0, 160) : "error"}`); }
}
console.log(mal === 0 ? "RESULTADO: el usuario de la empresa entra a Digifact PRODUCCIÓN." : `RESULTADO: ${mal} requisito(s) en NO.`);
Deno.exit(mal === 0 ? 0 : 1);
