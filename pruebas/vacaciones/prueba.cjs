/* Pruebas funcionales de Vacaciones STG (v594) en el banco local: app real + Supabase falso (SIMULADO, sin red ni datos reales).
   pa_vac_col y pa_vac se simulan con el alcance por rol y las reglas principales de vacaciones_stg.sql (las reales: test_vacaciones_sql.sh).
   Uso: node pruebas/vacaciones/prueba.cjs [capturas]   (con «capturas» guarda imágenes en /tmp/vac-capturas) */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),EG=path.resolve(__dirname,'../egress')+'/',SHOTS=process.argv[2]==='capturas'?'/tmp/vac-capturas':null;
if(SHOTS)fs.mkdirSync(SHOTS,{recursive:true});
const FAKE=fs.readFileSync(EG+'fake_supabase.js','utf8');
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';if(p==='/version.json'){const m=fs.readFileSync(path.join(ROOT,'index.html'),'utf8').match(/APP_VER='(v\d+)'/);return r.end(JSON.stringify({v:m?m[1]:'v0'}))}const f=path.join(ROOT,p);if(!f.startsWith(ROOT)||!fs.existsSync(f)){r.writeHead(404);return r.end()}const ext=path.extname(f);r.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[ext]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
const STORE={col:[],vac:[],n:0};
const SIM=`(()=>{const X=window.__EG_X=window.__EG_X||{};const prof=db=>db.pa_profiles.find(p=>p.user_id===window.__EG.user)||{};
 const visC=(db,r)=>{const p=prof(db);return ['admin','visualizador'].includes(p.role)||(['supervisor','comodin'].includes(p.role)&&r.region===p.region)||(p.role==='sucursal'&&r.region===p.region&&(r.branch===p.branch||r.comodin))};
 const visV=(db,r)=>{const p=prof(db);return ['admin','visualizador'].includes(p.role)||(['supervisor','comodin'].includes(p.role)&&r.region===p.region)||(p.role==='sucursal'&&r.region===p.region&&r.branch===p.branch)};
 X.view=Object.assign(X.view||{},{pa_vac_col:db=>db.pa_vac_col.filter(r=>visC(db,r)),pa_vac:db=>db.pa_vac.filter(r=>visV(db,r))});
 const prevAfter=X.afterSeed;X.afterSeed=(db,P)=>{db.pa_vac_col=window.__V0.col;db.pa_vac=window.__V0.vac;prevAfter&&prevAfter(db,P)};
 const sol=(a,b,c,d)=>a<=d&&c<=b;const guarda=()=>setTimeout(()=>window.__vacSave&&window.__vacSave(JSON.parse(JSON.stringify({col:window.__dbref.pa_vac_col,vac:window.__dbref.pa_vac}))),0);
 const prevBW=X.beforeWrite;X.beforeWrite=(T,op,row,old,db)=>{window.__dbref=db;if(T!=='pa_vac_col'&&T!=='pa_vac')return prevBW&&prevBW(T,op,row,old,db);const p=prof(db),now=new Date().toISOString();
  if(T==='pa_vac_col'){if(!(p.role==='admin'||(p.role==='supervisor'&&(old||row).region===p.region)))throw new Error('RLS: sin permiso');
   if(op==='INSERT'){if(db.pa_vac_col.some(x=>x.region===row.region&&x.codigo===row.codigo))throw new Error('duplicate key value violates unique constraint "pa_vac_col_uk"');row.id=++window.__VN;row.created_at=now}row.updated_at=now;guarda();return}
  const c=db.pa_vac_col.find(x=>x.id===(old||row).col_id);if(!c)throw new Error('Colaborador no encontrado');row.region=c.region;row.branch=c.branch;
  if(!(p.role==='admin'||(p.role==='supervisor'&&c.region===p.region)||(p.role==='sucursal'&&c.region===p.region&&c.branch===p.branch))){if(old)Object.assign(row,old);throw new Error('RLS: sin permiso')}
  if(p.role==='sucursal'){if(old&&old.estado!=='prp'){Object.assign(row,old);throw new Error('El supervisor ya programó estas vacaciones')}row.estado='prp';row.cubre_com=null}
  else if(row.estado==='con'&&p.role!=='admin'){if(old&&old.estado==='con')row.estado='pro';else{Object.assign(row,old||{});throw new Error('Solo RR. HH. (administrador) confirma')}}
  if(row.estado==='con'&&(!old||old.estado!=='con'))row.confirmado_at=now;
  if(row.cubre_com&&row.goce>0){const k=db.pa_vac_col.find(x=>x.id===row.cubre_com);row.cubre='Comodín · '+k.nombre;const x=db.pa_vac.find(v=>v!==row&&v.id!==row.id&&v.goce>0&&(v.cubre_com===row.cubre_com||v.col_id===row.cubre_com)&&sol(v.ini,v.fin,row.ini,row.fin));if(x){if(old)Object.assign(row,old);throw new Error('El comodín '+k.nombre+' ya cubre '+x.branch)}}
  if(op==='INSERT'){if(db.pa_vac.some(v=>v.col_id===row.col_id&&v.anio===row.anio))throw new Error('pa_vac_uk');row.id=++window.__VN;row.created_at=now}row.updated_at=now;guarda()};
})();`;
let ok=0,bad=0;const T=(c,m)=>{if(c){ok++;console.log('OK   ',m)}else{bad++;console.log('FALLO',m)}};
async function abrir(b,port,user,mob,tema,w){const ctx=await b.newContext(mob?{viewport:{width:w||390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,serviceWorkers:'block'}:{viewport:{width:w||1440,height:900},deviceScaleFactor:SHOTS?2:1,serviceWorkers:'block'});
 const page=await ctx.newPage();page.__errs=[];page.on('pageerror',e=>page.__errs.push(e.message));
 await page.exposeFunction('__vacSave',d=>{STORE.col=d.col;STORE.vac=d.vac;STORE.n=Math.max(STORE.n,...d.col.map(r=>r.id),...d.vac.map(r=>r.id),0)});
 await page.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));
 await page.route('**/functions/v1/**',r=>r.fulfill({contentType:'application/json',body:'{"ok":true}'}));
 await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
 await page.addInitScript(({P,V,n,tema})=>{window.__EG=P;window.__V0=V;window.__VN=n;try{localStorage.setItem('nexa_tema',tema||'claro')}catch(e){}},{P:{maxPlans:20,acts:3,thumbs:2,notifs:20,arqueos:5,descargas:5,mensual:5,caps:{},user},V:{col:STORE.col,vac:STORE.vac},n:STORE.n,tema});
 await page.addInitScript(SIM);await page.addInitScript(FAKE);
 await page.clock.install({time:new Date('2026-12-08T15:00:00Z')});
 await page.goto(`http://127.0.0.1:${port}/index.html`);await page.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await page.clock.runFor(3000);
 await page.evaluate(()=>{try{document.querySelectorAll('#nxap').forEach(e=>e.remove())}catch(e){}});return page}
const shot=async(p,n)=>{if(!SHOTS)return;await p.clock.runFor(400);await p.waitForTimeout(500);await p.screenshot({path:`${SHOTS}/${n}.png`})};
const net=p=>p.evaluate(()=>__EG.api.net.log.filter(e=>/^pa_vac/.test(e.table)).length);
// filas de ejemplo con el formato de «DATOS PARA EDITAR» (columna SUCURSAL en adelante); nombres inventados
const R=(s,c,i,n,pu,st)=>[s,c,i,'','',n,pu,'ENCARGADO',st||'ACTIVO'].join('\t');
const PEGAR=['SUCURSAL\tCÓDIGO\tFECHA DE INGRESO',R('2 JOCOTENANGO','2201','7/09/2020','MARVIN CHIROY POCÓN','ENCARGADO FACTURADOR'),R('2 JOCOTENANGO','2202','6/07/2021','ÓSCAR BATZ CUMES','AUXILIAR DE BODEGA'),R('2 JOCOTENANGO','PJ1','9/11/2026','WILSON CUTZAL (9NOV)','AUXILIAR DE BODEGA'),
 R('3 CHIMALTENANGO','2301','8/12/2016','FREDY COYOY MORALES','ENCARGADO FACTURADOR'),R('3 CHIMALTENANGO','C01','1/09/2024','RUDY AJÚ','COMODÍN'),R('5 QUICHÉ','C02','10/04/2024','KEVIN SIS','COMODÍN'),R('7 XELA','C03','22/03/2025','SELVIN COY','COMODÍN'),
 R('7 XELA','2702','18/02/2025','REMY CHAN OROZCO','AUXILIAR DE BODEGA','INACTIVO'),R('8 SAN MARCOS','9999','1/01/2020','NADIE','PILOTO'),['6 HUEHUETENANGO','','','','','FALTA UN AUXILIAR'].join('\t')].join('\n');
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 // 1. supervisor región 2 (PC): carga el personal pegando la hoja
 let p=await abrir(b,port,'sup2',false);
 T(await p.evaluate(()=>['admin','supervisor','sucursal','visualizador','comodin'].every(r=>PERMS[r].views.includes('vac'))&&!PERMS.inventarios.views.includes('vac')),'la matriz PERMS da «Vacaciones STG» a admin, supervisor, sucursal, visualizador y comodín (no a inventarios)');
 await p.evaluate(()=>go('vac'));await p.clock.runFor(1500);
 T(await p.evaluate(()=>/Vacaciones STG/.test(document.querySelector('main').textContent)&&VAC.tab==='per'),'abre «Vacaciones STG»; sin personal va directo a «Personal»');
 const n0=await net(p);T(n0===2,`al abrir: ${n0} consultas (personal + programación)`);
 await p.fill('#vacimp',PEGAR);await p.click('button:has-text("Revisar")');await p.clock.runFor(300);
 const pv=await p.evaluate(()=>({n:VAC.imp.prev.nue.length,om:VAC.imp.prev.om.map(o=>o.why)}));
 T(pv.n===8&&pv.om.length===2,'revisión: 8 nuevos y 2 omitidos (sucursal 8 sin coincidencia, fila sin código) '+JSON.stringify(pv.om));
 await shot(p,'1-pc-cargar-personal');
 await p.click('button:has-text("Cargar 8")');await p.clock.runFor(1500);
 const cj=STORE.col.find(c=>c.codigo==='PJ1'),cr=STORE.col.find(c=>c.codigo==='2702'),ck=STORE.col.filter(c=>c.comodin);
 T(STORE.col.length===8&&cj&&cj.nombre==='WILSON CUTZAL'&&cj.branch==='Jocotenango'&&cj.suc_cod==='2'&&cj.ingreso==='2026-11-09','se guardan 8 colaboradores; nombre limpio, sucursal de Nexa, código 2 y fecha de ingreso');
 T(ck.length===3&&cr&&cr.activo===false,'3 comodines detectados por el puesto; el INACTIVO queda inactivo');
 await p.fill('#vacimp',PEGAR);await p.click('button:has-text("Revisar")');await p.clock.runFor(200);
 const pv2=await p.evaluate(()=>({n:VAC.imp.prev.nue.length,i:VAC.imp.prev.igu,c:VAC.imp.prev.cam}));T(pv2.n===0&&pv2.i===8,'pegar la misma hoja otra vez no duplica (8 sin cambios) '+JSON.stringify(pv2).slice(0,300));
 // 2. programar con comodín y choque
 const A=STORE.col.find(c=>c.codigo==='2201').id,B=STORE.col.find(c=>c.codigo==='2301').id,K1=STORE.col.find(c=>c.codigo==='C01').id,K2=STORE.col.find(c=>c.codigo==='C02').id;
 await p.evaluate(()=>{VAC.y=2027;VAC.tab='cal';render()});await p.clock.runFor(300);
 await p.evaluate(id=>{vacFicha(id);vacProgramar(id);VAC.F.ini='2027-09-09';vacPintaF()},A);await p.clock.runFor(200);
 T(await p.evaluate(()=>/regresa el/.test(document.querySelector('.vcov').textContent)&&VAC.F&&vacFin('2027-09-09',15,'2').fin==='2027-09-27'),'calcula el último día sin domingos ni el 15 de septiembre (9 → 27 sep 2027)');
 await p.click(`.vcov .vcmo:has-text("Rudy")`);await p.clock.runFor(100);await shot(p,'2-pc-programar-comodin');
 await p.click('.vcov button.vblk');await p.clock.runFor(1200);
 let va=STORE.vac.find(v=>v.col_id===A);T(va&&va.estado==='pro'&&va.cubre_com===K1&&va.goce===15&&va.fin==='2027-09-27','programada: 9–27 sep, 15 días, cubre comodín Rudy');
 await p.evaluate(id=>{vacFicha(id);vacProgramar(id);VAC.F.ini='2027-09-13';vacPintaF()},B);await p.clock.runFor(200);
 T(await p.evaluate(()=>{const b=[...document.querySelectorAll('.vcov .vcmo')].find(x=>/Rudy/.test(x.textContent));return b&&b.disabled&&/Ocupado/.test(b.textContent)}),'en fechas que chocan, Rudy aparece «Ocupado» y no se puede elegir');
 await p.click(`.vcov .vcmo:has-text("Kevin")`);await p.clock.runFor(100);await p.click('.vcov button.vblk');await p.clock.runFor(1200);
 T((STORE.vac.find(v=>v.col_id===B)||{}).cubre_com===K2,'se guarda con Kevin (libre)');
 const err=await p.evaluate(async([b,k])=>{try{const{error}=await Supa.sb.from('pa_vac').update({cubre_com:k}).eq('col_id',b).select('id');return error&&error.message}catch(e){return e.message}},[B,K1]);
 T(/ya cubre/.test(err||''),'si alguien forzara a Rudy, el servidor lo rechaza: '+err);
 await p.evaluate(()=>{VAC.m=8;VAC.tab='cal';render()});await p.clock.runFor(300);
 T(await p.evaluate(()=>document.querySelectorAll('.vcal .vcr .vbar').length>=4),'calendario de septiembre: barras de comodines y del personal');await shot(p,'3-pc-calendario');
 await p.evaluate(()=>{VAC.tab='res';render()});await p.clock.runFor(200);await shot(p,'4-pc-resumen');
 const n1=await net(p);await p.evaluate(()=>{go('dash');go('vac')});await p.clock.runFor(800);T(await net(p)===n1,'volver antes de 1 minuto no consulta de nuevo');
 await p.clock.runFor(61000);await p.evaluate(()=>{go('dash');go('vac')});await p.clock.runFor(800);T(await net(p)-n1===2,'después de 1 minuto: 2 consultas solo de lo cambiado');
 T(!p.__errs.length,'sin errores de JavaScript (supervisor) '+p.__errs.join(' | '));await p.context().close();
 // 3. sucursal (celular): ve solo su personal y propone
 p=await abrir(b,port,'br2-jocotenango',true);await p.evaluate(()=>{go('vac');VAC.y=2027});await p.clock.runFor(1200);await p.evaluate(()=>{VAC.tab='col';render()});await p.clock.runFor(200);
 T(await p.evaluate(()=>{const n=[...document.querySelectorAll('main .vit b')].map(x=>x.textContent);return n.length===3&&!n.some(t=>/Fredy|Rudy/.test(t))}),'la sucursal ve solo sus 3 colaboradores');
 const O=STORE.col.find(c=>c.codigo==='2202').id;await p.evaluate(id=>{vacFicha(id);vacProgramar(id);VAC.F.ini='2027-07-05';vacPintaF()},O);await p.clock.runFor(200);
 T(await p.evaluate(()=>!document.querySelector('.vcov .vcmo')),'la sucursal no elige comodín (lo asigna el supervisor)');await shot(p,'5-cel-sucursal-propone');
 await p.click('.vcov .vcub button:has-text("Temporal")');await p.click('.vcov button.vblk');await p.clock.runFor(1200);
 T((STORE.vac.find(v=>v.col_id===O)||{}).estado==='prp','se guarda como «Propuesta de la sucursal»');
 T(await p.evaluate(()=>db.notifs.some(n=>/propone fechas/.test(n.text)&&n.to.includes('sup2'))),'aviso al supervisor de la región');
 await p.evaluate(()=>{VAC.tab='cal';VAC.m=6;render()});await p.clock.runFor(200);await shot(p,'6-cel-sucursal-calendario');
 T(!p.__errs.length,'sin errores de JavaScript (sucursal) '+p.__errs.join(' | '));await p.context().close();
 // 4. RR. HH. (administrador) confirma
 p=await abrir(b,port,'admin',false);await p.evaluate(()=>{go('vac');VAC.y=2027});await p.clock.runFor(1200);await p.evaluate(()=>{VAC.tab='res';render()});
 T(await p.evaluate(()=>/Por confirmar/.test(document.querySelector('main').textContent)),'el administrador ve «Por confirmar (RR. HH.)»');
 await p.click('a:has-text("Confirmar todas sin choque")');await p.clock.runFor(2000);
 T(STORE.vac.filter(v=>v.estado==='con').length===2&&STORE.vac.find(v=>v.col_id===O).estado==='prp','confirma las 2 programadas; la propuesta de la sucursal espera al supervisor');
 T(!p.__errs.length,'sin errores de JavaScript (admin) '+p.__errs.join(' | '));await p.context().close();
 // 5. visualizador sin botones; interruptor
 p=await abrir(b,port,'vis',false);await p.evaluate(()=>{go('vac');VAC.y=2027});await p.clock.runFor(1200);await p.evaluate(id=>vacFicha(id),A);
 T(await p.evaluate(()=>!document.querySelector('.vcov .vbtn')&&!document.querySelector('.vtabs button[onclick*="per"]')),'visualizador: consulta sin botones ni pestaña «Personal»');
 await p.evaluate(()=>{localStorage.setItem('nx_vac','0')});T(await p.evaluate(()=>!PERMS.admin.views.includes('vac')&&!PERMS.sucursal.views.includes('vac')),'interruptor nx_vac=0 la quita a todos');await p.context().close();
 if(SHOTS){p=await abrir(b,port,'sup2',true,'oscuro');await p.evaluate(()=>{go('vac');VAC.y=2027;VAC.m=8;VAC.tab='cal'});await p.clock.runFor(1200);await p.evaluate(()=>render());await shot(p,'7-cel-oscuro-calendario');
  await p.evaluate(id=>{vacFicha(id);vacProgramar(id)},STORE.col.find(c=>c.codigo==='2301').id);await shot(p,'8-cel-oscuro-programar');await p.context().close();
  p=await abrir(b,port,'sup2',false,'oscuro');await p.evaluate(()=>{go('vac');VAC.y=2027;VAC.m=8;VAC.tab='cal'});await p.clock.runFor(1200);await p.evaluate(()=>render());await shot(p,'9-pc-oscuro-calendario');await p.context().close()}
 await b.close();srv.close();console.log(`\n${ok} OK, ${bad} fallos`);process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(1)});
