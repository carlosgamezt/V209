const {chromium}=require('playwright');const fs=require('fs');const MOCK=fs.readFileSync(__dirname+'/mock_sb.js','utf8');
(async()=>{const b=await chromium.launch();const log=[];let errs=[];process.on('unhandledRejection',e=>{console.log(log.join('\n'),'\nFALLO',e.message.split('\n')[0],errs);process.exit(1)});
async function pagina(mock,vp={width:1440,height:900}){const p=await b.newPage({viewport:vp});p.on('pageerror',e=>errs.push(e.message));await p.addInitScript(m=>{window.__MOCK=m},mock);
  await p.route('**/config.js',r=>r.fulfill({contentType:'text/javascript',body:MOCK}));await p.route('**/supabase.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
  await p.goto('http://localhost:8765/hotel.html');await p.waitForTimeout(400);return p}
let p=await pagina({});
await p.evaluate(()=>ir('habitaciones'));log.push('real hab: '+await p.$$eval('.hab',x=>x.map(e=>e.querySelector('.hab-num').textContent+':'+e.querySelector('.hab-est').textContent).join(' ')));
log.push('hotel: '+await p.textContent('#hotBtn')+' | grupos: '+await p.$$eval('.hab-grupo h2',x=>x.map(e=>e.textContent).join(' / ')));await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-habitaciones.png'});
await p.click('[data-tab="habitaciones:disponibles"]').catch(async()=>{await p.evaluate(()=>{S.tab.habitaciones='disponibles';ir('habitaciones')})});log.push('disponibles hoy: '+await p.textContent('.disp-res'));
await p.evaluate(()=>{S.tab.habitaciones='cuadricula';ir('habitaciones')});
// limpieza: marcar lista 103 -> update en servidor
const h103=await p.evaluate(()=>D().habs.find(h=>h.codigo==='103').id);await p.click(`[data-hab="${h103}"]`);await p.click('#dlg [data-lista]');await p.waitForTimeout(100);log.push('103 servidor: '+await p.evaluate(id=>__db.habitaciones.find(h=>h.id===id).estado,h103));
// avería en 102
const h102=await p.evaluate(()=>D().habs.find(h=>h.codigo==='102').id);await p.click(`[data-hab="${h102}"]`);await p.click('#dlg [data-bloq]');await p.fill('#fBloq [name=n]','Sin agua caliente');await p.click('#fBloq [type=submit]');await p.waitForTimeout(100);log.push('102 servidor: '+await p.evaluate(id=>JSON.stringify(__db.habitaciones.find(h=>h.id===id),['estado','notas']),h102));
// gestión: tipo, módulo, alta masiva, hotel
await p.evaluate(()=>ir('gestion','habitaciones'));log.push('pestañas gestión: '+await p.$$eval('main>.tabs button',x=>x.map(e=>e.textContent).join('|')));
await p.click('[data-act=nuevoTipo]');await p.fill('#fTipo [name=n]','Suite Júnior');await p.fill('#fTipo [name=c]','3');await p.fill('#fTipo [name=p]','900');await p.click('#fTipo [type=submit]');await p.waitForTimeout(200);
log.push('tipo servidor: '+await p.evaluate(()=>JSON.stringify(__db.tipos_habitacion.map(t=>t.codigo+':'+t.capacidad+':'+t.precio_base))));
await p.click('[data-act=altaMasiva]');await p.fill('#fAlta [name=n]','3');await p.fill('#fAlta [name=a]','1');await p.fill('#fAlta [name=b]','2');await p.click('#fAlta [type=submit]');await p.waitForTimeout(100);log.push('nivel 3 en módulo de 2: '+await p.textContent('#hotErr'));
await p.fill('#fAlta [name=n]','2');await p.fill('#fAlta [name=a]','1');await p.fill('#fAlta [name=b]','3');await p.click('#fAlta [type=submit]');await p.waitForTimeout(100);log.push('201 repetida: '+await p.textContent('#hotErr'));
await p.fill('#fAlta [name=a]','2');await p.fill('#fAlta [name=b]','4');await p.selectOption('#fAlta [name=t]',{label:'Suite Júnior'});await p.click('#fAlta [type=submit]');await p.waitForTimeout(200);log.push('alta: '+await p.textContent('#hotMsg')+' | servidor: '+await p.evaluate(()=>__db.habitaciones.filter(h=>h.codigo>='202').map(h=>h.codigo+'/'+h.tipo+'/'+h.capacidad).join(',')));
await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-gestion-habs.png',fullPage:true});
await p.evaluate(()=>ir('gestion','hoteles'));await p.click('[data-act=nuevoModulo]');await p.fill('#fModulo [name=n]','Cabañas');await p.click('#fModulo [type=submit]');await p.waitForTimeout(150);
await p.click('[data-act=nuevoHotel]');await p.fill('#fHotel [name=n]','Hotel Real Uno');await p.click('#fHotel [type=submit]');await p.waitForTimeout(100);log.push('hotel repetido: '+await p.textContent('#hotErr'));
await p.fill('#fHotel [name=n]','Hotel Lago');await p.click('#fHotel [type=submit]');await p.waitForTimeout(200);log.push('hoteles: '+await p.$$eval('.arbol h2',x=>x.map(e=>e.textContent).join(' | '))+' | módulos: '+await p.evaluate(()=>__db.modulos.map(m=>m.nombre).join(',')));
await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-gestion-hoteles.png',fullPage:true});
await p.click('[data-hotel]:not([data-hotel=""])');await p.waitForTimeout(200);log.push('cambio hotel: '+await p.textContent('#hotBtn')+' habs='+await p.evaluate(()=>D().habs.length));
log.push('estadías real: '+await p.evaluate(()=>{ir('estadias');return document.querySelector('main h2').textContent}));
await p.close();
// servidor rechaza el cambio: se recarga y se muestra el error
p=await pagina({rechazarUpdate:true});await p.evaluate(()=>ir('habitaciones'));const h3=await p.evaluate(()=>D().habs.find(h=>h.codigo==='103').id);await p.click(`[data-hab="${h3}"]`);await p.click('#dlg [data-lista]');await p.waitForTimeout(200);
log.push('rechazo: '+await p.textContent('#hotMsg')+' | estado local: '+await p.evaluate(id=>D().habs.find(h=>h.id===id).estado,h3));await p.close();
// rol limpieza en móvil
p=await pagina({rol:'hotel.limpieza'},{width:390,height:844});log.push('limpieza real: vista='+await p.evaluate(()=>S.vista)+' tareas='+await p.$$eval('.tarea',x=>x.length));await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-390-tareas.png'});await p.close();
// servidor sin H01 y sin esquema expuesto
p=await pagina({sinH01:true});await p.evaluate(()=>ir('habitaciones'));log.push('sin H01: '+await p.textContent('#hotBtn')+' habs='+await p.$$eval('.hab',x=>x.length));await p.close();
p=await pagina({sinExponer:true});await p.evaluate(()=>ir('habitaciones'));log.push('sin exponer: '+await p.textContent('main'));await p.close();
console.log(log.join('\n'));console.log(errs.length?'ERRORES '+errs.join(' | '):'SIN ERRORES JS');await b.close()})();
