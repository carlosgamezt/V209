/* v584 · Botón ATRÁS en Hotel, Gastos y Panel CORE (navegador real, servidores simulados; nunca toca producción).
   Hotel: cierra la ventana, vuelve a la pantalla/pestaña anterior, luego Inicio y al final regresa a Apps (si vino de Apps) o sale.
   Gastos: cierra la hoja, vuelve a Inicio y luego a Apps. Uso: node pruebas/apps/atras_hotel_gastos.cjs */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),MOCK=fs.readFileSync(path.join(__dirname,'../hotel/interfaz/mock_sb.js'),'utf8');
let fallos=0;const ok=(c,m)=>{if(!c){fallos++;console.log('FALLO '+m)}else console.log('OK    '+m)};
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';if(p==='/blank.html'){r.writeHead(200,{'content-type':'text/html'});return r.end('<p>antes</p>')}const f=path.join(ROOT,p);if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':p.endsWith('.js')?'text/javascript':'application/octet-stream'});fs.createReadStream(f).pipe(r)});
const GFALSO=`window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:'u-creador'}}}})},schema:()=>({rpc:async(fn)=>fn==='gastos_listar'?{data:{ahora:new Date().toISOString(),movimientos:[]},error:null}:{data:null,error:{message:'?'}}})})};`;
const vp=m=>m?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'}:{viewport:{width:1280,height:900},serviceWorkers:'block'};
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch(),U=`http://127.0.0.1:${port}`;
 for(const movil of [true,false]){const D=movil?'celular':'PC';
  for(const desdeApps of [true,false]){
   /* ---- Hotel ---- */
   let ctx=await b.newContext(vp(movil)),p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(String(e)));
   await p.route('**/config.js',r=>r.fulfill({contentType:'text/javascript',body:MOCK}));await p.route('**/supabase.js',r=>r.fulfill({contentType:'text/javascript',body:''}));await p.route(/fonts\.|jsdelivr/,r=>r.abort());
   await p.addInitScript(m=>{window.__MOCK=m},{});await p.route(/index\.html|\/$/,r=>r.fulfill({contentType:'text/html',body:'<p id=nx>nexa</p>'}));
   await p.goto(U+'/blank.html');if(desdeApps)await p.evaluate(()=>sessionStorage.setItem('nx_desde_apps','1'));
   await p.goto(U+'/hotel.html');await p.waitForFunction(()=>typeof ir==='function'&&typeof S!=='undefined'&&S.me&&S.me.empresas&&S.hotel);await p.waitForTimeout(400);
   const t=()=>p.keyboard.press('Shift'),bk=async()=>{await p.evaluate(()=>history.back());await p.waitForTimeout(450)},v=()=>p.evaluate(()=>S.vista+(S.tab[S.vista]?'/'+S.tab[S.vista]:''));
   await p.evaluate(()=>{S.rol='administrador';ir('inicio')});await t();await p.evaluate(()=>ir('caja'));await t();await p.evaluate(()=>ir('reportes'));await t();
   await p.evaluate(()=>ACT.mas&&ACT.mas());await t();
   if(await p.evaluate(()=>dlg.open)){await bk();ok(await p.evaluate(()=>!dlg.open)&&await v()==='reportes',D+': Hotel · ATRÁS cierra la ventana abierta y se queda en la pantalla')}
   await t();await bk();ok((await v()).startsWith('caja'),D+': Hotel · ATRÁS vuelve a la pantalla anterior (Caja), '+await v());
   await t();await bk();ok(await v()==='inicio',D+': Hotel · ATRÁS vuelve a Inicio');
   await t();await bk();await p.waitForTimeout(500);const url=p.url();
   ok(desdeApps?/#apps$/.test(url):/blank\.html/.test(url),D+': Hotel · en Inicio, ATRÁS '+(desdeApps?'regresa a Apps':'sale a la página anterior')+' ('+url.replace(U,'')+')');
   ok(errs.length===0,D+': Hotel · sin errores '+errs.join(' | '));await ctx.close();
   /* ---- Gastos ---- */
   ctx=await b.newContext(vp(movil));p=await ctx.newPage();const e2=[];p.on('pageerror',e=>e2.push(String(e)));
   await p.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));await p.route(/supabase\.js/,r=>r.fulfill({contentType:'text/javascript',body:GFALSO}));await p.route(/fonts\.|jsdelivr/,r=>r.abort());
   await p.route(/index\.html|\/$/,r=>r.fulfill({contentType:'text/html',body:'<p id=nx>nexa</p>'}));
   await p.goto(U+'/blank.html');if(desdeApps)await p.evaluate(()=>sessionStorage.setItem('nx_desde_apps','1'));
   await p.goto(U+'/gastos.html');await p.waitForFunction(()=>typeof ir==='function'&&document.querySelector('#app header'));await p.waitForTimeout(300);
   const t2=()=>p.keyboard.press('Shift'),vg=()=>p.evaluate(()=>vista);
   await t2();await p.evaluate(()=>ir('movs'));await t2();await p.evaluate(()=>abrir('gasto'));await t2();
   await bk();ok(await p.evaluate(()=>!document.querySelector('#velo').classList.contains('on'))&&await vg()==='movs',D+': Gastos · ATRÁS cierra la hoja');
   await t2();await bk();ok(await vg()==='inicio',D+': Gastos · ATRÁS vuelve a Inicio');
   await t2();await bk();await p.waitForTimeout(500);const u2=p.url();ok(desdeApps?/#apps$/.test(u2):/blank\.html/.test(u2),D+': Gastos · en Inicio, ATRÁS '+(desdeApps?'regresa a Apps':'sale')+' ('+u2.replace(U,'')+')');
   ok(e2.length===0,D+': Gastos · sin errores '+e2.join(' | '));await ctx.close()}
 }
 await b.close();srv.close();console.log(fallos?`${fallos} FALLOS`:'TODO OK');process.exit(fallos?1:0)})();
