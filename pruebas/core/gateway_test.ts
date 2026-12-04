// Pruebas del manejador de la pasarela core-modulos con una base FALSA (sin red): firma, fecha, nonce, lista cerrada de acciones, límites y ausencia de detalles internos.
import { cadenaAFirmar, type Db, estadoNuevo, manejar, MAX_CUERPO, MAX_FALLOS, type Tx } from "../../supabase/functions/core-modulos/handler.ts";
import { b64u, ClienteCore, crearDesafio, generarClavesModulo, limiteVigente } from "../../core/sdk/core-modulo-sdk.ts";
let fallos = 0; const ok = (c: unknown, m: string) => { if (!c) { fallos++; console.log("FALLO " + m); } else console.log("OK    " + m); };
const k = await generarClavesModulo(), otra = await generarClavesModulo();
const claves: Record<string, string> = { "fel:clave-1": k.publica, "fel:revocada": "" };
const usados = new Set<string>(); const llamadas: any[] = []; let explota = false;
const db: Db = { transaccion: async (modulo, fn) => {
  const tx: Tx = {
    claveObtener: async (kid) => claves[modulo + ":" + kid] || null,
    nonceUsar: async (kid, nonce) => { const x = modulo + kid + nonce; if (usados.has(x)) return false; usados.add(x); return true; },
    llamar: async (f, a) => { if (explota) throw new Error("SECRETO-INTERNO-postgres://x"); llamadas.push([modulo, f, a]); return { ok: true, f }; },
  }; return await fn(tx);
} };
let ahora = Date.now();
const cliente = (o: Partial<{ clavePrivada: string; kid: string; modulo: string; ahora: () => number }> = {}) => new ClienteCore({
  modulo: "fel", kid: "clave-1", clavePrivada: k.privada, url: "http://pasarela/", ahora: () => ahora, ...o,
  fetch: async (_u, init: any) => { const h = new Headers(init.headers); const r = await manejar({ headers: (n) => h.get(n), cuerpo: init.body }, db, () => ahora); lastReq = { h, body: init.body }; return new Response(JSON.stringify(r.json), { status: r.status }); },
});
let lastReq: { h: Headers; body: string } = null as never;
const U = "00000000-0000-0000-0000-0000000000f1", E = "00000000-0000-0000-0000-0000000000e3";
const reenviar = async (h: Headers, body: string, cambio: (h: Headers, b: string) => [Headers, string] = (a, b) => [a, b], t = ahora) => { const [h2, b2] = cambio(new Headers(h), body); return manejar({ headers: (n) => h2.get(n), cuerpo: b2 }, db, () => t); };

let r = await cliente().canjearPase("p".repeat(64), "verificador-ok");
ok(r.status === 200 && r.json.ok && llamadas.at(-1)[1] === "pase_canjear" && llamadas.at(-1)[2][0] === "p".repeat(64), "petición firmada válida: se ejecuta la operación del módulo correcto");
const H = lastReq.h, B = lastReq.body;
ok((await reenviar(H, B)).status === 401, "repetición exacta de una petición firmada (replay): rechazada por nonce");
r = await cliente().verificarConcesion(E, true); ok(r.status === 200 && llamadas.at(-1)[2][1] === true, "nonce nuevo: se acepta la siguiente petición");
const n0 = llamadas.length;
ok((await reenviar(H, B, (h, b) => { h.set("x-core-nonce", "OTRO-NONCE-1234567890"); return [h, b]; })).status === 401, "cambiar el nonce sin volver a firmar: firma inválida");
ok((await reenviar(H, B, (h, b) => [h, b.replace("verificador-ok", "verificador-xx")])).status === 401, "alterar el cuerpo: firma inválida");
ok((await reenviar(H, B, (h, b) => { h.set("x-core-modulo", "pos"); return [h, b]; })).status === 401, "cambiar el módulo declarado: sin clave/firma válida");
ok((await cliente({ clavePrivada: otra.privada }).canjearPase("p".repeat(64), "verificador-ok")).status === 401, "firma con la clave privada de otro: rechazada");
ok((await cliente({ kid: "desconocida" }).canjearPase("p".repeat(64), "verificador-ok")).status === 401, "kid desconocido: rechazado");
ok((await cliente({ kid: "revocada" }).canjearPase("p".repeat(64), "verificador-ok")).status === 401, "clave revocada o vencida: rechazada");
ok((await reenviar(H, B, undefined, ahora + 120_000)).status === 401 && (await reenviar(H, B, undefined, ahora - 120_000)).status === 401, "fecha fuera de ±60 s: rechazada");
ok((await cliente({ ahora: () => ahora - 300_000 }).canjearPase("p".repeat(64), "verificador-ok")).status === 401, "petición con reloj atrasado: rechazada");
ok((await reenviar(H, B, (h, b) => { h.delete("x-core-firma"); return [h, b]; })).status === 401, "sin firma: rechazada");
ok((await reenviar(H, B, (h, b) => { h.set("x-core-ts", "12ab"); return [h, b]; })).status === 401, "fecha malformada: rechazada");
ok(llamadas.length === n0, "ninguna de las peticiones rechazadas ejecutó operaciones");
r = await manejar({ headers: () => null, cuerpo: "{}" }, db); ok(r.status === 401, "sin cabeceras: rechazada");
ok((await manejar({ headers: (n) => H.get(n), cuerpo: "x".repeat(MAX_CUERPO + 1) }, db)).status === 413, "cuerpo demasiado grande: rechazado");
// firma válida pero acción/parámetros inválidos (el módulo no puede elegir funciones arbitrarias)
const firmarCrudo = async (cuerpo: string) => { const ts = String(Math.floor(ahora / 1000)), nonce = b64u(crypto.getRandomValues(new Uint8Array(18)));
  const kk = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(k.privada.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(k.privada.length / 4) * 4, "=")), (c) => c.charCodeAt(0)), { name: "Ed25519" }, false, ["sign"]);
  const f = b64u(await crypto.subtle.sign("Ed25519", kk, new TextEncoder().encode(await cadenaAFirmar("fel", "clave-1", ts, nonce, cuerpo))));
  return manejar({ headers: (n) => ({ "x-core-modulo": "fel", "x-core-kid": "clave-1", "x-core-ts": ts, "x-core-nonce": nonce, "x-core-firma": f } as any)[n] ?? null, cuerpo }, db, () => ahora); };
r = await firmarCrudo(JSON.stringify({ accion: "drop_table" })); ok(r.status === 400 && r.json.error === "accion_desconocida", "acción fuera de la lista cerrada: 400");
r = await firmarCrudo(JSON.stringify({ accion: "verificar_acceso; drop table x" })); ok(r.status === 400, "nombre de acción con inyección: 400");
r = await firmarCrudo(JSON.stringify({ accion: "concesion_verificar", concesion: "no-es-uuid" })); ok(r.status === 400 && r.json.error === "parametros_invalidos", "parámetros mal formados: 400");
r = await firmarCrudo("no es json"); ok(r.status === 400, "cuerpo no JSON (con firma válida): 400, sin ejecutar");
r = await firmarCrudo(JSON.stringify({ accion: "aprov_tomar", max: 9999 })); ok(r.status === 200 && llamadas.at(-1)[2][0] === 20, "los límites numéricos se acotan (máx. 20)");
explota = true; r = await cliente().eventosLeer(); ok(r.status === 500 && !JSON.stringify(r.json).includes("SECRETO"), "error interno: respuesta genérica sin detalles ni cadenas de conexión"); explota = false;
// defensa contra abuso: clave desconocida recordada y límite de rechazos (sin tocar la base)
{ const est = estadoNuevo(); let consultas = 0; const dbc: Db = { transaccion: async (m, fn) => { consultas++; return await db.transaccion(m, fn) } };
  const hdr = async (kid: string) => { const ts = String(Math.floor(ahora / 1000)), nonce = b64u(crypto.getRandomValues(new Uint8Array(18))); return { "x-core-modulo": "fel", "x-core-kid": kid, "x-core-ts": ts, "x-core-nonce": nonce, "x-core-firma": "AAAA" + "A".repeat(80) } as Record<string, string> };
  const h1 = await hdr("kid-nuevo"); await manejar({ headers: (n) => h1[n] ?? null, cuerpo: "{}" }, dbc, () => ahora, est); const c1 = consultas;
  const h2 = await hdr("kid-nuevo"); const r2 = await manejar({ headers: (n) => h2[n] ?? null, cuerpo: "{}" }, dbc, () => ahora, est);
  ok(c1 === 1 && consultas === 1 && r2.status === 401, "clave desconocida: la segunda petición se rechaza sin consultar la base (caché negativa de 30 s)");
  for (let i = 0; i < MAX_FALLOS + 5; i++) { const h = await hdr("kid-x" + i); await manejar({ headers: (n) => h[n] ?? null, cuerpo: "{}" }, dbc, () => ahora, est) }
  const antes = consultas; const h3 = await hdr("kid-otro"); const r3 = await manejar({ headers: (n) => h3[n] ?? null, cuerpo: "{}" }, dbc, () => ahora, est);
  ok(r3.status === 429 && consultas === antes, "tras " + MAX_FALLOS + " rechazos por minuto responde 429 sin tocar la base (protege la conexión de CORE)");
  const h4 = await hdr("kid-otro2"); const r4 = await manejar({ headers: (n) => h4[n] ?? null, cuerpo: "{}" }, dbc, () => ahora + 61_000, est);
  ok(r4.status === 401, "pasada la ventana de un minuto vuelve a atender (no bloquea a los módulos legítimos de forma permanente)"); }
const d = await crearDesafio(); ok(d.desafio.length === 64 && /^[0-9a-f]+$/.test(d.desafio) && d.verificador.length >= 40, "SDK: verificador y desafío PKCE (SHA-256 hex)");
ok(limiteVigente({ limites: { certificaciones_mes: 100 } }, "certificaciones_mes") === 100 && limiteVigente({ limites: { certificaciones_mes: 0 } }, "certificaciones_mes") === 0, "SDK: límite vigente = número (0 incluido)");
ok(limiteVigente({ limites: { certificaciones_mes: null } }, "certificaciones_mes") === null && limiteVigente({ limites: {} }, "certificaciones_mes") === null, "SDK: null o clave ausente = sin límite");
ok(limiteVigente({}, "certificaciones_mes") === undefined && limiteVigente(null, "certificaciones_mes") === undefined && limiteVigente({ limites: { certificaciones_mes: 1.5 as number } }, "certificaciones_mes") === undefined && limiteVigente({ limites: { certificaciones_mes: -1 } }, "certificaciones_mes") === undefined, "SDK: CORE sin C20 o valor no válido = no cambiar nada");
console.log(fallos ? "GATEWAY (unidad) FALLO " + fallos : "GATEWAY (unidad) OK"); Deno.exit(fallos ? 1 : 0);
