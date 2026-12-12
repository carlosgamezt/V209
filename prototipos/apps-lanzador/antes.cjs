const {abrir,start}=require('/home/user/V209/pruebas/sistegua/lib.cjs');
(async()=>{const {port,b,stop}=await start();
for(const [dev,mob] of [['pc',false],['cel',true]]){const p=await abrir(b,port,'admin',mob);
await p.evaluate(()=>{window.__PLAT=true;window.__HOTEL=true;go('dash')});await p.clock.runFor(2500);await p.waitForTimeout(500);
await p.screenshot({path:`/tmp/lz/antes-${dev}.png`});console.log(dev,p.__errs.slice(0,2));await p.context().close()}
await b.close();stop()})().catch(e=>{console.error(e);process.exit(1)});
