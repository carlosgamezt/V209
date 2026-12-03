// Pruebas del manejador de core-accesos con dependencias falsas (sin red ni base de datos). Uso: deno test -A pruebas/core/accesos_test.ts
import { manejar, normalizarUsuario, type Deps } from "../../supabase/functions/core-accesos/handler.ts";
import { assert, assertEquals } from "jsr:@std/assert@1";
const E = "11111111-1111-4111-8111-111111111111";
function falso(o: Partial<Deps> = {}) {
  const L: string[] = []; const cuentas = new Map<string, string>([["ya.existe@planes.sistegua.com", "U-EX"]]);
  const d: Deps = {
    validar: async (jwt) => { L.push("validar"); if (jwt !== "maestro") throw new Error("CORE_PLATAFORMA_REQUERIDA"); return "ACTOR"; },
    usuarioDe: async (jwt) => (jwt ? { id: "YO" } : null),
    buscar: async (c) => (cuentas.has(c) ? { id: cuentas.get(c)!, sistegua: false, plataforma: false } : null),
    crearCuenta: async (c) => { L.push("crear:" + c); cuentas.set(c, "U-NUEVA"); return "U-NUEVA"; },
    borrarCuenta: async (id) => { L.push("borrar:" + id); },
    otorgar: async (_a, _e, u, _r, nueva) => { L.push(`otorgar:${u}:${nueva}`); },
    restablecer: async () => { L.push("restablecer"); },
    ponerClave: async (id) => { L.push("clave:" + id); },
    claveCambiada: async (id) => { L.push("cambiada:" + id); },
    azar: (n) => new Uint32Array(n).map((_, i) => i * 7), ...o };
  return { d, L };
}
const R = [{ modulo: "hotel", codigo: "recepcion_caja" }];
Deno.test("sin sesión no hace nada", async () => { const { d, L } = falso(); const s = await manejar(null, "{}", d); assertEquals(s.status, 401); assertEquals(L.length, 0); });
Deno.test("una persona que no es el creador no crea cuentas", async () => { const { d, L } = falso(); const s = await manejar("Bearer normal", JSON.stringify({ accion: "crear", empresa: E, usuario: "recepcion.rio", roles: R }), d); assertEquals(s.status, 403); assert(!L.some((x) => x.startsWith("crear"))); });
Deno.test("el creador crea la cuenta nueva con contraseña temporal y la marca para cambiarla", async () => {
  const { d, L } = falso(); const s = await manejar("Bearer maestro", JSON.stringify({ accion: "crear", empresa: E, usuario: "Recepción Río", roles: R }), d);
  assertEquals(s.status, 200); assertEquals(s.json.usuario, "recepcion.rio"); assertEquals(String(s.json.clave).length, 10); assertEquals(s.json.existente, false);
  assertEquals(L, ["validar", "crear:recepcion.rio@planes.sistegua.com", "otorgar:U-NUEVA:true"]); });
Deno.test("si la persona ya tiene cuenta solo suma el acceso y no toca su contraseña", async () => {
  const { d, L } = falso(); const s = await manejar("Bearer maestro", JSON.stringify({ accion: "crear", empresa: E, usuario: "ya.existe", roles: R }), d);
  assertEquals(s.json.existente, true); assertEquals(s.json.clave, undefined); assertEquals(L, ["validar", "otorgar:U-EX:false"]); });
Deno.test("si falla la asignación se borra la cuenta recién creada", async () => {
  const { d, L } = falso({ otorgar: async () => { throw new Error("CORE_EMPRESA_INACTIVA"); } }); const s = await manejar("Bearer maestro", JSON.stringify({ accion: "crear", empresa: E, usuario: "nuevo.x", roles: R }), d);
  assertEquals(s.status, 400); assertEquals(s.json.error, "CORE_EMPRESA_INACTIVA"); assert(L.includes("borrar:U-NUEVA")); });
Deno.test("valida usuario, roles y empresa antes de llamar a nada", async () => {
  for (const b of [{ usuario: "ab", roles: R, empresa: E }, { usuario: "ok.user", roles: [], empresa: E }, { usuario: "ok.user", roles: R, empresa: "x" }, { usuario: "a b@c", roles: R, empresa: E }, { usuario: "ok.user", roles: [{ modulo: "hotel;drop", codigo: "x" }], empresa: E }]) {
    const { d, L } = falso(); const s = await manejar("Bearer maestro", JSON.stringify({ accion: "crear", ...b }), d); assertEquals(s.status, 400); assertEquals(L.length, 0); } });
Deno.test("cambiar MI contraseña: mínimo 8 y no obvia; al cambiarla se quita la marca", async () => {
  let { d, L } = falso(); assertEquals((await manejar("Bearer x", JSON.stringify({ accion: "clave", clave: "corta" }), d)).status, 400);
  assertEquals((await manejar("Bearer x", JSON.stringify({ accion: "clave", clave: "12345678" }), d)).status, 400); assertEquals(L.length, 0);
  ({ d, L } = falso()); const s = await manejar("Bearer x", JSON.stringify({ accion: "clave", clave: "Hotel-Rio-2026" }), d); assertEquals(s.status, 200); assertEquals(L, ["clave:YO", "cambiada:YO"]); });
Deno.test("Nueva contraseña: solo el creador y con la comprobación del servidor primero", async () => {
  const U = "22222222-2222-4222-8222-222222222222"; let { d, L } = falso(); assertEquals((await manejar("Bearer normal", JSON.stringify({ accion: "restablecer", empresa: E, user: U }), d)).status, 403); assert(!L.some((x) => x.startsWith("clave")));
  ({ d, L } = falso()); const s = await manejar("Bearer maestro", JSON.stringify({ accion: "restablecer", empresa: E, user: U }), d); assertEquals(s.status, 200); assertEquals(L, ["validar", "restablecer", "clave:" + U]);
  ({ d, L } = falso({ restablecer: async () => { throw new Error("CORE_CUENTA_SISTEGUA"); } })); const m = await manejar("Bearer maestro", JSON.stringify({ accion: "restablecer", empresa: E, user: U }), d); assertEquals(m.json.error, "CORE_CUENTA_SISTEGUA"); assert(!L.some((x) => x.startsWith("clave"))); });
Deno.test("normalizar usuario", () => { assertEquals(normalizarUsuario("Dueño@Gmail.com")?.correo, "dueño@gmail.com"); assertEquals(normalizarUsuario("carlosgamez@planes.sistegua.com")?.usuario, "carlosgamez"); assertEquals(normalizarUsuario("x"), null); });
