// Construye dist-navegador/ (en fel/): la demostracion de NEXA FEL que corre ENTERA en el navegador (sin servidor, sin Supabase). NO sube nada.
//   node build.mjs [--salida=ruta]        (requiere `npm ci` en esta carpeta; lo hace tools/construir-demo-navegador.sh)
// Salida:  index.html (copia ADAPTADA de web/index.html: sin Google Fonts + puente), sw.js, manifest, _headers (CSP especifica), robots.txt,
//          web/ y app/ (interfaz sin cambios), navegador/ (puente + fuente autoalojada), assets/ (worker, postgres.wasm y postgres.data con huella en el nombre).
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url)), DEMO = path.join(AQUI, ".."), FEL = path.join(DEMO, "..");
const arg = process.argv.find((a) => a.startsWith("--salida="));
const SALIDA = arg ? path.resolve(arg.slice(9)) : path.join(FEL, "dist-navegador");
const leer = (p) => fs.readFileSync(p, "utf8"), huella = (b) => crypto.createHash("sha256").update(b).digest("hex").slice(0, 10);
const copiarDir = (de, a, ok = () => true) => { fs.mkdirSync(a, { recursive: true }); for (const e of fs.readdirSync(de, { withFileTypes: true })) { if (!ok(e.name)) continue; const s = path.join(de, e.name), d = path.join(a, e.name); if (e.isDirectory()) copiarDir(s, d, ok); else fs.copyFileSync(s, d); } };
fs.rmSync(SALIDA, { recursive: true, force: true }); fs.mkdirSync(path.join(SALIDA, "assets"), { recursive: true });

// ---- 1. SQL embebido (mismo orden que src/bd_memoria.ts)
const sqlDir = (d, re) => fs.readdirSync(d).filter((n) => re.test(n)).sort().map((n) => ({ nombre: n, sql: leer(path.join(d, n)) }));
const SQL = {
  shim: leer(path.join(FEL, "tools/shim_supabase.sql")),
  migraciones: sqlDir(path.join(FEL, "supabase/migrations"), /\.sql$/),
  correo: sqlDir(path.join(FEL, "docs/migracion-correo"), /^\d{14}_.+\.sql$/),
  propuestas: [...["M-Z9_idempotencia_solicitud.sql", "M-Z15_ambiente_obligatorio.sql", "M-V1_lecturas_de_sistema.sql", "M-X_correo_destinatarios_prueba.sql", "M-X2_correo_consentimiento_test.sql", "M-Z_logotipo_empresa.sql"].map((n) => ({ nombre: n, sql: leer(path.join(FEL, "docs/multiempresa/propuesta", n)) })),
    // propuesta 32 (almacen de anulaciones de Digifact TEST): solo para la anulacion SIMULADA de esta demostracion (en bd_memoria.ts solo con FEL_PROPUESTA_32); nunca se aplica a una base real desde aqui
    { nombre: "20261126000100_fel_digifact_anulaciones.sql", sql: leer(path.join(FEL, "docs/migracion-32/20261126000100_fel_digifact_anulaciones.sql")) },
    // solo de esta demostracion: el correo propio reconoce los documentos certificados por el servicio Digifact TEST simulado (ver el encabezado del archivo)
    { nombre: "demo_correo_test.sql", sql: leer(path.join(AQUI, "sql/demo_correo_test.sql")) }],
};
SQL.version = huella(JSON.stringify(SQL));
const nodeMods = path.join(AQUI, "node_modules");
const plugin = {
  name: "demo-navegador",
  setup(b) {
    b.onResolve({ filter: /^virtual:sql-embebido$/ }, () => ({ path: "sql-embebido", namespace: "virtual" }));
    b.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: "export default " + JSON.stringify(SQL), loader: "js" }));
    b.onResolve({ filter: /^npm:@electric-sql\/pglite@/ }, () => ({ path: path.join(nodeMods, "@electric-sql/pglite/dist/index.js") }));
    b.onResolve({ filter: /^npm:postgres@/ }, () => ({ path: path.join(AQUI, "shims/postgres.js") }));
    b.onResolve({ filter: /^node:(async_hooks|url)$/ }, (a) => ({ path: path.join(AQUI, `shims/${a.path.slice(5) === "async_hooks" ? "async_hooks" : "url"}.js`) }));
    b.onResolve({ filter: /^node:/ }, (a) => ({ errors: [{ text: `modulo ${a.path} sin reemplazo para el navegador: el codigo de la API no debe necesitarlo` }] }));
    b.onResolve({ filter: /^@electric-sql\/pglite$/ }, () => ({ path: path.join(nodeMods, "@electric-sql/pglite/dist/index.js") }));
  },
};

// ---- 2. worker (ESM, minificado)
const r = await build({
  entryPoints: [path.join(AQUI, "worker.ts")], bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true, legalComments: "none", write: false, metafile: true, logLevel: "warning",
  inject: [path.join(AQUI, "shims/buffer.js")], plugins: [plugin], nodePaths: [nodeMods], conditions: ["browser", "import"], mainFields: ["browser", "module", "main"],
  define: { "process.env.NODE_ENV": '"production"' },
});
const jsWorker = r.outputFiles[0].contents, nWorker = `worker-${huella(jsWorker)}.js`;
fs.writeFileSync(path.join(SALIDA, "assets", nWorker), jsWorker);

// ---- 3. motor de base de datos (PGlite 0.2.17: postgres.wasm + postgres.data), con huella en el nombre (cache inmutable)
const PG = path.join(nodeMods, "@electric-sql/pglite/dist");
const wasm = fs.readFileSync(path.join(PG, "postgres.wasm")), data = fs.readFileSync(path.join(PG, "postgres.data"));
const nWasm = `postgres-${huella(wasm)}.wasm`, nData = `postgres-${huella(data)}.data`;
fs.writeFileSync(path.join(SALIDA, "assets", nWasm), wasm); fs.writeFileSync(path.join(SALIDA, "assets", nData), data);

// ---- 4. interfaz SIN CAMBIOS (mismo reparto de rutas que nube/construir.ts) + fuente autoalojada
copiarDir(path.join(DEMO, "web", "css"), path.join(SALIDA, "web/css")); copiarDir(path.join(DEMO, "web", "js"), path.join(SALIDA, "web/js")); copiarDir(path.join(DEMO, "web", "icons"), path.join(SALIDA, "web/icons"));
copiarDir(path.join(DEMO, "web", "fonts"), path.join(SALIDA, "web/fonts"));   // Inter Variable (archivo propio de la interfaz Apple Signature V3)
copiarDir(path.join(FEL, "app/css"), path.join(SALIDA, "app/css")); copiarDir(path.join(FEL, "app/js"), path.join(SALIDA, "app/js"), (n) => /^[A-Za-z0-9._-]+\.js$/.test(n) || !n.includes("."));
fs.copyFileSync(path.join(DEMO, "web/manifest.webmanifest"), path.join(SALIDA, "manifest.webmanifest"));
copiarDir(path.join(AQUI, "fuentes"), path.join(SALIDA, "navegador/fuentes"));

// ---- 4b. correo.js: UNICA diferencia funcional respecto a web/ (en la COPIA del dist; el original no se toca). Si Digifact ya envio la factura al certificarla y la empresa usa «ambos», el servidor responde 409 «confirmacion_ambos»
//          («usa Reenviar y confirma escribiendo REENVIAR»). El original solo muestra ese texto; aqui se abre directamente el cuadro de REENVIAR con la direccion escrita (misma confirmacion, mismo servidor).
{ const f = path.join(SALIDA, "web/js/correo.js"); let c = leer(f);
  const A = '} catch (e) { mostrarError(e); aviso.textContent = ""; }\n      finally { ocupado = false; try { envios = (await api.correos(doc.id)).envios; } catch { /* se conserva el historial anterior */ } pintar(); }';
  const B = '} catch (e) { if (e && e.codigo === "confirmacion_ambos" && !extra.reenvio) pedirReenvio = true; else mostrarError(e); aviso.textContent = ""; }\n      finally { ocupado = false; try { envios = (await api.correos(doc.id)).envios; } catch { /* se conserva el historial anterior */ } pintar(); if (pedirReenvio) reenviar(); }';
  const C = 'if (ocupado) return; ocupado = true; refrescar(); mostrarError(""); aviso.textContent = "Enviando…";';
  if (!c.includes(A) || !c.includes(C)) throw new Error("web/js/correo.js cambio de forma: revisa la adaptacion de build.mjs (4b)");
  fs.writeFileSync(f, c.replace(A, B).replace(C, "let pedirReenvio = false; " + C)); }

// ---- 4c. main.js: aviso de ambiente (en la COPIA del dist; el original no se toca). Aqui el «Digifact TEST» es SIMULADO dentro del navegador: el aviso NO debe decir que esta conectado a Digifact TEST. Se conserva el rotulo «SIMULADO - SIN VALOR FISCAL».
{ const f = path.join(SALIDA, "web/js/main.js"); const c = leer(f), A = "dgP.then((dg) => { if (dg?.habilitado) {";
  if (c.split(A).length !== 2) throw new Error("web/js/main.js cambio de forma: revisa la adaptacion de build.mjs (4c)");
  fs.writeFileSync(f, c.replace(A, "dgP.then((dg) => { if (false && dg?.habilitado) {")); }

// ---- 5. puente (con las URL de los assets) y service worker
const cfg = { worker: `/assets/${nWorker}`, wasm: `/assets/${nWasm}`, data: `/assets/${nData}`, version: SQL.version };
fs.writeFileSync(path.join(SALIDA, "navegador/puente.js"), leer(path.join(AQUI, "puente.js")).replace("/*CFG*/ {}", JSON.stringify(cfg)));
const grandes = [cfg.worker, cfg.wasm, cfg.data];
fs.writeFileSync(path.join(SALIDA, "sw.js"), leer(path.join(AQUI, "sw.js")).replace("__VERSION__", huella(JSON.stringify([cfg, fs.readFileSync(path.join(SALIDA, "navegador/puente.js"))]))).replace("__GRANDES__", JSON.stringify(grandes)));

// ---- 6. index.html: copia ADAPTADA (el original no se toca): sin Google Fonts, con la fuente propia y el puente antes de los modulos
let html = leer(path.join(DEMO, "web/index.html"));
const antes = html;
html = html.replace(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com"><link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>\n?/, "")
  .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/[^"]*">\n?/, '<link rel="stylesheet" href="/navegador/fuentes/fuentes.css">\n')
  .replace('<meta name="robots" content="noindex">', '<meta name="robots" content="noindex, nofollow, noarchive">\n<script src="/navegador/puente.js"></script>');
if (html === antes || /fonts\.(googleapis|gstatic)/.test(html) || !html.includes("/navegador/puente.js")) throw new Error("web/index.html cambio de forma: revisa la adaptacion en build.mjs");
fs.writeFileSync(path.join(SALIDA, "index.html"), html);

// ---- 7. cabeceras (CSP especifica de esta variante) y robots
fs.copyFileSync(path.join(AQUI, "_headers"), path.join(SALIDA, "_headers"));
fs.writeFileSync(path.join(SALIDA, "robots.txt"), "User-agent: *\nDisallow: /\n");

// ---- 8. controles: tamanos, secretos y referencias externas
const todos = []; (function ver(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? ver(p) : todos.push(p); } })(SALIDA);
const MiB = 1024 * 1024; let total = 0, mayor = ["", 0], fallos = [];
for (const f of todos) { const s = fs.statSync(f).size; total += s; if (s > mayor[1]) mayor = [path.relative(SALIDA, f), s]; if (s >= 25 * MiB) fallos.push(`${path.relative(SALIDA, f)} supera 25 MiB`); }
if (todos.length > 20000) fallos.push("mas de 20000 archivos");
const SECRETO = /(postgres(ql)?:\/\/[^\s'"`]+:[^\s'"`@]+@)|(eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})|(sb_secret_[A-Za-z0-9_-]{20,})|(service_role['"]?\s*[:=]\s*['"]ey)|(re_[A-Za-z0-9]{24,})|(-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
const externas = new Set();
for (const f of todos) {
  if (!/\.(js|html|css|json|webmanifest|txt|sql)$|_headers$/.test(f)) continue; const t = leer(f), rel = path.relative(SALIDA, f);
  if (SECRETO.test(t)) fallos.push(`posible secreto en ${rel}`);
  if (/\.(html|css|webmanifest)$/.test(f)) for (const m of t.matchAll(/(?:src|href|url\()\s*=?\s*["']?(https?:\/\/[^"')\s]+)/g)) externas.add(`${rel}: ${m[1]}`);
}
if (externas.size) fallos.push("referencias externas en HTML/CSS: " + [...externas].join(" | "));
if (fallos.length) { console.error("CONTROLES FALLIDOS:\n - " + fallos.join("\n - ")); process.exit(1); }
const kb = (n) => (n / 1024).toFixed(0) + " KiB";
console.log(`  dist-navegador listo: ${SALIDA}\n   archivos: ${todos.length} · total ${(total / MiB).toFixed(1)} MiB · mayor: ${mayor[0]} (${(mayor[1] / MiB).toFixed(2)} MiB; limite de Pages 25 MiB)\n   worker ${kb(jsWorker.length)} · postgres.wasm ${kb(wasm.length)} · postgres.data ${kb(data.length)} · version esquema ${SQL.version}\n   controles: sin secretos, sin referencias externas en HTML/CSS`);
