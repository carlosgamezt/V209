/* Piezas nuevas que compartirían todas las apps: gesto() para confirmar lo que no se puede deshacer y tira() para deshacer lo que sí. */
const GEST={modo:'mantener',ms:1000,vivos:new Set()};
const calma=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const anima=(el,k,o)=>el&&!calma()?el.animate(k,{easing:'cubic-bezier(.2,.8,.2,1)',duration:200,...o}):null;
/* o = {verbo:'anular', hecho:'Anulado', cosa:'Q 95.00', falta:()=>'Elige el motivo'|'' , ok:fn} */
function gesto(host,o){
  let p=0,an=null,raf=0,act=false,listo=false,x0=0,av=0;const el=document.createElement('button');el.type='button';
  const pinta=v=>{p=Math.max(0,Math.min(1,v));el.style.setProperty('--p',p)};
  const txt=t=>el.querySelectorAll('.g-t').forEach(n=>{n.textContent=t});
  const base=()=>{const f=o.falta&&o.falta();el.classList.toggle('g-no',!!f);el.setAttribute('aria-disabled',!!f);txt(f||(GEST.modo==='mantener'?'Mantén presionado para ':'Desliza para ')+o.verbo+(o.cosa?' '+o.cosa:''))};
  const arma=()=>{cancelAnimationFrame(raf);clearTimeout(av);act=listo=false;el.className='g g-'+GEST.modo;el.innerHTML='<span class="g-c g-t"></span><span class="g-c g-r" aria-hidden="true"><span class="g-t"></span></span>'+(GEST.modo==='deslizar'?'<i class="g-k" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 6l6 6-6 6M13 6l6 6-6 6"/></svg></i>':'');pinta(0);base()};
  const vuelve=()=>{const d=p,t0=performance.now();const f=t=>{const k=Math.min(1,(t-t0)/180);pinta(d*(1-k)*(1-k));if(k<1&&!act)raf=requestAnimationFrame(f)};raf=requestAnimationFrame(f)};
  const fin=()=>{listo=true;act=false;pinta(1);el.classList.add('g-ok');txt(o.hecho+' ✓');try{navigator.vibrate&&navigator.vibrate(25)}catch(_){}setTimeout(()=>o.ok(),calma()?0:320)};
  const empieza=x=>{if(listo||act)return;clearTimeout(av);base();if(el.classList.contains('g-no')){o.pide&&o.pide();return}
    cancelAnimationFrame(raf);act=true;x0=x;if(GEST.modo==='mantener'){txt('Sigue presionando…');const t0=performance.now()-p*GEST.ms,f=t=>{if(!act)return;pinta((t-t0)/GEST.ms);p>=1?fin():raf=requestAnimationFrame(f)};raf=requestAnimationFrame(f)}};
  const mueve=x=>{if(!act||GEST.modo!=='deslizar')return;pinta((x-x0)/(el.clientWidth-56));if(p>=.96)fin()};
  const suelta=()=>{if(!act)return;act=false;const poco=GEST.modo==='mantener'?'Soltaste antes: no se cambió nada':'Llévalo hasta el final';txt(poco);av=setTimeout(()=>{if(!listo&&!act)base()},1600);vuelve()};
  el.addEventListener('pointerdown',e=>{if(e.button)return;if(GEST.modo==='deslizar'&&e.clientX-el.getBoundingClientRect().left>72&&!el.classList.contains('g-no'))return;try{el.setPointerCapture(e.pointerId)}catch(_){}empieza(e.clientX)});
  el.addEventListener('pointermove',e=>mueve(e.clientX));for(const n of['pointerup','pointercancel','lostpointercapture'])el.addEventListener(n,suelta);
  el.addEventListener('contextmenu',e=>e.preventDefault());el.addEventListener('blur',suelta);
  /* teclado: Espacio o Enter sostenidos; en «deslizar», flecha derecha */
  el.addEventListener('keydown',e=>{if(e.key==='ArrowRight'&&GEST.modo==='deslizar'){e.preventDefault();if(!act)empieza(0);if(act){pinta(p+.2);if(p>=.96)fin()}}
    else if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat&&GEST.modo==='mantener')empieza(0)}});
  el.addEventListener('keyup',suelta);
  arma();host.append(el);const yo={el,arma,base:()=>{if(!act&&!listo)base()}};GEST.vivos.add(yo);return yo}
function modoGesto(m){GEST.modo=m;for(const g of GEST.vivos)g.el.isConnected?g.arma():GEST.vivos.delete(g)}
/* aviso con «Deshacer» (6 s; se detiene mientras el dedo o el cursor está encima) */
let tiraT=0;
function tira(texto,deshacer){document.querySelectorAll('.tira').forEach(x=>x.remove());clearTimeout(tiraT);const d=document.createElement('div');d.className='tira';d.setAttribute('role','status');const s=document.createElement('span'),b=document.createElement('button');s.textContent=texto;b.type='button';b.textContent='Deshacer';b.dataset.deshacer='1';d.append(s,b);
  const quita=()=>{clearTimeout(tiraT);const a=anima(d,[{opacity:1},{opacity:0,transform:'translate(-50%,8px)'}],{duration:140,fill:'forwards'});a?a.onfinish=()=>d.remove():d.remove()},cuenta=()=>{clearTimeout(tiraT);tiraT=setTimeout(quita,6000)};
  let ya=false;const des=e=>{e.stopPropagation();if(ya)return;ya=true;quita();deshacer()};b.onclick=des;b.onpointerup=e=>{if(e.pointerType==='touch')des(e)};   /* pointerup: Chrome no manda «click» en el primer toque después de deslizar una fila */
  d.onpointerenter=()=>clearTimeout(tiraT);d.onpointerleave=cuenta;document.body.append(d);anima(d,[{opacity:0,transform:'translate(-50%,14px)'},{opacity:1,transform:'translate(-50%,0)'}],{duration:220});cuenta()}
/* fila que se quita: deslizar a la izquierda (teléfono) o recogerse al tocar «Quitar» */
function recoge(fila,luego){if(!fila||calma())return luego();fila.style.overflow='hidden';const h=fila.offsetHeight;fila.animate([{height:h+'px',opacity:1},{height:0,opacity:0,paddingTop:0,paddingBottom:0}],{duration:170,easing:'cubic-bezier(.2,.8,.2,1)',fill:'forwards'}).onfinish=luego}
function deslizable(fila,quitar){let x0=0,y0=0,dx=0,on=false,id=null;fila.classList.add('desl');
  fila.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'||e.target.closest('input'))return;x0=e.clientX;y0=e.clientY;dx=0;on=false;id=e.pointerId});
  fila.addEventListener('pointermove',e=>{if(e.pointerId!==id)return;const x=e.clientX-x0;if(!on){if(Math.abs(x)<10||Math.abs(x)<Math.abs(e.clientY-y0))return;on=true}
    dx=Math.min(0,x);fila.style.setProperty('--dx',dx+'px');fila.classList.toggle('pasa',-dx>fila.clientWidth*.35)});
  const f=()=>{if(id===null)return;id=null;if(on&&-dx>fila.clientWidth*.35)return quitar();fila.classList.remove('pasa');fila.style.setProperty('--dx','0px')};fila.addEventListener('pointerup',f);fila.addEventListener('pointercancel',f);
  fila.addEventListener('click',e=>{if(on){e.stopPropagation();e.preventDefault();on=false}},true)}
/* − n + en el mismo lugar del ＋ */
const paso=(n,menos,mas,nom)=>`<span class="paso${n?' con':''}">${n?`<button type="button" ${menos} aria-label="Quitar uno de ${nom}">−</button><b aria-live="polite">${n}</b>`:''}<button type="button" ${mas} aria-label="Agregar ${nom}">+</button></span>`;
function pasoAnima(el,antes,ahora){if(!el||antes===ahora)return;if(!antes&&ahora)anima(el,[{clipPath:'inset(0 0 0 calc(100% - 40px) round 20px)'},{clipPath:'inset(0 0 0 0 round 20px)'}],{duration:220});const b=el.querySelector('b');if(b)anima(b,[{transform:`translateY(${ahora>antes?9:-9}px)`,opacity:0},{transform:'none',opacity:1}],{duration:170})}
