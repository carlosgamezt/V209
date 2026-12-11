// core-accesos · «usuarios de inicio» (C23): con nuevo=true un usuario que ya existe NO recibe acceso a la empresa; sin nuevo, el comportamiento anterior no cambia.
import { manejar, type Deps } from "../../supabase/functions/core-accesos/handler.ts";
let fallos = 0; const ok = (c: boolean, m: string) => { console.log((c ? "OK    " : "FALLO ") + m); if (!c) fallos++; };
const E = "11111111-1111-4111-8111-111111111111";
function deps(existentes: string[]) {
  const log: string[] = [];
  const d: Deps = {
    validar: async () => "creador", usuarioDe: async () => ({ id: "creador" }),
    buscar: async (c) => existentes.includes(c) ? { id: "u-" + c, sistegua: false, plataforma: false } : null,
    crearCuenta: async (c) => { log.push("crear " + c); return "n-" + c; }, borrarCuenta: async () => {},
    otorgar: async (_a, _e, u, r, nueva) => { log.push("otorgar " + u + " " + r[0].codigo + " " + nueva); },
    restablecer: async () => {}, ponerClave: async () => {}, claveCambiada: async () => {}, azar: (n) => new Uint32Array(n).map((_, i) => i * 7),
  };
  return { d, log };
}
const cuerpo = (x: Record<string, unknown>) => JSON.stringify({ accion: "crear", empresa: E, roles: [{ modulo: "restaurante", codigo: "mesero" }], ...x });
{ const { d, log } = deps([]); const s = await manejar("Bearer x", cuerpo({ usuario: "trigal.mesero1", nuevo: true }), d);
  ok(s.status === 200 && s.json.usuario === "trigal.mesero1" && typeof s.json.clave === "string" && log.join("|") === "crear trigal.mesero1@planes.sistegua.com|otorgar n-trigal.mesero1@planes.sistegua.com mesero true", "nuevo: crea la cuenta con clave temporal y le da el rol Mesero"); }
{ const { d, log } = deps(["fratelli.mesero1@planes.sistegua.com"]); const s = await manejar("Bearer x", cuerpo({ usuario: "fratelli.mesero1", nuevo: true }), d);
  ok(s.status === 409 && log.length === 0 && /ya existe/.test(String(s.json.error)), "nuevo: si el usuario ya existe NO se le da acceso (409) y no se toca nada"); }
{ const { d, log } = deps(["fratelli.mesero1@planes.sistegua.com"]); const s = await manejar("Bearer x", cuerpo({ usuario: "fratelli.mesero1" }), d);
  ok(s.status === 200 && s.json.existente === true && log[0].startsWith("otorgar"), "sin «nuevo», Dar acceso sigue sumando acceso a una cuenta existente (sin cambios)"); }
{ const { d } = deps([]); d.validar = async () => { throw new Error("CORE_PLATAFORMA_REQUERIDA"); }; const s = await manejar("Bearer x", cuerpo({ usuario: "trigal.mesero2", nuevo: true }), d);
  ok(s.status === 403, "solo el creador (lo decide PostgreSQL): otro usuario recibe 403"); }
console.log(fallos ? "CON FALLOS" : "TODO OK"); if (fallos) Deno.exit(1);
