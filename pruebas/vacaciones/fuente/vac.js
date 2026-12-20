/* ===== v594 · VACACIONES STG (programación de vacaciones del personal) =====
   Tablas propias pa_vac_col (personal) y pa_vac (programación) — supabase/auto/vacaciones_stg.sql. La seguridad está en el servidor.
   Reglas de la hoja «PROG. VACACIONES»: 15 días hábiles = lunes a sábado, sin domingos, asuetos ni el feriado de la sucursal;
   goce + cobro = 15; a cada quien le toca en su mes de ingreso; sin derecho hasta cumplir el primer año.
   Flujo: la sucursal propone → el supervisor programa y asigna quién cubre (comodín sin choques) → RR. HH. (administrador) confirma.
   Consumo bajo: 2 consultas al abrir (personal + programación del año anterior en adelante); al volver solo lo cambiado (updated_at);
   sin sondeo ni Realtime; cada escritura devuelve la fila. Los datos del personal se cargan desde la app (no van en el repositorio).
   Interruptor: localStorage nx_vac=0 oculta la pantalla. */
const vacOn=()=>{try{return localStorage.getItem('nx_vac')!=='0'}catch(e){return true}};
const VAC_MES=['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const VAC_MC=['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const VAC_FER0={'1':'06-24','2':'08-15','3':'07-26','4':'08-15','5':'08-18','6':'07-16','7':'09-16','9':'09-29','10':'08-03'};
const VAC_NAC=[['01-01','Año Nuevo'],['05-01','Día del Trabajo'],['06-29','Día del Ejército'],['09-15','Independencia'],['10-20','Revolución'],['11-01','Todos los Santos'],['12-24','Nochebuena'],['12-25','Navidad'],['12-31','Fin de año']];
const VAC_COLC='id,region,branch,suc_cod,codigo,nombre,puesto,ingreso,activo,comodin,updated_at';
const VAC_PRC='id,col_id,region,branch,anio,estado,ini,fin,goce,cobro,cubre,cubre_com,confirmado_at,updated_at';
const VAC_ST={por:'Por programar',prp:'Propuesta de la sucursal',pro:'Programada',con:'Confirmada por RR. HH.',goc:'De vacaciones',goz:'Gozada',sin:'Sin derecho aún',cob:'Cobro de 15 días'};
const vacHoy=()=>{const d=new Date();d.setHours(0,0,0,0);return d};
const vacY0=()=>{const h=vacHoy();return h.getMonth()>=9?h.getFullYear()+1:h.getFullYear()};
const VAC={cols:[],progs:[],loaded:false,loading:false,err:'',tab:'',y:vacY0(),m:null,fs:'',fe:'todos',busy:false,F:null,imp:null,nuevo:null};
const vacIso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const vacPd=s=>{const[a,b,c]=String(s).slice(0,10).split('-').map(Number);return new Date(a,b-1,c)};
const vacFc=s=>{if(!s)return'';const d=vacPd(s);return d.getDate()+' '+VAC_MC[d.getMonth()].toLowerCase()};
const vacFl=s=>{if(!s)return'';const d=vacPd(s);return d.getDate()+' de '+VAC_MES[d.getMonth()].toLowerCase()+' '+d.getFullYear()};
const vacIni=n=>String(n||'?').trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase();
const vacCorto=n=>String(n||'').trim().split(/\s+/).slice(0,2).join(' ');
const vacTit=n=>String(n||'').toLowerCase().replace(/(^|\s|-)(\p{L})/gu,(m,a,b)=>a+b.toUpperCase());
const vacSol=(a1,a2,b1,b2)=>a1<=b2&&b1<=a2;
const vacIc=n=>`<svg class="vi" viewBox="0 0 24 24">${{ch:'<path d="m9 6 6 6-6 6"/>',wa:'<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',ok:'<path d="M20 6 9 17l-5-5"/>',cal:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',dl:'<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',pl:'<path d="M12 5v14M5 12h14"/>'}[n]||''}</svg>`;
/* feriado de cada sucursal (hoja ASUETOS; el administrador los corrige en «Asuetos», se guardan en la configuración) */
const vacFer=cod=>{const c=db&&db.cfg&&db.cfg.vacFer;if(c&&Object.prototype.hasOwnProperty.call(c,String(cod)))return c[cod]||null;return VAC_FER0[String(cod)]||null};
function vacPascua(y){const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),mo=Math.floor((h+l-7*m+114)/31),da=(h+l-7*m+114)%31+1;return new Date(y,mo-1,da)}
const VAC_AS={};
function vacAsuetos(y,cod){const k=y+'|'+(cod||'');if(VAC_AS[k])return VAC_AS[k];const a={};VAC_NAC.forEach(([d,n])=>a[y+'-'+d]=n);const p=vacPascua(y);[['Jueves Santo',-3],['Viernes Santo',-2],['Sábado de Gloria',-1]].forEach(([n,o])=>{const d=new Date(p);d.setDate(d.getDate()+o);a[vacIso(d)]=n});const f=cod?vacFer(cod):null;if(f)a[y+'-'+f]='Feriado de la sucursal';return VAC_AS[k]=a}
/* días hábiles: lunes a sábado sin asuetos (así cuadran los rangos de la hoja: «1 AL 17 JULIO = 15 DÍAS») */
function vacFin(ini,n,cod){const d=vacPd(ini),y=d.getFullYear(),as={...vacAsuetos(y,cod),...vacAsuetos(y+1,cod)},sk=[];let c=0,last=ini,g=0;
 while(c<n&&g++<120){const k=vacIso(d);if(d.getDay()===0)sk.push([k,'domingo']);else if(as[k])sk.push([k,as[k]]);else{c++;last=k}d.setDate(d.getDate()+1)}
 const fin=vacPd(last),rg=new Date(fin);do{rg.setDate(rg.getDate()+1)}while(rg.getDay()===0||as[vacIso(rg)]);
 return{fin:last,reg:vacIso(rg),sk:sk.filter(x=>x[0]<=last),cal:Math.round((fin-vacPd(ini))/864e5)+1}}
const vacCod=c=>c.suc_cod||(typeof eppCod==='function'?eppCod(c.branch):'')||'';
const vacSucLbl=(b,cod)=>(cod?`<span class="vcode">${esc(cod)}</span> `:'')+esc(b);
const vacPuede=()=>me&&(me.role==='admin'||me.role==='supervisor');
const vacRH=()=>me&&me.role==='admin';
const vacPC=()=>innerWidth>=900;

/* ---------- datos ---------- */
async function vacLoad(inc){if(VAC.loading||!Supa.on||!Supa.sb)return;VAC.loading=true;
 try{const sb=Supa.sb;
  if(inc&&VAC.loaded){const mx=L=>L.reduce((m,r)=>r.updated_at>m?r.updated_at:m,'')||'1970-01-01';
   const[a,b]=await Promise.all([sb.from('pa_vac_col').select(VAC_COLC).gt('updated_at',mx(VAC.cols)).limit(3000),sb.from('pa_vac').select(VAC_PRC).gt('updated_at',mx(VAC.progs)).limit(3000)]);
   if(a.error||b.error)throw(a.error||b.error);vacMerge(VAC.cols,a.data);vacMerge(VAC.progs,b.data)}
  else{const[a,b]=await Promise.all([sb.from('pa_vac_col').select(VAC_COLC).order('id').limit(3000),sb.from('pa_vac').select(VAC_PRC).gte('anio',vacHoy().getFullYear()-1).order('id').limit(3000)]);
   if(a.error||b.error)throw(a.error||b.error);VAC.cols=a.data||[];VAC.progs=b.data||[]}
  VAC.err='';VAC.loaded=true}
 catch(e){const m=String(e&&e.message||e);VAC.err=/does not exist|relation|schema cache/i.test(m)?'Falta crear las tablas de Vacaciones STG en Supabase (vacaciones_stg.sql).':m;VAC.loaded=true}
 VAC.loading=false;if(view==='vac'&&!vacEditando())render()}
function vacMerge(L,rows){(rows||[]).forEach(r=>{const i=L.findIndex(x=>x.id===r.id);if(i>=0)L[i]=r;else L.push(r)})}
const vacEditando=()=>{const a=document.activeElement;return!!(a&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)&&a.closest&&a.closest('.vcw'))};
async function vacEscribir(tabla,op,body,id){if(VAC.busy)return null;VAC.busy=true;
 try{const q=Supa.sb.from(tabla);const{data,error}=await(op==='ins'?q.insert(body).select(tabla==='pa_vac'?VAC_PRC:VAC_COLC):q.update(body).eq('id',id).select(tabla==='pa_vac'?VAC_PRC:VAC_COLC));
  if(error)throw error;const rows=data||[];if(!rows.length){toast('No tienes permiso para este cambio');return null}
  vacMerge(tabla==='pa_vac'?VAC.progs:VAC.cols,rows);return rows}
 catch(e){toast(vacErr(e));return null}finally{VAC.busy=false}}
const vacErr=e=>{const m=String(e&&e.message||e);return /duplicate key|pa_vac_col_uk/.test(m)?'Ese código ya existe en la región':/pa_vac_uk/.test(m)?'Ya tiene vacaciones ese año':m.replace(/^.*?ERROR:\s*/,'')};
function vacAvisar(c,txt,aSup){try{const to=aSup?usersWhere(u=>u.role==='supervisor'&&String(u.region)===String(c.region)):branchUsers({branch:c.branch,region:String(c.region)});if(to.length){notify(txt,to);save()}}catch(e){}}

/* ---------- reglas ---------- */
const vacProg=(id,y)=>VAC.progs.find(p=>p.col_id===id&&p.anio===y);
function vacDerecho(c,y){if(!c.ingreso)return true;const i=vacPd(c.ingreso),an=new Date(y,i.getMonth(),i.getDate());return(an-i)/864e5>=365}
function vacEstado(c,y){const v=vacProg(c.id,y);if(!v)return vacDerecho(c,y)?'por':'sin';if(!v.goce)return'cob';const h=vacIso(vacHoy());if(v.ini<=h&&v.fin>=h)return'goc';if(v.fin<h)return'goz';return v.estado}
const vacComs=r=>VAC.cols.filter(x=>x.comodin&&x.activo&&String(x.region)===String(r)).sort((a,b)=>a.id-b.id);
const vacCC=k=>{const L=vacComs(k.region);return'c'+((L.findIndex(x=>x.id===k.id)%4)+1)};
const vacCol=id=>VAC.cols.find(x=>x.id===id);
function vacVisibles(){let L=VAC.cols.filter(c=>c.activo||VAC.progs.some(p=>p.col_id===c.id&&p.anio===VAC.y));
 if(me.role==='sucursal')L=L.filter(c=>c.branch===me.branch||(c.comodin&&VAC.progs.some(p=>p.col_id===c.id)));
 if(VAC.fs)L=L.filter(c=>c.region+'|'+c.branch===VAC.fs);
 return L}
function vacOcupado(k,ini,fin,colId){const y=VAC.progs.find(p=>p.goce>0&&p.col_id!==colId&&vacSol(p.ini,p.fin,ini,fin)&&(p.cubre_com===k.id||p.col_id===k.id));if(!y)return null;return y.col_id===k.id?`De vacaciones ${vacFc(y.ini)}–${vacFc(y.fin)}`:`Cubre ${y.branch} ${vacFc(y.ini)}–${vacFc(y.fin)}`}
function vacChoqueCom(c,ini,fin){if(!c.comodin)return null;const cu=VAC.progs.find(p=>p.goce>0&&p.cubre_com===c.id&&vacSol(p.ini,p.fin,ini,fin));if(cu)return `ya cubre ${cu.branch} (${vacFc(cu.ini)}–${vacFc(cu.fin)})`;
 const o=VAC.progs.find(p=>p.goce>0&&p.col_id!==c.id&&vacSol(p.ini,p.fin,ini,fin)&&(vacCol(p.col_id)||{}).comodin&&String(p.region)===String(c.region));if(o)return `${vacTit(vacCorto((vacCol(o.col_id)||{}).nombre))} ya está de vacaciones esas fechas; dos comodines no salen a la vez`;return null}
function vacChoques(y){const out=[],L=VAC.progs.filter(p=>p.anio===y&&p.goce>0),vis=new Set(vacVisibles().map(c=>c.id));
 L.forEach((a,i)=>L.slice(i+1).forEach(b=>{if(!vacSol(a.ini,a.fin,b.ini,b.fin))return;const ca=vacCol(a.col_id)||{},cb=vacCol(b.col_id)||{};
  if(a.cubre_com&&a.cubre_com===b.cubre_com)out.push({t:'e',ids:[a.col_id,b.col_id],h:`${vacTit(vacCorto((vacCol(a.cubre_com)||{}).nombre))} cubre dos sucursales a la vez`,p:`${a.branch} y ${b.branch}`});
  else if(ca.comodin&&cb.comodin)out.push({t:'e',ids:[a.col_id,b.col_id],h:'Dos comodines de vacaciones a la vez',p:`${vacTit(vacCorto(ca.nombre))} y ${vacTit(vacCorto(cb.nombre))}`});
  else if(!ca.comodin&&!cb.comodin&&a.branch===b.branch&&a.region===b.region)out.push({t:'w',ids:[a.col_id,b.col_id],h:`${a.branch}: dos fuera al mismo tiempo`,p:`${vacTit(vacCorto(ca.nombre))} (${vacFc(a.ini)}–${vacFc(a.fin)}) y ${vacTit(vacCorto(cb.nombre))} (${vacFc(b.ini)}–${vacFc(b.fin)})`})}));
 L.forEach(p=>{const c=vacCol(p.col_id)||{};if(/ENCARGADO|ADMINISTRADOR/i.test(c.puesto||'')&&!p.cubre)out.push({t:'w',ids:[p.col_id],h:`${p.branch}: encargado sin quién lo cubra`,p:`${vacTit(c.nombre)} · ${vacFc(p.ini)}–${vacFc(p.fin)}`})});
 return out.filter(c=>c.ids.some(id=>vis.has(id)))}

/* ---------- pantalla ---------- */
function vacView(){
 if(!Supa.on)return hd('vac','Vacaciones STG','Programación de vacaciones','')+'<div class="card">Vacaciones STG necesita la conexión con la nube.</div>';
 if(!VAC.loaded&&!VAC.loading){VAC._t=Date.now();vacLoad()}else if(VAC.loaded&&!VAC.loading&&Date.now()-(VAC._t||0)>60000){VAC._t=Date.now();vacLoad(true)}
 const r=me.role,suc=r==='sucursal';
 const sub=suc?vacSucLbl(me.branch,typeof eppCod==='function'?eppCod(me.branch):''):r==='admin'?'Todas las regiones':r==='visualizador'?'Consulta':'Región '+esc(me.region);
 const head=hd('vac','Vacaciones STG',sub,'');
 if(VAC.err)return head+`<div class="card" style="border:1px solid #fca5a5;color:#b42318">${esc(VAC.err)}</div>`;
 if(!VAC.loaded)return head+'<div class="card">Cargando…</div>';
 const tabs=suc?[['cal','Calendario'],['col','Mi personal']]:r==='comodin'?[['cal','Calendario'],['com','Comodines']]:[['res','Resumen'],['cal','Calendario'],['col','Colaboradores'],['com','Comodines'],['asu','Asuetos']].concat(vacPuede()?[['per','Personal']]:[]);
 if(!tabs.some(t=>t[0]===VAC.tab))VAC.tab=(!suc&&!VAC.cols.length&&vacPuede())?'per':tabs[0][0];
 const h=vacHoy().getFullYear(),ys=[h-1,h,h+1].filter(y=>y>=2026);
 const top=`<div class="vtop"><nav class="vtabs">${tabs.map(t=>`<button class="${VAC.tab===t[0]?'on':''}" onclick="VAC.tab='${t[0]}';render()">${t[1]}</button>`).join('')}</nav>${VAC.tab==='per'?'':`<div class="vyr">${ys.map(y=>`<button class="${VAC.y===y?'on':''}" onclick="VAC.y=${y};VAC.m=null;render()">${y}</button>`).join('')}</div>`}</div>`;
 const body=({res:vacRes,cal:vacCal,col:vacColV,com:vacComV,asu:vacAsuV,per:vacPerV})[VAC.tab]();
 return head+`<div class="vcw">${top}${body}</div>`}
function vacFiltro(){if(me.role==='sucursal')return'';const bs=[...new Set(VAC.cols.filter(c=>!c.comodin).map(c=>c.region+'|'+c.branch))].sort((a,b)=>{const[ra,ba]=a.split('|'),[rb,bb]=b.split('|');return(+ra-+rb)||((+vacCodB(ra,ba)||99)-(+vacCodB(rb,bb)||99))||ba.localeCompare(bb,'es')});
 if(bs.length<2)return'';const multi=new Set(bs.map(x=>x.split('|')[0])).size>1;
 return `<div class="vfl"><button class="${!VAC.fs?'on':''}" onclick="VAC.fs='';render()">Todas</button>${bs.map(k=>{const[rg,b]=k.split('|'),cd=vacCodB(rg,b);return `<button class="${VAC.fs===k?'on':''}" onclick="VAC.fs='${esc(k)}';render()">${multi?'R'+esc(rg)+' · ':''}${cd?esc(cd)+' ':''}${esc(b)}</button>`}).join('')}</div>`}
const vacCodB=(r,b)=>{const c=VAC.cols.find(x=>String(x.region)===String(r)&&x.branch===b&&x.suc_cod);return c?c.suc_cod:(typeof eppCod==='function'?eppCod(b):'')};
function vacItem(c){const y=VAC.y,v=vacProg(c.id,y),s=vacEstado(c,y),i=c.ingreso?vacPd(c.ingreso):null;
 const det=v&&v.goce?`${vacFc(v.ini)} – ${vacFc(v.fin)} · ${v.goce} días`+(v.cobro?` + cobro ${v.cobro}`:''):s==='cob'?'Cobro de 15 días':s==='sin'?`Cumple su primer año en ${VAC_MES[i.getMonth()].toLowerCase()} ${i.getFullYear()+1}`:i?`Le toca en ${VAC_MES[i.getMonth()].toLowerCase()} · 15 días`:'Sin fecha de ingreso';
 const cub=v&&v.cubre?v.cubre.replace('Comodín · ','').replace('Compañero · ',''):'';
 return `<div class="vit" onclick="vacFicha(${c.id})"><div class="vav">${esc(vacIni(c.nombre))}</div><div class="m"><b>${esc(vacTit(c.nombre))}</b><p>${me.role==='sucursal'?'':`<span class="vcode">${esc(vacCod(c)||'—')}</span> `}${esc(String(c.puesto||'').toLowerCase())} · ${det}</p></div><div class="rt"><span class="vdot st-${s}">${VAC_ST[s]}</span>${cub?`<small>Cubre: ${esc(vacTit(cub))}</small>`:''}</div><span class="chev">${vacIc('ch')}</span></div>`}
function vacRes(){const y=VAC.y,L=vacVisibles().filter(c=>!c.comodin||true),n={};L.forEach(c=>{const s=vacEstado(c,y);n[s]=(n[s]||0)+1});
 const der=L.filter(c=>vacDerecho(c,y)).length,ch=vacChoques(y),h=vacIso(vacHoy());
 const prox=L.filter(c=>{const v=vacProg(c.id,y);return v&&v.goce&&v.fin>=h}).sort((a,b)=>vacProg(a.id,y).ini<vacProg(b.id,y).ini?-1:1).slice(0,8);
 const pend=L.filter(c=>vacEstado(c,y)==='por').sort((a,b)=>(a.ingreso?vacPd(a.ingreso).getMonth():12)-(b.ingreso?vacPd(b.ingreso).getMonth():12));
 const prp=L.filter(c=>vacEstado(c,y)==='prp'),porConf=L.filter(c=>{const v=vacProg(c.id,y);return v&&v.estado==='pro'});
 if(!VAC.cols.length)return `<div class="vcard vempty">Aún no hay personal cargado.${vacPuede()?` <a style="color:var(--v-ac);cursor:pointer;font-weight:600" onclick="VAC.tab='per';render()">Cargar desde la hoja</a>`:''}</div>`;
 const go=fe=>`VAC.tab='col';VAC.fe='${fe}';render()`;
 return `${vacFiltro()}<div class="vkp"><div class="vcard" onclick="${go('por')}"><b>${n.por||0}</b><span>Por programar</span></div>
 <div class="vcard" onclick="${go('pro')}"><b style="color:var(--v-ac)">${(n.pro||0)+(n.prp||0)}</b><span>Esperan RR. HH.</span></div>
 <div class="vcard" onclick="${go('con')}"><b style="color:var(--v-ok)">${(n.con||0)+(n.goc||0)+(n.goz||0)+(n.cob||0)}</b><span>Confirmadas</span></div>
 <div class="vcard" onclick="${go('todos')}"><b>${der}</b><span>Con derecho ${y}</span></div>
 <div class="vcard" onclick="VAC.tab='cal';render()"><b style="color:${ch.some(c=>c.t==='e')?'var(--v-er)':ch.length?'var(--v-wa)':'var(--v-ok)'}">${ch.length}</b><span>Avisos</span></div></div>
 <div class="vgrid"><div>
 ${ch.length?`<div class="vsec">Revisar</div><div class="vcard">${ch.map(a=>`<div class="val ${a.t}"><div class="ic">${vacIc('wa')}</div><div><b>${esc(a.h)}</b><p>${esc(a.p)}</p></div></div>`).join('')}</div>`:''}
 ${vacPuede()&&prp.length?`<div class="vsec">Propuestas de sucursales</div><div class="vcard vlst">${prp.map(vacItem).join('')}</div>`:''}
 ${vacRH()&&porConf.length?`<div class="vsec">Por confirmar (RR. HH.) <a onclick="vacConfTodas()">Confirmar todas sin choque</a></div><div class="vcard vlst">${porConf.map(vacItem).join('')}</div>`:''}
 <div class="vsec">Por programar · según mes de ingreso</div><div class="vcard vlst">${pend.length?pend.slice(0,12).map(vacItem).join('')+(pend.length>12?`<div class="vit" onclick="${go('por')}"><div class="m"><b style="color:var(--v-ac)">Ver los ${pend.length}</b></div></div>`:''):'<div class="vempty">Todo el personal con derecho ya está programado.</div>'}</div>
 </div><div>
 <div class="vsec">Próximas salidas</div><div class="vcard vlst">${prox.length?prox.map(vacItem).join(''):'<div class="vempty">Sin salidas próximas.</div>'}</div>
 <div class="vsec">Exportar</div><div class="vcard" style="padding:14px 16px"><button class="vbtn vbs vblk" onclick="vacExcel()">${vacIc('dl')} Excel para RR. HH.</button><p class="vhint">Mismas columnas de «REP. VACACIONES»: sucursal, código, ingreso, nombre, puesto, quién cubre, goce y cobro ${y}.</p></div>
 </div></div>`}
function vacColV(){const y=VAC.y,fe=[['todos','Todos'],['por','Por programar'],['pro','Programadas'],['con','Confirmadas'],['sin','Sin derecho']];
 let L=vacVisibles();if(me.role==='sucursal')L=L.filter(c=>c.branch===me.branch&&!c.comodin);
 if(VAC.fe!=='todos')L=L.filter(c=>{const s=vacEstado(c,y);return VAC.fe==='con'?['con','goc','goz','cob'].includes(s):VAC.fe==='pro'?['pro','prp'].includes(s):s===VAC.fe});
 const g=[...new Set(L.map(c=>c.comodin?'~|Comodines':c.region+'|'+c.branch))].sort((a,b)=>a.startsWith('~')?1:b.startsWith('~')?-1:a.localeCompare(b,'es',{numeric:true}));
 return `${vacFiltro()}<div class="vfl">${fe.map(f=>`<button class="${VAC.fe===f[0]?'on':''}" onclick="VAC.fe='${f[0]}';render()">${f[1]}</button>`).join('')}</div>
 ${g.map(k=>{const[rg,b]=k.split('|'),M=L.filter(c=>(c.comodin?'~|Comodines':c.region+'|'+c.branch)===k).sort((a,c)=>a.nombre.localeCompare(c.nombre,'es'));return `<div class="vsec">${rg==='~'?'Comodines':(vacCodB(rg,b)?esc(vacCodB(rg,b))+' · ':'')+esc(b)}<span>${M.length}</span></div><div class="vcard vlst">${M.map(vacItem).join('')}</div>`}).join('')||'<div class="vcard vempty">Nadie en este filtro.</div>'}
 ${me.role==='sucursal'?'<p class="vhint">Toque a una persona para proponer sus fechas. El supervisor las programa y RR. HH. las confirma.</p>':vacPuede()?'<p class="vhint">Toque a una persona para programar o cambiar sus vacaciones.</p>':''}`}
/* calendario por mes: días con domingos y asuetos en gris, una fila por comodín y solo quien sale ese mes */
function vacTramo(ini,fin,y,m){const a=vacIso(new Date(y,m,1)),b=vacIso(new Date(y,m+1,0));if(fin<a||ini>b)return null;return{d1:ini<a?1:vacPd(ini).getDate(),d2:fin>b?new Date(y,m+1,0).getDate():vacPd(fin).getDate(),ci:ini<a,cf:fin>b}}
function vacNoLab(y,m,cod){const n=new Date(y,m+1,0).getDate(),as=vacAsuetos(y,cod),o={};for(let d=1;d<=n;d++){const dt=new Date(y,m,d);if(dt.getDay()===0)o[d]='Domingo';else if(as[vacIso(dt)])o[d]=as[vacIso(dt)]}return o}
function vacFila(y,m,cod,items){const n=new Date(y,m+1,0).getDate(),nl=vacNoLab(y,m,cod);let h='';for(let d=1;d<=n;d++)if(nl[d])h+=`<i class="nl" style="grid-column:${d}" title="${d}: ${esc(nl[d])}"></i>`;
 items.forEach(it=>{const t=vacTramo(it.ini,it.fin,y,m);if(!t)return;h+=`<div class="vbar ${it.cl}" style="grid-column:${t.d1}/${t.d2+1}" onclick="vacFicha(${it.id})" title="${vacFc(it.ini)} – ${vacFc(it.fin)}">${t.ci?'‹ ':''}${it.txt}${t.cf?' ›':''}</div>`});
 return `<div class="vdg" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${h}</div>`}
function vacAgendaCom(k,y){const L=[];VAC.progs.forEach(p=>{if(!p.goce||p.anio<y-1)return;if(p.cubre_com===k.id){const c=vacCol(p.col_id)||{};L.push({ini:p.ini,fin:p.fin,t:'Cubre '+p.branch,q:vacTit(vacCorto(c.nombre)).split(' ')[0],id:p.col_id})}if(p.col_id===k.id)L.push({ini:p.ini,fin:p.fin,t:'De vacaciones',q:'',id:k.id,vac:1})});return L.sort((a,b)=>a.ini<b.ini?-1:1)}
function vacCal(){const y=VAC.y,h=vacHoy(),m=VAC.m!=null?VAC.m:(y===h.getFullYear()?h.getMonth():(()=>{const L=VAC.progs.filter(p=>p.anio===y&&p.goce).map(p=>vacPd(p.ini).getMonth());return L.length?Math.min(...L):0})());
 const a=vacIso(new Date(y,m,1)),b=vacIso(new Date(y,m+1,0)),n=new Date(y,m+1,0).getDate(),vis=vacVisibles();
 const fuera=vis.map(c=>({c,v:VAC.progs.find(p=>p.col_id===c.id&&p.goce&&vacSol(p.ini,p.fin,a,b))})).filter(x=>x.v&&!x.c.comodin).sort((p,q)=>p.v.ini<q.v.ini?-1:1);
 const toca=vis.filter(c=>!c.comodin&&vacEstado(c,y)==='por'&&c.ingreso&&vacPd(c.ingreso).getMonth()===m);
 const ch=vacChoques(y).filter(c=>c.ids.some(id=>fuera.some(x=>x.c.id===id)));
 const regs=[...new Set(vis.map(c=>String(c.region)))],coms=VAC.cols.filter(k=>k.comodin&&k.activo&&regs.includes(String(k.region))&&(me.role!=='sucursal'||fuera.some(x=>x.v.cubre_com===k.id)));
 const pills=`<div class="vfl">${VAC_MC.map((x,i)=>{const A=vacIso(new Date(y,i,1)),B=vacIso(new Date(y,i+1,0)),k=vis.filter(c=>!c.comodin&&VAC.progs.some(p=>p.col_id===c.id&&p.goce&&vacSol(p.ini,p.fin,A,B))).length;return `<button class="${i===m?'on':''}" onclick="VAC.m=${i};render()">${x}${k?`<span class="cn">${k}</span>`:''}</button>`}).join('')}</div>`;
 const res=`<div class="vcres"><b>${VAC_MES[m]} ${y}</b><span>${fuera.length?fuera.length+' persona'+(fuera.length>1?'s':'')+' de vacaciones':'Nadie de vacaciones'} · ${ch.some(c=>c.t==='e')?`<em style="color:var(--v-er)">${ch.length} choque${ch.length>1?'s':''}</em>`:ch.length?`<em style="color:var(--v-wa)">${ch.length} aviso${ch.length>1?'s':''}</em>`:'<em style="color:var(--v-ok)">sin choques</em>'}</span></div>`;
 const cub=v=>v.cubre==='No necesita'?'no necesita cubrir':v.cubre?'cubre '+vacTit(v.cubre.replace('Comodín · ','').replace('Compañero · ','')).split(' ')[0]:'¿quién cubre?';
 const tocaH=toca.length?`<div class="vsec">Les toca en ${VAC_MES[m].toLowerCase()} y aún no tienen fechas</div><div class="vcard vlst">${toca.map(vacItem).join('')}</div>`:'';
 if(!vacPC()){
  return `${vacFiltro()}${pills}${res}
  ${coms.length?`<div class="vsec">Comodines</div><div class="vcard vlst">${coms.map(k=>{const L=vacAgendaCom(k,y).filter(x=>vacSol(x.ini,x.fin,a,b));return `<div class="vit" style="cursor:default"><div class="vav ${vacCC(k)}">${esc(vacIni(k.nombre))}</div><div class="m"><b>${esc(vacTit(vacCorto(k.nombre)))}</b>${L.length?L.map(x=>`<p style="white-space:normal">${esc(x.t)}${x.q?' (por '+esc(x.q)+')':''} · ${vacFc(x.ini)}–${vacFc(x.fin)}</p>`).join(''):'<p style="color:var(--v-ok)">Libre todo el mes</p>'}</div></div>`}).join('')}</div>`:''}
  <div class="vsec">De vacaciones</div><div class="vcard vlst">${fuera.length?fuera.map(({c,v})=>`<div class="vit" onclick="vacFicha(${c.id})"><div class="vav">${esc(vacIni(c.nombre))}</div><div class="m"><b>${esc(vacTit(c.nombre))}</b><p>${me.role==='sucursal'?'':esc(c.branch)+' · '}${vacFc(v.ini)} al ${vacFc(v.fin)}</p><p>${v.cubre?'Cubre: '+esc(v.cubre.replace('Comodín · ','comodín ')):'<span style="color:var(--v-wa)">Sin quién cubra</span>'}</p></div><span class="vdot st-${vacEstado(c,y)}">${vacEstado(c,y)==='goc'?'Ahora':VAC_ST[vacEstado(c,y)].split(' ')[0]}</span></div>`).join(''):'<div class="vempty">Nadie sale este mes.</div>'}</div>${tocaH}`}
 const nl=vacNoLab(y,m,null),hoy=vacIso(h);
 const head=`<div class="vdh" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${Array.from({length:n},(_,i)=>{const d=new Date(y,m,i+1);return `<span class="${nl[i+1]?'nl':''} ${vacIso(d)===hoy?'hoy':''}">${'DLMMJVS'[d.getDay()]}<b>${i+1}</b></span>`}).join('')}</div>`;
 const rowsC=coms.map(k=>`<div class="vcr"><div class="vcn"><span class="vav sm ${vacCC(k)}">${esc(vacIni(k.nombre))}</span><div><b>${esc(vacTit(vacCorto(k.nombre)))}</b><small>Comodín${regs.length>1?' · R'+esc(k.region):''}</small></div></div>${vacFila(y,m,null,vacAgendaCom(k,y).map(x=>({...x,cl:x.vac?'bv':'bc '+vacCC(k),txt:x.vac?'De vacaciones':esc(x.t)+(x.q?' · por '+esc(x.q):'')})))}</div>`).join('');
 const rowsP=fuera.map(({c,v})=>{const s=vacEstado(c,y),k=v.cubre_com?vacCol(v.cubre_com):null,bad=ch.some(x=>x.t==='e'&&x.ids.includes(c.id));
  return `<div class="vcr"><div class="vcn" onclick="vacFicha(${c.id})"><span class="vav sm">${esc(vacIni(c.nombre))}</span><div><b>${esc(vacTit(c.nombre))}</b><small>${me.role==='sucursal'?esc(String(c.puesto||'').toLowerCase()):esc(c.branch)} · <span class="st-${s}">${VAC_ST[s]}</span></small></div></div>${vacFila(y,m,vacCod(c),[{ini:v.ini,fin:v.fin,id:c.id,cl:'bp'+(v.estado==='prp'?' bprp':'')+(bad?' bx':'')+(k?' '+vacCC(k):''),txt:`${vacFc(v.ini)}–${vacFc(v.fin)} · ${esc(cub(v))}${k?'<i class="vpt"></i>':''}`}])}</div>`}).join('');
 return `${vacFiltro()}${pills}${res}<div class="vcard vcal"><div class="vcr ch"><div class="vcn"></div>${head}</div>
 ${coms.length?`<div class="vcg">Comodines · dónde está cada uno</div>${rowsC}`:''}
 <div class="vcg">Personal de vacaciones</div>${rowsP||'<div class="vempty">Nadie sale este mes.</div>'}
 <div class="ley"><span><i style="background:var(--v-el)"></i>Gris = domingo o asueto (no cuenta)</span>${coms.slice(0,4).map(k=>`<span class="${vacCC(k)}"><i class="bc"></i>${esc(vacTit(vacCorto(k.nombre)).split(' ')[0])}</span>`).join('')}<span><i class="bv"></i>Comodín de vacaciones</span><span>‹ › sigue en otro mes</span></div></div>
 ${ch.length?`<div class="vsec">Avisos del mes</div><div class="vcard">${ch.map(x=>`<div class="val ${x.t}"><div class="ic">${vacIc('wa')}</div><div><b>${esc(x.h)}</b><p>${esc(x.p)}</p></div></div>`).join('')}</div>`:''}${tocaH}`}
function vacComV(){const y=VAC.y,regs=[...new Set(vacVisibles().map(c=>String(c.region)).concat(me.region?[String(me.region)]:[]))],coms=VAC.cols.filter(k=>k.comodin&&k.activo&&(me.role==='admin'||me.role==='visualizador'||regs.includes(String(k.region))));
 const pos=s=>{const d=vacPd(s),A=new Date(y,0,1),B=new Date(y+1,0,1);return Math.max(0,Math.min(100,(d-A)/(B-A)*100))};
 if(!coms.length)return `<div class="vcard vempty">No hay comodines cargados.${vacPuede()?' Márquelos en «Personal».':''}</div>`;
 return `<div class="vcard">${coms.map(k=>{const L=vacAgendaCom(k,y).filter(x=>vacPd(x.ini).getFullYear()===y||vacPd(x.fin).getFullYear()===y),cu=L.filter(x=>!x.vac);
  return `<div class="vcm ${vacCC(k)}"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(vacTit(k.nombre))}${coms.some(o=>o.region!==k.region)?` <span class="vmu" style="font-weight:400">· R${esc(k.region)}</span>`:''}</b><span class="vmu" style="font-size:13px">${cu.length} cobertura${cu.length===1?'':'s'}</span></div>
  <div class="t">${L.map(x=>`<i class="${x.vac?'v':''}" style="left:${pos(x.ini)}%;width:${Math.max(.8,pos(x.fin)-pos(x.ini))}%"></i>`).join('')}</div><div class="ms">${VAC_MC.map(m=>`<span>${m[0]}</span>`).join('')}</div>
  <div class="vlst" style="margin-top:6px">${L.map(x=>`<div class="vit" style="padding:8px 0" onclick="vacFicha(${x.id})"><div class="m"><b style="font-size:14px">${esc(x.t)}</b><p>${x.q?'por '+esc(x.q)+' · ':''}${vacFc(x.ini)}–${vacFc(x.fin)}</p></div></div>`).join('')||'<p class="vhint">Libre todo el año.</p>'}</div></div>`}).join('')}</div>
 <p class="vhint">Al programar, Nexa muestra qué comodín está libre en esas fechas. El servidor no deja guardar un comodín ocupado.</p>`}
function vacAsuV(){const y=VAC.y,a=Object.entries(vacAsuetos(y,null)).sort(),cods=[...new Set(VAC.cols.map(vacCod).filter(Boolean).concat(Object.keys(VAC_FER0)))].sort((p,q)=>+p-+q),rh=vacRH();
 const nom=cd=>{const c=VAC.cols.find(x=>vacCod(x)===cd&&!x.comodin);return c?c.branch:''};
 return `<div class="vgrid"><div><div class="vsec">Asuetos nacionales ${y}</div><div class="vcard">${a.map(([d,n])=>`<div class="vrow"><span>${esc(n)}</span><b>${vacFl(d)}</b></div>`).join('')}</div></div>
 <div><div class="vsec">Feriado de cada sucursal</div><div class="vcard">${cods.map(cd=>{const f=vacFer(cd);return `<div class="vrow"><span>${esc(cd)} ${esc(nom(cd))}</span>${rh?`<input style="width:130px;height:36px;border:1px solid var(--v-sep);border-radius:9px;background:var(--v-el);padding:0 8px;font-size:15px;color:var(--v-tx)" placeholder="dd/mm" value="${f?f.slice(3)+'/'+f.slice(0,2):''}" onchange="vacFerSet('${esc(cd)}',this.value)">`:`<b style="${f?'':'color:var(--v-wa)'}">${f?vacFc(y+'-'+f):'Falta definir'}</b>`}</div>`}).join('')}</div>
 <p class="vhint">Estos días y los domingos no cuentan como días de vacaciones. El sábado sí cuenta, igual que en la hoja.${rh?' Escriba el feriado como día/mes.':''}</p></div></div>`}
function vacFerSet(cd,v){const m=String(v||'').trim().match(/^(\d{1,2})\s*[\/\-.]\s*(\d{1,2})$/);db.cfg=db.cfg||{};const c=db.cfg.vacFer=Object.assign({},db.cfg.vacFer||{});
 if(!String(v||'').trim())c[cd]='';else if(m&&+m[2]>=1&&+m[2]<=12&&+m[1]>=1&&+m[1]<=31)c[cd]=String(m[2]).padStart(2,'0')+'-'+String(m[1]).padStart(2,'0');else{toast('Use día/mes, por ejemplo 15/08');return}
 Object.keys(VAC_AS).forEach(k=>delete VAC_AS[k]);save();toast('Feriado guardado');render()}

/* ---------- ficha y programar ---------- */
function vacOv(html){let o=document.querySelector('.vcov');const st=o?o.querySelector('.vsh').scrollTop:0;if(!o){o=document.createElement('div');o.className='vcov vcw';o.onclick=e=>{if(e.target===o)vacCerrar()};document.body.appendChild(o)}
 o.innerHTML=`<div class="vsh">${html}</div>`;o.querySelector('.vsh').scrollTop=st;return o}
function vacCerrar(){const o=document.querySelector('.vcov');if(o)o.remove();VAC.F=null;VAC.nuevo=null}
function vacFicha(id){const c=vacCol(id);if(!c)return;VAC.F=null;const y=VAC.y,v=vacProg(id,y),s=vacEstado(c,y),i=c.ingreso?vacPd(c.ingreso):null,ant=i?(vacHoy()-i)/31557600000:0,v0=vacProg(id,y-1);
 const suc=me.role==='sucursal',puede=(vacPuede()&&s!=='goz')||(suc&&c.branch===me.branch&&!c.comodin&&(!v||v.estado==='prp')&&s!=='sin');
 vacOv(`<div class="vshh"><span style="width:50px"></span><h2>${esc(vacTit(c.nombre))}</h2><button onclick="vacCerrar()">Listo</button></div><div class="vshb">
 <div class="vcard" style="margin-top:10px"><div class="vrow"><span>Sucursal</span><b>${vacSucLbl(c.comodin?'Comodín':c.branch,c.comodin?'':vacCod(c))}</b></div><div class="vrow"><span>Código · puesto</span><b>${esc(c.codigo)} · ${esc(String(c.puesto||'').toLowerCase())}</b></div>
 <div class="vrow"><span>Ingreso</span><b>${i?vacFl(c.ingreso)+' · '+(ant<1?'menos de 1 año':Math.floor(ant)+' año'+(ant>=2?'s':'')):'Sin fecha'}</b></div>${i?`<div class="vrow"><span>Le toca</span><b>${VAC_MES[i.getMonth()]}</b></div>`:''}</div>
 <div class="vsec">Vacaciones ${y}</div><div class="vcard"><div class="vrow"><span>Estado</span><b class="vdot st-${s}">${VAC_ST[s]}</b></div>
 ${vacDerecho(c,y)?'<div class="vrow"><span>Derecho</span><b>15 días hábiles</b></div>':''}
 ${v&&v.goce?`<div class="vrow"><span>Goce</span><b>${vacFl(v.ini)} al ${vacFl(v.fin)} = ${v.goce} días</b></div>`:''}${v&&v.cobro?`<div class="vrow"><span>Cobro</span><b>${v.cobro} días</b></div>`:''}
 ${v&&v.cubre?`<div class="vrow"><span>Quién cubre</span><b>${esc(v.cubre)}</b></div>`:''}${v&&v.confirmado_at?`<div class="vrow"><span>Confirmación RR. HH.</span><b>${vacFl(String(v.confirmado_at).slice(0,10))}</b></div>`:''}</div>
 ${v0?`<div class="vsec">${y-1}</div><div class="vcard"><div class="vrow"><span>${v0.goce?'Goce':'Cobro'}</span><b>${v0.goce?vacFc(v0.ini)+' – '+vacFc(v0.fin)+' = '+v0.goce+' días':'15 días'}${v0.goce&&v0.cobro?' + cobro '+v0.cobro:''}</b></div></div>`:''}
 <div style="display:flex;gap:10px;margin-top:18px;flex-wrap:wrap">
 ${puede?`<button class="vbtn vbp" style="flex:1" onclick="vacProgramar(${id})">${vacIc('cal')} ${v?'Cambiar fechas':suc?'Proponer fechas':'Programar'}</button>`:''}
 ${vacRH()&&v&&v.estado!=='con'?`<button class="vbtn vbp" style="flex:1" onclick="vacConfirmar(${v.id})">${vacIc('ok')} Confirmar (RR. HH.)</button>`:''}
 </div>${suc&&puede?'<p class="vhint">Su propuesta le llega al supervisor; él asigna quién cubre y RR. HH. confirma.</p>':''}</div>`)}
function vacProgramar(id){const c=vacCol(id),y=VAC.y,v=vacProg(id,y),i=c.ingreso?vacPd(c.ingreso):new Date(y,0,1);
 let ini=v&&v.goce?v.ini:vacIso(new Date(y,i.getMonth(),i.getDate()>20?20:1));if(vacPd(ini).getDay()===0)ini=vacIso(new Date(vacPd(ini).getTime()+864e5));
 VAC.F={id,ini,goce:v&&v.goce?v.goce:15,cubre:v?(v.cubre||''):'',com:v?v.cubre_com:null,total:!!(v&&!v.goce)};vacPintaF()}
function vacPintaF(){const F=VAC.F,c=vacCol(F.id),y=VAC.y,cod=vacCod(c),suc=me.role==='sucursal',esCom=c.comodin;
 const r=F.total||!F.ini?null:vacFin(F.ini,F.goce,cod),cob=F.total?15:15-F.goce,fin=r?r.fin:null;
 const mismos=r&&!esCom?VAC.progs.filter(p=>p.col_id!==c.id&&p.goce&&p.branch===c.branch&&String(p.region)===String(c.region)&&!(vacCol(p.col_id)||{}).comodin&&vacSol(p.ini,p.fin,F.ini,fin)):[];
 const cc=r?vacChoqueCom(c,F.ini,fin):null,coms=esCom||suc?[]:vacComs(c.region);
 if(r&&F.com){const k=vacCol(F.com);if(!k||vacOcupado(k,F.ini,fin,c.id)){F.com=null;F.cubre=''}}
 const libres=r?coms.filter(k=>!vacOcupado(k,F.ini,fin,c.id)):[];
 const comp=VAC.cols.filter(o=>o.branch===c.branch&&String(o.region)===String(c.region)&&o.id!==c.id&&!o.comodin&&o.activo).slice(0,4);
 const opts=esCom?[['No necesita','El comodín no tiene sucursal fija']]:[['Temporal','Se contrata temporal'],['No necesita','La sucursal se cubre sola'],...comp.map(o=>['Compañero · '+vacTit(vacCorto(o.nombre)),'Compañero de la sucursal'])];
 const enc=/ENCARGADO|ADMINISTRADOR/i.test(c.puesto||''),skips=r?r.sk.filter(x=>x[1]!=='domingo').map(([d,n])=>`${vacFc(d)} (${esc(n)})`):[],dom=r?r.sk.filter(x=>x[1]==='domingo').length:0;
 const bloq=F.total?null:(!r?'fecha':cc?'com':null),dia=['dom','lun','mar','mié','jue','vie','sáb'];
 vacOv(`<div class="vshh"><button onclick="vacFicha(${c.id})">Atrás</button><h2>${suc?'Proponer':'Programar'}</h2><button onclick="vacGuardar()" ${bloq||VAC.busy?'disabled style="opacity:.4"':''}>Guardar</button></div><div class="vshb">
 <p class="vhint" style="padding:6px 4px 10px"><b style="color:var(--v-tx)">${esc(vacTit(c.nombre))}</b> · ${esCom?'comodín':esc(c.branch)}${c.ingreso?' · le toca en '+VAC_MES[vacPd(c.ingreso).getMonth()].toLowerCase():''} · 15 días hábiles</p>
 <div class="vcard"><div class="vrow"><span>Cobrar los 15 días (sin goce)</span><input type="checkbox" ${F.total?'checked':''} onchange="VAC.F.total=this.checked;vacPintaF()"></div></div>
 ${F.total?`<div class="vokm">${vacIc('ok')}<span>Se registra «Cobro de 15 días».${suc?' El supervisor lo revisa.':' RR. HH. lo confirma.'}</span></div>`:`
 <div class="vsec">1 · Fechas</div><div class="vcard"><div class="vfld"><label>Primer día de vacaciones</label><input type="date" value="${esc(F.ini||'')}" onchange="VAC.F.ini=this.value;vacPintaF()"></div>
 <div class="vrow"><span>Días de goce</span><span class="vstp"><button onclick="VAC.F.goce=Math.max(1,VAC.F.goce-1);vacPintaF()" aria-label="Menos">−</button><span>${F.goce}</span><button onclick="VAC.F.goce=Math.min(15,VAC.F.goce+1);vacPintaF()" aria-label="Más">+</button></span></div>
 <div class="vsplit"><i style="width:${F.goce/15*100}%"></i><u style="width:${cob/15*100}%"></u></div>
 <div class="vrow" style="border-top:0;padding-top:0;font-size:13px"><span>● Goce ${F.goce} días</span><span style="color:var(--v-wa)">● Cobro ${cob} días</span></div>
 ${r?`<div class="vres"><div><small>Último día ${vacFc(fin)} · regresa el</small><div class="big">${dia[vacPd(r.reg).getDay()]} ${vacFc(r.reg)}</div></div><div style="margin-left:auto;text-align:right"><small>${r.cal} días de calendario</small><br><small>${dom} domingo${dom===1?'':'s'}${skips.length?' · '+skips.length+' asueto'+(skips.length>1?'s':''):''} no cuentan</small></div></div>${skips.length?`<div class="vskip">No cuentan: ${skips.join(', ')}</div>`:''}`:''}</div>
 ${cc?`<div class="vwarn e">${vacIc('wa')}<span>No se puede: ${esc(cc)}. Cambie la fecha.</span></div>`:''}
 ${mismos.length?`<div class="vwarn">${vacIc('wa')}<span>Aviso: ${mismos.map(p=>esc(vacTit(vacCorto((vacCol(p.col_id)||{}).nombre)).split(' ')[0])+' ('+vacFc(p.ini)+'–'+vacFc(p.fin)+')').join(', ')} de la misma sucursal también sale esas fechas.</span></div>`:''}
 <div class="vsec">2 · Quién cubre la vacación</div>
 ${coms.length?`<div class="vcard" style="padding:4px 0 2px"><div class="vhint" style="padding:10px 16px 6px">Comodines en esas fechas</div>${coms.map(k=>{const oc=r?vacOcupado(k,F.ini,fin,c.id):null,on=F.com===k.id;return `<button class="vcmo ${on?'on':''}" ${oc?'disabled':''} onclick="VAC.F.com=${k.id};VAC.F.cubre='Comodín · ${esc(k.nombre)}';vacPintaF()"><span class="vav sm ${vacCC(k)}">${esc(vacIni(k.nombre))}</span><span class="m"><b>${esc(vacTit(vacCorto(k.nombre)))}</b><small class="${oc?'vocu':'vlib'}">${oc?'Ocupado · '+esc(oc):'Libre todas esas fechas'}</small></span>${on?`<span style="color:var(--v-ac)">${vacIc('ok')}</span>`:oc?'':'<span class="vele">Elegir</span>'}</button>`}).join('')}
 ${r&&!libres.length?'<p class="vhint" style="padding:6px 16px 12px;color:var(--v-wa)">Los comodines están ocupados en esas fechas. Mueva la fecha o use temporal.</p>':''}</div><div class="vhint" style="padding:12px 4px 6px">Otra opción</div>`:suc&&!esCom?'<p class="vhint" style="padding:0 4px 8px">Si necesita comodín, el supervisor lo asigna al programar.</p>':''}
 <div class="vcub">${opts.map(([o,d])=>`<button class="${F.cubre===o&&!F.com?'on':''}" onclick="VAC.F.cubre='${esc(o)}';VAC.F.com=null;vacPintaF()">${esc(o.replace('Compañero · ',''))}<small>${esc(d)}</small></button>`).join('')}</div>
 ${enc&&(!F.cubre||F.cubre==='No necesita')?`<div class="vwarn">${vacIc('wa')}<span>Es encargado: conviene dejar a alguien a cargo.</span></div>`:''}
 ${!bloq&&F.cubre?`<div class="vokm">${vacIc('ok')}<span>${mismos.length?'Sin choques de comodín.':'Sin choques.'} ${suc?'Se envía al supervisor.':'Queda «Programada» hasta que RR. HH. confirme.'}</span></div>`:''}`}
 <button class="vbtn vbp vblk" style="margin-top:18px" ${bloq||VAC.busy?'disabled':''} onclick="vacGuardar()">${bloq==='com'?'Hay un choque: cambie la fecha':'Guardar'}</button></div>`)}
async function vacGuardar(){const F=VAC.F;if(!F)return;const c=vacCol(F.id),y=VAC.y,v=vacProg(c.id,y),suc=me.role==='sucursal';
 let body;if(F.total)body={goce:0,cobro:15,ini:null,fin:null,cubre:null,cubre_com:null};
 else{if(!F.ini)return toast('Elija el primer día');const r=vacFin(F.ini,F.goce,vacCod(c));if(vacChoqueCom(c,F.ini,r.fin))return toast('Hay un choque: cambie la fecha');
  body={goce:F.goce,cobro:15-F.goce,ini:F.ini,fin:r.fin,cubre:F.com?null:(F.cubre||null),cubre_com:F.com||null}}
 if(!suc)body.estado=v&&v.estado==='con'&&vacRH()?'con':'pro';
 const rows=v?await vacEscribir('pa_vac','upd',body,v.id):await vacEscribir('pa_vac','ins',{...body,col_id:c.id,region:c.region,branch:c.branch,anio:y,estado:suc?'prp':'pro'});
 if(!rows)return;const n=rows[0];if(n.goce)VAC.m=vacPd(n.ini).getMonth();vacCerrar();
 if(suc){toast('Propuesta enviada al supervisor');vacAvisar(c,`Vacaciones STG: ${me.branch} propone fechas para ${vacTit(c.nombre)}`,true)}
 else toast(n.estado==='con'?'Guardado':'Programada. RR. HH. la confirma.');render()}
async function vacConfirmar(id){const v=VAC.progs.find(p=>p.id===id);if(!v)return;const rows=await vacEscribir('pa_vac','upd',{estado:'con'},id);if(!rows)return;const c=vacCol(v.col_id);vacCerrar();toast('Confirmada');if(c)vacAvisar(c,`Vacaciones STG: RR. HH. confirmó las vacaciones de ${vacTit(c.nombre)}${v.goce?' ('+vacFc(v.ini)+'–'+vacFc(v.fin)+')':''}`,false);render()}
async function vacConfTodas(){const bad=new Set(vacChoques(VAC.y).filter(c=>c.t==='e').flatMap(c=>c.ids)),L=vacVisibles().map(c=>vacProg(c.id,VAC.y)).filter(v=>v&&v.estado==='pro'&&!bad.has(v.col_id));let n=0;
 for(const v of L){const r=await vacEscribir('pa_vac','upd',{estado:'con'},v.id);if(r)n++}toast(n+' confirmadas'+(bad.size?'. Las que tienen choque quedan pendientes.':''));render()}

/* ---------- personal: carga desde la hoja y altas ---------- */
const vacNorm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/\s+/g,' ').trim();
const vacLimpiaNom=s=>String(s||'').replace(/\s*\(\s*\d{1,2}\s*[A-ZÁÉÍÓÚ]{3}\s*\)\s*$/i,'').replace(/\s+\d{1,2}\s?(ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEP|OCT|NOV|DIC)\s*$/i,'').replace(/\s+/g,' ').trim();
function vacFechaHoja(s){const m=String(s||'').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(!m)return null;const d=new Date(+m[3],+m[2]-1,+m[1]);return d.getMonth()===+m[2]-1?vacIso(d):null}
function vacRegsCarga(){return me.role==='admin'?regIds():[String(me.region)]}
function vacBranchDe(num,reg){const bs=branchesOf(reg);const b=bs.find(x=>typeof eppCod==='function'&&eppCod(x)===String(num));return b||null}
/* pega las filas de «DATOS PARA EDITAR» (desde la columna SUCURSAL o la fila completa) */
function vacParse(txt,reg){const out=[],om=[];String(txt||'').split(/\r?\n/).forEach((ln,k)=>{if(!ln.trim())return;const c=ln.split('\t').map(x=>x.trim());
  const i=c.findIndex((x,j)=>/^\d{1,2}\s+\S/.test(x)&&vacFechaHoja(c[j+2])!==null);if(i<0){if(!/SUCURSAL/i.test(ln))om.push({k:k+1,why:'sin sucursal o fecha de ingreso'});return}
  const num=c[i].match(/^\d+/)[0],cod=c[i+1],nom=vacLimpiaNom(c[i+5]),pu=c[i+6]||'',st=c[i+8]||'';
  if(!cod||!nom){om.push({k:k+1,why:'falta código o nombre'});return}
  const b=vacBranchDe(num,reg);if(!b){om.push({k:k+1,why:`la sucursal ${num} (${c[i].replace(/^\d+\s+/,'')}) no coincide con ninguna sucursal de Nexa en la región ${reg}`});return}
  out.push({region:String(reg),branch:b,suc_cod:num,codigo:cod.toUpperCase(),nombre:nom.toUpperCase(),puesto:pu.toUpperCase(),ingreso:vacFechaHoja(c[i+2]),activo:!/INACTIVO/i.test(st),comodin:/COMOD/i.test(vacNorm(pu))})});
 const seen=new Set();return{rows:out.filter(r=>{const k=r.codigo;if(seen.has(k)){om.push({k:'-',why:'código repetido '+k});return false}seen.add(k);return true}),om}}
function vacPerV(){const I=VAC.imp||(VAC.imp={txt:'',reg:vacRegsCarga()[0]||'',prev:null});const regs=vacRegsCarga();
 const L=VAC.cols.filter(c=>regs.includes(String(c.region))).sort((a,b)=>(+a.region-+b.region)||((+a.suc_cod||99)-(+b.suc_cod||99))||a.nombre.localeCompare(b.nombre,'es'));
 const P=I.prev;let prev='';
 if(P){prev=`<div class="vcard" style="margin-top:12px">${[['Nuevos',P.nue.length],['Con cambios',P.cam.length],['Sin cambios',P.igu],['Omitidos',P.om.length]].map(([a,b])=>`<div class="vrow"><span>${a}</span><b>${b}</b></div>`).join('')}
  ${P.om.length?`<div class="vskip" style="padding-top:8px">${P.om.slice(0,12).map(o=>`Fila ${esc(o.k)}: ${esc(o.why)}`).join('<br>')}${P.om.length>12?'<br>…':''}</div>`:''}</div>
  <button class="vbtn vbp vblk" style="margin-top:12px" ${P.nue.length+P.cam.length&&!VAC.busy?'':'disabled'} onclick="vacCargar()">Cargar ${P.nue.length+P.cam.length} colaborador${P.nue.length+P.cam.length===1?'':'es'}</button>`}
 return `<div class="vgrid"><div>
 <div class="vsec">Cargar desde la hoja</div><div class="vcard">
 ${regs.length>1?`<div class="vfld"><label>Región</label><select onchange="VAC.imp.reg=this.value;VAC.imp.prev=null;render()">${regs.map(r=>`<option value="${esc(r)}" ${I.reg===r?'selected':''}>Región ${esc(r)}</option>`).join('')}</select></div>`:''}
 <div class="vfld"><label>Pegue las filas de «DATOS PARA EDITAR» (desde SUCURSAL hasta ESTADO, o la fila completa)</label><textarea id="vacimp" placeholder="1 SAN JUAN SACATEPÉQUEZ	458	27/01/2016	01	ENERO	NOMBRE…" oninput="VAC.imp.txt=this.value;VAC.imp.prev=null">${esc(I.txt)}</textarea></div>
 <div class="vfld" style="display:flex;gap:10px"><button class="vbtn vbs" style="flex:1" onclick="vacRevisar()">Revisar</button></div></div>
 <p class="vhint">En Google Sheets seleccione las filas (con la columna SUCURSAL y las siguientes), copie y pegue aquí. Se usan sucursal, código, ingreso, nombre, puesto y estado; teléfono y correo no se guardan. Un código que ya existe se actualiza; nadie se borra.</p>${prev}
 </div><div>
 <div class="vsec">Personal cargado <a onclick="vacNuevoIr()">+ Agregar</a></div><div class="vcard vlst">${L.map(c=>`<div class="vit" style="cursor:default"><div class="vav ${c.comodin?vacCC(c):''}">${esc(vacIni(c.nombre))}</div><div class="m"><b>${esc(vacTit(c.nombre))}</b><p>${regs.length>1?'R'+esc(c.region)+' · ':''}<span class="vcode">${esc(c.suc_cod||'—')}</span> ${esc(c.branch)} · ${esc(c.codigo)} · ${c.ingreso?vacFc(c.ingreso)+' '+vacPd(c.ingreso).getFullYear():'sin ingreso'}</p></div>
  <label style="display:flex;flex-direction:column;align-items:center;font-size:11px;color:var(--v-mu);gap:2px">Comodín<input type="checkbox" ${c.comodin?'checked':''} onchange="vacColSet(${c.id},{comodin:this.checked})"></label>
  <label style="display:flex;flex-direction:column;align-items:center;font-size:11px;color:var(--v-mu);gap:2px">Activo<input type="checkbox" ${c.activo?'checked':''} onchange="vacColSet(${c.id},{activo:this.checked})"></label></div>`).join('')||'<div class="vempty">Aún no hay personal. Pegue la hoja a la izquierda.</div>'}</div>
 </div></div>`}
function vacRevisar(){const I=VAC.imp,ta=document.getElementById('vacimp');if(ta)I.txt=ta.value;const{rows,om}=vacParse(I.txt,I.reg),nue=[],cam=[];let igu=0;
 rows.forEach(r=>{const e=VAC.cols.find(c=>String(c.region)===r.region&&c.codigo===r.codigo);if(!e){nue.push(r);return}const d={};['branch','suc_cod','nombre','puesto','ingreso','activo','comodin'].forEach(k=>{if(String(e[k]??'')!==String(r[k]??''))d[k]=r[k]});if(Object.keys(d).length)cam.push({id:e.id,d});else igu++});
 I.prev={nue,cam,igu,om};render()}
async function vacCargar(){const P=VAC.imp&&VAC.imp.prev;if(!P)return;let n=0;
 for(let i=0;i<P.nue.length;i+=200){const r=await vacEscribir('pa_vac_col','ins',P.nue.slice(i,i+200));if(r)n+=r.length}
 for(const x of P.cam){const r=await vacEscribir('pa_vac_col','upd',x.d,x.id);if(r)n++}
 VAC.imp={txt:'',reg:VAC.imp.reg,prev:null};toast(n+' colaboradores cargados');render()}
async function vacColSet(id,d){const r=await vacEscribir('pa_vac_col','upd',d,id);if(r)toast('Guardado');render()}
function vacNuevoIr(){const regs=vacRegsCarga();VAC.nuevo={reg:regs[0]||'',branch:'',codigo:'',nombre:'',puesto:'AUXILIAR DE BODEGA',ingreso:'',comodin:false};vacNuevo()}
function vacNuevo(){const N=VAC.nuevo,regs=vacRegsCarga(),bs=branchesOf(N.reg);
 vacOv(`<div class="vshh"><button onclick="vacCerrar()">Cancelar</button><h2>Agregar colaborador</h2><button onclick="vacNuevoOk()">Guardar</button></div><div class="vshb"><div class="vcard" style="margin-top:10px">
 ${regs.length>1?`<div class="vfld"><label>Región</label><select onchange="VAC.nuevo.reg=this.value;vacNuevo()">${regs.map(r=>`<option ${N.reg===r?'selected':''}>${esc(r)}</option>`).join('')}</select></div>`:''}
 <div class="vfld"><label>Sucursal</label><select id="vnb">${bs.map(b=>`<option value="${esc(b)}" ${N.branch===b?'selected':''}>${esc((typeof eppCod==='function'&&eppCod(b)?eppCod(b)+' · ':'')+b)}</option>`).join('')}</select></div>
 <div class="vfld"><label>Código</label><input id="vnc" value="${esc(N.codigo)}" maxlength="20"></div><div class="vfld"><label>Nombre completo</label><input id="vnn" value="${esc(N.nombre)}" maxlength="120"></div>
 <div class="vfld"><label>Puesto</label><input id="vnp" value="${esc(N.puesto)}" maxlength="60"></div><div class="vfld"><label>Fecha de ingreso</label><input id="vni" type="date" value="${esc(N.ingreso)}"></div>
 <div class="vrow"><span>Es comodín</span><input id="vnk" type="checkbox" ${N.comodin?'checked':''}></div></div></div>`)}
async function vacNuevoOk(){const g=i=>document.getElementById(i),N=VAC.nuevo,b=g('vnb').value;const row={region:String(N.reg),branch:b,suc_cod:(typeof eppCod==='function'?eppCod(b):'')||null,codigo:g('vnc').value.trim().toUpperCase(),nombre:g('vnn').value.trim().toUpperCase(),puesto:g('vnp').value.trim().toUpperCase(),ingreso:g('vni').value||null,activo:true,comodin:g('vnk').checked};
 if(!b||!row.codigo||row.nombre.length<2)return toast('Complete sucursal, código y nombre');const r=await vacEscribir('pa_vac_col','ins',row);if(!r)return;vacCerrar();toast('Colaborador agregado');render()}

/* ---------- Excel (CSV) con las columnas de «REP. VACACIONES» ---------- */
function vacExcel(){const y=VAC.y,MES=VAC_MES.map(m=>m.toUpperCase());
 const H=['SUCURSAL','CÓDIGO','FECHA DE INGRESO','MES','NOMBRE COMPLETO','PUESTO','ESTADO','PERSONA QUE CUBRE AUSENCIA '+y,'GOCE DE VACACIONES '+y,'COBRO DE VACACIONES '+y,'ESTADO PROGRAMACIÓN','CONFIRMACIÓN DE RRHH '+y];
 const q=v=>{const s=String(v??'');return /[",\n;]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s},ff=s=>{if(!s)return'';const d=vacPd(s);return d.getDate()+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear()};
 const goce=v=>{if(!v||!v.goce)return'';const a=vacPd(v.ini),b=vacPd(v.fin);return a.getMonth()===b.getMonth()?`${a.getDate()} AL ${b.getDate()} ${MES[a.getMonth()]} ${y} = ${v.goce} DÍAS`:`${a.getDate()} ${MES[a.getMonth()]} AL ${b.getDate()} ${MES[b.getMonth()]} ${b.getFullYear()} = ${v.goce} DÍAS`};
 const rows=[H];vacVisibles().sort((a,b)=>((+a.suc_cod||99)-(+b.suc_cod||99))||a.nombre.localeCompare(b.nombre,'es')).forEach(c=>{const v=vacProg(c.id,y),i=c.ingreso?vacPd(c.ingreso):null;
  rows.push([(c.suc_cod?c.suc_cod+' ':'')+String(c.branch).toUpperCase(),c.codigo,ff(c.ingreso),i?MES[i.getMonth()]:'',c.nombre,c.puesto,c.activo?'ACTIVO':'INACTIVO',v?(v.cubre||'').toUpperCase():'',goce(v),v&&v.cobro?`COBRO DE ${v.cobro} DÍAS`:'',VAC_ST[vacEstado(c,y)],v&&v.confirmado_at?ff(String(v.confirmado_at).slice(0,10)):''])});
 const b=new Blob(['﻿'+rows.map(x=>x.map(q).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='vacaciones_stg_'+y+'.csv';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)}

V.vac=()=>vacView();
/* matriz: agrega «vac» a los roles con acceso; el interruptor la quita a todos */
function vacPerm(k,p){if(!p||!p.views)return p;if(!vacOn())return p.views.includes('vac')?{...p,views:p.views.filter(v=>v!=='vac')}:p;if(['admin','supervisor','sucursal','visualizador','comodin'].includes(k)&&!p.views.includes('vac'))return{...p,views:[...p.views,'vac']};return p}
ICO.vac='<path d="M12 3v2M5.6 5.6l1.4 1.4M3 12h2M18.4 5.6 17 7M21 12h-2"/><path d="M7 12a5 5 0 0 1 10 0"/><path d="M2 17c2 1.3 4 1.3 6 0s4-1.3 6 0 4 1.3 6 0"/><path d="M2 21c2 1.3 4 1.3 6 0s4-1.3 6 0 4 1.3 6 0"/>';
