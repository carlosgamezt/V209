// Arranca el simulador local de Supabase (pruebas/core/supabase_falso.ts) y escribe «URL=...» en la salida; se detiene al cerrarse la entrada estándar. Variables: PGSOCK, PGPORT, PGUSER, PGDB.
import { arrancar } from "./supabase_falso.ts";
const s = await arrancar({ host: Deno.env.get("PGSOCK") ?? "/tmp", port: Number(Deno.env.get("PGPORT")), user: Deno.env.get("PGUSER") ?? "postgres", database: Deno.env.get("PGDB") ?? "nexa_core" });
console.log("URL=" + s.url);
const b = new Uint8Array(16); while ((await Deno.stdin.read(b)) !== null) { /* espera */ }
await s.cerrar(); Deno.exit(0);
