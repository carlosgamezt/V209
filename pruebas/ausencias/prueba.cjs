/* Pruebas funcionales de Ausencias STG (v602) en el banco local: app real + Supabase falso (SIMULADO, sin red ni datos reales).
   pa_aus, pa_aus_foto y pa_aus_cfg se simulan con el alcance por rol y las reglas principales de ausencias_stg.sql (las reales: test_ausencias_sql.sh).
   Uso: node pruebas/ausencias/prueba.cjs [capturas]   (con «capturas» guarda imágenes en /tmp/aus-capturas) */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),EG=path.resolve(__dirname,'../egress')+'/',SHOTS=process.argv[2]==='capturas'?'/tmp/aus-capturas':null;
if(SHOTS)fs.mkdirSync(SHOTS,{recursive:true});
const FAKE=fs.readFileSync(EG+'fake_supabase.js','utf8');
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';if(p==='/version.json'){const m=fs.readFileSync(path.join(ROOT,'index.html'),'utf8').match(/APP_VER='(v\d+)'/);return r.end(JSON.stringify({v:m?m[1]:'v0'}))}const f=path.join(ROOT,p);if(!f.startsWith(ROOT)||!fs.existsSync(f)){r.writeHead(404);return r.end()}const ext=path.extname(f);r.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[ext]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
// personal y vacaciones de ejemplo (nombres inventados)
const COL=[[1,'2','Jocotenango','2','2104','DIEGO EJEMPLO CHÁVEZ','VENDEDOR'],[2,'2','Jocotenango','2','2117','ANA MUESTRA CÚMEZ','CAJERA'],[3,'2','Jocotenango','2','2125','KEVIN EJEMPLO SIAN','BODEGUERO'],[4,'2','Jocotenango','2','2140','MARCO EJEMPLO COY','ENCARGADO'],
 [5,'2','Chimaltenango','3','3105','JOEL EJEMPLO OLIVA','VENDEDOR'],[6,'2','Chimaltenango','3','3110','LUIS PRUEBA AJÚ','PILOTO']].map(([id,region,branch,suc_cod,codigo,nombre,puesto])=>({id,region,branch,suc_cod,codigo,nombre,puesto,activo:true,comodin:false,updated_at:'2026-12-01T00:00:00Z'}));
const VAC=[{id:1,col_id:4,region:'2',branch:'Jocotenango',anio:2026,estado:'con',ini:'2026-12-21',fin:'2026-12-31',goce:10,cobro:5,updated_at:'2026-12-01T00:00:00Z'},{id:2,col_id:5,region:'2',branch:'Chimaltenango',anio:2026,estado:'pro',ini:'2026-12-01',fin:'2026-12-05',goce:5,cobro:10,updated_at:'2026-12-01T00:00:00Z'}];
const STORE={aus:[],foto:[],cfg:[],n:0};
const SIM=`(()=>{const X=window.__EG_X=window.__EG_X||{};const prof=db=>db.pa_profiles.find(p=>p.user_id===window.__EG.user)||{};
 const vis=(db,r,suc)=>{const p=prof(db);return ['admin','visualizador'].includes(p.role)||(p.role==='supervisor'&&r.region===p.region)||(p.role==='sucursal'&&r.region===p.region&&(suc?true:r.branch===p.branch))};
 X.view=Object.assign(X.view||{},{pa_vac_col:db=>db.pa_vac_col.filter(r=>vis(db,r)),pa_vac:db=>db.pa_vac.filter(r=>vis(db,r)),pa_aus:db=>db.pa_aus.filter(r=>vis(db,r)),pa_aus_foto:db=>db.pa_aus_foto.filter(f=>db.pa_aus.some(a=>a.id===f.aus_id&&vis(db,a))),pa_aus_cfg:db=>db.pa_aus_cfg.filter(r=>vis(db,r,1))});
 const prevAfter=X.afterSeed;X.afterSeed=(db,P)=>{db.pa_vac_col=window.__A0.col;db.pa_vac=window.__A0.vac;db.pa_aus=window.__A0.aus;db.pa_aus_foto=window.__A0.foto;db.pa_aus_cfg=window.__A0.cfg;prevAfter&&prevAfter(db,P)};
 const guarda=()=>setTimeout(()=>window.__ausSave&&window.__ausSave(JSON.parse(JSON.stringify({aus:window.__dbref.pa_aus,foto:window.__dbref.pa_aus_foto.map(f=>({aus_id:f.aus_id,n:f.data.length})),cfg:window.__dbref.pa_aus_cfg}))),0);
 const prevBW=X.beforeWrite;X.beforeWrite=(T,op,row,old,db)=>{window.__dbref=db;if(!/^pa_aus/.test(T))return prevBW&&prevBW(T,op,row,old,db);const p=prof(db),r=p.role,now=new Date().toISOString(),no=m=>{if(old)Object.assign(row,old);throw new Error(m)};
  if(T==='pa_aus_cfg'){if(!(r==='admin'||(r==='supervisor'&&row.region===p.region)))throw new Error('RLS: sin permiso');const i=db.pa_aus_cfg.findIndex(x=>x.region===row.region);if(i>=0)db.pa_aus_cfg.splice(i,1);row.updated_at=now;guarda();return}
  if(T==='pa_aus_foto'){const a=db.pa_aus.find(x=>x.id===row.aus_id);if(!a||!vis(db,a)||!['admin','supervisor','sucursal'].includes(r))throw new Error('RLS: sin permiso');if(!/^data:image\\/jpeg;base64,/.test(row.data))throw new Error('pa_aus_foto_chk');const i=db.pa_aus_foto.findIndex(x=>x.aus_id===row.aus_id);if(i>=0)db.pa_aus_foto.splice(i,1);guarda();return}
  const c=db.pa_vac_col.find(x=>x.id===(old||row).col_id);if(!c)no('Colaborador no encontrado');row.region=c.region;row.branch=c.branch;row.codigo=c.codigo;row.nombre=c.nombre;
  if(!(r==='admin'||(r==='supervisor'&&c.region===p.region)||(r==='sucursal'&&c.region===p.region&&c.branch===p.branch)))no('RLS: sin permiso');
  row.updated_at=now;row.actualizado_por=window.__EG.user;row.sab=row.ini===row.fin&&new Date(row.ini+'T12:00').getDay()===6&&(row.t==='m'||(row.t==='h'&&!!row.sab));
  if(op==='INSERT'){if(r==='sucursal'&&['P','SR'].includes(row.k))no('Ese tipo lo registra solo el supervisor');
   row.estado=r==='sucursal'?(['OT','M'].includes(row.k)||(row.estado==='sol'&&['IGSS','PAT'].includes(row.k))?'sol':row.k==='NP'?'cst':'rep'):(row.k==='NP'?'cst':row.estado==='sol'||['OT','M'].includes(row.k)?'aut':'rep');
   if(row.k==='OT'&&!row.j)no('Escribe el motivo del permiso');if(row.estado==='aut'&&row.k==='OT')row.k='P';row.id=++window.__AN;row.hist=[];row.foto=false;row.mail_at=null;row.mot=null;row.creado_por=window.__EG.user;row.creado_rol=r;row.created_at=now;guarda();return}
  const H=(ev,mot)=>{row.hist=(old.hist||[]).concat([{at:now,por:window.__EG.user,rol:r,ev,de:old.k,dt:old.t,a:row.k,at2:row.t,mot}])};row.hist=old.hist;
  if(old.estado==='cst'&&row.estado!=='cst'){if(row.k==='OT')row.k='P';if(!['E','IGSS','SUS','P','AI'].includes(row.k))no('Elige el motivo final');if(['E','IGSS','SUS'].includes(row.k)&&!db.pa_aus_foto.some(f=>f.aus_id===old.id))no('Agrega la foto de la constancia');row.estado='rep';H(row.k==='AI'?'sin_motivo':'motivo',row.j)}
  else if(r==='sucursal'){['k','ini','fin','t','h','sab','j','estado','mot'].forEach(f=>row[f]=old[f])}
  else if(old.estado==='sol'&&['aut','rch'].includes(row.estado)){if(row.estado==='rch'&&!row.mot)no('Escribe el motivo del rechazo');if(row.estado==='aut'&&old.k==='OT')row.k='P';H(row.estado==='aut'?'autorizada':'rechazada',row.mot)}
  else{if(row.k==='OT')row.k='P';const ch=row.k!==old.k||row.t!==old.t||row.ini!==old.ini||row.fin!==old.fin;if(ch){if(!row.mot)no('Escribe el motivo de la corrección');H('correccion',row.mot)}row.estado=old.estado}
  guarda()};
})();`;
let ok=0,bad=0;const T=(c,m)=>{if(c){ok++;console.log('OK   ',m)}else{bad++;console.log('FALLO',m)}};
async function abrir(b,port,user,mob,tema,w){const ctx=await b.newContext(mob?{viewport:{width:w||390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,serviceWorkers:'block'}:{viewport:{width:w||1440,height:900},deviceScaleFactor:SHOTS?2:1,serviceWorkers:'block',acceptDownloads:true});
 const page=await ctx.newPage();page.__errs=[];page.on('pageerror',e=>page.__errs.push(e.message));
 await page.exposeFunction('__ausSave',d=>{STORE.aus=d.aus;STORE.cfg=d.cfg;STORE.fotoN=d.foto;STORE.n=Math.max(STORE.n,...d.aus.map(r=>r.id),0)});
 await page.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));
 await page.route('**/functions/v1/**',r=>r.fulfill({contentType:'application/json',body:'{"ok":true}'}));
 await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
 await page.addInitScript(({P,A,n,tema})=>{window.__EG=P;window.__A0=A;window.__AN=n;try{localStorage.setItem('nexa_tema',tema||'claro');localStorage.setItem('nx_mail','mailto')}catch(e){}},{P:{maxPlans:20,acts:3,thumbs:2,notifs:20,arqueos:5,descargas:5,mensual:5,caps:{},user},A:{col:COL,vac:VAC,aus:STORE.aus,foto:STORE.fotoRows||[],cfg:STORE.cfg},n:STORE.n,tema});
 await page.addInitScript(SIM);await page.addInitScript(FAKE);
 await page.clock.install({time:new Date('2026-12-08T15:00:00Z')});
 await page.goto(`http://127.0.0.1:${port}/index.html`);await page.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await page.clock.runFor(3000);
 await page.evaluate(()=>{try{document.querySelectorAll('#nxap').forEach(e=>e.remove())}catch(e){}});return page}
const shot=async(p,n)=>{if(!SHOTS)return;await p.clock.runFor(400);await p.waitForTimeout(400);await p.screenshot({path:`${SHOTS}/${n}.png`})};
const net=p=>p.evaluate(()=>__EG.api.net.log.filter(e=>/^pa_(aus|vac)/.test(e.table)).length);
const fill=async(p,sel,v)=>{await p.fill(sel,v);await p.clock.runFor(50)};
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 // 1. supervisor (PC): correos
 let p=await abrir(b,port,'sup2',false);
 T(await p.evaluate(()=>['admin','supervisor','sucursal','visualizador'].every(r=>PERMS[r].views.includes('aus'))&&!PERMS.inventarios.views.includes('aus')&&!PERMS.comodin.views.includes('aus')),'la matriz PERMS da «Ausencias STG» a admin, supervisor, sucursal y visualizador (no a comodín ni inventarios)');
 T(await p.evaluate(()=>PERMS.supervisor.views.includes('vac')),'Vacaciones STG sigue en la matriz');
 await p.evaluate(()=>go('aus'));await p.clock.runFor(1500);
 T(await p.evaluate(()=>/Ausencias STG/.test(document.querySelector('main').textContent)&&AUS.tab==='rev'),'abre «Ausencias STG»; el supervisor empieza en «Por autorizar»');
 const n0=await net(p);T(n0===5,`al abrir: ${n0} consultas (personal, correos, pendientes, mes y vacaciones del mes)`);
 await p.click('#awr button[data-atab="cfg"]');await p.clock.runFor(200);
 await fill(p,'#gPara','rrhh.region2@ejemplo.com');await fill(p,'#gCc','supervision.region2@ejemplo.com');await fill(p,'[data-gsuc="Jocotenango"]','sucursal02@ejemplo.com');
 await p.click('#gSave');await p.clock.runFor(800);
 T(STORE.cfg.length===1&&STORE.cfg[0].para==='rrhh.region2@ejemplo.com'&&STORE.cfg[0].suc.Jocotenango==='sucursal02@ejemplo.com','el supervisor guarda los correos de su región');await shot(p,'1-pc-correos');
 T(!p.__errs.length,'sin errores (supervisor, correos) '+p.__errs.join(' | '));await p.context().close();
 // 2. sucursal (teléfono): reporta y solicita
 p=await abrir(b,port,'br2-jocotenango',true);await p.evaluate(()=>go('aus'));await p.clock.runFor(1500);
 T(await p.evaluate(()=>AUS.tab==='rep'&&[...document.querySelectorAll('#awr .atabs button')].map(x=>x.dataset.atab).join()==='rep,mis'),'la sucursal ve «Reportar» y «Mis reportes»');
 T(await p.evaluate(()=>{const k=[...document.querySelectorAll('#fTp [data-k]')].map(x=>x.dataset.k);return k.join()==='NP,IGSS,PAT,E,SUS,AI,R'}),'Reportar: No se ha presentado, Cita IGSS, Nacimiento, Enfermedad, Susp. IGSS, AI y Retraso (sin SR, P ni V)');
 await fill(p,'#fCod','3105');T(await p.evaluate(()=>/personal de tu sucursal/.test(document.getElementById('fWho').textContent)),'un código de otra sucursal no aparece (la sucursal solo ve a su personal)');
 await fill(p,'#fCod','2104');T(await p.evaluate(()=>/Diego Ejemplo Chávez/.test(document.getElementById('fWho').textContent)),'con el código sale el nombre del personal de Vacaciones STG');
 await p.click('#fTp [data-k="E"]');await p.clock.runFor(100);await fill(p,'#fJx','Fiebre');await shot(p,'2-cel-reportar');
 await p.click('#fGo');await p.clock.runFor(800);
 let a=STORE.aus[0];T(a&&a.k==='E'&&a.estado==='rep'&&a.col_id===1&&a.branch==='Jocotenango','se guarda el reporte de Enfermedad');
 T(await p.evaluate(()=>{const o=document.querySelector('.aov');return o&&/sucursal02|rrhh\.region2/.test(o.textContent)&&/\[Ausencias STG\] Reporte: Enfermedad/.test(o.textContent)}),'se abre la hoja del correo con destinatarios y asunto');await shot(p,'3-cel-correo');
 const mailto=await p.evaluate(()=>new Promise(res=>{const o=window.open;window.open=u=>{res(u);return{}};const l=Object.getOwnPropertyDescriptor(window,'location');try{mailGo.__t=1}catch(e){}document.querySelector('#mGo').click();setTimeout(()=>res(window.__lastMail&&window.__lastMail.to),300)}));
 T(/rrhh\.region2@ejemplo\.com/.test(String(mailto)),'«Abrir en Outlook» usa el mismo openOutlook de Nexa con los destinatarios configurados');
 await p.clock.runFor(500);await p.evaluate(()=>ausCerrar());
 // sábado medio día
 await p.evaluate(()=>{Object.assign(AUS.S,{cod:'2117',modo:'rep',k:'IGSS',i:'2026-12-12',fi:'2026-12-12',t:'m',j:'Cita de control'});ausPaint()});
 T(await p.evaluate(()=>/1 día completo/.test(document.querySelector('#frm .cnt').textContent)&&/sábados se trabaja medio día/.test(document.getElementById('frm').textContent)),'sábado con medio día: «1 día completo»');
 await p.click('#fSave');await p.clock.runFor(600);a=STORE.aus.find(x=>x.col_id===2);T(a&&a.sab===true&&a.t==='m','se guarda con sábado = día completo');
 // solicitar Otros y Matrimonio
 await p.click('#fModo [data-v="sol"]');await p.clock.runFor(100);
 T(await p.evaluate(()=>[...document.querySelectorAll('#fTp [data-k]')].map(x=>x.dataset.k).join()==='IGSS,PAT,M,OT'),'Solicitar: Cita IGSS, Nacimiento, Matrimonio y Otros (sin Vacaciones ni Permiso autorizado)');
 await fill(p,'#fCod','2125');await p.click('#fTp [data-k="M"]');await p.clock.runFor(100);
 T(await p.evaluate(()=>AUS.S.fi===ausFinLey(AUS.S.i,5)&&/Por ley: 5 días/.test(document.getElementById('frm').textContent)),'Matrimonio llena 5 días por ley');
 await fill(p,'#fJx','Su boda');await p.click('#fSave');await p.clock.runFor(600);
 await fill(p,'#fCod','2140');await p.click('#fTp [data-k="OT"]');await p.clock.runFor(100);T(await p.evaluate(()=>!!document.querySelector('#frm textarea.otm')),'«Otros» muestra la casilla del motivo');
 await p.click('#fSave');await p.clock.runFor(300);T(STORE.aus.filter(x=>x.k==='OT').length===0,'«Otros» sin motivo no se guarda');
 await fill(p,'#fJ','Trámite en el RENAP');await p.click('#fSave');await p.clock.runFor(600);
 T(STORE.aus.filter(x=>x.estado==='sol').length===2,'Matrimonio y Otros quedan «por autorizar»');
 T(await p.evaluate(()=>db.notifs.some(n=>/Ausencias STG: .* solicita/.test(n.text)&&n.to.includes('sup2'))),'aviso al supervisor de la región');
 // no se ha presentado
 await p.click('#fModo [data-v="rep"]');await fill(p,'#fCod','2125');await p.click('#fTp [data-k="NP"]');await fill(p,'#fJx','No llegó ni avisó');await p.click('#fSave');await p.clock.runFor(600);
 const np=STORE.aus.find(x=>x.k==='NP');T(np&&np.estado==='cst','«No se ha presentado» queda esperando motivo');
 await p.click('#awr button[data-atab="mis"]');await p.clock.runFor(200);
 T(await p.evaluate(()=>/Esperando motivo/.test(document.getElementById('awr').textContent)&&/Vacaciones programadas de mi personal/.test(document.getElementById('awr').textContent)&&/Marco Ejemplo Coy/.test(document.getElementById('awr').textContent)),'«Mis reportes»: esperando motivo y las vacaciones programadas en Vacaciones STG');await shot(p,'4-cel-mis-reportes');
 await p.click(`#awr [data-csi="${np.id}"]`);await p.clock.runFor(200);await p.click('.aov [data-o="E"]');await p.fill('.aov #cMot','Fiebre, fue al centro de salud');await p.click('.aov #cOk');await p.clock.runFor(300);
 T(STORE.aus.find(x=>x.id===np.id).estado==='cst','Enfermedad sin foto no se guarda');
 await p.setInputFiles('.aov #cFile',{name:'c.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEJMCJzYAI4AQA7GgP/0ZxSnAAAAABJRU5ErkJggg==','base64')});
 await p.clock.runFor(300);await p.waitForFunction(()=>/Foto lista/.test(document.querySelector('.aov #cFt').textContent),null,{timeout:5000});await p.click('.aov #cOk');await p.clock.runFor(800);
 const np2=STORE.aus.find(x=>x.id===np.id);T(np2.k==='E'&&np2.estado==='rep'&&np2.foto===true&&np2.hist.length===1&&np2.hist[0].de==='NP','con foto y motivo pasa a Enfermedad, con historial');
 T(!p.__errs.length,'sin errores (sucursal) '+p.__errs.join(' | '));await p.context().close();
 // 3. supervisor: autoriza, rechaza, corrige
 p=await abrir(b,port,'sup2',false);await p.evaluate(()=>go('aus'));await p.clock.runFor(1500);
 T(await p.evaluate(()=>document.querySelectorAll('#awr [data-aut]').length===2),'«Por autorizar» muestra las 2 solicitudes');await shot(p,'5-pc-por-autorizar');
 const ot=STORE.aus.find(x=>x.k==='OT');await p.click(`#awr [data-aut="${ot.id}"]`);await p.clock.runFor(800);
 T(STORE.aus.find(x=>x.id===ot.id).k==='P'&&STORE.aus.find(x=>x.id===ot.id).estado==='aut','autorizado: «Otros» queda como Permiso autorizado (P)');await p.evaluate(()=>ausCerrar());
 const mm=STORE.aus.find(x=>x.k==='M');await p.click(`#awr [data-rch="${mm.id}"]`);await p.clock.runFor(200);await p.click('.aov #rOk');await p.clock.runFor(200);
 T(STORE.aus.find(x=>x.id===mm.id).estado==='sol','rechazar sin motivo no se puede');await p.fill('.aov #rM','Ese día hay inventario');await p.click('.aov #rOk');await p.clock.runFor(800);
 T(STORE.aus.find(x=>x.id===mm.id).estado==='rch','rechazada con motivo');await p.evaluate(()=>ausCerrar());
 // Cita IGSS 1 h que no regresó → AI día completo
 await p.evaluate(()=>{Object.assign(AUS.S,{cod:'3110',modo:'rep',k:'IGSS',i:'2026-12-07',fi:'2026-12-07',t:'h',h1:'08:00',h2:'09:00',j:'Cita IGSS'});AUS.tab='rep';ausPaint()});await p.click('#fSave');await p.clock.runFor(600);
 const ig=STORE.aus.find(x=>x.col_id===6);T(ig&&ig.t==='h'&&/1 h/.test(ig.h),'el supervisor reporta Cita IGSS por horas (1 h)');
 await p.click('#awr button[data-atab="con"]');await p.clock.runFor(300);
 T(await p.evaluate(()=>{const t=document.querySelector('#awr table.cx');return t&&/Joel Ejemplo Oliva/.test(t.textContent)&&/STG/.test(t.textContent)}),'consolidado: incluye las vacaciones de Vacaciones STG (STG)');
 T(await p.evaluate(()=>document.querySelectorAll('#awr .lgs .lg').length===12&&/No se ha presentado/.test(document.querySelector('#awr .lgs').textContent)),'leyenda arriba con los 12 tipos y su nombre completo');
 const tot0=await p.evaluate(()=>+[...document.querySelectorAll('#awr .sum span b')][1].textContent);
 await shot(p,'6-pc-consolidado');
 await p.click(`#awr tr[data-ed="${ig.id}"]`);await p.clock.runFor(200);await p.click('.aov [data-o="AI"]');await p.clock.runFor(100);await p.click('.aov #eOk');await p.clock.runFor(200);
 T(STORE.aus.find(x=>x.id===ig.id).k==='IGSS','corregir sin motivo no se puede');
 await p.fill('.aov #eMot','Estuvo en el IGSS de 8 a 9 y ya no regresó');await p.click('.aov #eOk');await p.clock.runFor(800);
 const ig2=STORE.aus.find(x=>x.id===ig.id);T(ig2.k==='AI'&&ig2.t==='d'&&ig2.hist.slice(-1)[0].ev==='correccion','CORRECCIÓN: Cita IGSS 1 h → Ausencia injustificada día completo, con historial');
 await p.evaluate(()=>ausCerrar());const tot1=await p.evaluate(()=>+[...document.querySelectorAll('#awr .sum span b')][1].textContent);
 T(tot1===tot0+1,`el total de días sube 1 al pasar de horas a día completo (${tot0} → ${tot1})`);
 // Excel
 const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#cXls')]);const fp=await dl.path(),buf=fs.readFileSync(fp);
 T(/\.xlsx$/.test(dl.suggestedFilename())&&buf.slice(0,2).toString()==='PK'&&buf.includes(Buffer.from('xl/worksheets/sheet1.xml'))&&buf.includes(Buffer.from('Diciembre 2026')),'«Descargar Excel» baja un .xlsx real ('+dl.suggestedFilename()+')');
 const xl=await p.evaluate(()=>{const x=ausXlsx();return x.blob.size});T(xl>2000,'el Excel pesa '+xl+' bytes');
 // correo del consolidado (PC): borrador .eml con el Excel adjunto
 await p.click('#cMail');await p.clock.runFor(200);T(await p.evaluate(()=>/Excel ya adjunto/.test(document.querySelector('.aov').textContent)&&/XLSX/.test(document.querySelector('.aov').textContent)),'«Enviar por correo» muestra el correo con el Excel adjunto');
 await shot(p,'7-pc-correo-consolidado');
 const [dl2]=await Promise.all([p.waitForEvent('download'),p.click('.aov #mGo')]);const eml=fs.readFileSync(await dl2.path(),'utf8');
 T(/\.eml$/.test(dl2.suggestedFilename())&&/^X-Unsent: 1/m.test(eml)&&/To: rrhh\.region2@ejemplo\.com/.test(eml)&&/filename="Ausencias_Region2_Diciembre_2026\.xlsx"/.test(eml),'PC: borrador .eml (X-Unsent) con Para y el Excel adjunto que abre Outlook de escritorio');
 await p.evaluate(()=>ausCerrar());
 const n1=await net(p);await p.evaluate(()=>{go('dash');go('aus')});await p.clock.runFor(800);T(await net(p)===n1,'volver antes de 1 minuto no consulta de nuevo');
 await p.clock.runFor(61000);await p.evaluate(()=>{go('dash');go('aus')});await p.clock.runFor(800);T(await net(p)-n1===1,'después de 1 minuto: 1 consulta solo de lo cambiado');
 await p.selectOption('#cPer','2027-01');await p.clock.runFor(800);T(await net(p)-n1===3,'al cambiar de mes: 2 consultas (ausencias y vacaciones de ese mes)');
 T(!p.__errs.length,'sin errores (supervisor) '+p.__errs.join(' | '));await p.context().close();
 // 4. RR. HH. (visualizador): solo consolidado, solo consulta
 p=await abrir(b,port,'vis',false);await p.evaluate(()=>go('aus'));await p.clock.runFor(1500);
 T(await p.evaluate(()=>[...document.querySelectorAll('#awr .atabs button')].map(x=>x.dataset.atab).join()==='con'),'RR. HH. (visualizador) solo ve el consolidado');
 await p.click(`#awr tr[data-ed="${ig.id}"]`);await p.clock.runFor(200);T(await p.evaluate(()=>!document.querySelector('.aov #eOk')&&/Historial/.test(document.querySelector('.aov').textContent)),'RR. HH. ve el detalle e historial, sin corregir');
 T(!p.__errs.length,'sin errores (RR. HH.) '+p.__errs.join(' | '));await p.context().close();
 // 5. teléfono: consolidado por día; interruptor
 p=await abrir(b,port,'sup2',true);await p.evaluate(()=>{go('aus');});await p.clock.runFor(1500);await p.click('#awr button[data-atab="con"]');await p.clock.runFor(300);
 T(await p.evaluate(()=>!!document.querySelector('#awr #cStrip')&&document.querySelector('#awr .sheet').hidden),'teléfono: consolidado «Por día» sin cuadrícula diminuta');
 const ov=await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);T(ov,'teléfono: sin desborde horizontal');await shot(p,'8-cel-consolidado');
 await p.evaluate(()=>{localStorage.setItem('nx_aus','0')});T(await p.evaluate(()=>!PERMS.admin.views.includes('aus')&&!PERMS.sucursal.views.includes('aus')&&PERMS.sucursal.views.includes('vac')),'interruptor nx_aus=0 la quita a todos (Vacaciones sigue)');
 T(!p.__errs.length,'sin errores (teléfono) '+p.__errs.join(' | '));await p.context().close();

 // contraste AA en oscuro (misma medición que pruebas/oscuro/contraste.cjs) en todas las pestañas y hojas de Ausencias
 {const src=fs.readFileSync(path.resolve(__dirname,'../oscuro/contraste.cjs'),'utf8'),MED=src.slice(src.indexOf('function medir()'),src.indexOf('\n(async'));const malos=[];
  for(const [u,mob] of [['sup2',false],['sup2',true],['br2-jocotenango',true],['vis',false]]){p=await abrir(b,port,u,mob,'oscuro');await p.evaluate(()=>go('aus'));await p.clock.runFor(1500);
   const tabs=await p.evaluate(()=>ausTabs().map(t=>t[0]));
   for(const t of tabs){await p.evaluate(t=>{AUS.tab=t;ausPaint()},t);await p.clock.runFor(200);for(const m of await p.evaluate(`(${MED})()`))malos.push(`${u}${mob?' cel':''} ${t}: «${m.t}» ${m.c}:1`)}
   if(u==='sup2'&&!mob){await p.evaluate(()=>{AUS.tab='con';ausPaint();ausConsMail()});await p.clock.runFor(200);for(const m of await p.evaluate(`(${MED})()`))malos.push(`correo consolidado: «${m.t}» ${m.c}:1`);
    await p.evaluate(()=>{ausCerrar();const a=AUS.rows.find(x=>x.estado!=='cst');ausEditarDlg(a.id)});await p.clock.runFor(200);for(const m of await p.evaluate(`(${MED})()`))malos.push(`corregir: «${m.t}» ${m.c}:1`)}
   await p.context().close()}
  T(!malos.length,'contraste AA en oscuro: '+malos.length+' textos bajo el mínimo '+[...new Set(malos)].slice(0,8).join(' | '))}
 if(SHOTS){for(const [u,mob,tab,n] of [['br2-jocotenango',true,'rep','9-cel-oscuro-reportar'],['sup2',false,'con','10-pc-oscuro-consolidado'],['sup2',false,'rev','11-pc-oscuro-por-autorizar'],['br2-jocotenango',false,'rep','12-pc-sucursal-reportar']]){p=await abrir(b,port,u,mob,/oscuro/.test(n)?'oscuro':'claro');await p.evaluate(t=>{go('aus');AUS.tab=t},tab);await p.clock.runFor(1500);await p.evaluate(()=>ausPaint());await shot(p,n);await p.context().close()}}
 await b.close();srv.close();console.log(`\n${ok} OK, ${bad} fallos`);process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(1)});
