const {chromium}=require('playwright');const fs=require('fs');const MOCK=fs.readFileSync(__dirname+'/mock_sb.js','utf8');
(async()=>{const b=await chromium.launch();const log=[];let errs=[];process.on('unhandledRejection',e=>{console.log(log.join('\n'),'\nFALLO',e.message.split('\n')[0],errs);process.exit(1)});
const p=await b.newPage({viewport:{width:1440,height:900}});p.on('pageerror',e=>errs.push(e.message));await p.addInitScript(()=>{window.__MOCK={}});
await p.route('**/config.js',r=>r.fulfill({contentType:'text/javascript',body:MOCK}));await p.route('**/supabase.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
await p.goto('http://localhost:8765/hotel.html');await p.waitForTimeout(400);
await p.evaluate(()=>ir('reservaciones'));log.push('calendario real: '+await p.$$eval('main .tabs button',x=>x.length)+' pestañas, h1='+await p.textContent('main h1'));await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-reservaciones.png'});
const [pn,un]=await p.evaluate(()=>[sumar(HOY,3),sumar(HOY,5)]);
await p.click('[data-act=nuevaRes]');log.push('anticipo visible: '+await p.isVisible('#fRes [name=ant]'));
await p.fill('#fRes [name=pn]',pn);await p.dispatchEvent('#fRes [name=pn]','change');await p.fill('#fRes [name=un]',un);await p.dispatchEvent('#fRes [name=un]','change');
await p.selectOption('#fRes [name=hu]','nuevo');await p.dispatchEvent('#fRes [name=hu]','change');await p.fill('#fRes [name=hun]','Cliente Nuevo Real');await p.fill('#fRes [name=hud]','2999 11111 0101');
log.push('resumen: '+(await p.textContent('#resResumen')).replace(/\s+/g,' '));await p.click('#fRes [type=submit]');await p.waitForTimeout(300);
log.push('aviso: '+await p.textContent('#hotMsg')+' | ficha: '+await p.textContent('#dlg h2'));
log.push('servidor: '+await p.evaluate(()=>JSON.stringify(__db.reservas.slice(-1)[0],['codigo','primera_noche','ultima_noche','estado','total_hospedaje','huesped_id']))+' huésped='+await p.evaluate(()=>__db.huespedes.slice(-1)[0].nombre));
// carrera: otra persona reserva la misma habitación mientras el formulario está abierto
await p.evaluate(()=>dlg.close());await p.click('[data-act=nuevaRes]');await p.fill('#fRes [name=pn]',globalThis.sumarS=await p.evaluate(()=>sumar(HOY,10)));await p.dispatchEvent('#fRes [name=pn]','change');
const hid=await p.inputValue('#selHab');await p.evaluate(([h,d])=>{__db.reservas.push({id:999,empresa_id:'E1',hotel_id:__db.hoteles[0].id,codigo:'R-00999',huesped_id:__db.huespedes[0].id,habitacion_id:Number(h),primera_noche:d,ultima_noche:d,adultos:1,ninos:0,estado:'confirmada',total_hospedaje:0})},[hid,sumarS]);
await p.click('#fRes [type=submit]');await p.waitForTimeout(300);log.push('carrera: '+await p.textContent('#hotErr')+' | opciones ahora sin '+hid+': '+!(await p.$$eval('#selHab option',o=>o.map(x=>x.value))).includes(hid));
// capacidad
await p.fill('#fRes [name=ad]','3');await p.dispatchEvent('#fRes [name=ad]','change');log.push('3 adultos: '+await p.$eval('#selHab',s=>s.options[0].text));
await p.evaluate(()=>dlg.close());
// cancelar la nueva
const nid=await p.evaluate(()=>__db.reservas.find(r=>r.huesped_id===__db.huespedes.slice(-1)[0].id).id);await p.evaluate(id=>fichaRes(id),nid);log.push('botones ficha: '+await p.$$eval('#dlg .dlg-pie button',x=>x.map(e=>e.textContent).join('|')));
await p.click('#dlg [data-paso=cancelar]');await p.click('#fCan [type=submit]');await p.waitForTimeout(300);log.push('cancelada: '+await p.textContent('#hotMsg')+' | servidor: '+await p.evaluate(id=>{const r=__db.reservas.find(x=>x.id===id);return r.estado+' / '+r.motivo},nid));
await p.evaluate(()=>ir('reservaciones','lista'));await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-res-lista.png'});log.push('lista filas: '+await p.$$eval('main tbody tr',x=>x.length));
console.log(log.join('\n'));console.log(errs.length?'ERRORES '+errs.join(' | '):'SIN ERRORES JS');await b.close()})();
