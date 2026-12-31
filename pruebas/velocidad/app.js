/* NEXA · Velocidad (v735, 29-dic-2026, pedido de Carlos): cuánto espera cada rol en cada pantalla de Planes de Acción, medido en silencio en cada equipo.
   Cada equipo manda una vez al día el resumen del día anterior (rangos de tiempo); aquí se juntan. Solo el creador (lo decide el servidor: api.pa_velocidad_listar).
   Una consulta al abrir y otra al cambiar el período o tocar «Actualizar»; sin consultas periódicas. */
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toast=m=>{const t=$('#toast');t.textContent=m;t.classList.add('on');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('on'),3200)};
const gate=(t,h)=>{$('#app').innerHTML=`<div class="gate"><h2>${esc(t)}</h2><p>${h}</p></div>`};
const E=[0,250,500,750,1000,1500,2000,3000,5000,8000,15000,30000];
const PANT={abrir:'Abrir la app',entrar:'Iniciar sesión → primera pantalla',dash:'Dashboard',plans:'Planes',todo:'Planes por realizar',rev:'Planes en revisión',fin:'Planes finalizados',plan:'Detalle del plan',nuevo:'Nuevo plan',review:'Evidencias por revisar',hist:'Historial de evidencias',suc:'Sucursales',users:'Usuarios',data:'Datos',roles:'Roles',arqueos:'Arqueos',sup:'Supervisión mensual',datosmes:'Datos del mes',epp:'Solicitudes de EPP',vac:'Vacaciones STG',aus:'Ausencias STG',enviar:'Enviar evidencias (hasta confirmar)',aprobar:'Aprobar / pedir corrección'};
const ORD=Object.keys(PANT),ACC=['abrir','entrar','enviar','aprobar'];
const ROL={admin:'Administrador',supervisor:'Supervisor',comodin:'Comodín',inventarios:'Inventarios',visualizador:'Visualizador',analista:'Analista',gerencia:'Gerencia',sucursal:'Sucursal'};
const RED={wifi:'Wi-Fi','4g':'Datos 4G','3g':'Datos 3G','2g':'Datos 2G','slow-2g':'Datos muy lentos','?':'Sin dato'};
let sb,D=null,F={dias:7,disp:'',ver:''};
const vacio=()=>E.slice(1).map(()=>0);
function suma(a,b){for(let i=0;i<a.length;i++)a[i]+=+(b&&b[i])||0;return a}
const tot=h=>h.reduce((x,y)=>x+y,0);
/* percentil desde el histograma, interpolando dentro del rango */
function pct(h,q){const n=tot(h);if(!n)return null;let obj=q*n,ac=0;for(let i=0;i<h.length;i++){if(ac+h[i]>=obj&&h[i]){const f=(obj-ac)/h[i];return (E[i]+(E[i+1]-E[i])*Math.min(1,Math.max(0,f)))/1000}ac+=h[i]}return E[E.length-1]/1000}
const fmt=s=>s==null?'—':s<10?s.toFixed(1)+' s':Math.round(s)+' s';
const cls=s=>s==null?'':s<1?'ok':s<=3?'am':'ro';
/* filas de datos → muestras {p,rol,disp,red,ca,usr,suc,reg,h} con los filtros puestos */
function muestras(){const out=[];(D.filas||[]).forEach(r=>{if(F.ver&&r.version!==F.ver)return;const m=(r.datos&&r.datos.m)||{};
  Object.keys(m).forEach(k=>{const [p,disp,red,ca]=k.split('|');if(F.disp&&disp!==F.disp)return;const h=m[k];if(!Array.isArray(h))return;
   out.push({p,rol:r.rol||'?',disp,red:red||'?',ca:ca==='1',usr:r.usuario||'?',suc:r.sucursal||'',reg:r.region||'',dia:r.dia,h:h.slice(0,E.length-1)})})});return out}
function agr(ms,key){const o={};ms.forEach(m=>{const k=key(m);if(k==null)return;o[k]=suma(o[k]||vacio(),m.h)});return o}
function celda(h,extra){const n=h?tot(h):0;if(!n)return `<td class="n vac">—</td>`;const a=pct(h,.5),b=pct(h,.9);return `<td class="n c-${cls(a)}" title="${n} mediciones">${fmt(a)}<small>${fmt(b)}</small>${extra||''}</td>`}
function pintar(){if(!D)return;const ms=muestras(),vers=[...new Set((D.filas||[]).map(r=>r.version).filter(Boolean))].sort().reverse();
 const roles=Object.keys(ROL).filter(r=>ms.some(m=>m.rol===r)).concat([...new Set(ms.map(m=>m.rol))].filter(r=>!ROL[r]));
 const pants=ORD.filter(p=>ms.some(m=>m.p===p)).concat([...new Set(ms.map(m=>m.p))].filter(p=>!PANT[p]));
 const T=agr(ms,m=>m.p+'§'+m.rol),abr=agr(ms,m=>ACC.slice(0,2).includes(m.p)?'x':null).x,cam=agr(ms,m=>ACC.includes(m.p)?null:'x').x;
 const nMed=ms.reduce((a,m)=>a+tot(m.h),0),usrs=new Set(ms.map(m=>m.usr)).size,dias=new Set((D.filas||[]).map(r=>r.dia)).size;
 /* dónde esperan más: abrir/entrar, peor 10 % por sucursal (o por usuario si no es sucursal) */
 const grp={};ms.filter(m=>m.p==='abrir'||m.p==='entrar').forEach(m=>{const k=m.rol==='sucursal'&&m.suc?'S·'+m.suc:'U·'+m.usr;const g=grp[k]||(grp[k]={h:vacio(),u:new Set(),rol:m.rol,reg:m.reg,dp:{},rd:{}});suma(g.h,m.h);g.u.add(m.usr);g.dp[m.disp]=(g.dp[m.disp]||0)+tot(m.h);g.rd[m.red]=(g.rd[m.red]||0)+tot(m.h)});
 const top=o=>Object.entries(o).sort((a,b)=>b[1]-a[1])[0]?.[0];
 const peores=Object.entries(grp).map(([k,g])=>({k,g,p90:pct(g.h,.9),n:tot(g.h)})).filter(x=>x.n>=2).sort((a,b)=>b.p90-a.p90).slice(0,8);
 const porRed=agr(ms.filter(m=>m.p==='abrir'||m.p==='entrar'),m=>m.red),porDisp=agr(ms.filter(m=>m.p==='abrir'||m.p==='entrar'),m=>m.disp),porCa=agr(ms.filter(m=>!ACC.includes(m.p)||m.p==='abrir'),m=>(m.p==='abrir'?'a':'c')+(m.ca?'1':'0'));
 const barras=(o,lab)=>{const L=Object.entries(o).map(([k,h])=>({k,s:pct(h,.5),n:tot(h)})).filter(x=>x.n).sort((a,b)=>a.s-b.s),mx=Math.max(1,...L.map(x=>x.s));
  return L.length?L.map(x=>`<div class="br"><span>${esc(lab(x.k))}</span><span class="tr"><i class="b-${cls(x.s)}" style="width:${Math.max(4,x.s/mx*100)}%"></i></span><span class="n">${fmt(x.s)}</span></div>`).join(''):'<p class="vacio">Sin datos con estos filtros.</p>'};
 const seg=(g,ops,val)=>`<div class="seg" data-g="${g}">${ops.map(([v,t])=>`<button data-v="${esc(v)}" class="${String(val)===String(v)?'on':''}">${esc(t)}</button>`).join('')}</div>`;
 const ca=(k)=>porCa[k]?pct(porCa[k],.5):null;
 $('#app').innerHTML=`<header><h1>Velocidad</h1><span data-nxv></span></header>
 <p class="sub">Planes de Acción · cuánto esperan tus usuarios en cada pantalla, por rol. Se mide en silencio en cada equipo y llega una vez al día (el resumen de ayer).</p>
 <div class="fila filt">${seg('dias',[[7,'7 días'],[30,'30 días'],[90,'90 días']],F.dias)}${seg('disp',[['','Todos'],['c','Celular'],['p','PC']],F.disp)}${vers.length>1?seg('ver',[['','Todas']].concat(vers.slice(0,4).map(v=>[v,v])),F.ver):''}<button class="btn sec peq" data-a="act">Actualizar</button></div>
 ${D.activo===false?'<div class="card aviso"><b>La medición está apagada.</b> Los equipos no anotan nada hasta que la enciendas abajo.</div>':''}
 ${!nMed?`<div class="card vacio"><b>Aún no hay mediciones${F.disp||F.ver?' con estos filtros':''}.</b><br>Cada celular o PC manda el resumen de un día la primera vez que abre Nexa al día siguiente. Los primeros datos aparecen mañana.</div>`:`
 <div class="kpis">
  <div class="card"><div class="k">Abrir la app (lo normal)</div><div class="v ${cls(pct(abr||vacio(),.5))}">${fmt(abr&&pct(abr,.5))}</div><div class="k">mediana, abrir o iniciar sesión</div></div>
  <div class="card"><div class="k">Cambiar de pantalla</div><div class="v ${cls(cam&&pct(cam,.5))}">${fmt(cam&&pct(cam,.5))}</div><div class="k">mediana, todos los roles</div></div>
  <div class="card"><div class="k">Los días malos (peor 10 %)</div><div class="v ${cls(abr&&pct(abr,.9))}">${fmt(abr&&pct(abr,.9))}</div><div class="k">abrir la app</div></div>
  <div class="card"><div class="k">Usuarios medidos</div><div class="v">${usrs}</div><div class="k">${nMed.toLocaleString('es-GT')} mediciones · ${dias} día${dias===1?'':'s'}</div></div>
 </div>
 <div class="card"><h2>Por pantalla y rol</h2><p class="nota top">Tiempo normal (mediana) y, en gris, el de los días malos (peor 10 %). Desde que toca hasta que terminan de llegar los datos.</p>
  <div class="xgw"><table class="xg"><thead><tr><th>Pantalla</th>${roles.map(r=>`<th class="n">${esc(ROL[r]||r)}</th>`).join('')}</tr></thead>
  <tbody>${pants.map(p=>`<tr><td>${esc(PANT[p]||p)}</td>${roles.map(r=>celda(T[p+'§'+r])).join('')}</tr>`).join('')}</tbody></table></div>
  <div class="ley"><span class="pill ok">Rápido: menos de 1 s</span><span class="pill warn">Se nota: 1 a 3 s</span><span class="pill bad">Lento: más de 3 s</span><span>— = sin mediciones</span></div></div>
 <div class="dos">
  <div class="card"><h2>Dónde esperan más</h2><p class="nota top">Abrir la app, peor 10 %.</p>
   ${peores.length?peores.map(x=>`<div class="lin"><div><div class="t">${esc(x.k.startsWith('S·')?x.k.slice(2):x.k.slice(2))}</div><div class="s">${esc(ROL[x.g.rol]||x.g.rol)}${x.g.reg?' · región '+esc(x.g.reg):''} · ${top(x.g.dp)==='c'?'Celular':'PC'} · ${esc(RED[top(x.g.rd)]||top(x.g.rd))}${x.g.u.size>1?' · '+x.g.u.size+' usuarios':''}</div></div><div class="m ${cls(x.p90)}">${fmt(x.p90)}</div></div>`).join(''):'<p class="vacio">Hacen falta al menos 2 aperturas por lugar.</p>'}</div>
  <div class="card"><h2>Por tipo de conexión</h2><p class="nota top">Abrir la app, tiempo normal.</p><div class="barras">${barras(porRed,k=>RED[k]||k)}${barras(porDisp,k=>k==='c'?'Celular':'PC')}</div>
   <h2 style="margin-top:16px">Con y sin copia rápida</h2><p class="nota top">La copia guardada en el equipo (hoy solo administrador).</p>
   <div class="xgw"><table class="xg"><thead><tr><th></th><th class="n">Con copia</th><th class="n">Sin copia</th></tr></thead><tbody>
   <tr><td>Abrir la app</td>${celda(porCa.a1)}${celda(porCa.a0)}</tr><tr><td>Cambiar de pantalla</td>${celda(porCa.c1)}${celda(porCa.c0)}</tr></tbody></table></div></div>
 </div>`}
 <div class="card"><h2>Medición <span class="pill ${D.activo===false?'':'ok'}">${D.activo===false?'Apagada':'Encendida'}</span></h2>
  <p class="nota" style="margin:0 0 10px">Cada equipo guarda los tiempos en el propio celular o PC y manda un solo resumen al día (rol, sucursal, celular o PC, conexión, versión y los tiempos; sin fotos, planes ni textos). Se borra sola a los 90 días.</p>
  <button class="btn ${D.activo===false?'':'rojo'}" data-a="${D.activo===false?'encender':'apagar'}">${D.activo===false?'Encender la medición':'Apagar la medición'}</button></div>`;
}
async function cargar(){try{const r=await sb.schema('api').rpc('pa_velocidad_listar',{p_dias:F.dias});if(r.error)throw r.error;D=r.data;pintar()}catch(e){const m=String(e.message||e.code||e);
  if(/SOLO_CREADOR|42501/.test(m+(e.code||'')))return gate('Sin acceso','Esta sección solo está disponible para el creador de Nexa. <a href="./">Volver a Nexa</a>');
  if(/PGRST202|does not exist|not find/i.test(m+(e.code||'')))return gate('Aún no está activado','La medición de velocidad todavía no está publicada en el servidor.');
  gate('No se pudo cargar',esc(m)+' <a href="javascript:location.reload()">Intentar de nuevo</a>')}}
async function boot(){const cfg=window.PA_CONFIG;if(!cfg||!window.supabase)return gate('No se pudo cargar','Revisa tu conexión y vuelve a intentar.');
  sb=window.supabase.createClient(cfg.url,cfg.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
  const{data:{session}}=await sb.auth.getSession();if(!session)return gate('Inicia sesión en Nexa','Esta pantalla usa tu misma sesión. <a href="./">Ir a Nexa</a>');await cargar()}
document.addEventListener('click',async e=>{const s=e.target.closest('.seg button');if(s){const g=s.parentNode.dataset.g;F[g]=g==='dias'?+s.dataset.v:s.dataset.v;if(g==='dias')await cargar();else pintar();return}
  const b=e.target.closest('[data-a]');if(!b||b.disabled)return;const a=b.dataset.a;
  if(a==='act'){b.disabled=true;return cargar()}
  if(a==='apagar'||a==='encender'){b.disabled=true;const r=await sb.schema('api').rpc('pa_velocidad_activar',{p_activo:a==='encender'});if(r.error){toast(r.error.message);b.disabled=false;return}toast(a==='encender'?'Medición encendida':'Medición apagada: los equipos dejan de anotar');await cargar()}});
boot();
