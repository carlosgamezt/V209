// Construye SOLO la página de PRUEBAS hospedada (NO sube nada): la interfaz de NEXA FEL (el diseño autorizado, sin cambios) + el intermediario de Cloudflare Pages que reenvía /api/* a la función nexa-api.
// Salida: dist/hospedado/pagina. Es la misma construcción de la página que nube/construir.ts (que además arma la función de la demostración), sin nada de la demostración.
// Uso: deno run -A nube/construir_pagina_test.ts
import { fromFileUrl, join, relative, dirname } from "jsr:@std/path@1";
const AQUI = fromFileUrl(new URL("..", import.meta.url)), FEL = join(AQUI, ".."), P = join(FEL, "dist", "hospedado", "pagina");
const copiar = async (de: string, a: string) => { await Deno.mkdir(dirname(a), { recursive: true }); await Deno.copyFile(de, a); };
async function copiarDir(de: string, a: string, ok: (n: string) => boolean = () => true) {
  await Deno.mkdir(a, { recursive: true });
  for await (const e of Deno.readDir(de)) { if (!ok(e.name)) continue; if (e.isDirectory) await copiarDir(join(de, e.name), join(a, e.name), ok); else await copiar(join(de, e.name), join(a, e.name)); }
}
await Deno.remove(P, { recursive: true }).catch(() => {});
await copiarDir(join(AQUI, "web"), join(P, "web"));
for (const f of ["index.html", "manifest.webmanifest", "sw.js"]) await copiar(join(AQUI, "web", f), join(P, f));
for (const f of ["index.html", "manifest.webmanifest", "sw.js"]) await Deno.remove(join(P, "web", f)).catch(() => {});   // viven en la raíz (rutas del manifiesto y del service worker)
await copiarDir(join(FEL, "app", "css"), join(P, "app", "css")); await copiarDir(join(FEL, "app", "js"), join(P, "app", "js"), (n) => /^[A-Za-z0-9._-]+\.js$/.test(n) || !n.includes("."));
// Service worker coherente: huella de TODOS los archivos estáticos y su lista exacta (la caché del navegador guarda una construcción completa, nunca archivos de dos despliegues)
{
  const estaticos: string[] = [];
  async function listar(d: string) { for await (const e of Deno.readDir(d)) { const r = join(d, e.name); if (e.isDirectory) await listar(r); else { const rel = "/" + relative(P, r).split("\\").join("/"); if (/^\/(web\/(css|js|icons)\/[A-Za-z0-9._-]+|app\/(css|js)\/[A-Za-z0-9._-]+|manifest\.webmanifest|index\.html)$/.test(rel)) estaticos.push(rel); } } }
  await listar(P); estaticos.sort();
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", await (async () => { const partes: Uint8Array[] = []; for (const a of estaticos) { partes.push(new TextEncoder().encode(a + "\n")); partes.push(await Deno.readFile(join(P, a))); } const n = partes.reduce((s, p) => s + p.length, 0), t = new Uint8Array(n); let o = 0; for (const p of partes) { t.set(p, o); o += p.length; } return t; })()));
  const build = [...h].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
  const sw = await Deno.readTextFile(join(P, "sw.js")); if (!sw.includes('"__BUILD__"') || !sw.includes('["__ARCHIVOS__"]')) { console.error("sw.js sin marcadores de construcción"); Deno.exit(1); }
  await Deno.writeTextFile(join(P, "sw.js"), sw.replace('"__BUILD__"', JSON.stringify(build)).replace('["__ARCHIVOS__"]', JSON.stringify(estaticos)));
}
await copiar(join(AQUI, "nube", "pages", "_headers"), join(P, "_headers")); await copiar(join(AQUI, "nube", "pages", "robots.txt"), join(P, "robots.txt"));
await copiarDir(join(AQUI, "nube", "pages", "legal"), join(P, "legal"));   // política de privacidad y eliminación de datos (Meta las pide para publicar la app de WhatsApp); estáticas, sin scripts
const emp = await new Deno.Command(Deno.execPath(), { args: ["bundle", "--platform=browser", join(AQUI, "nube", "pages", "worker.ts"), "-o", join(P, "_worker.js")], stdout: "null", stderr: "piped" }).output();
if (!emp.success) { console.error(new TextDecoder().decode(emp.stderr)); Deno.exit(1); }
await Deno.writeTextFile(join(P, "_routes.json"), JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }, null, 2) + "\n");
// control: nada sensible en lo construido, el navegador no conoce ningún proveedor ni dirección de Supabase y la CSP no se ha ampliado
const malos: string[] = [];
async function revisar(d: string) { for await (const e of Deno.readDir(d)) { const r = join(d, e.name); if (e.isDirectory) { await revisar(r); continue; } if (!/\.(ts|js|json|html|toml|css|txt|webmanifest)$|^_headers$/.test(e.name)) continue; const t = await Deno.readTextFile(r);
  if (/(postgres(ql)?:\/\/[^\s'"`]+:[^\s'"`@]+@)|(eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})|(sb_secret_[A-Za-z0-9_-]{20,})|(service_role['"]?\s*[:=]\s*['"]ey)|DIGIFACT_TEST_(USERNAME|PASSWORD|NIT)|testnucgt\.digifact\.com/.test(t)) malos.push(relative(P, r));
  if (/\.supabase\.co/.test(t) && !r.endsWith("_worker.js")) malos.push(relative(P, r) + " (nombra Supabase)"); } }
await revisar(P);
const cab = await Deno.readTextFile(join(P, "_headers")); if (!/connect-src 'self';/.test(cab) || !/frame-ancestors 'none'/.test(cab)) malos.push("_headers (CSP alterada)");
if (malos.length) { console.error("La página construida contiene lo que no debe:", malos); Deno.exit(1); }
console.log(`Construido en ${P} (interfaz + intermediario; sin credenciales ni direcciones de Supabase en el navegador)`);
