/* ===== v590 · SOLICITUDES DE EPP (equipo de protección personal) =====
   Tabla propia pa_epp (supabase/auto/epp_solicitudes.sql): la seguridad está en el servidor (RLS + disparador por rol).
   Flujo: sucursal pide (varios colaboradores, varios EPP cada uno) → supervisor aprueba (elige quién atiende) o rechaza con motivo
          → se marca enviado desde «Envío por sucursal» → la sucursal confirma recibido.
   Consumo bajo: solo se consulta al abrir la pantalla (pendientes + cerradas de 90 días, columnas justas); al volver solo se pide
   lo cambiado (updated_at); sin sondeo ni Realtime; cada escritura devuelve la fila y no se recarga la lista.
   Catálogo, tallas y puestos: «FORMATOS CONSOLIDADOS» (pestañas VD y 7 SOL.EPP). Interruptor: localStorage nx_epp=0 oculta la pantalla. */
const eppOn=()=>{try{return localStorage.getItem('nx_epp')!=='0'}catch(e){return true}};
const EPP_ROPA=['S','M','L','XL','XXL','XXXL','UNITALLA'];
const EPP_PRD=[['PLAYERAS (AUXILIARES)','Playeras','playera',EPP_ROPA],['CAMISA (ADMINISTRATIVO)','Camisa admin.','camisa',EPP_ROPA],['GUANTES','Guantes','guante',['S','M','L','XL']],['ARNÉS','Arnés','arnes',null],['CUCHILLA','Cuchilla','cuchilla',null],['BOTAS','Botas','botas',Array.from({length:16},(_,i)=>String(30+i))],['CASCO BLANCO','Casco blanco','casco',null],['CASCO ROJO','Casco rojo','casco',null],['FAJA LUMBAR','Faja lumbar','faja',['S','M','L','XL','XXL']],['CHALECO REFLECTIVO','Chaleco reflectivo','chaleco',EPP_ROPA],['BANDERÍN','Banderín','banderin',null],['GABACHA','Gabacha','gabacha',EPP_ROPA]];
const EPP_PUESTOS=['AUXILIAR DE BODEGA','ENCARGADO/FACTURADOR','PILOTO','MONTACARGUISTA','JEFE DE TIENDA','COMODÍN','VENDEDOR','MONTACARGUISTA (TEMPORAL)'];
const EPP_ATIENDE=['Roberto Carlos','Emily Gómez'];
const EPP_IC={playera:'<path d="M8 3l-5 3 2 4 2-1v12h10V9l2 1 2-4-5-3a4 4 0 01-8 0z"/>',camisa:'<path d="M8 3l-5 3 2 4 2-1v12h10V9l2 1 2-4-5-3-4 4z"/><path d="M12 7v14"/>',guante:'<path d="M7 21v-6l-2-4V7a1.5 1.5 0 013 0v3V4.5a1.5 1.5 0 013 0V10V3.5a1.5 1.5 0 013 0V10V5.5a1.5 1.5 0 013 0V14l-2 3v4"/>',arnes:'<circle cx="12" cy="4" r="2"/><path d="M7 8l5 4 5-4M12 12v9M7 8v6l5 3 5-3V8"/>',cuchilla:'<path d="M3 17l11-11 3 3-8 8H3z"/><path d="M14 6l3-3 4 4-3 3"/>',botas:'<path d="M6 3h6v9l6 3a2 2 0 011 2v3H5V3z"/><path d="M5 17h14"/>',casco:'<path d="M3 17h18M5 17a7 7 0 0114 0"/><path d="M10 10V6h4v4"/>',faja:'<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M10 8v8M14 8v8"/>',chaleco:'<path d="M8 3L4 6v15h6V9l2-2 2 2v12h6V6l-4-3-2 3z"/><path d="M4 14h6M14 14h6"/>',banderin:'<path d="M5 21V3"/><path d="M5 4h12l-3 4 3 4H5"/>',gabacha:'<path d="M9 3h6v4l4 2v12H5V9l4-2z"/><path d="M9 14h6"/>'};
const eppIc=k=>`<svg class="epi" viewBox="0 0 24 24">${EPP_IC[k]||''}</svg>`;
const eppP=n=>EPP_PRD.find(p=>p[0]===n)||[n,String(n||'').toLowerCase(),'playera',null];
/* Códigos de sucursal: hoja «Sucursales» de supervisión (región 2). El administrador completa los demás en «Códigos» (se guardan en la configuración). */
/* Códigos de sucursal = número de la hoja de personal de la región («DATOS PARA EDITAR», columna SUCURSAL: «1 SAN JUAN SACATEPÉQUEZ»…). El 8 no aparece en la hoja; las demás sucursales se cargan en EPP → Códigos (cfg.eppCod manda). */
const EPP_COD0=[[/^SAN JUAN/,'1'],[/JOCOTENANGO/,'2'],[/CHIMALTENANGO/,'3'],[/SOLOLA/,'4'],[/QUICHE/,'5'],[/HUEHUETENANGO/,'6'],[/^(XELA|QUETZALTENANGO)( 1)?$/,'7'],[/TOTONICAPAN/,'9'],[/SACAPULAS/,'10'],[/NEBAJ/,'11']];
const eppNorm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/\s+/g,' ').trim();
const eppCod=b=>{const c=db&&db.cfg&&db.cfg.eppCod;if(c&&c[b])return String(c[b]);const n=eppNorm(b),m=EPP_COD0.find(x=>x[0].test(n));return m?m[1]:''};
const EPP_ST={por:['Por aprobar','eps-por'],apr:['Por enviar','eps-apr'],env:['En camino','eps-env'],rec:['Recibida','eps-rec'],rch:['Rechazada','eps-rch']};
const EPP_COLS='id,region,branch,suc_cod,estado,lineas,creado_nombre,atiende,motivo,aprobado_por,aprobado_at,enviado_at,recibido_at,created_at,updated_at';
const EPP={list:[],loaded:false,loading:false,err:'',sub:null,tab:'sol',sel:null,fs:{suc:'',st:'',pr:''},dr:null,ln:null,pack:{},busy:false,incl:false,codes:false};
const eppId=r=>'EPP-'+String(r.id).padStart(4,'0');
const eppF=t=>{if(!t)return'';const d=new Date(t);return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear()};
const eppPz=ln=>(ln||[]).reduce((t,l)=>t+(+l.q||0),0);
const eppRes=r=>{const m={};(r.lineas||[]).forEach(l=>{const k=eppP(l.pr)[1];m[k]=(m[k]||0)+(+l.q||0)});return Object.entries(m).map(([k,v])=>v+' '+k.toLowerCase()).join(' · ')};
const eppSup=()=>me&&(me.role==='admin'||me.role==='supervisor');
const eppSucLbl=b=>{const c=eppCod(b);return(c?`<span class="epcode">${esc(c)}</span> `:'')+esc(b)};
const eppGrupos=ln=>{const g=[];(ln||[]).forEach((l,i)=>{let x=g.find(y=>y.c===l.c);if(!x)g.push(x={c:l.c,n:l.n,p:l.p,it:[]});x.it.push({...l,i})});return g};
const eppEq=l=>`${esc(eppP(l.pr)[1])}${l.t&&l.t!=='NA'?` <span class="epmu epnw">· ${l.t==='UNITALLA'?'unitalla':'talla '+esc(l.t)}</span>`:''}`;

/* ---------- datos ---------- */
async function eppLoad(inc){if(EPP.loading||!Supa.on||!Supa.sb)return;EPP.loading=true;
 try{const sb=Supa.sb,since=new Date(Date.now()-90*864e5).toISOString();let rows=[];
  if(inc&&EPP.loaded){const mx=EPP.list.reduce((m,r)=>r.updated_at>m?r.updated_at:m,'');const{data,error}=await sb.from('pa_epp').select(EPP_COLS).gt('updated_at',mx||'1970-01-01').order('updated_at',{ascending:false}).limit(500);if(error)throw error;rows=data||[];
   rows.forEach(r=>{const i=EPP.list.findIndex(x=>x.id===r.id);if(i>=0)EPP.list[i]=r;else EPP.list.push(r)})}
  else{const[a,b]=await Promise.all([sb.from('pa_epp').select(EPP_COLS).in('estado',['por','apr','env']).order('id',{ascending:false}).limit(500),sb.from('pa_epp').select(EPP_COLS).in('estado',['rec','rch']).gte('updated_at',since).order('id',{ascending:false}).limit(500)]);
   if(a.error||b.error)throw(a.error||b.error);EPP.list=(a.data||[]).concat(b.data||[])}
  EPP.list.sort((x,y)=>y.id-x.id);EPP.err='';EPP.loaded=true}
 catch(e){const m=String(e&&e.message||e);EPP.err=/does not exist|relation|schema cache/i.test(m)?'Falta crear la tabla de solicitudes de EPP en Supabase (epp_solicitudes.sql).':m;EPP.loaded=true}
 EPP.loading=false;if(view==='epp'&&!eppEditando())render()}
const eppEditando=()=>{const a=document.activeElement;return!!(a&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)&&a.closest&&a.closest('.eppov'))};
async function eppUpd(r,cambio,okMsg){if(EPP.busy)return null;EPP.busy=true;
 try{const{data,error}=await Supa.sb.from('pa_epp').update(cambio).eq('id',r.id).select(EPP_COLS);if(error)throw error;const n=(data||[])[0];if(!n){toast('No tienes permiso para este cambio');return null}
  const i=EPP.list.findIndex(x=>x.id===n.id);if(i>=0)EPP.list[i]=n;toast(okMsg);return n}
 catch(e){toast('No se pudo guardar: '+String(e&&e.message||e));return null}finally{EPP.busy=false}}
function eppAvisar(r,txt,aSup){try{const to=aSup?usersWhere(u=>u.role==='supervisor'&&String(u.region)===String(r.region)):branchUsers({branch:r.branch,region:String(r.region)});if(to.length){notify(txt,to);save()}}catch(e){}}

/* ---------- pantalla ---------- */
function eppView(){
 const sup=eppSup(),suc=me.role==='sucursal';
 if(!Supa.on)return hd('epp','Solicitudes de EPP','Equipo de protección personal','')+'<div class="card">Las solicitudes de EPP necesitan la conexión con la nube.</div>';
 if(!EPP.loaded&&!EPP.loading){EPP._t=Date.now();eppLoad()}else if(EPP.loaded&&!EPP.loading&&Date.now()-(EPP._t||0)>60000){EPP._t=Date.now();eppLoad(true)}
 if(EPP.sub&&EPP.sub.v==='nueva')return eppNueva();
 if(EPP.sub&&EPP.sub.v==='det'){const r=EPP.list.find(x=>x.id===EPP.sub.id);if(r)return hd('epp',eppId(r),eppSucLbl(r.branch)+' · '+eppF(r.created_at),'')+`<div class="epw epfrm">${eppDet(r,false)}</div>`;EPP.sub=null}
 const sub=suc?eppSucLbl(me.branch):sup?(me.role==='admin'?'Todas las regiones':'Región '+esc(me.region)):'Consulta';
 const head=hd('epp','Solicitudes de EPP',sub,'');
 if(EPP.err)return head+`<div class="card" style="border:1px solid #fca5a5;color:#b42318">${esc(EPP.err)}</div>`;
 if(!EPP.loaded)return head+'<div class="card">Cargando…</div>';
 if(suc)return head+eppSucView();
 const tabs=[['sol','Solicitudes']].concat(sup?[['env','Envío por sucursal']]:[]).concat([['con','Consolidado para compra']]).concat(me.role==='admin'?[['cod','Códigos']]:[]);
 if(!tabs.some(t=>t[0]===EPP.tab))EPP.tab='sol';
 return head+`<div class="epw"><nav class="eptabs">${tabs.map(t=>`<button class="${EPP.tab===t[0]?'on':''}" onclick="EPP.tab='${t[0]}';render()">${t[1]}</button>`).join('')}</nav>`+(EPP.tab==='env'?eppEnv():EPP.tab==='con'?eppCon():EPP.tab==='cod'?eppCodigos():eppSupView())+'</div>'}

function eppSucView(){
 const L=EPP.list.filter(r=>r.branch===me.branch),c=k=>L.filter(r=>r.estado===k).length,env=L.find(r=>r.estado==='env');
 return `<div class="epw epfrm"><button class="epbtn epbp epbig" onclick="eppNuevaIr()"><svg class="epi" viewBox="0 0 24 24" style="stroke-width:2.4"><path d="M12 5v14M5 12h14"/></svg>Nueva solicitud</button>
 <div class="epkp"><div class="epcard"><b class="eps-por">${c('por')}</b><span>Por aprobar</span></div><div class="epcard"><b class="eps-env">${c('apr')+c('env')}</b><span>Aprobadas</span></div><div class="epcard"><b class="eps-rec">${c('rec')}</b><span>Recibidas</span></div></div>
 ${env?`<div class="epcard epaviso"><div style="flex:1"><b>¿Ya llegó el equipo?</b><p>Confirma lo recibido para cerrar la solicitud ${eppId(env)}.</p></div><button class="epbtn epbp" onclick="eppAbrir(${env.id})">Confirmar</button></div>`:''}
 <div class="epsec">Mis solicitudes</div><div class="epcard eplst">${L.map(r=>`<div class="epit" onclick="eppAbrir(${r.id})"><div class="m"><b>${eppId(r)}</b> <span class="epmu">· ${eppF(r.created_at)}</span><p>${esc(eppRes(r))}</p></div><span class="epdot ${EPP_ST[r.estado][1]}">${EPP_ST[r.estado][0]}</span></div>`).join('')||'<div class="epempty">Aún no hay solicitudes. Toca «Nueva solicitud».</div>'}</div></div>`}

function eppAbrir(id){if(innerWidth>=900&&me.role!=='sucursal'){EPP.sel=id;render();return}EPP.sub={v:'det',id};render();try{scrollTo(0,0)}catch(e){}}

/* supervisor / admin / visualizador */
function eppFiltradas(){const f=EPP.fs;return EPP.list.filter(r=>(!f.suc||r.branch===f.suc)&&(!f.st||r.estado===f.st)&&(!f.pr||(r.lineas||[]).some(l=>l.pr===f.pr)))}
function eppSupView(){
 const pc=innerWidth>=900,L=eppFiltradas(),c=k=>EPP.list.filter(r=>r.estado===k).length,sucs=[...new Set(EPP.list.map(r=>r.branch).concat(me.role==='supervisor'?branchesOf(me.region):[]))].sort((a,b)=>a.localeCompare(b,'es'));
 if(!L.find(r=>r.id===EPP.sel))EPP.sel=L[0]?L[0].id:null;
 const kp=`<div class="epkp ep5"><div class="epcard epck" onclick="EPP.fs.st='por';render()"><b class="eps-por">${c('por')}</b><span>Por aprobar</span></div><div class="epcard epck" onclick="${eppSup()?"EPP.tab='env'":"EPP.fs.st='apr'"};render()"><b class="eps-apr">${c('apr')}</b><span>Por enviar</span></div><div class="epcard epck" onclick="EPP.fs.st='env';render()"><b class="eps-env">${c('env')}</b><span>En camino</span></div><div class="epcard epck" onclick="EPP.fs.st='rec';render()"><b class="eps-rec">${c('rec')}</b><span>Recibidas</span></div><div class="epcard"><b>${EPP.list.filter(r=>r.estado!=='rch').reduce((t,r)=>t+eppPz(r.lineas),0)}</b><span>Piezas pedidas</span></div></div>`;
 const flt=`<div class="epflt"><select onchange="EPP.fs.suc=this.value;render()"><option value="">Todas las sucursales</option>${sucs.map(b=>`<option value="${esc(b)}" ${EPP.fs.suc===b?'selected':''}>${esc((eppCod(b)?eppCod(b)+' · ':'')+b)}</option>`).join('')}</select><select onchange="EPP.fs.st=this.value;render()"><option value="">Todos los estados</option>${Object.entries(EPP_ST).map(([k,v])=>`<option value="${k}" ${EPP.fs.st===k?'selected':''}>${v[0]}</option>`).join('')}</select><select onchange="EPP.fs.pr=this.value;render()"><option value="">Todo el EPP</option>${EPP_PRD.map(p=>`<option value="${esc(p[0])}" ${EPP.fs.pr===p[0]?'selected':''}>${esc(p[1])}</option>`).join('')}</select></div>`;
 const vacio=`<div class="epempty">${EPP.list.length?'Sin solicitudes con estos filtros.':'Todavía no hay solicitudes de EPP.'}</div>`;
 if(!pc)return kp+flt+`<div class="epcard eplst">${L.map(r=>`<div class="epit" onclick="eppAbrir(${r.id})"><div class="m"><b>${eppSucLbl(r.branch)}</b><p>${eppId(r)} · ${eppF(r.created_at)} · ${esc(eppRes(r))}</p></div><span class="epdot ${EPP_ST[r.estado][1]}">${EPP_ST[r.estado][0]}</span></div>`).join('')||vacio}</div>`;
 const s=EPP.list.find(r=>r.id===EPP.sel);
 return kp+`<div class="epgrid"><div>${flt}<div class="epcard eptbl"><table><thead><tr><th>Código</th><th>Sucursal</th><th>Solicitud</th><th>Fecha</th><th>Equipo</th><th class="rt">Piezas</th><th>Estado</th></tr></thead><tbody>${L.map(r=>`<tr class="${r.id===EPP.sel?'sel':''}" onclick="EPP.sel=${r.id};render()"><td>${eppCod(r.branch)?`<span class="epcode">${esc(eppCod(r.branch))}</span>`:'<span class="epmu">—</span>'}</td><td><b>${esc(r.branch)}</b></td><td>${eppId(r)}</td><td>${eppF(r.created_at)}</td><td class="epmu epcut">${esc(eppRes(r))}</td><td class="rt">${eppPz(r.lineas)}</td><td><span class="epdot ${EPP_ST[r.estado][1]}">${EPP_ST[r.estado][0]}</span></td></tr>`).join('')||`<tr><td colspan="7">${vacio}</td></tr>`}</tbody></table></div></div><div class="epside epcard">${s?eppDet(s,true):'<div class="epempty">Elige una solicitud.</div>'}</div></div>`}

function eppDet(r,side){
 const sup=eppSup(),st=r.estado,quien=id=>{const u=db.users.find(x=>x.id===id);return u?u.name:''};
 const ev=[['Solicitada',eppF(r.created_at)+(r.creado_nombre?' · '+esc(r.creado_nombre):''),true],[st==='rch'?'Rechazada':'Aprobada',st==='rch'?esc(r.motivo||''):r.aprobado_at?eppF(r.aprobado_at)+(r.atiende?' · Atiende: '+esc(r.atiende):''):'Pendiente del supervisor',st!=='por']].concat(st==='rch'?[]:[['Enviada a la sucursal',r.enviado_at?eppF(r.enviado_at):'Pendiente de envío',['env','rec'].includes(st)],['Recibida en sucursal',r.recibido_at?eppF(r.recibido_at):'La sucursal confirma al recibir',st==='rec']]);
 const G=eppGrupos(r.lineas),pz=eppPz(r.lineas);
 let acc='';
 if(sup&&st==='por')acc=`<button class="epbtn epbd" onclick="eppRechazar(${r.id})">Rechazar</button><button class="epbtn epbp" onclick="eppAprobar(${r.id})">Aprobar</button>`;
 else if(sup&&st==='apr')acc=`<button class="epbtn epbd" onclick="eppRechazar(${r.id})">Rechazar</button><button class="epbtn epbp" onclick="eppEnviado([${r.id}])">Marcar enviado</button>`;
 else if((me.role==='sucursal'||sup)&&st==='env')acc=`<button class="epbtn epbp" onclick="eppRecibir(${r.id})">${me.role==='sucursal'?'Confirmar que recibimos todo':'Marcar recibida'}</button>`;
 return `<div class="epcard${side?' epflat':''}">${side?`<div class="ephd2"><h3>${eppId(r)}</h3><p class="epmu">${eppSucLbl(r.branch)} · ${eppF(r.created_at)}</p></div>`:''}
  <div class="epst"><span class="epdot ${EPP_ST[st][1]}">${EPP_ST[st][0]}</span></div>
  <div class="eptl">${ev.map(e=>`<div class="epev ${e[2]?'done':''}"><i></i><div><b>${e[0]}</b><p>${e[1]}</p></div></div>`).join('')}</div></div>
  <div class="epsec">${pz} pieza${pz===1?'':'s'} · ${G.length} colaborador${G.length===1?'':'es'}</div>
  <div class="epcard${side?' epflat':''}">${G.map(g=>eppGrupo(g,false)).join('')}</div>
  ${acc?`<div class="${side?'epacts':'epfoot'}"><div class="in">${acc}</div></div>`:''}`}
const eppIni=n=>String(n||'?').trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase();
const eppGrupo=(g,edit)=>{const pz=g.it.reduce((t,l)=>t+(+l.q||0),0);return `<div class="epcg"><div class="epcgh"><span class="epav">${esc(eppIni(g.n))}</span><div class="m"><b>${esc(g.n||'')}</b><p>${esc(g.c)}${g.p?' · '+esc(String(g.p).toLowerCase()):''} · ${pz} pieza${pz===1?'':'s'}</p></div>${edit?`<button class="epbtn epbs epsm" onclick="eppLinea('${esc(g.c)}')">+ EPP</button>`:''}</div>
 ${g.it.map(l=>`<div class="epcgi"><span class="q">${+l.q||0}</span>${eppIc(eppP(l.pr)[2])}<span class="m">${eppEq(l)}</span>${edit?`<button class="epx" aria-label="Quitar" onclick="EPP.dr.ln.splice(${l.i},1);render()"><svg class="epi" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`:''}</div>`).join('')}</div>`};

/* ---------- nueva solicitud (sucursal) ---------- */
function eppNuevaIr(){EPP.dr={ln:[]};EPP.sub={v:'nueva'};render();try{scrollTo(0,0)}catch(e){}}
function eppNueva(){
 const G=eppGrupos(EPP.dr.ln),pz=eppPz(EPP.dr.ln),cod=eppCod(me.branch);
 return hd('epp','Nueva solicitud de EPP',eppSucLbl(me.branch),'')+`<div class="epw epfrm">
 <div class="epcard"><div class="epfld"><label>Sucursal</label><div class="epro">${cod?`<span class="epcode">${esc(cod)}</span>`:''}${esc(me.branch)}<span class="epmu" style="margin-left:auto;font-weight:400">${eppF(Date.now())}</span></div></div></div>
 <div class="epsec">Equipo solicitado${pz?` · ${G.length} colaborador${G.length===1?'':'es'} · ${pz} pieza${pz===1?'':'s'}`:''}</div>
 <div class="epcard">${G.map(g=>eppGrupo(g,true)).join('')}<div class="epcgh epadd" onclick="eppLinea()"><span class="epav epavp"><svg class="epi" viewBox="0 0 24 24" style="stroke-width:2.4"><path d="M12 5v14M5 12h14"/></svg></span><div class="m"><b>${G.length?'Agregar otro colaborador':'Agregar colaborador'}</b><p>Código, puesto y todo el EPP que necesita</p></div></div></div>
 <p class="ephint">Cada colaborador puede llevar varios EPP, cada uno con su talla y cantidad. Tu supervisor recibe el aviso al enviar.</p>
 <div class="epfoot"><div class="in"><button class="epbtn epbp" ${pz&&!EPP.busy?'':'disabled'} onclick="eppEnviar()">Enviar solicitud</button></div></div></div>`}
function eppLinea(cod){const g=cod&&eppGrupos(EPP.dr.ln).find(x=>x.c===cod);EPP.ln=g?{c:g.c,n:g.n,p:g.p,fijo:1,it:[]}:{c:'',n:'',p:'',it:[]};eppHoja()}
function eppTog(i){const pr=EPP_PRD[i][0],L=EPP.ln,k=L.it.findIndex(x=>x.pr===pr);if(k>=0)L.it.splice(k,1);else L.it.push({pr,t:EPP_PRD[i][3]?'':'NA',q:1});eppHoja()}
function eppCerrar(){const o=document.querySelector('.eppov');if(o)o.remove()}
function eppOv(html){let o=document.querySelector('.eppov');const st=o?o.querySelector('.epsheet').scrollTop:0;if(!o){o=document.createElement('div');o.className='eppov';o.style.cssText='position:fixed;inset:0;z-index:2000';o.onclick=e=>{if(e.target===o)eppCerrar()};document.body.appendChild(o)}
 o.innerHTML=`<div class="epsheet epw"><div class="epgrab"></div>${html}</div>`;o.querySelector('.epsheet').scrollTop=st;return o}
function eppHoja(){
 const L=EPP.ln,n=L.it.length,pz=L.it.reduce((t,x)=>t+x.q,0),X='<svg class="epi" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
 const h=`<h2>${L.fijo?'Más EPP para '+esc(String(L.n).split(' ')[0]):'Agregar colaborador'}<button class="epx" onclick="eppCerrar()" aria-label="Cerrar">${X}</button></h2>
 ${L.fijo?`<div class="epcard"><div class="epfld"><div class="epro">${esc(L.n)}<span class="epmu" style="margin-left:auto;font-weight:400">${esc(L.c)}${L.p?' · '+esc(L.p.toLowerCase()):''}</span></div></div></div>`:`<div class="epcard"><div class="epfld"><div class="ep2"><div><label for="eppc">Código colaborador</label><input id="eppc" inputmode="numeric" autocomplete="off" value="${esc(L.c)}" placeholder="Ej. 1102" oninput="EPP.ln.c=this.value.trim()"></div><div><label for="eppp">Puesto</label><select id="eppp" onchange="EPP.ln.p=this.value"><option value="">Elegir…</option>${EPP_PUESTOS.map(x=>`<option ${L.p===x?'selected':''}>${x}</option>`).join('')}</select></div></div></div><div class="epfld"><label for="eppn">Nombre del colaborador</label><input id="eppn" autocomplete="off" value="${esc(L.n)}" placeholder="Nombre y apellido" oninput="EPP.ln.n=this.value"></div></div>`}
 <div class="epsec">Tipo de EPP · toca todos los que necesita</div>
 <div class="epprd">${EPP_PRD.map((x,i)=>{const on=L.it.some(y=>y.pr===x[0]);return`<button class="${on?'on':''}" onclick="eppTog(${i})">${on?'<i class="epok">✓</i>':''}${eppIc(x[2])}${esc(x[1])}</button>`}).join('')}</div>
 ${n?`<div class="epsec">Talla y cantidad</div><div class="epcard">${L.it.map((x,k)=>{const p=eppP(x.pr);return`<div class="epfld"><div class="epqr">${eppIc(p[2])}<b>${esc(p[1])}</b><span class="epstp"><button onclick="EPP.ln.it[${k}].q=Math.max(1,EPP.ln.it[${k}].q-1);eppHoja()" aria-label="Menos">−</button><span>${x.q}</span><button onclick="EPP.ln.it[${k}].q=Math.min(99,EPP.ln.it[${k}].q+1);eppHoja()" aria-label="Más">+</button></span></div>${p[3]?`<div class="eptl2">${p[3].map(t=>`<button class="${x.t===t?'on':''}" onclick="EPP.ln.it[${k}].t='${t}';eppHoja()">${t==='UNITALLA'?'Unitalla':t}</button>`).join('')}</div>`:''}</div>`}).join('')}</div>`:''}
 <div style="padding-top:16px"><button class="epbtn epbp epblk" ${n?'':'disabled'} onclick="eppAgregar()">${n?`Agregar ${n} EPP · ${pz} pieza${pz===1?'':'s'}`:'Elige al menos un EPP'}</button></div>`;
 const a=document.activeElement,fid=a&&a.id,pos=a&&a.selectionStart;eppOv(h);if(fid){const e=document.getElementById(fid);if(e){e.focus();try{e.setSelectionRange(pos,pos)}catch(x){}}}else if(!L.fijo&&!L.c){const e=document.getElementById('eppc');if(e&&innerWidth>=900)e.focus()}}
function eppAgregar(){const L=EPP.ln;L.c=String(L.c||'').trim().replace(/[^0-9A-Za-z-]/g,'').slice(0,20);L.n=String(L.n||'').trim();
 if(!L.c||!L.n){toast('Escribe el código y el nombre del colaborador');return}
 const sin=L.it.find(x=>!x.t);if(sin){toast('Elige la talla de '+eppP(sin.pr)[1].toLowerCase());return}
 L.it.forEach(x=>{const e=EPP.dr.ln.find(l=>l.c===L.c&&l.pr===x.pr&&l.t===x.t);if(e)e.q=Math.min(99,e.q+x.q);else EPP.dr.ln.push({c:L.c,n:L.n,p:L.p||'',pr:x.pr,t:x.t,q:x.q})});
 eppCerrar();toast(L.it.length+' EPP agregado'+(L.it.length===1?'':'s'));render()}
async function eppEnviar(){if(EPP.busy||!EPP.dr||!EPP.dr.ln.length)return;EPP.busy=true;render();
 try{const row={region:String(me.region),branch:me.branch,suc_cod:eppCod(me.branch)||null,lineas:EPP.dr.ln,creado_nombre:me.name};
  const{data,error}=await Supa.sb.from('pa_epp').insert(row).select(EPP_COLS);if(error)throw error;const n=(data||[])[0];
  if(n){EPP.list.unshift(n);eppAvisar(n,`${me.branch} pidió ${eppPz(n.lineas)} piezas de EPP (${eppId(n)})`,true)}
  EPP.dr=null;EPP.sub=null;toast('Solicitud enviada'+(n?' · '+eppId(n):''))}
 catch(e){toast('No se pudo enviar: '+String(e&&e.message||e))}
 finally{EPP.busy=false;render()}}

/* ---------- acciones ---------- */
function eppAprobar(id){const r=EPP.list.find(x=>x.id===id);if(!r)return;
 eppOv(`<h2>Aprobar ${eppId(r)}<button class="epx" onclick="eppCerrar()" aria-label="Cerrar"><svg class="epi" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></h2><div class="epcard"><div class="epfld"><label for="eppat">Atiende la solicitud</label><select id="eppat">${EPP_ATIENDE.map(a=>`<option>${esc(a)}</option>`).join('')}</select></div></div><p class="ephint">Queda «Por enviar» en «Envío por sucursal».</p><div style="padding-top:14px"><button class="epbtn epbp epblk" onclick="eppAprobarOk(${id})">Aprobar</button></div>`)}
async function eppAprobarOk(id){const r=EPP.list.find(x=>x.id===id),at=(document.getElementById('eppat')||{}).value||null;eppCerrar();const n=await eppUpd(r,{estado:'apr',atiende:at},'Aprobada');if(n){eppAvisar(n,`Tu solicitud de EPP ${eppId(n)} fue aprobada`);eppTras()}}
function eppRechazar(id){const r=EPP.list.find(x=>x.id===id);if(!r)return;
 eppOv(`<h2>Rechazar ${eppId(r)}<button class="epx" onclick="eppCerrar()" aria-label="Cerrar"><svg class="epi" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></h2><div class="eptl2" style="margin-bottom:10px">${['Ya se entregó este mes','Talla incorrecta','Falta justificar','Sin existencia'].map(m=>`<button onclick="document.getElementById('eppmot').value='${m}'">${m}</button>`).join('')}</div><div class="epcard"><div class="epfld"><label for="eppmot">Motivo (obligatorio)</label><input id="eppmot" autocomplete="off" placeholder="Escribe el motivo"></div></div><div style="padding-top:14px"><button class="epbtn epbd epblk" onclick="eppRechazarOk(${id})">Rechazar solicitud</button></div>`)}
async function eppRechazarOk(id){const r=EPP.list.find(x=>x.id===id),m=((document.getElementById('eppmot')||{}).value||'').trim();if(m.length<3){toast('Escribe el motivo');return}eppCerrar();const n=await eppUpd(r,{estado:'rch',motivo:m},'Rechazada');if(n){eppAvisar(n,`Tu solicitud de EPP ${eppId(n)} fue rechazada: ${m}`);eppTras()}}
async function eppEnviado(ids){let k=0,last=null;for(const id of ids){const r=EPP.list.find(x=>x.id===id);if(!r||r.estado!=='apr')continue;const n=await eppUpd(r,{estado:'env'},'Marcado como enviado');if(n){k++;last=n}}
 if(last){eppAvisar(last,`Tu EPP va en camino (${ids.length>1?k+' solicitudes':eppId(last)}). Confirma cuando lo recibas.`);Object.keys(EPP.pack).forEach(x=>{if(x.startsWith(last.branch+'|'))delete EPP.pack[x]})}eppTras()}
async function eppRecibir(id){const r=EPP.list.find(x=>x.id===id);const n=await eppUpd(r,{estado:'rec'},'Recepción confirmada');if(n)eppTras()}
function eppTras(){if(EPP.sub&&EPP.sub.v==='det'&&innerWidth<900)EPP.sub=null;render()}

/* ---------- envío por sucursal (lo que hay que preparar y mandar) ---------- */
function eppEnv(){
 const est=EPP.incl?['apr','por']:['apr'],L=EPP.list.filter(r=>est.includes(r.estado)),B={};
 L.forEach(r=>{const b=B[r.branch]=B[r.branch]||{sol:[],pr:{}};b.sol.push(r);(r.lineas||[]).forEach(l=>{const x=b.pr[l.pr]=b.pr[l.pr]||{};const t=l.t||'NA';x[t]=(x[t]||0)+(+l.q||0)})});
 const bs=Object.keys(B).sort((a,b)=>(+eppCod(a)||999)-(+eppCod(b)||999)||a.localeCompare(b,'es'));
 const tot=b=>Object.values(B[b].pr).reduce((t,x)=>t+Object.values(x).reduce((a,c)=>a+c,0),0);
 const ord=t=>{const o=['S','M','L','XL','XXL','XXXL','UNITALLA','NA'];return isNaN(t)?100+o.indexOf(t):+t};
 window.__eppB=B;
 return `<div class="epbar"><label class="epchk"><input type="checkbox" ${EPP.incl?'checked':''} onchange="EPP.incl=this.checked;render()">Incluir las que faltan por aprobar</label><span class="epmu">${bs.length} sucursal${bs.length===1?'':'es'} · ${bs.reduce((t,b)=>t+tot(b),0)} piezas</span></div>
 ${bs.length?`<div class="epenvg">${bs.map((b,bi)=>{const x=B[b],prs=EPP_PRD.filter(p=>x.pr[p[0]]).concat(Object.keys(x.pr).filter(k=>!EPP_PRD.some(p=>p[0]===k)).map(k=>eppP(k))),ids=x.sol.filter(r=>r.estado==='apr').map(r=>r.id);return`<div class="epcard epenv"><div class="epenvh">${eppCod(b)?`<span class="epcode">${esc(eppCod(b))}</span>`:''}<div style="flex:1;min-width:0"><b>${esc(b)}</b><p>${x.sol.map(r=>eppId(r)+(r.estado==='por'?' (por aprobar)':'')).join(' · ')}</p></div><div class="epenvt"><b>${tot(b)}</b><small>piezas</small></div></div>
  ${prs.map(p=>{const k=b+'|'+p[0],ok=EPP.pack[k];return`<label class="epenvr${ok?' ok':''}"><input type="checkbox" ${ok?'checked':''} onchange="EPP.pack[this.dataset.k]=this.checked;render()" data-k="${esc(k)}">${eppIc(p[2])}<span class="m">${esc(p[1])}</span><span class="eptz">${Object.entries(x.pr[p[0]]).sort((a,c)=>ord(a[0])-ord(c[0])).map(([t,q])=>`<span class="eptt">${t==='NA'?'':`<em>${t==='UNITALLA'?'Unitalla':esc(t)}</em>`}<b>${q}</b></span>`).join('')}</span></label>`}).join('')}
  <div class="epacts"><div class="in"><button class="epbtn epbs" onclick="eppCopiar(${bi})">Copiar lista</button><button class="epbtn epbp" ${ids.length&&!EPP.busy?'':'disabled'} onclick="eppEnviado([${ids.join(',')}])">Marcar enviado</button></div></div></div>`}).join('')}</div>`:'<div class="epcard epempty">No hay solicitudes aprobadas pendientes de envío.</div>'}
 <p class="ephint">Suma por producto y talla las solicitudes aprobadas de cada sucursal. Las casillas sirven para ir marcando lo que ya se empacó. Al marcar enviado, la sucursal ve «En camino» y confirma cuando lo recibe.</p>`}
function eppCopiar(bi){const B=window.__eppB||{},b=Object.keys(B).sort((a,c)=>(+eppCod(a)||999)-(+eppCod(c)||999)||a.localeCompare(c,'es'))[bi];if(!b)return;const x=B[b];
 const t='EPP para '+(eppCod(b)?eppCod(b)+' · ':'')+b+'\n'+Object.entries(x.pr).map(([pr,ts])=>'• '+eppP(pr)[1]+': '+Object.entries(ts).map(([tl,q])=>(tl==='NA'?'':tl+' ')+'×'+q).join(', ')).join('\n')+'\n('+x.sol.map(eppId).join(', ')+')';
 try{navigator.clipboard.writeText(t).then(()=>toast('Lista copiada'),()=>{prompt('Copia la lista:',t)})}catch(e){prompt('Copia la lista:',t)}}

/* ---------- consolidado para compra ---------- */
function eppCon(){
 const act=EPP.list.filter(r=>r.estado!=='rch'),T={};
 act.forEach(r=>(r.lineas||[]).forEach(l=>{const k=l.pr,x=T[k]=T[k]||{tot:0,t:{},suc:{}};x.tot+=+l.q||0;const t=l.t||'NA';x.t[t]=(x.t[t]||0)+(+l.q||0);x.suc[r.branch]=(x.suc[r.branch]||0)+(+l.q||0)}));
 const ks=Object.keys(T).sort((a,b)=>T[b].tot-T[a].tot),mx=Math.max(1,...ks.map(k=>T[k].tot));
 return `<div class="epbar"><span class="epmu">Pendientes y cerradas de los últimos 90 días · sin rechazadas</span><button class="epbtn epbs epsm" onclick="eppExcel()">Descargar Excel</button></div>
 <div class="epcard eptbl"><table class="epcons"><thead><tr><th>Tipo de EPP</th><th class="rt">Total</th><th>Por talla</th><th class="eppc">Por sucursal</th></tr></thead><tbody>${ks.map(k=>{const x=T[k],p=eppP(k);return`<tr><td><div class="epqr">${eppIc(p[2])}<b>${esc(p[1])}</b></div><div class="epbarra"><i style="width:${x.tot/mx*100}%"></i></div></td><td class="rt"><b class="epbig2">${x.tot}</b></td><td>${Object.entries(x.t).map(([t,q])=>`<span class="epnw">${t==='NA'?'sin talla':esc(t)} <b>${q}</b></span>`).join(' · ')}</td><td class="eppc epmu">${Object.entries(x.suc).map(([b,q])=>`<span class="epnw">${eppCod(b)?`<span class="epcode">${esc(eppCod(b))}</span>`:esc(b)} ${q}</span>`).join(' ')}</td></tr>`}).join('')||'<tr><td colspan="4"><div class="epempty">Sin datos.</div></td></tr>'}</tbody></table></div>`}
function eppExcel(){
 const H=['SUPERVISOR','CÓDIGO SUCURSAL','SUCURSAL','SOLICITUD','FECHA DE SOLICITUD','MES','AÑO','CÓDIGO COLABORADOR','NOMBRE COLABORADOR','PUESTO','CANTIDAD','PRODUCTO EPP','TALLA','ESTADO','ATIENDE','FECHA RECIBIDO'];
 const MES=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
 const supN=r=>{const u=db.users.find(x=>x.id===r.aprobado_por)||db.users.find(x=>x.role==='supervisor'&&String(x.region)===String(r.region));return u?u.name:''};
 const q=v=>{const s=String(v??'');return /[",\n;]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
 const rows=[H];eppFiltradas().forEach(r=>{const d=new Date(r.created_at);(r.lineas||[]).forEach(l=>rows.push([supN(r),eppCod(r.branch),r.branch,eppId(r),eppF(r.created_at),MES[d.getMonth()],d.getFullYear(),l.c,l.n,l.p,l.q,l.pr,l.t==='NA'?'NA':l.t,EPP_ST[r.estado][0],r.atiende||'',eppF(r.recibido_at)]))});
 const b=new Blob(['﻿'+rows.map(x=>x.map(q).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='solicitudes_epp_'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)}

/* ---------- códigos de sucursal (solo administrador) ---------- */
function eppCodigos(){
 const bs=[...new Set(db.users.filter(u=>u.role==='sucursal').map(u=>u.region+'|'+u.branch))].map(x=>x.split('|')).sort((a,b)=>(+a[0]-+b[0])||a[1].localeCompare(b[1],'es'));
 return `<p class="ephint" style="margin-bottom:10px">El código aparece en las solicitudes, en «Envío por sucursal» y en el Excel. Los de la región 2 vienen de la hoja de supervisión; escribe los que falten.</p><div class="epcard">${bs.map(([r,b])=>`<div class="epfld epcodr"><span class="epmu">R${esc(r)}</span><b>${esc(b)}</b><input inputmode="numeric" maxlength="6" value="${esc(eppCod(b))}" data-b="${esc(b)}" onchange="eppCodSet(this)"></div>`).join('')||'<div class="epempty">No hay sucursales.</div>'}</div>`}
function eppCodSet(e){const b=e.dataset.b,v=e.value.replace(/\D/g,'').slice(0,6);db.cfg=db.cfg||{};const c=db.cfg.eppCod=Object.assign({},db.cfg.eppCod||{});if(v)c[b]=v;else delete c[b];save();toast('Código guardado')}
V.epp=()=>eppView();
/* matriz: agrega «epp» a los roles con acceso aunque tengan permisos ajustados; el interruptor la quita a todos */
function eppPerm(k,p){if(!p||!p.views)return p;if(!eppOn())return p.views.includes('epp')?{...p,views:p.views.filter(v=>v!=='epp')}:p;if(['supervisor','sucursal','visualizador'].includes(k)&&!p.views.includes('epp'))return{...p,views:[...p.views,'epp']};return p}
ICO.epp='<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>';
