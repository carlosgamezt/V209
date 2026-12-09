/* NEXA Hotel · tarjeta de bienvenida del ENLACE DE DEMOSTRACIÓN (solo vista previa). Explica que los datos son ficticios, cómo probar y la oferta (el aviso de registro de uso se quitó a pedido de Carlos: el monitoreo es interno). */
(function(){
  try{if(sessionStorage.getItem('hotDemoBienv'))return}catch(_){}
  const d=document.createElement('div');d.className='demo-bienv';d.setAttribute('role','dialog');d.setAttribute('aria-modal','true');d.setAttribute('aria-labelledby','demoBienvT');
  const C=window.DEMO_C||{},NOMC=C.nombre||'Hotel Del Río',LOGO=C.logo||'marcas/hotel-del-rio/logo.svg',NH=C.habs||12;
  d.innerHTML=`<div class="demo-card"><img src="${LOGO}" alt="${NOMC}" class="demo-logo"><span class="demo-gratis">1 mes de prueba gratis · sin compromiso</span><h2 id="demoBienvT">Tu hotel en orden, con factura FEL y WhatsApp en segundos</h2>
  <p>Así se vería Nexa Hotel en <b>${NOMC}</b>, con ${NH} habitaciones y sus tarifas. Los datos son <b>ficticios</b>: prueba todo con confianza, nada se guarda ni se cobra.</p>
  <div class="demo-tres"><div><b>FEL</b><span>Factura de la SAT certificada en segundos</span></div><div><b>WhatsApp</b><span>Llega al huésped en segundos, con entregado y leído</span></div><div><b>Todo</b><span>Reservas, check-in, caja y limpieza en el teléfono</span></div></div>
  <button type="button" class="primary demo-paseo">Paseo rápido · 2 minutos</button><button type="button" class="demo-completo">Paseo completo</button><button type="button" class="demo-ok">Explorar por mi cuenta</button></div>`;
  const css=document.createElement('style');css.textContent=`.demo-bienv{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:20px;background:rgba(0,0,0,.35);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
  .demo-card{background:#fff;color:#1d1d1f;max-width:440px;width:100%;border-radius:22px;padding:26px 24px;box-shadow:0 20px 60px rgba(0,0,0,.25);font-family:inherit}
  .demo-logo{height:44px;display:block;margin-bottom:14px}.demo-card h2{font-size:22px;margin:0 0 10px;letter-spacing:-.01em}.demo-card p{margin:0 0 12px;line-height:1.45}
  .demo-gratis{display:inline-block;background:#e9f8ee;color:#146c2e;border-radius:20px;padding:5px 12px;font-size:13px;font-weight:600;margin-bottom:10px}.demo-tres{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:4px 0 14px}.demo-tres div{background:#f5f5f7;border-radius:14px;padding:10px}.demo-tres b{display:block;font-size:14px;color:#0071E3}.demo-tres span{font-size:12px;line-height:1.35;display:block;margin-top:2px;opacity:.8}.demo-nota{font-size:12px;opacity:.6;margin:12px 0 0!important;text-align:center}.demo-ok,.demo-paseo,.demo-completo{width:100%;margin-top:8px;min-height:46px}.demo-ok{background:none;border:0;color:#0071E3;min-height:40px}`;
  css.textContent+=`
  html[data-tema=oscuro] .demo-bienv{background:rgba(0,0,0,.6)}
  html[data-tema=oscuro] .demo-card{background:#1c1c1e;color:#f5f5f7;box-shadow:0 20px 60px rgba(0,0,0,.6);border:1px solid #38383a}
  html[data-tema=oscuro] .demo-card p{color:#d1d1d6}html[data-tema=oscuro] .demo-card b{color:#fff}
  html[data-tema=oscuro] .demo-tres div{background:#2c2c2e}html[data-tema=oscuro] .demo-tres b{color:#5daeff}html[data-tema=oscuro] .demo-tres span{color:#d1d1d6;opacity:1}
  html[data-tema=oscuro] .demo-gratis{background:#0f3a1e;color:#8fe3a8}
  html[data-tema=oscuro] .demo-completo{background:#2c2c2e;color:#f5f5f7;border:1px solid #48484a}
  html[data-tema=oscuro] .demo-ok{color:#5daeff;background:none;border:0}html[data-tema=oscuro] .demo-nota{color:#aeaeb2;opacity:1}
  html[data-tema=oscuro] .demo-logo{background:#fff;border-radius:12px;padding:4px}`;
  document.head.appendChild(css);document.body.appendChild(d);const b=d.querySelector('.demo-ok'),bp=d.querySelector('.demo-paseo'),bc=d.querySelector('.demo-completo');bp.focus();
  const fin=n=>{d.remove();try{sessionStorage.setItem('hotDemoBienv','1')}catch(_){}if(window.__hotDemo)window.__hotDemo.push('a','bienvenida:'+n)};
  b.onclick=()=>fin('empezar');
  bp.onclick=()=>{fin('paseo corto');if(window.hotPaseo)window.hotPaseo.iniciar('corto')};
  bc.onclick=()=>{fin('paseo completo');if(window.hotPaseo)window.hotPaseo.iniciar('completo')};
})();
(function(){
  /* franja superior: botón de venta siempre visible */
  const av=document.getElementById('aviso');
  if(av&&!document.getElementById('demoCta')){const a=document.createElement('a');a.id='demoCta';a.target='_blank';a.rel='noopener';a.href='https://wa.me/50242265795?text=Hola%20Carlos%2C%20vi%20la%20demo%20de%20Nexa%20Hotel%20y%20quiero%20mi%20mes%20de%20prueba%20gratis';a.innerHTML='<svg class="wa-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.4 4.8 4.9-1.3A9.8 9.8 0 1 0 12 2.2z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M8.6 7.3c.3-.3.8-.3 1 .1l1 1.6c.2.3.1.7-.1.9l-.6.6c.6 1.3 1.6 2.3 2.9 2.9l.6-.6c.2-.2.6-.3.9-.1l1.6 1c.4.2.4.7.1 1l-.8.8c-.6.6-1.6.8-2.4.4-2-1-3.7-2.7-4.7-4.7-.4-.8-.2-1.8.4-2.4z" fill="currentColor"/></svg><span>Quiero mi mes gratis</span>';const abrirWa=(u,n)=>{try{window.__hotDemo&&window.__hotDemo.push('a',n);window.__hotDemo&&window.__hotDemo.enviar&&window.__hotDemo.enviar()}catch(_){}if(matchMedia('(pointer:coarse)').matches)location.href=u;else window.open(u,'_blank','noopener')};a.onclick=e=>{e.preventDefault();abrirWa(a.href,'cta:whatsapp franja')};
    const st=document.createElement('style');st.textContent='#demoCta{display:inline-flex;align-items:center;gap:6px;vertical-align:middle;margin-left:10px;color:#fff;background:#1a7f37;border-radius:14px;padding:3px 10px;font-weight:600;text-decoration:none;white-space:nowrap}#demoCta .wa-ic{width:16px;height:16px}';document.head.appendChild(st);
    const pon=()=>{if(!document.getElementById('demoCta'))av.appendChild(a)};pon();new MutationObserver(pon).observe(av,{childList:true})}
})();
