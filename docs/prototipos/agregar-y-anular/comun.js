/* solo del prototipo: el dedo que toca durante «Reproducir» y el diálogo con la página que lo contiene */
const espera=ms=>new Promise(z=>setTimeout(z,ms));
const avisa=(nx,x={})=>parent!==window&&parent.postMessage({nx,...x},'*');
const di=t=>avisa('paso',{t});let corrida=0;
const vis=(s,t)=>[...document.querySelectorAll(s)].filter(x=>x.offsetParent!==null&&!x.disabled&&(!t||x.textContent.includes(t)))[0];
function dedo(x,y){const d=document.createElement('i');d.className='pt-dedo';d.popover='manual';d.style.cssText=`inset:auto;left:${x}px;top:${y}px`;document.body.append(d);d.showPopover();d.animate([{opacity:0,transform:'scale(1.5)'},{opacity:1,transform:'none'}],{duration:240,easing:'ease-out'});return d}
const levanta=d=>{d.animate([{opacity:1},{opacity:0,transform:'scale(1.35)'}],{duration:200,fill:'forwards'}).onfinish=()=>d.remove()};
async function acerca(b){const r=b.getBoundingClientRect();if(r.top<70||r.bottom>innerHeight-190){b.scrollIntoView({block:'center',behavior:'smooth'});await espera(520)}}
async function toca(s,t){const b=vis(s,t);if(!b)throw Error('Reproducir: no encontré '+s+' '+(t||''));await acerca(b);const q=b.getBoundingClientRect(),d=dedo(q.left+q.width/2,q.top+q.height/2);await espera(300);b.click();levanta(d);await espera(420)}
/* mantiene o desliza de verdad sobre el control nuevo; parte=.45 suelta antes de tiempo */
async function confirma(parte=1){const b=vis('.g');if(!b)throw Error('Reproducir: falta el gesto');await acerca(b);const q=b.getBoundingClientRect(),y=q.top+q.height/2,desl=GEST.modo==='deslizar',x=desl?q.left+28:q.left+q.width/2,d=dedo(x,y);await espera(280);
  const ev=(n,cx)=>b.dispatchEvent(new PointerEvent(n,{bubbles:true,clientX:cx,clientY:y,pointerId:99}));ev('pointerdown',x);
  if(desl){const w=(q.width-56)*parte;for(let i=1;i<=20;i++){await espera(26);ev('pointermove',x+w*i/20);d.style.left=x+w*i/20+'px'}}else await espera(GEST.ms*parte+60);ev('pointerup',x);levanta(d);await espera(700)}
addEventListener('message',async e=>{const m=e.data||{};if(m.tema&&window.nexaTema)nexaTema.poner(m.tema);if(m.tema)document.documentElement.dataset.temaP=m.tema;if(m.gesto)modoGesto(m.gesto);
  if(m.play){const n=++corrida;await espera(600);if(n!==corrida)return;try{await GUION[m.play]();avisa('fin')}catch(x){console.error(x);avisa('fin')}}});
const GUION={};
