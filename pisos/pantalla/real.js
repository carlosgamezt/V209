/* ===== NEXA Pisos REAL: datos del esquema «pis» de CORE (RLS + funciones SECURITY INVOKER) y factura de PRUEBAS integrada (función pisos-fel).
   Sin consultas periódicas: se carga al entrar, después de cada operación y al volver a la pestaña (si pasaron 2 min). Reportes: UNA consulta por período (pis.resumen). ===== */
const R={sb:null,emp:null,empNombre:'',me:{},P:{},UB:{},UBID:{},PID:{},VNUM:{},RS:{a:null,b:null,rows:[],cargando:false,err:''},felT:null,busy:false,ult:0,lector:false,nitSt:null};
const ROLP={gerente:['venta.vender','caja.cobrar','caja.cerrar','inventario.ver','traslados.operar','inventario.gestionar','reportes.ver'],vendedor:['venta.vender','caja.cobrar','caja.cerrar','inventario.ver'],bodega:['inventario.ver','traslados.operar'],lector:['inventario.ver','reportes.ver']};
const TXS=['carrara','roble','cemento','calacatta','azulejo','terracota','nogal','artico','hueso'];
const ESTV={cobrada:'Cobrada',abierta:'Abierta',convertida:'Convertida',liberada:'Liberada'};
const r2=n=>Math.round((+n||0)*100)/100;
const pUnit=p=>p.pu!=null?p.pu:(p.promo?p.p*(1-p.promo/100):p.p)*(p.m2/p.pz);
const hm=iso=>{try{return new Date(iso).toTimeString().slice(0,5)}catch(e){return''}};
function msgErr(e){let m=String((e&&(e.message||e.error_description))||e||'');m=m.replace(/^.*?PISOS_[A-Z_]+:\s*/,'');if(/Failed to fetch|NetworkError|Load failed/i.test(m))m='Sin conexión. Revise el internet e intente de nuevo.';return m||'No se pudo completar.'}
async function rpc(fn,args){const{data,error}=await R.sb.schema('pis').rpc(fn,args);if(error)throw error;return data}
const T_=t=>R.sb.schema('pis').from(t);
async function filas(q){const{data,error}=await q;if(error)throw error;return data||[]}
const waNum=t=>{const d=String(t||'').replace(/\D/g,'');return d.length===8?'502'+d:d};

/* ---------- carga ---------- */
function mapProd(x){const cat=x.categoria||'';return{id:'P'+x.id,dbid:x.id,cod:x.codigo,n:x.nombre,cat,fmt:[+x.ancho_cm||30,+x.largo_cm||30],ac:x.acabado||'',uso:x.uso||'',pei:0,m2:+x.m2_caja||1,pz:+x.piezas_caja||1,kg:+x.kg_caja||0,cpt:0,p:+x.precio_m2||0,pu:+x.precio_unidad||0,
  tx:TXS.includes(x.textura)?x.textura:'cemento',min:+x.minimo_cajas||0,fotos:0,peg:'',pegId:x.pegamento_id,zoc:/pared/i.test(cat)?0:1,j:/vin[ií]lico/i.test(cat)?0:/porcelanato/i.test(cat)?2:3,esp:8,spc:/vin[ií]lico/i.test(cat)?1:0,promo:+x.promo||0}}
function mapVenta(x,ls){const V=x.tipo==='venta',lin=[],acc=[];
  (ls||[]).forEach(l=>{const id=R.PID[l.producto_id];if(!id)return;const ex={pr:+l.precio,tt:+l.total,dsc:+l.descuento};
    if(id[0]==='P'&&P(id))lin.push({p:id,u:l.unidades,al:(l.origenes||[]).filter(o=>R.UB[o.ubicacion]).map(o=>({s:R.UB[o.ubicacion],l:o.lote||'',t:o.tono||'',k:o.calibre||'',c:o.unidades})),falta:l.pendiente||0,...ex});
    else if(A(id))acc.push({a:id,c:l.unidades,...ex})});
  const doc=V?{t:x.documento||'R',num:x.documento==='F'?(x.fel_serie?x.fel_serie+'-'+x.fel_numero:'por certificar'):pad('R',x.recibo||0)}:null;
  return{id:x.id,num:pad(V?'V':'C',x.numero),tipo:V?'V':'C',f:x.fecha,h:hm(x.creado_en),suc:R.UB[x.ubicacion_id],cli:{n:x.cliente_nombre,nit:x.cliente_nit,tel:x.cliente_tel||'',dir:'',lista:x.lista||'pub'},lin,acc,ent:{modo:'tienda',f:x.fecha},flete:0,doc,
    pago:x.pago,desc:+x.descuento_pct||0,total:+x.total,dscT:+x.descuento||0,estado:ESTV[x.estado]||x.estado,ven:x.vendedor||'',ap:x.apartado?1:0,vence:x.vence,conv:x.convertida_en?'venta':'',fel:x.fel_serie?{serie:x.fel_serie,numero:x.fel_numero}:null}}
function mapTr(x){return{id:x.id,num:pad('T',x.numero),tipo:'traslado',venta:x.venta_id?(R.VNUM[x.venta_id]||'venta'):'',o:R.UB[x.origen_id],d:R.UB[x.destino_id],
  lin:(x.lineas||[]).filter(l=>R.PID[l.producto]&&P(R.PID[l.producto])).map(l=>({p:R.PID[l.producto],l:l.lote||'',t:l.tono||'',k:l.calibre||'',c:l.unidades})),acc:[],estado:x.estado,f:String(x.creado_en||'').slice(0,10),cli:x.cliente||'',motivo:x.motivo||''}}
async function cargar(){const E=R.emp;
  const[cf,ub,pr]=await Promise.all([filas(T_('config').select('datos').eq('empresa_id',E).limit(1)),
    filas(T_('ubicaciones').select('id,codigo,nombre,tipo,zona,orden').eq('empresa_id',E).eq('activa',true).order('orden').order('id')),
    filas(T_('productos').select('id,tipo,codigo,nombre,categoria,ancho_cm,largo_cm,m2_caja,piezas_caja,kg_caja,precio_m2,promo,unidad,precio_unidad,rinde_m2,minimo_cajas,acabado,uso,pegamento_id,textura').eq('empresa_id',E).eq('activo',true).order('nombre'))]);
  const d=(cf[0]&&cf[0].datos)||{};
  S.cfg={pat:Object.assign({recto:5,trabado:10,diagonal:15,espiga:20},d.desperdicio||{}),desc:d.descuento_max!=null?+d.descuento_max:5,apartado:d.apartado_dias!=null?+d.apartado_dias:3,flete:{base:0,kg:500,extra:0},cap:+d.capacidad||3500,fondo:d.fondo!=null?+d.fondo:500,meta:+d.meta||0};
  if(Array.isArray(d.listas)&&d.listas.length)LISTAS.splice(0,LISTAS.length,...d.listas.map(l=>[String(l[0]),String(l[1]),+l[2]||0]));
  const orden=[...ub.filter(u=>u.tipo!=='bodega'),...ub.filter(u=>u.tipo==='bodega')];
  R.UB={};R.UBID={};S.suc=orden.map(u=>{R.UB[u.id]=u.codigo;R.UBID[u.codigo]=u.id;return{id:u.codigo,n:u.nombre,z:u.zona||'',e:'E1',b:u.tipo==='bodega'?1:0}});
  R.PID={};S.acc=pr.filter(x=>x.tipo==='accesorio').map(x=>{R.PID[x.id]=x.codigo;return{id:x.codigo,dbid:x.id,n:x.nombre,u:x.unidad||'pieza',p:+x.precio_unidad||0,rinde:+x.rinde_m2||0,st:{}}});
  S.prod=pr.filter(x=>x.tipo==='piso').map(x=>{const p=mapProd(x);R.PID[x.id]=p.id;return p});
  S.prod.forEach(p=>{const a=S.acc.find(y=>y.dbid===p.pegId);p.peg=a?a.id:''});
  if(!P(st.calc.p)&&S.prod.length)st.calc.p=S.prod[0].id;
  if(!S.suc.find(s=>s.id===st.suc)){let u=null;try{u=JSON.parse(localStorage.getItem('pisos.ui')||'null')}catch(e){}const w=u&&S.suc.find(s=>s.id===u.suc);st.suc=w?w.id:((st.rol==='bod'?S.suc.find(s=>s.b):S.suc.find(s=>!s.b))||S.suc[0]||{id:''}).id}
  await recargar();
}
// existencias, ventas recientes (7 días + cotizaciones abiertas), traslados abiertos o recientes y cierres de la semana
async function recargar(){const E=R.emp,H=hoy(),d7=addD(H,-7);
  const[ex,ve,tr,ci]=await Promise.all([filas(T_('existencias').select('id,producto_id,ubicacion_id,lote,tono,calibre,unidades,apartadas').eq('empresa_id',E).range(0,9999)),
    R.P['venta.vender']||R.P['reportes.ver']||R.P['caja.cerrar']?filas(T_('ventas').select('id,ubicacion_id,tipo,numero,estado,fecha,cliente_nit,cliente_nombre,cliente_tel,lista,pago,documento,recibo,descuento_pct,descuento,total,apartado,vence,convertida_en,vendedor,fel_serie,fel_numero,creado_en').eq('empresa_id',E).or(`fecha.gte.${d7},estado.eq.abierta`).order('id',{ascending:false}).limit(400)):[],
    filas(T_('traslados').select('id,numero,venta_id,origen_id,destino_id,lineas,estado,motivo,cliente,creado_en').eq('empresa_id',E).or(`estado.in.(prep,cam,rec),creado_en.gte.${d7}`).order('id',{ascending:false}).limit(300)),
    R.P['caja.cerrar']||R.P['reportes.ver']?filas(T_('cierres').select('id,ubicacion_id,fecha,estado,ventas,total,pagos,fondo,esperado,contado,diferencia,nota,cerrado_por_nombre,creado_en').eq('empresa_id',E).eq('estado','cerrado').gte('fecha',addD(H,-8))):[]]);
  S.st=[];S.acc.forEach(a=>a.st={});
  ex.forEach(x=>{const id=R.PID[x.producto_id],s=R.UB[x.ubicacion_id];if(!id||!s)return;
    if(id[0]==='P'&&P(id))S.st.push({id:x.id,p:id,s,l:x.lote||'',t:x.tono||'',k:x.calibre||'',c:x.unidades,a:x.apartadas});
    else{const a=A(id);if(a)a.st[s]=(a.st[s]||0)+Math.max(0,x.unidades-x.apartadas)}});
  const ls={};const ids=ve.map(v=>v.id);
  for(let i=0;i<ids.length;i+=150){(await filas(T_('venta_lineas').select('id,venta_id,producto_id,unidades,precio,descuento,total,origenes,pendiente').in('venta_id',ids.slice(i,i+150)).order('id'))).forEach(l=>(ls[l.venta_id]=ls[l.venta_id]||[]).push(l))}
  R.VNUM={};S.ven=ve.map(v=>{const m=mapVenta(v,ls[v.id]);R.VNUM[v.id]=m.num;return m});
  S.mov=tr.map(mapTr);
  S.cierres=ci.map(c=>({id:c.id,f:c.fecha,suc:R.UB[c.ubicacion_id],h:hm(c.creado_en),por:c.cerrado_por_nombre||'—',n:c.ventas,total:+c.total,pagos:c.pagos||{},fondo:+c.fondo,esperado:+c.esperado,contado:+c.contado,dif:+c.diferencia,obs:c.nota||''}));
  R.ult=Date.now();
}

/* ---------- reportes: una consulta por período ---------- */
const mapRS=x=>({d:x.f,s:R.UB[x.s]||String(x.s),ven:x.v||'—',cat:x.c||'',p:R.PID[x.p]||('X'+x.p),pago:x.pg||'',doc:x.d||'R',u:+x.u||0,t:+x.t||0,n:+x.n||0});
function rsAsegurar(a,b){if(!REAL||!R.P['reportes.ver'])return;const RS=R.RS;if(RS.a&&RS.a<=a&&RS.b>=b)return;if(RS.cargando||RS.err===a+b)return;
  let na=RS.a&&RS.a<a?RS.a:a,nb=RS.b&&RS.b>b?RS.b:b;if(nDias(na,nb)>400){na=a;nb=b}
  RS.cargando=true;rpc('resumen',{p_empresa:R.emp,p_desde:na,p_hasta:nb}).then(rows=>{RS.a=na;RS.b=nb;RS.rows=(rows||[]).map(mapRS);RS.err='';RS.cargando=false;if(!$('#modal').innerHTML||!st.filt.fo)rerender()})
   .catch(e=>{RS.cargando=false;RS.err=a+b;toast('Reportes: '+msgErr(e))})}
async function rsHoy(){const RS=R.RS,H=hoy();if(!R.P['reportes.ver']||!RS.b||RS.b<H)return;try{const rows=await rpc('resumen',{p_empresa:R.emp,p_desde:H,p_hasta:H});RS.rows=RS.rows.filter(r=>r.d!==H).concat((rows||[]).map(mapRS))}catch(e){}}
const rsDia=(sid,d)=>R.RS.rows.filter(r=>r.d===d&&r.s===sid);
const rsSum=(a,b,sucs)=>R.RS.rows.reduce((t,r)=>t+(r.d>=a&&r.d<=b&&sucs.includes(r.s)?r.t:0),0);

/* ---------- factura de PRUEBAS integrada (función pisos-fel) ---------- */
function felOn(){return REAL&&!!(R.felT&&R.felT.habilitado&&R.felT.puedeCertificar)}
async function felFn(body){const r=await R.sb.functions.invoke('pisos-fel',{body});if(r.error){let m='No se pudo completar. Intente de nuevo.';try{const j=await r.error.context.json();if(j&&j.error)m=j.error}catch(_){}throw new Error(m)}if(r.data&&r.data.ok===false)throw new Error(r.data.error||'No se pudo completar.');return r.data}
async function felEstado(){if(!REAL||!R.P['caja.cobrar'])return;try{R.felT=await felFn({accion:'estado',empresa:R.emp})}catch(e){R.felT={habilitado:false,motivo:'No se pudo consultar el servidor de facturación: '+msgErr(e)}}S.emp.E1.fel=felOn();if($('#cobro'))refrescar();else rerender()}
function pstHtml(x){if(!x)return'';return`<div class="pbar ${x.k==='busca'?'':x.k}"><i></i></div><small class="${x.k==='ok'?'okt':x.k==='mal'?'malt':''}">${x.k==='ok'?'✓ ':''}${esc(x.t||'')}</small>`}
const AUTO={t:0,n:0};
function autoNombre(el){const v=(el.value||'').trim().toUpperCase().replace(/[\s-]/g,'');clearTimeout(AUTO.t);
  const pon=x=>{R.nitSt=x;const s=$('#cnit-st');if(s)s.innerHTML=pstHtml(x)};
  const cui=/^\d{13}$/.test(v),nit=!cui&&/^\d{4,11}[0-9K]$/.test(v);if(!cui&&!nit){pon(null);return}
  AUTO.t=setTimeout(async()=>{const n=++AUTO.n;
    // 1.º cliente guardado de esta empresa (sin consultar a SAT); 2.º SAT/RENAP por la factura integrada
    try{const{data:c}=await T_('clientes').select('nombre,tel').eq('empresa_id',R.emp).eq('nit',v).maybeSingle();if(n!==AUTO.n)return;
      if(c){st.cart.cli.n=c.nombre;const nm=$('#cn');if(nm)nm.value=c.nombre;
        if(c.tel&&!String(st.cart.cli.tel||'').trim()){st.cart.cli.tel=c.tel;const tl=$('#ctel');if(tl)tl.value=c.tel}
        pon({k:'ok',t:c.nombre+' · cliente guardado'});return}}catch(e){}
    if(!felOn()){pon(null);return}
    pon({k:'busca',t:cui?'Buscando DPI en RENAP…':'Buscando NIT en SAT…'});
    try{const r=await felFn(cui?{accion:'cui',empresa:R.emp,cui:v}:{accion:'nit',empresa:R.emp,nit:v});if(n!==AUTO.n)return;
      if(r.nombre){st.cart.cli.n=r.nombre;const nm=$('#cn');if(nm)nm.value=r.nombre;pon({k:'ok',t:r.nombre})}else pon({k:'no',t:(cui?'DPI':'NIT')+' no encontrado: escriba el nombre'})}
    catch(e){if(n===AUTO.n)pon({k:'mal',t:e.message})}},650)}
function receptorDe(cli){const id=String(cli.nit||'').trim().toUpperCase().replace(/[\s-]/g,''),nom=String(cli.n||'').trim();
  if(!id||id==='CF')return{tipoId:'CF',nombre:nom&&!/^consumidor final$/i.test(nom)?nom:''};if(/^\d{13}$/.test(id))return{tipoId:'CUI',id,nombre:nom};return{tipoId:'NIT',id,nombre:nom}}
function pdfBajar(r){const bin=atob(r.base64),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);const url=URL.createObjectURL(new Blob([u8],{type:'application/pdf'}));
  const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener';a.download=r.nombre||'factura.pdf';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
const FELB={};
function felBox(vid){const s=FELB[vid]||{},v=S.ven.find(x=>x.id===vid)||{cli:{}};
  if(s.k==='ok'){const d=s.doc;return`<div class="banner ok">${ic('doc')}<div><b>Factura certificada · Serie ${esc(d.serie)} · No. ${esc(d.numero)}</b>PRUEBAS (Digifact TEST), sin validez fiscal · ${esc((d.receptor&&d.receptor.nombre)||'')} · ${q(+d.total)}</div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn" data-act="felPdf" data-k="ticket" data-v="${vid}">${ic('doc')} Ticket</button><button class="btn" data-act="felPdf" data-k="carta" data-v="${vid}">${ic('doc')} Carta</button></div>
    ${R.felT&&R.felT.whatsapp?`<div class="field" style="margin:12px 0 0"><label for="fwa">Enviar la factura por WhatsApp</label><div style="display:flex;gap:8px"><input id="fwa" inputmode="tel" autocomplete="off" placeholder="5555 1234" value="${esc(s.tel!=null?s.tel:(v.cli.tel||''))}" style="flex:1"><button class="btn ok" data-act="felWa" data-v="${vid}">${ic('wa')} Enviar</button></div><div class="pst" id="fwa-st">${pstHtml(s.wa)}</div></div>`:'<p class="small mut">El envío por WhatsApp no está disponible ahora.</p>'}`}
  if(s.k==='mal')return`<div class="banner">${ic('warn')}<div><b>No se pudo certificar la factura</b>${esc(s.err||'')}</div></div><button class="btn pri" style="margin-top:8px" data-act="felRetry" data-v="${vid}">Reintentar</button>`;
  return`<div class="banner info">${ic('doc')}<div><b>Certificando la factura…</b>Digifact (pruebas). Espere unos segundos.</div></div><div class="pst">${pstHtml({k:'busca',t:''})}</div>`}
const felPaint=vid=>{const el=$('#felbox');if(el&&+el.dataset.v===vid)el.innerHTML=felBox(vid)};
function felListo(vid,doc){FELB[vid]=Object.assign(FELB[vid]||{},{k:'ok',doc});const v=S.ven.find(x=>x.id===vid);if(v&&doc.serie){v.fel={serie:doc.serie,numero:doc.numero};if(v.doc)v.doc.num=doc.serie+'-'+doc.numero}felPaint(vid)}
async function felEmitir(vid){const v=S.ven.find(x=>x.id===vid);if(!v)return;FELB[vid]={k:'busca'};felPaint(vid);
  try{const r=await felFn({accion:'emitir',venta:vid,receptor:receptorDe(v.cli),confirmacion:'CERTIFICAR-TEST'});const d=r.documento;
    if(d&&d.estadoFiscal==='certificado')felListo(vid,d);else{FELB[vid]={k:'mal',err:r.operacion==='desconocida'?'Digifact no confirmó la respuesta. No se reenvía para no duplicar: revise en unos minutos con «Reintentar».':'Digifact no certificó la factura.'};felPaint(vid)}}
  catch(e){FELB[vid]={k:'mal',err:e.message};felPaint(vid)}}
async function felAbrir(num){const v=S.ven.find(x=>x.num===num);if(!v)return;
  sheet(`<div class="hd"><h2>Factura FEL<small>${esc(v.num)} · ${esc(v.cli.n)} · ${q(v.total)}</small></h2><button class="x-btn" data-act="close" aria-label="Cerrar">${ic('x')}</button></div><div id="felbox" data-v="${v.id}">${felBox(v.id)}</div>`);
  if(FELB[v.id]&&FELB[v.id].k==='ok')return;
  try{const r=await felFn({accion:'estado',venta:v.id});if(r.documento&&r.documento.estadoFiscal==='certificado')return felListo(v.id,r.documento)}catch(e){FELB[v.id]={k:'mal',err:e.message};return felPaint(v.id)}
  if(!felOn()){FELB[v.id]={k:'mal',err:(R.felT&&R.felT.motivo)||'La factura no está disponible para su usuario.'};return felPaint(v.id)}
  felEmitir(v.id)}

/* ---------- cobrar / cotizar ---------- */
async function cerrarReal(tipo){const v=st.cart,cur=CUR();if(R.busy)return;
  if(!v.lin.length&&!v.acc.length)return toast('Agregue al menos un producto');
  if(cur.b)return toast('Elija una sucursal arriba: no se vende desde una bodega');
  const nit=String(v.cli.nit||'').trim().toUpperCase().replace(/[\s-]/g,'')||'CF',nom=String(v.cli.n||'').trim();
  const fac=tipo==='V'&&v.doc==='F';
  if(fac&&!felOn())return toast((R.felT&&R.felT.motivo)||'La factura no está disponible: elija Recibo');
  if(fac&&nit!=='CF'&&nom.length<2)return toast('Escriba el nombre del cliente');
  const lineas=v.lin.map(l=>({producto:P(l.p).dbid,unidades:l.u,origenes:l.al.map(a=>{const r=rowOf(a,l.p);return r?{existencia:r.id,unidades:a.c}:null}).filter(Boolean)}));
  const acc=v.acc.map(x=>({producto:A(x.a).dbid,unidades:x.c}));
  const desde=v.from?((S.ven.find(x=>x.num===v.from)||{}).id||null):null;
  R.busy=true;const b=document.querySelector('[data-act=cobrar]');if(b){b.disabled=true;b.textContent=tipo==='V'?'Cobrando…':'Guardando…'}
  let r;try{r=await rpc('vender',{p_empresa:R.emp,p_ubicacion:R.UBID[cur.id],p_tipo:tipo==='V'?'venta':'cotizacion',p_lineas:lineas,p_accesorios:acc,
      p_cliente:{nit,nombre:nom||'Consumidor final',tel:String(v.cli.tel||'').trim(),lista:v.cli.lista||'pub'},p_pago:tipo==='V'?v.pago:'',p_documento:tipo==='V'?v.doc:'',p_descuento:num(v.desc),p_vendedor:String(R.me.nombre||'').slice(0,60),p_desde:desde,p_apartar:tipo==='C'&&!!v.ap})}
  catch(e){R.busy=false;if(b){b.disabled=false;b.textContent='Cobrar'}return toast(msgErr(e))}
  st.cart=nuevaVenta();R.nitSt=null;
  try{await recargar();await rsHoy()}catch(e){}
  R.busy=false;render();
  const venta=S.ven.find(x=>x.id===r.id);if(!venta)return toast((tipo==='V'?'Venta ':'Cotización ')+r.numero+' guardada');
  resultadoReal(venta,r,fac)}
function resultadoReal(v,r,fac){const V=v.tipo==='V',cur=SU(v.suc);
  const trs=(r.traslados||[]).map(t=>`<div class="src">${ic('swap')}<div class="x"><b>Traslado ${esc(pad('T',t.numero))}: ${esc(SU(R.UB[t.origen]).n)} → ${esc(cur.n)}</b><div class="small mut">${un(+t.unidades)} · aparece en Despachos para que lo preparen y lo envíen.</div></div></div>`).join('');
  const pend=v.lin.filter(l=>l.falta).map(l=>`<div class="src">${ic('warn')}<div class="x"><b>Pendiente de entrega</b><div class="small mut">${un(l.falta)} de ${esc(P(l.p).n)} sin existencia asignada.</div></div></div>`).join('');
  sheet(`<div class="hd"><span class="logo" style="background:${V?'#1a7f45':'var(--pri)'}">${ic(V?'chk':'doc')}</span><h2>${V?'Venta cobrada':'Cotización guardada'}<small>${esc(v.num)} · ${esc(v.cli.n)} · ${q(v.total)}</small></h2><button class="x-btn" data-act="close" aria-label="Cerrar">${ic('x')}</button></div>
   ${V?(fac?`<div id="felbox" data-v="${v.id}">${felBox(v.id)}</div>`:`<div class="banner ok">${ic('doc')}<div><b>Recibo ${esc(v.doc.num)} · ${esc(v.pago)}</b>Recibo interno de Nexa.</div></div>`)+(trs||pend?`<div class="lbl" style="margin:12px 0 4px">Nexa generó solo:</div>${trs}${pend}`:'')
     :`<div class="banner info">${ic('cal')}<div><b>Válida hasta ${fdate(v.vence)}</b>${v.ap?'El producto queda apartado: nadie más lo puede vender en ese tiempo.':'Sin apartar producto.'}</div></div>`}
   <div class="ft">${fac?'':`<button class="btn" data-act="wa" data-k="${esc(v.num)}">${ic('wa')} WhatsApp</button>`}<button class="btn" data-act="verDoc" data-k="${esc(v.num)}">${ic('doc')} Ver ${V?(fac?'detalle':'recibo'):'cotización'}</button><button class="btn pri" data-act="close">Nueva venta</button></div>`);
  if(fac)felEmitir(v.id)}

/* ---------- otras operaciones ---------- */
async function hacer(fn,ok){if(R.busy)return;R.busy=true;try{await fn();try{await recargar()}catch(e){}if(ok)toast(ok)}catch(e){toast(msgErr(e))}finally{R.busy=false;render(true)}}
let cfgT=0;
function cfgCambio(){if(!REAL)return;clearTimeout(cfgT);cfgT=setTimeout(async()=>{const c=S.cfg;try{const{error}=await T_('config').update({datos:{desperdicio:c.pat,descuento_max:c.desc,apartado_dias:c.apartado,fondo:c.fondo,meta:c.meta,listas:LISTAS}}).eq('empresa_id',R.emp);if(error)throw error;toast('Ajustes guardados')}catch(e){toast(msgErr(e))}},700)}
function nuevoSheet(){const cats=[...new Set(S.prod.map(p=>p.cat))];
  const fld=(k,l,t='text',v='',x='')=>`<div class="field"><label for="np-${k}">${l}</label><input id="np-${k}" type="${t}" ${t==='number'?'step="0.01" min="0"':''} autocomplete="off" value="${esc(v)}" ${x}></div>`;
  sheet(`<div class="hd"><h2>Nuevo piso</h2><button class="x-btn" data-act="close" aria-label="Cerrar">${ic('x')}</button></div>
   <div class="f2">${fld('n','Nombre')}${fld('cod','Código')}</div>
   <div class="f2">${fld('cat','Categoría','text','','list="np-cats"')}<datalist id="np-cats">${cats.map(c=>`<option value="${esc(c)}">`).join('')}</datalist>${fld('ac','Acabado')}</div>
   <div class="f2">${fld('an','Ancho (cm)','number')}${fld('la','Largo (cm)','number')}</div>
   <div class="f2">${fld('m2','m² por caja','number')}${fld('pz','Piezas por caja','number')}</div>
   <div class="f2">${fld('kg','Peso por caja (kg)','number')}${fld('p','Precio por m² (Q)','number')}</div>
   <div class="f2">${fld('min','Mínimo total (cajas)','number','0')}<div class="field"><label for="np-peg">Pegamento sugerido</label><select id="np-peg"><option value="">Ninguno</option>${S.acc.map(a=>`<option value="${a.dbid}">${esc(a.n)}</option>`).join('')}</select></div></div>
   <div class="f2">${fld('uso','Uso')}<div class="field"><label for="np-tx">Textura de muestra</label><select id="np-tx">${TXS.map(t=>`<option>${t}</option>`).join('')}</select></div></div>
   <div class="ft"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="nuevoOk">Guardar</button></div>`)}
function ingresoSheet(pid){const p=P(pid);
  sheet(`<div class="hd"><h2>Ingresar mercadería<small>${esc(p.n)} · ${p.pz} unidades por caja</small></h2><button class="x-btn" data-act="close" aria-label="Cerrar">${ic('x')}</button></div>
   <div class="f2"><div class="field"><label for="in-s">Dónde</label><select id="in-s">${S.suc.map(s=>`<option value="${s.id}" ${s.id===st.suc?'selected':''}>${esc(s.n)}</option>`).join('')}</select></div><div class="field"><label for="in-c">Cajas que entran</label><input id="in-c" type="number" min="0" step="1" value=""></div></div>
   <div class="f2"><div class="field"><label for="in-l">Lote</label><input id="in-l" autocomplete="off"></div><div class="field"><label for="in-t">Tono / calibre</label><div style="display:flex;gap:8px"><input id="in-t" placeholder="A" autocomplete="off"><input id="in-k" placeholder="1" autocomplete="off"></div></div></div>
   <div class="field"><label for="in-u">o unidades sueltas</label><input id="in-u" type="number" min="0" step="1" value=""></div>
   <p class="small mut">Si ya hay existencias de ese mismo lote, tono y calibre en ese lugar, se suman.</p>
   <div class="ft"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="ingOk" data-k="${p.id}">Ingresar</button></div>`)}
function vacio(){const g=st.rol==='ger'&&!R.lector;return`<div class="top"><h1>Empecemos</h1><div class="sub">${esc(R.empNombre)} aún no tiene sucursales ni productos en NEXA Pisos.</div></div>
  <div class="card" style="max-width:560px">${g?'<p style="margin-top:0">Cargue los datos de ejemplo (Sucursal 1 a 5, Bodega 1 a 4, 9 pisos y 6 accesorios con existencias) y luego ajústelos a su negocio.</p><button class="btn pri" data-act="ejemplo">Cargar datos de ejemplo</button>':'<p style="margin:0">Pida al gerente que cargue las sucursales y los productos.</p>'}</div>`}
const ACTR={
  saveP:d=>{const p=P(d.k),v=k=>+$('#ed-'+k).value||0;return hacer(async()=>{const{error}=await T_('productos').update({precio_m2:v('p'),promo:v('promo'),m2_caja:v('m2'),piezas_caja:Math.round(v('pz')),kg_caja:v('kg'),minimo_cajas:Math.round(v('min'))}).eq('id',p.dbid);if(error)throw error;closeSheet();await cargar()},'Producto actualizado')},
  pedirOk:()=>{const cur=CUR(),by={};document.querySelectorAll('[data-tr]').forEach(i=>{const r=S.st[+i.dataset.tr],c=Math.min(Math.floor(+i.value||0),dsp(r));if(c>0)(by[r.s]=by[r.s]||[]).push({existencia:r.id,unidades:c})});
    const ks=Object.keys(by);if(!ks.length)return toast('Indique cuántas unidades');closeSheet();return hacer(async()=>{for(const s of ks)await rpc('traslado_pedir',{p_empresa:R.emp,p_destino:R.UBID[cur.id],p_lineas:by[s],p_motivo:'Reposición'})},ks.length+' traslado(s) pedido(s)')},
  mv:d=>{const m=S.mov.find(x=>x.num===d.k);return hacer(()=>rpc('traslado_estado',{p_traslado:m.id,p_estado:d.e}),{cam:'En camino',rec:'Recibido',ent:'Entregado'}[d.e])},
  anular:d=>{const v=S.ven.find(x=>x.num===d.k);closeSheet();return hacer(()=>rpc('cotizacion_liberar',{p_venta:v.id}),'Apartado liberado')},
  cjCerrar:d=>{const sid=d.k,z=st.cz[sid];return hacer(async()=>{await rpc('cierre_cerrar',{p_empresa:R.emp,p_ubicacion:R.UBID[sid],p_fondo:num(z.fondo),p_contado:num(z.cont),p_nota:z.obs.trim(),p_nombre:String(R.me.nombre||'').slice(0,60)});delete st.cz[sid]},'Día cerrado')},
  cjAbrir:d=>{const c=S.cierres.find(x=>x.suc===d.k&&x.f===hoy());if(!c)return;return hacer(()=>rpc('cierre_reabrir',{p_cierre:c.id}),'Día reabierto (queda registrado)')},
  cjWa:()=>{const t=document.querySelector('.sheet .doc');const txt=t?t.innerText.replace(/\n{2,}/g,'\n'):'';window.open('https://wa.me/?text='+encodeURIComponent(txt),'_blank','noopener')},
  cjPrint:()=>window.print(),
  reset:()=>{},
  nuevoP:()=>nuevoSheet(),
  nuevoOk:()=>{const g=k=>($('#np-'+k).value||'').trim(),n=k=>+g(k)||0;if(g('n').length<2||!g('cod'))return toast('Escriba nombre y código');if(!n('an')||!n('la')||!n('m2')||!n('pz'))return toast('Faltan medidas, m² o piezas por caja');
    return hacer(async()=>{const{error}=await T_('productos').insert({empresa_id:R.emp,tipo:'piso',codigo:g('cod'),nombre:g('n'),categoria:g('cat')||'Cerámica',acabado:g('ac'),uso:g('uso'),ancho_cm:n('an'),largo_cm:n('la'),m2_caja:n('m2'),piezas_caja:Math.round(n('pz')),kg_caja:n('kg'),precio_m2:n('p'),minimo_cajas:Math.round(n('min')),pegamento_id:+g('peg')||null,textura:g('tx')});if(error)throw error;closeSheet();await cargar()},'Producto agregado')},
  ingresar:d=>ingresoSheet(d.k),
  ingOk:d=>{const p=P(d.k),s=$('#in-s').value,l=$('#in-l').value.trim(),t=$('#in-t').value.trim().toUpperCase(),k=$('#in-k').value.trim(),u=Math.floor(+$('#in-c').value||0)*p.pz+Math.floor(+$('#in-u').value||0);
    if(u<=0)return toast('Indique cajas o unidades');const r=S.st.find(x=>x.p===p.id&&x.s===s&&x.l===l&&x.t===t&&x.k===k);closeSheet();
    return hacer(async()=>{const q=r?T_('existencias').update({unidades:r.c+u}).eq('id',r.id):T_('existencias').insert({empresa_id:R.emp,producto_id:p.dbid,ubicacion_id:R.UBID[s],lote:l,tono:t,calibre:k,unidades:u});const{error}=await q;if(error)throw error},un(u)+' ingresadas')},
  ejemplo:()=>hacer(async()=>{await rpc('cargar_ejemplo',{p_empresa:R.emp});await cargar()},'Datos de ejemplo cargados'),
  felV:d=>felAbrir(d.k),
  felRetry:d=>felEmitir(+d.v),
  felPdf:async(d,e,el)=>{const t=el.textContent;el.disabled=true;el.textContent='…';try{pdfBajar(await felFn({accion:'descargar',venta:+d.v,tipo:d.k}))}catch(err){toast(err.message)}finally{el.disabled=false;el.innerHTML=t}},
  felWa:async(d,e,el)=>{const vid=+d.v,i=$('#fwa'),tel=(i&&i.value||'').replace(/\D/g,'');const s=FELB[vid]||(FELB[vid]={});s.tel=i?i.value:'';if(tel.length<8)return toast('Escriba el teléfono (8 dígitos)');
    el.disabled=true;s.wa={k:'busca',t:'Enviando por WhatsApp…'};const w=$('#fwa-st');if(w)w.innerHTML=pstHtml(s.wa);
    try{const r=await felFn({accion:'whatsapp',venta:vid,telefono:tel});s.wa={k:'ok',t:'Enviada al '+r.telefono};toast('Factura enviada por WhatsApp');rpc('cliente_tel',{p_venta:vid,p_tel:tel}).catch(()=>{});const vv=S.ven.find(x=>x.id===vid);if(vv)vv.cli.tel=tel}catch(err){s.wa={k:'mal',t:err.message}}finally{el.disabled=false;const w2=$('#fwa-st');if(w2)w2.innerHTML=pstHtml(s.wa)}},
  actualizar:()=>{closeSheet();return hacer(async()=>{await cargar();R.RS.a=R.RS.b=null;R.RS.err=''},'Actualizado')}
};

/* ---------- arranque ---------- */
const demoPermitido=()=>window.PISOS_DEMO===1||(new URLSearchParams(location.search).has('demo')&&(/^(localhost|127\.0\.0\.1)$/.test(location.hostname)||/^[^.]+\.[^.]+\.pages\.dev$/.test(location.hostname)||location.protocol==='file:'));
function gate(t,h){document.querySelector('.app').hidden=true;$('#tabbar').hidden=true;$('#gate').innerHTML=`<div class="gate"><div class="card"><span class="logo">${ic('grid')}</span><h1>${esc(t)}</h1><p>${h}</p></div></div>`}
function modoReal(){const h=id=>{const e=document.getElementById(id);if(e)e.hidden=true};h('rolbox');h('reset');h('protonote');document.body.classList.add('real')}
function pieReal(){const f=$('#realpie');if(f)f.innerHTML=`${esc(R.empNombre)}<br>${esc(R.me.nombre||'')}${R.ver?' · Nexa '+esc(R.ver):''}<br><button class="btn ghost sm" data-act="actualizar" style="padding-left:0">${ic('swap')} Actualizar</button> <a class="btn ghost sm" href="./#apps">Volver a NEXA</a>`;const b=$('#brandsub');if(b)b.textContent=R.empNombre}
async function boot(){
  if(demoPermitido()){document.body.classList.add('demo');return render()}
  REAL=true;modoReal();
  S={emp:{E1:{n:'',c:'',fel:false}},suc:[],prod:[],acc:[],st:[],ven:[],mov:[],ie:[],cierres:[],seq:{},cfg:{pat:{recto:5,trabado:10,diagonal:15,espiga:20},desc:5,apartado:3,flete:{base:0,kg:500,extra:0},cap:3500,fondo:500,meta:0}};st.cart=nuevaVenta();
  fetch('version.json?_='+Date.now(),{cache:'no-store'}).then(r=>r.ok?r.json():null).then(j=>{if(j&&/^v\d+$/.test(j.v||'')){R.ver=j.v;pieReal()}}).catch(()=>{});
  const cfg=window.PA_CONFIG;if(!cfg||!window.supabase)return gate('No se pudo cargar la configuración','Recargue la página.');
  R.sb=window.supabase.createClient(cfg.url,cfg.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
  const{data:{session}}=await R.sb.auth.getSession();if(!session)return gate('Inicie sesión en NEXA','NEXA Pisos usa su misma sesión de NEXA. <a href="./">Ir a NEXA</a> y vuelva aquí.');
  try{let r=await R.sb.schema('api').rpc('mi_contexto');if(r.error&&/CORE_SESION_NO_VIVA/.test(r.error.message||'')){await R.sb.auth.refreshSession().catch(()=>{});r=await R.sb.schema('api').rpc('mi_contexto')}if(r.error)throw r.error;R.me=r.data||{}}
  catch(e){if(/CORE_SESION_NO_VIVA|CORE_NO_AUTENTICADO/.test(String(e&&e.message)))return gate('Entre de nuevo','Su sesión se cerró. <a href="./">Entre a NEXA</a> con su usuario y contraseña.');return gate('No se pudo validar su acceso',esc(msgErr(e)))}
  try{const r=await R.sb.schema('api').rpc('mi_debe_cambiar');if(r&&!r.error&&r.data===true)return gate('Cree su contraseña','Entró con una contraseña temporal. <a href="./">Entre a NEXA</a> para crear la suya y vuelva aquí.')}catch(_){}
  /* v613 · solo el creador: elige la empresa al entrar (una consulta; el servidor valida). Los demás siguen igual. */
  let nxe=null;if(window.NXE){nxe=await NXE.iniciar({sb:R.sb,me:R.me,modulo:'pisos',titulo:'¿A qué empresa entra?',app:'NEXA Pisos',buscar:'Buscar empresa',tras:'.mtop',guardar:id=>{try{localStorage.setItem('pisos.emp',id)}catch(_){}}});
    if(nxe){try{localStorage.setItem('pisos.emp',nxe.id)}catch(_){}if(nxe.entro){const r=await R.sb.schema('api').rpc('mi_contexto');if(!r.error&&r.data)R.me=r.data}}}
  const emps=(R.me.empresas||[]).filter(e=>(e.modulos||[]).some(m=>m&&m.modulo==='pisos')&&(e.roles||[]).some(r=>String(r).startsWith('pisos.')));
  if(!emps.length)return gate('Sin acceso a NEXA Pisos',R.me&&R.me.plataforma?'Ninguna empresa tiene NEXA Pisos activo con un rol para usted. En <a href="core.html">Panel CORE</a> active el módulo «pisos» para la empresa y dese el rol Gerente; luego vuelva aquí.':'Ninguna de sus empresas tiene NEXA Pisos activo con un rol para usted. <a href="./">Volver a NEXA</a>');
  let pref=null;try{pref=localStorage.getItem('pisos.emp')}catch(_){}
  const e=emps.find(x=>x.id===pref)||emps[0];R.emp=e.id;R.empNombre=e.nombre||e.nombre_comercial||'';S.emp.E1.n=S.emp.E1.c=R.empNombre;
  if(window.NXE)NXE.montar({id:e.id,nombre:R.empNombre,entro:!!(nxe&&nxe.entro),usuarios:nxe?nxe.usuarios:1,lista:emps.map(x=>({id:x.id,nombre:x.nombre||x.nombre_comercial||""}))});
  const roles=(e.roles||[]).filter(r=>String(r).startsWith('pisos.')).map(r=>String(r).slice(6));R.P={};roles.forEach(r=>(ROLP[r]||[]).forEach(k=>R.P[k]=true));
  st.rol=R.P['inventario.gestionar']?'ger':R.P['venta.vender']?'ven':R.P['traslados.operar']?'bod':'ger';R.lector=!R.P['venta.vender']&&!R.P['traslados.operar'];
  pieReal();st.suc='';
  try{await cargar()}catch(err){return gate('No se pudieron cargar los datos',esc(msgErr(err)))}
  const h=location.hash.slice(1);if(VIEWS[h])st.v=h;
  render();felEstado();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-R.ult>120000&&!R.busy&&!$('#modal').innerHTML)recargar().then(()=>render(true)).catch(()=>{})});
}
