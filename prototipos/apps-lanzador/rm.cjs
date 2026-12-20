const {abrir,start}=require('/home/user/V209/pruebas/sistegua/lib.cjs');
(async()=>{const {port,b,stop}=await start();
for(const [dev,mob] of [['pc',false],['cel',true]]){const p=await abrir(b,port,'admin',mob);
await p.evaluate(()=>{window.__PLAT=true;window.__HOTEL=true;go('dash')});await p.clock.runFor(2500);
await p.evaluate(()=>{document.querySelectorAll('body *').forEach(e=>{if(/Nueva versión|está lista/.test(e.textContent)&&e.children.length<8&&getComputedStyle(e).position==='fixed')e.remove()})});await p.waitForTimeout(400);
await p.screenshot({path:`/tmp/lz/proto/antes-${dev}.png`});await p.context().close()}
await b.close();stop()})().catch(e=>{console.error(e);process.exit(1)});
