// core-accesos · «usuarios de inicio» (C23): con nuevo=true un usuario que ya existe NO recibe acceso a la empresa; sin nuevo, el comportamiento anterior no cambia.
import { manejar, claveReinicio, type Deps } from "../../supabase/functions/core-accesos/handler.ts";
let fallos = 0; const ok = (c: boolean, m: string) => { console.log((c ? "OK    " : "FALLO ") + m); if (!c) fallos++; };
const E = "11111111-1111-4111-8111-111111111111";
function deps(existentes: string[]) {
  const log: string[] = [];
  const d: Deps = {
    validar: async () => "creador", usuarioDe: async () => ({ id: "creador" }),
    buscar: async (c) => existentes.includes(c) ? { id: "u-" + c, sistegua: false, plataforma: false } : null,
    crearCuenta: async (c) => { log.push("crear " + c); return "n-" + c; }, borrarCuenta: async () => {},
    otorgar: async (_a, _e, u, r, nueva) => { log.push("otorgar " + u + " " + r[0].codigo + " " + nueva); },
    validarGerente: async (_j, _e, roles) => { if (roles && roles.some((r) => r.codigo === "administrador")) throw new Error("CORE_ROL_NO_PERMITIDO: el gerente solo crea meseros"); return "gerente"; },
    otorgarGerente: async (a, _e, u, r) => { log.push("gotorgar " + a + " " + u + " " + r[0].codigo); },
    restablecerGerente: async (a, _e, u) => { log.push("grestablecer " + a + " " + u); },
    prefijoOcupado: async (u) => { const m = u.match(/^(.+?)(mesero|cocina|barra|caja|encargado|gerente)\d+$/); return m && m[1] === "mayor" ? "mayor" : null; },
    restablecer: async () => { log.push("restablecer"); }, ponerClave: async (_u, c) => { log.push("clave " + c); }, claveCambiada: async (u) => { log.push("opcional " + u); }, azar: (n) => new Uint32Array(n).map((_, i) => i * 7),
  };
  return { d, log };
}
const cuerpo = (x: Record<string, unknown>) => JSON.stringify({ accion: "crear", empresa: E, roles: [{ modulo: "restaurante", codigo: "mesero" }], ...x });
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "trigal.mesero1", nuevo: true }), d);
  ok(s.status === 200 && s.json.usuario === "trigal.mesero1" && String(s.json.clave).split("").sort().join("") === "123456" && log.join("|") === "crear trigal.mesero1@planes.sistegua.com|otorgar n-trigal.mesero1@planes.sistegua.com mesero true|opcional n-trigal.mesero1@planes.sistegua.com", "v632 nuevo: crea la cuenta con 1 al 6 aleatorio, le da el rol Mesero y el cambio de contraseña es opcional"); }
{ const { d, log } = deps(["fratelli.mesero1@planes.sistegua.com"]); const s = await manejar("Bearer x", cuerpo({ usuario: "fratelli.mesero1", nuevo: true }), d);
  ok(s.status === 409 && log.length === 0 && /ya existe/.test(String(s.json.error)), "nuevo: si el usuario ya existe NO se le da acceso (409) y no se toca nada"); }
{ const { d, log } = deps(["fratelli.mesero1@planes.sistegua.com"]); const s = await manejar("Bearer x", cuerpo({ usuario: "fratelli.mesero1" }), d);
  ok(s.status === 200 && s.json.existente === true && log[0].startsWith("otorgar"), "sin «nuevo», Dar acceso sigue sumando acceso a una cuenta existente (sin cambios)"); }
{ const { d } = deps([]); d.validar = async () => { throw new Error("CORE_PLATAFORMA_REQUERIDA"); }; const s = await manejar("Bearer x", cuerpo({ usuario: "trigal.mesero2", nuevo: true }), d);
  ok(s.status === 403, "solo el creador (lo decide PostgreSQL): otro usuario recibe 403"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "ana@correo.com" }), d);
  ok(s.status === 200 && s.json.clave !== "123456" && String(s.json.clave).length === 10 && !log.some((x) => x.startsWith("opcional")), "Dar acceso (sin «nuevo») sigue con clave aleatoria y cambio obligatorio"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", JSON.stringify({ accion: "restablecer", empresa: E, user: E, inicio: true }), d);
  const c = String(s.json.clave); ok(s.status === 200 && /^[1-6]{6}$/.test(c) && c.split("").sort().join("") === "123456" && log.join("|") === "restablecer|clave " + c + "|opcional " + E, "v632 restablecer de usuario de inicio: números del 1 al 6 en orden aleatorio (" + c + "), sin cambio obligatorio"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", JSON.stringify({ accion: "restablecer", empresa: E, user: E }), d);
  ok(s.status === 200 && s.json.clave !== "123456" && !log.some((x) => x.startsWith("opcional")), "restablecer desde Panel CORE (sin «inicio»): aleatoria y obligatoria, como antes"); }
// C26 · gerente
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "casamesero3", nuevo: true, gerente: true }), d);
  ok(s.status === 200 && String(s.json.clave).split("").sort().join("") === "123456" && log.join("|") === "crear casamesero3@planes.sistegua.com|gotorgar gerente n-casamesero3@planes.sistegua.com mesero|opcional n-casamesero3@planes.sistegua.com", "C26 gerente: crea cuenta nueva de mesero (1 al 6 aleatorio) por core.gerente_otorgar"); }
{ const { d, log } = deps(["casamesero1@planes.sistegua.com"]); const s = await manejar("Bearer x", cuerpo({ usuario: "casamesero1", gerente: true }), d);
  ok(s.status === 409 && log.length === 0, "C26 gerente: nunca da acceso a una cuenta que ya existe (409, sin tocar nada)"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", JSON.stringify({ accion: "crear", empresa: E, usuario: "casagerente2", roles: [{ modulo: "restaurante", codigo: "administrador" }], gerente: true }), d);
  ok(s.status === 403 && log.length === 0 && /solo crea/.test(String(s.json.error)), "C26 gerente: no puede crear otro gerente (403)"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "ana@correo.com", gerente: true }), d);
  ok(s.status === 400 && log.length === 0, "C26 gerente: solo usuarios cortos, no correos"); }
{ const { d, log } = deps([]); d.validarGerente = async () => { throw new Error("CORE_GERENTE_REQUERIDO: solo el gerente o el dueño del restaurante"); }; const s = await manejar("Bearer x", cuerpo({ usuario: "casamesero4", gerente: true }), d);
  ok(s.status === 403 && log.length === 0 && /solo el gerente/.test(String(s.json.error)), "C26: un mesero o cajero no crea usuarios (403)"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", JSON.stringify({ accion: "restablecer", empresa: E, user: E, gerente: true }), d);
  const c = String(s.json.clave); ok(s.status === 200 && c.split("").sort().join("") === "123456" && log.join("|") === "grestablecer gerente " + E + "|clave " + c + "|opcional " + E, "v632 gerente: nueva contraseña con 1 al 6 aleatorio (" + c + ") por core.gerente_restablecer"); }
{ const { d, log } = deps([]); d.restablecerGerente = async () => { throw new Error("CORE_NO_PERMITIDO: a esta persona solo le cambia la contraseña el creador de Nexa"); }; const s = await manejar("Bearer x", JSON.stringify({ accion: "restablecer", empresa: E, user: E, gerente: true }), d);
  ok(s.status === 403 && !log.some((x) => x.startsWith("clave")), "C26 gerente: si PostgreSQL lo niega, no se toca la contraseña"); }
{ const { d } = deps([]); d.azar = (n) => crypto.getRandomValues(new Uint32Array(n)); const vistas = new Set<string>(); for (let i = 0; i < 200; i++) vistas.add(claveReinicio(d));
  ok([...vistas].every((c) => c.split("").sort().join("") === "123456") && vistas.size > 50, "v632: claveReinicio siempre usa 1–6 una vez cada uno y varía (" + vistas.size + " distintas en 200)"); }
// C29 · nombre corto único en todo Nexa (Carlos 16-dic): «mayor» ya es de otra empresa
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "mayormesero1", nuevo: true }), d);
  ok(s.status === 409 && log.length === 0 && /lo usa otra empresa/.test(String(s.json.error)) && !/ya existe|ya está en uso/.test(String(s.json.error)), "C29: el creador no puede crear mayormesero1 si «mayor» es de otra empresa (409, sin tocar nada, sin saltar de número)"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "mayormesero9", nuevo: true, gerente: true }), d);
  ok(s.status === 409 && log.length === 0 && /lo usa otra empresa/.test(String(s.json.error)), "C29: el gerente tampoco puede usar un nombre corto de otra empresa"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "mariscomesero1", nuevo: true }), d);
  ok(s.status === 200 && log[0] === "crear mariscomesero1@planes.sistegua.com", "C29: un nombre corto libre («marisco») se crea normal"); }
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "mayormesero1" }), d);
  ok(s.status === 200 && log[0].startsWith("crear"), "C29: «Dar acceso» del Panel CORE (sin «nuevo») no cambia"); }
console.log(fallos ? "CON FALLOS" : "TODO OK"); if (fallos) Deno.exit(1);
