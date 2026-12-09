/* PROTOTIPO barra inferior (teléfono): Inicio · Planes · Nuevo · Evidencias · Apps · Perfil, como la referencia; «Más» pasa a ser la pantalla Apps con un mosaico por sección (Vacaciones, EPP, Ausencias, Arqueos…) además de las otras apps. Solo datos ya cargados, cero consultas. v601 · mosaico Demos (solo el creador): qué vio cada cliente en el enlace de demostración de Hotel (demos.html, H22). v600 · mosaico Herrería (solo el creador; Damián entra directo a herreria.html). v578 · el botón ATRÁS del teléfono cierra Apps y Mi cuenta (estilo en línea que reconoce el manejador v387). v575 · Apps estilo lanzador + menú Perfil. Usa solo datos ya cargados (window.__HOTEL/__PLAT de mi_contexto, navCount): sin consultas nuevas. */
(function(){
const IC={
sg:'<svg viewBox="0 0 48 48"><rect x="10" y="8" width="28" height="34" rx="6" fill="var(--nxb2)"/><rect x="17" y="5" width="14" height="7" rx="3.5" fill="var(--nxb1)"/><path d="M17 26l5 5 9-10" fill="none" stroke="var(--nxb1)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
ht:'<svg viewBox="0 0 48 48"><rect x="5" y="22" width="38" height="13" rx="4" fill="var(--nxi2)"/><rect x="5" y="10" width="5" height="30" rx="2.5" fill="var(--nxi1)"/><circle cx="17" cy="18" r="5" fill="var(--nxi1)"/><path d="M24 22v-5a4 4 0 0 1 4-4h9a6 6 0 0 1 6 6v3z" fill="var(--nxi1)"/><rect x="38" y="33" width="5" height="7" rx="2.5" fill="var(--nxi1)"/></svg>',
hr:'<svg viewBox="0 0 48 48"><rect x="8" y="5" width="5" height="38" rx="2.5" fill="var(--nxt1)"/><rect x="35" y="5" width="5" height="38" rx="2.5" fill="var(--nxt1)"/><rect x="11" y="10" width="26" height="6" rx="2" fill="var(--nxt2)"/><rect x="11" y="21" width="26" height="6" rx="2" fill="var(--nxt2)"/><rect x="11" y="32" width="26" height="6" rx="2" fill="var(--nxt2)"/></svg>',
ga:'<svg viewBox="0 0 48 48"><rect x="6" y="13" width="36" height="27" rx="7" fill="var(--nxg2)"/><path d="M10 14l20-7a3 3 0 0 1 3.8 1.9L35.5 13z" fill="var(--nxg1)"/><rect x="28" y="22" width="14" height="10" rx="5" fill="var(--nxg1)"/><circle cx="33" cy="27" r="2" fill="var(--nxg2)"/></svg>',
dm:'<svg viewBox="0 0 48 48"><rect x="5" y="8" width="38" height="26" rx="6" fill="var(--nxi2)"/><path d="M12 27l7-7 6 5 10-10" fill="none" stroke="var(--nxi1)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><rect x="16" y="37" width="16" height="4" rx="2" fill="var(--nxi1)"/></svg>',
ac:'<svg viewBox="0 0 48 48"><circle cx="19" cy="16" r="8" fill="var(--nxp2)"/><path d="M4 40c0-8 6.7-13 15-13s15 5 15 13z" fill="var(--nxp2)"/><circle cx="36" cy="30" r="9" fill="var(--nxp1)"/><path d="M36 25.5v9M31.5 30h9" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>',
co:'<svg viewBox="0 0 48 48"><rect x="6" y="6" width="16" height="16" rx="5" fill="var(--nxt1)"/><rect x="26" y="6" width="16" height="16" rx="5" fill="var(--nxt2)"/><rect x="6" y="26" width="16" height="16" rx="5" fill="var(--nxt2)"/><rect x="26" y="26" width="16" height="16" rx="5" fill="var(--nxt2)"/><path d="M34 29.5v9M29.5 34h9" stroke="var(--nxt1)" stroke-width="3" stroke-linecap="round"/></svg>'};
const LK='<svg viewBox="0 0 24 24" fill="none" stroke="#86868b" stroke-width="2.4"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const E=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function lista(){const L=[];let b=0;try{if(typeof navCount==='function')b=+navCount('review')||0}catch(_){}
 L.push({k:'sg',n:'Planes de acción',b});
 if(window.__HOTEL)L.push({k:'ht',n:'Hotel',u:'hotel.html'});
 if(window.__PLAT){L.push({k:'hr',n:'Herrería',u:'herreria.html'});L.push({k:'ga',n:'Gastos',u:'gastos.html',lk:1});L.push({k:'dm',n:'Demos',u:'demos.html',lk:1});L.push({k:'ac',n:'Dar acceso',u:'core.html#/acceso'});L.push({k:'co',n:'Panel CORE',u:'core.html'})}
 return L}
window.nxAppsVarias=()=>!!(window.__HOTEL||window.__PLAT);
const MOV=()=>matchMedia('(max-width:760px)').matches;
const PAL={vac:['#0a84ff','#d7e9ff'],epp:['#248a3d','#d4f0dc'],aus:['#d70015','#fadadd'],arqueos:['#b25000','#fbe7c6'],sup:['#8944ab','#eedcf6'],datosmes:['#8944ab','#eedcf6'],hist:['#0e7490','#d2eef5'],suc:['#c93400','#fde4d3'],users:['#0071e3','#d6e6fb'],data:['#3a3a3c','#e5e5ea'],roles:['#5e5ce6','#e2e1fb'],review:['#0071e3','#d6e6fb'],todo:['#0071e3','#d6e6fb'],rev:['#b25000','#fbe7c6'],fin:['#248a3d','#d4f0dc'],plans:['#0071e3','#d6e6fb'],nuevo:['#248a3d','#d4f0dc'],dash:['#0071e3','#d6e6fb']};
/* secciones de Planes que en el teléfono estaban en «Más» (se leen de la barra ya pintada) */
function secciones(){if(!MOV())return[];return[...document.querySelectorAll('#app aside .nv.mo')].map(b=>{const m=/navTo\('([a-z]+)'\)/.exec(b.getAttribute('onclick')||'');const sv=b.querySelector('svg');return m?{k:'s-'+m[1],v:m[1],n:(b.querySelector('.lb')||{}).textContent||m[1],sv:(sv&&sv.innerHTML.trim())||(typeof ICO!=='undefined'&&ICO[m[1]])||''}:null}).filter(Boolean)}
const icSec=x=>{const c=PAL[x.v]||['#0071e3','#d6e6fb'];return`<svg viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40" rx="13" fill="${c[1]}"/><g transform="translate(12 12)" fill="none" stroke="${c[0]}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${x.sv}</g></svg>`};
window.nxHayApps=()=>nxAppsVarias()||secciones().length>0;
/* barra inferior del teléfono: agrega Apps y Perfil a la barra de Planes; «Más» se oculta (su contenido está en Apps) */
function barra(){const a=document.querySelector('#app aside');if(!a||typeof me==='undefined'||!me)return;const on=MOV()&&nxHayApps();document.body.classList.toggle('nxbar',on);if(!on||a.querySelector('.nxapn'))return;
 const w=a.querySelector('.who');const ap=document.createElement('button');ap.type='button';ap.className='nv nxapn';ap.innerHTML='<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/></svg><span class="lb" data-s="Apps">Apps</span>';
 ap.onclick=e=>{e.stopPropagation();a.classList.remove('open');document.getElementById('nxap')?cerrar('nxap'):nxApps('full')};
 const pf=document.createElement('button');pf.type='button';pf.className='nv nxpfn';pf.innerHTML=`<span class="nxav3">${ini()}</span><span class="lb" data-s="Perfil">Perfil</span>`;pf.onclick=e=>{e.stopPropagation();cerrar('nxap');nxPerfil()};
 a.insertBefore(ap,w);a.insertBefore(pf,w);
 a.addEventListener('click',e=>{const b=e.target.closest('.nv');if(b&&!b.classList.contains('nxapn')&&!b.classList.contains('nxpfn'))cerrar('nxap')},true)}
const sync=()=>{try{barra();const op=!!document.querySelector('#nxap.full');const sec=typeof view!=='undefined'&&Array.isArray(window.__MV)&&!window.__MV.includes(view)&&!!document.querySelector('#app aside .nxapn');
 document.body.classList.toggle('nxapon',op||sec)}catch(_){}};
new MutationObserver(sync).observe(document.documentElement,{childList:true,subtree:true});addEventListener('resize',sync);
const tilesApps=(cur)=>lista().map(a=>`<button type="button" class="nxapp${cur&&a.k==='sg'?' cur':''}" data-k="${a.k}" aria-label="${E(a.n)}"><span class="nxic">${IC[a.k]}${a.b?`<i class="nxbd">${a.b>99?'99+':a.b}</i>`:''}${a.lk?`<i class="nxlk">${LK}</i>`:''}</span><span>${E(a.n)}</span></button>`).join('');
const tilesSec=()=>secciones().map(x=>`<button type="button" class="nxapp nxsec" data-v="${x.v}" aria-label="${E(x.n)}"><span class="nxic">${icSec(x)}</span><span>${E(x.n)}</span></button>`).join('');
const tiles=(cur,full)=>{const t=tilesApps(cur),sc=full?tilesSec():'';if(sc&&!nxAppsVarias())return`<div class="nxgrid">${sc}</div>`;return sc?`<h2 class="nxgh nxg1">Planes de acción</h2><div class="nxgrid">${sc}</div><h2 class="nxgh">Otras apps</h2><div class="nxgrid">${t}</div>`:`<div class="nxgrid">${t}</div>`};
const ini=()=>{const n=String((typeof me!=='undefined'&&me&&me.name)||'').trim().split(/\s+/).filter(Boolean);return E(((n[0]||'?')[0]+(n.length>1?n[n.length-1][0]:'')).toUpperCase())};
window.nxIni=ini;
function cerrar(id){const d=document.getElementById(id);if(d)d.remove();document.removeEventListener('keydown',esc)}
function esc(e){if(e.key==='Escape'){cerrar('nxap');cerrar('nxpf')}}
function posicion(box,btn){if(!btn||innerWidth<761)return;const r=btn.getBoundingClientRect();box.style.setProperty('--nxy',(r.bottom+8)+'px');box.style.setProperty('--nxx',Math.max(12,Math.min(r.left,innerWidth-452))+'px')}
window.nxApps=function(modo,btn){cerrar('nxpf');cerrar('nxap');const full=modo==='full';const d=document.createElement('div');d.id='nxap';d.style.cssText='position:fixed;inset:0';d.className=full?'full':'menu';d.setAttribute('role','dialog');d.setAttribute('aria-label','Apps');
 const nom=String((typeof me!=='undefined'&&me&&me.name)||'').trim().split(/\s+/)[0]||'';
 d.innerHTML=full?`<div class="nxapbox"><div class="nxtop"><img src="icon-192.png?v=473" alt=""><b>Nexa</b><button type="button" class="nxav" data-pf aria-label="Mi cuenta">${ini()}</button></div><h1>Apps</h1><p class="nxhi">${nom?'Hola, '+E(nom)+'. ':''}Elige con qué quieres trabajar.</p>${tiles(false,true)}</div>`
  :`<div class="nxdim"></div><div class="nxapbox"><div class="nxgrab"></div><h3 class="nxh3">Tus apps</h3>${tiles(true)}</div>`;
 document.body.appendChild(d);posicion(d,btn);
 d.addEventListener('click',ev=>{const t=ev.target;if(t.closest('[data-pf]')){nxPerfil(t.closest('[data-pf]'));return}const a=t.closest('.nxapp');if(a&&a.dataset.v){cerrar('nxap');navTo(a.dataset.v);return}if(a){const x=lista().find(z=>z.k===a.dataset.k);if(x&&x.u){try{sessionStorage.setItem('nx_desde_apps','1')}catch(_){}location.href=x.u;return}cerrar('nxap');return}if(t.classList.contains('nxdim'))cerrar('nxap')});
 document.addEventListener('keydown',esc);const f=d.querySelector('.nxapp');if(f&&!full)try{f.focus({preventScroll:true})}catch(_){}};
window.nxPerfil=function(btn){cerrar('nxpf');const d=document.createElement('div');d.id='nxpf';d.style.cssText='position:fixed;inset:0';d.setAttribute('role','dialog');d.setAttribute('aria-label','Mi cuenta');
 const st=matchMedia('(display-mode: standalone)').matches||navigator.standalone;const pon=typeof Push!=='undefined'&&!!Push.on;const mfa=typeof MFA!=='undefined'&&!!(MFA.ok&&MFA.ok());
 const rol=(typeof ROLES!=='undefined'&&me&&ROLES[me.role])||'';const ver=(typeof VER_LBL!=='undefined'&&typeof APP_VER!=='undefined')?VER_LBL(APP_VER):'';
 const sub=me&&me.role==='sucursal'&&me.branch?me.branch:rol;
 d.innerHTML=`<div class="nxdim"></div><div class="nxapbox"><div class="nxgrab"></div><div class="nxme"><span class="nxav2">${ini()}</span><div><b>${E(me&&me.name)}</b><small data-a="ver" title="Buscar actualización">${E(sub)}${ver?' · '+E(ver):''}</small></div></div>
 <div class="nxls"><button type="button" class="nxli" data-a="push"><span class="nxmi"><svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/></svg></span><span class="nxt">Avisos en este dispositivo</span><span class="nxsw${pon?' on':''}" role="switch" aria-checked="${pon}"></span></button>
 <div class="nxli nxtema"><span class="nxmi"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg></span><span class="nxt">Apariencia</span><span class="nxseg" role="group" aria-label="Apariencia"><button type="button" data-nx-tema="claro">Claro</button><button type="button" data-nx-tema="oscuro">Oscuro</button><button type="button" data-nx-tema="auto">Auto</button></span></div>
 ${st?'':'<button type="button" class="nxli" data-a="inst"><span class="nxmi"><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg></span><span class="nxt">Instalar Nexa</span><span class="nxch">›</span></button>'}
 ${mfa?'<button type="button" class="nxli" data-a="mfa"><span class="nxmi"><svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/></svg></span><span class="nxt">Seguridad de la cuenta<small>Verificación en dos pasos</small></span><span class="nxch">›</span></button>':''}</div>
 <div class="nxls"><button type="button" class="nxli rojo" data-a="salir"><span class="nxmi"><svg viewBox="0 0 24 24"><path d="M12 3v9"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/></svg></span><span class="nxt">Salir</span></button></div></div>`;
 document.body.appendChild(d);if(btn&&innerWidth>=761){const r=btn.getBoundingClientRect();d.style.setProperty('--nxy',(r.bottom+8)+'px')}
 d.addEventListener('click',ev=>{const t=ev.target;if(t.classList.contains('nxdim')){cerrar('nxpf');return}const a=t.closest('[data-a]');if(!a)return;const k=a.dataset.a;
  if(k==='ver'){typeof nxCheckUpdate==='function'&&nxCheckUpdate(true);return}
  cerrar('nxpf');if(k==='push'){pon?Push.disableSafe():Push.enable()}else if(k==='inst'){window.pwaInstall&&pwaInstall()}else if(k==='mfa'){mfaOpen()}else if(k==='salir'){logout()}});
 document.addEventListener('keydown',esc)};
/* Al entrar: quien tiene 2 o más apps ve la pantalla Apps una vez por sesión; desde Hotel/Gastos/CORE se vuelve con #apps. */
window.nxAppsAuto=function(){try{if(!nxAppsVarias()||typeof me==='undefined'||!me)return;const h=location.hash==='#apps';if(h)history.replaceState(null,'',location.pathname+location.search);
 if(!h&&(sessionStorage.getItem('nx_apps')===String(me.id)||view!=='dash'||(typeof cur!=='undefined'&&cur)))return;sessionStorage.setItem('nx_apps',String(me.id));if(!document.getElementById('nxap'))nxApps('full')}catch(_){}};
})();
