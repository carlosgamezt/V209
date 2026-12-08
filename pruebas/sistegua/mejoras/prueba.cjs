/* Pruebas funcionales de las mejoras v575 (banco local con Supabase falso). */
const {abrir,start}=require('../lib.cjs');let ok=0,bad=0;const T=(c,m)=>{if(c){ok++;console.log('OK   ',m)}else{bad++;console.log('FALLO',m)}};
(async()=>{const {port,b,stop}=await start();const p0=await abrir(b,port,'admin');const us=await p0.evaluate(()=>__EG.api.db.__users);await p0.context().close();const suc=us.find(u=>u.role==='sucursal').id;
 // sucursal: Hoy y foto
 let p=await abrir(b,port,suc,true);
 T(await p.evaluate(()=>!!document.querySelector('.mjhoy')&&/Hoy/.test(document.querySelector('.mjhoy h1').textContent)),'sucursal ve el inicio «Hoy»');
 await p.evaluate(()=>{const pl=myPlans()[0];pl.status='En proceso';pl.acts[0].st='Pendiente';delete pl.acts[0].dr;pl.acts[0].deadline=today();render()});
 T(await p.evaluate(()=>document.querySelectorAll('.mjhoy label.mjb input[type=file]').length>0),'cada actividad pendiente tiene su botón de foto');
 await p.evaluate(()=>{MJ.full=true;render()});T(await p.evaluate(()=>!document.querySelector('.mjhoy')&&!!document.querySelector('main .card')),'«Ver resumen completo» muestra el dashboard anterior');
 await p.evaluate(()=>go('plans'));await p.evaluate(()=>go('dash'));T(await p.evaluate(()=>!!document.querySelector('.mjhoy')),'al volver al inicio aparece «Hoy» otra vez');
 T(await p.evaluate(()=>{const m=document.querySelector('.mjmenu');return !!m&&!!m.querySelector('.hout')}),'celular: Salir dentro del menú Cuenta');
 await p.evaluate(()=>{localStorage.setItem('nx_mj','0');render()});T(await p.evaluate(()=>!document.querySelector('.mjhoy')),'interruptor nx_mj=0: vuelve el dashboard anterior');
 T(!p.__errs.length,'sin errores de JavaScript (sucursal) '+p.__errs.join(' '));await p.context().close();
 // admin: revisión con teclado
 p=await abrir(b,port,'admin');await p.evaluate(()=>go('review'));await p.clock.runFor(800);
 const n0=await p.evaluate(()=>myPlans().reduce((n,p)=>n+p.acts.filter(a=>a.st==='Enviada').length,0));
 await p.keyboard.press('1');await p.clock.runFor(200);await p.keyboard.press('a');await p.clock.runFor(800);
 const n1=await p.evaluate(()=>myPlans().reduce((n,p)=>n+p.acts.filter(a=>a.st==='Enviada').length,0));
 T(n1===n0-1,`teclas 1 + A aprueban una evidencia (${n0} → ${n1})`);T(await p.evaluate(()=>MJ.rv===1),'contador de revisadas en esta sesión = 1');
 await p.evaluate(()=>render());await p.keyboard.press('2');await p.clock.runFor(200);await p.keyboard.press('c');await p.clock.runFor(300);
 T(await p.evaluate(()=>{const c=document.querySelector('.rvc.sel')||document.querySelector('.rvc');const m=c&&c.querySelector('.mjmot');return !!m&&getComputedStyle(m).display!=='none'}),'C abre el motivo y muestra los motivos rápidos');
 await p.evaluate(()=>{const c=document.querySelector('.rvc.sel')||document.querySelector('.rvc');c.querySelector('.mjmot button').click()});await p.keyboard.press('c');await p.clock.runFor(800);
 T(await p.evaluate(()=>myPlans().some(p=>p.acts.some(a=>a.st==='Rechazada'&&a.obs==='Foto borrosa u oscura'))),'motivo rápido + C solicita la corrección con ese motivo');
 // dashboard
 await p.evaluate(()=>go('dash'));await p.clock.runFor(800);T(await p.evaluate(()=>!!document.querySelector('.mjat')),'dashboard: «Qué atender hoy»');
 T(await p.evaluate(()=>{const t=[...document.querySelectorAll('.dkl span')].map(x=>x.textContent);return t.includes('Otro')}),'planes por tipo: tipos distintos cuentan como «Otro»');
 // detalle
 await p.evaluate(()=>go('plans'));await p.clock.runFor(1500);await p.click('.pc');await p.clock.runFor(1500);
 T(await p.evaluate(()=>!!document.querySelector('.mjsig')||!!document.querySelector('.mjst')),'detalle: siguiente paso y estado único');
 T(await p.evaluate(()=>!document.querySelector('main .row > button.no[onclick^="delPlan"]')),'detalle: «Eliminar plan» ya no está junto a «Editar plan»');
 // nuevo plan
 await p.evaluate(()=>{const tx=['Limpieza de área de ventas','Orden de bodega'];db.plans.forEach((p,k)=>p.acts.forEach((a,i)=>a.text=tx[(k+i)%2]));go('nuevo')});await p.clock.runFor(600);
 T(await p.evaluate(()=>document.querySelectorAll('#mjfq button').length===2),'nuevo plan: actividades frecuentes');
 await p.evaluate(()=>document.querySelector('#mjfq button').click());T(await p.evaluate(()=>document.querySelector('#na .at').value==='Limpieza de área de ventas'),'tocar una frecuente la agrega como actividad');
 await p.evaluate(()=>{const s=document.getElementById('nb');s.selectedIndex=1;s.dispatchEvent(new Event('change'))});await p.clock.runFor(300);
 const cp=await p.evaluate(()=>!!document.getElementById('mjcp'));if(cp){await p.evaluate(()=>mjCopy());T(await p.evaluate(()=>document.querySelectorAll('#na .at').length>=2),'copiar pendientes del plan anterior agrega sus actividades')}
 T(!p.__errs.length,'sin errores de JavaScript (admin) '+p.__errs.join(' '));await p.context().close();
 await b.close();stop();console.log(bad?'PRUEBAS MEJORAS CON FALLOS':'PRUEBAS MEJORAS OK',ok,'/',ok+bad);process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(1)});
