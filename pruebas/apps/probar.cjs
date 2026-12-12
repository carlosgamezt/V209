// v575 · Prueba de interfaz de la pantalla Apps con el Supabase falso del banco (sin producción).
// Uso: node pruebas/apps/probar.cjs <carpeta_capturas>
const {abrir,start}=require('../sistegua/lib.cjs');const fs=require('fs');
const OUT=process.argv[2]||'/tmp/apps-out';fs.mkdirSync(OUT,{recursive:true});
const ok=(c,m)=>{if(!c){console.error('FALLA: '+m);process.exitCode=1}else console.log('ok  '+m)};
const quitarAviso=p=>p.evaluate(()=>document.querySelectorAll('body *').forEach(e=>{if(/está lista/.test(e.textContent)&&e.children.length<8&&getComputedStyle(e).position==='fixed')e.remove()}));
(async()=>{const {port,b,stop}=await start();const p0=await abrir(b,port,'admin');const us=await p0.evaluate(()=>__EG.api.db.__users);await p0.context().close();
for(const [dev,mob] of [['pc',false],['cel',true]]){
 const p=await abrir(b,port,'admin',mob);const PF=mob?'aside .nxpfn':'header .nxav',AP=mob?'aside .nxapn':'header .nxapb';
 ok(!(await p.$('.nxapb')),dev+': sin apps extra no aparece el botón Apps');
 ok(!!(await p.$(PF)),dev+': aparece el botón de Perfil');
 ok(!(await p.$('header >> text=Gastos')),dev+': Gastos ya no está en el encabezado');
 await p.evaluate(()=>{window.__PLAT=true;window.__HOTEL=true;render();nxAppsAuto()});await p.waitForTimeout(400);await quitarAviso(p);
 ok(!!(await p.$('#nxap.full')),dev+': al entrar con 2+ apps se abre la pantalla Apps');
 const n=await p.$$eval('#nxap .nxapp:not(.nxsec)',x=>x.map(e=>e.textContent.replace(/^[0-9+]+/,'')));ok(n.join('|')==='Planes de acción|Hotel|Restaurantes|Pisos|Herrería|Gastos|Demos|Dar acceso|Panel CORE',dev+': apps del creador '+n.join(', '));
 await p.screenshot({path:`${OUT}/${dev}-1-apps.png`});
 await p.click('#nxap .nxapp[data-k=sg]');ok(!(await p.$('#nxap')),dev+': tocar Planes cierra y deja Planes');
 await p.evaluate(()=>nxAppsAuto());ok(!(await p.$('#nxap')),dev+': no vuelve a abrirse en la misma sesión');
 await p.screenshot({path:`${OUT}/${dev}-2-planes.png`});
 await p.click(AP);await p.waitForTimeout(300);ok(!!(await p.$(mob?'#nxap.full':'#nxap.menu')),dev+(mob?': Apps de la barra abre la pantalla Apps':': «Planes ▾» abre Tus apps'));
 await p.screenshot({path:`${OUT}/${dev}-3-cambiar.png`});
 const href=await p.evaluate(()=>{let u=null;const d=Object.getOwnPropertyDescriptor(Location.prototype,'href');return new Promise(r=>{document.querySelector('#nxap .nxapp[data-k=ht]').addEventListener('click',e=>{},{once:true});r(1)})});
 await p.keyboard.press('Escape');ok(!(await p.$('#nxap')),dev+': Escape cierra');
 await p.click(PF);await p.waitForTimeout(300);ok(!!(await p.$('#nxpf')),dev+': iniciales abren Mi cuenta');
 const it=await p.$$eval('#nxpf .nxli',x=>x.map(e=>e.dataset.a));ok(it.includes('push')&&it.includes('salir'),dev+': Mi cuenta tiene '+it.join(', '));
 await p.screenshot({path:`${OUT}/${dev}-4-perfil.png`});
 await p.evaluate(()=>{window.__lgo=0;const o=window.logout;window.logout=()=>{window.__lgo=1}});await p.click('#nxpf [data-a=salir]');ok(await p.evaluate(()=>window.__lgo===1),dev+': Salir llama a logout');
 await p.evaluate(()=>{window.__push=0;Push.enable=()=>{window.__push=1};Push.disableSafe=()=>{window.__push=2}});await p.click(PF);await p.click('#nxpf [data-a=push]');ok(await p.evaluate(()=>window.__push>0),dev+': Avisos activa/desactiva');
 /* v578: botón ATRÁS del teléfono */
 await p.click(PF);await p.waitForTimeout(300);await p.evaluate(()=>history.back());await p.waitForTimeout(600);ok(!(await p.$('#nxpf')),dev+': ATRÁS cierra Mi cuenta');
 await p.click(AP);await p.waitForTimeout(300);await p.evaluate(()=>history.back());await p.waitForTimeout(600);ok(!(await p.$('#nxap')),dev+': ATRÁS cierra Tus apps');
 await p.evaluate(()=>nxApps('full'));await p.click('#nxap h1');await p.evaluate(()=>history.back());await p.waitForTimeout(600);ok(!(await p.$('#nxap'))&&await p.evaluate(()=>!!me),dev+': ATRÁS cierra la pantalla Apps y deja Planes');
 /* v584: pantalla anterior, menú Más y Apps desde el Inicio */
 const vw=()=>p.evaluate(()=>view);const bk=async()=>{await p.evaluate(()=>history.back());await p.waitForTimeout(500)};const tap=()=>p.mouse.click(5,300);
 await p.evaluate(()=>{navTo('dash')});await tap();await p.evaluate(()=>navTo('plans'));await tap();await p.evaluate(()=>navTo('users'));await tap();
 await bk();ok(await vw()==='plans',dev+': ATRÁS desde Usuarios vuelve a Planes (pantalla anterior), no al Inicio');
 await tap();await bk();ok(await vw()==='dash',dev+': ATRÁS otra vez vuelve al Inicio');
 await p.evaluate(()=>{const a=document.querySelector('aside');if(a)a.classList.add('open')});await tap();await p.evaluate(()=>{const a=document.querySelector('aside');if(a)a.classList.add('open')});
 if(await p.$('aside.open')){await bk();ok(!(await p.$('aside.open'))&&await vw()==='dash',dev+': ATRÁS cierra el menú Más')}
 await tap();await bk();ok(!!(await p.$('#nxap.full')),dev+': ATRÁS desde el Inicio abre Apps');
 await p.click('#nxap h1');await bk();ok(!(await p.$('#nxap')),dev+': ATRÁS cierra Apps');
 await tap();await bk();ok(!(await p.$('#nxap'))&&await p.evaluate(()=>/otra vez para salir/.test(document.body.innerText)),dev+': y luego avisa «Presiona atrás otra vez para salir»');
 await p.evaluate(()=>{location.hash='apps'});await p.evaluate(()=>nxAppsAuto());ok(!!(await p.$('#nxap.full')),dev+': volver con #apps abre la pantalla Apps');
 ok(p.__errs.length===0,dev+': sin errores '+p.__errs.join(' '));await p.context().close()}
for(const rol of ['sucursal','supervisor']){const u=us.find(x=>x.role===rol);if(!u)continue;const p=await abrir(b,port,u.id,true);await quitarAviso(p);
 ok(!(await p.$('#nxap')),rol+': entra directo, sin pantalla Apps al entrar');await p.click('aside .nxapn');await p.waitForTimeout(300);ok((await p.$$('#nxap .nxsec')).length>0&&!(await p.$('#nxap .nxapp:not(.nxsec)')),rol+': Apps de la barra muestra sus secciones de Planes');await p.screenshot({path:`${OUT}/cel-${rol}-apps.png`});await p.click('aside .nxapn');await p.waitForTimeout(200);
 await p.click('aside .nxpfn');await p.waitForTimeout(300);ok(!!(await p.$('#nxpf [data-a=salir]')),rol+': Mi cuenta con Salir');
 await p.screenshot({path:`${OUT}/cel-${rol}-perfil.png`});await p.keyboard.press('Escape');await p.screenshot({path:`${OUT}/cel-${rol}.png`});
 ok(p.__errs.length===0,rol+': sin errores '+p.__errs.join(' '));await p.context().close()}
await b.close();stop()})().catch(e=>{console.error(e);process.exit(1)});
