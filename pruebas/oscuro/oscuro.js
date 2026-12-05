/* NEXA · modo oscuro: colores que la app pone por código (gráficas SVG y estilos en línea).
   Misma traducción que generar.py. Al volver a Claro se restauran los valores originales. */
(()=>{const D=document.documentElement;
const PAL=[[3,[255,69,58]],[36,[255,159,10]],[52,[255,214,10]],[135,[48,209,88]],[178,[102,212,207]],[192,[64,200,224]],[218,[10,132,255]],[252,[94,92,230]],[280,[191,90,242]],[345,[255,55,95]]];
const rgb=c=>{c=String(c||'').trim().toLowerCase();if(c==='white')c='#fff';if(c==='black')c='#000';let m=c.match(/^#([0-9a-f]{3,8})$/);if(m){let h=m[1];if(h.length<5)h=[...h].map(x=>x+x).join('');return[0,2,4].map(i=>parseInt(h.substr(i,2),16)).concat(h.length===8?parseInt(h.substr(6,2),16)/255:1)}m=c.match(/^rgba?\(([^)]*)\)/);if(!m)return null;const p=m[1].split(/[\s,\/]+/).map(Number);return[p[0],p[1],p[2],p.length>3?p[3]:1]};
const hsl=([r,g,b])=>{r/=255;g/=255;b/=255;const M=Math.max(r,g,b),n=Math.min(r,g,b),l=(M+n)/2,d=M-n;let h=0;if(d){h=M===r?((g-b)/d)%6:M===g?(b-r)/d+2:(r-g)/d+4;h*=60;if(h<0)h+=360}return[h,l]};
const out=(r,g,b,a)=>a>=.999?`rgb(${r|0},${g|0},${b|0})`:`rgba(${r|0},${g|0},${b|0},${+a.toFixed(3)})`;
const gris=(v,a)=>out(v,v,v+2,a);
const viv=h=>PAL.reduce((m,p)=>{const d=Math.min(Math.abs(p[0]-h),360-Math.abs(p[0]-h));return d<m[0]?[d,p[1]]:m},[999,null])[1];
function mapa(c,papel,soloGris){const x=rgb(c);if(!x)return null;const[r,g,b,a]=x,[h,l]=hsl(x),neu=Math.max(r,g,b)-Math.min(r,g,b)<20;
 if(!neu){if(soloGris)return null;const v=viv(h);if(papel==='texto')return v[2]===255&&v[0]===10?out(64,156,255,a):out(...v,a);if(papel==='linea')return out(...v,l>.8?a*.45:a);return l>.82?out(...v,a*.2):out(...v,a)}
 if(papel==='texto'){if(l>.97)return null;return gris(Math.round(l<=.13?245:l<=.5?245-(l-.13)/.37*93:l<=.75?152-(l-.5)/.25*53:99),a)}
 if(papel==='linea')return l>.97?'#1c1c1e':gris(l>=.9?56:l>=.8?72:99,a);
 if(a<.5&&l<.3)return out(255,255,255,Math.min(1,a*1.6));
 return gris(l>=.985?28:l>=.94?44:l>=.88?58:l>=.75?72:l>=.45?99:58,a)}
const PROPS=[['color','texto'],['background-color','fondo'],['border-color','linea'],['border-top-color','linea'],['border-bottom-color','linea'],['border-left-color','linea'],['border-right-color','linea'],['outline-color','linea']];
const tocados=new Set();
function uno(e){if(e.__osc||(e.closest&&e.closest('svg.kr')))return; /* anillos del dashboard: color por CSS */const svg=e instanceof SVGElement;
 if(svg){const t=/^(text|tspan)$/i.test(e.tagName),f=e.getAttribute('fill'),s=e.getAttribute('stroke');let o={};
  if(f){const n=mapa(f,t?'texto':'fondo',!t);if(n){o.fill=f;e.setAttribute('fill',n)}}
  if(s){const n=mapa(s,'linea',true);if(n){o.stroke=s;e.setAttribute('stroke',n)}}
  if(Object.keys(o).length){e.__osc={a:o};tocados.add(e)}}
 const st=e.getAttribute&&e.getAttribute('style');
 if(st&&/#|rgb|white|black/i.test(st)){let cambio=false;const orig=st;
  for(const[p,papel]of PROPS){const v=e.style.getPropertyValue(p);if(!v)continue;const n=mapa(v,papel,svg&&papel!=='texto');if(n){e.style.setProperty(p,n,e.style.getPropertyPriority(p));cambio=true}}
  const bg=e.style.getPropertyValue('background-image');
  if(cambio){e.__osc=Object.assign(e.__osc||{},{s:orig});tocados.add(e)}}}
function pasar(r){if(D.dataset.tema!=='oscuro')return;const raiz=r&&r.querySelectorAll?r:document;if(raiz.nodeType===1)uno(raiz);raiz.querySelectorAll('[style],svg [fill],svg [stroke]').forEach(uno)}
function restaurar(){for(const e of tocados){const o=e.__osc;if(!o)continue;if(o.a)for(const k in o.a)e.setAttribute(k,o.a[k]);if(o.s!=null)e.setAttribute('style',o.s);e.__osc=null}tocados.clear()}
new MutationObserver(m=>{if(D.dataset.tema!=='oscuro')return;for(const x of m)for(const n of x.addedNodes)if(n.nodeType===1)pasar(n)}).observe(D,{childList:true,subtree:true});
window.nexaTemaOscuroPasar=()=>{if(D.dataset.tema==='oscuro')pasar(document);else restaurar()};
if(document.readyState!=='loading')pasar(document);else addEventListener('DOMContentLoaded',()=>pasar(document))})();
