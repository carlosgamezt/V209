// Adaptador PostgreSQL de la pasarela (npm:postgres). Cada petición es UNA transacción: SET LOCAL ROLE core_worker + reclamación «modulo»; solo funciones de core_sys con plantillas fijas.
import type { Db, Tx } from "./handler.ts";

const FUNCIONES = new Set(["pase_canjear", "concesion_verificar", "verificar_acceso", "empresa_contexto", "aprov_tomar", "aprov_completar", "eventos_leer", "eventos_confirmar"]);
// Parámetros de cada función de core_sys (el orden coincide con handler.ts); el módulo va primero salvo en verificar_acceso/empresa_contexto, que lo piden primero también.
const PLANTILLA: Record<string, string> = {
  pase_canjear: "select core_sys.pase_canjear($1, $2, $3) as r", concesion_verificar: "select core_sys.concesion_verificar($1, $2::uuid, $3::boolean) as r",
  verificar_acceso: "select core_sys.verificar_acceso($1, $2::uuid, $3::uuid, $4) as r", empresa_contexto: "select core_sys.empresa_contexto($1, $2::uuid) as r",
  aprov_tomar: "select core_sys.aprov_tomar($1, $2::int) as r", aprov_completar: "select core_sys.aprov_completar($1, $2::uuid, $3::boolean, $4) as r",
  eventos_leer: "select core_sys.eventos_leer($1, $2::bigint, $3::int) as r", eventos_confirmar: "select core_sys.eventos_confirmar($1, $2::bigint) as r",
};
export const crearDb = (sql: any): Db => ({
  async transaccion(modulo, fn) {
    return await sql.begin(async (t: any) => {
      await t`select set_config('request.jwt.claims', ${JSON.stringify({ modulo, role: "core_worker" })}, true)`;
      await t`set local role core_worker`;
      const tx: Tx = {
        claveObtener: async (kid) => (await t`select core_sys.clave_obtener(${modulo}, ${kid}) as k`)[0].k,
        nonceUsar: async (kid, nonce, ts) => (await t`select core_sys.nonce_usar(${modulo}, ${kid}, ${nonce}, to_timestamp(${ts})) as ok`)[0].ok === true,
        llamar: async (fn2, args) => {
          if (!FUNCIONES.has(fn2)) throw new Error("función no permitida");
          return (await t.unsafe(PLANTILLA[fn2], [modulo, ...args] as never[]))[0].r;
        },
      };
      return await fn(tx);
    }) as never;
  },
});
