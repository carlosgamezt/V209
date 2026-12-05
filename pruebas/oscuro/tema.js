/* NEXA · tema (prototipo): Claro / Oscuro / Automático, guardado en este dispositivo. */
(()=>{const D=document.documentElement,K='nexa_tema',mq=matchMedia('(prefers-color-scheme: dark)');
const leer=()=>{try{return localStorage.getItem(K)||'oscuro'}catch(_){return 'oscuro'}};
const aplicar=()=>{const t=leer(),r=t==='auto'?(mq.matches?'oscuro':'claro'):t;D.dataset.tema=r;D.style.colorScheme=r==='oscuro'?'dark':'light';
 document.querySelectorAll('#nxTema [data-t]').forEach(b=>b.classList.toggle('on',b.dataset.t===t));window.nexaTemaOscuroPasar&&nexaTemaOscuroPasar()};
aplicar();mq.addEventListener('change',aplicar);
addEventListener('DOMContentLoaded',()=>{const w=document.createElement('div');w.id='nxTema';
 w.innerHTML='<a href="index.html" title="Apps">‹ Apps</a><span></span><button data-t="claro">Claro</button><button data-t="oscuro">Oscuro</button><button data-t="auto">Auto</button>';
 const st=document.createElement('style');st.textContent='#nxTema{position:fixed;z-index:2147483000;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 96px);display:flex;align-items:center;gap:3px;padding:4px;border-radius:999px;background:rgba(29,29,31,.86);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);box-shadow:0 8px 24px rgba(0,0,0,.3),0 0 0 .5px rgba(255,255,255,.15);font:600 12px/1 InterVariable,Inter,system-ui,sans-serif;white-space:nowrap}#nxTema a,#nxTema button{all:unset;cursor:pointer;color:#fff;padding:7px 10px;border-radius:999px;opacity:.85}#nxTema span{width:1px;height:16px;background:rgba(255,255,255,.25)}#nxTema button.on{background:#0a84ff;opacity:1}@media(min-width:821px){#nxTema{bottom:20px}}';
 document.head.appendChild(st);document.body.appendChild(w);w.querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{try{localStorage.setItem(K,b.dataset.t)}catch(_){}aplicar()});aplicar()})})();
