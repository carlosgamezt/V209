/* v713 · El borrador de un plan ya publicado desde otro equipo no vuelve a salir, y lo no publicado se conserva (SIMULADO, sin red ni datos reales).
   Caso real 23-dic: plan de Totonicapán publicado y completado; en la PC seguía «Borrador recuperado». Uso: node pruebas/sistegua/borrador_test.cjs [captura.png] */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),FAKE=fs.readFileSync(path.resolve(__dirname,'../egress/fake_supabase.js'),'utf8'),SHOT=process.argv[2];
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';if(p==='/version.json'){const m=fs.readFileSync(path.join(ROOT,'index.html'),'utf8').match(/APP_VER='(v\d+)'/);return r.end(JSON.stringify({v:m[1]}))}const f=path.join(ROOT,p);if(!f.startsWith(ROOT)||!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
/* pa_drafts tiene una sola fila por usuario: el upsert reemplaza */
const SIM=`(()=>{const X=window.__EG_X=window.__EG_X||{};X.beforeWrite=(T,op,row,old,db)=>{if(T==='pa_drafts'&&op==='INSERT')for(let i=db.pa_drafts.length-1;i>=0;i--)if(db.pa_drafts[i].user_id===row.user_id)db.pa_drafts.splice(i,1)}})();`;
let ok=0,bad=0;const T=(c,m)=>{if(c){ok++;console.log('OK   ',m)}else{bad++;console.log('FALLO',m)}};
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 for(const [mob,user] of [[false,'admin'],[true,'admin'],[false,'sup']]){
  const ctx=await b.newContext(mob?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'}:{viewport:{width:1440,height:900},serviceWorkers:'block'});
  const p=await ctx.newPage(),errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('dialog',d=>d.accept());
  await p.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));
  await p.route('**/functions/v1/**',r=>r.fulfill({contentType:'application/json',body:'{"ok":true}'}));
  await p.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
  await p.addInitScript(u=>{window.__EG={maxPlans:30,acts:4,thumbs:4,notifs:40,arqueos:10,descargas:10,mensual:10,caps:{},user:u}},user==='sup'?'sup2':user);
  await p.addInitScript(SIM);await p.addInitScript(FAKE);await p.goto(`http://127.0.0.1:${port}/index.html`);
  await p.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await p.waitForTimeout(1500);
  await p.evaluate(()=>document.querySelectorAll('#nxap').forEach(e=>e.remove()));
  const n=(mob?'teléfono':'PC')+' '+user+': ',ev=(f,a)=>p.evaluate(f,a);
  const suc=await ev(()=>{const r=me.region||'2';return{region:String(r),branch:db.users.find(u=>u.role==='sucursal'&&String(u.region)===String(r)).branch}});
  const nuevo=async()=>{await ev(()=>{go('plans');go('nuevo')});await p.waitForTimeout(400)};
  const est=()=>ev(()=>({aviso:!!document.querySelector('#drbn'),t:[...document.querySelectorAll('#na .at')].map(x=>x.value).filter(Boolean),loc:JSON.parse(localStorage.getItem(Draft.lk())||'null'),nube:__EG.api.db.pa_drafts.filter(d=>d.user_id===me.id).map(d=>d.data),marca:Draft.has}));
  const poner=(loc,nube)=>ev(([loc,nube])=>{Draft.bid=null;localStorage.removeItem(Draft.lk());const D=__EG.api.db.pa_drafts;D.splice(0,D.length);if(loc)localStorage.setItem(Draft.lk(),JSON.stringify(loc));if(nube)D.push({user_id:me.id,data:nube})},[loc,nube]);
  const plan=(x)=>ev(x=>{db.plans=db.plans.filter(q=>q.id!=='PA-2026-990');db.plans.push({id:'PA-2026-990',by:me.name,byId:me.id,type:'Operaciones',visit:'2026-12-22',deadline:'2026-12-27',status:'Completado',...x,acts:x.acts.map(a=>({deadline:'2026-12-27',st:'Aprobada',ref:null,...a}))})},x);
  const H=Date.now()-864e5,F=k=>({k,t:''}),d0={...suc,type:'Operaciones',visit:'2026-12-22',deadline:'2026-12-27',ts:H,acts:[{text:'Instalar OSB de 11mm y estibar tablas',ref:F('ref#1')},{text:'Instalar señalización de salida de emergencia de SOS',ref:F('ref#2')}]};
  const pub={...suc,created:H+6e4,acts:[{text:'Instalar OSB de 11mm y estibar tablas',ref:F('ref#1')},{text:'Instalar señalización de salida de emergencia',ref:F('ref#2')},{text:'Actualizar los formatos'}]};
  await plan(pub);const foto=()=>ev(()=>JSON.stringify(db.plans.find(q=>q.id==='PA-2026-990'))),antes=await foto();
  await poner(d0,null);await nuevo();let e=await est();
  T(!e.aviso&&!e.t.length&&!e.loc&&!e.marca,n+'caso real: el borrador del plan publicado ya no sale ni queda guardado');
  if(SHOT&&!mob&&user==='admin')await p.screenshot({path:SHOT});
  await poner(d0,d0);await nuevo();e=await est();T(!e.aviso&&!e.loc&&!e.nube.length,n+'también si quedó una copia en la nube');
  T(await foto()===antes,n+'el plan publicado no cambia');
  const queda=async(l,c,m,k)=>{await poner(l,c);await nuevo();e=await est();T(e.aviso&&e.t.length===k,n+m)};
  await poner({...d0,ts:pub.created+300},null);await nuevo();e=await est();T(!e.aviso&&!e.loc,n+'copia que se volvió a guardar en el instante de publicar: se quita');
  await queda({...d0,acts:[...d0.acts,{text:'Actividad que no se publicó',ref:null}]},null,'con una actividad no publicada se conserva',3);
  await queda({...d0,acts:[d0.acts[0],{...d0.acts[1],ref:F('ref#9')}]},null,'con una foto distinta se conserva',2);
  await queda({...d0,ts:H+12e4},null,'editado después de publicar se conserva',2);
  await queda({...d0,ts:H+12e4,acts:[{text:'Actualizar los formatos',ref:null}]},null,'plan nuevo con una actividad repetida se conserva',1);
  await queda({...d0,branch:''},null,'de otra sucursal se conserva',2);
  await poner({...d0,acts:[{text:'Pendiente sin internet',ref:null}],ts:H+9e4},d0);await nuevo();e=await est();T(e.aviso&&e.t[0]==='Pendiente sin internet',n+'nube ya publicada y otro borrador local: queda el local');
  await plan({...pub,bid:'b1',acts:[{text:'Texto corregido al publicar'}]});
  await poner({...d0,bid:'b1',nube:1,acts:[{text:'Texto original',ref:null}]},null);await nuevo();e=await est();T(!e.aviso&&!e.loc,n+'mismo código de borrador: se quita aunque se corrigiera el texto al publicar');
  await queda({...d0,bid:'b1',acts:[{text:'Texto sin subir a la nube',ref:null}]},null,'mismo código pero con cambios que nunca subieron: se conserva',1);
  /* recorrido completo */
  await poner(null,null);await nuevo();await p.selectOption('#nb',suc.branch);await p.fill('#na .at','Actividad completa');await p.waitForTimeout(1300);e=await est();
  T(e.loc&&e.loc.bid&&e.loc.nube===1&&e.nube.length===1&&e.nube[0].bid===e.loc.bid,n+'al escribir se guarda aquí y en la nube con su código');
  const vieja=e.loc;await nuevo();e=await est();T(e.aviso&&e.t[0]==='Actividad completa'&&e.loc.bid===vieja.bid,n+'al volver se recupera');
  await p.fill('#na .at','Actividad completa y corregida');await ev(()=>{savePlan()});await p.waitForTimeout(1500);e=await est();
  const cr=await ev(()=>{const q=db.plans[db.plans.length-1];return{bid:q.bid,t:q.acts[0].text}});
  T(!e.loc&&!e.nube.length&&cr.bid===vieja.bid&&cr.t==='Actividad completa y corregida',n+'al crear el plan se borra todo, aun con un guardado pendiente');
  await poner(vieja,null);await nuevo();e=await est();T(!e.aviso&&!e.loc,n+'otro equipo con la copia vieja: ya no la muestra');
  /* un guardado lento no revive el borrador */
  await ev(()=>{const f=Draft.subir;Draft.subir=async(d,i)=>{await new Promise(r=>setTimeout(r,700));return f(d,i)};window.__f=f});
  await p.selectOption('#nb',suc.branch);await p.fill('#na .at','Lenta');await p.waitForTimeout(1000);await ev(()=>discardDraft());await p.waitForTimeout(1500);e=await est();await ev(()=>{Draft.subir=window.__f});
  T(!e.loc&&!e.nube.length&&!e.aviso,n+'descartar con un guardado en camino: no revive');
  T(!errs.length,n+'sin errores de JavaScript '+errs.slice(0,2).join('|'));await ctx.close()}
 await b.close();srv.close();console.log(`${ok} OK, ${bad} FALLO`);process.exit(bad?1:0)})().catch(e=>{console.error('Error',e);process.exit(1)});
