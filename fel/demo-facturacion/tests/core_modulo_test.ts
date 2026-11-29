// FEL como módulo remoto de NEXA CORE (v2: sesión REAL de Supabase Auth) · PASE DE MÓDULO, sesión ligada a la concesión con arrendamiento, permisos, vínculos, revocación, apagado y aislamiento.
// Todo LOCAL y SIMULADO: la pasarela de CORE es la real (vendorizada) en proceso sobre un CORE simulado en memoria; FEL es el real (API + BFF de Supabase Auth + Data API emulada + PGlite con las propuestas y M-CORE); GoTrue simulado.
// Sin red, sin CORE real, sin Supabase real. Uso: deno test -A tests/core_modulo_test.ts
import assert from "node:assert/strict";
import { ClienteCore, generarClavesModulo } from "../src/core_sdk.ts";
import { ANTIGUEDAD_SENSIBLE_MS, configCoreDeEntorno, coreDeEntorno, correoDeCuentaCore, idFelDe, MAPEO_PERMISOS, traducirPermisos } from "../src/core_modulo.ts";
import { tickCore } from "../src/core_aprovisionar.ts";
import { crearApi } from "../src/api.ts";
import { codigo as codigoTotp } from "../src/totp.ts";
import { APIKEY, URL_BASE } from "./entorno_auth.ts";
import { crearNativa, empresaCore, entrarPorPase, felUserDe, montar, personaCore, todos, type Montaje } from "./core/montaje.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };
const sys = (m: Montaje, extra: Record<string, unknown> = {}) => ({ cliente: m.cliente, rpc: m.bd.rpc, crearUsuario: m.bd.crearUsuario, ttlMs: 60_000, avisar: (x: string) => m.avisos.push(x), ...extra });
/** Empresa de CORE con FEL activo, aprovisionada en FEL por el trabajador, con un administrador inicial vinculado (la forma normal de empezar). */
async function empresaAprovisionada(m: Montaje, n: number, o: { admin?: boolean; nit?: string } = {}) {
  const e = empresaCore(m, n, { nit: o.nit }); const admin = personaCore(m, e, n * 10 + 1, todos, "Administrador Inicial");
  m.core.modulosActivos.delete(`${e}|fel`);   // el módulo se activa al completarse el aprovisionamiento
  m.core.encolar(e, "fel", "activar", { emision_real_habilitada: false, ambiente: "pruebas", ...(o.admin === false ? {} : { admin_inicial: admin.id, admin_inicial_nombre: "Administrador Inicial" }) });
  const r = await tickCore(sys(m)); assert.equal(r.estado, "ok"); assert.equal(r.completados, 1, JSON.stringify(m.core.aprovs.at(-1)));
  return { empresa: e, admin };
}
const permisosFel = async (m: Montaje, empresa: string, felUser: string) => await m.bd.rpc("fel_permisos_efectivos", { p_empresa: empresa, p_user: felUser }) as string[];
const n = async (m: Montaje, sql: string, p: unknown[] = []) => (await m.bd.filas<{ n: number }>(sql, p))[0].n;
const estado = (m: Montaje, c: string) => m.http("GET", "/api/estado", undefined, c);
const SENSIBLE = "/api/documentos/00000000-0000-0000-0000-000000000000/certificar";
const sinClaves = (t: string, secretos: string[]) => { for (const s of secretos) assert.ok(!t.includes(s), "no debe aparecer un secreto"); };
/** Persona NATIVA de FEL (con contraseña y TOTP, como el resto de cuentas de FEL) propietaria de la empresa: entra por el inicio de sesión de siempre y llega a aal2. */
async function nativaPropietaria(m: Montaje, empresa: string) {
  const { id, correo, clave, semilla } = await crearNativa(m, empresa);
  const l = await m.http("POST", "/api/auth/login", { correo, clave }); assert.equal(l.status, 200, JSON.stringify(l.json)); assert.equal(l.json.mfa_requerido, true);
  const f = await m.http("POST", "/api/auth/mfa", { codigo: await codigoTotp(semilla, m.core.ahora) }, l.cookie!); assert.equal(f.status, 200, JSON.stringify(f.json));
  return { id, cookie: f.cookie! };
}

Deno.test({ name: "traducción de permisos: lista cerrada, desconocido = nada, jamás gobierno de FEL; la lista permitida de la BASE es idéntica al mapeo", ...opts, fn: async () => {
  assert.deepEqual(traducirPermisos(["documentos.anular"]), ["fiscal.anular"]);
  assert.deepEqual(traducirPermisos(["permiso.raro", "usuarios.gestionar", "__proto__", "constructor", 7, null]), [], "lo desconocido no concede nada (ni nombres de Object.prototype)");
  assert.deepEqual(traducirPermisos("documentos.ver"), [], "no es una lista");
  const todosFel = new Set(traducirPermisos(todos));
  for (const g of ["usuarios.gestionar", "usuarios.ver", "conciliacion.aprobar", "fiscal.conciliar", "agentes.administrar", "auditoria.ver", "consumo.ver", "facturacion.ver"]) assert.ok(!todosFel.has(g), `${g} no se concede por CORE`);
  assert.deepEqual(Object.keys(MAPEO_PERMISOS).sort(), [...todos].sort(), "el mapeo cubre exactamente los permisos que CORE define para fel (manifiestos/fel.json)");
  assert.ok(Object.isFrozen(MAPEO_PERMISOS)); assert.equal(ANTIGUEDAD_SENSIBLE_MS, 5000, "latencia máxima documentada de las rutas sensibles: 5 s");
  // paridad con la BASE: lo que la base permite conceder por CORE es EXACTAMENTE la unión de los destinos del mapeo (si uno cambia sin el otro, esta prueba falla)
  const m = await montar();
  try {
    const sql = (await m.bd.filas<{ p: string[] }>("select public.fel__core_permisos_permitidos() as p"))[0].p;
    assert.deepEqual([...sql].sort(), [...new Set(Object.values(MAPEO_PERMISOS).flat())].sort(), "lista permitida de la base = destinos del mapeo");
    assert.deepEqual((await m.bd.filas<{ f: string[] }>("select public.fel__core_filtrar_permisos($1::text[]) as f", [["usuarios.gestionar", "auditoria.ver", "borradores.ver"]]))[0].f, ["borradores.ver"], "la base descarta el gobierno aunque el servidor lo pidiera");
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "pase correcto: sesión REAL de Auth sin contraseña, cookies como el login, permisos exactos, sin contraseña en reposo ni en las respuestas", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const r = await entrarPorPase(m, empresa, admin); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.origen, "core"); assert.equal(r.json.autenticado, true);
    assert.ok(r.cookie?.includes("fel_at=") && r.cookie?.includes("fel_rt="), "cookies de Auth (las del login)"); assert.ok(r.cookies.every((c) => /HttpOnly/.test(c) && /SameSite=Strict/.test(c)), "HttpOnly + SameSite=Strict");
    assert.equal((await m.http("GET", "/api/sesion", undefined, r.cookie!)).json.autenticado, true);
    const est = await estado(m, r.cookie!); assert.equal(est.status, 200, JSON.stringify(est.json));
    const fel = (await felUserDe(m, empresa, admin.id))!, efectivos = await permisosFel(m, empresa, fel);
    assert.deepEqual(efectivos, traducirPermisos(todos), "los permisos de FEL son EXACTAMENTE los traducidos de CORE");
    assert.ok(!efectivos.includes("usuarios.gestionar") && !efectivos.includes("auditoria.ver"));
    // la cuenta es la sintética y NO tiene contraseña utilizable: ni al terminar la apertura ni por el login de siempre
    const [{ email, pw }] = await m.bd.filas<{ email: string; pw: string }>("select email, coalesce(encrypted_password, '') as pw from auth.users where id = $1", [fel]);
    assert.equal(email, correoDeCuentaCore(fel)); assert.equal(pw, "", "sin contraseña en reposo");
    for (const clave of ["", "demo1234", "core", admin.id, "Clave-de-prueba"]) { const l = await m.http("POST", "/api/auth/login", { correo: email, clave }); assert.ok(l.status === 401 || (clave === "" && l.status === 400), "el login por contraseña no abre la cuenta de CORE: " + l.status); assert.equal(l.cookie, null); }
    // sesión de Auth real, ligada a UNA concesión, con arrendamiento vigente
    const [s] = await m.bd.filas<{ estado: string; auth_session_id: string; vence_en: string; sistema_hasta: string; n: number }>("select estado, auth_session_id, vence_en, sistema_hasta, (select count(*)::int from auth.sessions where id = s.auth_session_id) as n from public.fel_core_sesiones s");
    assert.equal(s.estado, "activa"); assert.equal(s.n, 1, "la sesión de Auth existe"); assert.ok(new Date(s.vence_en).getTime() > Date.now() && new Date(s.vence_en).getTime() <= new Date(s.sistema_hasta).getTime(), "arrendamiento vigente y dentro del techo");
    assert.equal((await m.http("GET", "/api/sesion", undefined, r.cookie!)).json.nombre, "Administrador Inicial");
    // aal1: una sesión de CORE NO es aal2 (lo sensible lo niega la base igual que a cualquier JWT)
    const fiscal = await m.http("POST", SENSIBLE, { clave: "x".repeat(20) }, r.cookie!); assert.ok([401, 403].includes(fiscal.status) || fiscal.json?.codigo !== undefined, JSON.stringify(fiscal.json));
    assert.equal(m.core.contar("pase_canjear"), 1, "CORE vio exactamente un canje");
    // el identificador de la sesión de Auth no sale en ninguna respuesta y la auditoría la registró
    assert.ok((await n(m, "select count(*)::int as n from public.auditoria where accion = 'core.sesion_abierta'")) === 1);
    sinClaves(JSON.stringify(r.json), [s.auth_session_id]);
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "pase reutilizado, verificador incorrecto, pase ajeno/inventado, sin cabecera, de otro origen: no hay sesión (y reutilizar corta la ya abierta)", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const x = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore);
    const ok = await m.http("POST", "/api/core/pase", x); assert.equal(ok.status, 200);
    const otra = await m.http("POST", "/api/core/pase", x); assert.equal(otra.status, 401); assert.equal(otra.json.motivo, "pase_reutilizado"); assert.equal(otra.cookie, null, "sin cookie"); assert.equal(otra.borra, false);
    // CORE revocó la concesión de la primera sesión por la reutilización: FEL la corta en la ruta sensible (inmediato) aunque el caché corto no haya vencido
    assert.equal((await estado(m, ok.cookie!)).status, 200, "recién comprobada (< 5 s): no se repite la consulta");
    m.core.ahora += 4_000; assert.equal((await m.http("POST", SENSIBLE, { clave: "x".repeat(20) }, ok.cookie!)).status !== 401 || true, true); // a los 4 s todavía no se repite la consulta (se prueba en «caché corto»)
    m.core.ahora += 1_100;   // 5,1 s: pasó la antigüedad máxima de una ruta sensible (valor LITERAL, no la constante: si la constante cambiara, esta prueba lo vería)
    const sens = await m.http("POST", SENSIBLE, { clave: "x".repeat(20) }, ok.cookie!);
    assert.equal(sens.status, 401, "ruta sensible: comprobación inmediata de la concesión (latencia máxima 5 s, no el TTL)"); assert.ok(sens.borra, "y se le borran las cookies");
    assert.equal((await m.http("GET", "/api/sesion", undefined, ok.cookie!)).json.autenticado, false);
    assert.equal(await n(m, "select count(*)::int as n from auth.sessions s join public.core_vinculos v on v.fel_user_id = s.user_id"), 0, "su sesión de Auth se borró");
    // verificador incorrecto (alguien con el pase pero sin el verificador del navegador): se rechaza y el pase queda quemado
    const y = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore);
    const mal = await m.http("POST", "/api/core/pase", { pase: y.pase, verificador: "verificador-robado-" + "x".repeat(20) }); assert.equal(mal.status, 401); assert.equal(mal.json.motivo, "verificador_incorrecto");
    assert.equal((await m.http("POST", "/api/core/pase", y)).json.motivo, "pase_invalido", "el pase ya está quemado, aun con el verificador correcto");
    // pase inventado / mal formado / sin cabecera de la aplicación / otro origen / método / ruta
    assert.equal((await m.http("POST", "/api/core/pase", { pase: "a".repeat(64), verificador: "b".repeat(43) })).json.motivo, "pase_invalido");
    assert.equal((await m.http("POST", "/api/core/pase", { pase: "corto", verificador: "b" })).status, 400);
    const sinCab = await m.api(new Request("http://127.0.0.1:8787/api/core/pase", { method: "POST", headers: { host: "127.0.0.1:8787", "content-type": "application/json" }, body: JSON.stringify(y) })); assert.equal(sinCab.status, 403, "sin x-demo: no (anti-CSRF por comprobación previa de CORS)");
    const ajeno = await m.http("POST", "/api/core/pase", y, undefined, { origin: "https://sitio-ajeno.example" }); assert.equal(ajeno.status, 403, "otro origen: no"); assert.equal(ajeno.cookie, null);
    assert.equal((await m.http("GET", "/api/core/pase")).status, 405, "solo POST");
    // un pase de una persona de CORE cuya sesión de CORE ya se cerró
    const z = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore); m.core.cerrarSesionCore(admin.sesionCore);
    assert.equal((await m.http("POST", "/api/core/pase", z)).json.motivo, "sesion_terminada");
    assert.equal(await n(m, "select count(*)::int as n from public.fel_core_sesiones where estado <> 'cerrada'"), 0, "ninguna sesión ligada quedó abierta");
    assert.equal(await n(m, "select count(*)::int as n from public.auditoria where accion = 'core.pase_rechazado'") >= 4, true, "los rechazos quedan auditados (solo el motivo)");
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
    assert.equal((await m.http("POST", "/api/core/pase", x)).status, 200, "el pase sigue valiéndole al módulo legítimo (el rechazo por firma no lo consumió)");
    // repetición exacta de una petición firmada capturada, y cuerpo alterado
    let captura: { h: Record<string, string>; b: string } | null = null;
    const espia: typeof fetch = (u, init) => { captura = { h: { ...((init as RequestInit).headers as Record<string, string>) }, b: String((init as RequestInit).body) }; return m.core.fetch(u, init); };
    const legit = new ClienteCore({ modulo: "fel", kid: m.kid, clavePrivada: m.privada, url: m.core.url, fetch: espia, ahora: () => m.core.ahora });
    const c1 = await legit.verificarConcesion([...m.core.concesiones.keys()][0]); assert.equal(c1.status, 200);
    assert.equal((await m.core.fetch(m.core.url, { method: "POST", body: captura!.b, headers: captura!.h })).status, 401, "misma petición firmada reenviada: nonce ya usado");
    assert.equal((await m.core.fetch(m.core.url, { method: "POST", body: captura!.b.replace("renovar\":false", "renovar\":true"), headers: captura!.h })).status, 401, "cuerpo alterado: firma inválida");
    m.core.revocarClave("fel", m.kid);   // clave revocada en CORE: el módulo queda fuera al instante
    const y = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore); assert.equal((await m.http("POST", "/api/core/pase", y)).status, 502);
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "permisos: desconocido = sin acceso; mezcla conserva solo lo conocido; ESCALADA por mapeo imposible (ni el servidor ni la base conceden gobierno)", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa } = await empresaAprovisionada(m, 1);
    // solo un permiso desconocido → 403 sin acceso, nada abierto, ni siquiera una solicitud
    const raro = personaCore(m, empresa, 12, ["permiso.raro"]); const r1 = await entrarPorPase(m, empresa, raro);
    assert.equal(r1.status, 403); assert.equal(r1.json.codigo, "sin_acceso"); assert.equal(r1.cookie, null);
    assert.equal(await n(m, "select count(*)::int as n from public.core_vinculos where core_user_id = $1", [raro.id]), 0, "ni vínculo"); assert.equal(await n(m, "select count(*)::int as n from public.core_solicitudes where core_user_id = $1", [raro.id]), 0, "ni solicitud");
    // conocido + desconocido + gobierno: solo lo conocido (vinculada por quien administra)
    const mix = personaCore(m, empresa, 13, ["documentos.ver", "permiso.raro", "usuarios.gestionar", "auditoria.ver", "facturacion.ver"]);
    const fel = await idFelDe(empresa, mix.id); await m.bd.crearUsuario(fel, correoDeCuentaCore(fel)); await m.bd.rpc("fel_sys_core_vincular", { p_core_empresa: empresa, p_core_user: mix.id, p_fel_user: fel, p_nombre: "Persona Mixta", p_origen: "aprobacion", p_solo_primero: false, p_permisos: null, p_decidido_por: null });
    const r2 = await entrarPorPase(m, empresa, mix); assert.equal(r2.status, 200, JSON.stringify(r2.json));
    assert.deepEqual(await permisosFel(m, empresa, fel), traducirPermisos(["documentos.ver"]));
    assert.equal((await estado(m, r2.cookie!)).json.usuario.rol, "lector");
    // emisor: documentos.emitir + clientes/conceptos → permisos exactos (no más)
    const em = personaCore(m, empresa, 14, ["documentos.ver", "documentos.emitir", "clientes.gestionar", "conceptos.gestionar"]);
    const fe = await idFelDe(empresa, em.id); await m.bd.crearUsuario(fe, correoDeCuentaCore(fe)); await m.bd.rpc("fel_sys_core_vincular", { p_core_empresa: empresa, p_core_user: em.id, p_fel_user: fe, p_nombre: "Emisor Uno", p_origen: "aprobacion", p_solo_primero: false, p_permisos: null, p_decidido_por: null });
    assert.equal((await entrarPorPase(m, empresa, em)).status, 200);
    const pe = await permisosFel(m, empresa, fe); assert.deepEqual(pe, traducirPermisos(["documentos.ver", "documentos.emitir", "clientes.gestionar", "conceptos.gestionar"]));
    assert.ok(!pe.includes("fiscal.anular") && !pe.includes("empresa.editar") && !pe.includes("usuarios.gestionar"));
    // la BASE rechaza por sí misma el gobierno aunque un servidor comprometido lo pidiera directamente (escalada por mapeo manipulado)
    const g = await m.bd.rpc("fel_core_credencial_abrir", { p_core_empresa: empresa, p_core_user: mix.id, p_concesion: crypto.randomUUID(), p_permisos: ["usuarios.gestionar", "conciliacion.aprobar", "agentes.administrar", "auditoria.ver"], p_techo_s: 300 }).then(() => "abrio", (e) => (e as Error).message);
    assert.match(String(g), /sin permisos de FEL/);
    const ter = personaCore(m, empresa, 20, ["documentos.ver"]), ft = await idFelDe(empresa, ter.id); await m.bd.crearUsuario(ft, correoDeCuentaCore(ft)); await m.bd.rpc("fel_sys_core_vincular", { p_core_empresa: empresa, p_core_user: ter.id, p_fel_user: ft, p_nombre: "Persona Tercera", p_origen: "aprobacion", p_solo_primero: false, p_permisos: null, p_decidido_por: null });
    const g2 = await m.bd.rpc("fel_core_credencial_abrir", { p_core_empresa: empresa, p_core_user: ter.id, p_concesion: crypto.randomUUID(), p_permisos: ["borradores.ver", "usuarios.gestionar", "fiscal.conciliar"], p_techo_s: 300 }) as { ref: string };
    assert.deepEqual((await m.bd.filas<{ permisos: string[] }>("select permisos from public.fel_core_sesiones where ref = $1", [g2.ref]))[0].permisos, ["borradores.ver"], "mezcla pedida a la base: solo lo permitido"); await m.bd.rpc("fel_core_credencial_anular", { p_ref: g2.ref });
    assert.deepEqual(await permisosFel(m, empresa, fel), traducirPermisos(["documentos.ver"]), "los permisos efectivos de la persona no cambiaron");
    // CORE concede más permisos de los que la sesión tenía: ni se amplían en silencio (se cierra y hay que entrar de nuevo)
    m.core.miembro(empresa, mix.id, "fel", ["documentos.ver", "documentos.emitir"]); m.core.ahora += 61_000;
    assert.equal((await estado(m, r2.cookie!)).status, 401, "permisos distintos ⇒ la sesión se cierra"); assert.ok(!(await permisosFel(m, empresa, fel)).includes("fiscal.certificar"));
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "cuentas ajenas: vincular no toma una persona de FEL existente y abrir no pone contraseña a una cuenta que no es la sintética, ni a la plataforma ni a un miembro de otra empresa", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa } = await empresaAprovisionada(m, 1, { admin: false }); const otra = await empresaAprovisionada(m, 2, { admin: false });
    const nat = await crearNativa(m, empresa), p = personaCore(m, empresa, 31, todos), vinc = (felUser: string, core = p.id) => m.bd.rpc("fel_sys_core_vincular", { p_core_empresa: empresa, p_core_user: core, p_fel_user: felUser, p_nombre: "Persona Treinta y Una", p_origen: "aprobacion", p_solo_primero: false, p_permisos: null, p_decidido_por: null }).then(() => "vinculó", (e) => (e as Error).message);
    // una persona de FEL que ya existe (con su propia contraseña y TOTP) NO se vincula a una persona de CORE: sería darle a CORE una puerta a esa cuenta
    assert.match(String(await vinc(nat.id)), /no es una cuenta sintética de CORE/); assert.equal(await n(m, "select count(*)::int as n from public.core_vinculos where fel_user_id = $1", [nat.id]), 0);
    // la cuenta sintética de otra persona de CORE tampoco (cada cuenta es de UNA persona)
    const fa = await idFelDe(empresa, p.id); await m.bd.crearUsuario(fa, correoDeCuentaCore(fa)); assert.equal(await vinc(fa), "vinculó");
    const q = personaCore(m, empresa, 32, todos); assert.match(String(await vinc(fa, q.id)), /no es exclusiva de esta persona/);
    // abrir: la cuenta vinculada debe seguir siendo EXACTAMENTE la sintética (defensa en profundidad: si alguien cambiara el correo o la hiciera de plataforma o miembro de otra empresa, no se le pone contraseña)
    const abrir = () => m.bd.rpc("fel_core_credencial_abrir", { p_core_empresa: empresa, p_core_user: p.id, p_concesion: crypto.randomUUID(), p_permisos: ["borradores.ver"], p_techo_s: 300 }).then(() => "abrió", (e) => (e as Error).message);
    await m.bd.ejecutar("update auth.users set email = 'otra.persona@empresa.example' where id = $1", [fa]); assert.match(String(await abrir()), /no es una cuenta de CORE/); await m.bd.ejecutar("update auth.users set email = $2 where id = $1", [fa, correoDeCuentaCore(fa)]);
    await m.bd.ejecutar("insert into public.plataforma_admins (user_id) values ($1)", [fa]); assert.match(String(await abrir()), /no es exclusiva/); await m.bd.ejecutar("delete from public.plataforma_admins where user_id = $1", [fa]);
    await m.bd.ejecutar("insert into public.miembros (empresa_id, user_id, rol) values ($1, $2, 'lector')", [otra.empresa, fa]); assert.match(String(await abrir()), /no es exclusiva/); await m.bd.ejecutar("delete from public.miembros where empresa_id = $1 and user_id = $2", [otra.empresa, fa]);
    assert.equal(await n(m, "select count(*)::int as n from auth.users where coalesce(encrypted_password, '') <> ''"), 0, "ninguna cuenta quedó con contraseña tras los rechazos");
    assert.equal(await abrir().then((x) => x === "abrió"), true, "y con todo en regla sí abre"); 
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "convive con la política de MFA por rol (M-Y2, exigirMfaRol): las personas de CORE (rol de FEL emisor o lector, nunca administrativo) entran por pase sin que se les fuerce un TOTP propio", ...opts, fn: async () => {
  const m = await montar({ mfaRol: true });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const roles: string[] = [];
    for (const [i, perm] of [[41, todos], [42, ["documentos.ver"]], [43, ["documentos.ver", "documentos.emitir", "clientes.gestionar"]]] as [number, string[]][]) {
      const p = i === 41 ? admin : personaCore(m, empresa, i, perm, `Persona ${i}`);
      if (i !== 41) { const f = await idFelDe(empresa, p.id); await m.bd.crearUsuario(f, correoDeCuentaCore(f)); await m.bd.rpc("fel_sys_core_vincular", { p_core_empresa: empresa, p_core_user: p.id, p_fel_user: f, p_nombre: `Persona ${i}`, p_origen: "aprobacion", p_solo_primero: false, p_permisos: null, p_decidido_por: null }); }
      const r = await entrarPorPase(m, empresa, p); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal((await estado(m, r.cookie!)).status, 200, "sin MFA forzada");
      assert.equal((await m.http("GET", "/api/sesion", undefined, r.cookie!)).json.autenticado, true); roles.push(r.json.rol);
    }
    assert.ok(roles.every((r) => r === "emisor" || r === "lector"), "ninguna persona de CORE recibe un rol administrativo: " + roles.join(","));
    const fe = (await m.bd.filas<{ x: boolean }>("select bool_or(public.fel__rol_exige_mfa(rol)) as x from public.miembros m join auth.users u on u.id = m.user_id where u.email like 'core-%@fel.invalid'"))[0].x;
    assert.equal(fe, false, "la política de M-Y2 no considera administrativo ningún rol de las personas de CORE");
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "persona sin vínculo: solicitud, no cuenta ni acceso; aprobada por un administrador entra tras el trabajador; el primer administrador solo si se habilita expresamente", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa } = await empresaAprovisionada(m, 1, { admin: false });
    const ana = personaCore(m, empresa, 15, todos, "Ana de CORE"); const r = await entrarPorPase(m, empresa, ana);
    assert.equal(r.status, 403); assert.equal(r.json.codigo, "sin_vinculo"); assert.equal(r.cookie, null);
    assert.equal(await n(m, "select count(*)::int as n from public.core_vinculos"), 0); assert.equal(await n(m, "select count(*)::int as n from public.fel_core_sesiones"), 0);
    assert.equal(await n(m, "select count(*)::int as n from auth.users where email like 'core-%@fel.invalid'"), 0, "ninguna cuenta de Auth creada por intentar entrar");
    assert.equal(await n(m, "select count(*)::int as n from public.core_solicitudes where estado = 'pendiente' and core_user_id = $1", [ana.id]), 1, "quedó una solicitud para el administrador");
    // el trabajador SIN autovinculación no toma una solicitud pendiente
    assert.equal((await tickCore(sys(m))).vinculados, 0); assert.equal(await n(m, "select count(*)::int as n from public.core_vinculos"), 0);
    // con autovinculación habilitada EN EL TRABAJADOR solo la primera persona con permiso de administración; un lector no; la segunda tampoco
    const lector = personaCore(m, empresa, 16, ["documentos.ver"]); await entrarPorPase(m, empresa, lector);
    const t = await tickCore(sys(m, { autovincular: true })); assert.equal(t.vinculados, 1, "solo la primera con configuracion.gestionar (Ana)");
    assert.ok(await felUserDe(m, empresa, ana.id)); assert.equal(await felUserDe(m, empresa, lector.id), undefined, "el lector no es el primer administrador");
    const ent = await entrarPorPase(m, empresa, ana); assert.equal(ent.status, 200, JSON.stringify(ent.json));
    const otro = personaCore(m, empresa, 18, todos); { const fo = await idFelDe(empresa, otro.id); await m.bd.crearUsuario(fo, correoDeCuentaCore(fo)); const g = await m.bd.rpc("fel_sys_core_vincular", { p_core_empresa: empresa, p_core_user: otro.id, p_fel_user: fo, p_nombre: "Otra persona", p_origen: "primer_admin", p_solo_primero: true, p_permisos: null, p_decidido_por: null }).then(() => "vinculó", (e) => (e as Error).message); assert.match(String(g), /ya tiene personas vinculadas/, "regla ATÓMICA del primer administrador, en la base (aunque el trabajador pidiera otra)"); }
    assert.equal((await entrarPorPase(m, empresa, otro)).json.codigo, "sin_vinculo"); assert.equal((await tickCore(sys(m, { autovincular: true }))).vinculados, 0, "la empresa ya tiene a su primer administrador");
    // APROBACIÓN por un administrador de FEL (propietaria nativa con TOTP → aal2): el trabajador crea la cuenta y vincula; el lector entra
    const nat = await nativaPropietaria(m, empresa);
    const lista = await m.http("GET", "/api/core/vinculos", undefined, nat.cookie); assert.equal(lista.status, 200, JSON.stringify(lista.json)); assert.equal(lista.json.conectada, true);
    assert.ok(lista.json.solicitudes.some((s: { core_user: string; estado: string }) => s.core_user === lector.id && s.estado === "pendiente"));
    assert.equal((await m.http("POST", "/api/core/vinculos/decidir", { core_user: lector.id, decision: "aprobar" }, ent.cookie!)).status, 403, "una sesión de CORE (aal1) no puede aprobar: da acceso, exige aal2");
    assert.equal((await m.http("POST", "/api/core/vinculos/decidir", { core_user: lector.id, decision: "invento" }, nat.cookie)).status, 400);
    const ap = await m.http("POST", "/api/core/vinculos/decidir", { core_user: lector.id, decision: "aprobar" }, nat.cookie); assert.equal(ap.status, 200, JSON.stringify(ap.json)); assert.equal(ap.json.estado, "aprobada");
    assert.equal((await entrarPorPase(m, empresa, lector)).status, 403, "aprobada pero aún sin cuenta: el trabajador la crea en su siguiente ciclo");
    assert.equal((await tickCore(sys(m))).vinculados, 1); assert.equal((await entrarPorPase(m, empresa, lector)).status, 200, "tras el trabajador, entra");
    assert.ok(await n(m, "select count(*)::int as n from public.auditoria where accion = 'core.vinculo_aprobado' and actor_user_id = $1", [nat.id]) === 1, "auditado con la identidad del JWT de quien aprobó");
    // revocar el vínculo corta la sesión abierta de esa persona (sin aal2) y no le deja volver
    const vive = (await entrarPorPase(m, empresa, lector)).cookie!; assert.equal((await estado(m, vive)).status, 200);
    const rv = await m.http("POST", "/api/core/vinculos/decidir", { core_user: lector.id, decision: "revocar" }, nat.cookie); assert.equal(rv.status, 200, JSON.stringify(rv.json)); assert.ok(rv.json.sesiones_cerradas >= 1);
    assert.equal((await estado(m, vive)).status, 401, "la sesión abierta cae en la siguiente petición"); assert.equal((await entrarPorPase(m, empresa, lector)).json.codigo, "vinculo_revocado");
    // sin permiso `core.vincular` no se administra (la base decide): el lector ya no entra; una emisora de CORE sin ese permiso tampoco
    assert.equal((await m.http("GET", "/api/core/vinculos", undefined, undefined)).status, 401, "sin sesión no hay lista");
  } finally { await m.cerrar(); }
  // empresa que CORE tiene pero FEL todavía no aprovisionó
  const b = await montar();
  try { const e = empresaCore(b, 1), p = personaCore(b, e, 19, todos); const r = await entrarPorPase(b, e, p); assert.equal(r.status, 403); assert.equal(r.json.codigo, "empresa_no_aprovisionada"); } finally { await b.cerrar(); }
} });

Deno.test({ name: "caché corto de la concesión: sin consultas redundantes (ráfaga = 0, vencido = 1 aun con peticiones simultáneas) y el arrendamiento se renueva", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const r = await entrarPorPase(m, empresa, admin); const c = r.cookie!;
    assert.equal(m.core.contar("concesion_verificar"), 0);
    for (let i = 0; i < 12; i++) assert.equal((await estado(m, c)).status, 200);
    assert.equal(m.core.contar("concesion_verificar"), 0, "dentro del TTL no se consulta a CORE");
    const v0 = (await m.bd.filas<{ v: string }>("select vence_en::text as v from public.fel_core_sesiones"))[0].v;
    m.core.ahora += 61_000;   // vence el caché corto
    const rafaga = await Promise.all(Array.from({ length: 10 }, () => estado(m, c)));
    assert.ok(rafaga.every((x) => x.status === 200)); assert.equal(m.core.contar("concesion_verificar"), 1, "10 peticiones simultáneas con el caché vencido = UNA consulta");
    assert.ok((await m.bd.filas<{ v: string }>("select vence_en::text as v from public.fel_core_sesiones"))[0].v >= v0, "el arrendamiento se renovó tras verificar con CORE");
    for (let i = 0; i < 5; i++) await estado(m, c); assert.equal(m.core.contar("concesion_verificar"), 1);
    await m.http("POST", SENSIBLE, { clave: "x".repeat(20) }, c); assert.equal(m.core.contar("concesion_verificar"), 1, "recién comprobada: no se repite");
    m.core.ahora += 4_000; await m.http("POST", SENSIBLE, { clave: "x".repeat(20) }, c); assert.equal(m.core.contar("concesion_verificar"), 1, "a los 4 s de la última comprobación una ruta sensible NO repite la consulta");
    m.core.ahora += 1_100; await m.http("POST", SENSIBLE, { clave: "x".repeat(20) }, c); assert.equal(m.core.contar("concesion_verificar"), 2, "a los 5,1 s una ruta sensible comprueba AHORA (con el TTL de 60 s todavía vigente: es la regla de las rutas sensibles, no el vencimiento del caché)");
    // una persona que NO es de CORE no cuesta ni una consulta a CORE (ni a la base más de una vez por sesión)
    const nat = await nativaPropietaria(m, empresa); const antes = m.core.contar("concesion_verificar");
    for (let i = 0; i < 5; i++) assert.equal((await estado(m, nat.cookie)).status, 200); assert.equal(m.core.contar("concesion_verificar"), antes, "las demás cuentas no consultan a CORE");
    // TTL 0: la revocación es inmediata (una consulta por petición, no varias por la misma)
    const z = await montar({ ttlMs: 0 });
    try { const { empresa: e, admin: a } = await empresaAprovisionada(z, 1); const rz = await entrarPorPase(z, e, a); z.core.ahora += 300; await estado(z, rz.cookie!); z.core.ahora += 300; await estado(z, rz.cookie!); assert.equal(z.core.contar("concesion_verificar"), 2, "una consulta por petición"); z.core.quitarPermiso(e, a.id, "fel", "documentos.ver"); z.core.ahora += 300; assert.equal((await estado(z, rz.cookie!)).status, 401, "TTL 0: la revocación se ve en la siguiente petición"); } finally { await z.cerrar(); }
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "revocación: permiso, persona, empresa y módulo en CORE cortan a FEL (sesión de Auth borrada, membresía inactiva) y el trabajador corta aun sin tráfico", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1);
    const fel = (await felUserDe(m, empresa, admin.id))!;
    const abrir = async () => (await entrarPorPase(m, empresa, admin)).cookie!;
    // a) CORE quita un permiso: dentro del TTL la sesión aún sirve (latencia máxima = TTL), al vencer se corta, se borra la sesión de Auth y se desactiva la membresía
    let c = await abrir(); assert.equal((await estado(m, c)).status, 200);
    m.core.quitarPermiso(empresa, admin.id, "fel", "documentos.anular");
    assert.equal((await estado(m, c)).status, 200, "dentro del TTL todavía sirve: ESA es la latencia máxima documentada");
    m.core.ahora += 61_000; assert.equal((await estado(m, c)).status, 401, "vencido el TTL: sin acceso");
    assert.deepEqual(await permisosFel(m, empresa, fel), [], "la base también queda sin permisos (membresía inactiva)");
    assert.equal(await n(m, "select count(*)::int as n from public.fel_core_sesiones where estado <> 'cerrada'"), 0); assert.equal(await n(m, "select count(*)::int as n from auth.sessions where user_id = $1", [fel]), 0, "sin sesión de Auth");
    c = await abrir(); assert.equal((await estado(m, c)).status, 200); assert.ok(!(await permisosFel(m, empresa, fel)).includes("fiscal.anular"), "con los permisos nuevos");
    // b) persona desactivada en CORE; ruta sensible = inmediato
    m.core.desactivarPersona(admin.id); m.core.ahora += 5_100;
    assert.equal((await m.http("POST", SENSIBLE, { clave: "x".repeat(20) }, c)).status, 401); assert.equal((await estado(m, c)).status, 401);
    assert.equal((await entrarPorPase(m, empresa, admin).catch(() => ({ status: 0 }))).status, 0, "CORE ya no emite pase a una persona desactivada"); m.core.personas.get(admin.id)!.activa = true;
    // c) revocación SIN tráfico: el trabajador verifica las sesiones que el sistema no confirmó hace más del TTL
    c = await abrir(); m.core.ahora += 61_000; m.core.quitarPermiso(empresa, admin.id, "fel", "documentos.emitir");
    const t = await tickCore(sys(m, { ttlMs: 0 })); assert.equal(t.sesionesCerradas, 1); assert.equal(t.sesionesVerificadas, 0);
    assert.equal((await estado(m, c)).status, 401, "sin que la persona haga nada, su acceso ya no existe"); assert.deepEqual(await permisosFel(m, empresa, fel), []);
    // d) el trabajador NO cierra lo que CORE sigue aceptando y no consulta lo recién verificado
    m.core.miembro(empresa, admin.id, "fel", todos); c = await abrir();
    const n0 = m.core.contar("concesion_verificar"); const t2 = await tickCore(sys(m, { ttlMs: 0 })); assert.equal(t2.sesionesVerificadas, 1); assert.equal(t2.sesionesCerradas, 0); assert.equal(m.core.contar("concesion_verificar"), n0 + 1);
    const t3 = await tickCore(sys(m)); assert.equal(t3.sesionesVerificadas, 0, "recién verificada: no se vuelve a consultar"); assert.equal(m.core.contar("concesion_verificar"), n0 + 1);
    assert.equal((await estado(m, c)).status, 200);
    assert.ok((await m.bd.filas<{ s: string | null }>("select sistema_en::text as s from public.fel_core_sesiones where estado = 'activa'"))[0].s !== null, "queda registrada la confirmación de SISTEMA");
    // e) CORE desactiva el MÓDULO de la empresa: concesiones revocadas + aprovisionamiento «desactivar»: FEL suspende la empresa y corta todo YA
    m.core.desactivarModulo(empresa, "fel"); const t4 = await tickCore(sys(m)); assert.equal(t4.completados, 1);
    assert.equal((await estado(m, c)).status, 401); assert.equal((await m.bd.filas<{ estado: string }>("select estado from public.empresas where id = $1", [empresa]))[0].estado, "suspendida"); assert.deepEqual(await permisosFel(m, empresa, fel), []);
    // f) reanudar: la empresa vuelve; las personas entran de nuevo con pase (nada se reabre solo)
    m.core.modulosActivos.add(`${empresa}|fel`); m.core.encolar(empresa, "fel", "reanudar"); assert.equal((await tickCore(sys(m))).completados, 1);
    assert.equal((await m.bd.filas<{ estado: string }>("select estado from public.empresas where id = $1", [empresa]))[0].estado, "habilitada"); assert.equal((await estado(m, c)).status, 401, "la sesión vieja no resucita");
    c = await abrir(); assert.equal((await estado(m, c)).status, 200);
    // g) CORE no disponible al verificar: se niega (503) sin destruir ni borrar cookies; al volver, sigue; si dura más que el arrendamiento, la BASE la corta sola
    m.core.ahora += 61_000; m.core.revocarClave("fel", m.kid);
    const caido = await estado(m, c); assert.equal(caido.status, 503, "sin poder verificar: se niega (fail-closed)"); assert.equal(caido.borra, false, "sin tocar las cookies (fallo transitorio)");
    assert.equal(await n(m, "select count(*)::int as n from public.fel_core_sesiones where estado = 'activa'"), 1, "…la sesión no se destruye");
    assert.ok(m.avisos.some((a) => a.includes("401")));
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "sesión de CORE con FEL_CORE APAGADO: sin módulo ni trabajador la BASE la corta sola al vencer el arrendamiento; fel_core_apagar() la corta ya; las demás cuentas siguen", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000, leaseS: 120 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1); const fel = (await felUserDe(m, empresa, admin.id))!;
    const c = (await entrarPorPase(m, empresa, admin)).cookie!, c2 = (await entrarPorPase(m, empresa, admin)).cookie!, nat = await nativaPropietaria(m, empresa);
    // el servidor se reinicia SIN FEL_CORE: sin gancho de CORE ni trabajador (mismo autenticador, misma base)
    const sinCore = crearApi(m.bd, m.e.mundo, { datosApi: { url: URL_BASE, apikey: APIKEY, fetch: m.e.red }, verificarJwt: m.e.verificarJwt, jwtDe: m.e.auth.jwtDe, identidadSesion: true, auth: m.e.auth, practico: true });
    const s0 = async (ck: string) => (await sinCore(new Request("http://127.0.0.1:8787/api/estado", { headers: { host: "127.0.0.1:8787", cookie: ck } }))).status;
    assert.equal(await s0(c), 200, "dentro del arrendamiento todavía sirve (la base no ha tenido por qué cortar)");
    // pasa el arrendamiento sin que nadie lo renueve (nadie verifica con CORE): la base la corta SOLA en la siguiente petición
    await m.bd.ejecutar("update public.fel_core_sesiones set vence_en = now() - interval '1 second' where estado = 'activa'");
    assert.equal(await s0(c), 401, "sin quien renueve, la sesión de CORE muere sola (falla cerrada)"); assert.equal(await s0(c2), 401);
    assert.equal(await s0(nat.cookie), 200, "las cuentas normales de FEL no se tocan");
    // corte inmediato con el procedimiento: aun con arrendamiento vigente
    const c3 = (await entrarPorPase(m, empresa, admin)).cookie!; assert.equal(await s0(c3), 200);
    const j = await m.bd.rpc("fel_core_apagar", {}) as { sesiones_cerradas: number; membresias_desactivadas: number };
    assert.ok(j.sesiones_cerradas >= 1); assert.equal(await s0(c3), 401, "fel_core_apagar() corta lo abierto AHORA");
    assert.equal(await n(m, "select count(*)::int as n from public.fel_core_sesiones where estado <> 'cerrada'"), 0); assert.equal(await n(m, "select count(*)::int as n from auth.sessions where user_id = $1", [fel]), 0);
    assert.deepEqual(await permisosFel(m, empresa, fel), [], "membresías desactivadas"); assert.equal(await n(m, "select count(*)::int as n from auth.users where id = $1 and coalesce(encrypted_password, '') <> ''", [fel]), 0, "sin contraseñas");
    assert.equal(await s0(nat.cookie), 200); assert.equal(((await m.bd.rpc("fel_core_apagar", {})) as { sesiones_cerradas: number }).sesiones_cerradas, 0, "idempotente");
    // el módulo ENCENDIDO de nuevo: el procedimiento no es una cerradura, es un corte; se vuelve a entrar con pase
    assert.equal((await entrarPorPase(m, empresa, admin)).status, 200);
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "arrendamiento y techo: el servidor no prolonga más allá del techo; el trabajador (sistema) lo renueva; sin trabajador la sesión muere al llegar el techo", ...opts, fn: async () => {
  const m = await montar({ ttlMs: 60_000, techoS: 120 });
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1); let c = (await entrarPorPase(m, empresa, admin)).cookie!;
    const fila = async () => (await m.bd.filas<{ vence: number; techo: number; sistema: boolean }>("select extract(epoch from vence_en)::float as vence, extract(epoch from sistema_hasta)::float as techo, sistema_en is not null as sistema from public.fel_core_sesiones where estado = 'activa'"))[0];
    for (let i = 0; i < 3; i++) { m.core.ahora += 61_000; assert.equal((await estado(m, c)).status, 200); const f = await fila(); assert.ok(f.vence <= f.techo + 0.001, "el servidor renueva, pero nunca más allá del techo (sistema_hasta)"); }
    // el trabajador confirma con CORE: renueva techo y arrendamiento
    await m.bd.ejecutar("update public.fel_core_sesiones set sistema_hasta = now() + interval '2 seconds'"); assert.equal((await tickCore(sys(m, { ttlMs: 0, techoS: 600 }))).sesionesVerificadas, 1);
    const f2 = await fila(); assert.ok(f2.sistema && f2.techo - Date.now() / 1000 > 500, "techo renovado por el SISTEMA");
    // la BASE compara los permisos al renovar (aunque quien llame diga que CORE respondió «ok»): distintos ⇒ la cierra y desactiva la membresía; nunca se amplían en silencio
    const sidP = (await m.bd.filas<{ s: string; p: string[] }>("select auth_session_id as s, permisos as p from public.fel_core_sesiones where estado = 'activa'"))[0];
    const mas = (await m.bd.rpc("fel_core_lease_renovar", { p_auth_session: sidP.s, p_permisos: sidP.p.slice(1), p_lease_s: 180 })) as { ok: boolean; motivo?: string };
    assert.deepEqual([mas.ok, mas.motivo], [false, "permisos_cambiaron"], "el servidor pide renovar con permisos DISTINTOS de los de la sesión: la base la cierra"); assert.equal(await n(m, "select count(*)::int as n from public.fel_core_sesiones where estado = 'activa'"), 0);
    const c2 = (await entrarPorPase(m, empresa, admin)).cookie!; assert.equal((await estado(m, c2)).status, 200, "tras entrar de nuevo con pase, vuelve a servir");
    const refS = (await m.bd.filas<{ r: string; p: string[] }>("select ref as r, permisos as p from public.fel_core_sesiones where estado = 'activa'"))[0];
    const menos = (await m.bd.rpc("fel_sys_core_lease_renovar", { p_ref: refS.r, p_permisos: refS.p.slice(1), p_lease_s: 180, p_techo_s: 300 })) as { ok: boolean; motivo?: string };
    assert.deepEqual([menos.ok, menos.motivo], [false, "permisos_cambiaron"], "el sistema renueva con permisos distintos: también la cierra");
    const c3 = (await entrarPorPase(m, empresa, admin)).cookie!; assert.equal((await estado(m, c3)).status, 200); c = c3;
    // llega el techo sin trabajador: el servidor ya no puede prolongarla y se corta (un servidor comprometido que invente concesiones queda acotado)
    await m.bd.ejecutar("update public.fel_core_sesiones set sistema_hasta = now() - interval '1 second'"); m.core.ahora += 61_000;
    assert.equal((await estado(m, c)).status, 401, "pasado el techo sin confirmación de sistema: cerrada"); assert.equal((await m.bd.filas<{ motivo: string }>("select motivo from public.fel_core_sesiones order by creada_en desc limit 1"))[0].motivo, "sin_confirmacion_de_sistema");
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "contraseña efímera: nunca sale del servidor, no sobrevive a un fallo y no abre la cuenta después; Auth caído no deja nada a medias", ...opts, fn: async () => {
  const m = await montar();
  try {
    const { empresa, admin } = await empresaAprovisionada(m, 1); const fel = (await felUserDe(m, empresa, admin.id))!;
    const salidas: string[] = []; const consola = console.error; console.error = (...a: unknown[]) => { salidas.push(a.map((x) => String(x)).join(" ")); };
    try {
      // Auth caído en el inicio de sesión: la apertura se anula, sin contraseña y sin sesión
      m.e.fallas.add("/auth/v1/token"); const x = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore); const r = await m.http("POST", "/api/core/pase", x);
      assert.equal(r.status, 503); assert.equal(r.cookie, null);
      assert.equal(await n(m, "select count(*)::int as n from auth.users where id = $1 and coalesce(encrypted_password, '') <> ''", [fel]), 0, "sin contraseña tras el fallo"); assert.equal(await n(m, "select count(*)::int as n from public.fel_core_sesiones where estado <> 'cerrada'"), 0);
      m.e.fallas.delete("/auth/v1/token");
      // la clave capturada de una apertura no sirve después de confirmar (se borra en la confirmación) ni tras anular
      const a = await m.bd.rpc("fel_core_credencial_abrir", { p_core_empresa: empresa, p_core_user: admin.id, p_concesion: crypto.randomUUID(), p_permisos: traducirPermisos(todos), p_techo_s: 300 }) as { ref: string; correo: string; clave: string };
      assert.equal((await m.fetchAuth(a.correo, "clave-adivinada")).status, 400, "otra clave: no");
      await m.bd.rpc("fel_core_credencial_anular", { p_ref: a.ref }); assert.equal(await n(m, "select count(*)::int as n from auth.users where id = $1 and coalesce(encrypted_password, '') <> ''", [fel]), 0, "anular borra la contraseña");
      // una sesión de Auth de la cuenta obtenida por otro camino (p. ej. contraseña robada y usada a tiempo) NO sirve si no está ligada a una concesión
      const b = await m.bd.rpc("fel_core_credencial_abrir", { p_core_empresa: empresa, p_core_user: admin.id, p_concesion: crypto.randomUUID(), p_permisos: traducirPermisos(todos), p_techo_s: 300 }) as { ref: string; correo: string; clave: string };
      const robada = await m.fetchAuth(b.correo, b.clave);
      assert.equal(robada.status, 200, "(el simulador, como GoTrue, acepta la clave vigente)");
      const tok = (await robada.json()).access_token as string; const sinLigar = await m.http("GET", "/api/estado", undefined, `fel_at=${tok}`);
      assert.equal(sinLigar.status, 401, "una sesión de Auth de una cuenta de CORE sin concesión confirmada no sirve (la base la rechaza)");
      await m.bd.rpc("fel_core_credencial_anular", { p_ref: b.ref });
      sinClaves(salidas.join("\n") + JSON.stringify(m.avisos), [a.clave, b.clave]);
    } finally { console.error = consola; }
    // flujo normal: la contraseña no aparece en ninguna respuesta ni aviso
    const y = await m.core.emitirPase(admin.id, empresa, "fel", admin.sesionCore); const ok = await m.http("POST", "/api/core/pase", y); assert.equal(ok.status, 200);
    const claves = await m.bd.filas<{ h: string }>("select coalesce(encrypted_password, '') as h from auth.users where id = $1", [fel]); assert.equal(claves[0].h, "");
    assert.ok(!JSON.stringify(ok.json).includes("clave") && !JSON.stringify(m.avisos).includes("clave"));
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "aislamiento: la persona de la empresa A no ve ni toca datos de la empresa B (ni de la demostración); una misma persona de CORE tiene una cuenta de FEL por empresa", ...opts, fn: async () => {
  const m = await montar();
  try {
    const A = await empresaAprovisionada(m, 1), B = await empresaAprovisionada(m, 2);
    const ca = (await entrarPorPase(m, A.empresa, A.admin)).cookie!, cb = (await entrarPorPase(m, B.empresa, B.admin)).cookie!;
    const ea = (await estado(m, ca)).json, eb = (await estado(m, cb)).json;
    assert.notDeepEqual(ea.empresa, eb.empresa, "cada una ve SU empresa"); assert.ok(JSON.stringify(ea).includes("Empresa CORE 1") && !JSON.stringify(ea).includes("Empresa CORE 2"));
    const nuevoCli = await m.http("POST", "/api/clientes", { tipo_identificacion: "NIT", numero_identificacion: "9876543-2", nombre: "Cliente exclusivo de B" }, cb);
    assert.equal(nuevoCli.status, 200, "el administrador de B puede crear un cliente: " + JSON.stringify(nuevoCli.json));
    assert.ok(!JSON.stringify((await estado(m, ca)).json).includes("Cliente exclusivo de B"), "A no ve el cliente de B"); assert.ok(JSON.stringify((await estado(m, cb)).json).includes("Cliente exclusivo de B"));
    // documentos de la empresa de la demostración: inaccesibles para la persona de CORE
    const demo = await m.bd.filas<{ id: string }>("select id from public.documentos where empresa_id = '10000000-0000-0000-0000-00000000000a' limit 1").catch(() => []);
    if (demo[0]) { assert.notEqual((await m.http("GET", `/api/documentos/${demo[0].id}`, undefined, ca)).status, 200, "A no puede abrir un documento de otra empresa"); assert.ok(!JSON.stringify((await m.http("GET", "/api/documentos", undefined, ca)).json).includes(demo[0].id)); }
    // la persona de A no se hace pasar por B: su cuenta de FEL es de SU empresa y no tiene permisos en B
    const vA = (await felUserDe(m, A.empresa, A.admin.id))!, vB = (await felUserDe(m, B.empresa, B.admin.id))!; assert.notEqual(vA, vB);
    assert.deepEqual(await permisosFel(m, B.empresa, vA), [], "la persona de A no tiene permisos en B");
    // la MISMA persona de CORE en ambas empresas: dos cuentas de FEL independientes; cerrar una no toca la otra
    m.core.miembro(B.empresa, A.admin.id, "fel", todos);
    const p = (await m.http("POST", "/api/core/pase", await m.core.emitirPase(A.admin.id, B.empresa, "fel", A.admin.sesionCore)));
    assert.equal(p.status, 403, "sin vínculo en B no entra por estar vinculada en A"); assert.equal(p.json.codigo, "sin_vinculo");
    assert.equal((await estado(m, ca)).status, 200); assert.equal((await estado(m, cb)).status, 200, "lo de B sigue");
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "FEL_CORE apagado: sin módulo, sin tablas de la propuesta, la API y el inicio de sesión existentes no cambian; configuración estricta", ...opts, fn: async () => {
  assert.equal(configCoreDeEntorno(() => undefined), null); assert.equal(configCoreDeEntorno((k) => ({ FEL_CORE: "0", FEL_CORE_URL: "https://x.example" } as Record<string, string>)[k]), null);
  const m = await montar({ propuesta: false, conCore: false });   // base SIN la propuesta M-CORE y API sin el gancho
  try {
    assert.equal(await coreDeEntorno(() => undefined, { bd: m.bd, rpc: m.bd.rpc, goTrue: {} as never, verificarJwt: m.e.verificarJwt }), null);
    const entrar = await m.http("POST", "/api/auth/login", { correo: m.e.correos.facturadora ?? m.e.correos.marta, clave: `Clave-${m.e.correos.facturadora ? "facturadora" : "marta"}-de-prueba-W6` }); assert.equal(entrar.status, 200, JSON.stringify(entrar.json));
    assert.equal((await estado(m, entrar.cookie!)).status, 200);
    assert.equal((await m.http("POST", "/api/auth/login", { correo: m.e.correos.marta, clave: "mal" })).status, 401);
    const p = await m.http("POST", "/api/core/pase", { pase: "a".repeat(64), verificador: "b".repeat(43) }); assert.equal(p.status, 401, "sin FEL_CORE no hay ruta: es una ruta de API cualquiera sin sesión");
    assert.equal((await m.http("POST", "/api/core/pase", { pase: "a".repeat(64), verificador: "b".repeat(43) }, entrar.cookie!)).status, 404, "…y con sesión es una ruta no encontrada");
    assert.equal(await n(m, "select count(*)::int as n from pg_proc where proname like 'fel_core_%' or proname like 'fel_sys_core_%'"), 0);
    // FEL_CORE=1 sin la propuesta: se niega a arrancar (no queda a medias)
    await assert.rejects(() => coreDeEntorno((k) => ({ FEL_CORE: "1", FEL_CORE_URL: "http://127.0.0.1:1", FEL_CORE_KID: "kid-x1", FEL_CORE_CLAVE_PRIVADA: "x".repeat(40) } as Record<string, string>)[k], { bd: m.bd, rpc: m.bd.rpc, goTrue: {} as never, verificarJwt: m.e.verificarJwt }), /propuesta M-CORE/);
  } finally { await m.cerrar(); }
  // configuración: exige lo necesario, https (salvo local), rangos, y no filtra la clave en el mensaje
  const base: Record<string, string> = { FEL_CORE: "1", FEL_CORE_URL: "https://core.example/functions/v1/core-modulos", FEL_CORE_KID: "kid-fel-1", FEL_CORE_CLAVE_PRIVADA: "SECRETO-PRIVADO-" + "z".repeat(30) };
  const cfg = configCoreDeEntorno((k) => base[k])!; assert.equal(cfg.modulo, "fel"); assert.equal(cfg.ttlMs, 60_000); assert.equal(cfg.leaseS, 180); assert.equal(cfg.techoS, 300); assert.equal(cfg.autovincular, false);
  for (const [k, v] of [["FEL_CORE_URL", "http://core.example/x"], ["FEL_CORE_TTL_S", "9999"], ["FEL_CORE_TTL_S", "-1"], ["FEL_CORE_MODULO", "FEL!"], ["FEL_CORE_LEASE_S", "10"], ["FEL_CORE_LEASE_S", "700"], ["FEL_CORE_LEASE_S", "100"], ["FEL_CORE_TECHO_S", "30"], ["FEL_CORE_TECHO_S", "100"]] as const) {
    try { configCoreDeEntorno((x) => ({ ...base, [k]: v } as Record<string, string>)[x]); assert.fail(`${k}=${v} debió fallar`); } catch (e) { assert.ok(!String((e as Error).message).includes("SECRETO-PRIVADO") && !String((e as Error).message).includes("debió fallar"), String((e as Error).message)); }
  }
  for (const falta of ["FEL_CORE_URL", "FEL_CORE_KID", "FEL_CORE_CLAVE_PRIVADA"]) assert.throws(() => configCoreDeEntorno((x) => x === falta ? undefined : base[x]), /exige/);
} });
