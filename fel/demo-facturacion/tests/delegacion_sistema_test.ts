// W5 · Delegación de los pasos fiscales del sistema a `nexa-sys` (SIMULADO y local: base falsa que solo registra llamadas; no hay red ni Supabase).
// Qué se prueba: (1) la función de usuarios NO ejecuta ningún `fel_ses_sys_*` ni lleva credencial de base: envía el JWT de la persona; (2) nexa-sys verifica el JWT, toma la empresa de la BASE (sesión viva/MFA) y fija `p_empresa`;
// (3) todo lo demás se rechaza ANTES de la base de sistema: sin JWT, JWT falso, sesión revocada, otra empresa, función fuera de la lista, métodos/rutas distintas; (4) los errores no filtran detalles de la base.
import assert from "node:assert/strict";
import type { BdDemo } from "../src/bd.ts";
import { conIdentidadDeSesion, ErrorIdentidad, SYS_CON_SESION, SYS_SOLO_DELEGADAS, peticion } from "../src/identidad_sesion.ts";
import { crearClienteDelegacion } from "../src/delegacion_cliente.ts";
import { crearManejadorFiscal, FN_CON_ACTOR, FN_DELEGABLES, RUTA_FISCAL } from "../src/delegacion_manejador.ts";
import { crearManejadorSistema } from "../src/sistema.ts";

const EMP_A = "11111111-1111-4111-8111-111111111111", EMP_B = "22222222-2222-4222-8222-222222222222", DOC = "33333333-3333-4333-8333-333333333333";
const JWT_A = "jwt-de-ana", JWT_B = "jwt-de-beto", JWT_REVOCADO = "jwt-revocado";
function entorno(o: { ttl?: number; ahora?: () => number; errorSys?: Error } = {}) {
  const llamadasSys: { fn: string; args: Record<string, unknown> }[] = [], llamadasApp: string[] = []; let consultasEmpresa = 0;
  const sys = { rpc: async (fn: string, args: Record<string, unknown> = {}) => { llamadasSys.push({ fn, args }); if (o.errorSys) throw o.errorSys; return { ok: true, fn }; } } as unknown as BdDemo;
  const app = { rpc: async (fn: string) => { llamadasApp.push(fn); return null; } } as unknown as BdDemo;
  const verificarJwt = async (j: string) => ([JWT_A, JWT_B, JWT_REVOCADO].includes(j) ? { sub: "persona-" + j, exp: 9e9 } : null);
  const empresaDe = async (j: string) => { consultasEmpresa++; if (j === JWT_REVOCADO) throw new Error("sesión revocada"); return j === JWT_A ? EMP_A : j === JWT_B ? EMP_B : null; };
  const manejador = crearManejadorFiscal({ sys: () => sys, verificarJwt, empresaDe, ttlEmpresaMs: o.ttl, ahora: o.ahora });
  const llamar = (cab: Record<string, string>, cuerpo: unknown, metodo = "POST", ruta = "https://sys.local/functions/v1/nexa-sys/api/sys/v1/fiscal") =>
    manejador(new Request(ruta, { method: metodo, headers: { "content-type": "application/json", ...cab }, body: metodo === "POST" ? (typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo)) : undefined }));
  const cliente = crearClienteDelegacion({ url: "https://sys.local/functions/v1/nexa-sys", fetch: ((u: string, i: RequestInit) => manejador(new Request(u, i))) as typeof fetch });
  const contexto = (jwt: string | null, empresa: string | null = EMP_A) => () => ({ token: "tok", actor: "x", empresa, jwt });
  const bdApi = (jwt: string | null, empresa: string | null = EMP_A) => conIdentidadDeSesion(app, contexto(jwt, empresa), { delegar: cliente });
  return { llamadasSys, llamadasApp, consultas: () => consultasEmpresa, llamar, bdApi, manejador };
}
const o = { sanitizeOps: false, sanitizeResources: false };
const J = (jwt: string) => ({ "x-usuario-jwt": `Bearer ${jwt}` });

Deno.test({ name: "W5 cadena completa: la función de usuarios delega con el JWT; no ejecuta fel_ses_sys_*; nexa-sys fija la empresa verificada y quita p_sesion/p_actor", ...o, fn: async () => {
  const e = entorno(); const r = await e.bdApi(JWT_A).rpc("fel_sys_consumo_reservar", { p_empresa: EMP_A, p_documento: DOC, p_sesion: "x", p_actor: "otro" }) as { ok: boolean };
  assert.equal(r.ok, true); assert.deepEqual(e.llamadasApp, [], "nexa_app no ejecuta nada de este paso");
  assert.equal(e.llamadasSys.length, 1); assert.equal(e.llamadasSys[0].fn, "fel_sys_consumo_reservar"); assert.deepEqual(e.llamadasSys[0].args, { p_empresa: EMP_A, p_documento: DOC });
  const b = await e.bdApi(JWT_A).rpc("fel_sys_bolson_cuenta_simulada", {}) as { ok: boolean }; assert.equal(b.ok, true); assert.equal(e.llamadasSys[1].fn, "fel_sys_bolson_cuenta_simulada"); assert.equal(e.llamadasSys[1].args.p_empresa, EMP_A);
  // sin delegación (transición) el comportamiento anterior no cambia: sale como fel_ses_sys_*
  const contexto = (jwt: string | null, empresa: string | null = EMP_A) => () => ({ token: "tok", actor: "x", empresa, jwt });
  const previo: string[] = []; const sinDelegar = conIdentidadDeSesion({ rpc: async (f: string) => { previo.push(f); return null; } } as unknown as BdDemo, contexto(JWT_A));
  await sinDelegar.rpc("fel_sys_consumo_reservar", { p_empresa: EMP_A }); assert.deepEqual(previo, ["fel_ses_sys_consumo_reservar"]);
}});
Deno.test({ name: "W5 cada una de las funciones delegables (SYS_CON_SESION + SYS_SOLO_DELEGADAS + bolson_cuenta_simulada) llega a nexa-sys como fel_sys_<fn> con la empresa de la sesión", ...o, fn: async () => {
  assert.equal(FN_DELEGABLES.size, SYS_CON_SESION.size + SYS_SOLO_DELEGADAS.size + 1); assert.ok(FN_DELEGABLES.has("bolson_cuenta_simulada")); const e = entorno();
  assert.ok(FN_DELEGABLES.has("digifact_anulacion_iniciar") && FN_DELEGABLES.has("digifact_anulacion_cerrar"), "la anulación de TEST es delegable (migración 32)");
  for (const fn of FN_DELEGABLES) await e.bdApi(JWT_A).rpc(`fel_sys_${fn}`, { p_x: 1 });
  assert.equal(e.llamadasSys.length, FN_DELEGABLES.size); assert.ok(e.llamadasSys.every((c) => c.args.p_empresa === EMP_A && c.fn.startsWith("fel_sys_"))); assert.deepEqual(e.llamadasApp, []);
}});
Deno.test({ name: "W5 función de usuarios: sin JWT en la petición o con otra empresa en el código se rechaza ANTES de salir", ...o, fn: async () => {
  const e = entorno(); let sale = 0; const cl = crearClienteDelegacion({ url: "https://sys.local/x", fetch: (async () => { sale++; return new Response("{}"); }) as typeof fetch });
  const b = conIdentidadDeSesion({ rpc: async () => null } as unknown as BdDemo, () => ({ token: "t", actor: "a", empresa: EMP_A, jwt: null }), { delegar: cl });
  await assert.rejects(() => b.rpc("fel_sys_consumo_reservar", {}), /Sesión no válida/);
  const b2 = conIdentidadDeSesion({ rpc: async () => null } as unknown as BdDemo, () => ({ token: "t", actor: "a", empresa: EMP_A, jwt: JWT_A }), { delegar: cl });
  await assert.rejects(() => b2.rpc("fel_sys_consumo_reservar", { p_empresa: EMP_B }), (x: Error) => x instanceof ErrorIdentidad && (x as ErrorIdentidad).codigo === "identidad_distinta"); assert.equal(sale, 0); assert.equal(e.llamadasSys.length, 0);
  assert.throws(() => crearClienteDelegacion({ url: "http://evil.example/x" }), /https/);
}});
Deno.test({ name: "W5 nexa-sys: sin JWT, JWT falso o sesión revocada → 401 y NUNCA se ejecuta nada en la base de sistema", ...o, fn: async () => {
  const e = entorno(); const cuerpo = { fn: "consumo_reservar", args: {} };
  assert.equal((await e.llamar({}, cuerpo)).status, 401); assert.equal((await e.llamar({ "x-usuario-jwt": "Token abc" }, cuerpo)).status, 401);
  assert.equal((await e.llamar(J("jwt-inventado"), cuerpo)).status, 401); assert.equal((await e.llamar(J(JWT_REVOCADO), cuerpo)).status, 401);
  assert.equal(e.llamadasSys.length, 0);
  const r = await e.bdApi(JWT_REVOCADO).rpc("fel_sys_consumo_reservar", {}).then(() => "ok", (x) => x); assert.ok(r instanceof ErrorIdentidad, "la función de usuarios lo ve como sesión no válida"); assert.equal(e.llamadasSys.length, 0);
}});
Deno.test({ name: "W5 nexa-sys: una empresa distinta a la de la sesión (p_empresa de otra empresa) → 403 identidad_distinta; la empresa de B jamás se usa con el JWT de A", ...o, fn: async () => {
  const e = entorno(); const r = await e.llamar(J(JWT_A), { fn: "consumo_reservar", args: { p_empresa: EMP_B } }); assert.equal(r.status, 403); assert.equal((await r.json()).codigo, "identidad_distinta"); assert.equal(e.llamadasSys.length, 0);
  await e.llamar(J(JWT_B), { fn: "consumo_reservar", args: { p_empresa: EMP_B.toUpperCase() } }); assert.equal(e.llamadasSys.length, 1, "misma empresa en otra capitalización: permitido"); assert.equal(e.llamadasSys[0].args.p_empresa, EMP_B);
}});
Deno.test({ name: "W5 nexa-sys: solo funciones de la lista cerrada (nada de tick, agente, plataforma, nombres raros)", ...o, fn: async () => {
  const e = entorno();
  for (const fn of ["ordenes_vencer", "bolson_revisar", "verificar_saldos", "agente_vincular", "fel_sys_consumo_reservar", "consumo_reservar;drop table x", "CONSUMO_RESERVAR", "../x", "", 5, null]) assert.equal((await e.llamar(J(JWT_A), { fn, args: {} })).status, 403, String(fn));
  assert.equal(e.llamadasSys.length, 0);
}});
Deno.test({ name: "W5 nexa-sys: solicitud mal formada (método, JSON, argumentos, tamaño) y errores sin detalles de la base", ...o, fn: async () => {
  const e = entorno();
  assert.equal((await e.llamar(J(JWT_A), null, "GET")).status, 404); assert.equal((await e.llamar(J(JWT_A), "{no es json")).status, 400);
  assert.equal((await e.llamar(J(JWT_A), { fn: "consumo_reservar", args: [1] })).status, 400); assert.equal((await e.llamar(J(JWT_A), { fn: "consumo_reservar", args: { "x;y": 1 } })).status, 400);
  assert.equal((await e.llamar({ ...J(JWT_A), "content-length": String(9 * 1024 * 1024) }, { fn: "consumo_reservar", args: {} })).status, 413); assert.equal(e.llamadasSys.length, 0);
  const malo = entorno({ errorSys: new Error('relation "public.secreto" does not exist at password=abc') }); const r = await malo.llamar(J(JWT_A), { fn: "consumo_reservar", args: {} });
  assert.equal(r.status, 400); const t = JSON.stringify(await r.json()); assert.ok(!/secreto|password|relation/.test(t), "no filtra detalles internos"); assert.match(t, /Error de base de datos/);
  const neg = entorno({ errorSys: new Error("FEL_SALDO_INSUFICIENTE: el bolsón no alcanza") }); const r2 = await neg.llamar(J(JWT_A), { fn: "consumo_reservar", args: {} }); assert.match(JSON.stringify(await r2.json()), /FEL_SALDO_INSUFICIENTE/);
  await assert.rejects(() => neg.bdApi(JWT_A).rpc("fel_sys_consumo_reservar", {}), /FEL_SALDO_INSUFICIENTE/, "el mensaje de negocio llega a la API como antes");
}});
Deno.test({ name: "W5 caché de empresa: ttl=0 consulta a la base en cada paso (revocación inmediata); con ttl se ahorran viajes y vence; el JWT revocado después del vencimiento se rechaza", ...o, fn: async () => {
  const e0 = entorno(); await e0.llamar(J(JWT_A), { fn: "consumo_reservar", args: {} }); await e0.llamar(J(JWT_A), { fn: "consumo_confirmar", args: {} }); assert.equal(e0.consultas(), 2);
  let t = 1000; const e1 = entorno({ ttl: 5000, ahora: () => t });
  for (let i = 0; i < 4; i++) await e1.llamar(J(JWT_A), { fn: "consumo_reservar", args: {} }); assert.equal(e1.consultas(), 1, "4 pasos seguidos = 1 consulta");
  await e1.llamar(J(JWT_B), { fn: "consumo_reservar", args: {} }); assert.equal(e1.consultas(), 2, "otro JWT no reutiliza la caché");
  assert.equal(e1.llamadasSys.at(-1)!.args.p_empresa, EMP_B); t += 6000; await e1.llamar(J(JWT_A), { fn: "consumo_reservar", args: {} }); assert.equal(e1.consultas(), 3, "vencida: se vuelve a preguntar");
}});
Deno.test({ name: "W5 enrutamiento de nexa-sys: la ruta fiscal se autentica con el JWT (no con el secreto), está anclada y no abre otras rutas; /tick sigue exigiendo el secreto", ...o, fn: async () => {
  const e = entorno(); const sys = { rpc: async () => [] } as unknown as BdDemo;
  const m = crearManejadorSistema({ sys: () => sys, secreto: "s".repeat(30), fiscal: e.manejador }); const post = (ruta: string, cab: Record<string, string> = {}, cuerpo = { fn: "consumo_reservar", args: {} }) => m(new Request("https://x" + ruta, { method: "POST", headers: cab, body: JSON.stringify(cuerpo) }));
  assert.equal((await post("/api/sys/v1/fiscal", J(JWT_A))).status, 200); assert.equal((await post("/functions/v1/nexa-sys/api/sys/v1/fiscal", J(JWT_A))).status, 200);
  assert.equal((await post("/api/sys/v1/fiscal")).status, 401, "sin JWT; el secreto de sistema no sustituye al JWT"); assert.equal((await post("/api/sys/v1/fiscal", { "x-nexa-sys-secreto": "s".repeat(30) })).status, 401);
  for (const r of ["/x/api/sys/v1/fiscal", "/api/sys/v1/fiscal/x", "/api/sys/v1/otra"]) assert.equal((await post(r, J(JWT_A))).status, 404, r);
  assert.equal((await post("/tick")).status, 401); assert.equal((await post("/tick", { "x-nexa-sys-secreto": "s".repeat(30) })).status, 200);
  const sinFiscal = crearManejadorSistema({ sys: () => sys, secreto: "s".repeat(30) }); assert.equal((await sinFiscal(new Request("https://x/api/sys/v1/fiscal", { method: "POST", headers: J(JWT_A), body: "{}" }))).status, 404, "sin la delegación activada la ruta no existe");
  assert.ok(RUTA_FISCAL.test("/api/sys/v1/fiscal") && !RUTA_FISCAL.test("/x/api/sys/v1/fiscal"));
}});
Deno.test({ name: "W5 nexa-sys: aunque la base aceptara el token, un JWT que no pasa la verificación de firma se rechaza antes de preguntar a la base (defensa en profundidad)", ...o, fn: async () => {
  let preguntas = 0, sys = 0; const m = crearManejadorFiscal({ sys: () => ({ rpc: async () => { sys++; return null; } }) as unknown as BdDemo, verificarJwt: async () => null, empresaDe: async () => { preguntas++; return EMP_A; } });
  const r = await m(new Request("https://x/api/sys/v1/fiscal", { method: "POST", headers: J("falsificado"), body: JSON.stringify({ fn: "consumo_reservar", args: {} }) })); assert.equal(r.status, 401); assert.equal(preguntas, 0); assert.equal(sys, 0);
}});

// Migración 32: la anulación de Digifact TEST se escribe SOLO por nexa-sys (nexa_app no ejecuta las fel_sys_digifact_anulacion_*): sale delegada con el JWT, la empresa y el ACTOR los fija nexa-sys.
Deno.test({ name: "W5 anulación de TEST: iniciar/cerrar se DELEGAN (nexa_app no ejecuta nada); el actor sale del `sub` verificado y jamás del cliente; cerrar no lleva actor", ...o, fn: async () => {
  const e = entorno(); assert.deepEqual([...FN_CON_ACTOR], ["digifact_anulacion_iniciar", "whatsapp_registrar"]);
  const args = { p_empresa: EMP_A, p_id: "x", p_doc: DOC, p_op_cert: "y", p_autorizacion: "A", p_nit: "CF", p_fecha: "2026-11-02T10:00:00", p_motivo: "motivo", p_actor: "suplantado", p_ms: 1 };
  const r = await e.bdApi(JWT_A).rpc("fel_sys_digifact_anulacion_iniciar", args) as { ok: boolean }; assert.equal(r.ok, true); assert.deepEqual(e.llamadasApp, [], "nexa_app no ejecuta nada de la anulación");
  assert.equal(e.llamadasSys[0].fn, "fel_sys_digifact_anulacion_iniciar"); assert.equal(e.llamadasSys[0].args.p_empresa, EMP_A); assert.equal(e.llamadasSys[0].args.p_actor, "persona-" + JWT_A, "el actor es el sub del JWT verificado, no el que mandó el código");
  await e.bdApi(JWT_A).rpc("fel_sys_digifact_anulacion_cerrar", { p_empresa: EMP_A, p_id: "x", p_desde: ["anulando"], p_estado: "anulada", p_resultado: null, p_ms: 2, p_intentos: 1 });
  assert.equal(e.llamadasSys[1].fn, "fel_sys_digifact_anulacion_cerrar"); assert.ok(!("p_actor" in e.llamadasSys[1].args), "cerrar no recibe actor (usa el de la anulación)");
  // directo contra nexa-sys: un p_actor del cliente se descarta y se sustituye por el sub; otra empresa se rechaza antes de la base
  const d = await e.llamar(J(JWT_B), { fn: "digifact_anulacion_iniciar", args: { p_empresa: EMP_B, p_actor: "otro-actor", p_id: "z" } }); assert.equal(d.status, 200);
  assert.equal(e.llamadasSys[2].args.p_actor, "persona-" + JWT_B); assert.equal(e.llamadasSys[2].args.p_empresa, EMP_B);
  const x = await e.llamar(J(JWT_A), { fn: "digifact_anulacion_iniciar", args: { p_empresa: EMP_B } }); assert.equal(x.status, 403); assert.equal(e.llamadasSys.length, 3, "la empresa ajena no llega a la base");
  // ninguna otra función delegable recibe actor (el comportamiento de las demás no cambia)
  await e.llamar(J(JWT_A), { fn: "consumo_reservar", args: { p_actor: "z" } }); assert.ok(!("p_actor" in e.llamadasSys[3].args));
  // sin delegación (transición/local) las dos pasan tal cual a la base: nexa_app las rechazaría por privilegios (falla cerrado), no existe ningún fel_ses_sys_* para ellas
  const previo: string[] = []; const sinDelegar = conIdentidadDeSesion({ rpc: async (f: string) => { previo.push(f); return null; } } as unknown as BdDemo, () => ({ token: "tok", actor: "x", empresa: EMP_A, jwt: JWT_A }));
  await sinDelegar.rpc("fel_sys_digifact_anulacion_iniciar", { p_empresa: EMP_A }); assert.deepEqual(previo, ["fel_sys_digifact_anulacion_iniciar"]);
}});

// WhatsApp de facturas: el historial lo escribe SOLO nexa-sys; el actor de «registrar» sale del `sub` verificado (jamás del cliente); nexa_app no ejecuta nada.
Deno.test({ name: "W5 WhatsApp: historial, registro y resultado se DELEGAN; registrar lleva el actor del JWT verificado", ...o, fn: async () => {
  const e = entorno();
  for (const fn of ["doc_whatsapp", "whatsapp_historial", "whatsapp_previa", "whatsapp_conteos", "whatsapp_registrar", "whatsapp_resultado", "whatsapp_pdf", "whatsapp_certificacion"]) assert.ok(FN_DELEGABLES.has(fn), fn);
  await e.bdApi(JWT_A).rpc("fel_sys_whatsapp_registrar", { p_empresa: EMP_A, p_doc: DOC, p_op: "y", p_telefono: "50255551234", p_origen: "manual", p_proveedor: "meta", p_clave: "wa-clave-0001", p_actor: "suplantado", p_reintentar: null });
  await e.bdApi(JWT_A).rpc("fel_sys_whatsapp_historial", { p_empresa: EMP_A, p_doc: DOC });
  assert.deepEqual(e.llamadasApp, [], "nexa_app no toca el historial de WhatsApp");
  assert.equal(e.llamadasSys[0].fn, "fel_sys_whatsapp_registrar"); assert.equal(e.llamadasSys[0].args.p_actor, "persona-" + JWT_A); assert.equal(e.llamadasSys[0].args.p_empresa, EMP_A);
  assert.equal(e.llamadasSys[1].fn, "fel_sys_whatsapp_historial"); assert.ok(!("p_actor" in e.llamadasSys[1].args));
}});
