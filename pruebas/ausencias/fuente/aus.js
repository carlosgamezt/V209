/* ===== v602 · AUSENCIAS STG (ausencias, permisos y suspensiones del personal) =====
   Tablas propias pa_aus (una fila por reporte), pa_aus_foto (constancia) y pa_aus_cfg (correos) — supabase/auto/ausencias_stg.sql.
   La seguridad está en el servidor. El personal sale de pa_vac_col (Vacaciones STG); las vacaciones programadas (pa_vac) salen solas
   en el consolidado y en «Mis reportes». Claves de la hoja «AUSENCIAS». Desde diciembre 2026 el consolidado es MENSUAL.
   Flujo: la sucursal reporta (queda registrado) o solicita (el supervisor autoriza o rechaza con motivo); «No se ha presentado» queda
   esperando motivo y pasa al tipo final (E/IGSS/SUS con foto) o a Ausencia injustificada; el supervisor corrige con motivo e historial;
   RR. HH. (visualizador) solo consulta el consolidado. Solo los días completos cuentan (sábado de 8 a 12 = día completo).
   Correo: Nexa arma el mensaje y abre Outlook (openOutlook); el consolidado se manda con el Excel adjunto (teléfono: Compartir → Outlook;
   PC: borrador .eml que abre Outlook de escritorio). Costo de servidor del correo: cero.
   Consumo bajo: al abrir personal + correos + pendientes + el mes (reportes y vacaciones); al cambiar de mes solo ese mes; al volver
   solo lo cambiado (updated_at); sin sondeo ni Realtime; la foto se descarga solo al abrirla. Interruptor: localStorage nx_aus=0. */
const ausOn=()=>{try{return localStorage.getItem('nx_aus')!=='0'}catch(e){return true}};
const AUS_TP=[
 {k:'V',n:'Vacaciones',c:'#0071e3',m:'no'},
 {k:'P',n:'Permiso autorizado',c:'#248a3d',m:'no'},
 {k:'OT',n:'Otros',c:'#6e6e73',m:'sol',ot:1},
 {k:'IGSS',n:'Cita IGSS',c:'#0a7f86',m:'ambos'},
 {k:'PAT',n:'Nacimiento de hijo',c:'#3a5bd9',m:'ambos',ley:2},
 {k:'M',n:'Matrimonio',c:'#c2187a',m:'sol',ley:5},
 {k:'NP',n:'No se ha presentado',c:'#5e6b85',m:'rep',np:1},
 {k:'E',n:'Enfermedad',c:'#c93400',m:'rep'},
 {k:'SUS',n:'Suspensión IGSS',c:'#8944ab',m:'rep',cal:1},
 {k:'AI',n:'Ausencia injustificada',c:'#d70015',m:'rep'},
 {k:'R',n:'Retraso',c:'#a86b00',m:'rep'},
 {k:'SR',n:'Suspensión RR. HH.',c:'#7a4b2a',m:'rep',jefe:1}];
const AUS_GR=[['Permisos y licencias',['V','P','OT','IGSS','PAT','M']],['Ausencias y suspensiones',['NP','E','SUS','AI','R','SR']]];
const AUS_EST={rep:'Reportada',sol:'Por autorizar',aut:'Autorizada',rch:'Rechazada',cst:'Esperando motivo'};
const AUS_C='id,col_id,region,branch,codigo,nombre,k,ini,fin,t,h,sab,j,estado,mot,foto,hist,mail_at,creado_por,creado_rol,created_at,updated_at';
const AUS_COLC='id,region,branch,suc_cod,codigo,nombre,puesto,activo,comodin,updated_at';
const AUS_VACC='id,col_id,region,branch,estado,ini,fin,goce,updated_at';
const AUS_MES=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const AUS_DS=['dom','lun','mar','mié','jue','vie','sáb'],AUS_DL=['D','L','M','M','J','V','S'],AUS_DLL=['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
const ausT=k=>AUS_TP.find(t=>t.k===k)||AUS_TP[1];
const ausIso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const ausPd=s=>{const[a,b,c]=String(s).slice(0,10).split('-').map(Number);return new Date(a,b-1,c)};
const ausHoy=()=>ausIso(new Date());
const ausFd=s=>{const d=ausPd(s);return `${AUS_DS[d.getDay()]} ${d.getDate()}/${d.getMonth()+1}`};
const ausRng=a=>a.ini===a.fin?ausFd(a.ini):`${ausFd(a.ini)} al ${ausFd(a.fin)}`;
const ausMesDe=s=>String(s).slice(0,7);
const ausPer=m=>{const[y,mm]=m.split('-').map(Number);return{i:ausIso(new Date(y,mm-1,1)),f:ausIso(new Date(y,mm,0)),n:AUS_MES[mm-1].replace(/^./,c=>c.toUpperCase())+' '+y}};
const AUS={cols:[],rows:[],vac:[],cfg:{},meses:{},loaded:false,loading:false,err:'',tab:'',per:ausMesDe(ausHoy()),fs:'',fk:'',mv:'dia',dsel:'',busy:false,_t:0,
 S:{modo:'rep',k:'',cod:'',i:ausHoy(),fi:ausHoy(),t:'d',h1:'08:00',h2:'12:00',j:''}};
const ausIc={mail:'<svg class="ai" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',info:'<svg class="ai" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',ok:'<svg class="ai" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M8 12.5l3 3 5-6"/></svg>',chev:'<svg class="ai chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',cam:'<svg class="ai" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>'};
const ausKb=k=>`<span class="k kc-${ausT(k).k}">${ausT(k).k}</span>`;

/* ---------- reglas de días ---------- */
function ausDias(a,lo,hi){let n=0;const d=ausPd(a.ini>lo?a.ini:lo),e=ausPd(a.fin<hi?a.fin:hi),cal=ausT(a.k).cal;for(;d<=e;d.setDate(d.getDate()+1))if(cal||d.getDay())n++;return n}
const ausHrs=(a,b)=>{if(!a||!b)return'Por horas';const m=(+b.slice(0,2)*60+ +b.slice(3))-(+a.slice(0,2)*60+ +a.slice(3));if(m<=0)return'Revisa las horas';return((m>=60?Math.floor(m/60)+' h ':'')+(m%60?m%60+' min':'')).trim()};
const ausEsSab=x=>ausPd(x).getDay()===6;
const ausSabCompleto=(i,f,t,h1,h2)=>i===f&&ausEsSab(i)&&(t==='m'||(t==='h'&&h1<='08:00'&&h2>='12:00'));
const ausFinLey=(i,n)=>{const d=ausPd(i);let c=0;for(let g=0;g<60;g++,d.setDate(d.getDate()+1)){if(d.getDay())c++;if(c>=n)return ausIso(d)}return i};
const ausFull=a=>a.t==='d'||a.sab;
const ausDiasC=(a,lo,hi)=>ausFull(a)?ausDias(a,lo,hi):0;
const ausTiempo=a=>a.sab?'1 día completo (sábado)':a.t==='m'?'½ día':a.t==='h'?(a.h||'Por horas'):(ausDias(a,a.ini,a.fin)===1?'1 día completo':'Días completos');
const ausFolio=a=>a.vac?'Vacaciones STG':'AUS-'+String(a.id).padStart(4,'0');

/* ---------- quién soy ---------- */
const ausRol=()=>me?me.role:'';
const ausSup=()=>ausRol()==='supervisor';
const ausReporta=()=>['sucursal','supervisor'].includes(ausRol());
const ausCorrige=()=>ausRol()==='supervisor';
const ausCod=b=>(typeof eppCod==='function'?eppCod(b):'')||'';
const ausSucLbl=(b,r)=>{const c=AUS.cols.find(x=>x.branch===b&&x.suc_cod)||null,cd=c?c.suc_cod:ausCod(b);return (cd?cd+' ':'')+b+(r&&ausMultiReg()?' · R'+r:'')};
const ausMultiReg=()=>new Set(AUS.rows.map(a=>String(a.region)).concat(AUS.cols.map(c=>String(c.region)))).size>1;
const ausUser=id=>{try{const u=db.users.find(x=>x.id===id);return u&&u.name?u.name:id||''}catch(e){return id||''}};
const ausColBy=id=>AUS.cols.find(c=>c.id===id);
const ausPuesto=a=>{const c=ausColBy(a.col_id);return c&&c.puesto?String(c.puesto).toLowerCase().replace(/^./,x=>x.toUpperCase()):''};
const ausTit=n=>String(n||'').toLowerCase().replace(/(^|\s|-)(\p{L})/gu,(m,a,b)=>a+b.toUpperCase());
const ausEsc=s=>esc(s==null?'':String(s));

/* ---------- datos ---------- */
async function ausLoad(inc){if(AUS.loading||!Supa.on||!Supa.sb)return;AUS.loading=true;
 try{const sb=Supa.sb,p=ausPer(AUS.per);
  if(inc&&AUS.loaded){const mx=L=>L.filter(r=>!r.vac).reduce((m,r)=>r.updated_at>m?r.updated_at:m,'')||'1970-01-01';
   const{data,error}=await sb.from('pa_aus').select(AUS_C).gt('updated_at',mx(AUS.rows)).limit(2000);if(error)throw error;ausMerge(AUS.rows,data)}
  else{const[c,g,pe,m,v]=await Promise.all([
    sb.from('pa_vac_col').select(AUS_COLC).eq('activo',true).order('id').limit(3000),
    sb.from('pa_aus_cfg').select('region,para,cc,suc').limit(50),
    sb.from('pa_aus').select(AUS_C).in('estado',['sol','cst']).limit(1000),
    sb.from('pa_aus').select(AUS_C).lte('ini',p.f).gte('fin',p.i).limit(3000),
    sb.from('pa_vac').select(AUS_VACC).gt('goce',0).neq('estado','prp').lte('ini',p.f).gte('fin',p.i).limit(3000)]);
   for(const r of [c,g,pe,m,v])if(r.error)throw r.error;
   AUS.cols=c.data||[];AUS.cfg={};(g.data||[]).forEach(x=>AUS.cfg[String(x.region)]=x);AUS.rows=[];ausMerge(AUS.rows,pe.data);ausMerge(AUS.rows,m.data);AUS.vac=v.data||[];AUS.meses={[AUS.per]:1}}
  AUS.err='';AUS.loaded=true}
 catch(e){const m=String(e&&e.message||e);AUS.err=/does not exist|relation|schema cache/i.test(m)?'Falta crear las tablas de Ausencias STG en Supabase (ausencias_stg.sql).':m;AUS.loaded=true}
 AUS.loading=false;if(view==='aus'&&!ausEditando())render()}
async function ausMes(m){AUS.per=m;AUS.dsel='';if(AUS.meses[m]||!Supa.on){ausPaint();return}AUS.meses[m]=1;const p=ausPer(m);ausPaint();
 try{const sb=Supa.sb;const[a,v]=await Promise.all([sb.from('pa_aus').select(AUS_C).lte('ini',p.f).gte('fin',p.i).limit(3000),sb.from('pa_vac').select(AUS_VACC).gt('goce',0).neq('estado','prp').lte('ini',p.f).gte('fin',p.i).limit(3000)]);
  if(a.error||v.error)throw(a.error||v.error);ausMerge(AUS.rows,a.data);ausMerge(AUS.vac,v.data)}catch(e){AUS.meses[m]=0;toast(ausErr(e))}ausPaint()}
function ausMerge(L,rows){(rows||[]).forEach(r=>{const i=L.findIndex(x=>x.id===r.id);if(i>=0)L[i]=r;else L.push(r)})}
const ausEditando=()=>{const a=document.activeElement;return!!(a&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)&&a.closest&&a.closest('.aw'))||!!document.querySelector('.aov')};
const ausErr=e=>String(e&&e.message||e).replace(/^.*?ERROR:\s*/,'');
async function ausEscribir(op,body,id){if(AUS.busy)return null;AUS.busy=true;
 try{const q=Supa.sb.from('pa_aus');const{data,error}=await(op==='ins'?q.insert(body).select(AUS_C):q.update(body).eq('id',id).select(AUS_C));
  if(error)throw error;const rows=data||[];if(!rows.length){toast('No tienes permiso para este cambio');return null}ausMerge(AUS.rows,rows);return rows[0]}
 catch(e){toast(ausErr(e));return null}finally{AUS.busy=false}}
function ausAvisar(a,txt,aSup){try{const to=aSup?usersWhere(u=>u.role==='supervisor'&&String(u.region)===String(a.region)):branchUsers({branch:a.branch,region:String(a.region)});if(to.length){notify(txt,to);save()}}catch(e){}}

/* vacaciones programadas en Vacaciones STG como filas del consolidado (solo lectura) */
function ausVacRows(){return AUS.vac.map(v=>{const c=ausColBy(v.col_id)||{};return{id:'v'+v.id,vac:1,col_id:v.col_id,region:v.region,branch:v.branch,codigo:c.codigo||'',nombre:c.nombre||'',k:'V',ini:v.ini,fin:v.fin,t:'d',sab:false,j:'Programadas en Vacaciones STG',estado:'aut',hist:[]}})}
const ausTodas=()=>AUS.rows.concat(ausVacRows());

/* ---------- pantalla ---------- */
function ausTabs(){const r=ausRol(),pend=AUS.rows.filter(a=>a.estado==='sol'||a.estado==='cst').length,cst=AUS.rows.filter(a=>a.estado==='cst').length;
 return r==='sucursal'?[['rep','Reportar'],['mis','Mis reportes',cst]]:r==='supervisor'?[['rev','Por autorizar',pend],['rep','Reportar'],['con','Consolidado'],['cfg','Correos']]:r==='admin'?[['con','Consolidado'],['cfg','Correos']]:[['con','Consolidado']]}
function ausView(){
 if(!Supa.on)return hd('aus','Ausencias STG','Ausencias, permisos y suspensiones','')+'<div class="card">Ausencias STG necesita la conexión con la nube.</div>';
 if(!AUS.loaded&&!AUS.loading){AUS._t=Date.now();ausLoad()}else if(AUS.loaded&&!AUS.loading&&Date.now()-(AUS._t||0)>60000){AUS._t=Date.now();ausLoad(true)}
 const r=ausRol(),sub=r==='sucursal'?esc(ausSucLbl(me.branch)):r==='supervisor'?'Supervisión · Región '+esc(me.region):r==='visualizador'?'Recursos Humanos · consulta':'Todas las regiones';
 return hd('aus','Ausencias STG',sub,'')+`<div class="aw" id="awr">${ausBody()}</div>`}
function ausBody(){
 if(AUS.err)return `<div class="card aerr">${esc(AUS.err)}</div>`;
 if(!AUS.loaded)return '<div class="card">Cargando…</div>';
 const L=ausTabs();if(!L.some(x=>x[0]===AUS.tab))AUS.tab=L[0][0];
 const top=`<nav class="atabs">${L.map(([v,n,c])=>`<button data-atab="${v}" class="${AUS.tab===v?'on':''}">${n}${c?`<span class="n">${c}</span>`:''}</button>`).join('')}</nav>`;
 let b='';const suc=ausRol()==='sucursal';
 if(AUS.tab==='rep')b=`<div class="grid2"><div>${ausForm()}</div><div class="pcOnly">${suc?ausMis(true):ausRecientes()}</div></div>`;
 else if(AUS.tab==='mis')b=ausMis(false);else if(AUS.tab==='rev')b=ausRev();else if(AUS.tab==='con')b=ausCon();else if(AUS.tab==='cfg')b=ausCfg();
 return top+b}
function ausPaint(){const w=document.getElementById('awr');if(!w)return render();const st=w.querySelector('#cStrip'),sl=st?st.scrollLeft:null;w.innerHTML=ausBody();
 const s2=w.querySelector('#cStrip');if(s2){if(sl!=null&&!ausPaint.centrar)s2.scrollLeft=sl;else{const on=s2.querySelector('.dp.on');if(on)s2.scrollLeft=on.offsetLeft-s2.clientWidth/2+25}}ausPaint.centrar=0}

/* formulario: código → reportar/solicitar → tipo → fechas y tiempo → justificación → guardar y correo */
function ausMisCols(){const r=ausRol();return AUS.cols.filter(c=>!c.comodin||r!=='sucursal').filter(c=>r!=='sucursal'||c.branch===me.branch)}
function ausFindCol(cod){const c=String(cod||'').trim().toUpperCase();if(!c)return null;const L=ausMisCols().filter(x=>String(x.codigo).toUpperCase()===c);return L[0]||null}
function ausForm(){const S=AUS.S,r=ausRol(),cols=ausMisCols(),col=ausFindCol(S.cod);
 const tps=AUS_TP.filter(t=>(t.m===S.modo||t.m==='ambos')&&(!t.jefe||r!=='sucursal')).sort((x,y)=>(y.np||0)-(x.np||0)||(x.ot||0)-(y.ot||0));
 if(S.k&&!tps.some(t=>t.k===S.k))S.k='';
 const t=S.k?ausT(S.k):null,fin=S.fi<S.i?S.i:S.fi,n=ausDias({ini:S.i,fin,k:S.k||'P'},S.i,fin),sabC=ausSabCompleto(S.i,fin,S.t,S.h1,S.h2);
 const otro=S.cod&&!col&&AUS.cols.some(x=>String(x.codigo).toUpperCase()===S.cod.trim().toUpperCase());
 return `<div class="card" id="frm">
 <div class="fld"><label for="fCod">Código del colaborador</label>
  <input id="fCod" class="cod" inputmode="numeric" autocomplete="off" list="dlCol" placeholder="Ej. 2104" value="${ausEsc(S.cod)}" maxlength="20">
  <datalist id="dlCol">${cols.map(x=>`<option value="${ausEsc(x.codigo)}">${ausEsc(ausTit(x.nombre))}</option>`).join('')}</datalist>
  <div id="fWho">${ausWho(col,otro)}</div>
 </div>
 <div class="fld"><span class="lbl">¿Qué vas a hacer?</span>
  <div class="seg" id="fModo"><button data-v="rep" class="${S.modo==='rep'?'on':''}">Reportar ausencia</button><button data-v="sol" class="${S.modo==='sol'?'on':''}">Solicitar permiso</button></div>
  <p class="hint">${S.modo==='rep'?'Algo que ya pasó o está pasando hoy: queda registrado.':r==='sucursal'?'Con anticipación: el supervisor lo autoriza o rechaza.':'Con anticipación: como lo registra supervisión, queda autorizado.'}</p>
 </div>
 <div class="fld"><span class="lbl">Tipo</span><div class="tps" id="fTp">${tps.map(x=>`<button class="tp ${S.k===x.k?'on':''}" data-k="${x.k}">${ausKb(x.k)}<span>${x.n}</span></button>`).join('')}</div>
  ${S.k==='NP'?`<div class="note">${ausIc.info}<span><b>Solo para reportar a tiempo.</b> Queda «esperando motivo». El mismo día o al día siguiente, cuando el colaborador dé su motivo, se cambia al tipo final (Enfermedad, Cita IGSS, Suspensión IGSS, Permiso u Otros). Si no da motivo, pasa a <b>Ausencia injustificada</b>.</span></div>`:''}
  ${t&&t.ley?`<div class="note">${ausIc.info}<span><b>Por ley: ${t.ley} días con goce de salario</b> (Código de Trabajo de Guatemala, art. 61, literal ñ). Las fechas se llenan solas desde el día que elijas, de lunes a sábado.</span></div>`:''}
  ${S.k==='OT'?`<div style="margin-top:12px"><label class="lbl" for="fJ">Motivo del permiso (obligatorio)</label><textarea id="fJ" class="otm" maxlength="600" placeholder="Ej. Graduación de su hija, trámite en el RENAP, mudanza…">${ausEsc(S.j)}</textarea><p class="hint">Supervisión lo lee para autorizarlo o no. Si lo autoriza, queda como <b>Permiso autorizado (P)</b>.</p></div>`:''}
  ${S.modo==='sol'?`<p class="hint">Las vacaciones no se piden aquí: Vacaciones STG avisa cuándo le corresponden a cada colaborador.</p>`:''}
 </div>
 <div class="fld"><div class="two"><div><label for="fI" class="lbl">Desde</label><input type="date" id="fI" value="${S.i}"></div><div><label for="fF" class="lbl">Hasta</label><input type="date" id="fF" value="${S.fi}" min="${S.i}"></div></div>
  <div style="margin-top:12px"><span class="lbl">Tiempo</span><div class="seg s3" id="fT"><button data-v="d" class="${S.t==='d'?'on':''}">Día completo</button><button data-v="m" class="${S.t==='m'?'on':''}">Medio día</button><button data-v="h" class="${S.t==='h'?'on':''}">Por horas</button></div></div>
  ${S.t==='h'?`<div class="two" style="margin-top:10px"><div><label class="lbl" for="fH1">${S.k==='R'?'Hora de entrada':'Desde la hora'}</label><input type="time" id="fH1" value="${S.h1}"></div><div><label class="lbl" for="fH2">${S.k==='R'?'Hora en que llegó':'Hasta la hora'}</label><input type="time" id="fH2" value="${S.h2}"></div></div>`:''}
  <div class="cnt"><span class="hint" style="margin:0">${S.i===fin?ausFd(S.i):ausFd(S.i)+' al '+ausFd(fin)}<br>${t&&t.cal?'Cuenta días corridos':'Lunes a sábado, sin domingos'}</span><b>${sabC?'1 día completo':S.t==='d'?n+(n===1?' día':' días'):S.t==='m'?(n===1?'½ día':n+' medios días'):ausHrs(S.h1,S.h2)}</b></div>
  ${sabC?'<p class="hint">Los sábados se trabaja medio día (8 a 12): cuenta como día completo.</p>':S.t!=='d'?'<p class="hint">Medio día y por horas quedan registrados, pero en el consolidado solo cuentan los días completos.</p>':''}
 </div>
 <div class="fld" ${S.k==='OT'?'hidden':''}><label for="fJx">Justificación ${S.modo==='sol'||S.k==='AI'?'':'(opcional)'}</label><textarea id="fJx" maxlength="600" placeholder="Ej. Trámite de licencia de conducir">${S.k==='OT'?'':ausEsc(S.j)}</textarea></div>
 <div class="act">
  <button class="btn bp blk" id="fGo">${ausIc.mail} Guardar y enviar por correo</button>
  <button class="btn bs blk" id="fSave">Solo guardar en Nexa</button>
 </div></div>`}
function ausWho(col,otro){const S=AUS.S;if(!S.cod)return `<p class="hint">${AUS.cols.length?'Escribe el código; el nombre, puesto y sucursal salen solos del personal de Vacaciones STG.':'Aún no hay personal cargado en Vacaciones STG. El supervisor lo carga en Vacaciones STG → Personal.'}</p>`;
 if(!col)return `<div class="who no">${otro?'Este código es de otra sucursal.':'No encontramos ese código en el personal'+(ausRol()==='sucursal'?' de tu sucursal':'')+'.'}</div>`;
 return `<div class="who"><div class="av">${ausEsc(String(col.nombre).split(/\s+/).map(w=>w[0]).slice(0,2).join(''))}</div><div><b>${ausEsc(ausTit(col.nombre))}</b><small>${ausEsc(ausTit(col.puesto||''))} · ${ausEsc(ausSucLbl(col.branch))}</small></div></div>`}
function ausItem(a,showSuc){return `<button class="it" data-f="${a.id}">${ausKb(a.k)}<div class="m"><b>${ausEsc(ausTit(a.nombre))}</b><p>${ausEsc(a.codigo)}${showSuc?' · '+ausEsc(ausSucLbl(a.branch,a.region)):''} · ${ausT(a.k).n} · ${ausRng(a)}</p><div class="r2"><span class="dot e-${a.estado}">${AUS_EST[a.estado]}</span>${a.mail_at?`<span class="mail">${ausIc.mail}Correo ${new Date(a.mail_at).getDate()}/${new Date(a.mail_at).getMonth()+1}</span>`:''}${a.vac?'<span class="stg">Vacaciones STG</span>':''}${a.foto?'<span class="mail">'+ausIc.cam+'Constancia</span>':''}</div></div>${ausIc.chev}</button>`}
function ausCstBlock(L,side){return L.length?`<div class="sec" style="margin-top:${side?0:4}px">Esperando motivo</div><div class="card">${L.map(a=>`<div class="rv"><div class="h">${ausKb(a.k)}<div class="m"><b>${ausEsc(ausTit(a.nombre))}</b><p class="hint" style="margin-top:2px">${ausEsc(a.codigo)} · ${ausEsc(ausSucLbl(a.branch,a.region))} · ${ausRng(a)}</p></div><span class="dot e-cst">${AUS_EST.cst}</span></div>${a.j?`<p class="q">${ausEsc(a.j)}</p>`:''}<div class="bt"><button class="btn bk" data-csi="${a.id}">Ya dio su motivo</button><button class="btn bd" data-csn="${a.id}">Sin motivo (AI)</button></div></div>`).join('')}</div>`:''}
function ausMis(side){const h=ausHoy(),mine=a=>a.branch===me.branch&&String(a.region)===String(me.region);
 const L=AUS.rows.filter(a=>mine(a)&&a.estado!=='cst').sort((x,y)=>y.id-x.id).slice(0,side?8:60),P=AUS.rows.filter(a=>mine(a)&&a.estado==='cst'),V=ausVacRows().filter(a=>mine(a)&&a.fin>=h).sort((x,y)=>x.ini<y.ini?-1:1);
 return `${ausCstBlock(P,side)}${V.length?`<div class="sec" style="margin-top:${P.length||!side?22:0}px">Vacaciones programadas de mi personal <span class="stg">STG</span></div><div class="card lst">${V.map(a=>ausItem(a)).join('')}</div>`:''}${side?`<div class="sec" style="margin-top:${P.length||V.length?22:0}px">Mis reportes recientes</div>`:'<div class="sec">Mis reportes</div>'}<div class="card lst">${L.length?L.map(a=>ausItem(a)).join(''):'<div class="empty">Aún no hay reportes.</div>'}</div>`}
function ausRecientes(){const L=AUS.rows.filter(a=>a.estado!=='sol').sort((x,y)=>y.id-x.id).slice(0,6);return `<div class="sec" style="margin-top:0">Últimos reportes de las sucursales</div><div class="card lst">${L.length?L.map(a=>ausItem(a,1)).join(''):'<div class="empty">Aún no hay reportes.</div>'}</div>`}
function ausRev(){const L=AUS.rows.filter(a=>a.estado==='sol').sort((x,y)=>x.ini<y.ini?-1:1);
 return `<div class="sec" style="margin-top:4px">Solicitudes por autorizar</div><div class="card">${L.length?L.map(a=>`<div class="rv"><div class="h">${ausKb(a.k)}<div class="m"><b>${ausEsc(ausTit(a.nombre))}</b><p class="hint" style="margin-top:2px">${ausEsc(a.codigo)} · ${ausEsc(ausSucLbl(a.branch,a.region))}${ausPuesto(a)?' · '+ausEsc(ausPuesto(a)):''}</p></div><span class="dot e-sol">${AUS_EST.sol}</span></div>
 <p class="q"><b>${ausT(a.k).n}</b> · ${ausRng(a)} · ${ausTiempo(a)}${a.j?'<br>'+ausEsc(a.j):''}</p>
 <div class="bt"><button class="btn bk" data-aut="${a.id}">Autorizar</button><button class="btn bd" data-rch="${a.id}">Rechazar</button></div></div>`).join(''):'<div class="empty">Todo al día. No hay solicitudes pendientes.</div>'}</div>
 ${ausCstBlock(AUS.rows.filter(a=>a.estado==='cst'))}
 <div class="sec">Reportes de los últimos días</div><div class="card lst">${AUS.rows.filter(a=>a.estado==='rep').sort((x,y)=>y.id-x.id).slice(0,5).map(a=>ausItem(a,1)).join('')||'<div class="empty">Aún no hay reportes.</div>'}</div>`}

/* consolidado mensual: cuadrícula tipo hoja de Excel en PC; en teléfono «Por día», «Lista del mes» o «Cuadrícula» */
const ausInPer=(a,p)=>a.ini<=p.f&&a.fin>=p.i&&a.estado!=='rch';
function ausMeses(){const h=new Date(),L=[];for(let k=-11;k<=2;k++){const d=new Date(h.getFullYear(),h.getMonth()+k,1),m=ausIso(d).slice(0,7);if(m>='2026-12'||k>=-1)L.push(m)}if(!L.includes(AUS.per))L.push(AUS.per);return L.sort().reverse()}
function ausSucs(){const s=new Map();ausTodas().concat(AUS.cols.filter(c=>!c.comodin).map(c=>({region:c.region,branch:c.branch}))).forEach(a=>s.set(a.region+'|'+a.branch,{r:a.region,b:a.branch}));
 return [...s.entries()].sort((x,y)=>(+x[1].r-+y[1].r)||((+ausCod(x[1].b)||99)-(+ausCod(y[1].b)||99))||x[1].b.localeCompare(y[1].b,'es'))}
function ausConFiltrar(p){const suc=ausRol()==='sucursal';return ausTodas().filter(a=>ausInPer(a,p)&&(!suc||a.branch===me.branch)&&(!AUS.fs||a.region+'|'+a.branch===AUS.fs))}
const ausOrden=(x,y)=>(+x.region-+y.region)||((+ausCod(x.branch)||99)-(+ausCod(y.branch)||99))||x.branch.localeCompare(y.branch,'es')||String(x.nombre).localeCompare(String(y.nombre),'es')||(x.ini<y.ini?-1:1);
const ausOnD=(a,d)=>{const s=ausIso(d);return s>=a.ini&&s<=a.fin&&(ausT(a.k).cal||d.getDay())};
function ausCon(){const p=ausPer(AUS.per),cel=innerWidth<700,L0=ausConFiltrar(p),L=L0.filter(a=>!AUS.fk||a.k===AUS.fk).sort(ausOrden);
 const days=[];for(let d=ausPd(p.i);d<=ausPd(p.f);d.setDate(d.getDate()+1))days.push(new Date(d));
 const tot=L.reduce((s,a)=>s+ausDiasC(a,p.i,p.f),0),ed=ausCorrige();
 let last=null;const rows=L.map(a=>{let g='';const gk=a.region+'|'+a.branch;if(gk!==last){last=gk;g=`<tr class="g"><td class="st" style="background:var(--a-el)">${ausEsc(ausSucLbl(a.branch,a.region))}</td><td colspan="${days.length+3}"></td></tr>`}
  const t=ausT(a.k),pu=ausPuesto(a);return g+`<tr ${!a.vac?`data-ed="${a.id}" style="cursor:pointer" title="${ed?'Tocar para corregir':'Tocar para ver'}"`:''}><td class="st"><b>${ausEsc(ausTit(a.nombre))}</b><small>${ausEsc(a.codigo)}${pu?' · '+ausEsc(pu):''}${a.vac?'<span class="stg">STG</span>':''}</small></td>${days.map(d=>{const on=ausOnD(a,d);return `<td class="d c ${d.getDay()?'':'sun'}${on?(ausFull(a)?' kf-'+t.k:' kp-'+t.k):''}" ${on&&!ausFull(a)?'title="Parcial: no cuenta como día"':''}>${on?a.k:''}</td>`}).join('')}<td class="tot">${ausDiasC(a,p.i,p.f)}</td><td class="tx">${ausTiempo(a)}${ausFull(a)?'':' <span class="hint">· no cuenta</span>'}</td><td class="tx">${ausEsc(a.j||'')}${a.estado==='sol'?' <span class="dot e-sol">por autorizar</span>':''}${a.estado==='cst'?' <span class="dot e-cst">esperando motivo</span>':''}${(a.hist||[]).length?` <span class="hint">(antes: ${ausEsc(ausT(a.hist[a.hist.length-1].de).n)})</span>`:''}</td></tr>`}).join('');
 const sucs=ausRol()==='sucursal'?[]:ausSucs();
 return `<div class="bar"><select id="cPer" aria-label="Mes">${ausMeses().map(m=>`<option value="${m}" ${m===AUS.per?'selected':''}>${ausPer(m).n}</option>`).join('')}</select>
 ${sucs.length>1?`<select id="cSuc" aria-label="Sucursal"><option value="">Todas las sucursales</option>${sucs.map(([k,v])=>`<option value="${ausEsc(k)}" ${AUS.fs===k?'selected':''}>${ausEsc(ausSucLbl(v.b,v.r))}</option>`).join('')}</select>`:''}
 <span class="sp"></span>
 <button class="btn bs" id="cCopy"><span class="pcx">Copiar para Excel</span><span class="cel2">Copiar</span></button><button class="btn bs" id="cXls"><span class="pcx">Descargar Excel</span><span class="cel2">Excel</span></button><button class="btn bp" id="cMail">${ausIc.mail} <span class="pcx">Enviar por correo</span><span class="cel2">Correo</span></button></div>
 ${cel?`<div class="seg s3" id="cMv" style="margin-bottom:12px">${[['dia','Por día'],['lista','Lista del mes'],['grid','Cuadrícula']].map(([v,n])=>`<button data-v="${v}" class="${AUS.mv===v?'on':''}">${n}</button>`).join('')}</div>`:''}
 <div class="sum"><span><b>${new Set(L.map(a=>a.col_id)).size}</b> colaboradores</span><span><b>${tot}</b> días de ausencia</span>${AUS.fk?`<button class="lnk" data-fk="">Quitar filtro ${AUS.fk}</button>`:''}<span class="sp"></span><span class="hint" style="margin:0"><span class="stg">STG</span> viene de Vacaciones STG</span></div>
 <div class="lgs card" role="toolbar" aria-label="Filtrar por tipo">${AUS_GR.map(([g,ks])=>`<span class="lgt">${g}</span>${ks.map(k=>{const t=ausT(k),n=L0.filter(a=>a.k===k).length;return `<button class="lg ${AUS.fk===k?'on':''} ${n?'':'z'}" data-fk="${AUS.fk===k?'':k}" title="Filtrar: ${t.n}">${ausKb(k)}<span>${t.n}</span><b>${n}</b></button>`}).join('')}`).join('')}</div>
 ${cel&&AUS.mv!=='grid'?ausMob(L,p,days):''}<div class="card sheet" ${cel&&AUS.mv!=='grid'?'hidden':''}><table class="cx"><thead><tr><th class="st">Sucursal · colaborador</th>${days.map(d=>`<th class="d ${d.getDay()?'':'sun'}">${d.getDate()}<small>${AUS_DL[d.getDay()]}</small></th>`).join('')}<th class="tot">Días</th><th class="tx">Tiempo</th><th class="tx">Justificación</th></tr></thead><tbody>${rows||`<tr><td class="st">Sin ausencias</td><td colspan="${days.length+3}"></td></tr>`}</tbody></table></div>
 <p class="sample">Mismas columnas que la hoja «AUSENCIAS»: sucursal, nombre, días del mes, número total de días, tiempo y justificación. Solo cuentan los días completos (medio día y por horas se ven punteados). Desde diciembre 2026 el consolidado es mensual.</p>`}
function ausMi(a,p,showSuc){const t=ausT(a.k),n=ausDiasC(a,p.i,p.f),pu=ausPuesto(a);return `<div class="mi">${ausKb(a.k)}<div class="m"><b>${ausEsc(ausTit(a.nombre))}</b><p>${ausEsc(a.codigo)}${pu?' · '+ausEsc(pu):''}${showSuc?' · '+ausEsc(ausSucLbl(a.branch,a.region)):''}${a.vac?' <span class="stg">STG</span>':''}</p><p class="w">${t.n} · ${ausRng(a)}${a.t!=='d'||a.sab?' · '+ausTiempo(a):''}</p>${a.j?`<p>${ausEsc(a.j)}</p>`:''}${a.estado==='cst'?'<span class="dot e-cst">Esperando motivo</span>':a.estado==='sol'?'<span class="dot e-sol">Por autorizar</span>':''}${!a.vac?`<div><button class="lnk" data-edb="${a.id}" style="margin-top:6px;min-height:32px">${ausCorrige()?'Corregir':'Ver'}</button></div>`:''}</div><span class="n">${ausFull(a)?n+' '+(n===1?'día':'días'):'<span class="hint" style="margin:0">no cuenta</span>'}</span></div>`}
function ausMob(L,p,days){
 if(AUS.mv==='lista'){const by=new Map();L.forEach(a=>{const k=a.region+'|'+a.branch;if(!by.has(k))by.set(k,[]);by.get(k).push(a)});
  return [...by.entries()].map(([k,l])=>`<div class="sec" style="margin-top:14px">${ausEsc(ausSucLbl(l[0].branch,l[0].region))} · ${l.length}</div><div class="card">${l.map(a=>ausMi(a,p)).join('')}</div>`).join('')||'<div class="card empty">Sin ausencias este mes.</div>'}
 const h=ausHoy();if(!AUS.dsel||AUS.dsel<p.i||AUS.dsel>p.f){const f=days.find(d=>L.some(a=>ausOnD(a,d)));AUS.dsel=h>=p.i&&h<=p.f?h:(f?ausIso(f):p.i);ausPaint.centrar=1}
 const sel=ausPd(AUS.dsel),hoy=L.filter(a=>ausOnD(a,sel));
 return `<div class="strip" id="cStrip">${days.map(d=>{const n=L.filter(a=>ausOnD(a,d)).length,v=ausIso(d);return `<button class="dp ${v===AUS.dsel?'on':''} ${d.getDay()?'':'sun'}" data-d="${v}" aria-label="${d.getDate()} ${AUS_MES[d.getMonth()]}, ${n} ausentes"><small>${AUS_DL[d.getDay()]}</small><b>${d.getDate()}</b><i class="${n?'':'z'}">${n||0}</i></button>`}).join('')}</div>
 <div class="dh"><b>${AUS_DLL[sel.getDay()]} ${sel.getDate()} de ${AUS_MES[sel.getMonth()]}</b><span>${hoy.length} ${hoy.length===1?'ausente':'ausentes'}</span></div>
 <div class="card">${hoy.length?hoy.map(a=>ausMi(a,p,1)).join(''):`<div class="empty">${sel.getDay()?'Nadie ausente este día.':'Domingo.'}</div>`}</div>
 <p class="sample">Toca un día para ver quién falta. El número naranja es cuántos faltan ese día.</p>`}

/* correos por región */
const ausCfgDe=r=>AUS.cfg[String(r)]||{region:String(r),para:'',cc:'',suc:{}};
function ausCfgRegs(){const r=ausRol();if(r==='supervisor')return[String(me.region)];return [...new Set(AUS.cols.map(c=>String(c.region)).concat(Object.keys(AUS.cfg)).concat(typeof regIds==='function'?regIds().map(String):[]))].filter(Boolean).sort((a,b)=>+a-+b)}
function ausCfg(){const regs=ausCfgRegs();if(!AUS.cfgReg||!regs.includes(AUS.cfgReg))AUS.cfgReg=regs[0]||'';const R=AUS.cfgReg,c=ausCfgDe(R);
 const bs=[...new Set(AUS.cols.filter(x=>String(x.region)===R&&!x.comodin).map(x=>x.branch).concat(typeof branchesOf==='function'?branchesOf(R):[]))].sort((a,b)=>((+ausCod(a)||99)-(+ausCod(b)||99))||a.localeCompare(b,'es'));
 return `${regs.length>1?`<div class="bar"><select id="gReg" aria-label="Región">${regs.map(r=>`<option value="${ausEsc(r)}" ${r===R?'selected':''}>Región ${ausEsc(r)}</option>`).join('')}</select></div>`:''}
 <div class="sec" style="margin-top:4px">A quién le llega el correo${regs.length>1?' · Región '+ausEsc(R):''}</div><div class="card cfg">
 <div class="fld"><label for="gPara">Para (siempre)</label><input id="gPara" type="email" multiple maxlength="400" placeholder="rrhh@empresa.com" value="${ausEsc(c.para||'')}"></div>
 <div class="fld"><label for="gCc">Con copia</label><input id="gCc" type="email" multiple maxlength="400" placeholder="supervision@empresa.com" value="${ausEsc(c.cc||'')}"></div>
 <div class="fld"><span class="lbl">Correo de cada sucursal (recibe la respuesta cuando se autoriza o rechaza)</span>${bs.map(b=>`<div class="two sucm"><span>${ausEsc(ausSucLbl(b))}</span><input type="email" data-gsuc="${ausEsc(b)}" aria-label="Correo ${ausEsc(b)}" maxlength="120" value="${ausEsc((c.suc||{})[b]||'')}"></div>`).join('')||'<p class="hint">Aún no hay sucursales con personal en esta región.</p>'}<p class="hint">Separa varios correos con coma.</p></div>
 <div class="act"><button class="btn bp blk" id="gSave">Guardar correos</button></div></div>
 <div class="sec">Con qué se abre el correo</div><div class="card"><div class="fld"><p class="hint" style="margin:0">Se usa el mismo ajuste de los informes de Inventarios: en el teléfono abre la app de Outlook y en la computadora Outlook de escritorio o Outlook web, según lo que elegiste la primera vez. <button class="lnk" id="gMailPref">Cambiar</button></p></div></div>`}
async function ausCfgSave(){const R=AUS.cfgReg,g=i=>document.getElementById(i),suc={};document.querySelectorAll('.aw [data-gsuc]').forEach(x=>{const v=x.value.trim();if(v)suc[x.dataset.gsuc]=v});
 const row={region:R,para:g('gPara').value.trim(),cc:g('gCc').value.trim(),suc};const bad=[row.para,row.cc,...Object.values(suc)].join(',').split(',').map(s=>s.trim()).filter(Boolean).find(s=>!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
 if(bad)return toast('Revisa este correo: '+bad);
 try{const{data,error}=await Supa.sb.from('pa_aus_cfg').upsert(row,{onConflict:'region'}).select('region,para,cc,suc');if(error)throw error;if(!data||!data.length)return toast('No tienes permiso para cambiar los correos');AUS.cfg[R]=data[0];toast('Correos guardados')}catch(e){toast(ausErr(e))}}

/* ---------- correo de un reporte ---------- */
const ausMails=s=>String(s||'').split(/[,;]/).map(x=>x.trim()).filter(Boolean);
function ausMailFor(a,ev){const t=ausT(a.k),c=ausCfgDe(a.region),p=ev==='aut'?'Autorizado':ev==='rch'?'Rechazado':ev==='upd'?'Actualización':a.estado==='sol'?'Solicitud':'Reporte';
 const subj=`[Ausencias STG] ${p}: ${t.n} (${a.k}) · ${ausSucLbl(a.branch)} · ${a.codigo} ${ausTit(a.nombre)}`;
 const hh=(a.hist||[])[(a.hist||[]).length-1];
 const body=[`${p} de ausencia — Nexa Sistegua`,``,`Folio: ${ausFolio(a)}`,`Sucursal: ${ausSucLbl(a.branch)}`,`Colaborador: ${a.codigo} · ${ausTit(a.nombre)}${ausPuesto(a)?' · '+ausPuesto(a):''}`,`Tipo: ${a.k} · ${t.n}`,`Fechas: ${ausRng(a)}`,`Tiempo: ${ausTiempo(a)}${ausFull(a)?'':' (no cuenta como día en el consolidado)'}`,`Justificación: ${a.j||'—'}`,
  ev==='rch'&&a.mot?`Motivo del rechazo: ${a.mot}`:'',ev==='upd'&&hh?`Cambio: ${ausT(hh.de).n} → ${t.n}, ${ausTiempo(a)}${hh.ev==='correccion'?' (corregido por supervisión'+(hh.mot?': '+hh.mot:'')+')':hh.ev==='sin_motivo'?' (no dio motivo)':' (dio su motivo)'}`:'',
  `Estado: ${AUS_EST[a.estado]}`,``,`Registrado en Nexa por ${ausUser(a.creado_por)}.`,`Ver en Nexa: https://nexacorp.pages.dev`].filter(x=>x!=='').join('\n');
 let to=ausMails(c.para);if(ev&&ev!=='upd'||ausRol()!=='sucursal'){const s=(c.suc||{})[a.branch];if(s&&ev)to=ausMails(s).concat(to)}
 return{to:[...new Set(to)],cc:ausMails(c.cc).filter(x=>!to.includes(x)),subj,body}}
function ausOv(html){document.querySelectorAll('.aov').forEach(e=>e.remove());const o=document.createElement('div');o.className='aov aw';o.innerHTML=`<div class="dlg" role="dialog" aria-modal="true">${html}</div>`;o.onclick=e=>{if(e.target===o)ausCerrar()};document.body.appendChild(o);return o}
function ausCerrar(){document.querySelectorAll('.aov').forEach(e=>e.remove());ausPaint()}
function ausMailSheet(a,ev,title){const m=ausMailFor(a,ev),cel=innerWidth<700,sin=!m.to.length;
 const o=ausOv(`<div class="okb">${ausIc.ok}<span>${ausEsc(title||'Guardado en Nexa · '+ausFolio(a))}</span></div>
 <h2>Enviar por correo</h2><p class="hint" style="margin:4px 0 12px">Se abre ${cel?'la app de Outlook del teléfono':'Outlook'} con este correo listo; solo le das Enviar.</p>
 ${sin?`<div class="note">${ausIc.info}<span>Aún no hay correos configurados para la región ${ausEsc(a.region)}. ${ausSup()||ausRol()==='admin'?'Agrégalos en «Correos».':'Pídele al supervisor que los agregue.'} Puedes escribir el destinatario en Outlook.</span></div>`:''}
 <div class="card mp"><div class="r"><span>Para</span><b style="font-weight:500">${ausEsc(m.to.join(', ')||'—')}</b></div>${m.cc.length?`<div class="r"><span>CC</span>${ausEsc(m.cc.join(', '))}</div>`:''}<div class="r"><span>Asunto</span><b>${ausEsc(m.subj)}</b></div><pre>${ausEsc(m.body)}</pre></div>
 <div style="display:grid;gap:8px;margin-top:14px"><button class="btn bp blk" id="mGo">${ausIc.mail} Abrir en Outlook</button>
 <div class="two"><button class="btn bs" id="mCopy">Copiar texto</button><button class="btn bs" id="mX">Listo</button></div></div>
 <p class="hint">Si Outlook no abre, copia el texto y pégalo en un correo nuevo.</p>`);
 o.querySelector('#mX').onclick=ausCerrar;
 o.querySelector('#mGo').onclick=()=>{const to=m.to.concat(m.cc).join(',');const marca=()=>{if(a.vac)return;Supa.sb.from('pa_aus').update({mail_at:new Date().toISOString()}).eq('id',a.id).select(AUS_C).then(({data})=>{if(data&&data[0])ausMerge(AUS.rows,data)}).catch(()=>{})};
  if(typeof openOutlook==='function')openOutlook(to,m.subj,m.body,marca);else{location.href=`mailto:${to}?subject=${encodeURIComponent(m.subj)}&body=${encodeURIComponent(m.body)}`;marca()}};
 o.querySelector('#mCopy').onclick=async()=>{try{await navigator.clipboard.writeText(`Para: ${m.to.join(', ')}\n${m.cc.length?'CC: '+m.cc.join(', ')+'\n':''}Asunto: ${m.subj}\n\n${m.body}`);toast('Texto copiado')}catch(e){toast('No se pudo copiar')}}}

/* ---------- guardar ---------- */
async function ausGuardar(go){const S=AUS.S,col=ausFindCol(S.cod);
 if(!col){toast('Revisa el código del colaborador');const f=document.getElementById('fCod');if(f)f.focus();return}
 if(!S.k)return toast('Elige el tipo');
 if((S.modo==='sol'||S.k==='AI'||S.k==='OT')&&!S.j.trim()){toast(S.k==='OT'?'Escribe el motivo del permiso':'Escribe la justificación');const f=document.getElementById(S.k==='OT'?'fJ':'fJx');if(f)f.focus();return}
 if(S.t==='h'&&ausHrs(S.h1,S.h2)==='Revisa las horas')return toast('Revisa las horas');
 const fin=S.fi<S.i?S.i:S.fi;
 const body={col_id:col.id,region:String(col.region),branch:col.branch,k:S.k,ini:S.i,fin,t:S.t,h:S.t==='h'?(S.k==='R'?`Entrada ${S.h1}, llegó ${S.h2}`:`${S.h1}–${S.h2}`)+' ('+ausHrs(S.h1,S.h2)+')':null,sab:ausSabCompleto(S.i,fin,S.t,S.h1,S.h2),j:S.j.trim()||null,estado:S.modo==='sol'?'sol':'rep'};
 const a=await ausEscribir('ins',body);if(!a)return;
 Object.assign(S,{cod:'',k:'',j:'',t:'d'});
 if(a.estado==='sol')ausAvisar(a,`Ausencias STG: ${ausSucLbl(a.branch)} solicita ${ausT(a.k).n} para ${ausTit(a.nombre)} (${ausRng(a)})`,true);
 if(a.estado==='cst')ausAvisar(a,`Ausencias STG: ${ausTit(a.nombre)} no se ha presentado (${ausSucLbl(a.branch)})`,true);
 if(go)ausMailSheet(a);else{toast('Guardado en Nexa · '+ausFolio(a));ausPaint()}}

/* ---------- autorizar / rechazar / motivo / corregir ---------- */
async function ausAutorizar(id){const a0=AUS.rows.find(x=>x.id===id);if(!a0)return;const a=await ausEscribir('upd',{estado:'aut'},id);if(!a)return;
 ausAvisar(a,`Ausencias STG: se autorizó ${ausT(a.k).n} de ${ausTit(a.nombre)} (${ausRng(a)})`,false);ausMailSheet(a,'aut','Autorizada · '+ausT(a.k).n)}
function ausRechazarDlg(id){const a=AUS.rows.find(x=>x.id===id);if(!a)return;
 const o=ausOv(`<h2>Rechazar solicitud</h2><p class="hint" style="margin:4px 0 12px">${ausEsc(ausTit(a.nombre))} · ${ausT(a.k).n} · ${ausRng(a)}</p>
 <div class="card"><div class="fld"><label for="rM">Motivo (obligatorio)</label><textarea id="rM" maxlength="400" placeholder="Ej. Ese día hay inventario en la sucursal"></textarea></div></div>
 <div class="two" style="margin-top:14px"><button class="btn bs" id="rX">Cancelar</button><button class="btn bd" id="rOk">Rechazar</button></div>`);
 o.querySelector('#rX').onclick=ausCerrar;o.querySelector('#rOk').onclick=async()=>{const v=o.querySelector('#rM').value.trim();if(!v)return toast('Escribe el motivo');
  const r=await ausEscribir('upd',{estado:'rch',mot:v},id);if(!r)return;ausAvisar(r,`Ausencias STG: se rechazó ${ausT(r.k).n} de ${ausTit(r.nombre)}: ${v}`,false);ausMailSheet(r,'rch','Rechazada · se avisa a la sucursal')}}
async function ausFoto(file){const url=await new Promise((ok,no)=>{const fr=new FileReader();fr.onload=()=>ok(fr.result);fr.onerror=no;fr.readAsDataURL(file)});
 const img=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error('No se pudo leer la foto'));i.src=url});
 for(const [mx,q] of [[1400,.72],[1100,.62],[900,.55]]){const k=Math.min(1,mx/Math.max(img.width,img.height)),cv=document.createElement('canvas');cv.width=Math.round(img.width*k);cv.height=Math.round(img.height*k);cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);const d=cv.toDataURL('image/jpeg',q);if(d.length<=680000)return d}
 throw new Error('La foto es demasiado grande')}
async function ausSubirFoto(id,data){const{error}=await Supa.sb.from('pa_aus_foto').upsert({aus_id:id,data},{onConflict:'aus_id'});if(error)throw error}
function ausMotivoDlg(id){const a=AUS.rows.find(x=>x.id===id);if(!a)return;const opts=['E','IGSS','SUS','P','OT'];let pick='E',foto=null;
 const o=ausOv(`<h2>Ya dio su motivo</h2><p class="hint" style="margin:4px 0 12px">${ausEsc(ausTit(a.nombre))} · ${ausRng(a)}</p>
 <div class="card"><div class="fld"><span class="lbl">¿Cuál fue el motivo?</span><div class="tps" id="cOpt">${opts.map(k=>`<button class="tp ${k===pick?'on':''}" data-o="${k}">${ausKb(k)}<span>${ausT(k).n}</span></button>`).join('')}</div></div>
 <div class="fld"><label class="lbl" for="cMot">Motivo que dio (obligatorio)</label><textarea id="cMot" maxlength="600" placeholder="Ej. Amaneció con fiebre, fue al centro de salud"></textarea></div>
 <div class="fld"><label class="btn bs blk fbtn">${ausIc.cam} <span id="cFt">Foto de la constancia (obligatoria para E, IGSS y SUS)</span><input type="file" accept="image/*" id="cFile" hidden></label></div></div>
 <div class="two" style="margin-top:14px"><button class="btn bs" id="cX">Cancelar</button><button class="btn bk" id="cOk">Guardar cambio</button></div>`);
 o.querySelector('#cFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{o.querySelector('#cFt').textContent='Preparando la foto…';foto=await ausFoto(f);o.querySelector('#cFt').textContent='Foto lista ✓'}catch(err){foto=null;o.querySelector('#cFt').textContent='Foto de la constancia';toast(err.message)}};
 o.querySelector('#cOpt').onclick=e=>{const b=e.target.closest('[data-o]');if(!b)return;pick=b.dataset.o;[...o.querySelector('#cOpt').children].forEach(x=>x.classList.toggle('on',x===b))};
 o.querySelector('#cX').onclick=ausCerrar;
 o.querySelector('#cOk').onclick=async()=>{const mot=o.querySelector('#cMot').value.trim();if(!mot)return toast('Escribe el motivo que dio');if(['E','IGSS','SUS'].includes(pick)&&!foto)return toast('Para '+ausT(pick).n+' agrega la foto de la constancia');
  const b=o.querySelector('#cOk');b.disabled=true;try{if(foto)await ausSubirFoto(id,foto)}catch(err){b.disabled=false;return toast(ausErr(err))}
  const r=await ausEscribir('upd',{k:pick,estado:'rep',j:mot,foto:!!foto},id);b.disabled=false;if(!r)return;ausMailSheet(r,'upd','Actualizado · '+ausT(r.k).n)}}
async function ausSinMotivo(id){const r=await ausEscribir('upd',{k:'AI',estado:'rep'},id);if(r)ausMailSheet(r,'upd','Actualizado · Ausencia injustificada')}
function ausHistTxt(a){return (a.hist||[]).map(h=>{const w=new Date(h.at);return `<li><b>${w.getDate()}/${w.getMonth()+1} ${String(w.getHours()).padStart(2,'0')}:${String(w.getMinutes()).padStart(2,'0')}</b> · ${ausEsc(ausUser(h.por))}: ${{motivo:'dio su motivo',sin_motivo:'sin motivo',autorizada:'autorizó',rechazada:'rechazó',correccion:'corrigió',justificacion:'cambió la justificación'}[h.ev]||ausEsc(h.ev)}${h.de!==h.a?` · ${ausEsc(ausT(h.de).n)} → ${ausEsc(ausT(h.a).n)}`:''}${h.dt!==h.at2&&h.at2?` (${{d:'día completo',m:'medio día',h:'por horas'}[h.dt]} → ${{d:'día completo',m:'medio día',h:'por horas'}[h.at2]})`:''}${h.mot?` · «${ausEsc(h.mot)}»`:''}</li>`}).join('')}
function ausVerFoto(id){Supa.sb.from('pa_aus_foto').select('data').eq('aus_id',id).maybeSingle().then(({data,error})=>{if(error||!data)return toast('No se encontró la foto');
 const z=document.createElement('div');z.className='aov aw azoom';z.innerHTML=`<img alt="Constancia" src="${data.data}">`;z.onclick=()=>z.remove();document.body.appendChild(z)})}
function ausEditarDlg(id){const a=AUS.rows.find(x=>x.id===id);if(!a)return;if(a.estado==='cst'&&ausReporta())return ausMotivoDlg(id);
 if(!ausCorrige()){const o=ausOv(`<h2>${ausEsc(ausTit(a.nombre))}</h2><p class="hint" style="margin:4px 0 12px">${ausEsc(a.codigo)} · ${ausEsc(ausSucLbl(a.branch,a.region))} · ${ausFolio(a)}</p>
  <div class="card mp"><div class="r"><span>Tipo</span><b>${ausKb(a.k)} ${ausT(a.k).n}</b></div><div class="r"><span>Fechas</span>${ausRng(a)}</div><div class="r"><span>Tiempo</span>${ausTiempo(a)}</div><div class="r"><span>Estado</span><span class="dot e-${a.estado}">${AUS_EST[a.estado]}</span></div>${a.j?`<div class="r"><span>Motivo</span>${ausEsc(a.j)}</div>`:''}${a.mot?`<div class="r"><span>Nota</span>${ausEsc(a.mot)}</div>`:''}</div>
  ${(a.hist||[]).length?`<div class="sec">Historial</div><ul class="hist">${ausHistTxt(a)}</ul>`:''}
  <div style="display:grid;gap:8px;margin-top:14px">${a.foto?`<button class="btn bs blk" id="vF">${ausIc.cam} Ver constancia</button>`:''}${ausReporta()&&!a.vac?`<button class="btn bp blk" id="vM">${ausIc.mail} Enviar por correo</button>`:''}<button class="btn bs blk" id="vX">Cerrar</button></div>`);
  o.querySelector('#vX').onclick=ausCerrar;const f=o.querySelector('#vF');if(f)f.onclick=()=>ausVerFoto(id);const mm=o.querySelector('#vM');if(mm)mm.onclick=()=>ausMailSheet(a,'',ausFolio(a)+' · '+AUS_EST[a.estado]);return}
 let k=a.k,t=a.t,mot='';const opts=AUS_TP.filter(x=>!['V','NP','OT'].includes(x.k));
 const draw=()=>{const o=ausOv(`<h2>Corregir registro</h2><p class="hint" style="margin:4px 0 12px">${ausEsc(ausTit(a.nombre))} · ${ausEsc(ausSucLbl(a.branch,a.region))} · ${ausRng(a)}<br>Ahora: <b>${ausT(a.k).n}</b> · ${ausTiempo(a)}${a.j?' · '+ausEsc(a.j):''}</p>
  <div class="card"><div class="fld"><span class="lbl">Cambiar a</span><div class="tps" id="eTp">${opts.map(x=>`<button class="tp ${k===x.k?'on':''}" data-o="${x.k}">${ausKb(x.k)}<span>${x.n}</span></button>`).join('')}</div></div>
  <div class="fld"><span class="lbl">Tiempo</span><div class="seg s3" id="eT"><button data-v="d" class="${t==='d'?'on':''}">Día completo</button><button data-v="m" class="${t==='m'?'on':''}">Medio día</button><button data-v="h" class="${t==='h'?'on':''}">Por horas</button></div><p class="hint">Solo los días completos cuentan en el consolidado.</p></div>
  <div class="fld"><label class="lbl" for="eMot">Motivo de la corrección (obligatorio)</label><textarea id="eMot" maxlength="400" placeholder="Ej. Estuvo en el IGSS de 8 a 9 y ya no se presentó a laborar">${ausEsc(mot)}</textarea></div></div>
  ${(a.hist||[]).length?`<div class="sec">Historial</div><ul class="hist">${ausHistTxt(a)}</ul>`:''}
  <div class="two" style="margin-top:14px"><button class="btn bs" id="eX">Cancelar</button><button class="btn bp" id="eOk">Guardar corrección</button></div>
  ${a.foto?`<button class="btn bs blk" id="eF" style="margin-top:8px">${ausIc.cam} Ver constancia</button>`:''}
  <p class="hint">El cambio queda en el historial con tu nombre y la hora, y se avisa por correo a la sucursal y a RR. HH.</p>`);
  o.querySelector('#eMot').oninput=e=>mot=e.target.value;
  o.querySelector('#eTp').onclick=e=>{const b=e.target.closest('[data-o]');if(!b)return;k=b.dataset.o;if(k==='AI'&&a.t!=='d')t='d';draw()};
  o.querySelector('#eT').onclick=e=>{const b=e.target.closest('[data-v]');if(!b)return;t=b.dataset.v;draw()};
  o.querySelector('#eX').onclick=ausCerrar;const f=o.querySelector('#eF');if(f)f.onclick=()=>ausVerFoto(id);
  o.querySelector('#eOk').onclick=async()=>{const m=mot.trim();if(!m)return toast('Escribe el motivo de la corrección');if(k===a.k&&t===a.t)return toast('No cambiaste nada');
   const body={k,t,mot:m};if(t!=='h')body.h=null;const r=await ausEscribir('upd',body,id);if(!r)return;ausAvisar(r,`Ausencias STG: supervisión corrigió el registro de ${ausTit(r.nombre)} a ${ausT(r.k).n}`,false);ausMailSheet(r,'upd','Corregido por supervisión · '+ausT(r.k).n)}};draw()}

/* ---------- consolidado: Excel (.xlsx), copiar y correo con el Excel adjunto ---------- */
const AUS_CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function ausCrc(b){let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=AUS_CRC[(c^b[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0}
function ausZip(files){const enc=new TextEncoder(),parts=[],cen=[];let off=0;
 for(const[name,txt]of files){const n=enc.encode(name),d=enc.encode(txt),crc=ausCrc(d),h=new DataView(new ArrayBuffer(30));
  h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(8,0,true);h.setUint32(14,crc,true);h.setUint32(18,d.length,true);h.setUint32(22,d.length,true);h.setUint16(26,n.length,true);
  parts.push(new Uint8Array(h.buffer),n,d);const c=new DataView(new ArrayBuffer(46));c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x0800,true);c.setUint32(16,crc,true);c.setUint32(20,d.length,true);c.setUint32(24,d.length,true);c.setUint16(28,n.length,true);c.setUint32(42,off,true);
  cen.push(new Uint8Array(c.buffer),n);off+=30+n.length+d.length}
 const cs=cen.reduce((s,x)=>s+x.length,0),e=new DataView(new ArrayBuffer(22));e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,cs,true);e.setUint32(16,off,true);
 return new Blob([...parts,...cen,new Uint8Array(e.buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})}
const ausX=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
function ausColL(i){let s='';i++;while(i>0){const m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26)}return s}
function ausXlsx(){const p=ausPer(AUS.per),L=ausConFiltrar(p).sort(ausOrden),days=[];for(let d=ausPd(p.i);d<=ausPd(p.f);d.setDate(d.getDate()+1))days.push(new Date(d));
 const tps=AUS_TP.map(t=>t.k),fills=AUS_TP.map(t=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${t.c.slice(1).toUpperCase()}"/></patternFill></fill>`).join('');
 // estilos: 0 normal · 1 encabezado · 2 domingo · 3 sucursal · 4.. tipo (completo) · 4+n.. tipo parcial (borde de color)
 const n=tps.length,xfs=['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>','<xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>','<xf numFmtId="0" fontId="0" fillId="3" borderId="1" applyFill="1" applyBorder="1"/>','<xf numFmtId="0" fontId="1" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>']
  .concat(tps.map((k,i)=>`<xf numFmtId="0" fontId="2" fillId="${5+i}" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>`))
  .concat(tps.map(()=>'<xf numFmtId="0" fontId="3" fillId="0" borderId="2" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>'))
  .concat(['<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/>','<xf numFmtId="0" fontId="1" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>']);
 const sB=4+2*n,sTot=sB+1;
 const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="4"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="9"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="9"/><color rgb="FF6E6E73"/><name val="Calibri"/></font></fonts><fills count="${5+n}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F1FC"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5E5EA"/></patternFill></fill>${fills}</fills><borders count="3"><border/><border><left style="thin"><color rgb="FFD1D1D6"/></left><right style="thin"><color rgb="FFD1D1D6"/></right><top style="thin"><color rgb="FFD1D1D6"/></top><bottom style="thin"><color rgb="FFD1D1D6"/></bottom></border><border><left style="dotted"><color rgb="FF8E8E93"/></left><right style="dotted"><color rgb="FF8E8E93"/></right><top style="dotted"><color rgb="FF8E8E93"/></top><bottom style="dotted"><color rgb="FF8E8E93"/></bottom></border></borders><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs></styleSheet>`;
 const H=['Sucursal','Código','Nombre','Puesto','Tipo'].concat(days.map(d=>String(d.getDate()))).concat(['Número total de días','Tiempo','Justificación','Estado']);
 const c=(r,i,v,s,num)=>`<c r="${ausColL(i)}${r}"${s?` s="${s}"`:''}${num?'':' t="inlineStr"'}>${num?`<v>${v}</v>`:`<is><t xml:space="preserve">${ausX(v)}</t></is>`}</c>`;
 const rows=[`<row r="1" ht="18" customHeight="1">${c(1,0,'Programación de ausencias del empleado · '+p.n,3)}</row>`,`<row r="2">${H.map((h,i)=>c(2,i,h,1)).join('')}</row>`];let r=3;
 L.forEach(a=>{const t=ausT(a.k),ti=tps.indexOf(a.k);let x=c(r,0,ausSucLbl(a.branch,a.region),sB)+c(r,1,a.codigo,sB)+c(r,2,ausTit(a.nombre),sB)+c(r,3,ausPuesto(a),sB)+c(r,4,a.k+' · '+t.n,sB);
  days.forEach((d,i)=>{const on=ausOnD(a,d);x+=on?c(r,5+i,a.k,ausFull(a)?4+ti:4+n+ti):c(r,5+i,'',d.getDay()?sB:2)});
  const j=5+days.length;x+=c(r,j,ausDiasC(a,p.i,p.f),sTot,1)+c(r,j+1,ausTiempo(a)+(ausFull(a)?'':' (no cuenta)'),sB)+c(r,j+2,(a.j||'')+((a.hist||[]).length?' (antes: '+ausT(a.hist[a.hist.length-1].de).n+')':''),sB)+c(r,j+3,a.vac?'Vacaciones STG':AUS_EST[a.estado],sB);
  rows.push(`<row r="${r}">${x}</row>`);r++});
 const tot=L.reduce((s,a)=>s+ausDiasC(a,p.i,p.f),0);rows.push(`<row r="${r+1}">${c(r+1,2,'Total: '+new Set(L.map(a=>a.col_id)).size+' colaboradores',3)}${c(r+1,5+days.length,tot,sTot,1)}</row>`);
 r+=3;rows.push(`<row r="${r}">${c(r,0,'Claves',3)}</row>`);AUS_TP.forEach((t,i)=>{r++;rows.push(`<row r="${r}">${c(r,0,t.k,4+i)}${c(r,1,t.n,0)}</row>`)});
 const cols=`<cols><col min="1" max="1" width="18" customWidth="1"/><col min="2" max="2" width="8" customWidth="1"/><col min="3" max="3" width="28" customWidth="1"/><col min="4" max="4" width="14" customWidth="1"/><col min="5" max="5" width="20" customWidth="1"/><col min="6" max="${5+days.length}" width="4.3" customWidth="1"/><col min="${6+days.length}" max="${6+days.length}" width="10" customWidth="1"/><col min="${7+days.length}" max="${7+days.length}" width="18" customWidth="1"/><col min="${8+days.length}" max="${8+days.length}" width="40" customWidth="1"/><col min="${9+days.length}" max="${9+days.length}" width="14" customWidth="1"/></cols>`;
 const sheet=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane xSplit="3" ySplit="2" topLeftCell="D3" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows.join('')}</sheetData></worksheet>`;
 const nm=('Ausencias '+p.n).slice(0,31);
 const blob=ausZip([['[Content_Types].xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
  ['_rels/.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
  ['xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${ausX(nm)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
  ['xl/styles.xml',styles],['xl/worksheets/sheet1.xml',sheet]]);
 const reg=AUS.fs?AUS.fs.split('|')[0]:ausRol()==='supervisor'||ausRol()==='sucursal'?me.region:'';
 return{blob,name:`Ausencias_${reg?'Region'+reg+'_':''}${AUS.fs?ausCod(AUS.fs.split('|')[1])+'_':''}${p.n.replace(/\s+/g,'_')}.xlsx`.replace(/[^\w.\-áéíóúñÁÉÍÓÚÑ]/g,'_'),L,p}}
function ausBajar(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}
function ausCopiar(){const p=ausPer(AUS.per),L=ausConFiltrar(p).sort(ausOrden);const q=v=>String(v==null?'':v).replace(/[\t\n\r]+/g,' ');
 const tsv='Sucursal\tCódigo\tNombre\tTipo\tDesde\tHasta\tDías\tTiempo\tJustificación\n'+L.map(a=>[ausSucLbl(a.branch,a.region),a.codigo,ausTit(a.nombre),a.k,a.ini,a.fin,ausDiasC(a,p.i,p.f),ausTiempo(a),a.j].map(q).join('\t')).join('\n');
 navigator.clipboard.writeText(tsv).then(()=>toast('Copiado: pégalo en Excel'),()=>toast('No se pudo copiar'))}
function ausB64(u8){let s='';for(let i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));return btoa(s).replace(/.{76}/g,'$&\r\n')}
const ausHdr=s=>'=?UTF-8?B?'+btoa(unescape(encodeURIComponent(s)))+'?=';
async function ausEml(m,x){const bd='nexa-aus-'+Date.now().toString(36),buf=new Uint8Array(await x.blob.arrayBuffer()),body=ausB64(new TextEncoder().encode(m.body));
 const eml=['X-Unsent: 1',m.to.length?'To: '+m.to.join(', '):'',m.cc.length?'Cc: '+m.cc.join(', '):'','Subject: '+ausHdr(m.subj),'MIME-Version: 1.0',`Content-Type: multipart/mixed; boundary="${bd}"`,'',`--${bd}`,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',body,`--${bd}`,
  `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="${x.name}"`,`Content-Disposition: attachment; filename="${x.name}"`,'Content-Transfer-Encoding: base64','',ausB64(buf),`--${bd}--`,''].filter((l,i)=>l!==''||i>5).join('\r\n');
 return new Blob([eml],{type:'message/rfc822'})}
function ausConsMail(){const x=ausXlsx(),p=x.p,L=x.L;if(!L.length)return toast('No hay ausencias en este mes');
 const reg=AUS.fs?AUS.fs.split('|')[0]:(ausRol()==='admin'||ausRol()==='visualizador')?(new Set(L.map(a=>String(a.region))).size===1?String(L[0].region):''):String(me.region);
 const c=reg?ausCfgDe(reg):{para:'',cc:''};const by=new Map();L.forEach(a=>{const k=ausSucLbl(a.branch,a.region);if(!by.has(k))by.set(k,[]);by.get(k).push(a)});
 const body=[`Consolidado de ausencias · ${p.n}${reg?' · Región '+reg:''}`,``,...[...by.entries()].flatMap(([s,l])=>[s,...l.map(a=>`  ${a.k}  ${a.codigo} ${ausTit(a.nombre)} · ${ausRng(a)} · ${ausDiasC(a,p.i,p.f)} día(s)${a.j?' · '+a.j:''}`),'']),`Total: ${L.length} registros · ${L.reduce((s,a)=>s+ausDiasC(a,p.i,p.f),0)} días completos.`,`Se adjunta el Excel del consolidado.`,``,`Nexa Sistegua · https://nexacorp.pages.dev`].join('\n');
 const m={to:ausMails(c.para),cc:ausMails(c.cc),subj:`[Ausencias STG] Consolidado ${p.n}${reg?' · Región '+reg:''}`,body},cel=innerWidth<700||/Android|iPhone|iPad/i.test(navigator.userAgent),file=typeof File==='function'?new File([x.blob],x.name,{type:x.blob.type}):null;
 const share=cel&&file&&navigator.canShare&&navigator.canShare({files:[file]});
 const o=ausOv(`<h2>Enviar consolidado por Outlook</h2><p class="hint" style="margin:4px 0 12px">${share?'Se abre el menú Compartir del teléfono: eliges <b>Outlook</b> y el correo sale con el Excel ya adjunto. Revisa el destinatario en Outlook.':'Se descarga un borrador de correo (.eml): al abrirlo, <b>Outlook de escritorio</b> muestra el correo con destinatarios, asunto, texto y el Excel ya adjunto. Solo le das Enviar.'}</p>
 <div class="card mp"><div class="r"><span>Para</span>${ausEsc(m.to.join(', ')||'—')}</div>${m.cc.length?`<div class="r"><span>CC</span>${ausEsc(m.cc.join(', '))}</div>`:''}<div class="r"><span>Asunto</span><b>${ausEsc(m.subj)}</b></div>
 <div class="r"><span>Adjunto</span><b class="adj"><span class="k" style="background:#1d6f4224;color:#1d6f42;flex:none">XLSX</span>${ausEsc(x.name)}</b></div><pre>${ausEsc(m.body)}</pre></div>
 <div style="display:grid;gap:8px;margin-top:14px"><button class="btn bp blk" id="mGo">${ausIc.mail} ${share?'Compartir con Outlook':'Abrir Outlook con el Excel adjunto'}</button><div class="two"><button class="btn bs" id="mXl">Solo descargar Excel</button><button class="btn bs" id="mX">Cerrar</button></div></div>
 <p class="hint">${share?'Si Outlook no aparece en Compartir, usa «Solo descargar Excel» y adjúntalo a mano.':'Si el borrador no abre en Outlook (por ejemplo en Mac o con Outlook web), usa «Solo descargar Excel» y adjúntalo a mano.'}${m.to.length?'':' Aún no hay correos configurados para esta región.'}</p>`);
 o.querySelector('#mX').onclick=ausCerrar;o.querySelector('#mXl').onclick=()=>ausBajar(x.blob,x.name);
 o.querySelector('#mGo').onclick=async()=>{if(share){try{await navigator.share({files:[file],title:m.subj,text:m.body})}catch(e){if(e&&e.name!=='AbortError')toast('No se pudo compartir: descarga el Excel')}return}
  try{ausBajar(await ausEml(m,x),x.name.replace(/\.xlsx$/,'')+'.eml');toast('Abre el archivo descargado: se abre en Outlook listo para enviar')}catch(e){toast('No se pudo preparar el correo')}}}

/* ---------- eventos (delegados, solo dentro de .aw) ---------- */
document.addEventListener('click',e=>{const w=e.target.closest('.aw');if(!w||w.classList.contains('aov')&&!e.target.closest('#awr'))return;
 const tr=e.target.closest('tr[data-ed]');if(tr&&tr.closest('#awr'))return ausEditarDlg(+tr.dataset.ed);
 const b=e.target.closest('button');if(!b||!b.closest('#awr'))return;const S=AUS.S;
 if(b.dataset.atab){AUS.tab=b.dataset.atab;ausPaint();scrollTo(0,0);return}
 if(b.dataset.edb)return ausEditarDlg(+b.dataset.edb);
 if(b.dataset.fk!==undefined){AUS.fk=b.dataset.fk;ausPaint();return}
 if(b.dataset.d){AUS.dsel=b.dataset.d;ausPaint();return}
 if(b.closest('#cMv')){AUS.mv=b.dataset.v;ausPaint.centrar=1;ausPaint();return}
 if(b.closest('#fModo')){S.modo=b.dataset.v;ausPaint();return}
 if(b.dataset.k){S.k=b.dataset.k;if(S.k==='R'){S.t='h';S.h1='08:00';S.h2='08:40'}const t=ausT(S.k);if(t.ley){S.t='d';S.fi=ausFinLey(S.i,t.ley)}ausPaint();return}
 if(b.closest('#fT')){S.t=b.dataset.v;ausPaint();return}
 if(b.id==='fGo')return ausGuardar(true);if(b.id==='fSave')return ausGuardar(false);
 if(b.dataset.f){const id=b.dataset.f;if(String(id).startsWith('v'))return toast('Vacaciones programadas en Vacaciones STG');return ausEditarDlg(+id)}
 if(b.dataset.aut)return ausAutorizar(+b.dataset.aut);
 if(b.dataset.rch)return ausRechazarDlg(+b.dataset.rch);
 if(b.dataset.csi)return ausMotivoDlg(+b.dataset.csi);
 if(b.dataset.csn)return ausSinMotivo(+b.dataset.csn);
 if(b.id==='cMail')return ausConsMail();
 if(b.id==='cXls'){const x=ausXlsx();if(!x.L.length)return toast('No hay ausencias en este mes');return ausBajar(x.blob,x.name)}
 if(b.id==='cCopy')return ausCopiar();
 if(b.id==='gSave')return ausCfgSave();
 if(b.id==='gMailPref'){try{if(typeof mailChoose==='function'){window.__lastMail=null;window.__mailAfter=null;mailChoose()}}catch(err){}return}
});
document.addEventListener('input',e=>{const t=e.target;if(!t.closest||!t.closest('#awr'))return;const S=AUS.S;
 if(t.id==='fCod'){S.cod=t.value;const col=ausFindCol(S.cod),otro=S.cod&&!col&&AUS.cols.some(x=>String(x.codigo).toUpperCase()===S.cod.trim().toUpperCase());const w=document.getElementById('fWho');if(w)w.innerHTML=ausWho(col,otro)}
 if(t.id==='fJ'||t.id==='fJx')S.j=t.value});
document.addEventListener('change',e=>{const t=e.target;if(!t.closest||!t.closest('#awr'))return;const S=AUS.S;
 if(t.id==='fH1'||t.id==='fH2'){S[t.id==='fH1'?'h1':'h2']=t.value;ausPaint()}
 if(t.id==='fI'){S.i=t.value||ausHoy();if(S.fi<S.i)S.fi=S.i;const k=S.k&&ausT(S.k);if(k&&k.ley)S.fi=ausFinLey(S.i,k.ley);ausPaint()}
 if(t.id==='fF'){S.fi=t.value||S.i;if(S.fi<S.i)S.fi=S.i;ausPaint()}
 if(t.id==='cPer')ausMes(t.value);if(t.id==='cSuc'){AUS.fs=t.value;ausPaint()}if(t.id==='gReg'){AUS.cfgReg=t.value;ausPaint()}});
let ausCelAnt=innerWidth<700;addEventListener('resize',()=>{const c=innerWidth<700;if(c!==ausCelAnt){ausCelAnt=c;if(view==='aus'&&AUS.tab==='con')ausPaint()}});

V.aus=()=>ausView();
/* matriz: agrega «aus» a los roles con acceso; el interruptor la quita a todos */
function ausPerm(k,p){if(!p||!p.views)return p;if(!ausOn())return p.views.includes('aus')?{...p,views:p.views.filter(v=>v!=='aus')}:p;if(['admin','supervisor','sucursal','visualizador'].includes(k)&&!p.views.includes('aus'))return{...p,views:[...p.views,'aus']};return p}
ICO.aus='<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M9.5 14.5l5 5M14.5 14.5l-5 5"/>';
