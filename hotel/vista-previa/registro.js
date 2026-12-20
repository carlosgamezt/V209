/* NEXA Hotel · registro de uso del ENLACE DE DEMOSTRACIÓN (9-dic-2026, pedido de Carlos: qué pantallas vio el cliente, qué usó y cuánto tiempo).
   Solo nombres de pantallas y botones, segundos activos y tipo de equipo. No envía datos escritos en formularios, nombres, IP ni cookies.
   Destino: window.HOT_DEMO_REG (función hotel-demo). Enlace: ?c=<cliente> (p. ej. ?c=delrio). Solo existe en la vista previa (hotel/vista-previa/construir.sh). */
(function(){
  const EP=window.HOT_DEMO_REG;if(!EP)return;
  const limpio=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/ñ/gi,'n');
  const q=new URLSearchParams(location.search),enlace=(limpio(q.get('c')).toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40))||'general';
  const uuid=()=>crypto.randomUUID?crypto.randomUUID():'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));
  let visita;try{visita=sessionStorage.getItem('hotDemoVisita');if(!visita){visita=uuid();sessionStorage.setItem('hotDemoVisita',visita)}}catch(_){visita=uuid()}
  const disp=matchMedia('(max-width: 760px)').matches?'celular':matchMedia('(pointer: coarse)').matches?'tableta':'pc';
  const t0=Date.now();let seg=0,segEnv=-1,ult=Date.now(),cola=[];
  const nom=s=>limpio(s).replace(/[^A-Za-z0-9 _:.,/()+-]+/g,' ').replace(/\s+/g,' ').trim().slice(0,60);
  const push=(t,n)=>{n=nom(n);if(!n)return;cola.push({t,n,m:Math.min(1440,Math.floor((Date.now()-t0)/60000))});if(cola.length>=40)enviar()};
  window.__hotDemo={push,cola:()=>cola,visita,enlace,disp,enviar:()=>enviar()};
  ['pointerdown','keydown','touchstart','wheel'].forEach(e=>addEventListener(e,()=>{ult=Date.now()},{passive:true,capture:true}));
  setInterval(()=>{if(document.visibilityState==='visible'&&Date.now()-ult<90000)seg+=5},5000);
  function enviar(fin){if(!cola.length&&seg===segEnv)return;const lote=cola.splice(0,60);segEnv=seg;
    const b=JSON.stringify({visita,enlace,dispositivo:disp,segundos:seg,eventos:lote});
    try{if(fin&&navigator.sendBeacon&&navigator.sendBeacon(EP,new Blob([b],{type:'text/plain'})))return;fetch(EP,{method:'POST',body:b,headers:{'Content-Type':'text/plain'},keepalive:true,mode:'cors',credentials:'omit'}).catch(()=>{})}catch(_){}
    if(cola.length)enviar(fin)}
  setInterval(()=>enviar(),15000);
  addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')enviar(true)});addEventListener('pagehide',()=>enviar(true));
  // pantallas: cada cambio de sección (sin contar los repintados de la misma)
  let vista='';const ir0=window.ir;if(typeof ir0==='function')window.ir=function(v,tab){const k=String(v||'');if(k!==vista){vista=k;push('v',k)}return ir0.apply(this,arguments)};
  // ventanas (check-in, check-out, cobro, factura…): su título sin nombres ni números
  const dlg=document.getElementById('dlg');let tit='';if(dlg)new MutationObserver(()=>{if(!dlg.open)return;const h=dlg.querySelector('h2');let t=h?h.textContent.split(' · ')[0].replace(/[0-9]+/g,'').trim():'';const fm=dlg.querySelector('form[id]'),FM={fIn:'Check-in',fCob:'Cobro',fRes:'Nueva reservacion',fCan:'Cancelar reservacion',fCie:'Cerrar caja',fAbr:'Abrir caja',fAnu:'Anular recibo',fCon:'Consumo',fAmp:'Ampliar estadia',fTra:'Traslado',fFel:'Factura',fBloq:'Bloqueo',fAlta:'Alta de habitaciones',fTipo:'Tipo de habitacion',fEditTipo:'Tipo de habitacion',fTemp:'Temporada',fHotel:'Hotel',fEditHotel:'Hotel',fModulo:'Modulo',fEditMod:'Modulo',fEditHab:'Habitacion',fGrpNom:'Grupo'};if(dlg.querySelector('#recibo'))t='Recibo';else if(fm&&FM[fm.id])t=FM[fm.id];else{let ns=[];try{ns=D().huespedes.map(x=>x.nombre).concat(D().hoteles.map(x=>x.nombre))}catch(_){}if(ns.some(n=>n&&t.includes(n)))t='Ficha de estadia'}if(t&&t!==tit){tit=t;push('v','ventana:'+t)}}).observe(dlg,{childList:true,attributes:true,attributeFilter:['open']});
  if(dlg)dlg.addEventListener('close',()=>{tit=''});
  // acciones: botones con su código (nunca el texto escrito)
  document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-tab],[data-paso],[data-act],[data-rol],[data-nx-tema]');if(!b)return;const d=b.dataset;
    if(d.tab)push('v',d.tab.replace(':','/'));else if(d.paso)push('a','paso:'+d.paso);else if(d.rol)push('a','rol:'+d.rol);else if(d.nxTema)push('a','tema:'+d.nxTema);else if(d.act)push('a','act:'+d.act)},true);
  document.addEventListener('submit',e=>{const f=e.target;if(f&&f.id)push('a','guardar:'+f.id)},true);
  push('v','entrada:'+disp);try{if(typeof S!=='undefined'&&S.vista){vista=S.vista;push('v',S.vista)}}catch(_){}
})();
