// Ejecuta pruebas/core/validacion_real.ts contra el simulador local (PostgreSQL real con CORE + pasarela real) y propaga su resultado. Variables: PGSOCK, PGPORT, PGUSER, PGDB y las contraseñas A_PASS, B_PASS, ADM_PASS, C_PASS.
import { ANON, arrancar } from "./supabase_falso.ts";
const s = await arrancar({ host: Deno.env.get("PGSOCK") ?? "/tmp", port: Number(Deno.env.get("PGPORT")), user: Deno.env.get("PGUSER") ?? "postgres", database: Deno.env.get("PGDB") ?? "nexa_core" });
const p = new Deno.Command("deno", { args: ["run", "-A", "pruebas/core/validacion_real.ts"], env: { SUPABASE_URL: s.url, SUPABASE_ANON_KEY: ANON }, stdout: "piped", stderr: "piped" }).spawn();
const o = await p.output(); const out = new TextDecoder().decode(o.stdout) + new TextDecoder().decode(o.stderr);
console.log(out); await s.cerrar(); Deno.exit(o.code);
