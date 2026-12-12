/* NEXA Hotel · ENLACE DE DEMOSTRACIÓN: botón «WhatsApp» en el recibo interno (pedido de Carlos, 9-dic-2026). Solo vista previa.
   Arma el texto del recibo que está en pantalla y abre WhatsApp del propio teléfono o computadora (wa.me) para elegir el contacto: sin servidor, sin costo, sin guardar números. */
(function(){
  const dlg=document.getElementById('dlg');if(!dlg)return;
  function texto(){const r=dlg.querySelector('#recibo');if(!r)return '';const h=(r.querySelector('h2')||{}).textContent||'';const p=(r.querySelector('p')||{}).textContent||'';
    const ls=[...r.querySelectorAll('.line')].map(l=>{const s=l.querySelector('span'),b=l.querySelector('b');const k=s?(s.childNodes[0]||{}).textContent||s.textContent:'';return k&&b?`${k.trim()}: ${b.textContent.trim()}`:''}).filter(Boolean);
    const anul=r.querySelector('.hot-err');return [`*${h.trim()}*`,p.trim(),'',...ls,anul?'\n'+anul.textContent.trim():'','','Recibo interno de Nexa Hotel · no es factura (demostración)'].join('\n').replace(/\n{3,}/g,'\n\n')}
  function poner(){const r=dlg.querySelector('#recibo');if(!r||dlg.querySelector('[data-demo-wa]'))return;const imp=dlg.querySelector('[data-act=imprimir]');if(!imp)return;
    const b=document.createElement('button');b.type='button';b.dataset.demoWa='1';b.textContent='WhatsApp';imp.insertAdjacentElement('afterend',b);
    b.onclick=()=>{const u='https://wa.me/?text='+encodeURIComponent(texto());if(window.__hotDemo)window.__hotDemo.push('a','recibo:whatsapp');const a=document.createElement('a');a.href=u;a.target='_blank';a.rel='noopener noreferrer';document.body.appendChild(a);a.click();a.remove()}}
  new MutationObserver(poner).observe(dlg,{childList:true,subtree:true});
})();
