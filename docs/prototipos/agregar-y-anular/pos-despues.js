/* DESPUÉS · POS. El lector y la búsqueda siguen igual; la lista se queda abierta y lo quitado se puede deshacer. */
document.body.classList.add('despos');let antesP={};
pintaResultados=function(){const r=$('#res');if(!r)return;const m=S.q.match(/^\s*\d+(?:[.,]\d+)?\s*\*\s*(.*)$/),t=m?m[1]:S.q;if(t.trim().length<2){r.innerHTML='';antesP={};return}
  const L=buscar(t),ah={};S.sel=Math.min(S.sel,Math.max(L.length-1,0));
  r.innerHTML=`<div class="res">${L.map((p,i)=>{const c=S.cart.find(x=>x.id===p.id),n=c?c.q:0,e=exDe(p.id),hay=r2(e.existencia-n);ah[p.id]=n;return `<div class="it${i===S.sel?' sel':''}" data-p="${p.id}"><button type="button" class="toda" data-add="${p.id}"><b>${esc(p.nombre)}</b><div class="gl"${hay<0?' style="color:var(--bad)"':''}>${n?'Quedan':'Hay'} ${hay}${e.minimo>0&&hay<=e.minimo?' · bajo mínimo':''}</div></button><span class="money" style="font-weight:600">${Q(p.precio)}</span>${paso(n,`data-dec="${p.id}"`,`data-add="${p.id}"`,esc(p.nombre))}</div>`}).join('')||`<div class="vacio">Sin coincidencias para «${esc(t)}».</div>`}<div class="cie"><span>La lista sigue abierta para agregar varios</span><button type="button" data-cie>Listo</button></div></div>`;
  for(const id in ah)if(id in antesP)pasoAnima(r.querySelector(`[data-p="${id}"] .paso`),antesP[id],ah[id]);antesP=ah};
const marcaQ=()=>{const i=$('#q');if(i&&document.activeElement===i&&S.q)i.select()};   /* lo siguiente que se escriba o escanee reemplaza la búsqueda */
document.addEventListener('focusin',e=>{if(e.target.id==='q')setTimeout(marcaQ)});
function quitaP(c0,txt,fila,q0){recoge(fila,()=>{S.cart=c0.filter(l=>q0&&l.id!==q0);render();tira(txt,()=>{S.cart=c0;render()})})}
document.addEventListener('click',e=>{const b=e.target.closest('#view [data-add],#view [data-dec],#view [data-quitar],#view [data-act=vaciar],[data-cie]');if(!b||S.tab!=='vender')return;const d=b.dataset,c0=S.cart.map(l=>({...l}));
  if('cie'in d){S.q='';render()}
  else if(d.act){quitaP(c0,`Venta vaciada: ${c0.length} ${c0.length===1?'producto':'productos'}`,null)}
  else if(d.quitar)quitaP(c0,`${prod(+d.quitar).nombre} quitado`,b.closest('.ln'),+d.quitar);
  else{const id=+(d.add||d.dec),l=S.cart.find(x=>x.id===id);
    if(d.add){if(l){l.q=r2(l.q+1);S.ult=id}else agregar(id,1);if(b.closest('#res'))pitido(true)}   /* la línea ya no salta de lugar al tocar + */
    else if(l){if(l.q<=1&&!b.closest('#res')){quitaP(c0,`${prod(id).nombre} quitado`,b.closest('.ln'),id);e.stopImmediatePropagation();return}l.q=r2(l.q-1);if(l.q<=0)S.cart=S.cart.filter(x=>x!==l)}
    render();marcaQ()}
  e.stopImmediatePropagation();e.preventDefault()},true);
const _fAn=formAnular;formAnular=function(v){_fAn(v);const f=$('#fAnular'),m=f.querySelector('[name=m]'),pie_=f.querySelector('[type=submit]').parentElement,h=document.createElement('div');pie_.remove();
  f.querySelector('h2').textContent=`Anular ${v.numero} · ${Q(v.total)}`;m.required=true;m.placeholder='O escribe otro motivo';m.insertAdjacentHTML('beforebegin',`<div class="g-mot" role="group" aria-label="Motivo" style="margin-bottom:10px">${['Se cobró dos veces','Producto equivocado','El cliente se arrepintió'].map(x=>`<button type="button" aria-pressed="false">${x}</button>`).join('')}</div>`);
  f.append(h);const marca=()=>{f.querySelectorAll('.g-mot button').forEach(x=>x.setAttribute('aria-pressed',x.textContent===m.value));g.base()};
  const g=gesto(h,{verbo:'anular la venta',hecho:'Confirmado',falta:()=>m.value.trim().length<3?'Elige o escribe el motivo':f.checkValidity()?'':'Falta la clave del encargado',ok:()=>f.requestSubmit()});h.insertAdjacentHTML('beforeend','<button type="button" class="g-sale" data-act="cerrar">No anular</button>');
  f.addEventListener('input',marca);f.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT')e.preventDefault()});f.querySelector('.g-mot').onclick=e=>{const b=e.target.closest('button');if(b){m.value=b.textContent;marca()}};if(document.activeElement===m)m.blur()};
