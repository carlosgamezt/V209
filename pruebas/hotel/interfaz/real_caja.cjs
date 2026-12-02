const {chromium}=require('playwright');const fs=require('fs');const MOCK=fs.readFileSync(__dirname+'/mock_sb.js','utf8');
(async()=>{const b=await chromium.launch();const log=[];let errs=[];process.on('unhandledRejection',e=>{console.log(log.join('\n'),'\nFALLO',e.message.split('\n')[0],errs);process.exit(1)});
async function pagina(mock){const p=await b.newPage({viewport:{width:1440,height:900}});p.on('pageerror',e=>errs.push(e.message));await p.addInitScript(m=>{window.__MOCK=m},mock);
  await p.route('**/config.js',r=>r.fulfill({contentType:'text/javascript',body:MOCK}));await p.route('**/supabase.js',r=>r.fulfill({contentType:'text/javascript',body:''}));await p.goto('http://localhost:8765/hotel.html');await p.waitForTimeout(400);return p}
const p=await pagina({});const w=()=>p.waitForTimeout(250);
await p.evaluate(()=>ir('caja'));log.push('caja cerrada: '+await p.textContent('main .empty h2'));
await p.click('[data-act=abrirCaja]');await p.fill('#fAbr [name=f]','500');await p.click('#fAbr [type=submit]');await w();log.push('abrir: '+await p.textContent('#hotMsg')+' | servidor cajas abiertas: '+await p.evaluate(()=>__db.cajas.filter(c=>!c.cerrada_en).length));
// la estadía en casa de la 101 tiene saldo 500: check-out bloqueado
const r1=await p.evaluate(()=>__db.reservas[0].id);await p.evaluate(id=>checkout(id),r1);log.push('checkout con saldo: '+await p.$$eval('#dlg .dlg-pie button',x=>x.map(e=>e.textContent).join('|')));
await p.click('#dlg [data-paso=cobrar]');await p.fill('#fCob [name=m]','300');await p.click('#fCob [type=submit]');await w();log.push('cobro parcial: '+await p.textContent('#hotMsg')+' | saldo servidor '+await p.evaluate(id=>__cuenta(id).saldo,r1));
// reserva nueva con anticipo
const [pn,un]=await p.evaluate(()=>[sumar(HOY,5),sumar(HOY,6)]);await p.evaluate(()=>{dlg.close();ir('reservaciones');nuevaRes()});await p.fill('#fRes [name=pn]',pn);await p.dispatchEvent('#fRes [name=pn]','change');await p.fill('#fRes [name=un]',un);await p.dispatchEvent('#fRes [name=un]','change');
log.push('anticipo sugerido: '+await p.inputValue('#fRes [name=ant]'));await p.fill('#fRes [name=ant]','200');await p.click('#fRes [type=submit]');await w();
log.push('reserva: '+await p.textContent('#hotMsg')+' | ficha: '+(await p.$$eval('#dlg .line',x=>x.map(e=>e.textContent).filter(t=>/Anticipo|Saldo/.test(t)).join(' / '))));
const rn=await p.evaluate(()=>__db.reservas.slice(-1)[0].id);
// cancelar con más de 48 h: devuelve el anticipo
await p.click('#dlg [data-paso=cancelar]');log.push('política: '+(await p.textContent('#dlg .res-resumen')).replace(/\s+/g,' '));await p.click('#fCan [type=submit]');await w();log.push('cancelada: '+await p.textContent('#hotMsg')+' | servidor: '+await p.evaluate(id=>__db.movimientos.filter(m=>m.reserva_id===id).map(m=>m.tipo+':'+m.monto).join(','),rn));
// check-in con depósito sobre reserva de hoy en la 102
await p.evaluate(()=>{dlg.close();nuevaRes(D().habs.find(h=>h.codigo==='102').id,HOY,HOY)});await p.fill('#fRes [name=ant]','0');await p.click('#fRes [type=submit]');await w();
const rh=await p.evaluate(()=>__db.reservas.slice(-1)[0].id);await p.evaluate(id=>{dlg.close();checkin(id)},rh);if(await p.isVisible('#fIn [name=num]'))await p.fill('#fIn [name=num]','123');await p.check('#fIn [name=firma]');await p.click('#fIn summary');await p.fill('#fIn [name=dep]','600');await p.click('#fIn [type=submit]');await w();
log.push('checkin dep: '+await p.textContent('#hotMsg')+' | depósito servidor '+await p.evaluate(id=>__cuenta(id).dep,rh));
// check-out: aplicar depósito, devolver resto, cerrar
await p.evaluate(id=>checkout(id),rh);log.push('checkout: '+await p.$$eval('#dlg .dlg-pie button',x=>x.map(e=>e.textContent).join('|')));await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-checkout-caja.png'});
await p.click('#dlg [data-paso=aplicarDep]');await w();log.push('tras aplicar: '+await p.$$eval('#dlg .dlg-pie button',x=>x.map(e=>e.textContent).join('|'))+' | servidor saldo '+await p.evaluate(id=>__cuenta(id).saldo,rh)+' dep '+await p.evaluate(id=>__cuenta(id).dep,rh));
await p.click('#dlg [data-paso=devolverDep]');await w();log.push('tras devolver: '+await p.$$eval('#dlg .dlg-pie button',x=>x.map(e=>e.textContent).join('|')));
await p.click('#dlg [data-paso=cerrarOut]');await w();log.push('out: '+await p.textContent('#hotMsg')+' | servidor '+await p.evaluate(id=>__db.reservas.find(r=>r.id===id).estado,rh));
// anular un recibo y cerrar caja
await p.evaluate(()=>ir('caja','movimientos'));log.push('movimientos: '+await p.$$eval('main tbody tr',x=>x.length));await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-caja-movs.png'});
await p.click('main tbody tr');await p.click('#dlg [data-anular]');await p.fill('#fAnu [name=mo]','Error de captura');await p.click('#fAnu [type=submit]');await w();log.push('anular: '+await p.textContent('#hotMsg'));
await p.evaluate(()=>ir('caja','turno'));await p.screenshot({path:(process.env.CAP||'/tmp')+'/real-caja-turno.png'});const esp=await p.evaluate(()=>{const cj=D().cajas[S.hotel];return cj.fondo+movsTurno().filter(m=>!m.anulado&&m.metodo==='Efectivo').reduce((a,m)=>a+m.monto,0)});
await p.click('[data-act=cerrarCaja]');await p.fill('#fCie [name=c]',String(esp));await p.click('#fCie [type=submit]');await w();
log.push('cierre: '+await p.textContent('#hotMsg')+' | servidor esperado '+await p.evaluate(()=>__db.cajas[0].esperado)+' pantalla '+esp+' | cierres '+await p.$$eval('main tbody tr',x=>x.length));
// el check-out de la 101 sigue bloqueado por saldo, con la caja cerrada el cobro avisa
await p.evaluate(id=>checkout(id),r1);await p.click('#dlg [data-paso=cobrar]');await w();log.push('cobro con caja cerrada: '+await p.textContent('#hotMsg'));
// cajero: ve nombre del huésped por la función
const q=await pagina({rol:'hotel.cajero'});await q.evaluate(()=>ir('caja'));log.push('cajero: vista='+await q.evaluate(()=>S.vista)+' nombre='+await q.evaluate(()=>hues(D().reservas[0]?.huesped).nombre)+' solo nombre='+await q.evaluate(()=>!!hues(D().reservas[0]?.huesped).soloNombre));
console.log(log.join('\n'));console.log(errs.length?'ERRORES '+errs.join(' | '):'SIN ERRORES JS');await b.close()})();
