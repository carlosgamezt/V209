// Construye lo que se sube al proyecto de PRUEBAS hospedado: DOS funciones de Supabase separadas (NO sube nada; solo escribe archivos en dist/hospedado):
//   nexa-api  ← nube/funcion_entrada.ts  (función de personas: JWT de la persona, sin credencial de sistema)
//   nexa-sys  ← nube/sistema.ts          (función interna: tick, protocolo del agente, delegación fiscal, invitaciones, webhook, CORE)
// Cada una con SOLO el código de su grafo de importaciones (la guarda estática de tests/secreto_sistema_test.ts exige que el de nexa-api no nombre la credencial de sistema; aquí se vuelve a comprobar sobre lo construido).
// Uso: deno run -A nube/construir_hospedado.ts      Salida: dist/hospedado/supabase/{config.toml,functions/nexa-api,functions/nexa-sys}
import { fromFileUrl, join, relative, dirname } from "jsr:@std/path@1";
const AQUI = fromFileUrl(new URL("..", import.meta.url)), FEL = join(AQUI, ".."), SALIDA = join(FEL, "dist", "hospedado", "supabase");
const copiar = async (de: string, a: string) => { await Deno.mkdir(dirname(a), { recursive: true }); await Deno.copyFile(de, a); };
await Deno.remove(join(FEL, "dist", "hospedado"), { recursive: true }).catch(() => {});
// la función interna NO lee ni nombra las credenciales de Digifact (viven solo en nexa-api; Supabase las guarda por proyecto, así que la separación es de CÓDIGO y la vigila este control)
const PROHIBIDO_EN_SYS = /DIGIFACT_(TEST|PROD)_(USERNAME|PASSWORD|NIT)|FEL_DIGIFACT_(TEST|PROD)_(EMISOR|HUELLA)|FEL_WHATSAPP_TOKEN/;   // el token de WhatsApp solo vive en nexa-api
const PROHIBIDO_EN_API = /FEL_SYS_(BD_URL|SECRETO)|x-nexa-sys-secreto|RESEND_WEBHOOK_SECRET|manejarWebhookResend|FEL_WHATSAPP_APP_SECRET|manejarWebhookMeta/;   // el webhook de WhatsApp solo vive en nexa-sys
async function construir(nombre: string, entrada: string, indice: (ruta: string) => string): Promise<string[]> {
  const info = JSON.parse(new TextDecoder().decode((await new Deno.Command(Deno.execPath(), { args: ["info", "--json", join(AQUI, entrada)], stdout: "piped", stderr: "null" }).output()).stdout));
  const locales: string[] = info.modules.map((m: { specifier: string }) => m.specifier).filter((s: string) => s.startsWith("file://")).map((s: string) => fromFileUrl(s));
  const codigo = join(SALIDA, "functions", nombre, "codigo");
  for (const f of locales) { const rel = relative(FEL, f); if (rel.startsWith("..")) throw new Error(`módulo fuera del proyecto: ${f}`); await copiar(f, join(codigo, rel)); }
  await Deno.writeTextFile(join(SALIDA, "functions", nombre, "index.ts"), indice(`./codigo/${relative(FEL, join(AQUI, entrada))}`));
  return locales;
}
const api = await construir("nexa-api", "nube/funcion_entrada.ts", (r) => `// Generado por nube/construir_hospedado.ts. Función de personas (sin credencial de sistema).\nimport "${r}";\n`);
const sys = await construir("nexa-sys", "nube/sistema.ts", (r) => `// Generado por nube/construir_hospedado.ts. Función interna de sistema.\nimport { manejador } from "${r}";\nDeno.serve(manejador);\n`);
await Deno.writeTextFile(join(SALIDA, "config.toml"), `# Generado por nube/construir_hospedado.ts\nproject_id = "nexa-fel-test"\n\n[functions.nexa-api]\nverify_jwt = false   # la protege el secreto del intermediario de Cloudflare (x-nexa-proxy) y verifica el JWT de la persona en el servidor\n\n[functions.nexa-sys]\nverify_jwt = false   # /tick exige el secreto de sistema; el protocolo del agente, la firma Ed25519; la delegación, el JWT de la persona; el webhook de Resend, su firma\n`);
// control: la función de personas no contiene nada de la credencial de sistema; nada sensible en lo construido
const malos: string[] = [];
async function revisar(d: string, esApi: boolean) { for await (const e of Deno.readDir(d)) { const r = join(d, e.name); if (e.isDirectory) { await revisar(r, esApi); continue; } if (!/\.(ts|js|json|toml)$/.test(e.name)) continue; const t = await Deno.readTextFile(r); if (esApi && PROHIBIDO_EN_API.test(t)) malos.push(relative(SALIDA, r)); if (!esApi && PROHIBIDO_EN_SYS.test(t)) malos.push(relative(SALIDA, r) + " (nexa-sys nombra credenciales de Digifact)"); if (/-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./.test(t)) malos.push(relative(SALIDA, r) + " (posible secreto)"); } }
await revisar(join(SALIDA, "functions", "nexa-api"), true); await revisar(join(SALIDA, "functions", "nexa-sys"), false);
if (malos.length) { console.error("La construcción contiene lo que no debe:", malos); Deno.exit(1); }
console.log(`Construido en ${SALIDA}\n · nexa-api (${api.length} módulos) sin credencial de sistema\n · nexa-sys (${sys.length} módulos)`);
