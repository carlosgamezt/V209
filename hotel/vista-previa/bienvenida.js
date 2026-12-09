/* NEXA Hotel · tarjeta de bienvenida del ENLACE DE DEMOSTRACIÓN (solo vista previa). Explica que los datos son ficticios, cómo probar cada puesto y qué se registra. */
(function(){
  try{if(sessionStorage.getItem('hotDemoBienv'))return}catch(_){}
  const d=document.createElement('div');d.className='demo-bienv';d.setAttribute('role','dialog');d.setAttribute('aria-modal','true');d.setAttribute('aria-labelledby','demoBienvT');
  d.innerHTML=`<div class="demo-card"><img src="marcas/hotel-del-rio/logo.svg" alt="Hotel Del Río" class="demo-logo"><h2 id="demoBienvT">Demostración de Nexa Hotel</h2>
  <p>Así se vería el sistema de <b>Hotel Del Río</b>, con sus 12 habitaciones y tarifas. Los huéspedes, cobros y facturas son <b>ficticios</b>: puedes probar todo con confianza, nada se guarda ni se cobra.</p>
  <ul><li><b>El plus:</b> factura electrónica FEL de la SAT certificada en segundos y envío por WhatsApp en segundos, con monitoreo de entregado y leído.</li><li><b>Reservar:</b> en Reservaciones toca una noche libre del calendario.</li><li><b>Check-in y check-out:</b> desde Inicio, «Llegan hoy» y «Salen hoy».</li><li><b>Paseo guiado:</b> te muestra todas las opciones; vuelve a abrirlo con el libro de arriba.</li><li><b>Cada puesto:</b> en Mi cuenta elige Recepción, Cajero o Limpieza para ver lo que ve esa persona.</li></ul>
  <p class="demo-gratis"><b>1 mes de prueba gratis</b>, sin compromiso.</p><p class="demo-nota">Para mejorar la demostración se registra qué pantallas se usan y cuánto tiempo, sin datos personales.</p><button type="button" class="primary demo-paseo">Hacer el paseo guiado</button><button type="button" class="demo-ok">Empezar sin paseo</button></div>`;
  const css=document.createElement('style');css.textContent=`.demo-bienv{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:20px;background:rgba(0,0,0,.35);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
  .demo-card{background:var(--bg-elev,#fff);color:inherit;max-width:440px;width:100%;border-radius:22px;padding:26px 24px;box-shadow:0 20px 60px rgba(0,0,0,.25);font-family:inherit}
  .demo-logo{height:44px;display:block;margin-bottom:14px}.demo-card h2{font-size:22px;margin:0 0 10px;letter-spacing:-.01em}.demo-card p{margin:0 0 12px;line-height:1.45}
  .demo-card ul{margin:0 0 12px;padding-left:18px;line-height:1.5}.demo-gratis{background:#e9f8ee;color:#146c2e;border-radius:12px;padding:8px 12px;font-size:14px}.demo-nota{font-size:13px;opacity:.7}.demo-ok,.demo-paseo{width:100%;margin-top:8px;min-height:46px}`;
  document.head.appendChild(css);document.body.appendChild(d);const b=d.querySelector('.demo-ok'),bp=d.querySelector('.demo-paseo');bp.focus();
  const fin=n=>{d.remove();try{sessionStorage.setItem('hotDemoBienv','1')}catch(_){}if(window.__hotDemo)window.__hotDemo.push('a','bienvenida:'+n)};
  b.onclick=()=>fin('empezar');
  bp.onclick=()=>{fin('paseo');if(window.hotPaseo)window.hotPaseo.iniciar()};
})();
