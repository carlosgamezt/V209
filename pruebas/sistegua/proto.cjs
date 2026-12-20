const {abrir,start}=require('./lib.cjs');const fs=require('fs');
const OUT=process.argv[2],CSS=process.argv[3]==='base'?null:['apple/nexa-apple-fijo.css','apple/sistegua-apple.css'];fs.mkdirSync(OUT,{recursive:true});
const JOBS=(process.argv[4]||'d:admin:dash,plans,review,nuevo,detalle;m:sucursal:dash,plans,detalle').split(';');
(async()=>{const {port,b,stop}=await start();const p0=await abrir(b,port,'admin');const us=await p0.evaluate(()=>__EG.api.db.__users);await p0.context().close();
for(const j of JOBS){const [dev,rol,vs]=j.split(':');const uid=rol==='admin'?'admin':us.find(u=>u.role===rol).id;const page=await abrir(b,port,uid,dev==='m',CSS);
for(const v of vs.split(',')){if(v==='detalle'){const id=await page.evaluate(()=>db.plans.find(p=>p.acts.some(a=>a.ev))?.id||db.plans[0].id);await page.evaluate(()=>go('plans'));await page.clock.runFor(1500);await page.click('.pc')}else await page.evaluate(x=>go(x),v);await page.clock.runFor(2500);await page.evaluate(()=>scrollTo(0,0));await page.waitForTimeout(600);await page.screenshot({path:`${OUT}/${dev}-${rol}-${v}.png`,fullPage:process.env.FULL==='1'})}
if(page.__errs.length)console.log(rol,page.__errs);await page.context().close()}
await b.close();stop();console.log('ok')})().catch(e=>{console.error(e);process.exit(1)});
