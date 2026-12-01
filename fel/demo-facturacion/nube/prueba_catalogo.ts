// VERIFICACIÓN HOSPEDADA (solo lectura) del catálogo de 20 productos de PRUEBA por la API REAL de nexa-fel-test, como lo hace la pantalla (mismas rutas): primera página sin escribir nada (productos disponibles al tocar el campo),
// búsqueda por nombre, por código interno y por código de barras exacto (lector HID). Persona de prueba de la MISMA empresa que el propietario. Solo conteos y códigos de prueba; nunca datos personales.
//   FEL_PRUEBA_URL=https://<página>.pages.dev FEL_PRUEBA_EMISOR='correo|clave' deno run -A nube/prueba_catalogo.ts
import { JarraCookies } from "./jarra_cookies.ts";
const url = (Deno.env.get("FEL_PRUEBA_URL") ?? "").replace(/\/$/, ""); if (!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(url) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) { console.error("FEL_PRUEBA_URL debe ser la página https://….pages.dev de pruebas."); Deno.exit(2); }
const [correo, clave] = (Deno.env.get("FEL_PRUEBA_EMISOR") ?? "").split("|"); if (!correo || !clave) { console.error("Falta FEL_PRUEBA_EMISOR (correo|clave)."); Deno.exit(2); }
const fallos: string[] = []; const ok = (c: boolean, m: string) => { console.log(`${c ? "OK   " : "FALLO"} ${m}`); if (!c) fallos.push(m); };
type J = Record<string, any>; // deno-lint-ignore no-explicit-any
const jarra = new JarraCookies();
async function ll(m: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(url + ruta, { method: m, redirect: "manual", headers: { "x-demo": "1", "content-type": "application/json", ...(jarra.cabecera() ? { cookie: jarra.cabecera() } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  jarra.guardar(r.headers.getSetCookie()); let json: J = {}; try { json = JSON.parse(await r.text()); } catch { /* sin cuerpo */ } return { status: r.status, json };
}
const filas = (j: J): J[] => { for (const k of ["filas", "items", "conceptos", "datos"]) if (Array.isArray(j[k])) return j[k] as J[]; return []; };
const total = (j: J): number => Number(j.total ?? j.cantidad ?? filas(j).length);
const l = await ll("POST", "/api/auth/login", { correo, clave }); ok(l.status === 200 && l.json.autenticado === true, `persona de prueba de la empresa de pruebas: entra (HTTP ${l.status})`);
const pag = async (q: string, tam = 25) => await ll("GET", `/api/conceptos?${new URLSearchParams({ pagina: "1", tam: String(tam), q, tipo: "todos", inactivos: "0" })}`);
const p0 = await pag(""); ok(p0.status === 200 && total(p0.json) >= 20, `al tocar el campo (sin escribir): ${total(p0.json)} productos disponibles (HTTP ${p0.status}; esperados ≥ 20)`);
const prueba = filas(p0.json).filter((f) => String(f.descripcion ?? "").startsWith("[PRUEBA]")); ok(prueba.length >= 1, `la primera página muestra productos de PRUEBA (${prueba.length} de ${filas(p0.json).length})`);
const todos = await pag("[PRUEBA]", 50); ok(filas(todos.json).length === 20 || total(todos.json) === 20, `los productos «[PRUEBA]»: ${total(todos.json)} (esperados 20)`);
const pn = await pag("martillo"); ok(filas(pn.json).some((f) => /martillo/i.test(String(f.descripcion))), `búsqueda por nombre «martillo»: ${filas(pn.json).length} resultado(s)`);
const pc = await pag("FER-001"); ok(filas(pc.json).some((f) => /FER-001/.test(String(f.descripcion))), `búsqueda por código interno «FER-001»: ${filas(pc.json).length} resultado(s)`);
const pb = await pag("2000007770010", 50); ok(filas(pb.json).filter((f) => String(f.codigo) === "2000007770010").length === 1, `código de barras exacto 2000007770010: ${filas(pb.json).filter((f) => String(f.codigo) === "2000007770010").length} concepto con ese código (esperado 1)`);
const a = filas(pb.json).find((f) => String(f.codigo) === "2000007770010"); if (a) ok(Number(a.precio_unitario ?? a.precio) > 0 && String(a.descripcion ?? "").length > 3, `el concepto trae descripción y precio (precio ${Number(a.precio_unitario ?? a.precio)})`);
if (fallos.length) { console.error(`CATÁLOGO: ${fallos.length} fallo(s)`); Deno.exit(1); } console.log("CATÁLOGO DE PRUEBA VISIBLE POR LA API REAL: OK");
