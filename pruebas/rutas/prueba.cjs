/* Pruebas funcionales de Rutas y gastos (v683) en el banco local: app real + Supabase falso (SIMULADO, sin red ni datos reales).
   pa_rutas se simula con las reglas de rutas_supervisores.sql (cada quien solo lo suyo; las reales se prueban en test_rutas_sql.sh).
   Uso: node pruebas/rutas/prueba.cjs [capturas]   (con «capturas» guarda imágenes en /tmp/rut-capturas) */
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
 const p00=await abrir(b,port,'admin',false);const US=await p00.evaluate(()=>db.users.map(u=>({id:u.id,role:u.role,region:u.region,branch:u.branch})));
 T(await p00.evaluate(()=>PERMS.admin.views.includes('rut')&&PERMS.supervisor.views.includes('rut')&&!PERMS.sucursal.views.includes('rut')&&!PERMS.visualizador.views.includes('rut')&&!PERMS.comodin.views.includes('rut')),'la pantalla es para supervisores y el administrador (no sucursal, visualizador ni comodín)');
 T(await p00.evaluate(()=>{const v=PERMS.supervisor.views;return v.indexOf('rut')===v.indexOf('epp')+1}),'en el menú del supervisor va después de EPP');
 await p00.context().close();
 const SUP=US.find(u=>u.role==='supervisor').id,SUP2=US.filter(u=>u.role==='supervisor')[1].id;
 let p=await abrir(b,port,SUP,false);await abrirRut(p);
 T(await p.evaluate(()=>!!document.querySelector('.rut-host')&&!!document.querySelector('.rut-host').shadowRoot.querySelector('#xg')),'abre «Rutas y gastos» con la tabla tipo Excel');
 T(await net(p)===1,'al abrir: 1 sola consulta a pa_rutas ('+await net(p)+')');
 await shot(p,'1-pc-vacio');
 await p.fill('#filaNueva','Nebaj');await p.press('#filaNueva','Enter');await p.clock.runFor(100);
 await p.fill('#filaNueva','Sacapulas');await p.press('#filaNueva','Enter');await p.clock.runFor(100);
 T(await p.evaluate(()=>RUT.x.filas.map(f=>f.l).join(',')==='Nebaj,Sacapulas'),'agrega lugares escribiendo en la fila en blanco');
 const cel=async(r,d)=>{const bx=await p.locator(`td.d[data-r="${r}"][data-d="${d}"]`).boundingBox();return[bx.x+bx.width/2,bx.y+bx.height/2]};
 let [x1,y1]=await cel(0,1);let [x2,y2]=await cel(0,4);await p.mouse.move(x1,y1);await p.mouse.down();await p.mouse.move((x1+x2)/2,y1,{steps:3});await p.mouse.move(x2,y2,{steps:4});await p.mouse.up();await p.clock.runFor(100);
 T(await p.evaluate(()=>Object.keys(RUT.x.filas[0].d).join(',')==='1,2,3,4'),'arrastrar con el botón presionado pinta los días 1–4 ('+await p.evaluate(()=>Object.keys(RUT.x.filas[0].d).join(','))+')');
 [x1,y1]=await cel(1,10);await p.mouse.move(x1,y1);[x2,y2]=await cel(1,14);await p.mouse.move(x2,y2,{steps:5});await p.clock.runFor(50);
 T(await p.evaluate(()=>!Object.keys(RUT.x.filas[1].d).length),'pasar el cursor sin presionar no pinta');
 await p.click('[data-p="vac"]');[x1,y1]=await cel(1,21);await p.mouse.click(x1,y1);await p.clock.runFor(50);
 T(await p.evaluate(()=>RUT.x.filas[1].d[21]==='vac'),'otro tipo (Vacaciones) con un clic');
 T(await p.evaluate(()=>{const i=RUT.root.querySelector('input[data-w="1"]');return i.closest("td").colSpan===4&&RUT.root.querySelectorAll('tr.monto td.w0').length>=8}),'el monto de la semana va solo en días hábiles (1–4 dic); sábados y domingos sin ruta en gris '+await p.evaluate(()=>{const i=RUT.root.querySelector('input[data-w="1"]');return i.closest('td').colSpan+'/'+RUT.root.querySelectorAll('tr.monto td.w0').length}));
 await p.click('input[data-w="1"]');await p.keyboard.type('2500');await p.clock.runFor(50);
 T(await p.evaluate(()=>RUT.x.montos[1]===2500&&/2,500/.test(RUT.root.querySelector('#rTot').textContent)&&RUT.root.activeElement&&RUT.root.activeElement.dataset.w==='1'&&!!RUT.root.querySelector('#bGuardar')),'el monto suma en tiempo real al escribir, sin Enter y sin perder el cursor');
 await p.fill('input[data-w="7"]','3000');await p.press('input[data-w="7"]','Tab');await p.clock.runFor(50);
 T(await p.evaluate(()=>RUT.x.montos[1]===2500&&RUT.x.montos[7]===3000),'monto por semana (lunes a domingo)');
 T(await p.evaluate(()=>RUT.sucio&&!!RUT.root.querySelector('#bGuardar')),'con cambios aparece «Guardar» (no hay autoguardado)');
 T(await net(p,'insert')+await net(p,'update')===0,'nada se escribe hasta tocar Guardar');
 await p.click('td[data-mv="1"]');await p.keyboard.type('Sacapulas centro');await p.keyboard.press('Enter');await p.clock.runFor(50);
 T(await p.evaluate(()=>RUT.x.filas[1].l==='Sacapulas centro'),'tipo Excel: clic en el lugar y escribir lo reemplaza');
 await shot(p,'2-pc-con-cambios');
 await p.evaluate(()=>go('plans'));await p.clock.runFor(100);
 T(await p.evaluate(()=>view==='rut'&&RUT.root.querySelector('#velo').classList.contains('on')&&/Guardar los cambios/.test(RUT.root.querySelector('#hoja').textContent)),'al salir con cambios pregunta «¿Guardar los cambios?»');
 await shot(p,'3-pc-pregunta');
 await p.click('#sSi');await p.clock.runFor(500);await p.waitForTimeout(100);await p.clock.runFor(200);
 T(await p.evaluate(()=>view==='plans'),'«Guardar» guarda y sigue a la pantalla elegida');
 T(await net(p,'insert')===1,'1 sola escritura al guardar');
 T(STORE.rows.length===1&&STORE.rows[0].total===5500&&STORE.rows[0].mes==='2026-12'&&STORE.rows[0].filas.length===2,'guardado: diciembre, 2 lugares, total Q5,500');
 await abrirRut(p);T(await p.evaluate(()=>!RUT.sucio&&/Guardado/.test(RUT.root.querySelector('.barra').textContent)),'al volver muestra «Guardado»');
 // descargas
 const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#bXls')]);const fx='/tmp/rut-prueba.xlsx';await dl.saveAs(fx);
 T(dl.suggestedFilename()==='1226 RUTAS DICIEMBRE R'+(await p.evaluate(()=>me.region))+'.xlsx','Excel con nombre «MMAA RUTAS MES R#»: '+dl.suggestedFilename());
 if(SHOTS)fs.copyFileSync(fx,SHOTS+'/'+dl.suggestedFilename());
 await p.click('#bPdf');await p.clock.runFor(100);
 T(await p.evaluate(()=>document.getElementById('rutPdf').classList.contains('on')&&/FECHAS DE RUTA/.test(document.getElementById('rutPdf').textContent)&&/MONTO/i.test(document.getElementById('rutPdf').textContent)),'vista PDF carta con el formato de la hoja');
 await shot(p,'4-pc-pdf');
 { const [dp]=await Promise.all([p.waitForEvent('download'),p.click('#rpDesc')]);await dp.saveAs('/tmp/rut-directo.pdf');const b=fs.readFileSync('/tmp/rut-directo.pdf');
  T(/\.pdf$/.test(dp.suggestedFilename())&&b.slice(0,5).toString()==='%PDF-'&&/%%EOF\s*$/.test(b.toString('latin1')),'«Descargar PDF» baja el archivo directo (sin panel de impresoras): '+dp.suggestedFilename());
  if(SHOTS)fs.copyFileSync('/tmp/rut-directo.pdf',SHOTS+'/directo-'+dp.suggestedFilename());
  T(await p.evaluate(()=>!!document.getElementById('rpImp')&&/Imprimir/.test(document.getElementById('rpImp').textContent)),'botón «Imprimir» aparte en la vista del PDF'); }
 await p.evaluate(()=>{document.body.classList.add('rut-imp')});await p.emulateMedia({media:'print'});await p.pdf({path:'/tmp/rut-prueba.pdf',format:'Letter',landscape:true,printBackground:true});await p.emulateMedia({media:'screen'});
 if(SHOTS)fs.copyFileSync('/tmp/rut-prueba.pdf',SHOTS+'/1226 RUTAS DICIEMBRE.pdf');
 await p.keyboard.press('Escape');await p.clock.runFor(50);T(await p.evaluate(()=>!document.getElementById('rutPdf').classList.contains('on')),'ESC cierra la vista del PDF');
 await p.click('#bGas');await p.clock.runFor(800);await p.waitForTimeout(100);await p.clock.runFor(200);
 T(await p.evaluate(()=>!RUT.root.querySelector('tr.monto')&&!/Monto solicitado/.test(RUT.root.querySelector('.kpis').textContent)&&/Mostrar gastos/.test(RUT.root.querySelector('#bGas').textContent)),'«Quitar gastos» deja solo la programación de rutas');
 await shot(p,'5-pc-sin-gastos');
 await p.click('#bGas');await p.clock.runFor(800);
 T(!p.__errs.length,'sin errores de JavaScript (supervisor PC) '+p.__errs.join(' | '));await p.context().close();
 // otro supervisor no ve nada
 p=await abrir(b,port,SUP2,false);await abrirRut(p);
 T(await p.evaluate(()=>!Object.keys(RUT.rows).length&&!RUT.x.filas.length),'otro supervisor no ve la proyección del primero');await p.context().close();
 // teléfono
 p=await abrir(b,port,SUP,true);await abrirRut(p);
 T(await p.evaluate(()=>RUT.x.filas.length===2),'en el teléfono abre lo guardado');await shot(p,'6-cel-semanas');
 await p.locator('.dia[data-dia="17"]').click();await p.clock.runFor(100);
 T(await p.evaluate(()=>RUT.root.querySelector('#velo').classList.contains('on')),'tocar un día abre la hoja para elegir lugar y tipo');
 await p.locator('[data-l="0"]').click();await p.click('#okD');await p.clock.runFor(100);
 T(await p.evaluate(()=>RUT.x.filas[0].d[17]==='act'&&RUT.sucio),'marca el día desde el teléfono');await shot(p,'7-cel-cambios');
 T(!p.__errs.length,'sin errores de JavaScript (teléfono) '+p.__errs.join(' | '));await p.context().close();
 // borrador al cerrar la página (teléfono: Home / PC: cerrar la pestaña)
 p=await abrir(b,port,SUP,false);await abrirRut(p);await p.fill('input[data-obs="0"]','Llevar formatos');await p.press('input[data-obs="0"]','Tab');await p.clock.runFor(500);
 await p.evaluate(()=>{window.onbeforeunload=null;dispatchEvent(new Event('pagehide'))});
 T(await p.evaluate(()=>!!localStorage.getItem('nx_rut_bor_'+me.id+'_2026-12')),'al cerrar la página con cambios queda el borrador en el equipo');
 p.on('dialog',d=>d.accept());await p.reload();await p.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await p.clock.runFor(3000);await abrirRut(p);
 T(await p.evaluate(()=>RUT.root.querySelector('#velo').classList.contains('on')&&/Quedaron cambios sin guardar/.test(RUT.root.querySelector('#hoja').textContent)),'al volver a Rutas y gastos pregunta «¿Guardar los cambios?»');
 await shot(p,'10-pc-borrador');
 const w0=await net(p,'update');await p.click('#bbSi');await p.clock.runFor(500);await p.waitForTimeout(100);await p.clock.runFor(200);
 T(await net(p,'update')===w0+1&&STORE.rows[0].filas[0].obs==='Llevar formatos'&&await p.evaluate(()=>!localStorage.getItem('nx_rut_bor_'+me.id+'_2026-12')&&!RUT.sucio),'«Guardar» sube el borrador y lo borra del equipo');
 await p.context().close();
 // borrador en la nube: se ve en otro dispositivo
 p=await abrir(b,port,SUP,false);await abrirRut(p);await p.fill('input[data-obs="1"]','Inventario');await p.press('input[data-obs="1"]','Tab');await p.clock.runFor(3500);await p.waitForTimeout(200);await p.clock.runFor(200);
 T(STORE.rows[0].borrador&&STORE.rows[0].borrador.filas[1].obs==='Inventario'&&STORE.rows[0].filas[1].obs!=='Inventario','mientras edita, el borrador sube a la nube sin cambiar lo guardado');
 await p.context().close();
 p=await abrir(b,port,SUP,true);await abrirRut(p);
 T(await p.evaluate(()=>RUT.root.querySelector('#velo').classList.contains('on')&&/Quedaron cambios sin guardar/.test(RUT.root.querySelector('#hoja').textContent)),'en otro dispositivo (teléfono) también pregunta «¿Guardar los cambios?»');
 await shot(p,'11-cel-borrador-otro-equipo');
 await p.click('#bbVer');await p.clock.runFor(200);
 T(await p.evaluate(()=>RUT.sucio&&RUT.x.filas[1].obs==='Inventario'),'«Revisar» carga los cambios del borrador');
 await p.evaluate(()=>{RUT.root.querySelector('#bDescartar')||rutPinta()});await p.evaluate(()=>rutDescartar());await p.clock.runFor(500);await p.waitForTimeout(100);await p.clock.runFor(200);
 T(!STORE.rows[0].borrador,'«Descartar» borra el borrador de la nube');
 T(!p.__errs.length,'sin errores de JavaScript (borrador) '+p.__errs.join(' | '));await p.context().close();
 // interruptor
 p=await abrir(b,port,SUP,false);await p.evaluate(()=>localStorage.setItem('nx_rut','0'));T(await p.evaluate(()=>!PERMS.supervisor.views.includes('rut')),'interruptor nx_rut=0 quita la pantalla');await p.context().close();
 if(SHOTS){p=await abrir(b,port,SUP,false,'oscuro');await abrirRut(p);await shot(p,'8-pc-oscuro');await p.context().close();
  p=await abrir(b,port,SUP,true,'oscuro');await abrirRut(p);await p.evaluate(()=>{RUT.cel='cal';rutPinta()});await shot(p,'9-cel-oscuro-calendario');await p.context().close()}
 await b.close();srv.close();console.log(`\n${ok} OK, ${bad} fallos`);process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(1)});
