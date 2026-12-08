/* v584 · Panel CORE: ATRÁS cierra la ventana (modal) sin salir de la sección; cerrar con el botón no deja entradas de más. Uso: node pruebas/apps/atras_core.cjs */
const {chromium}=require('playwright');const http=require('http'),fs=require('fs'),path=require('path');const ROOT=require('path').resolve(__dirname,'../../nexa');
const srv=http.createServer((q,r)=>{let p=q.url.split('?')[0];const f=path.join(ROOT,p);if(!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':p.endsWith('.html')?'text/html':'text/javascript'});r.end(fs.readFileSync(f))});
(async()=>{await new Promise(r=>srv.listen(0,r));const b=await chromium.launch(),p=await b.newPage();
await p.route(/supabase\.js/,r=>r.fulfill({contentType:'text/javascript',body:"window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({})},schema:()=>({rpc:async()=>({data:null,error:{message:'x'}})})})}"}));
await p.goto('http://localhost:'+srv.address().port+'/core.html#/inicio');await p.waitForTimeout(800);
const r=await p.evaluate(async()=>{if(!document.querySelector('#modal')){const d=document.createElement('div');d.id='modal';document.body.appendChild(d)}const L0=history.length;modal('<p>hola</p>');const a=history.state&&history.state.nxm;history.back();await new Promise(x=>setTimeout(x,300));const c1=!document.querySelector('#modal').innerHTML;
modal('<p>x</p>');modal('');await new Promise(x=>setTimeout(x,300));return {a,c1,hash:location.hash,st:history.state,len:history.length-L0}});
const okk=r.a===1&&r.c1&&r.hash==='#/inicio'&&r.st===null&&r.len===1;console.log((okk?'OK    ':'FALLO ')+'CORE · ATRÁS cierra la ventana y se queda en la sección '+JSON.stringify(r));process.exitCode=okk?0:1;await b.close();srv.close()})();
