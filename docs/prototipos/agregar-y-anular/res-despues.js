/* DESPUÉS · Restaurantes. No cambia reglas ni consultas: las mismas funciones de la app (agregarYa, cambiarCant, anular…) con otra forma de tocarlas. */
document.body.classList.add('des');document.body.insertAdjacentHTML('beforeend','<div class="ped-f" data-pedx></div>');
const nuevosDe=pid=>D.lineas.filter(l=>l.cuenta_id===S.cuenta&&l.producto_id===pid&&l.estado==='nuevo'&&!l.pago_id),cuantos=pid=>nuevosDe(pid).reduce((a,l)=>a+Number(l.cantidad),0);
let antesN={},antesC=0;const _render=render;
render=function(){_render();if(S.v!=='comanda'||!S.cuenta){document.body.classList.remove('ped');antesN={};return}
  const ah={};document.querySelectorAll('.prods .prod').forEach(b=>{if(b.classList.contains('off'))return;const id=+b.dataset.add,p=P_(id),n=cuantos(id);ah[id]=n;const d=document.createElement('div');d.className='prod nuevo'+(n?' lleva':'');d.innerHTML=`<button type="button" class="toda" data-add="${id}">${b.innerHTML}</button>${paso(n,`data-menos="${id}"`,`data-add="${id}"`,esc(p.nombre))}`;b.replaceWith(d);if(id in antesN)pasoAnima(d.querySelector('.paso'),antesN[id],n)});antesN=ah;
  const nv=lineasDe(S.cuenta).filter(l=>l.estado==='nuevo').reduce((a,l)=>a+Number(l.cantidad),0);
  $('#sendbar').insertAdjacentHTML('afterbegin',`<button type="button" class="ped-b" data-pedo><span class="ct${nv?'':' cero'}">${nv}</span><span class="tt">por enviar · Total ${q(totalCuenta(S.cuenta))}</span><em>Ver pedido</em></button>`);if(nv!==antesC)anima($('.ped-b .ct'),[{transform:'scale(1.25)'},{transform:'none'}],{duration:200});antesC=nv;
  if(nv)document.querySelectorAll('[data-act=send]').forEach(b=>{b.textContent=b.textContent.replace(/\(\d+\)/,`(${nv})`)});   /* unidades, igual que la barra (hoy cuenta líneas) */
  const c=$('.grid2>.sticky');c.insertAdjacentHTML('afterbegin','<button type="button" class="ped-x" data-pedx>Cerrar</button>');
  c.querySelectorAll('.line').forEach(f=>{const b=f.querySelector('[data-del]');if(b){const id=+b.dataset.del;deslizable(f,()=>quitaL(id,f))}})};
function quitaL(id,fila){const i=D.lineas.findIndex(l=>l.id===id);if(i<0)return;const l={...D.lineas[i]};recoge(fila,()=>{delete TG[claveL(l)];delete DES[id];DEMO.quitar(id);render();tira(`${l.cantidad} × ${l.nombre} quitado`,()=>{D.lineas.splice(i,0,l);TG[claveL(l)]=Number(l.cantidad);render()})})}
const _toast=toast;toast=(m,mal)=>{if(/agregado$/.test(m)&&!mal)return;_toast(m,mal)};   /* el número en la tarjeta ya lo confirma */
document.addEventListener('click',e=>{const b=e.target.closest('[data-menos],[data-pedo],[data-pedx],#main [data-del],#main [data-qm]');if(!b)return;const d=b.dataset;
  if('pedo'in d){document.body.classList.add('ped');anima($('.grid2>.sticky'),[{transform:'translateY(100%)'},{transform:'none'}],{duration:260,easing:'cubic-bezier(.32,.72,0,1)'});anima($('.ped-f'),[{opacity:0},{opacity:1}])}
  else if('pedx'in d){const f=()=>document.body.classList.remove('ped'),a=anima($('.grid2>.sticky'),[{transform:'none'},{transform:'translateY(100%)'}],{duration:180});a?a.onfinish=f:f()}
  else if(d.menos){const l=nuevosDe(+d.menos).pop();if(l){if(Number(l.cantidad)>1)cambiarCant(l.id,-1);else{delete TG[claveL(l)];delete DES[l.id];DEMO.quitar(l.id);render()}}}
  else{const id=+(d.del||d.qm),l=D.lineas.find(x=>x.id===id);if(!l||(d.qm&&Number(l.cantidad)>1))return;quitaL(id,b.closest('.line'))}
  e.stopImmediatePropagation()},true);
addEventListener('keydown',e=>{if(e.key==='Escape')document.body.classList.remove('ped')});
/* anular un plato enviado: el motivo se elige (antes venía uno ya puesto) y se confirma con el gesto */
const _void=voidItem;voidItem=function(l){if(!puede('comanda.anular'))return _void(l);let mot='';
  modal(`<h2>Anular ${l.cantidad} × ${esc(l.nombre)}</h2><div class="sub">Ya se envió a ${l.estacion==='barra'?'Barra':'Cocina'}. Queda registrado quién lo anuló y por qué.</div><div class="g-mot" role="group" aria-label="Motivo">${['El cliente cambió de opinión','Error del mesero','Plato devuelto','Cortesía de la casa'].map(m=>`<button type="button" aria-pressed="false">${m}</button>`).join('')}</div><div id="gh"></div><button type="button" class="g-sale" data-x="1">No anular</button>`);
  const g=gesto($('#gh'),{verbo:'anular',cosa:q(l.precio*l.cantidad),hecho:'Anulado',falta:()=>mot?'':'Elige el motivo',ok:async()=>{close();await hacer(()=>A.anular(l.id,mot),`${l.nombre} anulado`)}});
  $('#modal').onclick=e=>{const b=e.target.closest('button,[data-close]');if(!b)return;if(b.dataset.x||(b.dataset.close&&e.target===b))return close();if(b.closest('.g-mot')){mot=b.textContent;b.parentElement.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b));g.base()}}};
/* anular cobro o factura (Historial): misma ventana, otro botón final */
const _hAn=hAnular;hAnular=function(r,k){_hAn(r,k);const b=$('#modal [data-aok]');if(!b)return;b.parentElement.style.display='none';const h=document.createElement('div');b.parentElement.after(h);
  const g=gesto(h,{verbo:k==='anfac'?'anular la factura':k==='corregir'?'anular y corregir':'anular y devolver',cosa:k==='ancobro'?q(r.total):'',hecho:'Confirmado',falta:()=>$('#amot').value.trim().length>2?'':'Elige o escribe el motivo',ok:()=>b.click()});
  h.insertAdjacentHTML('beforeend','<button type="button" class="g-sale" data-x="1">No anular</button>');$('#modal').addEventListener('click',()=>setTimeout(()=>{g.base();if(!b.isConnected)GEST.vivos.delete(g)}));$('#amot').addEventListener('input',()=>g.base())};
