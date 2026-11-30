// Punto 8 · El secreto y la credencial de `nexa-sys` NO están al alcance de personas ni de clientes, y su interfaz tiene un alcance estrictamente limitado.
// (1) Guardas ESTÁTICAS: ni el grafo de importaciones de la función de cara al usuario, ni la web estática, ni los flujos de publicación del usuario nombran el secreto/la conexión de sistema.
// (2) Interfaz: solo `POST /tick` con secreto de ≥24 caracteres; cualquier otro método/ruta → 404; sin secreto → 401; sin configurar → 503; errores sin detalles; respuesta solo con conteos.
import assert from "node:assert/strict";
import { crearManejadorSistema, type ResultadoTick } from "../src/sistema.ts";
import type { BdDemo } from "../src/bd.ts";

const RAIZ = new URL("../", import.meta.url).pathname, REPO = new URL("../../../", import.meta.url).pathname;
const PROHIBIDO = /FEL_SYS_(BD_URL|SECRETO)|x-nexa-sys-secreto|ENSAYO_(CLAVE|URL)_(NEXA_)?SYS|nexa_sys\.[a-z<]|RESEND_WEBHOOK_SECRET|manejarWebhookResend|fel_sys_correo_entrega/i;   // nombres de variables/cabeceras/usuario de la credencial de sistema
async function importaciones(archivo: string, vistos = new Set<string>()): Promise<Set<string>> {
  if (vistos.has(archivo)) return vistos;
  let t = ""; try { t = await Deno.readTextFile(archivo); } catch { return vistos; }
  vistos.add(archivo);
  for (const m of t.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+\.ts)["']/g)) await importaciones(new URL(m[1], "file://" + archivo).pathname, vistos);
  return vistos;
}
async function archivos(dir: string, ext: RegExp, acc: string[] = []): Promise<string[]> {
  try { for await (const e of Deno.readDir(dir)) { const p = dir + "/" + e.name; if (e.isDirectory) { if (!/node_modules|\.git$/.test(e.name)) await archivos(p, ext, acc); } else if (ext.test(e.name)) acc.push(p); } } catch { /* no existe */ }
  return acc;
}
const o = { sanitizeOps: false, sanitizeResources: false };

Deno.test({ name: "P8 estático: la función de cara al usuario (grafo de importaciones completo) no nombra el secreto ni la conexión de nexa-sys, ni importa el manejador de sistema", ...o, fn: async () => {
  const grafo = new Set<string>(); for (const e of ["nube/funcion.ts", "nube/funcion_entrada.ts", "nube/pages/worker.ts", "servidor.ts"]) await importaciones(RAIZ + e, grafo);
  assert.ok(grafo.size > 15, `grafo de importaciones cargado (${grafo.size})`);
  const malos: string[] = []; for (const f of grafo) { const t = await Deno.readTextFile(f); if (PROHIBIDO.test(t)) malos.push(f.replace(RAIZ, "")); if (/\.\/(?:nube\/)?sistema\.ts/.test(t) && !/sistema\.ts$/.test(f)) malos.push(`${f.replace(RAIZ, "")} importa sistema.ts`); }
  assert.deepEqual(malos, [], "la función de usuarios no debe conocer la credencial de sistema");
  assert.ok(![...grafo].some((f) => /\/(src|nube)\/sistema\.ts$/.test(f)), "sistema.ts no forma parte de la función de usuarios");
}});

Deno.test({ name: "P8 estático: la web estática y los flujos de publicación del usuario no contienen el secreto de sistema; solo `ensayo-1e` y `fel-hospedado` (manuales, entorno protegido) usan la clave de nexa_sys (o la semilla de la que se deriva)", ...o, fn: async () => {
  const web = [...await archivos(RAIZ + "web", /\.(html|js|css|json|ts|webmanifest|txt)$/), ...await archivos(RAIZ + "nube/pages", /./)]; assert.ok(web.length > 0);
  for (const f of web) assert.ok(!PROHIBIDO.test(await Deno.readTextFile(f)), `web: ${f.replace(RAIZ, "")}`);
  const flujos = await archivos(REPO + ".github/workflows", /\.ya?ml$/); assert.ok(flujos.length >= 5, "flujos cargados");
  for (const f of flujos) { const t = await Deno.readTextFile(f), n = f.split("/").pop()!;
    if (n === "ensayo-1e.yml") { assert.match(t, /workflow_dispatch/); assert.ok(!/\n\s*(push|pull_request|schedule):/.test(t), "ensayo-1e solo se dispara a mano"); assert.match(t, /environment:\s*ensayo-1e/); continue; }
    // fel-hospedado.yml transporta la SEMILLA de la que se derivan las claves de nexa_sys (y nombra la credencial en el enmascarado): excepción CONSCIENTE con las mismas exigencias que ensayo-1e y alguna más.
    if (n === "fel-hospedado.yml") {
      assert.match(t, /workflow_dispatch/); const sinPush = t.replace(/\n  push:\n    paths: \['\.github\/workflows\/fel-hospedado\.yml'\]/, ""); assert.ok(!/\n\s*(push|pull_request|pull_request_target|schedule|workflow_run|repository_dispatch):/.test(sinPush), "fel-hospedado solo se dispara a mano (el único push admitido es el de su propio archivo, para registrarlo)"); assert.match(t, /if: github\.event_name == 'workflow_dispatch'/, "el trabajo se omite si el evento no es manual");
      assert.match(t, /environment:\s*fel-test/); assert.match(t, /github\.ref == 'refs\/heads\/fel-finalizacion-20261129'/, "rama fija"); assert.match(t, /permissions:\s*\n\s*contents: read/); assert.match(t, /concurrency:/);
      assert.ok(!/upload-artifact|actions\/cache|persist-credentials:\s*true/.test(t), "sin artefactos ni cachés (nada con secretos sale del ejecutor)");
      const secretos = [...t.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]); assert.ok(secretos.length > 0 && secretos.every((s) => s.startsWith("FEL_TEST_")), `solo secretos FEL_TEST_ (propios): ${secretos}`);
      assert.ok(!secretos.some((s) => /SYS|DEMO_|ENSAYO_/.test(s)), "ni la credencial de sistema directa ni los secretos de la demostración o del ensayo");
      // Digifact TEST y Cloudflare: apagados por defecto; sus VALORES solo llegan con la entrada explícita de la ejecución (apagado solo comunica PRESENCIA con «!= ''»); jamás a nexa-sys ni al navegador
      assert.match(t, /\n      digifact:\n(?:        [^\n]*\n)*?        default: apagado\n/, "digifact apagado por defecto"); assert.match(t, /\n      digifact_correo:\n(?:        [^\n]*\n)*?        default: apagado\n/, "el correo por Digifact apagado por defecto"); assert.match(t, /\n      con_pagina:\n(?:        [^\n]*\n)*?        default: "no"\n/, "la página apagada por defecto");
      for (const m of t.matchAll(/^\s*([A-Z0-9_]+):\s*\$\{\{([^\n]*?secrets\.(?:FEL_TEST_DIGIFACT_\w+|FEL_TEST_CF_\w+)[^\n]*?)\}\}/gm)) {
        if (m[1].startsWith("PRESENTE_")) assert.match(m[2], /^\s*secrets\.\w+ != ''\s*$/, `${m[1]}: solo presencia`); else assert.match(m[2], /inputs\.(digifact == 'habilitado'|fase == 'pagina')/, `${m[1]}: el valor solo llega con la entrada explícita`);
      }
      assert.ok(!/FEL_SYS|nexa-sys/.test(t.split("\n").filter((l) => /DIGIFACT|FEL_TEST_CF_/.test(l) && !l.trim().startsWith("#")).join("\n")), "Digifact y Cloudflare no se mezclan con la credencial de sistema");
      const pasos = t.split(/\n      - (?=name:|uses:)/).slice(1); assert.equal(pasos.filter((s) => /\$\{\{\s*secrets\./.test(s.replace(/^\s*#.*$/gm, ""))).length, 1, "los secretos se inyectan en UN solo paso (run)"); assert.equal((t.match(/\n  [a-z-]+:\n    name:/g) ?? []).length, 1, "un solo trabajo");
      assert.ok(!/echo[^\n]*\$\{\{\s*secrets|set -x/.test(t), "ningún paso imprime secretos");
      continue;
    }
    assert.ok(!/FEL_SYS_|NEXA_SYS|nexa-sys-secreto/i.test(t), `${n}: no transporta la credencial ni el secreto de sistema`); }
  const publicar = await Deno.readTextFile(REPO + ".github/workflows/publicar-nube.yml"); assert.ok(!/nexa-sys/i.test(publicar), "publicar-nube.yml no despliega ni configura nexa-sys: va por su propio flujo en W5");
}});

Deno.test({ name: "P8 interfaz de nexa-sys: solo POST /tick con secreto; todo lo demás se rechaza; sin configurar no responde; la respuesta son conteos y el error no filtra nada", ...o, fn: async () => {
  const SEC = "secreto-de-sistema-para-pruebas-0123456789"; let llamadas = 0;
  const conteo: ResultadoTick = { ordenesVencidas: 0, bolsonRevisado: 0, operacionesPendientes: 0, fallidasManuales: 0, consumosIncoherentes: 0, saldosInconsistentes: 0, monederosInconsistentes: 0 };
  const bd = { rpc: async (fn: string) => { llamadas++; assert.match(fn, /^fel_sys_/, "el tick solo llama funciones fel_sys_*"); return []; } } as unknown as BdDemo;
  const h = crearManejadorSistema({ sys: () => bd, secreto: SEC });
  const pet = (m: string, ruta: string, cab: Record<string, string> = {}) => h(new Request("http://x" + ruta, { method: m, headers: cab }));
  // ruta y método: solo POST /tick (y su forma anclada bajo el prefijo de la función)
  for (const [m, r] of [["GET", "/tick"], ["PUT", "/tick"], ["DELETE", "/tick"], ["OPTIONS", "/tick"], ["POST", "/"], ["POST", "/otra"], ["POST", "/x/tick"], ["POST", "/tick/x"], ["POST", "/tick/../admin"], ["POST", "/ticks"]] as const)
    assert.equal((await pet(m, r, { "x-nexa-sys-secreto": SEC })).status, 404, `${m} ${r}`);
  assert.equal(llamadas, 0, "ninguna ruta ajena tocó la base");
  // secreto: ausente, vacío, parcial, distinto, en la URL o en otra cabecera → 401 sin tocar la base
  for (const cab of [{} as Record<string, string>, { "x-nexa-sys-secreto": "" }, { "x-nexa-sys-secreto": SEC.slice(0, -1) }, { "x-nexa-sys-secreto": SEC + "x" }, { authorization: `Bearer ${SEC}` }, { "x-secreto": SEC }]) assert.equal((await pet("POST", "/tick", cab)).status, 401);
  assert.equal((await h(new Request(`http://x/tick?secreto=${SEC}`, { method: "POST" }))).status, 401, "el secreto en la URL no vale");
  assert.equal(llamadas, 0);
  const ok = await pet("POST", "/tick", { "x-nexa-sys-secreto": SEC }); assert.equal(ok.status, 200); const j = await ok.json(); assert.deepEqual(Object.keys(j).sort(), [...Object.keys(conteo), "salud"].sort(), "la respuesta son conteos y la salud"); assert.ok(Object.entries(j).every(([k, v]) => k === "salud" || typeof v === "number")); assert.deepEqual(Object.keys(j.salud).sort(), ["estado", "motivos"]); assert.equal(j.salud.estado, "ok");
  assert.equal((await pet("POST", "/nexa-sys/tick", { "x-nexa-sys-secreto": SEC })).status, 200); assert.equal((await pet("POST", "/functions/v1/nexa-sys/tick", { "x-nexa-sys-secreto": SEC })).status, 200);
  // sin configurar o con secreto corto: 503 (no se puede «adivinar» un secreto vacío)
  for (const s of [undefined, "", "corto-menos-de-24"]) { const x = await crearManejadorSistema({ sys: () => bd, secreto: s })(new Request("http://x/tick", { method: "POST", headers: { "x-nexa-sys-secreto": s ?? "" } })); assert.equal(x.status, 503); }
  // un fallo de la base no filtra la cadena de conexión ni el mensaje
  const roto = crearManejadorSistema({ sys: () => { throw new Error("postgres://nexa_sys.ref:CLAVE-SECRETA@host/postgres"); }, secreto: SEC });
  const e = await roto(new Request("http://x/tick", { method: "POST", headers: { "x-nexa-sys-secreto": SEC } })); assert.equal(e.status, 500); const t = await e.text(); assert.ok(!/CLAVE-SECRETA|postgres:|nexa_sys/.test(t), "el error no contiene detalles"); assert.deepEqual(JSON.parse(t), { codigo: "error" });
}});

Deno.test({ name: "P8 monitoreo y rotación: la salud sale de los conteos con motivos de lista cerrada; el secreto anterior solo vale durante la rotación y el secreto corto nunca", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const { evaluarSalud, MOTIVOS_SALUD } = await import("../src/sistema.ts"); const base = { ordenesVencidas: 0, bolsonRevisado: 0, operacionesPendientes: 0, fallidasManuales: 0, consumosIncoherentes: 0, saldosInconsistentes: 0, monederosInconsistentes: 0 };
  assert.deepEqual(evaluarSalud(base), { estado: "ok", motivos: [] });
  assert.deepEqual(evaluarSalud({ ...base, operacionesPendientes: 2 }), { estado: "atencion", motivos: ["operaciones_atascadas"] }); assert.deepEqual(evaluarSalud({ ...base, fallidasManuales: 1, ordenesVencidas: 3 }), { estado: "atencion", motivos: ["fallos_por_conciliar", "ordenes_vencidas"] });
  assert.deepEqual(evaluarSalud({ ...base, operacionesPendientes: 11 }), { estado: "critico", motivos: ["operaciones_muy_atascadas"] }); assert.deepEqual(evaluarSalud({ ...base, saldosInconsistentes: 1, consumosIncoherentes: 2, fallidasManuales: 1 }), { estado: "critico", motivos: ["integridad_de_saldos", "consumos_incoherentes", "fallos_por_conciliar"] });
  for (const m of evaluarSalud({ ...base, saldosInconsistentes: 1, monederosInconsistentes: 1, consumosIncoherentes: 1, operacionesPendientes: 50, fallidasManuales: 1, ordenesVencidas: 1 }).motivos) assert.ok((MOTIVOS_SALUD as readonly string[]).includes(m));
  const NUEVO = "secreto-NUEVO-de-sistema-0123456789-abc", VIEJO = "secreto-VIEJO-de-sistema-0123456789-abc"; const bd = { rpc: async () => [] } as unknown as BdDemo;
  const pet = (h: ReturnType<typeof crearManejadorSistema>, s: string) => h(new Request("http://x/tick", { method: "POST", headers: { "x-nexa-sys-secreto": s } }));
  const rot = crearManejadorSistema({ sys: () => bd, secreto: NUEVO, secretoAnterior: VIEJO }); assert.equal((await pet(rot, NUEVO)).status, 200); assert.equal((await pet(rot, VIEJO)).status, 200, "durante la rotación el anterior sigue valiendo"); assert.equal((await pet(rot, "otro-secreto-de-sistema-0123456789-x")).status, 401);
  const fin = crearManejadorSistema({ sys: () => bd, secreto: NUEVO }); assert.equal((await pet(fin, NUEVO)).status, 200); assert.equal((await pet(fin, VIEJO)).status, 401, "retirado el anterior, deja de valer");
  const corto = crearManejadorSistema({ sys: () => bd, secreto: NUEVO, secretoAnterior: "corto" }); assert.equal((await pet(corto, "corto")).status, 401, "un secreto anterior corto nunca se acepta"); assert.equal((await pet(corto, "")).status, 401);
}});
