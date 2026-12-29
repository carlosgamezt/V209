/* v718 · Nuevo plan: la casilla de la actividad crece con el texto y la foto original sobrevive a cortes de señal (SIMULADO, sin red ni datos reales).
   Uso: node pruebas/sistegua/nuevo_plan_test.cjs [carpeta de capturas] */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),FAKE=fs.readFileSync(path.resolve(__dirname,'../egress/fake_supabase.js'),'utf8'),DIR=process.argv[2];
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(ROOT,p);if(!f.startsWith(ROOT)||!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
let ok=0,bad=0;const T=(c,m)=>{if(c){ok++;console.log('OK   ',m)}else{bad++;console.log('FALLO',m)}};
const LARGO='Realizar limpieza en mezzanine, retirar el producto dañado, ordenar las planchas de thermopor por medida y dejar libre el pasillo de la salida de emergencia';
const CH=983040,SIZE=3.2e6;
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 for(const [mob,medido] of [[false,false],[true,false],[true,true]]){
  const ctx=await b.newContext(mob?{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers:'block'}:{viewport:{width:1440,height:900},serviceWorkers:'block'});
  const p=await ctx.newPage(),errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('dialog',d=>d.accept());
  /* red simulada: `plan` decide qué pasa con cada llamada */
  const fn={cola:[],log:[],modo:'bien',sesion:0,rec:{}};
  await p.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k',odDirect:false};"}));
  await p.route('**/functions/v1/**',async r=>{const q=JSON.parse(r.request().postData()||'{}'),j=o=>r.fulfill({contentType:'application/json',body:JSON.stringify(o)});
   if(!['put','put_begin','put_chunk'].includes(q.action))return j({ok:true});fn.log.push(q.action);
   if(fn.modo==='sin-red')return r.abort('internetdisconnected');
   if(q.action==='put_begin'){const u='https://x.sharepoint.com/s'+(++fn.sesion);fn.rec[u]=0;return j({ok:true,uploadUrl:u,chunk:CH})}
   if(q.action==='put_chunk'){const c=fn.cola.shift();if(c==='corte')return r.abort('connectionreset');if(c==='error')return j({ok:false,error:'OneDrive rechazó un tramo de la foto (503)'});if(fn.modo==='error')return j({ok:false,error:'OneDrive rechazó un tramo de la foto (503)'});fn.rec[q.uploadUrl]+=Buffer.from(q.data,'base64').length}
   return j({ok:true})});
  await p.route(/^https:\/\/x\.sharepoint\.com/,r=>r.abort());/* dirección inventada: nunca sale a la red */
  await p.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
  await p.addInitScript(()=>{window.__EG={maxPlans:30,acts:4,thumbs:4,notifs:40,arqueos:10,descargas:10,mensual:10,caps:{},user:'admin'}});
  if(medido)await p.addInitScript(()=>{const f=CSS.supports.bind(CSS);CSS.supports=(...a)=>a[0]==='field-sizing'?false:f(...a);addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='#na .at{field-sizing:fixed!important}';document.head.appendChild(s)})});
  await p.addInitScript(FAKE);await p.goto(`http://127.0.0.1:${port}/index.html`);
  await p.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await p.waitForTimeout(1500);
  await p.evaluate(()=>{PA_CFG.odDirect=false;document.querySelectorAll('#nxap').forEach(e=>e.remove())});
  const n=(mob?'teléfono':'PC')+(medido?' (navegador sin field-sizing)':'')+': ',ev=(f,a)=>p.evaluate(f,a);
  const suc=await ev(()=>db.users.find(u=>u.role==='sucursal'&&String(u.region)===String(me.region||'2')).branch);
  await ev(()=>{localStorage.removeItem(Draft.lk());go('plans');go('nuevo')});await p.waitForTimeout(400);await p.selectOption('#nb',suc);
  const med=()=>ev(()=>[...document.querySelectorAll('#na .at')].map(e=>({v:e.value,h:e.offsetHeight,w:e.offsetWidth,cabe:e.scrollHeight<=e.clientHeight+1&&e.scrollWidth<=e.clientWidth+1,card:e.closest('.arow').clientWidth})));
  /* v723: la siguiente actividad aparece sola */
  const fil=()=>ev(()=>({n:document.querySelectorAll('#na .arow').length,t:[...document.querySelectorAll('#na .at')].map(x=>x.value),foco:[...document.querySelectorAll('#na .at')].indexOf(document.activeElement),tot:document.querySelector('#ntt').textContent,y:scrollY}));
  let g=await fil();T(g.n===1,n+'al abrir hay una sola actividad');
  await p.focus('#na .at');const y0=(await fil()).y;await p.keyboard.type('Primera');g=await fil();T(g.n===2&&g.t[0]==='Primera'&&g.t[1]===''&&g.foco===0&&g.y===y0&&g.tot==='1',n+'al escribir la primera aparece la segunda vacía, sin quitar el foco ni mover la pantalla; el total dice 1');
  await p.click('text=+ Agregar actividad');g=await fil();T(g.n===2&&g.foco===1,n+'«Agregar actividad» lleva a la vacía, no suma otra');
  await p.keyboard.type('Segunda');g=await fil();T(g.n===3&&g.tot==='2',n+'al escribir la segunda aparece la tercera; el total dice 2');
  if(DIR)await p.evaluate(()=>document.querySelectorAll('#na .arow')[1].scrollIntoView({block:'start'})),await p.evaluate(()=>scrollBy(0,-90)),await p.screenshot({path:path.join(DIR,'siguiente-'+(mob?'cel':'pc')+'.png')});
  await p.waitForTimeout(1300);T((await ev(()=>JSON.parse(localStorage.getItem(Draft.lk())).acts.length))===2,n+'el borrador guarda 2, sin la vacía');
  await ev(()=>{go('plans');go('nuevo')});await p.waitForTimeout(500);g=await fil();T(g.n===3&&g.t[2]===''&&/con 2 actividades/.test(await p.textContent('#drbn')),n+'al recuperar el borrador también queda la siguiente lista');
  await ev(()=>delAct(document.querySelectorAll('#na .arow button.sec')[0]));g=await fil();T(g.n===2&&g.t.join()==='Segunda,',n+'al eliminar una se conserva la vacía del final');
  await ev(()=>{const c=document.querySelectorAll('#na .arow')[1];window.__q=db.plans.length;return new Promise(r=>{const k=document.createElement('canvas');k.width=k.height=60;k.toBlob(async b=>{await refPick(c.querySelector('input[type=file]'),new File([b],'f.jpg',{type:'image/jpeg'}));r()},'image/jpeg')})});g=await fil();T(g.n===3,n+'poner solo la foto también abre la siguiente');
  await p.waitForFunction(()=>!Up.pending.size);await ev(()=>{const e=document.querySelectorAll('#na .at')[1];e.value='Con foto';e.dispatchEvent(new Event('input',{bubbles:true}))});await ev(()=>savePlan());await p.waitForTimeout(700);
  const pl=await ev(()=>({mas:db.plans.length-__q,a:db.plans[db.plans.length-1].acts.map(x=>x.text)}));T(pl.mas===1&&pl.a.join()==='Segunda,Con foto',n+'el plan creado lleva solo las 2 llenas → '+pl.a);
  fn.sesion=0;fn.rec={};await ev(()=>{localStorage.removeItem(Draft.lk());__EG.api.db.pa_drafts.length=0;go('plans');go('nuevo')});await p.waitForTimeout(500);await p.selectOption('#nb',suc);
  await p.fill('#na .at','Limpiar');let a=(await med())[0];const h1=a.h;T(a.cabe&&h1<60,n+'texto corto: una línea ('+h1+' px)');
  await p.fill('#na .at',(LARGO+' ').repeat(mob?1:3).trim());a=(await med())[0];T(a.cabe&&a.h>h1+15,n+'texto largo: la casilla crece y se ve completo ('+a.h+' px)');
  if(mob)T(a.w>a.card*.85,n+'la casilla usa todo el ancho de la tarjeta ('+a.w+' de '+a.card+')');
  await p.fill('#na .at','Limpiar');T((await med())[0].h===h1,n+'al borrar texto vuelve a su tamaño');
  await p.focus('#na .at');await p.keyboard.press('End');await p.keyboard.press('Enter');T((await med())[0].v==='Limpiar',n+'Enter no agrega saltos de línea');
  await ev(()=>{const e=document.querySelector('#na .at');e.value='Uno\nDos\r\nTres';e.dispatchEvent(new Event('input',{bubbles:true}))});T((await med())[0].v==='Uno Dos Tres',n+'texto pegado en varias líneas queda en una');
  await p.fill('#na .at',LARGO);await p.waitForTimeout(1300);await ev(()=>{go('plans');go('nuevo')});await p.waitForTimeout(500);
  a=(await med())[0];T(a.v===LARGO&&a.cabe,n+'el borrador recuperado también se ve completo');
  if(DIR)await p.evaluate(()=>document.querySelector('#na .arow').scrollIntoView({block:'center'})),await p.screenshot({path:path.join(DIR,'nuevo-plan-'+(mob?'cel':'pc')+'.png')});
  if(!medido){
   await ev(()=>{window.__t=[];const o=toast;toast=m=>{__t.push(m);o(m)};window.foto=async(id)=>{const c=document.createElement('canvas');c.width=640;c.height=480;c.getContext('2d').fillRect(0,0,640,480);const j=await new Promise(r=>c.toBlob(r,'image/jpeg'));const f=new File([j,new Uint8Array(3.2e6-j.size)],id+'.jpg',{type:'image/jpeg'});await refPick(document.querySelector('#na .arow input[type=file]'),f);return document.querySelector('#na .arow')._ph.k}});
   const est=k=>ev(async k=>({cola:Up.q().includes(k),src:(await _lg(k+'~src')) instanceof Blob,o:document.querySelector('#na .arow')._ph.o,t:__t.splice(0),pend:Up.pending.size,rojo:document.body.innerText.includes('NO se subió')}),k);
   const fin=()=>p.waitForFunction(()=>!Up.pending.size,null,{timeout:60000}).then(()=>p.waitForTimeout(150));
   const entera=()=>Object.values(fn.rec).pop()===SIZE;
   fn.cola=['bien','corte'];let k=await ev(()=>foto('a'));await fin();let e=await est(k);
   T(entera()&&fn.sesion===1&&!e.cola&&!e.src&&e.o===1&&!e.t.length,n+'corte en un tramo: se reintenta ese tramo y la original llega completa, sin aviso');
   fn.cola=['bien','error'];k=await ev(()=>foto('b'));await fin();e=await est(k);
   T(entera()&&fn.sesion===3&&!e.cola&&e.o===1&&!e.t.length,n+'OneDrive rechaza un tramo: se abre otra carga y llega completa');
   fn.modo='sin-red';k=await ev(()=>foto('c'));await fin();e=await est(k);
   T(e.cola&&e.src&&e.o===1&&e.t.length===1&&/se subirá sola/.test(e.t[0])&&!e.rojo,n+'sin señal: queda guardada y en cola, un solo aviso → '+e.t);
   fn.modo='bien';await ev(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(300);await fin();e=await est(k);
   T(entera()&&!e.cola&&!e.src&&e.o===1,n+'al volver la señal se sube sola y completa');
   fn.modo='error';k=await ev(()=>foto('d'));await fin();e=await est(k);
   T(!e.cola&&!e.o&&e.t.length===1&&/503/.test(e.t[0]),n+'error definitivo del almacén: avisa con el motivo y no promete una original que no existe');fn.modo='bien'}
  T(!errs.length,n+'sin errores de JavaScript '+errs.slice(0,2).join('|'));await ctx.close()}
 await b.close();srv.close();console.log(`${ok} OK, ${bad} FALLO`);process.exit(bad?1:0)})().catch(e=>{console.error('Error',e);process.exit(1)});
