/* NEXA · modo oscuro: colores dibujados por código (gráficas SVG). Solo grises: los colores de serie se conservan. */
(()=>{const D=document.documentElement;
const rgb=c=>{c=String(c||'').trim().toLowerCase();if(c==='white')c='#fff';let m=c.match(/^#([0-9a-f]{3,8})$/);if(m){let h=m[1];if(h.length<5)h=[...h].map(x=>x+x).join('');return[0,2,4].map(i=>parseInt(h.substr(i,2),16))}m=c.match(/^rgba?\(([^)]*)\)/);return m?m[1].split(/[\s,\/]+/).slice(0,3).map(Number):null};
const gris=v=>`rgb(${v},${v},${v+2})`;
function mapa(c,papel){const x=rgb(c);if(!x||Math.max(...x)-Math.min(...x)>=20)return null;const l=(Math.max(...x)+Math.min(...x))/510;
 if(papel==='texto'){if(l>.97)return null;return gris(Math.round(l<=.13?245:l<=.5?245-(l-.13)/.37*93:l<=.75?152-(l-.5)/.25*53:99))}
 if(papel==='linea')return l>.97?'#1c1c1e':gris(l>=.9?56:l>=.8?72:99);
 return gris(l>=.985?28:l>=.94?44:l>=.88?58:l>=.75?72:99)}
function pasar(r){if(D.dataset.tema!=='oscuro')return;(r.querySelectorAll?r:document).querySelectorAll('svg [fill],svg [stroke],svg[fill],svg[stroke]').forEach(e=>{if(e.__osc)return;e.__osc=1;
 const t=e.tagName.toLowerCase()==='text'||e.tagName.toLowerCase()==='tspan';
 const f=e.getAttribute('fill'),s=e.getAttribute('stroke');
 if(f){const n=mapa(f,t?'texto':'fondo');if(n)e.setAttribute('fill',n)}
 if(s){const n=mapa(s,'linea');if(n)e.setAttribute('stroke',n)}})}
new MutationObserver(m=>{for(const x of m)for(const n of x.addedNodes)if(n.nodeType===1)pasar(n)}).observe(D,{childList:true,subtree:true});
window.nexaTemaOscuroPasar=()=>pasar(document);if(document.readyState!=='loading')pasar(document);else addEventListener('DOMContentLoaded',()=>pasar(document))})();
