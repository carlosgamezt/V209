/* PROTOTIPO · capturas de Sistegua en módulos (Supabase falso del banco). Uso: NX_ROOT=/tmp/mp/nexa node pruebas/modulos/capturas.cjs SALIDA */
const {abrir,start}=require('../sistegua/lib.cjs');const fs=require('fs');const OUT=process.argv[2];fs.mkdirSync(OUT,{recursive:true});
const J=process.env.TEMA?[['d','admin','home,pa'],['m','admin','home']]:[['d','admin','home,pa,arq,adm'],['m','admin','home,pa,epp'],['d','supervisor','home,pa'],['m','sucursal','home,pa,arq'],['m','visualizador','home']];
(async()=>{const {port,b,stop}=await start();const p0=await abrir(b,port,'admin');const us=await p0.evaluate(()=>__EG.api.db.__users);await p0.context().close();
for(const [dev,rol,vs] of J){const uid=rol==='admin'?'admin':us.find(u=>u.role===rol).id;const page=await abrir(b,port,uid,dev==='m');await page.clock.runFor(1500);
 for(const v of vs.split(',')){
  if(v!=='home'){await page.evaluate(k=>{if(!document.getElementById('nxap'))nxModHome();document.querySelector(`#nxap .nxmlh[data-m="${k}"]`).click()},v);await page.clock.runFor(1500)}
  else{await page.evaluate(()=>{const o=document.getElementById('nxap');if(!o||!o.classList.contains('nxmodh'))nxModHome()});await page.clock.runFor(1500);await page.waitForTimeout(600)}
  const n=`${OUT}/${dev==='m'?'cel':'pc'}-${rol}-${v}${process.env.TEMA?'-'+process.env.TEMA:''}.png`;await page.screenshot({path:n});console.log(n,await page.evaluate(()=>window.__MOD&&__MOD.k+':'+__MOD.vv.join('|')))}
 if(page.__errs&&page.__errs.length)console.log(rol,page.__errs.slice(0,5));await page.context().close()}
await b.close();stop()})().catch(e=>{console.error(e);process.exit(1)});
