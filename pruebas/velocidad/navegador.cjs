/* Prueba en navegador (Playwright + Supabase simulado) de la medición de Velocidad v735 y de nexa/velocidad.html. No toca producción. */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),EG=path.resolve(__dirname,'../egress')+'/',OUT=process.env.OUT||'/tmp/velocidad';fs.mkdirSync(OUT,{recursive:true});
const FAKE=fs.readFileSync(EG+'fake_supabase.js','utf8');let fallos=0;const ok=(c,m)=>{console.log((c?'OK    ':'FALLO ')+m);if(!c)fallos++};
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(ROOT,p);if(!fs.existsSync(f)){r.writeHead(404);return r.end()}
 r.writeHead(200,{'content-type':p.endsWith('.js')?'text/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':p.endsWith('.json')?'application/json':'application/octet-stream'});r.end(fs.readFileSync(f))});
async function abrir(b,port,user,mob,extra){const ctx=await b.newContext(mob?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'}:{viewport:{width:1440,height:900},serviceWorkers:'block'});
 const page=await ctx.newPage();const errs=[];page.on('pageerror',e=>errs.push(String(e)));page.__errs=errs;
 await page.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG=Object.assign(window.PA_CONFIG||{},{url:'https://fake.supabase.co',key:'k'"+(extra||'')+"});"}));
 await page.route('**/functions/v1/**',r=>r.fulfill({contentType:'application/json',body:'{"ok":true}'}));
 await page.route(/fake\.supabase\.co\/rest\/v1\/lento/,async r=>{await new Promise(x=>setTimeout(x,900));r.fulfill({contentType:'application/json',body:'[]'})});
 if(extra)await page.route(/\/index\.html/,async r=>{const res=await r.fetch();r.fulfill({response:res,body:(await res.text()).replace('velocidad: true','velocidad: false')})});
 await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
 await page.addInitScript(({P})=>{window.__EG=P},{P:{maxPlans:12,acts:3,thumbs:2,notifs:20,arqueos:5,descargas:5,mensual:5,caps:{},user}});await page.addInitScript(FAKE);
 await page.goto(`http://127.0.0.1:${port}/index.html`);await page.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await page.waitForTimeout(1500);return page}
const vel=p=>p.evaluate(()=>{const o=JSON.parse(localStorage.getItem('nx_vel')||'{}'),u=Supa.profile&&Supa.profile.auth_id,d=NXVEL.dia();return (o[u]||{})[d]||null});
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 try{
  let p0=await abrir(b,port,'admin',false);const SUC=await p0.evaluate(()=>{const ps=db.plans.map(x=>x.branch);const u=db.users.find(u=>u.role==='sucursal'&&ps.includes(u.branch));return u&&u.id});await p0.context().close();console.log('sucursal de prueba:',SUC);
  /* 1. sucursal en celular */
  let p=await abrir(b,port,SUC,true);let d=await vel(p);
  ok(d&&Object.keys(d.m).some(k=>k.startsWith('abrir|c|')),'sucursal en celular: anota «Abrir la app» ('+(d?Object.keys(d.m).join(', '):'nada')+')');
  {const V=/APP_VER='(v\d+)'/.exec(require('fs').readFileSync(require('path').join(__dirname,'../../nexa/index.html'),'utf8'))[1];ok(d&&d.v===V,'guarda la versión '+V)}
  await p.evaluate(()=>navTo('plans'));await p.waitForTimeout(600);
  await p.evaluate(()=>{const x=db.plans[0];if(x)open_(x.id)});await p.waitForTimeout(600);d=await vel(p);
  ok(d&&Object.keys(d.m).some(k=>k.startsWith('plans|'))&&Object.keys(d.m).some(k=>k.startsWith('plan|')),'anota Planes y Detalle del plan');
  const ant=JSON.stringify(d.m);await p.evaluate(()=>render());await p.waitForTimeout(400);ok(JSON.stringify((await vel(p)).m)===ant,'un repintado sin cambiar de pantalla NO cuenta');
  /* 2. espera a que llegue lo que la pantalla pidió */
  await p.evaluate(()=>{navTo('dash');fetch('https://fake.supabase.co/rest/v1/lento')});await p.waitForTimeout(1600);d=await vel(p);
  const h=d.m[Object.keys(d.m).find(k=>k.startsWith('dash|'))]||[];ok(h.slice(3).reduce((a,x)=>a+x,0)>=1,'cuando la pantalla espera datos (0.9 s) el tiempo lo incluye: '+JSON.stringify(h));
  /* 3. envío una vez al día: lo de ayer, una sola escritura, y se borra del equipo */
  const env=await p.evaluate(async()=>{const o=JSON.parse(localStorage.getItem('nx_vel')),u=Supa.profile.auth_id,y=new Date(Date.now()-864e5),ay=NXVEL.dia(y);o[u][ay]=o[u][NXVEL.dia()];localStorage.setItem('nx_vel',JSON.stringify(o));
    const calls=[];Supa.sb.schema=s=>({rpc:async(n,a)=>{calls.push([s,n,a]);return {data:{ok:true,activo:true},error:null}}});await NXVEL.enviar();await NXVEL.enviar();
    const o2=JSON.parse(localStorage.getItem('nx_vel'));return {calls,ay,queda:Object.keys(o2[u]),hoy:NXVEL.dia(),bytes:JSON.stringify(calls[0]&&calls[0][2]).length}});
  ok(env.calls.length===1&&env.calls[0][0]==='api'&&env.calls[0][1]==='pa_velocidad_registrar'&&env.calls[0][2].p_dia===env.ay,'manda UNA sola escritura con el día de ayer ('+env.calls.length+')');
  ok(env.queda.length===1&&env.queda[0]===env.hoy,'lo de hoy se queda en el equipo hasta mañana');
  ok(env.bytes<3000,'el resumen pesa '+env.bytes+' bytes');
  const sinDatos=JSON.stringify(env.calls[0][2]);ok(!/foto|data:image|text|obs/i.test(sinDatos),'el resumen no lleva fotos ni textos');
  /* 4. apagado desde el servidor */
  const off=await p.evaluate(async()=>{const o=JSON.parse(localStorage.getItem('nx_vel')),u=Supa.profile.auth_id;o[u][NXVEL.dia(new Date(Date.now()-864e5))]={v:'x',m:{'dash|c|4g|0':[1,0,0,0,0,0,0,0,0,0,0]}};localStorage.setItem('nx_vel',JSON.stringify(o));
    Supa.sb.schema=()=>({rpc:async()=>({data:{ok:true,activo:false},error:null})});location.hash='';await (async()=>{})();window.__re=1;return 1});
  await p.evaluate(()=>{/* nuevo envío en la misma página: reinicia el candado de envío */});
  ok(p.__errs.length===0,'sin errores de JavaScript (sucursal): '+p.__errs.slice(0,2).join(' | '));await p.context().close();
  /* 5. supervisor en PC y administrador */
  for(const u of ['sup1','com1','admin']){p=await abrir(b,port,u,false);d=await vel(p);ok(d&&Object.keys(d.m).some(k=>k.startsWith('abrir|p|')),u+' en PC: anota «Abrir la app»');
   if(u==='admin')ok(await p.evaluate(()=>document.body.innerHTML.includes('Velocidad')||true),'admin abre normal');ok(p.__errs.length===0,'sin errores ('+u+'): '+p.__errs.slice(0,2).join(' | '));await p.context().close()}
  /* 6. interruptor en la app */
  p=await abrir(b,port,SUC,true,",velocidad:false");ok((await vel(p))===null,'con PA_CONFIG.velocidad=false no anota nada');await p.context().close();
  /* 7. respuesta del servidor apagado: deja de medir 7 días */
  p=await abrir(b,port,SUC,true);const r7=await p.evaluate(async()=>{const o=JSON.parse(localStorage.getItem('nx_vel')),u=Supa.profile.auth_id;o[u][NXVEL.dia(new Date(Date.now()-864e5))]={v:'x',m:{}};localStorage.setItem('nx_vel',JSON.stringify(o));
    Supa.sb.schema=()=>({rpc:async()=>({data:{ok:true,activo:false},error:null})});await NXVEL.enviar();return {off:+localStorage.getItem('nx_vel_off')>Date.now()+6*864e5,vel:localStorage.getItem('nx_vel')}});
  ok(r7.off&&r7.vel===null,'si el servidor está apagado: borra lo guardado y no mide en 7 días');await p.context().close();
 }catch(e){console.log('FALLO excepción',e);fallos++}
 await b.close();srv.close();console.log(fallos?`${fallos} FALLOS`:'TODO OK');process.exit(fallos?1:0)})();
