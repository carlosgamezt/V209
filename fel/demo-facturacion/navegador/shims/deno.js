// Subconjunto de la API global «Deno» que el servidor usa DENTRO de los modulos de la API: solo Deno.env.get (lectura de configuracion).
// Nada de archivos, red ni procesos. El entorno es FIJO y sin secretos: correo SIMULADO y nada de Digifact/Resend/Supabase.
// Se importa PRIMERO en worker.ts (antes de cualquier otro modulo) para que exista cuando se evaluan los modulos.
const ENTORNO = { FEL_CORREO: "simulado" };
const env = { get: (k) => Object.prototype.hasOwnProperty.call(ENTORNO, k) ? ENTORNO[k] : undefined, has: (k) => k in ENTORNO, toObject: () => ({ ...ENTORNO }) };
globalThis.Deno = { env, args: [], build: { os: "browser" }, unrefTimer() {} };
export const ENTORNO_FIJO = ENTORNO;
