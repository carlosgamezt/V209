// FEL como módulo remoto de NEXA CORE · APROVISIONAMIENTO: el trabajador toma pendientes de la pasarela (firmada), crea empresa + bolsón SIMULADO + canal simulado (+ administrador inicial), confirma a CORE, es idempotente y registra auditoría.
// LOCAL y SIMULADO (CORE simulado con la pasarela real en proceso; FEL real sobre PGlite con las migraciones y la propuesta M-CORE v2). Uso: deno test -A tests/core_aprovisionar_test.ts
import assert from "node:assert/strict";
import { idFelDe } from "../src/core_modulo.ts";
import { tickCore } from "../src/core_aprovisionar.ts";
import { tickSistema } from "../src/sistema.ts";
import type { PuertoCore } from "../src/core_sdk.ts";
import { empresaCore, montar, PROPUESTA, personaCore, REVERSION, todos, type Montaje } from "./core/montaje.ts";
import { MAPEO_PERMISOS } from "../src/core_modulo.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };
const sys = (m: Montaje, cliente: PuertoCore = m.cliente) => ({ cliente, rpc: m.bd.rpc, crearUsuario: m.bd.crearUsuario, ttlMs: 60_000, avisar: (x: string) => m.avisos.push(x) });
const n = async (m: Montaje, sql: string, p: unknown[] = []) => (await m.bd.filas<{ n: number }>(`select count(*)::int as n ${sql}`, p))[0].n;

Deno.test({ name: "aprovisionar: empresa con el MISMO id de CORE, rol de administrador inicial, bolsón SIMULADO, canal simulado, emisión real deshabilitada, auditoría, confirmado a CORE", ...opts, fn: async () => {
  const m = await montar();
  try {
    const e = empresaCore(m, 1); const admin = personaCore(m, e, 11, todos, "Administrador Inicial"); m.core.modulosActivos.delete(`${e}|fel`);
    const a = m.core.encolar(e, "fel", "activar", { emision_real_habilitada: true, ambiente: "produccion", admin_inicial: admin.id, admin_inicial_nombre: "Administrador Inicial" });   // CORE no puede forzar la emisión real
    const r = await tickCore(sys(m)); assert.deepEqual([r.estado, r.tomados, r.completados, r.fallidos], ["ok", 1, 1, 0]);
    assert.equal(a.estado, "completado", "CORE recibió la confirmación"); assert.ok(m.core.modulosActivos.has(`${e}|fel`));
    const [emp] = await m.bd.filas<Record<string, unknown>>("select id, nit, razon_social, estado, emision_real_habilitada, emision_autorizada_por from public.empresas where id = $1", [e]);
    assert.equal(emp.id, e, "mismo identificador de empresa que en CORE"); assert.equal(emp.nit, "5550010-1"); assert.equal(emp.estado, "habilitada");
    assert.equal(emp.emision_real_habilitada, false, "la emisión real sigue deshabilitada"); assert.equal(emp.emision_autorizada_por, null);
    const [ref] = await m.bd.filas<Record<string, unknown>>("select core_empresa_id, empresa_id, bolson_cuenta_id, estado from public.core_empresas"); assert.equal(ref.core_empresa_id, e); assert.equal(ref.estado, "activa");
    const [b] = await m.bd.filas<Record<string, unknown>>("select c.proveedor_id, c.ambiente, c.referencia_externa, c.estado, (select count(*)::int from public.bolson_saldos s where s.cuenta_id = c.id) as saldos, (select count(*)::int from public.bolson_reglas_consumo r where r.cuenta_id = c.id) as reglas from public.bolson_cuentas c where c.id = $1", [ref.bolson_cuenta_id]);
    assert.deepEqual([b.proveedor_id, b.ambiente, b.referencia_externa, b.estado, b.saldos], ["digifact", "simulado", "core:" + e, "activa", 1]); assert.ok((b.reglas as number) > 0, "reglas de consumo sembradas como en fel_admin_bolson_cuenta_crear");
    assert.equal(await n(m, "from public.empresa_canales where empresa_id = $1 and proveedor_id = 'mock' and ambiente = 'simulado' and habilitado", [e]), 1);
    assert.equal(await n(m, "from public.empresa_canales where empresa_id = $1 and (ambiente <> 'simulado' or not habilitado)", [e]), 0, "ningún canal que no sea simulado");
    // administrador inicial: persona de FEL ligada a la de CORE, con rol y SIN contraseña utilizable
    const fel = await idFelDe(e, admin.id); const [v] = await m.bd.filas<Record<string, unknown>>("select fel_user_id, estado, origen from public.core_vinculos where core_user_id = $1", [admin.id]); assert.equal(v.fel_user_id, fel); assert.deepEqual([v.estado, v.origen], ["activo", "aprovisionamiento"]);
    assert.equal((await m.bd.filas<{ email: string; pw: string }>("select email, coalesce(encrypted_password, '') as pw from auth.users where id = $1", [fel]))[0].pw, "", "cuenta sintética SIN contraseña");
    assert.equal(await n(m, "from public.miembros where empresa_id = $1 and user_id = $2 and rol in ('administrador','emisor','lector')", [e, fel]), 1, "con rol, pero INACTIVO hasta que entre por pase");
    assert.equal((await m.bd.filas<{ activo: boolean }>("select activo from public.miembros where empresa_id = $1 and user_id = $2", [e, fel]))[0].activo, false);
    // auditoría
    const acc = (await m.bd.filas<{ accion: string; origen: string }>("select accion, origen from public.auditoria where empresa_id = $1 and accion like 'core.%' order by id", [e])).map((x) => x.accion);
    assert.ok(acc.includes("core.empresa_aprovisionada") && acc.includes("core.bolson_creado") && acc.includes("core.persona_vinculada"), acc.join(","));
    assert.ok(!JSON.stringify(await m.bd.filas("select datos from public.auditoria where empresa_id = $1", [e])).includes("produccion"), "nada de «producción» en lo registrado");
    // compatible con el tick de nexa-sys: el ciclo del sistema corre junto, sin cambios
    const t = await tickSistema(m.bd); assert.equal(typeof t.ordenesVencidas, "number");
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "límites de uso (C20 → M-Z16): al aprovisionar y por eventos de CORE, con cursor propio; sin CORE se conserva el último valor; null = sin límite", ...opts, fn: async () => {
  const m = await montar();
  try {
    const lim = async (e: string) => (await m.bd.filas<{ l: number | null }>("select certificaciones_mes as l from public.empresa_limites where empresa_id = $1", [e]))[0]?.l;
    const e = empresaCore(m, 1); m.core.modulosActivos.delete(`${e}|fel`); m.core.limites.set(`${e}|fel`, { certificaciones_mes: 100 });
    m.core.encolar(e, "fel", "activar");
    let r = await tickCore(sys(m)); assert.equal(r.completados, 1); assert.equal(await lim(e), 100, "al aprovisionar se copia el límite vigente de CORE");
    // evento con el valor: se aplica sin consultar a CORE
    const ctx0 = m.core.contar("empresa_contexto"); m.core.definirLimites(e, "fel", { certificaciones_mes: 500 });
    r = await tickCore(sys(m)); assert.equal(r.limitesAplicados, 1); assert.equal(await lim(e), 500); assert.equal(m.core.contar("empresa_contexto"), ctx0, "limites_cambiados trae el valor: sin otra consulta");
    assert.equal(Number(await m.bd.rpc("fel_sys_cursor_core_leer", {})), m.core.eventos.length, "el cursor avanzó"); assert.equal(m.core.confirmado, m.core.eventos.length, "y se confirmó a CORE");
    r = await tickCore(sys(m)); assert.equal(r.limitesAplicados, 0, "un evento ya procesado no se repite");
    // cambio de suscripción: se consulta a CORE; si CORE no responde, NO se toca el valor y el evento se reintenta
    m.core.cambiarSuscripcion(e, "fel", { certificaciones_mes: 50 }); m.core.contextoCaido = true;
    r = await tickCore(sys(m)); assert.equal(await lim(e), 500, "sin CORE se conserva el último valor"); assert.equal(Number(await m.bd.rpc("fel_sys_cursor_core_leer", {})), m.core.eventos.length - 1, "el cursor no pasa el evento pendiente");
    m.core.contextoCaido = false; r = await tickCore(sys(m)); assert.equal(r.limitesAplicados, 1); assert.equal(await lim(e), 50, "al volver CORE, se aplica");
    // null (excepción «sin límite») o clave ausente = sin límite: la fila desaparece
    m.core.definirLimites(e, "fel", { certificaciones_mes: null }); await tickCore(sys(m)); assert.equal(await lim(e), undefined, "sin límite = sin fila");
    m.core.definirLimites(e, "fel", { certificaciones_mes: 7 }); await tickCore(sys(m)); assert.equal(await lim(e), 7);
    m.core.definirLimites(e, "fel", {}); await tickCore(sys(m)); assert.equal(await lim(e), undefined, "clave ausente = sin límite");
    // M-Z19: «Bloquear al llegar» viaja con la cantidad; por omisión es solo control
    const bloq = async () => (await m.bd.filas<{ b: boolean }>("select bloquear as b from public.empresa_limites where empresa_id = $1", [e]))[0]?.b;
    m.core.definirLimites(e, "fel", { certificaciones_mes: 9 }); await tickCore(sys(m)); assert.equal(await lim(e), 9); assert.equal(await bloq(), false, "por omisión: solo control");
    m.core.definirLimites(e, "fel", { certificaciones_mes: 9, bloquear_al_llegar: 1 }); await tickCore(sys(m)); assert.equal(await bloq(), true, "con «Bloquear al llegar»");
    m.core.definirLimites(e, "fel", {}); await tickCore(sys(m)); assert.equal(await lim(e), undefined);
    // evento de una empresa que no está en FEL: se salta sin fallar y el cursor sigue
    const otra = empresaCore(m, 2); m.core.definirLimites(otra, "fel", { certificaciones_mes: 3 }); r = await tickCore(sys(m)); assert.equal(r.limitesAplicados, 0); assert.equal(await lim(otra), undefined);
    assert.equal(Number(await m.bd.rpc("fel_sys_cursor_core_leer", {})), m.core.eventos.length);
    const aud = await n(m, "from public.auditoria where empresa_id = $1 and accion = 'limite.aplicado' and origen = 'core'", [e]); assert.ok(aud >= 5, `cada cambio queda auditado (${aud})`);
    assert.ok(!m.avisos.some((x) => /límites falló/.test(x)), m.avisos.join(" | "));
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "aprovisionar es IDEMPOTENTE: dos ejecuciones, reofertas de CORE, confirmación perdida y aprovisionamientos duplicados = UNA empresa, UN bolsón", ...opts, fn: async () => {
  const m = await montar();
  try {
    const e = empresaCore(m, 1); const admin = personaCore(m, e, 11, todos); m.core.modulosActivos.delete(`${e}|fel`);
    const cfg = { emision_real_habilitada: false, admin_inicial: admin.id };
    const conteos = async () => ({ emp: await n(m, "from public.empresas where id = $1", [e]), core: await n(m, "from public.core_empresas"), bolson: await n(m, "from public.bolson_cuentas where referencia_externa like 'core:%'"), saldos: await n(m, "from public.bolson_saldos s join public.bolson_cuentas c on c.id = s.cuenta_id where c.referencia_externa like 'core:%'"),
      canal: await n(m, "from public.empresa_canales where empresa_id = $1", [e]), vinc: await n(m, "from public.core_vinculos"), miem: await n(m, "from public.miembros where empresa_id = $1", [e]), usr: await n(m, "from auth.users where email like 'core-%@fel.invalid'") });
    // 1) la confirmación a CORE se pierde (red): lo aplicado queda, CORE reofrece, el reintento no duplica
    const a1 = m.core.encolar(e, "fel", "activar", cfg);
    const mudo: PuertoCore = { canjearPase: m.cliente.canjearPase.bind(m.cliente), verificarConcesion: m.cliente.verificarConcesion.bind(m.cliente), aprovisionamientosTomar: (x) => m.cliente.aprovisionamientosTomar(x), aprovisionamientoCompletar: () => Promise.reject(new Error("sin red")) };
    const r1 = await tickCore(sys(m, mudo)); assert.deepEqual([r1.tomados, r1.completados, r1.sinConfirmar], [1, 0, 1]); assert.equal(a1.estado, "en_proceso");
    const c1 = await conteos(); assert.deepEqual(c1, { emp: 1, core: 1, bolson: 1, saldos: 1, canal: 1, vinc: 1, miem: 1, usr: 1 });
    const r2 = await tickCore(sys(m)); assert.deepEqual([r2.tomados, r2.completados], [1, 1]); assert.equal(a1.estado, "completado"); assert.equal(a1.intentos, 2);
    assert.deepEqual(await conteos(), c1, "reintento: nada duplicado");
    // 2) otro aprovisionamiento «activar» de la misma empresa (p. ej. CORE reactivó el módulo) y un tercero: idempotente
    m.core.encolar(e, "fel", "activar", cfg); m.core.encolar(e, "fel", "activar", { ...cfg, admin_inicial: undefined });
    const r3 = await tickCore(sys(m)); assert.equal(r3.completados, 2); assert.deepEqual(await conteos(), c1);
    assert.equal(await n(m, "from public.auditoria where empresa_id = $1 and accion = 'core.empresa_aprovisionada'", [e]), 1, "creada UNA vez");
    assert.ok(await n(m, "from public.auditoria where empresa_id = $1 and accion = 'core.aprovisionamiento_repetido'", [e]) >= 3, "las repeticiones quedan registradas");
    assert.equal(await n(m, "from public.auditoria where empresa_id = $1 and accion = 'core.bolson_creado'", [e]), 1);
    // 3) nada que tomar: no hace nada
    const r4 = await tickCore(sys(m)); assert.deepEqual([r4.tomados, r4.completados], [0, 0]); assert.deepEqual(await conteos(), c1);
    // 4) tick concurrentes (dos trabajadores a la vez) sobre una empresa nueva: sigue siendo una sola
    const e2 = empresaCore(m, 2); m.core.modulosActivos.delete(`${e2}|fel`); m.core.encolar(e2, "fel", "activar"); m.core.encolar(e2, "fel", "activar");
    await Promise.all([tickCore(sys(m)), tickCore(sys(m))]);
    assert.equal(await n(m, "from public.empresas where id = $1", [e2]), 1); assert.equal(await n(m, "from public.bolson_cuentas where referencia_externa = $1", ["core:" + e2]), 1); assert.equal(await n(m, "from public.empresa_canales where empresa_id = $1", [e2]), 1);
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "aprovisionar: NIT en conflicto, NIT inválido, datos malos, CORE caído y acciones desconocidas fallan SIN dejar nada a medias y SIN secretos", ...opts, fn: async () => {
  const m = await montar();
  try {
    // NIT de otra empresa de FEL (la de la demostración): rechazo con motivo, nada creado; tras 5 intentos CORE lo da por fallido
    const e = empresaCore(m, 1, { nit: "7770001-0" }); m.core.modulosActivos.delete(`${e}|fel`); const a = m.core.encolar(e, "fel", "activar");
    const r = await tickCore(sys(m)); assert.deepEqual([r.completados, r.fallidos], [0, 1]); assert.equal(a.estado, "pendiente"); assert.match(a.ultimoError ?? "", /FEL_CONFLICTO/); assert.ok(!(a.ultimoError ?? "").includes("postgres"));
    assert.equal(await n(m, "from public.core_empresas"), 0); assert.equal(await n(m, "from public.bolson_cuentas where referencia_externa like 'core:%'"), 0); assert.equal(await n(m, "from public.empresas where id = $1", [e]), 0);
    for (let i = 0; i < 4; i++) await tickCore(sys(m)); assert.equal(a.estado, "fallido"); assert.equal(a.intentos, 5);
    // NIT inválido
    const e2 = empresaCore(m, 2); m.core.empresas.get(e2)!.nit = "no válido!"; m.core.modulosActivos.delete(`${e2}|fel`); const a2 = m.core.encolar(e2, "fel", "activar");
    await tickCore(sys(m)); assert.match(a2.ultimoError ?? "", /NIT/); assert.equal(await n(m, "from public.empresas where id = $1", [e2]), 0);
    // administrador inicial con identificador no válido: se ignora (no hay vínculo), la empresa se crea igual
    const e3 = empresaCore(m, 3); m.core.modulosActivos.delete(`${e3}|fel`); const a3 = m.core.encolar(e3, "fel", "activar", { admin_inicial: "no-es-uuid" });
    await tickCore(sys(m)); assert.equal(a3.estado, "completado"); assert.equal(await n(m, "from public.core_vinculos"), 0);
    // acción desconocida / suspender una empresa que FEL nunca tuvo: sin efecto ni error
    const a4 = m.core.encolar(e3, "fel", "suspender"); const e4 = empresaCore(m, 4); const a5 = m.core.encolar(e4, "fel", "desactivar");
    const rr = await tickCore(sys(m)); assert.equal(rr.completados, 2, JSON.stringify([a4, a5]));
    assert.equal(await n(m, "from public.empresas where id = $1", [e4]), 0, "desactivar no crea nada");
    (a4 as { accion: string }).accion = "borrar_todo"; a4.estado = "pendiente"; a4.intentos = 0; const rx = await tickCore(sys(m)); assert.ok(rx.fallidos >= 1); assert.match(a4.ultimoError ?? "", /desconocida/);
    // CORE caído / firma rechazada: el ciclo NO lanza y no inventa trabajo
    m.core.revocarClave("fel", m.kid); const rc = await tickCore(sys(m)); assert.equal(rc.estado, "core_no_disponible"); assert.equal(rc.tomados, 0);
    assert.ok(m.avisos.every((x) => !x.includes(m.privada)), "ningún aviso lleva la clave privada");
    assert.ok(!JSON.stringify([a, a2, a3]).includes(m.privada));
  } finally { await m.cerrar(); }
} });

Deno.test({ name: "privilegios y reversión de la propuesta M-CORE: nadie de cara al usuario las ejecuta; la reversión conserva los datos, corta lo abierto y se puede reaplicar", ...opts, fn: async () => {
  const m = await montar();
  try {
    const e = empresaCore(m, 1); const admin = personaCore(m, e, 11, todos); m.core.modulosActivos.delete(`${e}|fel`); m.core.encolar(e, "fel", "activar", { admin_inicial: admin.id }); assert.equal((await tickCore(sys(m))).completados, 1);
    const entra = await m.http("POST", "/api/core/pase", await m.core.emitirPase(admin.id, e, "fel", admin.sesionCore)); assert.equal(entra.status, 200, JSON.stringify(entra.json));
    const fns = ["fel_sys_core_aprovisionar(uuid,uuid,jsonb,jsonb)", "fel_sys_core_empresa_estado(uuid,text,uuid)", "fel_sys_core_limpiar()", "fel_sys_core_vincular(uuid,uuid,uuid,text,text,boolean,text[],uuid)", "fel_core_credencial_abrir(uuid,uuid,uuid,text[],integer)", "fel_core_credencial_confirmar(uuid,uuid,integer)", "fel_core_lease_renovar(uuid,text[],integer)", "fel_core_revocar(uuid,text)", "fel_core_apagar()"];
    for (const f of fns) {
      for (const rol of ["anon", "authenticated"]) assert.equal((await m.bd.filas<{ x: boolean }>(`select has_function_privilege('${rol}', 'public.${f}', 'execute') as x`))[0].x, false, `${rol} no ejecuta ${f}`);
      assert.equal((await m.bd.filas<{ x: boolean }>(`select has_function_privilege('service_role', 'public.${f}', 'execute') as x`))[0].x, true);
    }
    for (const t of ["core_empresas", "core_vinculos", "core_solicitudes", "fel_core_sesiones"]) {
      assert.equal((await m.bd.filas<{ x: boolean }>(`select relrowsecurity as x from pg_class where oid = 'public.${t}'::regclass`))[0].x, true, `${t} con RLS`);
      for (const rol of ["anon", "authenticated", "service_role"]) assert.equal((await m.bd.filas<{ x: boolean }>(`select has_table_privilege('${rol}', 'public.${t}', 'select') as x`))[0].x, false, `${rol} no lee ${t}`);
    }
    for (const f of ["fel__core_auditar(uuid,text,text,text,jsonb,uuid)", "fel__core_miembro_sincronizar(uuid,uuid,text[],boolean)", "fel__core_cerrar(uuid,text)", "fel__core_renovar(uuid,text[],integer,integer,boolean)"]) assert.equal((await m.bd.filas<{ x: boolean }>(`select has_function_privilege('service_role', 'public.${f}', 'execute') as x`))[0].x, false, `${f} es interna`);
    // el mapeo del servidor y la lista permitida de la base (paridad) también valen tras reaplicar
    const todosLosDestinos = [...new Set(Object.values(MAPEO_PERMISOS).flat())].sort();
    // reversión: se van las tablas y funciones de M-CORE; la empresa, la persona, el bolsón y la auditoría se CONSERVAN; lo abierto se CORTA y `fel__sesion_viva` vuelve a su definición
    const antes = (await m.bd.filas<{ d: string }>("select md5(pg_get_functiondef('public.fel__sesion_viva()'::regprocedure)) as d"))[0].d;
    await m.bd.db!.exec(await Deno.readTextFile(REVERSION));
    assert.equal(await n(m, "from pg_proc where proname like 'fel_core_%' or proname like 'fel_sys_core_%' or proname like 'fel__core_%'"), 0);
    assert.equal(await n(m, "from pg_class where relname in ('core_empresas','core_vinculos','core_solicitudes','fel_core_sesiones','zz_respaldo_m_core')"), 0);
    assert.equal(await n(m, "from public.empresas where id = $1", [e]), 1); assert.equal(await n(m, "from public.bolson_cuentas where referencia_externa = $1", ["core:" + e]), 1); assert.ok(await n(m, "from public.auditoria where accion like 'core.%'") >= 3);
    assert.equal(await n(m, "from public.miembros where empresa_id = $1 and activo and user_id in (select id from auth.users where email like 'core-%')", [e]), 0, "sin acceso derivado de CORE tras revertir");
    assert.equal(await n(m, "from auth.sessions s join auth.users u on u.id = s.user_id where u.email like 'core-%@fel.invalid'"), 0, "las sesiones de Auth de cuentas de CORE se cortaron");
    assert.equal((await m.http("GET", "/api/estado", undefined, entra.cookie!)).status, 401, "la sesión abierta ya no sirve");
    assert.equal(await n(m, "from public.empresas where id <> $1", [e]) >= 1, true, "lo existente intacto");
    assert.notEqual((await m.bd.filas<{ d: string }>("select md5(pg_get_functiondef('public.fel__sesion_viva()'::regprocedure)) as d"))[0].d, antes, "fel__sesion_viva volvió a la de M-L (sin consultar las tablas de CORE)");
    assert.ok(!(await m.bd.filas<{ d: string }>("select pg_get_functiondef('public.fel__sesion_viva()'::regprocedure) as d"))[0].d.includes("core_vinculos"));
    // reaplicar: vuelve a quedar utilizable
    await m.bd.db!.exec(await Deno.readTextFile(PROPUESTA)); assert.equal(await n(m, "from pg_proc where proname like 'fel_core_%' or proname like 'fel_sys_core_%'"), 20, "10 del proceso de usuario + 10 del sistema");
    assert.deepEqual((await m.bd.filas<{ p: string[] }>("select public.fel__core_permisos_permitidos() as p"))[0].p.slice().sort(), todosLosDestinos);
  } finally { await m.cerrar(); }
} });
