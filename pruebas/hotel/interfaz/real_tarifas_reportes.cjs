// NEXA Hotel · modo real (Supabase SIMULADO): Tarifas, temporadas, políticas y Reportes calculados en el servidor (H05)
const {chromium}=require('playwright');const fs=require('fs');const MOCK=fs.readFileSync(__dirname+'/mock_sb.js','utf8');const CAP=(process.env.CAP||'/tmp')+'/';
(async()=>{const b=await chromium.launch();const log=[];let errs=[];const ok=(c,m)=>{if(!c)throw new Error('FALLO '+m);log.push('OK '+m)};
async function pagina(mock){const p=await b.newPage({viewport:{width:1440,height:900}});p.on('pageerror',e=>errs.push(e.message));await p.addInitScript(m=>{window.__MOCK=m},mock);
  await p.route('**/config.js',r=>r.fulfill({contentType:'text/javascript',body:MOCK}));await p.route('**/supabase.js',r=>r.fulfill({contentType:'text/javascript',body:''}));await p.goto('http://localhost:8765/hotel.html');await p.waitForTimeout(400);return p}
try{
const p=await pagina({});const w=()=>p.waitForTimeout(300);
await p.evaluate(()=>{S.tab.gestion='tarifas';ir('gestion')});ok(await p.$('[data-tarifa]'),'Gestión muestra la pestaña Tarifas en modo real');
const tid=await p.evaluate(()=>D().tipos[0].id);
await p.fill(`[data-tarifa="${tid}|alta"]`,'650');await p.fill('#fReg [name=fi]','20');await p.fill('#fReg [name=ln]','3');await p.fill('#fReg [name=lp]','10');
await p.click('[data-act=guardarTarifas]');await w();
const sv=await p.evaluate(()=>({t:__db.tarifas.map(x=>x.temporada+'='+x.precio),p:__db.politicas.map(x=>x.finde_pct+'/'+x.larga_noches+'/'+x.larga_pct)}));
ok(sv.t.join()==='alta=650'&&sv.p.join()==='20/3/10','guardar crea solo la tarifa cambiada y la política del hotel: '+JSON.stringify(sv));
ok(await p.evaluate(t=>D().tarifas[t].alta===650&&D().reglas.finde===20,tid),'al recargar la pantalla usa la tarifa y las reglas del servidor');
await p.fill(`[data-tarifa="${tid}|alta"]`,'700');await p.click('[data-act=guardarTarifas]');await w();
ok(await p.evaluate(()=>__db.tarifas.length===1&&__db.tarifas[0].precio===700&&__db.politicas.length===1),'volver a guardar actualiza (no duplica) tarifa y política');
// temporadas
const [d1,d2,d3]=await p.evaluate(()=>[sumar(HOY,20),sumar(HOY,25),sumar(HOY,22)]);
await p.click('[data-act=nuevaTemp]');await p.fill('#fTemp [name=no]','Fin de año');await p.fill('#fTemp [name=de]',d1);await p.fill('#fTemp [name=ha]',d2);await p.click('#fTemp [type=submit]');await w();
ok(await p.evaluate(()=>D().temporadas.length===1&&__db.temporadas.length===1),'agregar temporada: '+await p.textContent('#hotMsg'));
await p.click('[data-act=nuevaTemp]');await p.fill('#fTemp [name=no]','Choque');await p.fill('#fTemp [name=de]',d3);await p.fill('#fTemp [name=ha]',d3);await p.click('#fTemp [type=submit]');await w();
ok((await p.textContent('#hotErr')).includes('traslapan'),'temporada traslapada: '+await p.textContent('#hotErr'));await p.evaluate(()=>dlg.close());
await p.screenshot({path:CAP+'real-tarifas.png',fullPage:true});
// la cotización de la reservación usa la temporada alta del servidor
ok(await p.evaluate(([t,d])=>precioNoche(t,d),[tid,d1])>=700,'la reservación cotiza con la tarifa alta real dentro de la temporada');
await p.click('[data-act=quitarTemp]');await w();ok(await p.evaluate(()=>D().temporadas.length===0&&__db.temporadas[0].activo===false),'quitar temporada la deja inactiva en el servidor (no se borra)');
// configuración
await p.evaluate(()=>{S.tab.gestion='config';ir('gestion')});await p.fill('#fCfg [name=ant]','40');await p.fill('#fCfg [name=can]','Sin cargo hasta 72 horas antes.');await p.click('#fCfg [type=submit]');await w();
ok(await p.evaluate(()=>__db.politicas[0].anticipo_pct===40&&D().config.anticipo===40&&D().config.cancelacion.includes('72')),'configuración guardada en la política del hotel');
// reportes
await p.evaluate(()=>ir('reportes'));await p.waitForTimeout(500);
const m=await p.$$eval('.metric',x=>x.map(e=>e.querySelector('span').textContent+'='+e.querySelector('strong').textContent).join(', '));
ok(m.includes('Ocupación=')&&m.includes('ADR=')&&!(await p.$('.empty')),'reportes reales: '+m);
ok(await p.evaluate(()=>__log.filter(x=>x.startsWith('rpc reporte_')).length)===4,'los reportes se piden al servidor (4 funciones), sin descargar reservas');
await p.screenshot({path:CAP+'real-reportes.png',fullPage:true});
const dl=p.waitForEvent('download');await p.click('[data-act=exportar]');ok((await dl).suggestedFilename().startsWith('ocupacion-'),'exportar descarga el CSV de ocupación');
// sin H05 en el servidor
const p2=await pagina({sinH05:true});await p2.evaluate(()=>ir('reportes'));await p2.waitForTimeout(400);
ok((await p2.textContent('main')).includes('no disponibles'),'sin H05: Reportes avisa y no falla');
ok(await p2.evaluate(()=>{S.tab.gestion='hoteles';ir('gestion');return !document.querySelector('main').textContent.includes('Tarifas')&&!!document.querySelector('.arbol')}),'sin H05: Gestión oculta Tarifas y sigue funcionando');
// el auditor ve reportes; recepción recibe el aviso del servidor
const p3=await pagina({rol:'hotel.auditor'});await p3.evaluate(()=>ir('reportes'));await p3.waitForTimeout(500);ok(await p3.$('.metric'),'el auditor ve los reportes');
}catch(e){console.log(log.join('\n'));console.log(e.message,errs);process.exit(1)}
console.log(log.join('\n'));console.log(errs.length?'ERRORES JS: '+errs.join(' | '):'SIN ERRORES JS');await b.close();process.exit(errs.length?1:0)})();
