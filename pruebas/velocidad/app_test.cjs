/* Prueba de nexa/velocidad.html con un servidor simulado (datos de EJEMPLO, no reales). Capturas en OUT. */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),OUT=process.env.OUT||'/tmp/velocidad';fs.mkdirSync(OUT,{recursive:true});let fallos=0;const ok=(c,m)=>{console.log((c?'OK    ':'FALLO ')+m);if(!c)fallos++};
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);const f=path.join(ROOT,p);if(!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':p.endsWith('.js')?'text/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':p.endsWith('.json')?'application/json':'font/woff2'});r.end(fs.readFileSync(f))});
/* datos de ejemplo: histograma según una mediana aproximada */
function H(med,n){const E=[0,250,500,750,1000,1500,2000,3000,5000,8000,15000,30000],h=E.slice(1).map(()=>0);let s=7;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
 for(let i=0;i<n;i++){const v=med*Math.exp((rnd()+rnd()+rnd()-1.5)*0.9);let k=E.findIndex((e,j)=>j>0&&v<e)-1;if(k<0)k=h.length-1;h[k]++}return h}
function filas(){const F=[],hoy=new Date(),R=[['carlos','admin','',''  ,'p','wifi',1,0.6],['sup2','supervisor','2','','c','4g',0,2.4],['com2','comodin','2','','c','4g',0,2.2],['inv1','inventarios','1','','p','wifi',0,1.9],
 ['suc214','sucursal','2','HUEHUETENANGO 214','c','3g',0,3.6],['suc118','sucursal','3','COBÁN 118','c','4g',0,3.0],['suc031','sucursal','1','ZONA 1 031','p','wifi',0,1.6]];
 for(let d=1;d<=6;d++){const dia=new Date(hoy-d*864e5).toISOString().slice(0,10);R.forEach(([u,rol,reg,suc,dp,red,ca,ab])=>{const m={},k=(p)=>p+'|'+dp+'|'+red+'|'+ca;
  m[k('abrir')]=H(ab*1000,3);m[k('dash')]=H(250,8);m[k('plans')]=H(320,6);m[k('plan')]=H(ab*350,10);
  if(['admin','supervisor'].includes(rol)){m[k('review')]=H(ab*250,5);m[k('aprobar')]=H(800,6);m[k('hist')]=H(ab*450,2)}
  if(['sucursal','inventarios'].includes(rol))m[k('enviar')]=H(ab*900,2);if(rol==='sucursal')m[k('aus')]=H(ab*400,1);
  F.push({dia,usuario:u,rol,region:reg||null,sucursal:suc||null,version:d<3?'v735':'v733',datos:{v:'v735',m}})})}return F}
const MOCK=modo=>`window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'x'}}})},schema:()=>({rpc:async(n,a)=>{window.__rpc=(window.__rpc||[]).concat([[n,a]]);
 if(${JSON.stringify(modo)}==='prohibido')return {data:null,error:{message:'PA_VEL_SOLO_CREADOR',code:'42501'}};if(${JSON.stringify(modo)}==='vacio')return {data:{activo:true,dias:7,filas:[]},error:null};
 if(n==='pa_velocidad_activar')return {data:{ok:true,activo:a.p_activo},error:null};return {data:{activo:true,dias:a.p_dias,filas:${JSON.stringify(filas())}},error:null}}})})};`;
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 for(const [n,w,h,tema,modo] of [['pc',1440,900,'claro','datos'],['celular',390,844,'claro','datos'],['celular-oscuro',390,844,'oscuro','datos'],['vacio',390,844,'claro','vacio'],['prohibido',390,844,'claro','prohibido']]){
  const ctx=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:2,isMobile:w<500,hasTouch:w<500});const p=await ctx.newPage(),errs=[];p.on('pageerror',e=>errs.push(String(e)));
  await p.addInitScript(t=>{try{localStorage.setItem('nexa_tema',t)}catch(_){}},tema);
  await p.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));
  await p.route(/\/supabase\.js/,r=>r.fulfill({contentType:'text/javascript',body:MOCK(modo)}));
  await p.route(/version\.json/,r=>r.fulfill({contentType:'application/json',body:'{"v":"v735"}'}));
  await p.goto(`http://127.0.0.1:${port}/velocidad.html`);await p.waitForTimeout(700);const tx=await p.evaluate(()=>document.body.innerText);
  if(modo==='datos'){ok(/Por pantalla y rol/.test(tx)&&/Sucursal/.test(tx)&&/Abrir la app/.test(tx),n+': muestra la tabla por pantalla y rol');ok(/HUEHUETENANGO 214/.test(tx),n+': lista dónde esperan más');
   if(n==='pc'){await p.click('.seg[data-g="dias"] button[data-v="30"]');await p.waitForTimeout(200);ok((await p.evaluate(()=>window.__rpc.slice(-1)[0][1].p_dias))===30,'cambiar a 30 días vuelve a pedir con 30');
    await p.click('.seg[data-g="disp"] button[data-v="c"]');await p.waitForTimeout(200);ok(!(await p.evaluate(()=>document.body.innerText)).includes('ZONA 1 031'),'filtro Celular quita la sucursal que usa PC');
    await p.click('.seg[data-g="disp"] button[data-v=""]');const nr=await p.evaluate(()=>window.__rpc.length);ok(nr===2,'los filtros de equipo no hacen consultas ('+nr+' en total)');
    await p.click('[data-a="apagar"]');await p.waitForTimeout(200);ok((await p.evaluate(()=>window.__rpc.find(x=>x[0]==='pa_velocidad_activar')))[1].p_activo===false,'botón Apagar llama al servidor')}}
  if(modo==='vacio')ok(/Aún no hay mediciones/.test(tx),'sin datos: explica que llegan mañana');
  if(modo==='prohibido')ok(/Sin acceso/.test(tx),'quien no es el creador ve «Sin acceso»');
  ok(errs.length===0,n+': sin errores de JavaScript '+errs.join(' | '));
  if(modo==='datos'){await p.goto(`http://127.0.0.1:${port}/velocidad.html`);await p.waitForTimeout(700)}
  await p.screenshot({path:`${OUT}/${n}.png`,fullPage:true});await ctx.close()}
 await b.close();srv.close();console.log(fallos?`${fallos} FALLOS`:'TODO OK');process.exit(fallos?1:0)})();
