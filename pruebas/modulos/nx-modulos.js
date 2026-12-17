/* PROTOTIPO · Sistegua en módulos: Nexa → Sistegua → módulo (Planes de Acción, Arqueos, EPP, Vacaciones…) → solo las opciones de ese módulo.
   Solo presentación: usa los permisos ya calculados (PERMS → VW) y datos ya cargados (navCount). Cero consultas nuevas.
   Cada usuario ve solo los módulos que su rol ya permite. Interruptor de apagado: localStorage nx_mod=0 (vuelve el menú largo de hoy). */
(function(){
const ON=()=>{try{return localStorage.getItem('nx_mod')!=='0'}catch(_){return true}};
/* Catálogo de módulos. Una vista que no esté aquí sale sola como módulo propio (espacio para lo nuevo). */
const MODS=[
 {k:'pa', n:'Planes de Acción',   s:'Operación',      v:['dash','todo','rev','plans','fin','nuevo','review','hist'],c:['#0071e3','#d6e6fb'],i:'plans',d:'Planes, evidencias e historial'},
 {k:'arq',n:'Arqueos',            s:'Operación',      v:['arqueos'],c:['#b25000','#fbe7c6'],i:'arqueos',d:'Arqueos de caja'},
 {k:'sup',n:'Supervisión mensual',s:'Operación',      v:['sup','datosmes'],c:['#8944ab','#eedcf6'],i:'sup',d:'Guía y datos del mes'},
 {k:'rut',n:'Rutas y gastos',     s:'Operación',      v:['rut'],c:['#0e7490','#d2eef5'],i:'rut',d:'Programación de rutas'},
 {k:'ext',n:'Extintores',         s:'Operación',      v:['ext'],c:['#d70015','#fadadd'],i:'ext',d:'En preparación',pronto:1},
 {k:'vac',n:'Vacaciones',         s:'Personal',       v:['vac'],c:['#0a84ff','#d7e9ff'],i:'vac',d:'Programación del personal'},
 {k:'aus',n:'Ausencias',          s:'Personal',       v:['aus'],c:['#c93400','#fde4d3'],i:'aus',d:'Permisos y suspensiones'},
 {k:'epp',n:'EPP',                s:'Personal',       v:['epp'],c:['#248a3d','#d4f0dc'],i:'epp',d:'Solicitudes de equipo'},
 {k:'vct',n:'Vacantes RR.HH.',    s:'Personal',       v:['vct'],c:['#ad1457','#fbd9e6'],i:'vct',d:'En preparación',pronto:1},
 {k:'adm',n:'Administración',     s:'Administración', v:['suc','users','data','roles'],c:['#5e5ce6','#e2e1fb'],i:'users',d:'Sucursales, usuarios y datos'}];
const IC2={ext:'<path d="M10 7h4v13a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1z"/><path d="M12 7V4h3M12 4 9 3"/><path d="M14 10h2.5a2 2 0 0 1 2 2v3"/>',
 vct:'<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20c0-3.6 2.9-6 6.5-6 1.4 0 2.6.3 3.6.9"/><circle cx="17.5" cy="17" r="3"/><path d="m19.7 19.2 2 2"/>'};
const E=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ico=m=>(IC2[m.i]||(typeof ICO!=='undefined'&&ICO[m.i])||(typeof ICO!=='undefined'&&ICO[m.v[0]])||'');
const icoBig=m=>`<svg viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40" rx="13" fill="${m.c[1]}"/><g transform="translate(12 12)" fill="none" stroke="${m.c[0]}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${ico(m)}</g></svg>`;
const MOV=()=>matchMedia('(max-width:760px)').matches;
let CUR=(()=>{try{return sessionStorage.getItem('nx_mod_cur')||''}catch(_){return''}})();
let FULL=[];               /* vistas completas del rol (antes de filtrar), para armar la pantalla de módulos */
/* módulos del usuario = los que tienen al menos una vista permitida (+ los «en preparación», solo administrador) */
function mis(vw){const usados=new Set();const L=[];
 MODS.forEach(m=>{const vv=vw.filter(v=>m.v.includes(v));vv.forEach(v=>usados.add(v));if(vv.length)L.push({...m,vv});else if(m.pronto&&me&&me.role==='admin')L.push({...m,vv:[]})});
 vw.filter(v=>!usados.has(v)).forEach(v=>L.push({k:'v-'+v,n:(typeof VIEWS!=='undefined'&&VIEWS[v])||v,s:'Otros',v:[v],vv:[v],c:['#0071e3','#d6e6fb'],i:v,d:''}));
 return L}
const firma=L=>L.map(m=>m.k+(ico(m)?'':'?')).join();
const activos=()=>mis(FULL).filter(m=>m.vv.length);
/* lo llama render(): recibe las vistas del rol y devuelve solo las del módulo actual */
window.modVW=function(vw){FULL=vw.slice();if(!ON()||typeof me==='undefined'||!me){window.__MOD=null;return vw}
 const L=activos();if(L.length<2){window.__MOD=null;document.body.classList.remove('nxmodon');return vw}
 let m=L.find(x=>x.k===CUR);if(!m||!m.vv.includes(view))m=L.find(x=>x.vv.includes(view))||m||L[0];
 CUR=m.k;try{sessionStorage.setItem('nx_mod_cur',CUR)}catch(_){}window.__MOD=m;document.body.classList.add('nxmodon');return vw.filter(v=>m.vv.includes(v))};
/* botón ATRÁS: en la primera pantalla del módulo vuelve a la pantalla de módulos (una vez; la segunda pulsación sigue como hoy) */
window.modAtras=function(){const m=window.__MOD;if(!m||window.__nxApB||document.getElementById('nxap'))return false;
 const S=window.__VS||[];const previa=S.some(x=>x!==view&&m.vv.includes(x));if(previa&&view!==m.vv[0])return false;nxModHome();return true};
function cuenta(m){if(m.k!=='pa'||typeof navCount!=='function')return 0;try{return +navCount(me.role==='sucursal'?'todo':'review')||0}catch(_){return 0}}
function sub(m,n){if(m.pronto)return'En preparación';if(m.k==='pa'&&n)return me.role==='sucursal'?`${n} por realizar`:`${n} por revisar`;return m.d||''}
window.nxModHome=function(){try{render()}catch(_){}/* permisos frescos (módulos que cargan después) */if(!window.__MOD)return;const old=document.getElementById('nxap');if(old)old.remove();
 const L=mis(FULL);const secs=[...new Set(L.map(m=>m.s))];
 const nom=me&&me.role==='sucursal'&&me.branch?me.branch:(String((me&&me.name)||'').trim().split(/\s+/)[0]||'');
 const ini=typeof nxIni==='function'?nxIni():'';const apps=typeof nxAppsVarias==='function'&&nxAppsVarias();
 const d=document.createElement('div');d.id='nxap';d.className='full nxmodh';d.dataset.sig=firma(L);d.style.cssText='position:fixed;inset:0';d.setAttribute('role','dialog');d.setAttribute('aria-label','Módulos de Sistegua');
 d.innerHTML=`<div class="nxapbox"><div class="nxtop"><img src="icon-192.png?v=473" alt=""><b>Sistegua</b>${apps?'<button type="button" class="nxmapps" data-apps><svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/></svg><span>Apps</span></button>':''}<button type="button" class="nxav" data-pf aria-label="Mi cuenta">${ini}</button></div>
 <h1>Sistegua</h1><p class="nxhi">${nom?'Hola, '+E(nom)+'. ':''}Elige un módulo.</p>
 ${secs.map((s,i)=>`<h2 class="nxgh${i?'':' nxg1'}">${E(s)}</h2><div class="nxgrid nxmg">${L.filter(m=>m.s===s).map(m=>{const n=cuenta(m);return`<button type="button" class="nxapp nxmod${m.pronto?' nxpronto':''}${m.k===CUR?' cur':''}" data-m="${m.k}" aria-label="${E(m.n)}"><span class="nxic">${icoBig(m)}${n?`<i class="nxbd">${n>99?'99+':n}</i>`:''}</span><span class="nxmn">${E(m.n)}</span><small class="nxms">${E(sub(m,n))}</small></button>`}).join('')}</div>`).join('')}</div>`;
 document.body.appendChild(d);
 d.addEventListener('click',ev=>{const t=ev.target;if(t.closest('[data-pf]')){nxPerfil(t.closest('[data-pf]'));return}if(t.closest('[data-apps]')){nxApps('full');return}
  const b=t.closest('.nxmod');if(!b)return;const m=L.find(x=>x.k===b.dataset.m);if(!m)return;
  if(m.pronto){if(typeof toast==='function')toast(m.n+': módulo en preparación');return}
  window.__nxApB=0;d.remove();CUR=m.k;try{sessionStorage.setItem('nx_mod_cur',CUR)}catch(_){}
  const dest=m.vv.includes(view)?view:(m.vv.includes('dash')?'dash':m.vv[0]);if(dest===view){render();return}navTo(dest)})};
/* barra lateral (PC) y barra inferior (teléfono): «Módulos» + nombre del módulo */
function pintar(){if(typeof me==='undefined'||!me)return;const a=document.querySelector('#app aside');if(!a)return;const m=window.__MOD;
 const t=document.querySelector('header.top .nxapt');if(t&&ON())t.textContent='Sistegua';
 if(!m){a.querySelectorAll('.nxmodx').forEach(x=>x.remove());return}
 const h=a.querySelector('.nxmodh2');if(h&&h.dataset.k===m.k)return;a.querySelectorAll('.nxmodx').forEach(x=>x.remove());
 const lg=a.querySelector('.logo');const box=document.createElement('div');box.className='nxmodx nxmodh2';box.dataset.k=m.k;
 box.innerHTML=`<button type="button" class="nxmodb" title="Ver todos los módulos"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>Módulos</button><div class="nxmodt"><span class="nxmi2">${icoBig(m)}</span><b>${E(m.n)}</b></div>`;
 box.querySelector('.nxmodb').onclick=e=>{e.stopPropagation();nxModHome()};
 if(lg)lg.after(box);else a.prepend(box);
 const w=a.querySelector('.who');const nb=document.createElement('button');nb.type='button';nb.className='nv nxmodx nxmodn';
 nb.innerHTML='<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/></svg><span class="lb" data-s="Módulos">Módulos</span>';
 nb.onclick=e=>{e.stopPropagation();a.classList.remove('open');const o=document.getElementById('nxap');o&&o.classList.contains('nxmodh')?o.remove():nxModHome()};
 a.insertBefore(nb,w)}
/* desde la pantalla Apps, el mosaico de Sistegua abre los módulos */
document.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('#nxap:not(.nxmodh) .nxapp[data-k="sg"]');if(a&&window.__MOD)setTimeout(nxModHome,0)},true);
/* si cambian los permisos ya cargados (p. ej. llega la configuración), la pantalla abierta se actualiza */
function refrescar(){const o=document.querySelector('#nxap.nxmodh');if(o&&window.__MOD&&o.dataset.sig!==firma(mis(FULL))){const y=(o.querySelector('.nxapbox')||{}).scrollTop||0;nxModHome();const n=document.querySelector('#nxap.nxmodh .nxapbox');if(n)n.scrollTop=y}}
/* al entrar: pantalla de módulos una vez por sesión (si no está abierta la de Apps) */
function entrada(){if(!window.__MOD||!me)return;let k='';try{k=sessionStorage.getItem('nx_modh')}catch(_){}if(k===String(me.id))return;
 try{sessionStorage.setItem('nx_modh',String(me.id))}catch(_){}if(location.hash==='#apps'||document.getElementById('nxap'))return;nxModHome()}
let t0=0;new MutationObserver(()=>{if(t0)return;t0=requestAnimationFrame(()=>{t0=0;try{pintar();entrada();refrescar();document.body.classList.toggle('nxmodsel',!!document.querySelector('#nxap.nxmodh'))}catch(_){}})}).observe(document.documentElement,{childList:true,subtree:true});
})();
