/* v649 · Nexa abre directo en la última app usada (solo al abrir, con sesión guardada; #apps y la misma sesión no redirigen; «Salir» la olvida). */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../nexa'); let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'text/css' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const B = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch();
  const caso = async (pre, url, espera, msg) => { const ctx = await b.newContext(), p = await ctx.newPage(); await p.route(/supabase\.co|jsdelivr|fonts\./, r => r.abort());
    await p.goto(B + 'version.json').catch(() => { }); await p.evaluate(pre); await p.goto(url).catch(() => { }); await p.waitForTimeout(500);
    const u = new URL(p.url()).pathname; ok(u.endsWith(espera), `${msg} (${u})`); const r = { p, ctx }; return r };
  const conSes = () => { localStorage.setItem('sb-x-auth-token', '{}'); localStorage.setItem('nx_ultima', 'hotel.html') };
  let { p, ctx } = await caso(conSes, B, '/hotel.html', 'al abrir Nexa con sesión entra directo a Hotel');
  await p.goto(B).catch(() => { }); await p.waitForTimeout(400); ok(new URL(p.url()).pathname === '/', 'en la misma sesión, ir a Nexa ya no redirige'); await ctx.close();
  ({ ctx } = await caso(conSes, B + '#apps', '/', 'con #apps (botón ‹ NEXA) se queda en Apps')); await ctx.close();
  ({ ctx } = await caso(() => localStorage.setItem('nx_ultima', 'hotel.html'), B, '/', 'sin sesión guardada no redirige')); await ctx.close();
  ({ ctx } = await caso(() => { localStorage.setItem('sb-x-auth-token', '{}'); localStorage.setItem('nx_ultima', 'core.html') }, B, '/', 'solo apps permitidas (no CORE)')); await ctx.close();
  ({ ctx } = await caso(() => { conSesX(); function conSesX() { localStorage.setItem('sb-x-auth-token', '{}'); localStorage.setItem('nx_ultima', 'hotel.html'); localStorage.setItem('nx_salio', String(Date.now())) } }, B, '/', 'tras «Salir» olvida la última app'));
  ok(await ctx.pages()[0].evaluate(() => localStorage.getItem('nx_ultima') === null), 'y borra la marca'); await ctx.close();
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'ÚLTIMA APP OK'); process.exit(fallos ? 1 : 0);
})();
