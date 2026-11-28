// Extremo a extremo: navegador simulado → pase (PostgreSQL real, sesión real) → módulo remoto simulado → pasarela HTTP real (firma Ed25519) → core_sys.* reales.
// Requiere la base preparada por test_core.sh (empresa «Hotel Tres» con FEL activo, m1 con rol FEL administrador). Variables: PGSOCK, PGPORT.
import postgres from "npm:postgres@3.4.5";
import { crearManejadorHttp } from "../../core/supabase/functions/core-modulos/app.ts";
import { crearDb } from "../../core/supabase/functions/core-modulos/db.ts";
import { ClienteCore, crearDesafio, generarClavesModulo } from "../../core/sdk/core-modulo-sdk.ts";
import { ModuloSimulado } from "../../core/sdk/modulo_simulado.ts";
let fallos = 0; const ok = (c: unknown, m: string) => { if (!c) { fallos++; console.log("FALLO " + m); } else console.log("OK    " + m); };
const sql = postgres({ host: Deno.env.get("PGSOCK") ?? "/tmp", port: Number(Deno.env.get("PGPORT")), user: "postgres", database: "nexa_core", max: 6, prepare: false, onnotice: () => {} });
const claims = (o: unknown) => JSON.stringify(o);
/** Ejecuta fn como una persona real de CORE (JWT con sesión viva), en una transacción que se confirma. */
async function persona<T>(email: string, aal: string, fn: (t: any) => Promise<T>): Promise<T> {
  return await sql.begin(async (t: any) => {
    const [u] = await t`select id from auth.users where email = ${email}`;
    let [s] = await t`select id from auth.sessions where user_id = ${u.id} and aal = ${aal}::auth.aal_level limit 1`;
    if (!s) [s] = await t`insert into auth.sessions (user_id, aal) values (${u.id}, ${aal}::auth.aal_level) returning id`;
    await t`select set_config('request.jwt.claims', ${claims({ sub: u.id, session_id: s.id, aal, role: "authenticated" })}, true), set_config('request.jwt.claim.sub', ${u.id}, true)`;
    await t`set local role authenticated`;
    return await fn(t);
  }) as T;
}
const [{ id: E3 }] = await sql`select id from core.empresas where nombre_comercial = 'Hotel Tres'`; const [{ id: M1 }] = await sql`select id from auth.users where email = 'm1@t.co'`;
await sql`select set_config('request.jwt.claims', '', false)`;
// Pasarela HTTP real sobre la base real
const srv = Deno.serve({ port: 0, onListen: () => {} }, crearManejadorHttp(crearDb(sql))); const url = `http://127.0.0.1:${srv.addr.port}/`;
const kFel = await generarClavesModulo(), kPos = await generarClavesModulo();
await persona("admin@t.co", "aal2", async (t) => { await t`select api.pla_modulo_clave_registrar('fel', 'kid-e2e', ${kFel.publica})`; await t`select api.pla_modulo_clave_registrar('pos', 'kid-e2e', ${kPos.publica})`; });
let ultima: { h: Record<string, string>; b: string } | null = null;
const espia: typeof fetch = (u, init: any) => { ultima = { h: { ...(init.headers as Record<string, string>) }, b: init.body as string }; return fetch(u, init); };
const fel = new ClienteCore({ modulo: "fel", kid: "kid-e2e", clavePrivada: kFel.privada, url, fetch: espia });
const pos = new ClienteCore({ modulo: "pos", kid: "kid-e2e", clavePrivada: kPos.privada, url });
const modFel = new ModuloSimulado(fel, 0);   // ttl 0: revalida con CORE en cada petición (el peor caso para la revocación)
const pedirPase = async (email: string, empresa = E3, modulo = "fel") => { const d = await crearDesafio(); const p = await persona(email, "aal1", async (t) => (await t`select api.pase_emitir(${empresa}, ${modulo}, ${d.desafio}) as p`)[0].p); return { pase: p.pase as string, verificador: d.verificador }; };

// 1. flujo feliz: el usuario cambia de módulo sin iniciar sesión de nuevo
let p = await pedirPase("m1@t.co");
let r = await modFel.entrar(p.pase, p.verificador); ok(r.ok && r.sesion, "el usuario entra al módulo remoto con su sesión de CORE (pase → concesión), sin contraseña");
const S1 = r.sesion!;
ok(await modFel.autorizar(S1, "documentos.emitir") && await modFel.autorizar(S1, "documentos.ver"), "el módulo aplica los permisos que CORE calculó (documentos.emitir/ver)");
ok(!(await modFel.autorizar(S1, "documentos.anular")), "un permiso que CORE no concede (revocado) se niega aunque el cliente lo pida");
ok(!(await modFel.autorizar("sesion-inventada", "documentos.ver")) && !(await modFel.autorizar(S1 + "x", "documentos.ver")), "sesiones del módulo inventadas o alteradas: sin acceso");
// 2. reutilización
const r2 = await modFel.entrar(p.pase, p.verificador); ok(!r2.ok && r2.motivo === "pase_reutilizado", "reutilizar el pase (p. ej. interceptado) se rechaza");
ok(!(await modFel.autorizar(S1, "documentos.ver")), "…y la reutilización revoca la concesión ya abierta (se asume compromiso)");
// 3. otro módulo con pase ajeno / verificador incorrecto
p = await pedirPase("m1@t.co"); const rp = await pos.canjearPase(p.pase, p.verificador); ok(rp.status === 200 && rp.json.ok === false && rp.json.motivo === "pase_invalido", "POS no puede canjear un pase emitido para FEL");
r = await modFel.entrar(p.pase, p.verificador); ok(!r.ok, "…y el pase queda quemado también para FEL");
p = await pedirPase("m1@t.co"); r = await modFel.entrar(p.pase, "verificador-robado-" + "x".repeat(20)); ok(!r.ok && r.motivo === "verificador_incorrecto", "pase sin el verificador del navegador: rechazado");
// 4. replay de la petición firmada contra la pasarela real
p = await pedirPase("m1@t.co"); r = await modFel.entrar(p.pase, p.verificador); const S2 = r.sesion!; ok(r.ok, "nueva entrada válida");
await fel.verificarConcesion(modFel.sesiones.get(S2)!.concesion); const cap = ultima!;
let rr = await fetch(url, { method: "POST", body: cap.b, headers: cap.h }); ok(rr.status === 401 && !(await rr.text()).includes("concesion"), "repetir EXACTAMENTE una petición firmada capturada: 401 (nonce usado)");
rr = await fetch(url, { method: "POST", body: cap.b.replace("verificar", "verificarX"), headers: cap.h }); ok(rr.status === 401, "alterar la petición capturada: 401");
rr = await fetch(url, { method: "POST", body: cap.b, headers: { ...cap.h, "x-core-nonce": "n".repeat(24) } }); ok(rr.status === 401, "cambiar el nonce de la petición capturada: 401");
rr = await fetch(url, { method: "GET" }); ok(rr.status === 405, "GET no permitido");
// 5. revocación inmediata al cambiar permisos / roles / suspensión / sesión
ok(await modFel.autorizar(S2, "documentos.ver"), "antes del cambio, acceso vigente");
await persona("m1@t.co", "aal1", async (t) => { await t`select api.miembro_permiso(${E3}, ${M1}, 'fel', 'documentos.ver', 'revocar')`; });
ok(!(await modFel.autorizar(S2, "documentos.ver")) && !modFel.sesiones.has(S2), "revocar un permiso en CORE corta el acceso del módulo en la siguiente petición y destruye su sesión local");
await persona("m1@t.co", "aal1", async (t) => { await t`select api.miembro_permiso(${E3}, ${M1}, 'fel', 'documentos.ver', 'conceder')`; });
p = await pedirPase("m1@t.co"); r = await modFel.entrar(p.pase, p.verificador); const S3 = r.sesion!;
await sql`delete from auth.sessions where user_id = ${M1}`; ok(!(await modFel.autorizar(S3, "documentos.ver")), "cerrar la sesión en CORE cierra el acceso al módulo");
// 6. renovación y salida voluntaria
p = await pedirPase("m1@t.co"); r = await modFel.entrar(p.pase, p.verificador); const S4 = r.sesion!;
ok(await modFel.autorizar(S4, "documentos.ver") && await modFel.autorizar(S4, "documentos.ver"), "la concesión se renueva al revalidar (varias peticiones seguidas)");
await persona("m1@t.co", "aal1", async (t) => { await t`select api.salir_de_modulos(${E3})`; }); ok(!(await modFel.autorizar(S4, "documentos.ver")), "salir del módulo en CORE cierra la concesión");
// 7. módulos locales no usan pase; desactivar módulo; empresa ajena
try { await persona("m1@t.co", "aal1", async (t) => { await t`select api.pase_emitir(${E3}, 'hotel', ${"0".repeat(64)})`; }); ok(false, "hotel no debía emitir pase"); } catch (e) { ok(String((e as Error).message).includes("CORE_MODULO_LOCAL"), "módulo local: no hay pase (usa la identidad de CORE)"); }
try { await pedirPase("m3@t.co"); ok(false, "persona de otra empresa obtuvo pase"); } catch (e) { ok(String((e as Error).message).includes("CORE_SIN_ACCESO_AL_MODULO"), "persona de otra empresa: no obtiene pase"); }
// 8. operaciones de gestión desde el módulo (aprovisionamiento, eventos, contexto) a través de la pasarela
r = await fel.empresaContexto(E3) as any; ok(r.status === 200 && r.json?.empresa?.nit === "3333333-3" && !JSON.stringify(r.json).includes("password"), "el módulo obtiene el contexto de su empresa (sin credenciales)");
r = await pos.empresaContexto(E3) as any; ok(r.status === 200 && (r.json === null || r.json === undefined), "POS no obtiene el contexto de una empresa que no tiene POS");
let ev = await fel.eventosLeer(0, 50) as any; ok(ev.status === 200 && Array.isArray(ev.json) && ev.json.every((e: any) => typeof e.tipo === "string"), "eventos de CORE para el módulo (por la pasarela)");
ok(!JSON.stringify((await pos.eventosLeer(0, 200)).json).includes(E3), "POS no ve eventos de empresas que no lo tienen");
r = await fel.verificarAcceso(E3, M1, "documentos.emitir") as any; ok(r.status === 200 && r.json?.permitido === true, "verificación puntual de acceso por la pasarela (permiso real)");
r = await fel.verificarAcceso(E3, M1, "documentos.anular") as any; ok(r.status === 200 && r.json?.permitido === false, "…y se niega el permiso revocado");
// 9. clave revocada → la pasarela corta al módulo de inmediato
await persona("admin@t.co", "aal2", async (t) => { await t`select api.pla_modulo_clave_revocar('pos', 'kid-e2e')`; });
ok((await pos.eventosLeer()).status === 401, "clave revocada en CORE: el módulo queda fuera al instante");
await srv.shutdown(); await sql.end();
console.log(fallos ? "GATEWAY (extremo a extremo) FALLO " + fallos : "GATEWAY (extremo a extremo) OK"); Deno.exit(fallos ? 1 : 0);
