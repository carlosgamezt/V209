// NEXA CORE · Edge Function «core-modulos» (pasarela firmada para módulos remotos). Se despliega con verify_jwt = false: la autenticación es la firma Ed25519 del módulo.
// Revisión 3 (29-nov: despliegue tras la aplicación de privilegios mínimos). Secreto: CORE_DB_URL (conexión de un rol que pueda hacer SET ROLE core_worker). NUNCA se imprime.
import postgres from "npm:postgres@3.4.5";
import { crearManejadorHttp } from "./app.ts";
import { crearDb } from "./db.ts";

const url = Deno.env.get("CORE_DB_URL") ?? Deno.env.get("SUPABASE_DB_URL");
const sql = url ? postgres(url, { max: 3, idle_timeout: 20, prepare: false }) : null;
Deno.serve(crearManejadorHttp(sql ? crearDb(sql) : { transaccion: () => Promise.reject(new Error("sin base de datos")) }));
