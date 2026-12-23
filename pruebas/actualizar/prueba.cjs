// v677 · Aviso «Nueva versión»: al tocar Actualizar se llega a la ÚLTIMA versión (v711 → v720 (varias publicaciones seguidas) de un salto) y el aviso no vuelve.
// Escenarios: normal, HTML lento (> 2.5 s, carrera del service worker), HTML atrasado 8 s respecto a version.json (caso real tras publicar)
// y atrasado 2 min (no recarga y lo dice). Planes (index) + Hotel, Restaurantes, Pisos, Herrería. Solo local; todo lo externo se bloquea.
const {chromium}=require('playwright'),{execSync,spawn}=require('child_process'),fs=require('fs'),path=require('path'),os=require('os');
const NEXA=path.resolve(__dirname,'../../nexa'),T=fs.mkdtempSync(path.join(os.tmpdir(),'upd-'));
const mk=(d,v)=>{execSync(`cp -r "${NEXA}" "${d}"`);const ix=path.join(d,'index.html');fs.writeFileSync(ix,fs.readFileSync(ix,'utf8').replace(/APP_VER='v\d+'/,`APP_VER='${v}'`));
 const sw=path.join(d,'sw.js');fs.writeFileSync(sw,fs.readFileSync(sw,'utf8').replace(/pa-shell-nexacorp-v\d+/,'pa-shell-nexacorp-'+v));fs.writeFileSync(path.join(d,'version.json'),JSON.stringify({v}));
 for(const f of fs.readdirSync(d).filter(f=>f.endsWith('.html'))){const p=path.join(d,f);fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/<meta name="nx-ver" content="[^"]*">/,`<meta name="nx-ver" content="${v}">`))}};
const A=path.join(T,'A'),B=path.join(T,'B');mk(A,'v711');mk(B,'v720');const C=path.join(T,'C');mk(C,'v713');
let fallos=0;const ok=(c,m)=>{console.log((c?'OK    ':'FALLO ')+m);if(!c)fallos++};
async function caso(port,pg,modo){const srv=spawn('node',[path.join(__dirname,'servidor.js'),A,B,String(port),C],{stdio:'ignore'});await new Promise(r=>setTimeout(r,400));
 const U='http://localhost:'+port,app=pg!=='/',SEL=app?'.nxupd .p':'#__upd';const br=await chromium.launch();
 try{const ctx=await br.newContext();await ctx.route(u=>!u.href.startsWith(U),r=>r.abort());const p=await ctx.newPage();
  const ver=()=>p.evaluate(()=>{try{return APP_VER}catch(e){const m=document.querySelector('meta[name="nx-ver"]');return m?m.content:'?'}});
  await fetch(U+'/__set?d=A');await p.goto(U+pg);await p.waitForTimeout(1500);await p.reload();await p.waitForTimeout(2500);
  if(modo==='seguidas'){await fetch(U+'/__set?d=C');await p.evaluate(()=>window.nxCheckUpdate?nxCheckUpdate(true):NXUPD.revisar(true));await p.waitForSelector(SEL,{timeout:20000});
   ok(/v713/.test(await p.textContent(app?'.nxupd':'.nxbox')),`${pg} seguidas: el aviso ofrece v713`);await fetch(U+'/__set?d=B&stale=6000');
   await Promise.all([p.waitForEvent('load',{timeout:60000}),p.click(SEL)]);await p.waitForTimeout(6000);
   ok(await ver()==='v720',`${pg} seguidas: con el aviso de v713 abierto se publicó v720 y un clic lleva directo a v720`);ok(!(await p.isVisible(SEL).catch(()=>false)),`${pg} seguidas: el aviso no vuelve a salir`);return}
  const opt={lento:'&delay=3500',atrasado:'&stale=8000',largo:'&stale=120000'}[modo]||'';await fetch(U+'/__set?d=B'+opt);
  await p.evaluate(()=>window.nxCheckUpdate?nxCheckUpdate(true):NXUPD.revisar(true));await p.waitForSelector(SEL,{timeout:20000});
  const aviso=(await p.textContent(app?'.nxupd':'.nxbox'));ok(/v720/.test(aviso),`${pg} ${modo}: el aviso ofrece la última (v720)`);
  if(modo==='largo'){await p.click(SEL);await p.waitForTimeout(32000);ok(await ver()==='v711',`${pg} largo: no recarga a una versión vieja`);
   ok(/se está publicando/.test(await p.textContent('body')),`${pg} largo: avisa que aún se está publicando`);return}
  await Promise.all([p.waitForEvent('load',{timeout:60000}),p.click(SEL)]);await p.waitForTimeout(6000);
  ok(await ver()==='v720',`${pg} ${modo}: después de Actualizar está en v720 (salto directo)`);
  ok(!(await p.isVisible(SEL).catch(()=>false)),`${pg} ${modo}: el aviso no vuelve a salir`);ok(!/nxv=/.test(p.url()),`${pg} ${modo}: la dirección queda limpia`);
  await fetch(U+'/__set?d=B&delay=4000');await p.goto(U+pg);await p.waitForTimeout(1000);ok(await ver()==='v720',`${pg} ${modo}: al reabrir con red lenta sigue en v720`);
 }catch(e){ok(false,`${pg} ${modo}: ${e.message.split('\n')[0]}`)}finally{await br.close();srv.kill()}}
(async()=>{let port=8790;for(const [pg,m] of [['/','seguidas'],['/hotel.html','seguidas'],['/','normal'],['/','lento'],['/','atrasado'],['/','largo'],['/hotel.html','normal'],['/restaurante.html','atrasado'],['/pisos.html','lento'],['/herreria.html','atrasado'],['/pos.html','normal']])await caso(port++,pg,m);
 fs.rmSync(T,{recursive:true,force:true});console.log(fallos?'FALLOS: '+fallos:'TODO OK');process.exit(fallos?1:0)})();
