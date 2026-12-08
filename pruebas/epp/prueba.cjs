/* Pruebas funcionales de Solicitudes de EPP (v590) en el banco local: app real + Supabase falso (SIMULADO, sin red ni datos reales).
   pa_epp se simula con las mismas reglas de alcance y de estados que epp_solicitudes.sql (las reales se prueban en test_epp_sql.sh).
   Uso: node pruebas/epp/prueba.cjs [capturas]   (con «capturas» guarda imágenes en /tmp/epp-capturas) */
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../../nexa'),EG=path.resolve(__dirname,'../egress')+'/',SHOTS=process.argv[2]==='capturas'?'/tmp/epp-capturas':null;
if(SHOTS)fs.mkdirSync(SHOTS,{recursive:true});
const FAKE=fs.readFileSync(EG+'fake_supabase.js','utf8');
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';if(p==='/version.json'){const m=fs.readFileSync(path.join(ROOT,'index.html'),'utf8').match(/APP_VER='(v\d+)'/);return r.end(JSON.stringify({v:m?m[1]:'v0'}))}const f=path.join(ROOT,p);if(!f.startsWith(ROOT)||!fs.existsSync(f)){r.writeHead(404);return r.end()}const ext=path.extname(f);r.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[ext]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
/* simulación de pa_epp (alcance + flujo por rol, como el SQL) compartida entre páginas por el almacén del proceso */
const STORE={rows:[],n:0};
const SIM=`(()=>{const X=window.__EG_X=window.__EG_X||{};const prof=db=>db.pa_profiles.find(p=>p.user_id===window.__EG.user)||{};
 const vis=(db,r)=>{const p=prof(db);return p.role==='admin'||p.role==='visualizador'||(p.role==='supervisor'&&r.region===p.region)||(p.role==='sucursal'&&r.region===p.region&&r.branch===p.branch)};
 const can=(db,r)=>{const p=prof(db);return p.role==='admin'||(p.role==='supervisor'&&r.region===p.region)||(p.role==='sucursal'&&r.region===p.region&&r.branch===p.branch)};
 X.view=Object.assign(X.view||{},{pa_epp:db=>db.pa_epp.filter(r=>vis(db,r))});
 const prevAfter=X.afterSeed;X.afterSeed=(db,P)=>{db.pa_epp=window.__EPP0||[];prevAfter&&prevAfter(db,P)};
 const prevBW=X.beforeWrite;X.beforeWrite=(T,op,row,old,db)=>{if(T!=='pa_epp')return prevBW&&prevBW(T,op,row,old,db);const p=prof(db),now=new Date().toISOString();
  if(!can(db,old||row))throw new Error('RLS: sin permiso');
  if(op==='INSERT'){row.id=++window.__EPPN;row.estado='por';row.creado_por=p.user_id;row.created_at=now;row.updated_at=now;setTimeout(()=>window.__eppSave&&window.__eppSave(JSON.parse(JSON.stringify(db.pa_epp))),0);return}
  const r=p.role,a=old.estado,b=row.estado;if(a==='rec'||a==='rch'){Object.assign(row,old);throw new Error('La solicitud ya está cerrada')}
  const okT=(a===b)||(a==='por'&&b==='apr'&&['admin','supervisor'].includes(r))||(['por','apr'].includes(a)&&b==='rch'&&['admin','supervisor'].includes(r))||(a==='apr'&&b==='env'&&['admin','supervisor'].includes(r))||(a==='env'&&b==='rec'&&['admin','supervisor','sucursal'].includes(r));
  if(!okT){Object.assign(row,old);throw new Error('Cambio de estado no permitido')}
  row.updated_at=now;if(b==='apr'&&a!=='apr'){row.aprobado_por=p.user_id;row.aprobado_at=now}if(b==='env'&&a!=='env')row.enviado_at=now;if(b==='rec'&&a!=='rec')row.recibido_at=now;
  window.__eppSave&&window.__eppSave(JSON.parse(JSON.stringify(db.pa_epp)))};
})();`;
let ok=0,bad=0;const T=(c,m)=>{if(c){ok++;console.log('OK   ',m)}else{bad++;console.log('FALLO',m)}};
async function abrir(b,port,user,mob,tema,w){const ctx=await b.newContext(mob?{viewport:{width:w||390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,serviceWorkers:'block'}:{viewport:{width:w||1440,height:900},deviceScaleFactor:SHOTS?2:1,serviceWorkers:'block'});
 const page=await ctx.newPage();page.__errs=[];page.on('pageerror',e=>page.__errs.push(e.message));
 await page.exposeFunction('__eppSave',rows=>{STORE.rows=rows;STORE.n=Math.max(STORE.n,...rows.map(r=>r.id),0)});
 await page.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));
 await page.route('**/functions/v1/**',r=>r.fulfill({contentType:'application/json',body:'{"ok":true}'}));
 await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
 await page.addInitScript(({P,rows,n,tema})=>{window.__EG=P;window.__EPP0=rows;window.__EPPN=n;try{localStorage.setItem('nexa_tema',tema||'claro')}catch(e){}},{P:{maxPlans:30,acts:4,thumbs:4,notifs:40,arqueos:10,descargas:10,mensual:10,caps:{},user},rows:STORE.rows,n:STORE.n,tema});
 await page.addInitScript(SIM);await page.addInitScript(FAKE);
 await page.clock.install({time:new Date('2026-12-08T15:00:00Z')});
 await page.goto(`http://127.0.0.1:${port}/index.html`);await page.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await page.clock.runFor(3000);
 await page.evaluate(()=>{try{document.querySelectorAll('#nxap').forEach(e=>e.remove())}catch(e){}});return page}
const shot=async(p,n)=>{if(!SHOTS)return;await p.clock.runFor(400);await p.waitForTimeout(600);await p.screenshot({path:`${SHOTS}/${n}.png`})};
const net=p=>p.evaluate(()=>__EG.api.net.log.filter(e=>e.table==='pa_epp').length);
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();
 const p00=await abrir(b,port,'admin',false);const US=await p00.evaluate(()=>db.users.map(u=>({id:u.id,role:u.role,region:u.region,branch:u.branch})));await p00.context().close();
 const S0=US.find(u=>u.role==='sucursal'&&/sacapulas/i.test(u.branch)),SUC=S0.id,SUP='sup'+S0.region,OTRA=US.find(u=>u.role==='sucursal'&&u.region===S0.region&&u.id!==SUC).id;
 // 1. sucursal crea una solicitud con 2 colaboradores y varios EPP cada uno
 let p=await abrir(b,port,SUC,true);const suc=await p.evaluate(()=>({b:me.branch,r:me.region,role:me.role}));
 T(suc.role==='sucursal'&&/Sacapulas/i.test(suc.b),'sucursal de prueba: '+suc.b+' (región '+suc.r+')');
 T(await p.evaluate(()=>PERMS.sucursal.views.includes('epp')),'la matriz PERMS da la pantalla EPP a la sucursal');
 await p.evaluate(()=>go('epp'));await p.clock.runFor(1500);
 T(await p.evaluate(()=>/Solicitudes de EPP/.test(document.querySelector('main').textContent)&&!!document.querySelector('.epbig')),'abre «Solicitudes de EPP» con el botón «Nueva solicitud»');
 T(await p.evaluate(()=>(document.querySelector('main .ph')||{}).textContent.includes('151')),'muestra el código de sucursal 151 (Sacapulas)');
 const n0=await net(p);T(n0===2,`al abrir la pantalla: ${n0} consultas a pa_epp (pendientes + cerradas recientes)`);
 await shot(p,'1-cel-sucursal-inicio');
 await p.click('.epbig');await p.clock.runFor(300);
 const agrega=async(c,n,items)=>{await p.click('.epadd');await p.clock.runFor(300);await p.fill('#eppc',c);await p.fill('#eppn',n);
  for(const [pr,t] of items){await p.click(`.eppov .epprd button:has-text("${pr}")`);await p.clock.runFor(100);if(t)await p.locator(`.eppov .epfld:has(.epqr b:text-is("${pr}")) .eptl2 button:text-is("${t}")`).click();await p.clock.runFor(100)}
  if(items[0][2])await p.locator(`.eppov .epfld:has(.epqr b:text-is("${items[0][0]}")) .epstp button`).nth(1).click();
  if(SHOTS&&c==='1102')await shot(p,'2-cel-varios-epp');
  await p.click('.eppov button.epblk');await p.clock.runFor(300)};
 await agrega('1102','José Ramírez',[['Guantes','M',1],['Botas','41'],['Playeras','L']]);
 await agrega('1103','Luis Tzoc',[['Chaleco reflectivo','XL'],['Casco blanco',null]]);
 T(await p.evaluate(()=>EPP.dr.ln.length===5&&eppPz(EPP.dr.ln)===6),'borrador: 2 colaboradores, 5 EPP, 6 piezas');
 T(await p.evaluate(()=>document.querySelectorAll('main .epcg').length===2),'la solicitud se ve agrupada por colaborador');
 await shot(p,'3-cel-solicitud-por-colaborador');
 // ATRÁS cierra primero la ventana del colaborador
 await p.click('.epadd');await p.clock.runFor(300);T(await p.evaluate(()=>!!document.querySelector('.eppov')),'se abre la ventana «Agregar colaborador»');
 await p.goBack();await p.clock.runFor(400);T(await p.evaluate(()=>!document.querySelector('.eppov')&&EPP.sub&&EPP.sub.v==='nueva'),'ATRÁS cierra la ventana y deja el formulario');
 await p.click('main .epfoot .epbtn');await p.clock.runFor(1200);
 const row=STORE.rows[0];T(row&&row.estado==='por'&&row.branch===suc.b&&row.lineas.length===5&&row.suc_cod==='151','se guarda en pa_epp: estado por aprobar, sucursal, código 151 y 5 líneas');
 T(await p.evaluate(S=>db.notifs.some(n=>/pidió 6 piezas de EPP/.test(n.text)&&n.to.includes(S)),SUP),'aviso al supervisor de la región');
 T(await p.evaluate(()=>!EPP.sub&&document.querySelectorAll('main .epit').length===1),'vuelve a «Mis solicitudes» con la nueva solicitud');
 T(!p.__errs.length,'sin errores de JavaScript (sucursal) '+p.__errs.join(' | '));await p.context().close();
 // 2. otra sucursal no la ve
 p=await abrir(b,port,OTRA,true);await p.evaluate(()=>go('epp'));await p.clock.runFor(1200);
 T(await p.evaluate(()=>EPP.list.length===0),'otra sucursal no ve la solicitud de Sacapulas');await p.context().close();
 // 3. supervisor región 2 en PC: aprueba, «Envío por sucursal», marca enviado
 p=await abrir(b,port,SUP,false);await p.evaluate(()=>go('epp'));await p.clock.runFor(1500);
 T(await p.evaluate(()=>EPP.list.length===1&&!!document.querySelector('.eptbl tr.sel')),'supervisor ve la solicitud en la tabla y el detalle a la derecha');
 await shot(p,'4-pc-supervisor');
 await p.click('.epside button.epbp');await p.clock.runFor(300);await p.selectOption('#eppat','Emily Gómez');await p.click('.eppov button.epbp');await p.clock.runFor(1200);
 T(STORE.rows[0].estado==='apr'&&STORE.rows[0].atiende==='Emily Gómez'&&STORE.rows[0].aprobado_por===SUP,'aprobada: «Por enviar», atiende Emily Gómez, aprobada por el supervisor');
 await p.evaluate(()=>{EPP.tab='env';render()});await p.clock.runFor(300);
 const card=await p.evaluate(()=>{const c=document.querySelector('.epenv');return c&&{t:c.querySelector('.epenvt b').textContent,rows:[...c.querySelectorAll('.epenvr')].map(r=>r.textContent.replace(/\s+/g,' ').trim())}});
 T(card&&card.t==='6'&&card.rows.length===5,'«Envío por sucursal»: tarjeta de Sacapulas con 6 piezas en 5 productos '+JSON.stringify(card&&card.rows));
 await p.click('.epenvr');await p.clock.runFor(200);await shot(p,'5-pc-envio-por-sucursal');
 await p.evaluate(()=>{EPP.tab='con';render()});await p.clock.runFor(300);
 T(await p.evaluate(()=>document.querySelectorAll('.epcons tbody tr').length===5),'consolidado para compra: 5 tipos de EPP');await shot(p,'6-pc-consolidado');
 await p.evaluate(()=>{EPP.tab='env';render()});await p.clock.runFor(200);await p.click('.epenv .epacts button.epbp');await p.clock.runFor(1200);
 T(STORE.rows[0].estado==='env','«Marcar enviado» la pasa a «En camino»');
 T(await p.evaluate(()=>db.notifs.some(n=>/va en camino/.test(n.text))),'aviso a la sucursal: va en camino');
 const n1=await net(p);await p.evaluate(()=>{go('dash');go('epp')});await p.clock.runFor(800);const n2=await net(p);T(n2===n1,`volver a la pantalla antes de 1 minuto no consulta de nuevo (${n2-n1} consultas)`);
 await p.clock.runFor(61000);await p.evaluate(()=>{go('dash');go('epp')});await p.clock.runFor(800);const n3=await net(p);T(n3-n2===1,`después de 1 minuto: 1 consulta solo de lo cambiado (${n3-n2})`);
 T(!p.__errs.length,'sin errores de JavaScript (supervisor) '+p.__errs.join(' | '));await p.context().close();
 // 4. sucursal confirma recibido
 p=await abrir(b,port,SUC,true);await p.evaluate(()=>go('epp'));await p.clock.runFor(1200);
 T(await p.evaluate(()=>!!document.querySelector('.epaviso')),'la sucursal ve «¿Ya llegó el equipo?»');
 await p.click('.epaviso button');await p.clock.runFor(400);await shot(p,'7-cel-confirmar-recibido');
 await p.goBack();await p.clock.runFor(400);T(await p.evaluate(()=>!EPP.sub&&view==='epp'),'ATRÁS desde el detalle vuelve a la lista de EPP');
 await p.click('.epaviso button');await p.clock.runFor(400);
 await p.click('main .epfoot .epbtn');await p.clock.runFor(1200);T(STORE.rows[0].estado==='rec'&&!!STORE.rows[0].recibido_at,'confirmada: «Recibida» con fecha del servidor');
 await p.context().close();
 // 5. visualizador ve sin botones; inventarios y comodín no tienen la pantalla; interruptor
 p=await abrir(b,port,'vis',false);await p.evaluate(()=>go('epp'));await p.clock.runFor(1200);
 T(await p.evaluate(()=>EPP.list.length===1&&!document.querySelector('.epside .epbtn')&&!document.querySelector('.eptabs button[onclick*="env"]')),'visualizador: ve la solicitud, sin botones de acción ni «Envío»');await p.context().close();
 p=await abrir(b,port,'inv',false);T(await p.evaluate(()=>!PERMS.inventarios.views.includes('epp')&&!PERMS.comodin.views.includes('epp')),'inventarios y comodín no tienen la pantalla EPP');
 await p.evaluate(()=>{localStorage.setItem('nx_epp','0')});T(await p.evaluate(()=>!PERMS.admin.views.includes('epp')&&!PERMS.sucursal.views.includes('epp')),'interruptor nx_epp=0 la quita a todos');await p.context().close();
 // 6. capturas en oscuro (celular y PC) con datos de las tres etapas
 if(SHOTS){STORE.rows.push({...STORE.rows[0],id:2,estado:'apr',branch:'Huehuetenango',suc_cod:'18',lineas:[{c:'1301',n:'Sergio López',p:'MONTACARGUISTA',pr:'CASCO BLANCO',t:'NA',q:1},{c:'1301',n:'Sergio López',p:'MONTACARGUISTA',pr:'FAJA LUMBAR',t:'L',q:1}]},{...STORE.rows[0],id:3,estado:'por',branch:'Quiche',suc_cod:'21',lineas:[{c:'1201',n:'Carmen Ixcoy',p:'AUXILIAR DE BODEGA',pr:'PLAYERAS (AUXILIARES)',t:'L',q:3},{c:'1202',n:'Julio Batz',p:'PILOTO',pr:'GUANTES',t:'L',q:2}]});STORE.n=3;
  p=await abrir(b,port,SUP,true,'oscuro');await p.evaluate(()=>go('epp'));await p.clock.runFor(1200);await shot(p,'8-cel-oscuro-supervisor');await p.evaluate(()=>{EPP.tab='env';render()});await shot(p,'9-cel-oscuro-envio');await p.context().close();
  p=await abrir(b,port,SUP,false,'oscuro');await p.evaluate(()=>go('epp'));await p.clock.runFor(1200);await shot(p,'10-pc-oscuro-supervisor');await p.context().close();
  p=await abrir(b,port,'admin',false);await p.evaluate(()=>{go('epp');EPP.tab='cod'});await p.clock.runFor(1200);await p.evaluate(()=>render());await shot(p,'11-pc-admin-codigos');await p.context().close()}
 await b.close();srv.close();console.log(`\n${ok} OK, ${bad} fallos`);process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(1)});
