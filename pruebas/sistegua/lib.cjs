const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const ROOT=process.env.NX_ROOT||'/home/user/V209/nexa',EG='/home/user/V209/pruebas/egress/';
const DATA={maxPlans:30,acts:4,thumbs:8,notifs:60,arqueos:30,descargas:30,mensual:30,caps:{}};
const EXTRA_DIR=process.env.EXTRA_DIR||ROOT+'/apple';
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';if(p==='/version.json'){r.writeHead(200);const _m=fs.readFileSync(path.join(ROOT,'index.html'),'utf8').match(/APP_VER='(v\d+)'/);return r.end(JSON.stringify({v:_m?_m[1]:'v0'}))}let f=path.join(ROOT,p);if(p.startsWith('/proto/'))f=path.join(EXTRA_DIR,p.slice(7));if(!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':p.endsWith('.js')?'text/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':p.endsWith('.woff2')?'font/woff2':'application/octet-stream'});r.end(fs.readFileSync(f))});
const FAKE=fs.readFileSync(EG+'fake_supabase.js','utf8');
async function abrir(b,port,user,mob,css,w){const ctx=await b.newContext(mob?{viewport:{width:w||390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,serviceWorkers:'block'}:{viewport:{width:w||1440,height:900},deviceScaleFactor:1,serviceWorkers:'block'});const page=await ctx.newPage();const errs=[];page.on('pageerror',e=>errs.push(String(e)));page.__errs=errs;
await page.route(/config\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};"}));
await page.route('**/functions/v1/**',r=>r.fulfill({contentType:'application/json',body:'{"ok":true}'}));
await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/,r=>r.abort());
if(css)await page.route(/\/index\.html/,async r=>{const res=await r.fetch();let h=await res.text();h=h.replace('<html ','<html data-theme="light" ').replace('</head>',css.map(c=>`<link rel="stylesheet" href="${c}">`).join('')+'</head>');r.fulfill({response:res,body:h})});
await page.addInitScript(({P})=>{window.__EG=P},{P:{...DATA,user}});await page.addInitScript(FAKE);if(process.env.TEMA)await page.addInitScript(t=>{try{localStorage.setItem('nexa_tema',t)}catch(e){}},process.env.TEMA);
await page.clock.install({time:new Date('2026-11-27T14:00:00Z')});
await page.goto(`http://127.0.0.1:${port}/index.html`);await page.waitForFunction(()=>typeof me!=='undefined'&&me&&db,null,{timeout:60000});await page.clock.runFor(3000);return page}
async function start(){await new Promise(r=>srv.listen(0,'127.0.0.1',r));return {port:srv.address().port,b:await chromium.launch(),stop:()=>srv.close()}}
module.exports={abrir,start};
