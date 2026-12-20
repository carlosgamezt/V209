/* Capturas de las mejoras v575 con un escenario realista (datos ficticios del banco; nunca producción). Uso: node capturas.cjs DIR [base] */
const {abrir,start}=require('../lib.cjs');const fs=require('fs');const OUT=process.argv[2];fs.mkdirSync(OUT,{recursive:true});
const TX=['Limpieza de área de ventas','Rotulación de precios en góndolas','Orden de bodega y anaqueles','Revisión de cadena de frío','Señalización de seguridad'];
const escena=(TX)=>{const t=today(),add=n=>{const d=new Date();d.setDate(d.getDate()+n);return iso(d)};
 db.plans.forEach((p,k)=>p.acts.forEach((a,i)=>{a.text=TX[(k+i)%TX.length]}));
 const mine=db.plans.filter(p=>p.branch===(me.branch||'')&&String(p.region)===String(me.region||''));
 if(me.role==='sucursal'&&mine[0]){const p=mine[0];p.status='En proceso';p.deadline=add(9);
  p.acts=[{text:'Reparar luminaria del área de cajas',deadline:add(-1),st:'Pendiente',ref:p.acts[0].ref},{text:'Ordenar exhibidor de temporada',deadline:add(2),st:'Pendiente'},{text:'Rotulación de precios en góndola 4',deadline:add(5),st:'Rechazada',obs:'La foto no muestra la góndola completa',ev:p.acts[2]&&p.acts[2].ev},{text:'Actualizar cartelera de turnos',deadline:add(9),st:'Pendiente',dr:1,ev:p.acts[1]&&p.acts[1].ev}]}
 render()};
(async()=>{const {port,b,stop}=await start();const p0=await abrir(b,port,'admin');const us=await p0.evaluate(()=>__EG.api.db.__users);await p0.context().close();
 const J=[['m','sucursal',['dash','detalle']],['d','sucursal',['dash']],['d','admin',['dash','review','nuevo','detalle']],['m','admin',['dash','review','nuevo']]];
 for(const [dev,rol,vs] of J){const uid=rol==='admin'?'admin':us.find(u=>u.role===rol).id;const page=await abrir(b,port,uid,dev==='m');await page.evaluate(escena,TX);await page.clock.runFor(800);
  for(const v of vs){if(v==='detalle'){await page.evaluate(()=>{const p=myPlans().find(p=>p.status==='En proceso'&&p.acts.some(a=>a.st==='Enviada')&&p.acts.some(a=>a.st==='Pendiente'))||myPlans().find(p=>p.status==='En proceso')||myPlans()[0];verPlan(p.id)})}else await page.evaluate(x=>go(x),v);
   await page.clock.runFor(1500);if(v==='nuevo'){await page.evaluate(()=>{const s=document.getElementById('nb');if(s&&s.options.length>1){s.selectedIndex=1;s.dispatchEvent(new Event('change'))}});await page.clock.runFor(500)}
   await page.evaluate(()=>scrollTo(0,0));await page.waitForTimeout(500);await page.screenshot({path:`${OUT}/${dev}-${rol}-${v}.png`,fullPage:process.env.FULL==='1'})}
  if(page.__errs.length)console.log(rol,dev,page.__errs);await page.context().close()}
 await b.close();stop();console.log('ok')})().catch(e=>{console.error(e);process.exit(1)});
