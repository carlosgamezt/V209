/* v710 · Selector de región del administrador: coincide con la región de Nuevo plan y de Rutas y gastos (SIMULADO, sin red ni datos reales).
   Caso real 22-dic: arriba «Región 4», pero Nuevo plan (borrador) y Rutas seguían en Región 2. Uso: node pruebas/rutas/region_test.cjs [capturas] */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),EG=path.resolve(__dirname,'../egress')+'/',SHOTS=process.argv[2]==='capturas'?'/tmp/rut-capturas':null;
if(SHOTS)fs.mkdirSync(SHOTS,{recursive:true});
const FAKE=fs.readFileSync(EG+'fake_supabase.js','utf8');
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';if(p==='/version.json'){const m=fs.readFileSync(path.join(ROOT,'index.html'),'utf8').match(/APP_VER='(v\d+)'/);return r.end(JSON.stringify({v:m?m[1]:'v0'}))}const f=path.join(ROOT,p);if(!f.startsWith(ROOT)||!fs.existsSync(f)){r.writeHead(404);return r.end()}const ext=path.extname(f);r.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[ext]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
const STORE={rows:[],n:0};
const SIM=`(()=>{const X=window.__EG_X=window.__EG_X||{};const prof=db=>db.pa_profiles.find(p=>p.user_id===window.__EG.user)||{};
 const mio=(db,r)=>{const p=prof(db);return ['supervisor','admin'].includes(p.role)&&r.user_id===p.user_id};
 X.view=Object.assign(X.view||{},{pa_rutas:db=>db.pa_rutas.filter(r=>mio(db,r))});
 const prevAfter=X.afterSeed;X.afterSeed=(db,P)=>{db.pa_rutas=window.__R0||[];prevAfter&&prevAfter(db,P)};
 const prevBW=X.beforeWrite;X.beforeWrite=(T,op,row,old,db)=>{if(T!=='pa_rutas')return prevBW&&prevBW(T,op,row,old,db);const p=prof(db),now=new Date().toISOString();
  if(!['supervisor','admin'].includes(p.role))throw new Error('RLS: sin permiso');
  if(op==='INSERT'){row.user_id=p.user_id;row.region=p.region||row.region;if(db.pa_rutas.some(x=>x.user_id===row.user_id&&x.mes===row.mes))throw new Error('duplicate key pa_rutas_uk');row.id=++window.__RN;row.created_at=now}
  else{if(old.user_id!==p.user_id){Object.assign(row,old);throw new Error('RLS')}row.mes=old.mes;row.user_id=old.user_id;row.region=old.region}
  row.total=Object.values(row.montos||{}).reduce((a,b)=>a+(+b||0),0);row.updated_at=now;
  setTimeout(()=>window.__rutSave&&window.__rutSave(JSON.parse(JSON.stringify(db.pa_rutas))),0)};
})();`;
let ok=0,bad=0;const T=(c,m)=>{if(c){ok++;console.log('OK   ',m)}else{bad++;console.log('FALLO',m)}};
async function abrir(b,port,user,mob,tema){const ctx=await b.newContext(mob?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,serviceWorkers:'block'}:{viewport:{width:1440,height:900},deviceScaleFactor:SHOTS?2:1,serviceWorkers:'block',acceptDownloads:true});
 const page=await ctx.newPage();page.__errs=[];page.on('pageerror',e=>page.__errs.push(e.message));
 await page.exposeFunction('__rutSave',rows=>{STORE.rows=rows;STORE.n=Math.max(STORE.n,...rows.map(r=>r.id),0)});
 await page.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));
 await page.route('**/functions/v1/**',r=>r.fulfill({contentType:'application/json',body:'{"ok":true}'}));
 await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
 await page.addInitScript(({P,rows,n,tema})=>{window.__EG=P;window.__R0=rows;window.__RN=n;try{localStorage.setItem('nexa_tema',tema||'claro')}catch(e){}},{P:{maxPlans:30,acts:4,thumbs:4,notifs:40,arqueos:10,descargas:10,mensual:10,caps:{},user},rows:STORE.rows,n:STORE.n,tema});
 await page.addInitScript(SIM);await page.addInitScript(FAKE);
 await page.clock.install({time:new Date('2026-12-17T15:00:00Z')});
 await page.goto(`http://127.0.0.1:${port}/index.html`);await page.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await page.clock.runFor(3000);
 await page.evaluate(()=>{try{document.querySelectorAll('#nxap').forEach(e=>e.remove())}catch(e){}});return page}
const shot=async(p,n)=>{if(!SHOTS)return;await p.clock.runFor(400);await p.waitForTimeout(500);await p.screenshot({path:`${SHOTS}/${n}.png`})};
const net=(p,op)=>p.evaluate(op=>__EG.api.net.log.filter(e=>e.table==='pa_rutas'&&(!op||e.op===op)).length,op);
const abrirRut=async p=>{await p.evaluate(()=>go('rut'));await p.clock.runFor(800);await p.waitForTimeout(150);await p.clock.runFor(300)};
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 for(const mob of [false,true]){console.log(mob?'— teléfono':'— PC');STORE.rows=[];STORE.n=0;
 const p=await abrir(b,port,'admin',mob),top=()=>p.evaluate(()=>document.querySelector('#fcs').value),nr=()=>p.evaluate(()=>document.querySelector('#nr').value);
 const paso=async()=>{await p.clock.runFor(1200);await p.waitForTimeout(150);await p.clock.runFor(300)};
 const elegir=async v=>{await p.selectOption('#fcs',v);await paso()},ir=async v=>{await p.evaluate(v=>go(v),v);await paso()};
 const aviso=()=>p.evaluate(()=>[...document.querySelectorAll('.toast')].map(e=>e.textContent).join('|'));
 await ir('plans');await elegir('4');T(await top()==='4'&&await p.evaluate(()=>myPlans().length>0&&myPlans().every(x=>String(x.region)==='4')),'Planes: elegir Región 4 muestra solo planes de la 4');
 await ir('nuevo');T(await nr()==='4','Nuevo plan sin borrador: abre en la región elegida');
 await elegir('2');T(await nr()==='2'&&await top()==='2','Nuevo plan sin borrador: elegir arriba cambia la región del formulario');
 const suc=await p.evaluate(()=>document.querySelector('#nb').options[1].value);
 await p.selectOption('#nb',suc);await p.fill('#na .at','Actividad de prueba');await paso();
 await ir('plans');await elegir('4');await ir('nuevo');
 T(await nr()==='2'&&await top()==='2','con borrador de Región 2 y arriba 4: al abrir Nuevo plan arriba dice Región 2');
 if(SHOTS)await shot(p,(mob?'cel':'pc')+'-nuevo');
 await elegir('4');T(await top()==='2'&&/borrador de .* es de la Región 2/.test(await aviso()),'elegir la 4 con borrador: avisa y queda en la 2');
 if(SHOTS)await shot(p,(mob?'cel':'pc')+'-nuevo-aviso');
 T(await p.evaluate(s=>document.querySelector('#nb').value===s&&document.querySelector('#na .at').value==='Actividad de prueba',suc),'el borrador no se pierde ni cambia de región');
 await p.selectOption('#nr','3');await paso();T(await top()==='3','cambiar la región dentro del formulario actualiza el selector de arriba');
 await p.selectOption('#nr','2');await p.selectOption('#nb',suc);await paso();
 await ir('plans');T(await top()==='4','al volver a Planes el selector dice la región que se está viendo (4)');
 await ir('rut');T(await p.evaluate(()=>rutRegion())===await top(),'Rutas sin meses guardados: arriba y la hoja coinciden');
 await elegir('2');T(await p.evaluate(()=>rutRegion())==='2'&&await top()==='2'&&/Región 2/.test(await p.evaluate(()=>document.querySelector('main').innerText)),'Rutas, mes nuevo: elegir la región la aplica');
 await p.evaluate(()=>{RUT.x.filas=[{l:'Lugar',d:{1:'act'},obs:''}];rutCambio()});await p.evaluate(()=>rutGuardar());await paso();
 T(STORE.rows.length===1&&String(STORE.rows[0].region)==='2','se guarda con la Región 2');
 await ir('plans');await elegir('4');await ir('rut');T(await top()==='2','arriba 4 y rutas guardadas en la 2: en Rutas arriba dice Región 2');
 if(SHOTS)await shot(p,(mob?'cel':'pc')+'-rutas');
 await elegir('4');T(await top()==='2'&&/son de la Región 2/.test(await aviso())&&String(STORE.rows[0].region)==='2','elegir la 4 en un mes guardado: avisa y no cambia los datos');
 await p.evaluate(()=>{rutAbrir(rutMover(RUT.mes,1));rutPinta()});await paso();
 await p.evaluate(()=>{const s=RUT.root.querySelector('#rReg');s.value='4';s.onchange()});await paso();
 T(await p.evaluate(()=>rutRegion())==='4'&&await top()==='4','«Región…» de un mes nuevo aplica la región elegida aunque haya otros meses en la 2');
 await ir('plans');await elegir('');await ir('nuevo');T(await top()==='','«Todas las regiones» se respeta');
 T(!p.__errs.length,'sin errores de JavaScript '+p.__errs.slice(0,3).join(' | '));await p.context().close()}
 const s=await abrir(b,port,'admin',false),SUP=await s.evaluate(()=>db.users.find(u=>u.role==='supervisor').id);await s.context().close();
 const q=await abrir(b,port,SUP,false);for(const v of['plans','nuevo','rut']){await q.evaluate(v=>go(v),v);await q.clock.runFor(800)}
 T(await q.evaluate(()=>!document.querySelector('#fcs')&&rutRegion()===String(me.region))&&!q.__errs.length,'supervisor: sin cambios (no tiene el selector)');
 console.log(`\n${ok} OK, ${bad} fallos`);await b.close();srv.close();process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(1)});
