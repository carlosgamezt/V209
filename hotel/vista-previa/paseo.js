/* NEXA Hotel · PASEO GUIADO del enlace de demostración (solo vista previa, no va a producción).
   Tarjeta oscura junto a la opción resaltada, «Paso N de M», barra de avance, Omitir todo, Anterior y Siguiente.
   Es un <dialog> modal para quedar encima de los diálogos del sistema. Cada paso se registra con registro.js. */
(function(){
  const $=s=>document.querySelector(s);
  const vis=e=>{if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};
  const pick=sel=>{if(!sel)return null;if(typeof sel==='function')return sel();for(const s of sel.split('|')){const l=[...document.querySelectorAll(s)].find(vis);if(l)return l}return null};
  const card=t=>()=>[...document.querySelectorAll('#main .card')].find(c=>{const h=c.querySelector('h2');return h&&h.textContent.trim().startsWith(t)&&vis(c)});
  const nav=k=>`#nav [data-ir="${k}"]|#mobile [data-ir="${k}"]`;
  const tab=(v,t)=>`[data-tab="${v}:${t}"]`;
  const dlgOn=()=>{const d=$('#dlg');return d&&d.open};
  const cerrarDlg=()=>{const d=$('#dlg');if(d&&d.open)d.close()};
  const clic=s=>{const e=pick(s);if(e){e.click();return true}return false};
  const ir_=(v,t)=>{cerrarDlg();if(typeof ir==='function')ir(v,t)};
  const hayCI=()=>!!pick('[data-paso="in"]')||!!(dlgOn()&&$('#dlg #fIn'));
  const abrirCI=()=>{if(!(dlgOn()&&$('#dlg #fIn'))){ir_('inicio');clic('[data-paso="in"]')}};

  /* Pasos: v/tab = pantalla, el = qué se resalta (alternativas con |), antes = acción previa, si = condición */
  const TODOS=[
    {c:1,t:'Bienvenido a Nexa Hotel',d:'Este paseo te muestra todas las opciones del sistema, pantalla por pantalla. Puedes salir cuando quieras con «Omitir todo» o la X y volver a abrirlo con el botón del libro arriba.',antes:()=>ir_('inicio')},
    {t:'Menú principal',d:'Desde aquí entras a cada parte del hotel. Solo aparecen las opciones que el puesto de la persona puede usar.',el:'#nav|#mobile'},
    {t:'Buscador',d:'Escribe el nombre de un huésped, el número de habitación o el código de la reservación y llegas directo.',el:'.gbusca|[data-act="buscarMovil"]'},
    {t:'Avisos',d:'Aquí llegan los avisos del turno: check-in hechos, cobros, habitaciones listas.',el:'#campana'},
    {t:'Inicio',d:'El tablero del turno: lo que tiene que pasar hoy en el hotel.',el:nav('inicio'),antes:()=>ir_('inicio')},
    {c:1,antes:()=>ir_('inicio'),t:'Indicadores del día',d:'Llegadas atendidas, salidas, lo que falta cobrar hoy, ocupación de esta noche y habitaciones por limpiar.',el:'.ini-metrics'},
    {t:'Llegan hoy',d:'Las reservaciones que llegan hoy. Con «Check-in» registras al huésped, cobras y facturas en un solo paso.',el:card('Llegan hoy')},
    {t:'Salen hoy',d:'Quienes salen hoy y cuánto deben. «Check-out» muestra el desglose, cobra lo pendiente y deja la habitación por limpiar.',el:card('Salen hoy')},
    {t:'Ocupación de 14 días',d:'Cómo viene el hotel en las próximas dos semanas, noche por noche.',el:card('Ocupación')},
    {t:'Pendientes del turno',d:'Lo que necesita atención: mantenimiento, llegadas que no se presentaron y pagos por verificar en el banco.',el:card('Pendientes')},
    {t:'Nueva reservación',d:'Crea una reservación desde cualquier pantalla.',el:'[data-act="nuevaRes"]'},
    {t:'Check-in: datos del huésped',d:'Abrimos un check-in de ejemplo. Primero se confirman el huésped y la habitación.',si:hayCI,antes:abrirCI,el:'#dlg .ci-cab|#dlg form'},
    {c:1,t:'Check-in: factura FEL de la SAT',d:'Escribe el NIT o el DPI y el nombre aparece solo. La factura electrónica FEL se certifica en segundos, ahora o al check-out. Sin NIT sale como Consumidor final.',si:hayCI,antes:abrirCI,el:'#dlg .fac-card|#dlg form'},
    {c:1,t:'Check-in: cobro',d:'Toda la estadía o por noches. Efectivo, tarjeta, transferencia, depósito o pago mixto: la última forma se llena sola con lo que falta.',si:hayCI,antes:abrirCI,el:'#dlg #cobLineas|#dlg .cob-cab|#dlg form'},
    {c:1,t:'Hacer check-in',d:'Un solo botón registra la llegada, el cobro y la factura. En la demo nada se cobra de verdad.',si:hayCI,antes:abrirCI,el:'#dlg .ci-pie|#dlg .ci-acc|#dlg button.primary'},
    {t:'Reservaciones',d:'El calendario de todas las habitaciones.',el:nav('reservaciones'),antes:()=>ir_('reservaciones','calendario')},
    {c:1,antes:()=>ir_('reservaciones','calendario'),t:'Calendario',d:'Cada fila es una habitación y cada columna una noche. Toca una noche libre para reservar; toca una reservación para verla.',el:'#resCuerpo'},
    {t:'Lista de reservaciones',d:'Las mismas reservaciones en lista, para buscar y revisar rápido.',el:tab('reservaciones','lista'),antes:()=>ir_('reservaciones','lista')},
    {t:'Formulario de reservación',d:'Habitación, fechas, huésped, teléfono, canal (directo, Booking, WhatsApp…), hora de llegada y anticipo. El total se calcula con la tarifa.',antes:()=>{ir_('reservaciones','calendario');clic('[data-act="nuevaRes"]')},si:()=>!!pick('[data-act="nuevaRes"]'),el:'#dlg #fRes|#dlg form'},
    {t:'Estadías',d:'Los huéspedes que están en el hotel.',el:nav('estadias'),antes:()=>ir_('estadias','encasa')},
    {t:'En casa',d:'Toca una estadía para ver su ficha: consumos, cobros, facturas, traslado de habitación y ampliar noches.',el:tab('estadias','encasa')},
    {t:'Llegadas y salidas',d:'El movimiento de entradas y salidas por día.',el:tab('estadias','movimientos'),antes:()=>ir_('estadias','movimientos')},
    {t:'Huéspedes',d:'El registro de huéspedes con su documento, NIT y correo, para no volver a escribirlos.',el:tab('estadias','huespedes'),antes:()=>ir_('estadias','huespedes')},
    {t:'Facturas de estadías',d:'Las facturas emitidas por estadía, con su número y serie de la SAT.',el:tab('estadias','facturas'),antes:()=>ir_('estadias','facturas')},
    {t:'Habitaciones',d:'El estado de cada habitación.',el:nav('habitaciones'),antes:()=>ir_('habitaciones','cuadricula')},
    {t:'Cuadrícula',d:'Todas las habitaciones por nivel con su color: disponible, ocupada, por limpiar o en mantenimiento.',el:tab('habitaciones','cuadricula')},
    {t:'Disponibles',d:'Solo las libres, para asignar rápido a quien llega sin reservación.',el:tab('habitaciones','disponibles'),antes:()=>ir_('habitaciones','disponibles')},
    {t:'Limpieza',d:'La lista del personal de limpieza: marca «Lista» y recepción la ve disponible al instante.',el:tab('habitaciones','limpieza'),antes:()=>ir_('habitaciones','limpieza')},
    {t:'Mantenimiento',d:'Habitaciones fuera de uso y el motivo.',el:tab('habitaciones','mantenimiento'),antes:()=>ir_('habitaciones','mantenimiento')},
    {t:'Caja',d:'El dinero del turno.',el:nav('caja'),antes:()=>ir_('caja','turno')},
    {t:'Turno de caja',d:'Abre la caja con el fondo inicial y ciérrala contando el efectivo. Nexa calcula la diferencia.',el:tab('caja','turno')},
    {t:'Movimientos',d:'Cada cobro del turno. Las transferencias y depósitos se marcan como verificados cuando aparecen en el banco.',el:tab('caja','movimientos'),antes:()=>ir_('caja','movimientos')},
    {t:'Cierres de caja',d:'El historial de cierres con lo esperado, lo contado y la diferencia.',el:tab('caja','cierres'),antes:()=>ir_('caja','cierres')},
    {t:'Facturas',d:'Todas las facturas: ver, imprimir en ticket o carta, y enviar al cliente.',el:tab('caja','fel'),antes:()=>ir_('caja','fel')},
    {c:1,antes:()=>ir_('caja','fel'),t:'El plus: FEL y WhatsApp en segundos',d:'Nexa factura con FEL de la SAT: la factura se certifica en segundos. Y se envía al WhatsApp del huésped en unos segundos, con monitoreo: ves si fue enviada, entregada y leída.',el:'[data-tab="caja:fel"]'},
    {t:'Recibo por WhatsApp',d:'En esta demo, al cobrar se genera un recibo de Nexa. Con el botón «WhatsApp» del recibo se lo mandas al huésped.',el:'[data-tab="caja:movimientos"]'},
    {t:'Gestión',d:'La configuración del hotel, para el administrador.',el:nav('gestion'),antes:()=>ir_('gestion','hoteles')},
    {t:'Hoteles',d:'Tus hoteles, su nombre y logo. Puedes tener varios en la misma cuenta.',el:tab('gestion','hoteles')},
    {t:'Habitaciones y tipos',d:'Agrega habitaciones, niveles y tipos (Individual, Doble…).',el:tab('gestion','habitaciones'),antes:()=>ir_('gestion','habitaciones')},
    {t:'Tarifas',d:'Precio por tipo de habitación y temporadas con precio especial.',el:tab('gestion','tarifas'),antes:()=>ir_('gestion','tarifas')},
    {t:'Usuarios',d:'Las personas que usan el sistema y su puesto.',el:tab('gestion','usuarios'),antes:()=>ir_('gestion','usuarios')},
    {t:'Permisos',d:'Qué puede hacer cada puesto: Administrador, Recepción, Cajero, Limpieza…',el:tab('gestion','permisos'),antes:()=>ir_('gestion','permisos')},
    {t:'Configuración',d:'Horas de check-in y check-out, factura electrónica y otros ajustes.',el:tab('gestion','config'),antes:()=>ir_('gestion','config')},
    {t:'Cierre del día',d:'Al final del día: llegadas que no se presentaron, cobros y caja. Queda guardado el resumen.',el:nav('cierre'),antes:()=>ir_('cierre')},
    {t:'Reportes',d:'Ocupación, tarifa promedio, ingresos, canales y comparativo. Se pueden exportar.',el:nav('reportes'),antes:()=>ir_('reportes')},
    {c:1,t:'Mi cuenta: ver cada puesto',d:'En la demo puedes cambiar de puesto (Recepción, Cajero, Limpieza…) y ver exactamente lo que ve esa persona.',el:'.rol-sel:not(.nx-tema-sel)',antes:()=>ir_('cuenta')},
    {t:'Apariencia',d:'Modo claro, oscuro o automático según el teléfono.',el:'.nx-tema-sel'},
    {c:1,t:'¡Listo!',d:'Ahora pruébalo tú: haz un check-in, cobra y manda el recibo por WhatsApp. Nada se guarda ni se cobra. Empieza con 1 mes de prueba gratis, sin compromiso. Carlos Gámez · Nexa FEL · Tel. 4226 5795.',antes:()=>ir_('inicio'),fin:1}
  ];

  const css=document.createElement('style');css.textContent=`
  .px-root{position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:visible;z-index:2147483000;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}
  .px-root::backdrop,html[data-tema] dialog.px-root::backdrop{background:transparent!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}
  /* las hojas de Nexa (claro y oscuro) dan estilo a todo <dialog> y <button>: aquí se fijan los del paseo */
  dialog.px-root,html[data-tema] dialog.px-root{background:transparent!important;border:0!important;box-shadow:none!important;padding:0!important;color:#fff!important;max-width:none!important;max-height:none!important;width:100vw!important;height:100vh!important;border-radius:0!important;transform:none!important;animation:none!important;overflow:visible!important}
  .px-root .px-pie button,.px-root .px-x,.px-root .px-otra{box-shadow:none!important;min-height:36px;font-family:inherit!important}
  .px-root .px-sig{background:#0071E3!important;color:#fff!important;border:0!important}
  .px-root .px-ant{background:rgba(255,255,255,.12)!important;color:#fff!important;border:0!important}
  .px-root .px-omit{background:none!important;color:#9fb3d9!important;border:0!important}
  .px-root .px-x{background:none!important;color:#9fb3d9!important;border:0!important;min-height:0}
  .px-root .px-otra{background:none!important;color:#fff!important;border:1px solid rgba(255,255,255,.25)!important}
  .px-root.px-sin{background:rgba(0,0,0,.45)!important}
  .px-anillo{position:fixed;border-radius:12px;border:2px solid #0071E3;box-shadow:0 0 0 4px rgba(0,113,227,.25),0 0 0 9999px rgba(0,0,0,.45);pointer-events:none;transition:all .25s cubic-bezier(.2,.8,.2,1)}
  html[data-tema=oscuro] .px-card{background:#16213a;border-color:rgba(255,255,255,.18)}
  html[data-tema=oscuro] .px-anillo{box-shadow:0 0 0 4px rgba(90,169,255,.35),0 0 0 9999px rgba(0,0,0,.6);border-color:#5daeff}
  .px-card{position:fixed;width:340px;max-width:calc(100vw - 24px);background:#16213a;color:#fff;border-radius:16px;padding:16px 18px 14px;box-shadow:0 18px 50px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.08);transition:top .25s cubic-bezier(.2,.8,.2,1),left .25s cubic-bezier(.2,.8,.2,1)}
  .px-top{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:600;letter-spacing:.06em;color:#9fb3d9}
  .px-top svg{width:16px;height:16px;stroke:#5aa9ff;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  .px-x{margin-left:auto;background:none;border:0;color:#9fb3d9;font-size:20px;line-height:1;cursor:pointer;padding:2px 4px;min-height:0}
  .px-barra{height:4px;border-radius:4px;background:rgba(255,255,255,.12);margin:10px 0 12px;overflow:hidden}.px-barra i{display:block;height:100%;background:#0071E3;border-radius:4px;transition:width .25s}
  .px-card h3{font-size:17px;margin:0 0 6px;font-weight:700;letter-spacing:-.01em;color:#fff}
  .px-card p{font-size:14px;line-height:1.45;margin:0 0 14px;color:#d6def0}
  .px-pie{display:flex;align-items:center;gap:8px}
  .px-pie button{font:inherit;font-size:14px;border-radius:10px;padding:8px 12px;cursor:pointer;min-height:36px}
  .px-omit{background:none;border:0;color:#9fb3d9;padding-left:0!important;margin-right:auto}
  .px-ant{background:rgba(255,255,255,.1);border:0;color:#fff}.px-ant[disabled]{opacity:.35;cursor:default}
  .px-sig{background:#0071E3;border:0;color:#fff;font-weight:600}
  .px-ab{display:inline-grid;place-items:center}
  .px-cta{display:grid;gap:8px;margin:0 0 12px}.px-cta[hidden]{display:none}
  .px-wa{display:flex;align-items:center;justify-content:center;gap:9px;text-align:center;background:#1a7f37;color:#fff;font-weight:600;border-radius:10px;padding:11px 12px;text-decoration:none;font-size:15px}
  .px-wa .wa-ic{width:22px;height:22px;flex:none}
  .px-otra{background:none;border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:10px;padding:9px;font:inherit;font-size:14px;cursor:pointer}
  @media (max-width:640px){.px-card{left:12px!important;right:12px;width:auto}}
  @media (prefers-reduced-motion:reduce){.px-anillo,.px-card,.px-barra i{transition:none}}`;
  document.head.appendChild(css);

  let i=0,root,anillo,cardEl,act=false,obs=null,P=TODOS,modo='completo';
  const abrirWa=(u,n)=>{try{window.__hotDemo&&window.__hotDemo.push('a',n);window.__hotDemo&&window.__hotDemo.enviar&&window.__hotDemo.enviar()}catch(_){}if(matchMedia('(pointer:coarse)').matches)location.href=u;else window.open(u,'_blank','noopener')};
  const reg=n=>{try{window.__hotDemo&&window.__hotDemo.push('a',n)}catch(_){}};
  const libro='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M4 19V5 M8 7h7"/></svg>';
  /* el paseo es un <dialog> modal: al abrirse después de otro diálogo queda encima y es lo único que se puede tocar */
  const subir=()=>{try{if(root.open)root.close();root.showModal()}catch(_){}};

  function montar(){
    root=document.createElement('dialog');root.className='px-root';root.setAttribute('aria-labelledby','pxT');
    root.addEventListener('cancel',e=>{e.preventDefault();cerrar('cerrar')});
    root.innerHTML=`<div class="px-anillo" hidden></div><div class="px-card"><div class="px-top">${libro}<span id="pxN"></span><button type="button" class="px-x" aria-label="Cerrar paseo">×</button></div><div class="px-barra"><i></i></div><h3 id="pxT"></h3><p id="pxD"></p><div class="px-cta" hidden><a class="px-wa" target="_blank" rel="noopener" href="https://wa.me/50242265795?text=Hola%20Carlos%2C%20vi%20la%20demo%20de%20Nexa%20Hotel%20y%20quiero%20mi%20mes%20de%20prueba%20gratis"><svg class="wa-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.4 4.8 4.9-1.3A9.8 9.8 0 1 0 12 2.2z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M8.6 7.3c.3-.3.8-.3 1 .1l1 1.6c.2.3.1.7-.1.9l-.6.6c.6 1.3 1.6 2.3 2.9 2.9l.6-.6c.2-.2.6-.3.9-.1l1.6 1c.4.2.4.7.1 1l-.8.8c-.6.6-1.6.8-2.4.4-2-1-3.7-2.7-4.7-4.7-.4-.8-.2-1.8.4-2.4z" fill="currentColor"/></svg><span>Quiero mi mes gratis</span></a><button type="button" class="px-otra">Ver el paseo completo</button></div><div class="px-pie"><button type="button" class="px-omit">Omitir todo</button><button type="button" class="px-ant">‹ Anterior</button><button type="button" class="px-sig">Siguiente ›</button></div></div>`;
    document.body.appendChild(root);anillo=root.querySelector('.px-anillo');cardEl=root.querySelector('.px-card');
    root.querySelector('.px-x').onclick=()=>cerrar('cerrar');root.querySelector('.px-omit').onclick=()=>cerrar('omitir');
    root.querySelector('.px-ant').onclick=()=>mover(-1);root.querySelector('.px-wa').onclick=e=>{e.preventDefault();abrirWa(e.currentTarget.href,'cta:whatsapp paseo')};root.querySelector('.px-otra').onclick=()=>{cerrar('fin');iniciar('completo')};root.querySelector('.px-sig').onclick=()=>mover(1);
  }
  function ubicar(el){
    const W=innerWidth,H=innerHeight,m=12;
    if(!el){anillo.hidden=true;root.classList.add('px-sin');const c=cardEl.getBoundingClientRect();cardEl.style.left=Math.max(m,(W-c.width)/2)+'px';cardEl.style.top=Math.max(m,(H-c.height)/2)+'px';return}
    root.classList.remove('px-sin');anillo.hidden=false;
    let r=el.getBoundingClientRect();const pad=6;
    const top=Math.max(4,r.top-pad),left=Math.max(4,r.left-pad),bot=Math.min(H-4,r.bottom+pad),der=Math.min(W-4,r.right+pad);
    Object.assign(anillo.style,{top:top+'px',left:left+'px',width:Math.max(0,der-left)+'px',height:Math.max(0,bot-top)+'px'});
    const c=cardEl.getBoundingClientRect(),cw=c.width,ch=c.height;let x,y;
    if(W<=640){x=m;y=(top+bot)/2>H/2?Math.max(m,top-ch-m):Math.min(H-ch-m,bot+m);if(y+ch>H-m||y<m)y=(top+bot)/2>H/2?m:H-ch-m}
    else if(der+m+cw<=W-m&&(der-left)<W*.5){x=der+m;y=Math.min(Math.max(m,top),H-ch-m)}
    else if(bot+m+ch<=H-m){y=bot+m;x=Math.min(Math.max(m,left),W-cw-m)}
    else if(top-m-ch>=m){y=top-m-ch;x=Math.min(Math.max(m,left),W-cw-m)}
    else if(left-m-cw>=m){x=left-m-cw;y=Math.min(Math.max(m,top),H-ch-m)}
    else{x=Math.max(m,(W-cw)/2);y=H-ch-m}
    cardEl.style.left=x+'px';cardEl.style.top=y+'px';
  }
  let elAct=null;
  function pintar(){
    const p=P[i];
    try{if(p.antes)p.antes()}catch(_){}
    subir();
    const tot=P.length;
    root.querySelector('#pxN').textContent=`PASO ${i+1} DE ${tot}`;
    root.querySelector('.px-barra i').style.width=Math.round((i+1)*100/tot)+'%';
    root.querySelector('#pxT').textContent=p.t;root.querySelector('#pxD').textContent=(i===0&&modo==='corto')?'Paseo rápido: en 2 minutos ves lo más importante, el check-in con factura FEL y el envío por WhatsApp. Puedes salir cuando quieras.':p.d;
    const cta=root.querySelector('.px-cta');cta.hidden=!p.fin;
    root.querySelector('.px-ant').disabled=i===0;
    root.querySelector('.px-sig').textContent=p.fin?'Terminar':'Siguiente ›';
    requestAnimationFrame(()=>{
      elAct=p.el?(pick(p.el)||pick('#dlg[open] form|#main .heading')):null;
      if(elAct){const r=elAct.getBoundingClientRect();if(r.top<70||r.bottom>innerHeight-90)elAct.scrollIntoView({block:'center',behavior:'auto'})}
      requestAnimationFrame(()=>ubicar(elAct));
      root.querySelector('.px-sig').focus({preventScroll:true});
    });
    reg('paseo:paso '+(i+1));
  }
  function mover(d){
    let j=i+d;
    const ok=q=>{if(!q.si)return true;try{return q.si()}catch(_){return false}};
    while(j>=0&&j<P.length&&!ok(P[j]))j+=d;
    if(j>=P.length||(P[i].fin&&d>0)){cerrar('fin');return}
    if(j<0)return;
    i=j;pintar();
  }
  function cerrar(como){
    if(!act)return;act=false;if(obs){obs.disconnect();obs=null}cerrarDlg();
    try{if(root.open)root.close()}catch(_){}root.remove();root=null;
    removeEventListener('resize',re);removeEventListener('scroll',re,true);removeEventListener('keydown',tecla,true);
    reg(como==='fin'?'paseo:terminado':'paseo:'+como+' en '+(i+1));
    try{sessionStorage.setItem('hotDemoPaseo','1')}catch(_){}
    if(como!=='fin'&&typeof ir==='function')ir('inicio');
  }
  const re=()=>{if(act)ubicar(elAct&&document.contains(elAct)?elAct:null)};
  const tecla=e=>{if(!act)return;if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cerrar('cerrar')}else if(e.key==='ArrowRight'){e.preventDefault();mover(1)}else if(e.key==='ArrowLeft'){e.preventDefault();mover(-1)}};
  function iniciar(m){
    if(act)return;act=true;i=0;modo=m==='corto'?'corto':'completo';P=modo==='corto'?TODOS.filter(p=>p.c):TODOS;
    /* el paseo recorre todo: se ve como Administrador */
    try{if(typeof S!=='undefined'&&S.rol!=='administrador'){ir('cuenta');clic('[data-rol="administrador"]')}}catch(_){}
    montar();addEventListener('resize',re);addEventListener('scroll',re,true);addEventListener('keydown',tecla,true);
    /* si un diálogo se abre después (clic asíncrono), el paseo vuelve a quedar encima */
    const d=$('#dlg');if(d){obs=new MutationObserver(()=>{if(act&&d.open){subir();requestAnimationFrame(()=>ubicar(elAct&&document.contains(elAct)?elAct:null))}});obs.observe(d,{attributes:true,attributeFilter:['open']})}
    reg('paseo:iniciar '+modo);pintar();
  }
  window.hotPaseo={iniciar,cerrar,pasos:TODOS.length,corto:TODOS.filter(p=>p.c).length};

  /* botón del libro en la barra superior */
  function boton(){
    const der=$('.cab-der');if(!der||$('#pxBtn'))return;
    const b=document.createElement('button');b.type='button';b.id='pxBtn';b.className='icono px-ab';b.setAttribute('aria-label','Paseo guiado');b.title='Paseo guiado';
    b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M4 19V5 M8 7h7"/></svg>';
    b.onclick=()=>iniciar('corto');der.insertBefore(b,$('#campana')||der.firstChild);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boton);else boton();
})();
