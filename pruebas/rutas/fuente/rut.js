/* ===== v683 · RUTAS Y GASTOS (programación de rutas del supervisor + monto de acreditación por semana) =====
   Tabla propia pa_rutas — supabase/auto/rutas_supervisores.sql. La seguridad está en el servidor: cada quien ve y guarda SOLO lo suyo.
   Pantalla para supervisores (y el administrador que también supervisa una región). Consumo bajo: una lectura al abrir
   (sus meses del último año) y una escritura al tocar «Guardar». Sin autoguardado: al salir con cambios pregunta.
   Se dibuja dentro de un Shadow DOM para que sus estilos (tabla tipo Excel) no choquen con los de la app.
   «Quitar gastos» (por usuario, en este dispositivo) oculta montos y deja solo la programación de rutas.
   Interruptor: localStorage nx_rut=0 oculta la pantalla. */
const RUT_TIPOS=[['act','Visita / actividad'],['vac','Vacaciones'],['asu','Asueto'],['res','Entrega de resultados'],['liq','Entrega de liquidación'],['pre','Liquidación y presentación']];
const RUT_TN=Object.fromEntries(RUT_TIPOS),RUT_CORTO={act:'Visita',vac:'Vacaciones',asu:'Asueto',res:'Entrega de resultados',liq:'Entrega de liquidación',pre:'Liquidación y presentación'};
const RUT_XC={act:'00B050',vac:'92D050',asu:'00B0F0',res:'262626',liq:'D9F2D0',pre:'7030A0'};
const RUT_MESES=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const RUT_DL=['d','l','m','m','j','v','s'],RUT_DN=['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const RUT_COLS='id,mes,region,filas,montos,total,updated_at,borrador,borrador_at';
const RUT_CSS=`/*__RUT_CSS__*/`;
const RUT={rows:{},loaded:false,loading:false,err:'',mes:'',x:null,base:'',sucio:false,pincel:'act',cel:'sem',host:null,root:null,busy:false,sel:{i:null,foco:false}};
const rutOn=()=>{try{return localStorage.getItem('nx_rut')!=='0'}catch(e){return true}};
function rutPerm(k,p){if(!p||!p.views)return p;if(!rutOn())return p.views.includes('rut')?{...p,views:p.views.filter(v=>v!=='rut')}:p;
 if(['admin','supervisor'].includes(k)&&!p.views.includes('rut')){const v=[...p.views],a=['sup','epp','arqueos'].map(z=>v.indexOf(z)).find(i=>i>=0);v.splice(a==null?v.length:a+1,0,'rut');return{...p,views:v}}return p}
ICO.rut='<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8 18h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/>';
SHORT.rut='Rutas';VIEWS.rut='Rutas y gastos';
const rutQ=n=>'Q'+Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const rutCap=s=>s?s[0].toUpperCase()+s.slice(1):s;
const rutHoy=()=>new Date();
const rutKey=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
const rutMover=(k,d)=>{let[y,m]=k.split('-').map(Number);m+=d;while(m<1){m+=12;y--}while(m>12){m-=12;y++}return y+'-'+String(m).padStart(2,'0')};
const rutNombreMes=k=>{const[y,m]=k.split('-').map(Number);return rutCap(RUT_MESES[m-1])+' '+y};
const rutMin=()=>rutMover(rutKey(rutHoy()),-12),rutMax=()=>rutMover(rutKey(rutHoy()),1);
function rutSemanas(k){const[y,m]=k.split('-').map(Number),n=new Date(y,m,0).getDate(),r=[];let i=1;
 while(i<=n){const dw=new Date(y,m-1,i).getDay();const f=Math.min(n,i+((7-dw)%7));r.push({ini:i,fin:f});i=f+1}return r}
/* v684 · el monto de cada semana va solo en días hábiles (lunes a viernes) y en los días con ruta (también sábado o domingo) */
function rutTramos(x,y,m,ws){const ok=d=>{const dw=new Date(y,m-1,d).getDay();return(dw>0&&dw<6)||(x.filas||[]).some(r=>r.d&&r.d[d])};
 return ws.map(w=>{let a=null,b=null;for(let d=w.ini;d<=w.fin;d++)if(ok(d)){if(a==null)a=d;b=d}return{...w,a,b}})}
const rutGastos=()=>{try{return localStorage.getItem('nx_rut_gastos_'+(me&&me.id))!=='0'}catch(e){return true}};
const rutRegion=()=>{const r=RUT.x&&RUT.x.region||me.region||(Object.values(RUT.rows).find(z=>z.region)||{}).region;if(r)return String(r);try{return localStorage.getItem('nx_rut_reg_'+me.id)||focusR()}catch(e){return ''}};
/* v711 · el administrador elige otra región arriba: la pantalla muestra las rutas guardadas de esa región, solo para consulta (función pa_rutas_region, solo admin).
   Sus propias rutas no cambian. Una lectura por región elegida, se reutiliza 2 minutos. */
const RUT_ADMIN_VE=true;
const rutPropias=()=>new Set([me.region,...Object.values(RUT.rows).map(r=>r.region)].filter(Boolean).map(String));
function rutVer(){if(!me||me.role!=='admin'||!RUT.loaded||RUT.sucio)return'';const f=focusR(),p=rutPropias();return f&&p.size&&!p.has(f)&&!(RUT.x&&!RUT.x.id&&String(RUT.x.region)===f)?f:''}
const rutSubt=()=>{const r=rutVer()||rutRegion();return'Programación de rutas'+(rutGastos()?' y monto de acreditación':'')+(r?' · Región '+r:'')};
async function rutVerLoad(reg){const V=RUT.v={reg,rows:[],t:Date.now(),loading:true,err:''};
 try{const{data,error}=await Supa.sb.rpc('pa_rutas_region',{p_region:reg,p_desde:rutMin()});if(error)throw error;V.rows=data||[]}catch(e){V.err=String(e&&e.message||e)}
 V.loading=false;if(view==='rut'&&RUT.v===V&&rutVer()===reg)rutPinta()}
function rutVerHtml(reg){const g=rutGastos(),[y,m]=RUT.mes.split('-').map(Number),n=new Date(y,m,0).getDate(),ws=rutSemanas(RUT.mes),V=RUT.v||{rows:[]},L=V.rows.filter(r=>r.mes===RUT.mes),mes=rutNombreMes(RUT.mes).toLowerCase();
 let h=`<div class="aviso az" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:200px"><b>${esc(regLbl(reg))}</b> · ${RUT_ADMIN_VE?'Solo consulta.':'Cada supervisor ve solo sus propias rutas.'}</span><button class="btn sec" id="vMias">Ver mis rutas (Región ${esc([...rutPropias()][0]||'')})</button></div>`;
 if(!RUT_ADMIN_VE)return h;
 h+=`<div class="barra"><span class="mes"><button id="mAnt" aria-label="Mes anterior" ${RUT.mes<=rutMin()?'disabled':''}>‹</button><b>${rutNombreMes(RUT.mes)}</b><button id="mSig" aria-label="Mes siguiente" ${RUT.mes>=rutMax()?'disabled':''}>›</button></span><button class="btn sec" id="bGas">${rutIc(RUT_I.q)}${g?'Quitar gastos':'Mostrar gastos'}</button></div>`;
 if(V.loading)return h+'<div class="card vacio">Cargando…</div>';
 if(V.err)return h+`<div class="err">No se pudieron cargar las rutas de la Región ${esc(reg)}: ${esc(V.err)}</div>`;
 if(!L.length)h+=`<div class="card vacio">La Región ${esc(reg)} no tiene rutas guardadas en ${mes}.</div>`;
 L.forEach(r=>{const x={filas:(r.filas||[]).map(f=>({l:f.l,d:f.d||{},obs:f.obs||''})),montos:r.montos||{}},st=rutStats(x);
  h+=`<div class="card"><h2>${esc(r.user_name||'Supervisor')}</h2><div class="ayuda">${g?rutQ(st.monto)+' solicitados · ':''}${st.dias} días en ruta · ${st.lug} lugares</div><div class="solo-pc">${rutTabla(x,y,m,n,ws,g)}</div><div class="solo-cel">${rutSemCel(x,y,m,ws,g)}</div></div>`});
 const R={};V.rows.forEach((r,i)=>{const z=R[r.mes]=R[r.mes]||{filas:[],montos:{}};z.filas=z.filas.concat(r.filas||[]);for(const[k,v]of Object.entries(r.montos||{}))z.montos[i+'_'+k]=v});
 return h+rutResumen(g,R,'Rutas guardadas de la Región '+esc(reg)+'. Toca un mes para verlo.')}
function rutVerPinta(w,reg){const V=RUT.v;if(RUT_ADMIN_VE&&(!V||V.reg!==reg||(!V.loading&&Date.now()-V.t>120000)))rutVerLoad(reg);
 w.innerHTML=rutVerHtml(reg);w.querySelectorAll('tr.nueva,.grip,[data-del],.ch,#addLug2,datalist').forEach(e=>e.remove());w.querySelectorAll('input').forEach(e=>{e.readOnly=true;e.tabIndex=-1});
 const ir=k=>{if(k<rutMin()||k>rutMax())return;rutAbrir(k);rutPinta()},on=(s,f)=>{const e=w.querySelector(s);if(e)e.onclick=f};
 on('#mAnt',()=>ir(rutMover(RUT.mes,-1)));on('#mSig',()=>ir(rutMover(RUT.mes,1)));on('#vMias',()=>setFocus([...rutPropias()][0]));
 on('#bGas',()=>{try{localStorage.setItem('nx_rut_gastos_'+me.id,rutGastos()?'0':'1')}catch(e){}rutPinta()});
 w.querySelectorAll('tr[data-mes]').forEach(t=>t.onclick=()=>ir(t.dataset.mes))}
const rutSucs=()=>{const r=rutRegion();return[...new Set((db.users||[]).filter(u=>u.role==='sucursal'&&String(u.region)===r&&u.branch).map(u=>u.branch))].sort((a,b)=>a.localeCompare(b,'es'))};
function rutStats(x){const dias=new Set(),lug=new Set();if(!x)return{dias:0,lug:0,monto:0};
 for(const r of x.filas||[])for(const[d,t]of Object.entries(r.d||{}))if(t==='act'){dias.add(d);lug.add(r.l)}
 return{dias:dias.size,lug:lug.size,monto:Object.values(x.montos||{}).reduce((a,b)=>a+(+b||0),0)}}
function rutAbrir(k){RUT.mes=k;const r=RUT.rows[k];RUT.x=r?JSON.parse(JSON.stringify({id:r.id,region:r.region,filas:r.filas||[],montos:r.montos||{}})):{id:null,region:null,filas:[],montos:{}};
 RUT.x.filas.forEach(f=>{f.d=f.d||{};f.obs=f.obs||''});RUT.base=JSON.stringify(RUT.x);RUT.sucio=false}
/* v689 · borrador en este equipo: si se cierra la página o se sale con Home, los cambios sin guardar quedan aquí y al volver pregunta */
const rutBorK=k=>'nx_rut_bor_'+(me&&me.id)+'_'+k;
function rutBorGuardar(){try{if(RUT.sucio&&RUT.x&&RUT.mes)localStorage.setItem(rutBorK(RUT.mes),JSON.stringify({x:RUT.x,t:Date.now()}))}catch(e){}}
/* v691 · el borrador también va a la nube (columna borrador de su fila) para verlo en cualquier dispositivo: una escritura cada pocos segundos mientras se edita */
function rutBorNube(){RUT._np=rutBorNube2().finally(()=>{RUT._np=null});return RUT._np}
async function rutBorNube2(){clearTimeout(RUT._nt);if(!RUT.sucio||!RUT.x||!RUT.mes||RUT.busy||!Supa.on)return;const k=RUT.mes,x=RUT.x,b={filas:x.filas.map(f=>({l:f.l,d:f.d,obs:f.obs||''})),montos:x.montos},j=JSON.stringify(b);if(RUT._nj===k+j)return;RUT._nj=k+j;
 try{const q=Supa.sb.from('pa_rutas'),now=new Date().toISOString();let r;
  if(x.id){const{data,error}=await q.update({borrador:b,borrador_at:now}).eq('id',x.id).select(RUT_COLS);if(error)throw error;r=(data||[])[0]}
  else{if(!rutRegion())return;const{data,error}=await q.insert({mes:k,region:rutRegion(),filas:[],montos:{},borrador:b,borrador_at:now}).select(RUT_COLS);if(error)throw error;r=(data||[])[0];if(r&&RUT.mes===k&&RUT.x===x){x.id=r.id;x.region=r.region}}
  if(r)RUT.rows[r.mes]=r}catch(e){RUT._nj=''}}
async function rutBorNubeQuitar(k){const r=RUT.rows[k];if(!r||!r.borrador||!Supa.on)return;try{const{data}=await Supa.sb.from('pa_rutas').update({borrador:null,borrador_at:null}).eq('id',r.id).select(RUT_COLS);if(data&&data[0])RUT.rows[k]=data[0]}catch(e){}}
function rutBorQuitar(k,nube){k=k||RUT.mes;try{localStorage.removeItem(rutBorK(k))}catch(e){}RUT._nj='';clearTimeout(RUT._nt);if(nube!==false)rutBorNubeQuitar(k)}
function rutBorLeer(k){try{const v=JSON.parse(localStorage.getItem(rutBorK(k))||'null');return v&&v.x?v:null}catch(e){return null}}
function rutBorMeses(){const p='nx_rut_bor_'+(me&&me.id)+'_',L=[];try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith(p))L.push(k.slice(p.length))}}catch(e){}return L.sort()}
const rutCambio=()=>{RUT.sucio=true;clearTimeout(RUT._bt);RUT._bt=setTimeout(rutBorGuardar,300);clearTimeout(RUT._nt);RUT._nt=setTimeout(rutBorNube,3000)};
addEventListener('pagehide',()=>{rutBorGuardar();rutBorNube()});document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){rutBorGuardar();rutBorNube()}});
/* al entrar: si hay borrador de algún mes, pregunta si se guardan los cambios */
function rutBorDe(k){const l=rutBorLeer(k),r=RUT.rows[k],n=r&&r.borrador?{x:{filas:r.borrador.filas||[],montos:r.borrador.montos||{}},t:Date.parse(r.borrador_at)||0}:null;return!l?n:!n?l:(n.t>l.t?n:l)}
function rutBorPreguntar(){if(RUT.sucio||RUT._preg||!RUT.root||rutVer())return;const ms=[...new Set([...rutBorMeses(),...Object.keys(RUT.rows).filter(k=>RUT.rows[k].borrador)])].filter(k=>k>=rutMin()&&k<=rutMax()).sort();
 const k=ms.includes(RUT.mes)?RUT.mes:ms[0];if(!k)return;const b=rutBorDe(k);if(!b){rutBorQuitar(k);return}
 const r=RUT.rows[k],nf=a=>(a||[]).map(f=>({l:f.l,d:f.d||{},obs:f.obs||''})),igual=JSON.stringify({f:nf(b.x.filas),m:b.x.montos||{}})===JSON.stringify({f:nf(r&&r.filas),m:(r&&r.montos)||{}});if(igual){rutBorQuitar(k);return rutBorPreguntar()}
 RUT._preg=1;const cu=new Date(b.t);
 rutHoja(`<h3>¿Guardar los cambios?</h3><div class="sub">Quedaron cambios sin guardar en ${rutNombreMes(k).toLowerCase()}${r&&(r.filas||[]).length?'':' (mes nuevo)'} el ${cu.toLocaleDateString('es-GT')} a las ${cu.toLocaleTimeString('es-GT',{hour:'numeric',minute:'2-digit'})}, cuando se cerró la página o se salió de Rutas y gastos.</div><div class="pie" style="flex-wrap:wrap"><button class="btn" id="bbNo" style="color:var(--nx-rojo)">Descartar</button><button class="btn" id="bbVer">Revisar</button><button class="btn pri" id="bbSi">Guardar</button></div>`);
 const usar=()=>{RUT._preg=0;rutAbrir(k);const z=JSON.parse(JSON.stringify(b.x));RUT.x.filas=(z.filas||[]).map(f=>({l:f.l,d:f.d||{},obs:f.obs||''}));RUT.x.montos=z.montos||{};if(!RUT.x.id&&z.region)RUT.x.region=z.region;RUT.sucio=true;rutCerrar()};
 rutR('#bbNo').onclick=()=>{rutBorQuitar(k);rutCerrar();RUT._preg=0;rutPinta();toast('Borrador descartado');setTimeout(rutBorPreguntar,50)};
 rutR('#bbVer').onclick=()=>{usar();rutPinta();toast('Cambios recuperados: revisa y toca Guardar')};
 rutR('#bbSi').onclick=async()=>{usar();rutPinta();if(await rutGuardar())setTimeout(rutBorPreguntar,50)}}
async function rutLoad(){RUT.loading=true;RUT.err='';
 try{const{data,error}=await Supa.sb.from('pa_rutas').select(RUT_COLS).gte('mes',rutMin()).order('mes').limit(40);if(error)throw error;
  RUT.rows={};(data||[]).forEach(r=>RUT.rows[r.mes]=r);RUT.loaded=true;if(!RUT.sucio)rutAbrir(RUT.mes||rutKey(rutHoy()))}
 catch(e){const m=String(e&&e.message||e);RUT.err=/does not exist|relation|schema cache/i.test(m)?'Falta crear la tabla de Rutas y gastos en Supabase (rutas_supervisores.sql).':m;RUT.loaded=true;if(!RUT.x)rutAbrir(RUT.mes||rutKey(rutHoy()))}
 RUT.loading=false;if(view==='rut'){rutPinta();rutBorPreguntar()}}
async function rutGuardar(){if(RUT.busy)return false;const x=RUT.x;
 if(!rutRegion()){toast('Elige tu región antes de guardar');return false}
 RUT.busy=true;rutPinta();clearTimeout(RUT._nt);if(RUT._np)await RUT._np.catch(()=>{});
 try{clearTimeout(RUT._nt);const body={filas:x.filas.map(f=>({l:f.l,d:f.d,obs:f.obs||''})),montos:x.montos,borrador:null,borrador_at:null};const q=Supa.sb.from('pa_rutas');
  const{data,error}=x.id?await q.update(body).eq('id',x.id).select(RUT_COLS):await q.insert({...body,mes:RUT.mes,region:rutRegion()}).select(RUT_COLS);
  if(error)throw error;const r=(data||[])[0];if(!r)throw new Error('No se pudo guardar (sin permiso)');
  RUT.rows[r.mes]=r;rutBorQuitar(r.mes,false);rutAbrir(r.mes);RUT.busy=false;rutPinta();toast('✓ Cambios guardados');return true}
 catch(e){RUT.busy=false;rutPinta();toast('No se guardó: '+String(e&&e.message||e).replace(/^.*?ERROR:\s*/,''));return false}}
function rutDescartar(){rutBorQuitar();rutAbrir(RUT.mes);rutPinta()}
/* pregunta antes de salir con cambios (mes, pantalla, cerrar pestaña) */
function rutSalir(accion,destino){if(!RUT.sucio)return accion();
 rutHoja(`<h3>¿Guardar los cambios?</h3><div class="sub">Tienes cambios sin guardar en ${rutNombreMes(RUT.mes).toLowerCase()}${destino?'. Vas a salir a '+esc(destino):''}.</div><div class="pie" style="flex-wrap:wrap"><button class="btn" data-cerrar>Cancelar</button><button class="btn" id="sNo" style="color:var(--nx-rojo)">No guardar</button><button class="btn pri" id="sSi">Guardar</button></div>`);
 rutR('#sSi').onclick=async()=>{rutCerrar();if(await rutGuardar())accion()};
 rutR('#sNo').onclick=()=>{rutBorQuitar();rutAbrir(RUT.mes);rutCerrar();accion()}}
function rutGuard(v){if(view!=='rut'||v==='rut'||!RUT.sucio||!RUT.root)return false;rutSalir(()=>go(v),VIEWS[v]||v);return true}
addEventListener('beforeunload',e=>{if(typeof view!=='undefined'&&view==='rut'&&RUT.sucio){e.preventDefault();e.returnValue=''}});
const rutR=s=>RUT.root.querySelector(s),rutRR=s=>RUT.root.querySelectorAll(s);
function rutHoja(h){rutR('#hoja').innerHTML=h;rutR('#velo').classList.add('on');rutRR('[data-cerrar]').forEach(b=>b.onclick=rutCerrar)}
function rutCerrar(){rutR('#velo').classList.remove('on')}
function rutTema(){if(RUT.host)RUT.host.setAttribute('data-tema',document.documentElement.getAttribute('data-tema')==='oscuro'?'oscuro':'claro')}
try{new MutationObserver(rutTema).observe(document.documentElement,{attributes:true,attributeFilter:['data-tema']})}catch(e){}
const rutIc=(p,s)=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${s?` style="width:${s}px;height:${s}px"`:''}>${p}</svg>`;
const RUT_I={pdf:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',xls:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 12l5 5M14 12l-5 5"/>',save:'<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',q:'<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/>'};

/* ---------- vista ---------- */
function rutView(){
 const sub=esc(rutSubt());
 if(!Supa.on)return hd('rut','Rutas y gastos',sub,'')+'<div class="card">Rutas y gastos necesita la conexión con la nube.</div>';
 if(!RUT.mes)RUT.mes=rutKey(rutHoy());
 if(!RUT.loading&&(!RUT.loaded||(!RUT.sucio&&Date.now()-(RUT._t||0)>120000))){RUT._t=Date.now();rutLoad()}
 if(!RUT.x)rutAbrir(RUT.mes);
 Promise.resolve().then(rutMount);
 return hd('rut','Rutas y gastos',sub,'')+'<div id="rutHost"></div>'}
V.rut=()=>rutView();
function rutMount(){const ph=document.getElementById('rutHost');if(!ph)return;
 if(!RUT.host){RUT.host=document.createElement('div');RUT.host.className='rut-host';RUT.root=RUT.host.attachShadow({mode:'open'});
  RUT.root.innerHTML='<style>'+RUT_CSS+'</style><div id="w"></div><div class="velo" id="velo"><div class="hoja" id="hoja"></div></div>';
  rutR('#velo').onclick=e=>{if(e.target.id==='velo')rutCerrar()}}
 ph.replaceWith(RUT.host);rutTema();rutPinta();if(RUT.loaded)rutBorPreguntar()}
function rutPinta(){if(!RUT.root||!RUT.host.isConnected)return;focusSync();const w=rutR('#w'),sp=document.querySelector('main .ph p');if(sp&&view==='rut')sp.textContent=rutSubt();
 if(!RUT.loaded){w.innerHTML='<div class="card vacio">Cargando…</div>';return}
 const ver=rutVer();if(ver)return rutVerPinta(w,ver);
 w.innerHTML=(RUT.err?`<div class="err">${esc(RUT.err)}</div>`:'')+rutSup();rutEnlaza()}
function rutSup(){const x=RUT.x,st=rutStats(x),[y,m]=RUT.mes.split('-').map(Number),n=new Date(y,m,0).getDate(),ws=rutSemanas(RUT.mes),g=rutGastos();
 const pm=RUT_MESES[+rutMover(RUT.mes,-1).slice(5)-1];
 let h=`<div class="kpis cp">${rutKpis()}</div><div class="barra">${rutBarra()}</div>`;
 if(!x.filas.length)h+=`<div class="aviso az">Aún no hay programación para ${rutNombreMes(RUT.mes).toLowerCase()}.${RUT.rows[rutMover(RUT.mes,-1)]?` Toca <b>Copiar ${pm}</b> para partir de los mismos lugares, o`:''} agrega lugares abajo.</div>`;
 h+=`<div class="card"><h2>Programación del mes</h2><div class="ayuda"><span class="solo-pc">Elige el tipo y toca o arrastra los días. Los lugares funcionan como Excel: clic y escribe, doble clic o F2 para corregir, Enter baja; arrastra los puntitos para mover la fila. </span><span class="solo-cel">Toca un día para asignar lugar y tipo. </span>${g?'El monto se escribe por semana en los días hábiles o con ruta; el total se suma al escribir.':''}</div>
 <div class="brush solo-pc">${RUT_TIPOS.map(([k,t])=>`<button data-p="${k}" title="${t}" class="${RUT.pincel===k?'on':''}"><i style="background:var(--t-${k})"></i>${RUT_CORTO[k]}</button>`).join('')}<button data-p="borrar" class="goma ${RUT.pincel==='borrar'?'on':''}"><i></i>Borrar</button></div>
 <div class="solo-cel" style="margin-bottom:10px"><span class="seg"><button data-c="sem" class="${RUT.cel==='sem'?'on':''}">Por semana</button><button data-c="cal" class="${RUT.cel==='cal'?'on':''}">Calendario</button></span></div>
 <div class="${RUT.cel==='sem'?'solo-pc':''}">${rutTabla(x,y,m,n,ws,g)}</div>
 ${RUT.cel==='sem'?`<div class="solo-cel">${rutSemCel(x,y,m,ws,g)}</div>`:''}
 <div class="leyenda solo-cel">${RUT_TIPOS.map(([k,t])=>`<span><i style="background:var(--t-${k})"></i>${t}</span>`).join('')}<span>· Sábado y domingo en gris</span></div></div>`;
 return h+rutResumen(g)}
function rutKpis(){const x=RUT.x,st=rutStats(x),g=rutGastos();
 const prev=Object.keys(RUT.rows).filter(k=>k<RUT.mes&&+RUT.rows[k].total>0).sort().slice(-12),prom=prev.length?prev.reduce((a,k)=>a+(+RUT.rows[k].total||0),0)/prev.length:0;
 return`${g?`<div class="kpi"><span>Monto solicitado</span><b>${rutQ(st.monto)}</b></div>`:''}
 <div class="kpi"><span>Días en ruta</span><b>${st.dias}</b></div>
 <div class="kpi"><span>Lugares a visitar</span><b>${st.lug}</b></div>
 ${g?`<div class="kpi"><span>Promedio mes</span><b>${rutQ(prom)}</b></div>`:`<div class="kpi"><span>Filas</span><b>${x.filas.length}</b></div>`}`}
function rutBarra(){const x=RUT.x,g=rutGastos(),pm=RUT_MESES[+rutMover(RUT.mes,-1).slice(5)-1],sinReg=!me.region,regs=sinReg?[...new Set([...(db.regions||[]).map(r=>String(r.id)),...(db.users||[]).map(u=>u.region).filter(Boolean).map(String)])].sort((a,b)=>a-b):[];
 return`${RUT.sucio?'<span class="dot c-wr" style="margin-right:4px">Cambios sin guardar</span>':''}
 ${sinReg&&!x.id?`<select class="regsel" id="rReg" title="Tu región"><option value="">Región…</option>${regs.map(r=>`<option value="${esc(r)}" ${r===rutRegion()?'selected':''}>Región ${esc(r)}</option>`).join('')}</select>`:''}
 <span class="mes"><button id="mAnt" aria-label="Mes anterior" ${RUT.mes<=rutMin()?'disabled':''}>‹</button><b>${rutNombreMes(RUT.mes)}</b><button id="mSig" aria-label="Mes siguiente">›</button></span>
 ${!x.filas.length&&RUT.rows[rutMover(RUT.mes,-1)]?`<button class="btn sec" id="bCopiar">${rutIc(RUT_I.copy)}Copiar ${pm}</button>`:''}
 <button class="btn sec" id="bGas" title="${g?'Ocultar montos: solo la programación de rutas':'Volver a mostrar los montos'}">${rutIc(RUT_I.q)}${g?'Quitar gastos':'Mostrar gastos'}</button>
 <button class="btn sec" id="bPdf"><span class="i-pdf">${rutIc(RUT_I.pdf)}</span>PDF</button><button class="btn sec" id="bXls"><span class="i-xls">${rutIc(RUT_I.xls)}</span>Excel</button>
 ${RUT.sucio||RUT.busy?`<button class="btn sec" id="bDescartar" style="color:var(--nx-rojo)" ${RUT.busy?'disabled':''}>Descartar</button><button class="btn pri" id="bGuardar" ${RUT.busy?'disabled':''}>${rutIc(RUT_I.save)}${RUT.busy?'Guardando…':'Guardar'}</button>`:x.id&&((RUT.rows[RUT.mes]||{}).filas||[]).length?`<span class="dot c-ok" style="padding:0 6px">Guardado</span>`:''}`}
function rutTabla(x,y,m,n,ws,g){const hoy=rutHoy();let h=`<div class="xgw"><table class="xg cal" id="xg"><colgroup><col class="cl">${'<col>'.repeat(n)}<col class="co"></colgroup><thead>`;
 if(g){const vac=(a,b)=>{let z='';for(let d=a;d<=b;d++)z+='<td class="w0"></td>';return z};
  h+=`<tr class="monto"><th class="lug">Monto solicitado</th>${rutTramos(x,y,m,ws).map(w=>w.a==null?vac(w.ini,w.fin):vac(w.ini,w.a-1)+`<td class="w" colspan="${w.b-w.a+1}"><input inputmode="decimal" data-w="${w.ini}" value="${x.montos[w.ini]?Number(x.montos[w.ini]).toLocaleString('en-US'):''}" placeholder="—"></td>`+vac(w.b+1,w.fin)).join('')}<th class="tot" id="rTot">${rutQ(rutStats(x).monto)}</th></tr>`}
 const tp=g?' style="top:22px"':'';
 h+=`<tr><th class="lug"${tp}>Lugar o sucursal</th>`;
 for(let d=1;d<=n;d++){const dw=new Date(y,m-1,d).getDay(),hy=hoy.getFullYear()===y&&hoy.getMonth()===m-1&&hoy.getDate()===d;h+=`<th class="d ${dw%6===0?'fin':''} ${hy?'hoy':''}"${tp}><small>${RUT_DL[dw]}</small><span>${d}</span></th>`}
 h+=`<th class="obs"${tp}>Observaciones</th></tr></thead><tbody>`;
 x.filas.forEach((r,i)=>{h+=`<tr data-i="${i}"><td class="lug" data-mv="${i}" tabindex="0" title="${esc(r.l)}"><span class="grip" aria-hidden="true"></span>${esc(r.l)}<button class="x" data-del="${i}" title="Quitar">✕</button></td>`;
  for(let d=1;d<=n;d++){const dw=new Date(y,m-1,d).getDay(),t=r.d[d],a=r.d[d-1]===t,b=r.d[d+1]===t;
   h+=`<td class="d ${dw%6===0?'fin':''} ${t?'t':''} ${t&&!a?'ini':''} ${t&&!b?'fin2':''}" data-r="${i}" data-d="${d}" ${t?`style="--c:var(--t-${t})" title="${RUT_TN[t]}"`:''}></td>`}
  h+=`<td class="obs"><input data-obs="${i}" value="${esc(r.obs)}" placeholder="—" maxlength="200"></td></tr>`});
 h+=`<tr class="nueva"><td class="lug"><input id="filaNueva" list="dlSuc" placeholder="＋ Agregar sucursal" autocomplete="off" maxlength="80"></td>`;for(let d=1;d<=n;d++){const dw=new Date(y,m-1,d).getDay();h+=`<td class="d0 ${dw%6===0?'fin':''}"></td>`}h+=`<td class="obs"></td></tr>`;
 h+=`<datalist id="dlSuc">${rutSucs().filter(z=>!x.filas.some(r=>r.l===z)).map(z=>`<option value="${esc(z)}">`).join('')}</datalist>`;
 return h+`</tbody></table></div>`}
function rutSemCel(x,y,m,ws,g){const tr=rutTramos(x,y,m,ws);return ws.map((w,j)=>{let h=`<div class="sem"><div class="sh"><b>Semana ${j+1}</b><span class="c-gr">${w.ini}–${w.fin} ${RUT_MESES[m-1].slice(0,3)}</span>
 ${g&&tr[j].a!=null?`<label>Q<input inputmode="decimal" data-w="${w.ini}" value="${x.montos[w.ini]?Number(x.montos[w.ini]).toLocaleString('en-US'):''}" placeholder="0"></label>`:''}</div>`;
 for(let d=w.ini;d<=w.fin;d++){const dw=new Date(y,m-1,d).getDay(),it=x.filas.filter(r=>r.d[d]).map(r=>`<span class="tg" style="--c:var(--t-${r.d[d]})"><i></i>${esc(r.l)}${r.d[d]!=='act'?' · '+RUT_TN[r.d[d]]:''}</span>`).join('');
  if(dw%6===0&&!it)continue;
  h+=`<div class="dia ${dw%6===0?'fin':''}" data-dia="${d}"><span class="n"><b>${d}</b>${RUT_DN[dw].slice(0,3)}</span><span class="l">${it||'<span class="vac">Sin ruta</span>'}</span><span class="ch">›</span></div>`}
 return h+'</div>'}).join('')+`<button class="btn" id="addLug2" style="width:100%;justify-content:center;min-height:44px">＋ Agregar lugar</button>`}
function rutResumen(g,R=RUT.rows,txt='Tus programaciones guardadas. Toca un mes para abrirlo.'){const ks=[];let k=rutMin();while(k<=rutMax()){ks.push(k);k=rutMover(k,1)}ks.reverse();
 let t={d:0,m:0},h=`<div class="card"><h2>Resumen por mes</h2><div class="ayuda">${txt}</div><div class="xgw"><table class="xg"><thead><tr><th>Mes</th><th class="num">Días en ruta</th><th class="num">Lugares</th>${g?'<th class="num">Monto solicitado</th><th class="num">Por día en ruta</th>':''}<th>Estado</th></tr></thead><tbody>`;
 for(const k of ks){const r=R[k],s=r?rutStats(r):null,v=!s||(!s.dias&&!s.monto&&!(r.filas||[]).length);if(s){t.d+=s.dias;t.m+=s.monto}
  h+=`<tr data-mes="${k}" style="cursor:pointer${k===RUT.mes?';background:var(--azul-suave)':''}"><td>${rutNombreMes(k)}</td><td class="num">${v?'—':s.dias}</td><td class="num">${v?'—':s.lug}</td>${g?`<td class="num">${v?'—':rutQ(s.monto)}</td><td class="num">${s&&s.dias?rutQ(s.monto/s.dias):'—'}</td>`:''}<td>${v?'<span class="dot c-gr">Sin programación</span>':'<span class="dot c-ok">Programada</span>'}</td></tr>`}
 return h+`</tbody><tfoot><tr><td>Total ${ks.length} meses</td><td class="num">${t.d}</td><td></td>${g?`<td class="num">${rutQ(t.m)}</td><td class="num">${t.d?rutQ(t.m/t.d):''}</td>`:''}<td></td></tr></tfoot></table></div></div>`}

/* ---------- eventos ---------- */
const RUT_ARR={on:false,ult:null},RUT_MV={from:-1,to:-1,tr:null};
function rutEnlaza(){const x=RUT.x,ir2=k=>{if(k>rutMax())return toast('Solo se programa hasta el mes siguiente');if(k<rutMin())return;rutSalir(()=>{rutAbrir(k);rutPinta()},rutNombreMes(k).toLowerCase())};
 rutBarraEv();
 rutRR('[data-mes]').forEach(r=>r.onclick=()=>{if(r.dataset.mes!==RUT.mes)ir2(r.dataset.mes)});
 rutRR('[data-p]').forEach(b=>b.onclick=()=>{RUT.pincel=b.dataset.p;rutRR('[data-p]').forEach(z=>z.classList.toggle('on',z===b))});
 rutRR('[data-c]').forEach(b=>b.onclick=()=>{RUT.cel=b.dataset.c;rutPinta()});
 /* v684 · monto en tiempo real (como el arqueo): suma al escribir, sin Enter */
 rutRR('input[data-w]').forEach(i=>{i.oninput=()=>{const v=Math.round((parseFloat(i.value.replace(/[^\d.]/g,''))||0)*100)/100,k=i.dataset.w,ant=x.montos[k]||0;if(v>0)x.montos[k]=Math.min(v,1000000);else delete x.montos[k];if((x.montos[k]||0)!==ant){rutCambio();rutRR(`input[data-w="${k}"]`).forEach(o=>{if(o!==i)o.value=i.value});rutVivo()}};
  i.onblur=()=>{const v=x.montos[i.dataset.w];i.value=v?Number(v).toLocaleString('en-US'):''};
  i.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();i.blur()}}});
 rutRR('input[data-obs]').forEach(i=>i.onchange=()=>{rutCambio();x.filas[i.dataset.obs].obs=i.value.slice(0,200);rutPinta()});
 rutRR('[data-del]').forEach(b=>b.onclick=e=>{e.stopPropagation();rutQuitar(+b.dataset.del)});
 const fn=rutR('#filaNueva');if(fn){const add=()=>{const v=fn.value.trim().slice(0,80);if(!v)return;rutCambio();x.filas.push({l:v,d:{},obs:''});rutPinta();const n2=rutR('#filaNueva');if(n2)n2.focus({preventScroll:true})};fn.addEventListener('change',add);fn.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();fn.blur()}})}
 const al=rutR('#addLug2');if(al)al.onclick=()=>rutHojaLugar();
 rutRR('.dia[data-dia]').forEach(e=>e.onclick=()=>rutHojaDia(+e.dataset.dia));
 const t=rutR('#xg');if(!t)return;rutFilas(t,x);
 const ap=(c,first)=>{const r=x.filas[c.dataset.r];if(!r)return;const d=c.dataset.d,p=RUT.pincel;
  if(p==='borrar'||(first&&r.d[d]===p))delete r.d[d];else r.d[d]=p;const tt=r.d[d];c.classList.remove('t','ini','fin2');if(tt){c.classList.add('t','ini','fin2');c.style.setProperty('--c',`var(--t-${tt})`)}};
 t.addEventListener('pointerdown',e=>{if(e.button!==0)return;const c=e.target.closest('td.d');if(!c)return;RUT_ARR.on=true;RUT_ARR.ult=c;ap(c,true);e.preventDefault()});
 t.addEventListener('pointerover',e=>{if(!RUT_ARR.on)return;if(!(e.buttons&1)){rutFinArr();return}const c=e.target.closest('td.d');if(c&&c!==RUT_ARR.ult&&c.dataset.r===RUT_ARR.ult.dataset.r){RUT_ARR.ult=c;ap(c,false)}})}
function rutBarraEv(){const ir2=k=>{if(k>rutMax())return toast('Solo se programa hasta el mes siguiente');if(k<rutMin())return;rutSalir(()=>{rutAbrir(k);rutPinta()},rutNombreMes(k).toLowerCase())};
 rutR('#mAnt').onclick=()=>ir2(rutMover(RUT.mes,-1));rutR('#mSig').onclick=()=>ir2(rutMover(RUT.mes,1));
 const rg=rutR('#rReg');if(rg)rg.onchange=()=>{try{localStorage.setItem('nx_rut_reg_'+me.id,rg.value)}catch(e){}RUT.x.region=rg.value||null;render()};
 const bd=rutR('#bDescartar');if(bd)bd.onclick=()=>{rutDescartar();toast('Cambios descartados')};
 const bg=rutR('#bGuardar');if(bg)bg.onclick=()=>rutGuardar();
 const bc=rutR('#bCopiar');if(bc)bc.onclick=()=>{const p=RUT.rows[rutMover(RUT.mes,-1)];if(!p)return;rutCambio();RUT.x.filas=(p.filas||[]).map(r=>({l:r.l,d:{},obs:''}));rutPinta();toast('Lugares copiados: marca los días')};
 rutR('#bXls').onclick=rutExcel;rutR('#bPdf').onclick=rutPdf;
 rutR('#bGas').onclick=()=>{const g=rutGastos();try{localStorage.setItem('nx_rut_gastos_'+me.id,g?'0':'1')}catch(e){}render();toast(g?'Montos ocultos: solo la programación de rutas':'Montos visibles')}}
/* refresca total, tarjetas y barra sin redibujar la tabla (no se pierde el cursor) */
function rutVivo(){const t=rutR('#rTot');if(t)t.textContent=rutQ(rutStats(RUT.x).monto);const k=rutR('.kpis');if(k)k.innerHTML=rutKpis();const b=rutR('.barra');if(b){b.innerHTML=rutBarra();rutBarraEv()}}
const rutFinArr=()=>{if(RUT_ARR.on){RUT_ARR.on=false;rutCambio();rutPinta()}};
addEventListener('pointerup',rutFinArr);addEventListener('pointercancel',rutFinArr);addEventListener('blur',rutFinArr);
function rutQuitar(i,foco){const x=RUT.x,r=x.filas[i];if(!r)return;rutHoja(`<h3>¿Quitar ${esc(r.l)}?</h3><div class="sub">Se quita la fila y sus días marcados de este mes.</div><div class="pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn" id="okQ" style="background:#ffebee;color:#d70015">Quitar</button></div>`);
 rutR('#okQ').onclick=()=>{rutCambio();x.filas.splice(i,1);rutCerrar();if(foco){RUT.sel.i=i;RUT.sel.foco=true}rutPinta()}}
function rutEditar(c,x,ini){const i=+c.dataset.mv,r=x.filas[i];if(!r||c.querySelector('input'))return;
 c.innerHTML=`<input class="edLug" list="dlSuc" maxlength="80" value="${esc(ini==null?r.l:ini)}">`;const inp=c.querySelector('input');inp.focus();if(ini==null)inp.select();else inp.setSelectionRange(inp.value.length,inp.value.length);let hecho=false;
 const fin=(ok,sig)=>{if(hecho)return;hecho=true;const v=inp.value.trim().slice(0,80);if(ok&&v&&v!==r.l){rutCambio();r.l=v}RUT.sel.i=sig?i+1:i;RUT.sel.foco=true;rutPinta()};
 inp.addEventListener('keydown',ev=>{ev.stopPropagation();if(ev.key==='Enter'||ev.key==='Tab'){ev.preventDefault();fin(true,true)}else if(ev.key==='Escape'){ev.preventDefault();fin(false,false)}});
 inp.addEventListener('blur',()=>{if(!hecho){hecho=true;const v=inp.value.trim().slice(0,80);if(v&&v!==r.l){rutCambio();r.l=v}rutPinta()}});
 ['pointerdown','pointerup','click','dblclick'].forEach(k=>inp.addEventListener(k,ev=>ev.stopPropagation()))}
function rutFilas(t,x){t.querySelectorAll('td[data-mv]').forEach(c=>{const g=c.querySelector('.grip');if(!g)return;
 g.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();const tr=c.parentElement;RUT_MV.from=RUT_MV.to=+c.dataset.mv;RUT_MV.tr=tr;tr.classList.add('mov');RUT.host.classList.add('moviendo');try{g.setPointerCapture(e.pointerId)}catch(_){}});
 g.addEventListener('pointermove',e=>{if(!RUT_MV.tr)return;const el=RUT.root.elementFromPoint(e.clientX,e.clientY),tr=el&&el.closest('#xg tbody tr[data-i]');t.querySelectorAll('tr.ins-a,tr.ins-b').forEach(z=>z.classList.remove('ins-a','ins-b'));if(!tr)return;
  const i=+tr.dataset.i,bb=tr.getBoundingClientRect(),abajo=e.clientY>bb.top+bb.height/2;let to=abajo?i+1:i;if(to>RUT_MV.from)to--;RUT_MV.to=to;if(to!==RUT_MV.from)tr.classList.add(abajo?'ins-b':'ins-a')});
 const fin=()=>{if(!RUT_MV.tr)return;const{from,to}=RUT_MV;RUT_MV.tr=null;RUT.host.classList.remove('moviendo');if(to!==from&&to>=0){rutCambio();const[r]=x.filas.splice(from,1);x.filas.splice(to,0,r);RUT.sel.i=to;rutPinta()}else{t.querySelectorAll('tr.mov,tr.ins-a,tr.ins-b').forEach(z=>z.classList.remove('mov','ins-a','ins-b'))}};
 g.addEventListener('pointerup',fin);g.addEventListener('pointercancel',fin);g.addEventListener('lostpointercapture',fin)});
 /* tipo Excel: seleccionar, escribir, doble clic/F2, Enter, flechas, Supr */
 const celda=i=>i>=x.filas.length?t.querySelector('#filaNueva'):t.querySelector(`td[data-mv="${i}"]`);
 const ir=i=>{i=Math.max(0,Math.min(i,x.filas.length));RUT.sel.i=i;t.querySelectorAll('td.lug.sel').forEach(z=>z.classList.remove('sel'));const c=celda(i);if(!c)return;if(c.tagName==='TD')c.classList.add('sel');c.focus({preventScroll:false})};
 t.querySelectorAll('td[data-mv]').forEach(c=>{const i=+c.dataset.mv;
  c.addEventListener('click',e=>{if(e.target.closest('.x,.grip,input'))return;ir(i)});
  c.addEventListener('dblclick',e=>{if(e.target.closest('.x,.grip,input'))return;rutEditar(c,x,null)});
  c.addEventListener('keydown',e=>{if(c.querySelector('input'))return;
   if(e.key==='ArrowDown'||e.key==='Enter'){e.preventDefault();ir(i+1)}else if(e.key==='ArrowUp'){e.preventDefault();ir(i-1)}
   else if(e.key==='F2'){e.preventDefault();rutEditar(c,x,null)}
   else if(e.key==='Delete'){e.preventDefault();rutQuitar(i,true)}
   else if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();rutEditar(c,x,e.key)}})});
 const fn=t.querySelector('#filaNueva');if(fn)fn.addEventListener('keydown',e=>{if(e.key==='ArrowUp'&&!fn.value){e.preventDefault();ir(x.filas.length-1)}});
 if(RUT.sel.i!=null&&RUT.sel.foco){RUT.sel.foco=false;ir(RUT.sel.i)}}
function rutHojaLugar(){const x=RUT.x,ya=new Set(x.filas.map(r=>r.l)),S=rutSucs();
 rutHoja(`<h3>Agregar lugar</h3><div class="sub">Sucursales de tu región, o escribe otro lugar (oficina central, comité…)</div>${S.length?`<div class="lbl">Sucursales</div><div class="chips">${S.map(s=>`<button data-s="${esc(s)}" ${ya.has(s)?'disabled style="opacity:.45"':''}>${esc(s)}</button>`).join('')}</div>`:''}<div class="lbl">Otro lugar</div><input class="campo" id="otro" maxlength="80" placeholder="Ej. Guatemala, Comité en zona 11"><div class="pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn pri" id="okL">Agregar</button></div>`);
 rutRR('[data-s]').forEach(b=>b.onclick=()=>b.classList.toggle('on'));
 rutR('#okL').onclick=()=>{const sel=[...rutRR('[data-s].on')].map(b=>b.dataset.s),o=rutR('#otro').value.trim().slice(0,80);if(o)sel.push(o);if(!sel.length)return rutCerrar();rutCambio();sel.forEach(l=>x.filas.push({l,d:{},obs:''}));rutCerrar();rutPinta()}}
function rutHojaDia(d){const x=RUT.x,[y,m]=RUT.mes.split('-').map(Number),dw=new Date(y,m-1,d).getDay();let tipo=(x.filas.find(r=>r.d[d])||{d:{}}).d[d]||'act';
 const ls=x.filas.map(r=>r.l);
 rutHoja(`<h3>${rutCap(RUT_DN[dw])} ${d} de ${RUT_MESES[m-1]}</h3><div class="sub">Marca a dónde vas ese día y qué tipo de día es</div>
 <div class="lbl">Tipo</div><div class="chips">${RUT_TIPOS.map(([k,t])=>`<button data-tp="${k}" class="${k===tipo?'on':''}"><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--t-${k});margin-right:6px"></i>${t}</button>`).join('')}</div>
 <div class="lbl">Lugares</div><div class="chips">${ls.map((l,i)=>`<button data-l="${i}" class="${x.filas[i].d[d]?'on':''}">${esc(l)}</button>`).join('')}<button id="masL" style="color:var(--nx-azul);font-weight:600">＋ Otro</button></div>
 <div class="pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn pri" id="okD">Listo</button></div>`);
 rutRR('[data-tp]').forEach(b=>b.onclick=()=>{tipo=b.dataset.tp;rutRR('[data-tp]').forEach(z=>z.classList.toggle('on',z===b))});
 rutRR('[data-l]').forEach(b=>b.onclick=()=>b.classList.toggle('on'));
 rutR('#masL').onclick=()=>{rutCerrar();rutHojaLugar()};
 rutR('#okD').onclick=()=>{rutCambio();const on=new Set([...rutRR('[data-l].on')].map(b=>+b.dataset.l));x.filas.forEach((r,i)=>{if(on.has(i))r.d[d]=tipo;else delete r.d[d]});rutCerrar();rutPinta()}}

/* ---------- PDF y Excel (carta horizontal, una hoja, nombre «MMAA RUTAS MES R#») ---------- */
const rutArch=()=>{const[y,m]=RUT.mes.split('-');return m+y.slice(2)+' RUTAS '+RUT_MESES[+m-1].toUpperCase()+(rutRegion()?' R'+rutRegion():'')};
const rutDepto=()=>'OPERACIONES'+(rutRegion()?' '+rutRegion():'');
function rutExcel(){const x=RUT.x,[y,m]=RUT.mes.split('-').map(Number),n=new Date(y,m,0).getDate(),ws=rutSemanas(RUT.mes),g=rutGastos(),L=n+2;
 const xe2=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const col=i=>{let s='';i++;while(i>0){const r=(i-1)%26;s=String.fromCharCode(65+r)+s;i=Math.floor((i-1)/26)}return s};
 const TF={act:4,vac:5,asu:6,res:7,liq:8,pre:9};const rows=[],merges=[];let rn=0;
 const row=(cells,ht)=>{rn++;rows.push(`<row r="${rn}"${ht?` ht="${ht}" customHeight="1"`:''}>${cells.map(([c,v,s])=>{const ref=col(c)+rn;if(v==null||v==='')return`<c r="${ref}" s="${s||0}"/>`;if(typeof v==='number')return`<c r="${ref}" s="${s||0}"><v>${v}</v></c>`;return`<c r="${ref}" s="${s||0}" t="inlineStr"><is><t xml:space="preserve">${xe2(v)}</t></is></c>`}).join('')}</row>`);return rn};
 const span=(r,a,b)=>{if(b>a)merges.push(col(a)+r+':'+col(b)+r)};
 let r=row([[0,'PROGRAMACIÓN DEPARTAMENTO:',1],[2,rutDepto(),2]]);span(r,2,12);
 r=row([[0,'MES:',1],[2,rutNombreMes(RUT.mes).toUpperCase(),2]]);span(r,2,12);
 r=row([[0,'SUPERVISOR:',1],[2,String(me.name||'').toUpperCase(),2]]);span(r,2,12);
 row([]);
 for(const h of [0,1]){const ley=h?[]:[[0,'ASIGNACIÓN',1]],ts=RUT_TIPOS.slice(h*3,h*3+3);ts.forEach(([k,t],j)=>{ley.push([1+j*10,'',TF[k]],[2+j*10,t,0])});r=row(ley);ts.forEach((_,j)=>span(r,2+j*10,10+j*10))}
 row([]);
 r=row([[0,'FECHAS DE RUTA',10],...Array.from({length:L-1},(_,i)=>[i+1,'',10])]);span(r,0,L-1);
 if(g){const tr=rutTramos(x,y,m,ws),c=[[0,'MONTO ACREDITACIÓN SOLICITADO',11]];tr.forEach(w=>{for(let d=w.ini;d<=w.fin;d++)c.push([d,d===w.a?(x.montos[w.ini]?+x.montos[w.ini]:''):'',w.a!=null&&d>=w.a&&d<=w.b?13:3])});c.push([L-1,rutStats(x).monto,14]);r=row(c,18);tr.forEach(w=>{if(w.a!=null)span(r,w.a,w.b)})}
 row([[0,'',3],...Array.from({length:n},(_,i)=>{const dw=new Date(y,m-1,i+1).getDay();return[i+1,RUT_DL[dw],dw%6===0?12:15]}),[L-1,'',3]]);
 row([[0,'LUGARES DE VISITA O SUCURSAL',10],...Array.from({length:n},(_,i)=>[i+1,i+1,10]),[L-1,'OBSERVACIONES',10]]);
 for(const f of x.filas)row([[0,f.l.toUpperCase(),3],...Array.from({length:n},(_,i)=>[i+1,'',f.d[i+1]?TF[f.d[i+1]]:3]),[L-1,f.obs||'',3]]);
 const sheet=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="32" customWidth="1"/><col min="2" max="${n+1}" width="3.6" customWidth="1"/><col min="${n+2}" max="${n+2}" width="24" customWidth="1"/></cols><sheetData>${rows.join('')}</sheetData>${merges.length?`<mergeCells count="${merges.length}">${merges.map(z=>`<mergeCell ref="${z}"/>`).join('')}</mergeCells>`:''}<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="1" orientation="landscape" fitToWidth="1" fitToHeight="1"/></worksheet>`;
 const fill=c=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`,B='<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom><diagonal/></border>';
 const xf=(f,fi,b,al,nf)=>`<xf numFmtId="${nf||0}" fontId="${f}" fillId="${fi}" borderId="${b}" xfId="0"${f?' applyFont="1"':''}${fi?' applyFill="1"':''}${b?' applyBorder="1"':''}${nf?' applyNumberFormat="1"':''}${al?` applyAlignment="1"><alignment ${al}/></xf>`:'/>'}`;
 const C='horizontal="center" vertical="center"';
 const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;Q&quot;#,##0.00"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><name val="Calibri"/><u/></font></fonts>
<fills count="11"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${['00B050','92D050','00B0F0','262626','D9F2D0','7030A0','BDD7EE','FFFF00','E7E6E6'].map(fill).join('')}</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${B}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="16">${[xf(0,0,0),xf(1,0,0),xf(2,0,0),xf(0,0,1,'vertical="center"'),xf(0,2,1),xf(0,3,1),xf(0,4,1),xf(0,5,1),xf(0,6,1),xf(0,7,1),xf(1,8,1,C+' wrapText="1"'),xf(1,0,1,'vertical="center" wrapText="1"'),xf(0,0,1,C),xf(1,0,1,C,164),xf(1,10,1,C,164),xf(0,9,1,C)].join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
 const enc=new TextEncoder(),X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',f=(name,txt)=>({name,data:enc.encode(txt)});
 const blob=zipBlob([f('[Content_Types].xml',X+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
  f('_rels/.rels',X+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
  f('xl/workbook.xml',X+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="'+xe2(RUT_MESES[m-1].toUpperCase()+' '+y)+'" sheetId="1" r:id="rId1"/></sheets></workbook>'),
  f('xl/_rels/workbook.xml.rels',X+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
  f('xl/styles.xml',styles),f('xl/worksheets/sheet1.xml',sheet)]);
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([blob],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));a.download=rutArch()+'.xlsx';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},800);toast('Excel carta horizontal, una hoja al imprimir')}
const RUT_PCSS=`#rutPdf{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2100;display:none;flex-direction:column}#rutPdf.on{display:flex}
#rutPdf .pbar{display:flex;align-items:center;gap:10px;padding:10px 16px;background:#fff;color:#1d1d1f;border-bottom:1px solid #d2d2d7;flex-wrap:wrap;font:15px InterVariable,Inter,system-ui,sans-serif}
#rutPdf .pbar button{border:0;border-radius:999px;padding:9px 16px;font-weight:600;font-size:14px;cursor:pointer;background:#f2f2f7;color:#1d1d1f}#rutPdf .pbar button.pri{background:#0071e3;color:#fff}
#rutPdf .pscroll{flex:1;overflow:auto;padding:20px}
#rutPdf .hojapdf{background:#fff;color:#000;width:1056px;min-height:816px;margin:0 auto;padding:34px 36px;font-family:Calibri,Carlito,InterVariable,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.35)}
#rutPdf .pk{font-size:11px;font-weight:700;margin-bottom:3px}#rutPdf .pk span{font-weight:400;border-bottom:1px solid #000;padding:0 18px 0 6px}
#rutPdf .pley{display:flex;gap:14px;flex-wrap:wrap;font-size:9.5px;align-items:center;margin:8px 0 10px}#rutPdf .pley i{display:inline-block;width:22px;height:9px;margin-right:4px;vertical-align:-1px;border:1px solid #999}
#rutPdf .ptit{background:#bdd7ee;text-align:center;font-weight:700;font-size:11px;padding:3px;border:1px solid #000;border-bottom:0}
#rutPdf table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:8.5px;color:#000}
#rutPdf td{border:1px solid #000!important;height:15px!important;padding:0 2px!important;overflow:hidden;white-space:nowrap;font-size:8.5px!important;line-height:1.1!important;text-align:left;vertical-align:middle;background-clip:padding-box}
#rutPdf td.pd{text-align:center;font-weight:700}#rutPdf .pa{background:#bdd7ee}#rutPdf td.pm{text-align:center;font-weight:700;font-size:9px!important}
@media print{@page{size:letter landscape;margin:8mm}body.rut-imp{background:#fff!important}body.rut-imp>*:not(#rutPdf){display:none!important}body.rut-imp #rutPdf{position:static!important;background:none!important;display:block!important}body.rut-imp #rutPdf .pbar{display:none!important}body.rut-imp #rutPdf .pscroll{padding:0;overflow:visible}body.rut-imp #rutPdf .hojapdf{box-shadow:none;width:auto;padding:0;min-height:0}
 body.rut-imp #rutPdf td{-webkit-print-color-adjust:exact;print-color-adjust:exact}body.rut-imp #rutPdf .pley i,body.rut-imp #rutPdf .ptit{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
@media screen and (max-width:760px){#rutPdf{background:#f5f5f7}#rutPdf .pscroll{padding:10px}#rutPdf .hojapdf{zoom:.36}}`;
function rutPdf(){const x=RUT.x,[y,m]=RUT.mes.split('-').map(Number),n=new Date(y,m,0).getDate(),ws=rutSemanas(RUT.mes),st=rutStats(x),g=rutGastos(),C=k=>'#'+RUT_XC[k];
 if(!document.getElementById('rutPcss')){const s=document.createElement('style');s.id='rutPcss';s.textContent=RUT_PCSS;document.head.appendChild(s)}
 let o=document.getElementById('rutPdf');if(!o){o=document.createElement('div');o.id='rutPdf';document.body.appendChild(o)}
 const t=`<table><colgroup><col style="width:165px">${'<col>'.repeat(n)}<col style="width:90px"></colgroup>${g?`<tr><td><b>Monto acreditación solicitado</b></td>${rutTramos(x,y,m,ws).map(w=>{const v=(a,b)=>'<td></td>'.repeat(Math.max(0,b-a+1));return w.a==null?v(w.ini,w.fin):v(w.ini,w.a-1)+`<td colspan="${w.b-w.a+1}" class="pm">${x.montos[w.ini]?rutQ(x.montos[w.ini]):''}</td>`+v(w.b+1,w.fin)}).join('')}<td class="pm" style="background:#e7e6e6">${rutQ(st.monto)}</td></tr>`:''}
 <tr><td></td>${Array.from({length:n},(_,i)=>{const dw=new Date(y,m-1,i+1).getDay();return`<td class="pd" style="background:${dw%6===0?'#fff':'#ffff00'}">${RUT_DL[dw]}</td>`}).join('')}<td class="pd"></td></tr>
 <tr><td class="pa"><b>Lugares de visita o sucursal</b></td>${Array.from({length:n},(_,i)=>`<td class="pd pa">${i+1}</td>`).join('')}<td class="pd pa">Observaciones</td></tr>
 ${x.filas.map(r=>`<tr><td>${esc(r.l.toUpperCase())}</td>${Array.from({length:n},(_,i)=>`<td ${r.d[i+1]?`style="background:${C(r.d[i+1])}"`:''}></td>`).join('')}<td>${esc(r.obs)}</td></tr>`).join('')}</table>`;
 o.innerHTML=`<div class="pbar"><b>${esc(rutArch())}.pdf</b><span style="margin-left:auto;display:flex;gap:8px"><button class="pri" id="rpDesc">Descargar PDF</button><button id="rpImp">Imprimir</button><button id="rpCer">Cerrar</button></span></div>
 <div class="pscroll"><div class="hojapdf"><div class="pk">PROGRAMACIÓN DEPARTAMENTO: <span>${esc(rutDepto())}</span></div><div class="pk">MES: <span>${esc(rutNombreMes(RUT.mes).toUpperCase())}</span></div><div class="pk">SUPERVISOR: <span>${esc(String(me.name||'').toUpperCase())}${rutRegion()?' · REGIÓN '+esc(rutRegion()):''}</span></div>
 <div class="pley"><b>ASIGNACIÓN</b>${RUT_TIPOS.map(([k,tt])=>`<span><i style="background:${C(k)}"></i>${tt}</span>`).join('')}</div>
 <div class="ptit">FECHAS DE RUTA</div>${t}</div></div>`;
 o.classList.add('on');const cer=()=>{o.classList.remove('on');document.body.classList.remove('rut-imp')};document.getElementById('rpCer').onclick=cer;
 document.getElementById('rpDesc').onclick=rutPdfBajar;document.getElementById('rpImp').onclick=rutImprimir}
/* v709 · PDF real (vectorial, carta horizontal, una página) que se descarga directo sin abrir el panel de impresoras */
const RUT_HW=[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
 RUT_HB=[278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
function rutPdfDoc(){const x=RUT.x,[y,m]=RUT.mes.split('-').map(Number),n=new Date(y,m,0).getDate(),ws=rutSemanas(RUT.mes),st=rutStats(x),g=rutGastos();
 const PW=792,PH=612,M=24,W=PW-2*M,o=[];let s='';
 const lat=t=>String(t==null?'':t).normalize('NFC').replace(/…/g,'\x85').replace(/[^\x20-\xff]/g,c=>{const b=c.normalize('NFD')[0];return b&&b.charCodeAt(0)<256?b:'?'});
 const anc=(t,b,sz)=>{let w=0;for(const c of lat(t)){const k=(c.normalize('NFD')[0]||c).charCodeAt(0);w+=k===133?1000:(b?RUT_HB:RUT_HW)[k>=32&&k<=126?k-32:16]||556}return w*sz/1000};
 const pe=t=>lat(t).replace(/[\\()]/g,'\\$&').replace(/[\x80-\xff]/g,c=>'\\'+c.charCodeAt(0).toString(8).padStart(3,'0'));
 const rgb=h=>[0,2,4].map(i=>(parseInt(h.substr(i,2),16)/255).toFixed(3)).join(' ');
 const Y=v=>(PH-v).toFixed(2),f2=v=>v.toFixed(2);
 const rect=(x0,y0,w,h,fill,borde)=>{if(fill)o.push(`${rgb(fill)} rg ${f2(x0)} ${Y(y0+h)} ${f2(w)} ${f2(h)} re f`);if(borde!==false)o.push(`0 0 0 RG 0.5 w ${f2(x0)} ${Y(y0+h)} ${f2(w)} ${f2(h)} re S`)};
 const corta=(t,b,sz,w)=>{t=lat(t);if(anc(t,b,sz)<=w)return t;while(t&&anc(t+'…',b,sz)>w)t=t.slice(0,-1);return t+'…'};
 const txt=(t,x0,yb,b,sz,col)=>{if(t==null||t==='')return;o.push(`${col?rgb(col):'0 0 0'} rg BT /${b?'F2':'F1'} ${sz} Tf ${f2(x0)} ${Y(yb)} Td (${pe(t)}) Tj ET`)};
 const celda=(t,x0,y0,w,h,{fill,b,sz,al,col}={})=>{rect(x0,y0,w,h,fill);if(t==null||t==='')return;const tt=corta(t,b,sz,w-3),tw=anc(tt,b,sz);txt(tt,al==='c'?x0+(w-tw)/2:x0+1.5,y0+h/2+sz*.36,b,sz,col)};
 /* encabezado */
 const enc=(lb,v,yb)=>{txt(lb,M,yb,1,8.5);const x1=M+anc(lb,1,8.5)+4,vw=Math.max(anc(v,0,8.5)+24,120);txt(v,x1+4,yb,0,8.5);o.push(`0 0 0 RG 0.6 w ${f2(x1)} ${Y(yb+1.6)} m ${f2(x1+vw)} ${Y(yb+1.6)} l S`)};
 enc('PROGRAMACIÓN DEPARTAMENTO:',rutDepto(),M+9);enc('MES:',rutNombreMes(RUT.mes).toUpperCase(),M+21);
 enc('SUPERVISOR:',String(me.name||'').toUpperCase()+(rutRegion()?' · REGIÓN '+rutRegion():''),M+33);
 let lx=M,ly=M+48;txt('ASIGNACIÓN',lx,ly,1,7.5);lx+=anc('ASIGNACIÓN',1,7.5)+10;
 for(const[k,tt]of RUT_TIPOS){rect(lx,ly-6.5,18,7,RUT_XC[k]);lx+=22;txt(tt,lx,ly,0,7.5);lx+=anc(tt,0,7.5)+12}
 /* tabla */
 const filas=x.filas||[],nr=filas.length+(g?3:2),top=M+60,hd=Math.min(12,(PH-M-top-12)/nr),sz=Math.max(4,Math.min(6.8,hd*.6));
 const c0=128,cL=74,cd=(W-c0-cL)/n,cx=d=>M+c0+(d-1)*cd;
 celda('FECHAS DE RUTA',M,top,W,12,{fill:'BDD7EE',b:1,sz:7.5,al:'c'});let ry=top+12;
 if(g){celda('MONTO ACREDITACIÓN SOLICITADO',M,ry,c0,hd,{b:1,sz});
  for(const w of rutTramos(x,y,m,ws)){for(let d=w.ini;d<=w.fin;d++)if(w.a==null||d<w.a||d>w.b)rect(cx(d),ry,cd,hd);
   if(w.a!=null)celda(x.montos[w.ini]?rutQ(x.montos[w.ini]):'',cx(w.a),ry,cd*(w.b-w.a+1),hd,{b:1,sz,al:'c'})}
  celda(rutQ(st.monto),M+c0+n*cd,ry,cL,hd,{fill:'E7E6E6',b:1,sz,al:'c'});ry+=hd}
 rect(M,ry,c0,hd);for(let d=1;d<=n;d++){const dw=new Date(y,m-1,d).getDay();celda(RUT_DL[dw],cx(d),ry,cd,hd,{fill:dw%6===0?null:'FFFF00',b:1,sz,al:'c'})}rect(M+c0+n*cd,ry,cL,hd);ry+=hd;
 celda('LUGARES DE VISITA O SUCURSAL',M,ry,c0,hd,{fill:'BDD7EE',b:1,sz});for(let d=1;d<=n;d++)celda(d,cx(d),ry,cd,hd,{fill:'BDD7EE',b:1,sz,al:'c'});celda('OBSERVACIONES',M+c0+n*cd,ry,cL,hd,{fill:'BDD7EE',b:1,sz,al:'c'});ry+=hd;
 for(const r of filas){celda(String(r.l||'').toUpperCase(),M,ry,c0,hd,{sz});for(let d=1;d<=n;d++)rect(cx(d),ry,cd,hd,r.d&&r.d[d]?RUT_XC[r.d[d]]:null);celda(r.obs||'',M+c0+n*cd,ry,cL,hd,{sz});ry+=hd}
 s=o.join('\n');
 const ob=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
  `<< /Length ${s.length} >>\nstream\n${s}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  `<< /Title (${pe(rutArch())}) /Producer (Nexa) >>`];
 let out='%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';const off=[];ob.forEach((b,i)=>{off.push(out.length);out+=`${i+1} 0 obj\n${b}\nendobj\n`});
 const xr=out.length;out+=`xref\n0 ${ob.length+1}\n0000000000 65535 f \n`+off.map(v=>String(v).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${ob.length+1} /Root 1 0 R /Info ${ob.length} 0 R >>\nstartxref\n${xr}\n%%EOF\n`;
 const u=new Uint8Array(out.length);for(let i=0;i<out.length;i++)u[i]=out.charCodeAt(i)&255;return u}
function rutPdfBajar(){try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([rutPdfDoc()],{type:'application/pdf'}));a.download=rutArch()+'.pdf';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);toast('PDF descargado')}catch(e){console.error(e);toast('No se pudo crear el PDF')}}
function rutImprimir(){document.body.classList.add('rut-imp');const tit=document.title;document.title=rutArch();const fin=()=>{document.title=tit;removeEventListener('afterprint',fin)};addEventListener('afterprint',fin);try{window.print()}catch(e){}setTimeout(fin,4000)}
/* botón ATRÁS del teléfono: primero cierra el PDF o la hoja abierta */
function rutAtras(){const o=document.getElementById('rutPdf');if(o&&o.classList.contains('on')){o.classList.remove('on');document.body.classList.remove('rut-imp');return true}
 if(RUT.root&&rutR('#velo').classList.contains('on')){rutCerrar();return true}return false}
/* v687 · ESC en el teclado cierra la vista del PDF (y la hoja abierta) */
addEventListener('keydown',e=>{if(e.key!=='Escape'||typeof view==='undefined'||view!=='rut')return;if(rutAtras()){e.preventDefault();e.stopPropagation()}},true);
