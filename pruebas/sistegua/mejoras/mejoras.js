/* v577 · Mejoras de la auditoría de Planes de Acción (8-dic-2026).
   Sin consultas nuevas a Supabase: todo se calcula con los planes que la app ya tiene cargados y usa las mismas
   funciones de siempre para guardar (prepEv, confirmPlan, setEff, decide, corr, addAct). No cambia datos ni permisos.
   Interruptor: PA_CONFIG.mejoras=false (todos) o localStorage nx_mj='0' (este equipo) vuelve a las pantallas anteriores. */
(()=>{
const MJ=window.MJ={rv:0,
 on(){try{if((window.PA_CONFIG||{}).mejoras===false)return false;return localStorage.getItem('nx_mj')!=='0'}catch(_){return true}},
 full:false};
const T=()=>today(),dd=d=>d?diasEntre(d,T()):null;
const opP=p=>PERMS[me.role].operate&&p.status==='En proceso'&&!ropl(p);
const venTxt=n=>n==null?'':n<0?'Venció hace '+dPl(-n):n===0?'Vence hoy':n===1?'Vence mañana':'Vence en '+dPl(n);
const dotC=n=>n==null?'m':n<0?'r':n<=3?'o':'g';
const btnFoto=(p,i,lab,cls)=>`<label class="mjb ${cls||''}">${lab}<input type="file" accept="image/*" hidden onchange="prepEv('${esc(p.id)}',${i},this.files[0])"></label>`;

/* ---------- 1. Inicio «Hoy» de la sucursal ---------- */
function hoyView(){
 const ps=myPlans(),items=[];
 ps.filter(opP).forEach(p=>p.acts.forEach((a,i)=>{if(['Pendiente','Rechazada'].includes(a.st)&&!a.dr)items.push({p,a,i,d:dd(a.deadline||p.deadline)})}));
 const corr=items.filter(x=>x.a.st==='Rechazada').sort((x,y)=>(x.d??1e9)-(y.d??1e9)),por=items.filter(x=>x.a.st!=='Rechazada').sort((x,y)=>(x.d??1e9)-(y.d??1e9));
 const listos=ps.filter(p=>opP(p)&&p.acts.some(a=>a.dr)),enRev=ps.filter(p=>p.acts.some(a=>a.st==='Enviada')).length,porAut=ps.filter(p=>p.status==='Pendiente de autorización').length;
 const L=ps.map(cumplP).filter(Boolean),ok=L.filter(c=>c.d==null||c.d<=0).length,pct=L.length?Math.round(ok*100/L.length):null;
 const fecha=new Date().toLocaleDateString('es-GT',{weekday:'long',day:'numeric',month:'long'});
 const row=(x,corr_)=>`<div class="mjr"><span class="mjd k-${corr_?'r':dotC(x.d)}"></span><div class="mjt" onclick="verPlan('${esc(x.p.id)}')"><b>${esc(x.a.text)}</b><small>${corr_?'«'+esc(x.a.obs||'Corrección solicitada')+'»':venTxt(x.d)} · ${esc(x.p.id)}</small></div>${btnFoto(x.p,x.i,corr_?'Repetir foto':'Foto',corr_?'red':'')}</div>`;
 const hero=listos.map(p=>{const n=p.acts.filter(a=>a.dr).length,falt=p.acts.filter(a=>['Pendiente','Rechazada'].includes(a.st)&&!a.dr).length;return `<div class="mjhero"><b>${n} foto${n>1?'s':''} lista${n>1?'s':''} para enviar</b><span>${esc(p.id)}${falt?' · faltan '+falt+' actividad'+(falt>1?'es':'')+' de este plan':' · ya puedes enviarlo'}</span>${falt?`<button class="mjbig sec" onclick="verPlan('${esc(p.id)}')">Ver plan</button>`:`<button class="mjbig" onclick="confirmPlan('${esc(p.id)}')">Enviar a revisión</button>`}</div>`}).join('');
 return `<div class="mjhoy"><div class="mjh1"><h1>Hoy</h1><p>${esc(fecha.charAt(0).toUpperCase()+fecha.slice(1))} · ${items.length?items.length+' actividad'+(items.length>1?'es':'')+' por hacer':'sin actividades pendientes'}</p></div>
 ${hero}
 ${corr.length?`<div class="mjhd">Corregir (${corr.length})</div><div class="card mjc">${corr.map(x=>row(x,1)).join('')}</div>`:''}
 ${por.length?`<div class="mjhd"><span>Por hacer (${por.length})</span><span>por fecha límite</span></div><div class="card mjc">${por.map(x=>row(x,0)).join('')}</div>`:''}
 ${!items.length&&!listos.length?`<div class="card mjc mjok"><b>Todo al día</b><small>No tienes actividades pendientes${enRev?'. '+enRev+' plan'+(enRev>1?'es están':' está')+' en revisión.':'.'}</small></div>`:''}
 <div class="card mjc mjpz"><div><b>${pct==null?'Puntualidad':pct+' % a tiempo'}</b><small>${L.length?ok+' de '+L.length+' planes entregados a tiempo':'Aún no hay entregas para medir tu puntualidad'}${enRev?' · '+enRev+' en revisión':''}${porAut?' · '+porAut+' por autorizar':''}</small></div>${pct==null?'':`<div class="mjbar"><i style="width:${pct}%"></i></div>`}</div>
 <button class="sec mjlink" onclick="MJ.full=true;render()">Ver resumen completo</button></div>`}

/* ---------- 3. Qué atender hoy (dashboard de quien revisa) ---------- */
function atender(){
 if(!PERMS[me.role].views.includes('review')&&!PERMS[me.role].views.includes('nuevo'))return '';
 const base=(window.__DBASE||myPlans()).filter(p=>!ropl(p)),L=[];
 const ev=[];base.forEach(p=>p.acts.forEach(a=>{if(a.st==='Enviada')ev.push({p,t:sentT(a)})}));
 if(ev.length&&PERMS[me.role].views.includes('review')){const pl=new Set(ev.map(x=>x.p.id)).size,old=Math.min(...ev.map(x=>x.t||Date.now())),dias=Math.max(0,diasEntre(T(),localIso(old)));L.push(['r',`Revisar ${ev.length} evidencia${ev.length>1?'s':''} de ${pl} plan${pl>1?'es':''}${dias?`; la más antigua lleva ${dPl(dias)} esperando`:''}`,'review','Revisar'])}
 const inf=base.filter(p=>canMail(p)&&!p.sent).length;if(inf)L.push(['r',`${inf} informe${inf>1?'s':''} de Inventarios sin enviar al departamento`,'review','Enviar']);
 const m=new Map();base.forEach(p=>p.acts.forEach(a=>{if(['Pendiente','Rechazada'].includes(a.st)&&!a.dr&&(a.deadline||p.deadline)<T())m.set(p.branch,(m.get(p.branch)||0)+1)}));
 const top=[...m].sort((x,y)=>y[1]-x[1]).slice(0,3);if(top.length)L.push(['o',top.map(([b,n])=>`${esc(b)} (${n})`).join(', ')+': actividades vencidas sin foto de la sucursal','plans','Ver']);
 const aut=base.filter(p=>p.status==='Pendiente de autorización'&&typeof canAuthz==='function'&&canAuthz(p)).length;if(aut)L.push(['o',`${aut} plan${aut>1?'es':''} esperando tu autorización`,'plans','Ver']);
 if(!L.length)return `<div class="card mjat"><b>Qué atender hoy</b><div class="mjr"><span class="mjd k-g"></span><div class="mjt"><b>Sin pendientes por atender</b></div></div></div>`;
 return `<div class="card mjat"><b>Qué atender hoy</b>${L.map(([c,t,v,b])=>`<div class="mjr"><span class="mjd k-${c}"></span><div class="mjt"><b>${t}</b></div><button class="sec mjs" onclick="go('${v}')">${b}</button></div>`).join('')}</div>`}

/* ---------- 4. Detalle: siguiente paso y estado único por actividad ---------- */
window.mjEstado=(p,a)=>{const d=dd(a.deadline||p.deadline);let c,t;
 if(a.st==='Aprobada'){c='g';t='Aprobada'+(a.eff?' · '+a.eff:'')}
 else if(a.dr){c='b';t='Foto lista, sin enviar'}
 else if(a.st==='Enviada'){c='o';const s=sentT(a);t='En revisión'+(s?' desde el '+fdi(localIso(s)):'')}
 else if(a.st==='Rechazada'){c='r';t='Corrección solicitada'}
 else{c=dotC(d);t='Falta foto'+(d==null?'':' · '+venTxt(d).toLowerCase())}
 return `<span class="mjst"><span class="mjd k-${c}"></span>${t}</span>`};
window.mjSig=p=>{if(!MJ.on())return '';const pend=p.acts.filter(a=>['Pendiente','Rechazada'].includes(a.st)&&!a.dr),dr=p.acts.filter(a=>a.dr),rev=p.acts.filter(a=>a.st==='Enviada'),ap=p.acts.filter(a=>a.st==='Aprobada').length,N=p.acts.length;let t,s;
 if(p.status==='Pendiente de autorización'){t='Falta autorizar el plan';s='La sucursal aún no lo ve. Lo autoriza el supervisor de la región.'}
 else if(p.status==='Completado'){t=typeof stl==='function'&&/envío/.test(stl(p))?'Falta enviar el informe a Inventarios':'Plan cerrado';s=`${ap} de ${N} actividades aprobadas.`}
 else if(pend.length){const v=pend.filter(a=>(a.deadline||p.deadline)<T()).length;t=`Falta${pend.length>1?'n':''} ${pend.length} foto${pend.length>1?'s':''} de la sucursal`;s=(v?v+' ya vencida'+(v>1?'s':'')+'. ':'')+(rev.length?rev.length+' en revisión. ':'')+(ap?ap+' aprobada'+(ap>1?'s':'')+'.':'')}
 else if(dr.length){t='La sucursal tiene fotos listas sin enviar';s=me.role==='sucursal'?'Revisa las fotos y envíalas a revisión.':'Aún no las envía a revisión.'}
 else if(rev.length){t=`Falta revisar ${rev.length} evidencia${rev.length>1?'s':''}`;s='La sucursal ya cumplió su parte; el plan espera la revisión.'}
 else return '';
 return `<div class="card mjsig"><small>Siguiente paso</small><b>${t}</b>${s?`<span>${s}</span>`:''}</div>`};

/* ---------- Envolturas (solo si el interruptor está encendido) ---------- */
const _dash=V.dash;V.dash=function(){if(MJ.on()&&me.role==='sucursal'&&!MJ.full)return hoyView();return _dash.apply(this,arguments)};
const _dn=dashNew;dashNew=function(){const h=_dn.apply(this,arguments);if(!MJ.on()||DS.pres||DS.vis||DS.cmp)return h;const i=h.indexOf('<div class="dcx pbi">');return i<0?h:h.slice(0,i)+atender()+h.slice(i)};
const _dec=decide;decide=function(id,i,ok){const p=db.plans.find(x=>x.id===id),a=p&&p.acts[i],b=a&&a.st;const r=_dec.apply(this,arguments);if(a&&a.st!==b)MJ.rv++;return r};

/* ---------- 2. Revisión rápida: motivos, avance y teclas ---------- */
const MOT=['Foto borrosa u oscura','No corresponde a la actividad','No se ve el área completa','Trabajo incompleto','Falta la foto del después'];
function revPost(){
 document.querySelectorAll('textarea[id^="mo-"]').forEach(t=>{if(t.dataset.mj)return;t.dataset.mj=1;const k=t.id.slice(3),c=document.createElement('div');c.className='mjmot';c.innerHTML='<small>Motivo rápido de corrección</small>'+MOT.map(m=>`<button type="button" class="sec">${m}</button>`).join('')+'<button type="button" class="sec">Otro…</button>';
  c.onclick=e=>{const b=e.target.closest('button');if(!b)return;t.style.display='block';if(b.textContent!=='Otro…'){t.value=b.textContent;RVOBS[k]=t.value;c.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b));t.blur()}else t.focus()};t.parentNode.insertBefore(c,t.nextSibling)});
 const h=document.querySelector('main .ph');if(h&&!document.getElementById('mjrvp')){const n=document.querySelectorAll('.rvc').length;h.insertAdjacentHTML('afterend',`<div id="mjrvp" class="mjrvp"><span><b>${MJ.rv}</b> revisada${MJ.rv===1?'':'s'} en esta sesión · <b>${navCount('review')}</b> pendiente${navCount('review')===1?'':'s'}</span><span class="mjk">Teclas: <kbd>1</kbd>–<kbd>4</kbd> eficacia · <kbd>A</kbd> aprobar · <kbd>C</kbd> corrección · <kbd>J</kbd>/<kbd>K</kbd> siguiente/anterior</span></div>`)}}
document.addEventListener('keydown',e=>{if(!MJ.on()||!me||view!=='review'||e.ctrlKey||e.metaKey||e.altKey)return;const tg=e.target;if(tg&&(/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName)||tg.isContentEditable))return;if(document.querySelector('.ov'))return;
 const card=document.querySelector('.rvc.sel')||document.querySelector('.rvc');if(!card)return;const k=e.key.toLowerCase();
 if(/^[1-4]$/.test(k)){const b=card.querySelectorAll('.rve button')[+k-1];if(b){b.click();e.preventDefault()}}
 else if(k==='a'){const b=card.querySelector('.rva button:not(.no)');if(b){b.click();e.preventDefault()}}
 else if(k==='c'){const b=card.querySelector('.rva button.no');if(b){b.click();e.preventDefault()}}
 else if(k==='j'||k==='k'){const it=[...document.querySelectorAll('.rvl .rli')];const i=it.findIndex(x=>x.classList.contains('on'));const n=it[i+(k==='j'?1:-1)];if(n){n.click();e.preventDefault()}}});

/* ---------- 5. Nuevo plan: actividades frecuentes y copiar pendientes ---------- */
const norm=s=>String(s||'').trim().replace(/\s+/g,' ');
function frecuentes(){const m=new Map();myPlans().slice(-300).forEach(p=>p.acts.forEach(a=>{const t=norm(a.text);if(t.length<6||t.length>90)return;const k=t.toLowerCase();const o=m.get(k)||{t,n:0};o.n++;m.set(k,o)}));return [...m.values()].filter(x=>x.n>=2).sort((a,b)=>b.n-a.n).slice(0,8).map(x=>x.t)}
function ponAct(t){let r=[...document.querySelectorAll('#na .arow')].find(x=>!x.querySelector('.at').value.trim());if(!r){addAct();const l=document.querySelectorAll('#na .arow');r=l[l.length-1]}const i=r.querySelector('.at');i.value=t;i.dispatchEvent(new Event('input',{bubbles:true}));try{Draft.save()}catch(_){}}
window.mjAdd=b=>{ponAct(b.dataset.t);b.classList.add('on');b.disabled=true};
window.mjCopy=()=>{const p=mjPrev();if(!p)return;p.acts.filter(a=>['Pendiente','Rechazada'].includes(a.st)).forEach(a=>ponAct(norm(a.text)));const e=document.getElementById('mjcp');if(e)e.remove();toast('Actividades copiadas del plan '+p.id)};
const mjPrev=()=>{const r=($('#nr')||{}).value,b=($('#nb')||{}).value;if(!b)return null;return myPlans().filter(p=>p.branch===b&&String(p.region)===String(r)&&p.acts.some(a=>['Pendiente','Rechazada'].includes(a.st))).sort((x,y)=>String(y.visit).localeCompare(String(x.visit)))[0]||null};
function cpBanner(){const old=document.getElementById('mjcp');if(old)old.remove();const p=mjPrev(),na=document.getElementById('na');if(!p||!na)return;const n=p.acts.filter(a=>['Pendiente','Rechazada'].includes(a.st)).length;
 na.insertAdjacentHTML('beforebegin',`<div id="mjcp" class="mjcp">${esc(p.branch)} tiene ${n} actividad${n>1?'es':''} sin cerrar del plan ${esc(p.id)}. <button type="button" class="sec" onclick="mjCopy()">Copiarla${n>1?'s':''} a este plan</button></div>`)}
function nuevoPost(){const na=document.getElementById('na');if(!na||document.getElementById('mjfq'))return;const f=frecuentes();
 if(f.length)na.insertAdjacentHTML('beforebegin',`<div id="mjfq" class="mjfq"><small>Actividades frecuentes (toca para agregar)</small><div>${f.map(t=>`<button type="button" class="sec" data-t="${esc(t)}" onclick="mjAdd(this)">+ ${esc(t)}</button>`).join('')}</div></div>`);
 const nb=document.getElementById('nb');if(nb&&!nb.dataset.mj){nb.dataset.mj=1;nb.addEventListener('change',cpBanner)}cpBanner()}

/* ---------- 7. Celular: Salir y seguridad dentro de «Cuenta» ---------- */
function cuentaPost(){const h=document.querySelector('#app header.top');if(!h||h.dataset.mj)return;h.dataset.mj=1;const out=h.querySelector('.hout'),sec=[...h.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||'')==='Seguridad de la cuenta');if(!out)return;
 const w=document.createElement('div');w.className='mjcta';const ini=String(me.role==='sucursal'?me.branch:me.name||'').split(/\s+/).map(x=>x[0]||'').join('').slice(0,2).toUpperCase()||'•';
 w.innerHTML=`<button class="sec mjav" aria-label="Cuenta" aria-expanded="false">${esc(ini)}</button><div class="mjmenu" role="menu"><div class="mjwho"><b>${esc(me.name||'')}</b><small>${esc(ROLES[me.role]||'')}${me.role==='sucursal'?' · '+esc(me.branch):''}</small></div></div>`;
 const m=w.querySelector('.mjmenu');if(sec)m.appendChild(sec);m.appendChild(out);h.appendChild(w);const av=w.querySelector('.mjav');
 av.onclick=e=>{e.stopPropagation();const o=w.classList.toggle('open');av.setAttribute('aria-expanded',o)};document.addEventListener('click',e=>{if(!w.contains(e.target))w.classList.remove('open')})}

/* ---------- Después de cada pintado ---------- */
const _r=render;render=function(){if(view!=='dash')MJ.full=false;const r=_r.apply(this,arguments);if(!MJ.on()||!me||!db)return r;try{document.body.classList.add('mj');if(view==='review')revPost();if(view==='nuevo')nuevoPost();cuentaPost()}catch(e){try{nxLog('mejoras: '+(e&&e.message||e))}catch(_){}}return r};
if(typeof me!=='undefined'&&me&&typeof db!=='undefined'&&db)try{render()}catch(_){}
})();
