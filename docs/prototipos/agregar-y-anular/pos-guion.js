const _cg=cargar;cargar=async function(){DEMO.st.turnos.length||await DEMO.abrirTurno(1,300);S.tienda=S.tienda||1;
  if(!DEMO.st.ventas.length)for(const [ls,t] of [[[[3,2],[1,4]],68],[[[6,2],[7,1]],50],[[[8,1],[9,1],[5,6]],76]])await DEMO.vender({p_tienda:1,p_lineas:ls.map(([producto_id,cantidad])=>({producto_id,cantidad})),p_pagos:[{metodo:'Efectivo',monto:t}],p_cliente:null});
  await _cg();S.cart=[{id:3,q:1},{id:5,q:2},{id:1,q:3}];S.ult=null;render();avisa('listo')};
addEventListener('message',async e=>{if(e.data&&e.data.que==='anular'){const b=document.querySelector('[data-tab=ventas]');b.click();await espera(250);const v=document.querySelector('[data-venta]');v&&v.scrollIntoView({block:'center'})}});
const dd=LADO==='despues';
async function escribe(t){const i=$('#q');i.focus({preventScroll:true});i.value='';for(const c of t){i.value+=c;i.dispatchEvent(new Event('input',{bubbles:true}));await espera(90)}await espera(350)}
GUION.agregar=async()=>{di('Busca «lb» y agrega dos productos');await escribe('lb');await toca('#res [data-add]','Frijol');
  if(dd){di('La lista sigue abierta');await toca('#res [data-p="1"] .paso [data-add]');await toca('#res [data-p="2"] .paso [data-add]');di('Vacía la venta por error…');await toca('[data-cie]');await toca('[data-act=vaciar]');await espera(500);di('…y la recupera completa');await toca('[data-deshacer]')}
  else{di('La lista se cerró: hay que buscar otra vez');await escribe('lb');await toca('#res [data-add]','Arroz');await escribe('lb');await toca('#res [data-add]','Frijol');di('Toca Vaciar por error: se pierde toda la venta');await toca('[data-act=vaciar]')}};
GUION.anular=async()=>{di('Abre la venta y toca Anular');if(!dlg.open)await toca('[data-venta]');await espera(400);await toca('#dlg [data-act=anular]');await espera(300);
  if(dd){di('Elige el motivo');await toca('.g-mot button','Se cobró dos veces');di('Suelta antes: no pasa nada');await confirma(.45);await espera(500);di('Completa el gesto: anulada');await confirma()}
  else{di('Hay que escribir el motivo');const m=$('#fAnular [name=m]');for(const c of'se cobró dos veces'){m.value+=c;await espera(45)}await toca('#fAnular [type=submit]')}};
