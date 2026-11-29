// FEL como módulo remoto de NEXA CORE · PASE DE MÓDULO, sesión ligada a la concesión, permisos, vínculo, revocación y aislamiento.
// Todo LOCAL y SIMULADO: la pasarela de CORE es la real (vendorizada) en proceso sobre un CORE simulado en memoria; FEL es el real (API + sesiones + PGlite con las migraciones y la propuesta M-CORE). Sin red, sin CORE real.
// Uso: deno test -A tests/core_modulo_test.ts
import assert from "node:assert/strict";
import { ClienteCore, generarClavesModulo } from "../src/core_sdk.ts";
import { ANTIGUEDAD_SENSIBLE_MS, configCoreDeEntorno, coreDeEntorno, idFelDe, MAPEO_PERMISOS, traducirPermisos } from "../src/core_modulo.ts";
import { tickCore } from "../src/core_aprovisionar.ts";
import { empresaCore, entrarPorPase, montar, personaCore, todos, type Montaje } from "./core/montaje.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };
const sys = (m: Montaje) => ({ cliente: m.cliente, rpc: m.bd.rpc, crearUsuario: m.bd.crearUsuario, ttlMs: 60_000, avisar: (x: string) => m.avisos.push(x) });
/** Empresa de CORE con FEL activo, aprovisionada en FEL por el trabajador, con un administrador inicial vinculado (la forma normal de empezar). */
async function empresaAprovisionada(m: Montaje, n: number, o: { admin?: boolean; nit?: string } = {}) {
  const e = empresaCore(m, n, { nit: o.nit }); const admin = personaCore(m, e, n * 10 + 1, todos, "Administrador Inicial");
  m.core.modulosActivos.delete(`${e}|fel`);   // el módulo se activa al completarse el aprovisionamiento
  m.core.encolar(e, "fel", "activar", { emision_real_habilitada: false, ambiente: "pruebas", ...(o.admin === false ? {} : { admin_inicial: admin.id, admin_inicial_nombre: "Administrador Inicial" }) });
  const r = await tickCore(sys(m)); assert.equal(r.estado, "ok"); assert.equal(r.completados, 1, JSON.stringify(m.core.aprovs.at(-1)));
  return { empresa: e, admin };
}
const permisosFel = async (m: Montaje, empresa: string, felUser: string) => await m.bd.rpc("fel_permisos_efectivos", { p_empresa: empresa, p_user: felUser }) as string[];
const felUserDe = async (m: Montaje, coreEmpresa: string, coreUser: string) => (await m.bd.filas<{ fel_user_id: string }>("select fel_user_id from public.core_vinculos where core_empresa_id = $1 and core_user_id = $2", [coreEmpresa, coreUser]))[0]?.fel_user_id;

Deno.test({ name: "traducción de permisos: lista cerrada, desconocido = nada, jamás gobierno de FEL", ...opts, fn: () => {
  assert.deepEqual(traducirPermisos(["documentos.anular"]), ["fiscal.anular"]);
  assert.deepEqual(traducirPermisos(["permiso.raro", "usuarios.gestionar", "__proto__", "constructor", 7, null]), [], "lo desconocido no concede nada (ni nombres de Object.prototype)");
  assert.deepEqual(traducirPermisos("documentos.ver"), [], "no es una lista");
  const todosFel = new Set(traducirPermisos(todos));
  for (const g of ["usuarios.gestionar", "usuarios.ver", "conciliacion.aprobar", "fiscal.conciliar", "agentes.administrar", "auditoria.ver", "consumo.ver", "facturacion.ver"]) assert.ok(!todosFel.has(g), `${g} no se concede por CORE`);
  assert.deepEqual(Object.keys(MAPEO_PERMISOS).sort(), [...todos].sort(), "el mapeo cubre exactamente los permisos que CORE define para fel (manifiestos/fel.json)");
  assert.ok(Object.isFrozen(MAPEO_PERMISOS));
} });

Deno.test({ name: "pase correcto: sesión sin contraseña, permisos traducidos, vínculo creado por el aprovisionamiento", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const r = await entrarPorPase(m, empresa, admin); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.origen, "core"); assert.ok(r.cookie?.startsWith("fel_sid="));
    assert.equal((await m.http("GET", "/api/sesion", undefined, r.cookie!)).json.autenticado, true);
    const est = await m.http("GET", "/api/estado", undefined, r.cookie!); assert.equal(est.status, 200, JSON.stringify(est.json));
    assert.equal(est.json.usuario.rol, "emisor", "rol de FEL más cercano a los permisos traducidos (la diferencia va en permisos_extra/revocados); lo que manda son los permisos exactos");
    const fel = (await felUserDe(m, empresa, admin.id))!, efectivos = await permisosFel(m, empresa, fel);
    assert.deepEqual(efectivos, traducirPermisos(todos), "los permisos de FEL son EXACTAMENTE los traducidos de CORE");
    assert.ok(!efectivos.includes("usuarios.gestionar"));
    // la cuenta nacida de CORE NO tiene contraseña utilizable
    const usuario = est.json.usuario.clave ?? (await m.bd.filas<{ usuario: string }>("select usuario from public.core_vinculos limit 1"))[0].usuario;
    for (const clave of ["", "demo1234", "core", admin.id]) assert.equal((await m.http("POST", "/api/sesion/entrar", { usuario, clave })).status, 401, "sin contraseña utilizable");
    // la concesión quedó ligada y auditada; el identificador de sesión no está en claro en la base
    const [{ n }] = await m.bd.filas<{ n: number }>("select count(*)::int as n from public.core_sesiones"); assert.equal(n, 1);
    const [{ t }] = await m.bd.filas<{ t: string }>("select token_hash as t from public.core_sesiones"); assert.ok(!r.cookie!.includes(t) && /^[0-9a-f]{64}$/.test(t));
    assert.ok((await m.bd.filas("select 1 from public.auditoria where accion = 'core.sesion_abierta'")).length === 1);
    // CORE vio exactamente un canje
    assert.equal(m.core.contar("pase_canjear"), 1);
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "pase reutilizado, verificador incorrecto, pase ajeno o inventado: no hay sesión (y reutilizar corta la ya abierta)", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const x = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore);
    const ok = await m.http("POST", "/api/core/pase", x); assert.equal(ok.status, 200);
    const otra = await m.http("POST", "/api/core/pase", x); assert.equal(otra.status, 401); assert.equal(otra.json.motivo, "pase_reutilizado"); assert.equal(otra.cookie, null, "sin cookie");
    // CORE revocó la concesión de la primera sesión: FEL la corta en la ruta sensible (inmediato) aunque el caché corto no haya vencido
    const S0 = "/api/documentos/00000000-0000-0000-0000-000000000000/certificar";
    assert.notEqual((await m.http("POST", S0, { clave: "x".repeat(20) }, ok.cookie!)).status, 401, "recién comprobada (< 5 s): la ruta sensible no repite la consulta");
    m.core.ahora += ANTIGUEDAD_SENSIBLE_MS + 100;
    const sens = await m.http("POST", S0, { clave: "x".repeat(20) }, ok.cookie!);
    assert.equal(sens.status, 401, "ruta sensible: comprobación inmediata de la concesión (latencia máxima 5 s, no el TTL)"); assert.equal((await m.http("GET", "/api/sesion", undefined, ok.cookie!)).json.autenticado, false);
    // verificador incorrecto (alguien con el pase pero sin el verificador del navegador): se rechaza y el pase queda quemado
    const y = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore);
    const mal = await m.http("POST", "/api/core/pase", { pase: y.pase, verificador: "verificador-robado-" + "x".repeat(20) }); assert.equal(mal.status, 401); assert.equal(mal.json.motivo, "verificador_incorrecto");
    assert.equal((await m.http("POST", "/api/core/pase", y)).json.motivo, "pase_invalido", "el pase ya está quemado, aun con el verificador correcto");
    // pase inventado / mal formado / sin cabecera de la aplicación
    assert.equal((await m.http("POST", "/api/core/pase", { pase: "a".repeat(64), verificador: "b".repeat(43) })).json.motivo, "pase_invalido");
    assert.equal((await m.http("POST", "/api/core/pase", { pase: "corto", verificador: "b" })).status, 400);
    const sinCab = await m.api(new Request("http://127.0.0.1/api/core/pase", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(y) })); assert.equal(sinCab.status, 403, "sin x-demo: no (anti-CSRF por comprobación previa de CORS)");
    assert.equal((await m.http("GET", "/api/core/pase")).status, 405, "solo POST");
    assert.equal((await m.api(new Request("http://127.0.0.1/api/core/otra", { method: "POST", headers: { "x-demo": "1" } }))).status, 404);
    // un pase de otra persona de CORE ligada a una sesión de CORE ya cerrada
    const z = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore); m.core.cerrarSesionCore(admin.sesionCore);
    assert.equal((await m.http("POST", "/api/core/pase", z)).json.motivo, "sesion_terminada");
    assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int as n from public.core_sesiones"))[0].n, 0, "ninguna sesión ligada quedó abierta");
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "suplantación: petición firmada con OTRA clave, clave revocada y repetición (nonce) — la pasarela real las rechaza y FEL no abre nada", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const impostor = await generarClavesModulo();
    const falso = new ClienteCore({ modulo: "fel", kid: m.kid, clavePrivada: impostor.privada, url: m.core.url, fetch: m.core.fetch, ahora: () => m.core.ahora });
    const x = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore);
    assert.equal((await falso.canjearPase(x.pase, x.verificador)).status, 401, "firma con otra clave privada");
    // FEL configurado con una clave equivocada: responde «CORE no disponible» (nunca un «pase malo»), sin cookie, sin quemar el pase
    const fel2 = await montar({ cliente: { clavePrivada: impostor.privada } });
    try {
      const e2 = empresaCore(fel2, 1), p2 = personaCore(fel2, e2, 11, todos);
      const r = await entrarPorPase(fel2, e2, p2); assert.equal(r.status, 502); assert.equal(r.json.codigo, "core_no_disponible"); assert.equal(r.cookie, null);
      assert.ok(!JSON.stringify(r.json).includes(impostor.privada) && fel2.avisos.every((a) => !a.includes(impostor.privada)), "la clave privada nunca se imprime");
    } finally { await fel2.cerrar(); }
    // el pase sigue valiéndole al módulo legítimo (el rechazo por firma no lo consumió)
    assert.equal((await m.http("POST", "/api/core/pase", x)).status, 200);
    // repetición exacta de una petición firmada capturada
    let captura: { h: Record<string, string>; b: string } | null = null;
    const espia: typeof fetch = (u, init) => { captura = { h: { ...((init as RequestInit).headers as Record<string, string>) }, b: String((init as RequestInit).body) }; return m.core.fetch(u, init); };
    const legit = new ClienteCore({ modulo: "fel", kid: m.kid, clavePrivada: m.privada, url: m.core.url, fetch: espia, ahora: () => m.core.ahora });
    const c1 = await legit.verificarConcesion([...m.core.concesiones.keys()][0]); assert.equal(c1.status, 200);
    const rr = await m.core.fetch(m.core.url, { method: "POST", body: captura!.b, headers: captura!.h }); assert.equal(rr.status, 401, "misma petición firmada reenviada: nonce ya usado");
    const rr2 = await m.core.fetch(m.core.url, { method: "POST", body: captura!.b.replace("renovar\":false", "renovar\":true"), headers: captura!.h }); assert.equal(rr2.status, 401, "cuerpo alterado: firma inválida");
    // clave revocada en CORE: el módulo queda fuera al instante
    m.core.revocarClave("fel", m.kid);
    const y = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore); const r3 = await m.http("POST", "/api/core/pase", y); assert.equal(r3.status, 502);
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "permisos: desconocido = sin acceso; mezcla conserva solo lo conocido; el rol más cercano refleja los permisos exactos", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa } = await empresaAprovisionada(m, 1);
    // solo un permiso desconocido → 403 sin acceso, nada abierto
    const raro = personaCore(m, empresa, 12, ["permiso.raro"]); const r1 = await entrarPorPase(m, empresa, raro);
    assert.equal(r1.status, 403); assert.equal(r1.json.codigo, "sin_acceso"); assert.equal(r1.cookie, null);
    assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int as n from public.core_vinculos where core_user_id = $1", [raro.id]))[0].n, 0, "ni siquiera se crea el vínculo");
    // conocido + desconocido: solo lo conocido
    const mix = personaCore(m, empresa, 13, ["documentos.ver", "permiso.raro", "usuarios.gestionar"]);
    // se vincula explícitamente (vinculación por quien administra), como la haría el aprovisionamiento o una herramienta de plataforma
    const fel = await idFelDe(empresa, mix.id); await m.bd.crearUsuario(fel, "x@fel.invalid"); await m.bd.rpc("fel_core_vincular", { p_core_empresa: empresa, p_core_user: mix.id, p_fel_user: fel, p_nombre: "Persona Mixta" });
    const r2 = await entrarPorPase(m, empresa, mix); assert.equal(r2.status, 200, JSON.stringify(r2.json));
    assert.deepEqual(await permisosFel(m, empresa, fel), traducirPermisos(["documentos.ver"]));
    assert.equal((await m.http("GET", "/api/estado", undefined, r2.cookie!)).json.usuario.rol, "lector");
    // emisor: documentos.emitir + clientes/conceptos → rol «emisor» con fiscal.certificar de más (permisos exactos)
    const em = personaCore(m, empresa, 14, ["documentos.ver", "documentos.emitir", "clientes.gestionar", "conceptos.gestionar"]);
    const fe = await idFelDe(empresa, em.id); await m.bd.crearUsuario(fe, "y@fel.invalid"); await m.bd.rpc("fel_core_vincular", { p_core_empresa: empresa, p_core_user: em.id, p_fel_user: fe, p_nombre: "Emisor Uno" });
    const r3 = await entrarPorPase(m, empresa, em); assert.equal(r3.status, 200);
    assert.deepEqual(await permisosFel(m, empresa, fe), traducirPermisos(["documentos.ver", "documentos.emitir", "clientes.gestionar", "conceptos.gestionar"]));
    assert.ok(!(await permisosFel(m, empresa, fe)).includes("fiscal.anular") && !(await permisosFel(m, empresa, fe)).includes("empresa.editar"));
    // la base rechaza por sí misma los permisos de gobierno aunque alguien los pida directamente
    const g = await m.bd.rpc("fel_core_sesion_abrir", { p_token_hash: "a".repeat(64), p_core_empresa: empresa, p_core_user: mix.id, p_concesion: crypto.randomUUID(), p_permisos: ["usuarios.gestionar", "conciliacion.aprobar"] }).then(() => "abrio", (e) => (e as Error).message);
    assert.match(String(g), /sin permisos de FEL/);
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "persona sin vínculo: rechazada; con el primer-administrador APAGADO nunca se vincula sola; con él encendido solo la primera con permiso de administración", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa } = await empresaAprovisionada(m, 1, { admin: false });
    const ana = personaCore(m, empresa, 15, todos); const r = await entrarPorPase(m, empresa, ana);
    assert.equal(r.status, 403); assert.equal(r.json.codigo, "sin_vinculo"); assert.equal(r.cookie, null);
    assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int as n from public.core_vinculos"))[0].n, 0);
    assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int as n from public.core_sesiones"))[0].n, 0);
  } finally { await m.cerrar(); }
  const a = await montar({ autovincular: true });
  try {
    const { empresa } = await empresaAprovisionada(a, 1, { admin: false });
    const lector = personaCore(a, empresa, 16, ["documentos.ver"]), admin = personaCore(a, empresa, 17, todos);
    assert.equal((await entrarPorPase(a, empresa, lector)).json.codigo, "sin_vinculo", "un lector no es el primer administrador");
    const r1 = await entrarPorPase(a, empresa, admin); assert.equal(r1.status, 200, JSON.stringify(r1.json));
    const otro = personaCore(a, empresa, 18, todos);
    assert.equal((await entrarPorPase(a, empresa, otro)).json.codigo, "sin_vinculo", "la empresa ya tiene a su primer administrador");
    assert.equal((await a.bd.filas<{ n: number }>("select count(*)::int as n from public.core_vinculos"))[0].n, 1);
  } finally { await a.cerrar(); }
  // empresa que CORE tiene pero FEL todavía no aprovisionó
  const b = await montar();
  try { const e = empresaCore(b, 1), p = personaCore(b, e, 19, todos); const r = await entrarPorPase(b, e, p); assert.equal(r.status, 403); assert.equal(r.json.codigo, "empresa_no_aprovisionada"); } finally { await b.cerrar(); }
} });

Deno.test({ name: "caché corto de la concesión: sin consultas redundantes (ráfaga = 0, vencido = 1 aun con peticiones simultáneas)", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const r = await entrarPorPase(m, empresa, admin); const c = r.cookie!;
    const v0 = m.core.contar("concesion_verificar"); assert.equal(v0, 0);
    for (let i = 0; i < 12; i++) assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 200);
    assert.equal(m.core.contar("concesion_verificar"), 0, "dentro del TTL no se consulta a CORE");
    m.core.ahora += 61_000;   // vence el caché corto
    const rafaga = await Promise.all(Array.from({ length: 10 }, () => m.http("GET", "/api/estado", undefined, c)));
    assert.ok(rafaga.every((x) => x.status === 200)); assert.equal(m.core.contar("concesion_verificar"), 1, "10 peticiones simultáneas con el caché vencido = UNA consulta");
    for (let i = 0; i < 5; i++) await m.http("GET", "/api/estado", undefined, c); assert.equal(m.core.contar("concesion_verificar"), 1);
    // la ruta sensible fuerza la comprobación, pero no si se comprobó hace menos de ANTIGUEDAD_SENSIBLE_MS
    const S = "/api/documentos/00000000-0000-0000-0000-000000000000/certificar";
    await m.http("POST", S, { clave: "x".repeat(20) }, c); assert.equal(m.core.contar("concesion_verificar"), 1, "recién comprobada: no se repite");
    m.core.ahora += ANTIGUEDAD_SENSIBLE_MS + 100; await m.http("POST", S, { clave: "x".repeat(20) }, c); assert.equal(m.core.contar("concesion_verificar"), 2, "ruta sensible: se comprueba ahora");
    // TTL 0: la revocación es inmediata (una consulta por petición)
    const z = await montar({ ttlMs: 0 });
    try { const { empresa: e, admin: a } = await empresaAprovisionada(z, 1); const rz = await entrarPorPase(z, e, a); z.core.ahora += 300; await z.http("GET", "/api/estado", undefined, rz.cookie!); z.core.ahora += 300; await z.http("GET", "/api/estado", undefined, rz.cookie!); assert.equal(z.core.contar("concesion_verificar"), 2, "una consulta por petición (no varias por la misma)"); z.core.quitarPermiso(e, a.id, "fel", "documentos.ver"); z.core.ahora += 300; assert.equal((await z.http("GET", "/api/estado", undefined, rz.cookie!)).status, 401, "TTL 0 = revocación inmediata"); } finally { await z.cerrar(); }
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "revocación: permiso, persona, empresa y módulo en CORE cortan a FEL en la siguiente verificación (y la base queda sin membresía activa)", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const fel = (await felUserDe(m, empresa, admin.id))!;
    const abrir = async (p = admin) => (await entrarPorPase(m, empresa, p)).cookie!;
    // a) CORE quita un permiso: dentro del TTL la sesión aún sirve (latencia máxima = TTL), al vencer el caché se corta y se desactiva la membresía
    let c = await abrir(); assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 200);
    m.core.quitarPermiso(empresa, admin.id, "fel", "documentos.anular");
    assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 200, "dentro del TTL todavía sirve: ESA es la latencia máxima documentada");
    m.core.ahora += 61_000; assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 401, "vencido el TTL: sin acceso");
    assert.deepEqual(await permisosFel(m, empresa, fel), [], "la base también queda sin permisos (membresía inactiva)");
    assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int as n from public.core_sesiones"))[0].n, 0);
    // nueva entrada con los permisos nuevos: vuelve a funcionar, con los permisos exactos de ahora
    c = await abrir(); assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 200);
    assert.ok(!(await permisosFel(m, empresa, fel)).includes("fiscal.anular"));
    // b) persona desactivada en CORE; ruta sensible = inmediato
    m.core.desactivarPersona(admin.id); m.core.ahora += ANTIGUEDAD_SENSIBLE_MS + 100;
    assert.equal((await m.http("POST", "/api/documentos/00000000-0000-0000-0000-000000000000/certificar", { clave: "x".repeat(20) }, c)).status, 401);
    assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 401);
    assert.equal((await entrarPorPase(m, empresa, admin).catch((e) => ({ status: 0, e }))).status, 0, "CORE ya no emite pase a una persona desactivada");
    m.core.personas.get(admin.id)!.activa = true;
    // c) revocación SIN tráfico: el trabajador verifica las sesiones ligadas más antiguas que el TTL
    c = await abrir(); m.core.ahora += 61_000; m.core.quitarPermiso(empresa, admin.id, "fel", "documentos.emitir");
    await m.bd.ejecutar("update public.core_sesiones set verificada_en = now() - interval '5 minutes'");
    const t = await tickCore(sys(m)); assert.equal(t.sesionesCerradas, 1); assert.equal(t.sesionesVerificadas, 0);
    assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 401, "sin que la persona haga nada, su acceso ya no existe");
    assert.deepEqual(await permisosFel(m, empresa, fel), []);
    // d) el trabajador NO cierra lo que CORE sigue aceptando (y no consulta lo recién verificado)
    m.core.miembro(empresa, admin.id, "fel", todos); c = await abrir(); await m.bd.ejecutar("update public.core_sesiones set verificada_en = now() - interval '5 minutes'");
    const n0 = m.core.contar("concesion_verificar"); const t2 = await tickCore(sys(m)); assert.equal(t2.sesionesVerificadas, 1); assert.equal(t2.sesionesCerradas, 0); assert.equal(m.core.contar("concesion_verificar"), n0 + 1);
    const t3 = await tickCore(sys(m)); assert.equal(t3.sesionesVerificadas, 0, "recién verificada: no se vuelve a consultar"); assert.equal(m.core.contar("concesion_verificar"), n0 + 1);
    assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 200);
    // e) CORE desactiva el MÓDULO de la empresa: concesiones revocadas + aprovisionamiento «desactivar»: FEL suspende la empresa y corta todo YA
    m.core.desactivarModulo(empresa, "fel");
    const t4 = await tickCore(sys(m)); assert.equal(t4.completados, 1);
    assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 401);
    assert.equal((await m.bd.filas<{ estado: string }>("select estado from public.empresas where id = $1", [empresa]))[0].estado, "suspendida");
    assert.deepEqual(await permisosFel(m, empresa, fel), []);
    // f) reanudar: la empresa vuelve; las personas entran de nuevo con pase (nada se reabre solo)
    m.core.modulosActivos.add(`${empresa}|fel`); m.core.encolar(empresa, "fel", "reanudar"); assert.equal((await tickCore(sys(m))).completados, 1);
    assert.equal((await m.bd.filas<{ estado: string }>("select estado from public.empresas where id = $1", [empresa]))[0].estado, "habilitada");
    assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 401, "la sesión vieja no resucita");
    c = await abrir(); assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 200);
    // g) CORE no disponible al verificar: se niega (cierra en falso) sin destruir; al volver, sigue
    m.core.ahora += 61_000; m.core.revocarClave("fel", m.kid);   // la pasarela deja de responder 200 (clave revocada): no hay forma fiable de verificar
    assert.equal((await m.http("GET", "/api/estado", undefined, c)).status, 401, "sin poder verificar: se niega");
    assert.equal((await m.bd.filas<{ n: number }>("select count(*)::int as n from public.core_sesiones"))[0].n, 1, "…pero la sesión no se destruye (fallo transitorio)");
    assert.ok(m.avisos.some((a) => a.includes("401")));
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "aislamiento: la persona de la empresa A no ve ni toca datos de la empresa B (ni de la demostración)", ...opts, fn: async () => {
  const m = await montar();
  try {
    const A = await empresaAprovisionada(m, 1), B = await empresaAprovisionada(m, 2);
    const ca = (await entrarPorPase(m, A.empresa, A.admin)).cookie!, cb = (await entrarPorPase(m, B.empresa, B.admin)).cookie!;
    const ea = (await m.http("GET", "/api/estado", undefined, ca)).json, eb = (await m.http("GET", "/api/estado", undefined, cb)).json;
    assert.notDeepEqual(ea.empresa, eb.empresa, "cada una ve SU empresa");
    assert.ok(JSON.stringify(ea).includes("Empresa CORE 1") && !JSON.stringify(ea).includes("Empresa CORE 2"));
    // cliente de B creado por su administrador
    const est = (await m.http("GET", "/api/estado", undefined, cb)).json; assert.ok(Array.isArray(est.clientes));
    const nuevoCli = await m.http("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9876543-2", nombre: "Cliente exclusivo de B" }, cb);
    if (nuevoCli.status === 200) {
      assert.ok(!JSON.stringify((await m.http("GET", "/api/estado", undefined, ca)).json).includes("Cliente exclusivo de B"), "A no ve el cliente de B");
      assert.ok(JSON.stringify((await m.http("GET", "/api/estado", undefined, cb)).json).includes("Cliente exclusivo de B"));
    } else assert.fail("el administrador de B debe poder crear un cliente: " + JSON.stringify(nuevoCli.json));
    // documentos de la empresa de la demostración (Ana): inaccesibles para la persona de CORE
    const ana = (await m.http("POST", "/api/sesion/entrar", { usuario: "ana", clave: "demo1234" })).cookie!;
    const demo = (await m.http("GET", "/api/estado", undefined, ana)).json; assert.equal((await m.http("GET", "/api/documentos", undefined, ca)).status, 200);
    const doc = await m.http("POST", "/api/documentos", { cliente_id: demo.clientes[0].id, establecimiento_id: demo.establecimientos[0].id, lineas: [{ descripcion: "Servicio de prueba", cantidad: "1", precio_unitario: "10" }], fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date()) }, ana);
    assert.equal(doc.status, 200, JSON.stringify(doc.json)); const id = doc.json.documento.id as string;
    assert.notEqual((await m.http("GET", `/api/documentos/${id}`, undefined, ca)).status, 200, "A no puede abrir un documento de otra empresa");
    assert.ok(!JSON.stringify((await m.http("GET", "/api/documentos", undefined, ca)).json).includes(id));
    // la persona de A no se hace pasar por B: su vínculo es de SU empresa; un pase de A nunca abre la sesión de B
    const vA = (await felUserDe(m, A.empresa, A.admin.id))!, vB = (await felUserDe(m, B.empresa, B.admin.id))!; assert.notEqual(vA, vB);
    assert.deepEqual(await permisosFel(m, B.empresa, vA), [], "la persona de A no tiene permisos en B");
    const cruce = await m.core.emitirPase(A.admin.id, A.empresa, "fel", A.admin.sesionCore); const r = await m.http("POST", "/api/core/pase", cruce); assert.equal(r.status, 200);
    assert.ok(!JSON.stringify((await m.http("GET", "/api/estado", undefined, r.cookie!)).json).includes("Empresa CORE 2"));
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "FEL_CORE apagado: sin módulo, sin tablas de la propuesta, la API y el inicio de sesión existentes no cambian", ...opts, fn: async () => {
  assert.equal(configCoreDeEntorno(() => undefined), null); assert.equal(configCoreDeEntorno((k) => ({ FEL_CORE: "0", FEL_CORE_URL: "https://x.example" } as Record<string, string>)[k]), null);
  const m = await montar({ propuesta: false, conCore: false });   // base SIN la propuesta M-CORE y API sin el gancho
  try {
    assert.equal(await coreDeEntorno(() => undefined, m.bd, m.sesiones), null);
    const ana = await m.http("POST", "/api/sesion/entrar", { usuario: "ana", clave: "demo1234" }); assert.equal(ana.status, 200);
    assert.equal((await m.http("GET", "/api/estado", undefined, ana.cookie!)).status, 200);
    assert.equal((await m.http("POST", "/api/sesion/entrar", { usuario: "ana", clave: "mal" })).status, 401);
    const p = await m.http("POST", "/api/core/pase", { pase: "a".repeat(64), verificador: "b".repeat(43) }); assert.equal(p.status, 401, "sin FEL_CORE la ruta no existe: es una ruta de API cualquiera sin sesión");
    assert.equal((await m.http("POST", "/api/core/pase", { pase: "a".repeat(64), verificador: "b".repeat(43) }, ana.cookie!)).status, 404, "…y con sesión es una ruta no encontrada");
    const fn = (await m.bd.filas<{ n: number }>("select count(*)::int as n from pg_proc where proname like 'fel_core_%' or proname like 'fel_sys_core_%'"))[0].n; assert.equal(fn, 0);
    // FEL_CORE=1 sin la propuesta: se niega a arrancar (no queda a medias)
    await assert.rejects(() => coreDeEntorno((k) => ({ FEL_CORE: "1", FEL_CORE_URL: "http://127.0.0.1:1", FEL_CORE_KID: "kid-x1", FEL_CORE_CLAVE_PRIVADA: "x".repeat(40) } as Record<string, string>)[k], m.bd, m.sesiones), /propuesta M-CORE/);
    // FEL_CORE=1 sin inicio de sesión: se niega
    await assert.rejects(() => coreDeEntorno((k) => ({ FEL_CORE: "1", FEL_CORE_URL: "http://127.0.0.1:1", FEL_CORE_KID: "kid-x1", FEL_CORE_CLAVE_PRIVADA: "x".repeat(40) } as Record<string, string>)[k], m.bd, undefined), /inicio de sesión/);
  } finally { await m.cerrar(); }
  // configuración: exige lo necesario, https (salvo local) y no filtra la clave en el mensaje
  const base: Record<string, string> = { FEL_CORE: "1", FEL_CORE_URL: "https://core.example/functions/v1/core-modulos", FEL_CORE_KID: "kid-fel-1", FEL_CORE_CLAVE_PRIVADA: "SECRETO-PRIVADO-" + "z".repeat(30) };
  const cfg = configCoreDeEntorno((k) => base[k])!; assert.equal(cfg.modulo, "fel"); assert.equal(cfg.ttlMs, 60_000); assert.equal(cfg.autovincular, false);
  for (const [k, v] of [["FEL_CORE_URL", "http://core.example/x"], ["FEL_CORE_TTL_S", "9999"], ["FEL_CORE_TTL_S", "-1"], ["FEL_CORE_MODULO", "FEL!"]] as const) {
    try { configCoreDeEntorno((x) => ({ ...base, [k]: v } as Record<string, string>)[x]); assert.fail(`${k}=${v} debió fallar`); } catch (e) { assert.ok(!String((e as Error).message).includes("SECRETO-PRIVADO")); }
  }
  for (const falta of ["FEL_CORE_URL", "FEL_CORE_KID", "FEL_CORE_CLAVE_PRIVADA"]) assert.throws(() => configCoreDeEntorno((x) => x === falta ? undefined : base[x]), /exige/);
  } });
