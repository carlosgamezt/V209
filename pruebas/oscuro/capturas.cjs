const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const R='/home/user/art',O='/home/user/artshots';fs.mkdirSync(O,{recursive:true});
const T={html:'text/html',css:'text/css',js:'text/javascript',woff2:'font/woff2',png:'image/png'};
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(R,p);if(!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':T[p.split('.').pop()]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const u=`http://127.0.0.1:${srv.address().port}/`;const b=await chromium.launch();
for(const mob of [1,0])for(const tema of ['oscuro','claro']){const ctx=await b.newContext(mob?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}:{viewport:{width:1440,height:900}});
 await ctx.addInitScript(t=>{localStorage.setItem('nexa_tema',t)},tema);const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(String(e).slice(0,200)));p.on('requestfailed',q=>errs.push('FAIL '+q.url()));
 await p.route(/fonts\.|jsdelivr|unpkg/,r=>r.abort());
 const d=mob?'cel':'pc';
 await p.goto(u);await p.waitForTimeout(400);await p.screenshot({path:`${O}/${d}-${tema}-inicio-apps.png`});
 await p.goto(u+'hotel.html');await p.waitForFunction(()=>typeof ir==='function'&&S.hotel,null,{timeout:20000});await p.waitForTimeout(500);
 for(const [v,t] of [['inicio'],['reservaciones','calendario'],['habitaciones'],['caja','turno']]){await p.evaluate(([v,t])=>ir(v,t),[v,t]);await p.waitForTimeout(400);await p.screenshot({path:`${O}/${d}-${tema}-hotel-${v}.png`})}
 await p.evaluate(()=>checkin(resH().find(r=>["confirmada","tentativa"].includes(r.estado)).id));await p.waitForTimeout(400);await p.screenshot({path:`${O}/${d}-${tema}-hotel-checkin.png`});
 await p.goto(u+'sistegua.html');await p.waitForFunction(()=>typeof me!=='undefined'&&me&&typeof go==='function',null,{timeout:60000});await p.waitForTimeout(2500);
 for(const v of ['dash','plans','review']){await p.evaluate(x=>go(x),v);await p.waitForTimeout(1500);await p.evaluate(()=>scrollTo(0,0));await p.screenshot({path:`${O}/${d}-${tema}-sistegua-${v}.png`})}
 await p.evaluate(()=>go('plans'));await p.waitForTimeout(1200);await p.click('.pc');await p.waitForTimeout(1500);await p.screenshot({path:`${O}/${d}-${tema}-sistegua-detalle.png`});
 console.log(d,tema,errs.filter(e=>!/fonts|jsdelivr|unpkg/.test(e)).slice(0,5));await ctx.close()}
await b.close();srv.close()})().catch(e=>{console.error(e);process.exit(1)});
