/* Prototipo · piezas comunes. Los tiempos son SIMULADOS e iguales en los dos lados: 0.6 s para guardar el cobro y 3.2 s para certificar. */
const PT={caso:'bien',t0:0,GUARDAR:600,CERT:3200,TARDA:5000,num:1000};
const espera=ms=>new Promise(z=>setTimeout(z,ms));
const avisa=(nx,x={})=>parent!==window&&parent.postMessage({nx,...x},'*');
const ptLibre=()=>avisa('libre',{ms:Math.round(performance.now()-PT.t0)});
function docDe(r,c){const fa=c.factura;return{estadoFiscal:'certificado',numero:String(++PT.num),serie:'A1B2C3D4',autorizacion:'A1B2C3D4-0000-4000-8000-0000000'+(10000+PT.num),total:fa.monto,receptor:fa.receptor,concepto:fa.concepto,whatsapp:fa.whatsapp}}
/* toque dibujado en la pantalla, dentro del diálogo si está abierto (la capa superior tapa todo lo demás) */
async function toca(sel,texto){const l=[...document.querySelectorAll(sel)].filter(x=>x.offsetParent!==null&&!x.disabled&&(!texto||x.textContent.includes(texto))),b=l[0];if(!b)return false;b.scrollIntoView({block:'nearest'});await espera(60);const q=b.getBoundingClientRect(),d=document.createElement('i');d.className='pt-dedo';d.popover='manual';
  d.style.cssText=`left:${q.left+q.width/2}px;top:${q.top+q.height/2}px;right:auto;bottom:auto;padding:0;border:0;inset:auto;left:${q.left+q.width/2}px;top:${q.top+q.height/2}px`;document.body.append(d);d.showPopover();d.animate([{opacity:0,transform:'scale(1.5)'},{opacity:1,transform:'scale(1)'}],{duration:260,easing:'ease-out'});await espera(380);b.click();await d.animate([{opacity:1},{opacity:0,transform:'scale(1.35)'}],{duration:220,easing:'ease-out',fill:'forwards'}).finished;d.remove();return true}
let corrida=0;
addEventListener('message',async e=>{const m=e.data||{};if(m.caso)PT.caso=m.caso;if(m.tema)nexaTema.poner(m.tema);if(m.play){const n=++corrida;await espera(500);if(n!==corrida)return;await toca('#main [data-paso=cobrar]');await espera(1100);if(await toca('#fCob [type=submit]'))await PT.sigue()}});
S.demo&&setTimeout(()=>{$('#aviso').textContent='PROTOTIPO · Datos ficticios, sin conexión a NEXA';ir('caja');avisa('listo')},150);
