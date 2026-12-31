/* NEXA · Mantener presionado para eliminar o anular, «Deshacer» y − n + (v737, Carlos 31-dic-2026: «Me gustaría mantener presionado para eliminar»).
   Regla: lo que se puede recuperar se quita y sale «Deshacer» 6 s; lo que NO se puede recuperar pide el motivo y mantener presionado 1 s (soltar antes no cambia nada).
   Solo dibuja y mide el toque en el dispositivo: no hace ninguna consulta. Cada app pasa su propia función en «ok».
   Teclado: Espacio o Enter sostenidos. «Reducir movimiento»: sin animaciones (el segundo de espera se conserva: es la protección). */
(function () {
  if (window.NXG) return;
  var css = ':root{--nxg-rojo:#d70015;--nxg-suave:#ffebee;--nxg-tx:#1d1d1f;--nxg-tx2:#6e6e73;--nxg-lin:#d2d2d7;--nxg-campo:#f0f0f3;--nxg-tar:#fff;--nxg-azul:#0066cc;--nxg-az:#e8f1fc}'
    + 'html[data-tema=oscuro]{--nxg-rojo:#ff8179;--nxg-suave:#3a1518;--nxg-tx:#f5f5f7;--nxg-tx2:#a1a1a6;--nxg-lin:#48484a;--nxg-campo:#2c2c2e;--nxg-tar:#1c1c1e;--nxg-azul:#5daeff;--nxg-az:#12283f}'
    /* control */
    + '.nxg{--p:0;position:relative;display:block;width:100%;height:54px;margin:14px 0 0;padding:0;border:0!important;border-radius:14px!important;background:var(--nxg-suave)!important;color:var(--nxg-rojo)!important;font:600 16px/1.15 inherit;font-family:inherit;overflow:hidden;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:none;transform:none!important;box-shadow:none!important;cursor:pointer}'
    + '.nxg-c{position:absolute;inset:0;display:grid;place-items:center;padding:0 10px;text-align:center;line-height:1.15;font-size:16px;font-weight:600}'
    + '.nxg-r{background:#d70015!important;color:#fff!important;clip-path:inset(0 calc(100% - var(--p)*100%) 0 0)}.nxg-r .nxg-t{color:#fff!important}'
    + '.nxg.nxg-no{background:var(--nxg-campo)!important;color:var(--nxg-tx2)!important;cursor:default}.nxg-no .nxg-r{display:none}'
    + '.nxg:focus-visible{outline:2px solid #0071e3;outline-offset:2px}'
    + '.nxg-sale{display:block;width:100%;min-height:46px;margin:8px 0 0;border:0!important;border-radius:12px!important;background:none!important;box-shadow:none!important;color:var(--nxg-azul)!important;font-family:inherit;font-size:16px;font-weight:600;cursor:pointer}'
    + '.nxg-mot{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 4px}.nxg-mot button{min-height:44px;padding:0 14px;border:1px solid var(--nxg-lin)!important;border-radius:999px!important;background:var(--nxg-tar)!important;color:var(--nxg-tx)!important;font-family:inherit;font-size:14.5px;font-weight:500;cursor:pointer}'
    + '.nxg-mot button[aria-pressed=true]{background:#0071e3!important;border-color:#0071e3!important;color:#fff!important}'
    /* deshacer */
    + '.nxt{position:fixed;z-index:80;left:50%;transform:translateX(-50%);bottom:28px;display:flex;align-items:center;gap:6px;max-width:calc(100% - 24px);min-height:50px;padding:0 6px 0 18px;border-radius:999px;background:#1d1d1f!important;color:#fff!important;font-size:14.5px;font-weight:600;box-shadow:0 8px 28px rgba(0,0,0,.24)}'
    + '.nxt span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.nxt button{flex:none;min-height:44px;padding:0 14px;border:0!important;border-radius:999px;background:none!important;color:#7cc0ff!important;font-family:inherit;font-size:14.5px;font-weight:700;cursor:pointer}'
    + 'html[data-tema=oscuro] .nxt{background:#f5f5f7!important;color:#1d1d1f!important}html[data-tema=oscuro] .nxt button{color:#0066cc!important}'
    /* − n + */
    + '.nxp{display:inline-flex;align-items:center;justify-content:space-between;height:40px;border-radius:20px;background:var(--nxg-az);color:var(--nxg-tx)}'
    + '.nxp b{min-width:24px;text-align:center;font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}'
    + '.nxp button{position:relative;width:40px;height:40px;padding:0;border:0!important;border-radius:50%;background:none!important;color:var(--nxg-azul)!important;font-family:inherit;font-size:22px;font-weight:600;line-height:1;cursor:pointer}'
    + '.nxp button::after{content:"";position:absolute;inset:-4px -2px}.nxp button:last-child{background:#0071e3!important;color:#fff!important}'
    /* deslizar una fila para quitarla (recuperable) */
    + '.nxd{position:relative;touch-action:pan-y;--dx:0px}.nxd>*{transform:translateX(var(--dx))}'
    + '.nxd::after{content:"Quitar";position:absolute;right:0;top:0;bottom:0;width:calc(var(--dx)*-1);overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--nxg-suave);color:var(--nxg-rojo);font-weight:600;font-size:14px;border-radius:10px}.nxd.pasa::after{background:#d70015;color:#fff}'
    /* hoja de confirmación propia (Arqueos) */
    + '.nxh{position:fixed;inset:0;z-index:300;background:rgba(0,0,0,.42);display:grid;place-items:center;padding:16px}html[data-tema=oscuro] .nxh{background:rgba(0,0,0,.62)}'
    + '.nxh>div{width:100%;max-width:440px;max-height:92vh;max-height:92dvh;overflow:auto;box-sizing:border-box;background:var(--nxg-tar);color:var(--nxg-tx);border-radius:22px;padding:22px;box-shadow:0 20px 60px rgba(0,0,0,.28)}'
    + '.nxh h2{margin:0 0 6px;font-size:20px;line-height:1.25;color:var(--nxg-tx)}.nxh p{margin:0 0 14px;font-size:15px;line-height:1.45;color:var(--nxg-tx2)}'
    + '.nxh dl{margin:0 0 16px}.nxh dl div{display:flex;justify-content:space-between;gap:16px;padding:9px 0;border-bottom:1px solid var(--nxg-lin);font-size:15px}.nxh dt{color:var(--nxg-tx2)}.nxh dd{margin:0;font-weight:600;text-align:right}'
    + '.nxh input{display:block;width:100%;box-sizing:border-box;min-height:46px;margin:10px 0 0;padding:0 14px;border:1px solid var(--nxg-lin)!important;border-radius:12px!important;background:var(--nxg-tar)!important;color:var(--nxg-tx)!important;font-family:inherit;font-size:16px}'
    + '@media(max-width:640px){.nxh{padding:0;place-items:end stretch}.nxh>div{max-width:none;border-radius:22px 22px 0 0;padding-bottom:calc(20px + env(safe-area-inset-bottom,0px))}}'
    + '@media print{.nxt,.nxh{display:none!important}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const MS = 1000;
  const calma = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
  const anima = (el, k, o) => el && el.animate && !calma() ? el.animate(k, { easing: 'cubic-bezier(.2,.8,.2,1)', duration: 200, ...o }) : null;

  /* o = {verbo:'anular', cosa:'Q95.00', hecho:'Anulado', falta:()=>'Elige el motivo' o '', ok:fn}. Devuelve {base, arma}: base() tras cambiar el motivo; arma() si la acción falló y se puede repetir */
  function gesto(host, o) {
    let p = 0, raf = 0, act = false, listo = false, av = 0; const el = document.createElement('button'); el.type = 'button'; el.dataset.gesto = '1';
    const pinta = v => { p = Math.max(0, Math.min(1, v)); el.style.setProperty('--p', p) };
    const txt = t => el.querySelectorAll('.nxg-t').forEach(n => { n.textContent = t });
    const base = () => { const f = o.falta && o.falta(); el.classList.toggle('nxg-no', !!f); el.setAttribute('aria-disabled', !!f); txt(f || 'Mantén presionado para ' + o.verbo + (o.cosa ? ' ' + o.cosa : '')) };
    const arma = () => { cancelAnimationFrame(raf); clearTimeout(av); act = listo = false; el.className = 'nxg'; el.innerHTML = '<span class="nxg-c nxg-t"></span><span class="nxg-c nxg-r" aria-hidden="true"><span class="nxg-t"></span></span>'; pinta(0); base() };
    const vuelve = () => { const d = p, t0 = performance.now(), f = t => { const k = Math.min(1, (t - t0) / 180); if (act || listo) return; pinta(d * (1 - k) * (1 - k)); if (k < 1) raf = requestAnimationFrame(f) }; raf = requestAnimationFrame(f) };
    const fin = () => { listo = true; act = false; pinta(1); txt(o.hecho); try { navigator.vibrate && navigator.vibrate(25) } catch (_) { } setTimeout(() => o.ok(), calma() ? 0 : 260) };
    const empieza = () => {
      if (listo || act) return; clearTimeout(av); base(); if (el.classList.contains('nxg-no')) return;
      cancelAnimationFrame(raf); act = true; txt('Sigue presionando…'); const t0 = performance.now() - p * MS;
      const f = t => { if (!act) return; if (!el.isConnected) { act = false; return } pinta((t - t0) / MS); if (p >= 1) fin(); else raf = requestAnimationFrame(f) }; raf = requestAnimationFrame(f)
    };
    const suelta = () => { if (!act) return; act = false; txt('Soltaste antes: no se cambió nada'); av = setTimeout(() => { if (!listo && !act) base() }, 1600); vuelve() };
    el.addEventListener('pointerdown', e => { if (e.button) return; try { el.setPointerCapture(e.pointerId) } catch (_) { } empieza() });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) el.addEventListener(n, suelta);
    document.addEventListener('visibilitychange', suelta);
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) empieza() } });
    el.addEventListener('keyup', suelta);
    arma(); host.append(el); return { el, arma, base: () => { if (!act && !listo) base() } }
  }

  /* chips de motivo que escriben en un campo (o llaman a «pon»); ninguno viene elegido */
  const chips = L => `<div class="nxg-mot" role="group" aria-label="Motivo">${L.map(m => `<button type="button" aria-pressed="false">${m}</button>`).join('')}</div>`;
  const marca = (raiz, v) => raiz.querySelectorAll('.nxg-mot button').forEach(x => x.setAttribute('aria-pressed', x.textContent === v));

  /* aviso con «Deshacer»: 6 s, se detiene mientras el dedo o el cursor está encima */
  let tT = 0;
  const cierraTira = () => { clearTimeout(tT); document.querySelectorAll('.nxt').forEach(x => x.remove()) };
  function tira(texto, deshacer) {
    cierraTira(); const d = document.createElement('div'), s = document.createElement('span'), b = document.createElement('button'); d.className = 'nxt'; d.setAttribute('role', 'status'); s.textContent = texto; b.type = 'button'; b.textContent = 'Deshacer'; b.dataset.deshacer = '1'; d.append(s, b);
    const cuenta = () => { clearTimeout(tT); tT = setTimeout(cierraTira, 6000) }; let ya = false;
    const des = e => { e.stopPropagation(); e.preventDefault(); if (ya) return; ya = true; clearTimeout(tT); if (e.type === 'click') d.remove(); else { d.style.opacity = 0; setTimeout(() => d.remove(), 400) } deshacer() };   /* con el dedo, el aviso se queda invisible un momento para que el «click» que manda el navegador después no caiga en lo que está debajo */
    b.onclick = des; b.onpointerup = e => { if (e.pointerType === 'touch') des(e) };   /* pointerup: Chrome no manda «click» en el primer toque después de deslizar una fila */
    d.onclick = e => e.stopPropagation(); d.onpointerenter = () => clearTimeout(tT); d.onpointerleave = cuenta; document.body.append(d);
    anima(d, [{ opacity: 0, transform: 'translate(-50%,14px)' }, { opacity: 1, transform: 'translate(-50%,0)' }], { duration: 220 }); cuenta()
  }
  /* la fila se recoge y luego se quita de los datos (reloj y no «onfinish»: si la lista se redibuja a media animación, igual se quita) */
  function recoge(fila, luego) { if (!fila || calma() || !fila.isConnected) return luego(); fila.style.overflow = 'hidden'; anima(fila, [{ height: fila.offsetHeight + 'px', opacity: 1 }, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0 }], { duration: 170, fill: 'forwards' }); setTimeout(luego, 170) }
  function deslizable(fila, quitar) {
    let x0 = 0, y0 = 0, dx = 0, on = false, id = null; fila.classList.add('nxd');
    fila.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' || e.target.closest('input')) return; x0 = e.clientX; y0 = e.clientY; dx = 0; on = false; id = e.pointerId });
    fila.addEventListener('pointermove', e => { if (e.pointerId !== id) return; const x = e.clientX - x0; if (!on) { if (Math.abs(x) < 10 || Math.abs(x) < Math.abs(e.clientY - y0)) return; on = true } dx = Math.min(0, x); fila.style.setProperty('--dx', dx + 'px'); fila.classList.toggle('pasa', -dx > fila.clientWidth * .35) });
    const f = e => { if (id === null) return; id = null; if (e.type === 'pointerup' && on && -dx > fila.clientWidth * .35) return quitar(); fila.classList.remove('pasa'); fila.style.setProperty('--dx', '0px') };
    fila.addEventListener('pointerup', f); fila.addEventListener('pointercancel', f);
    fila.addEventListener('click', e => { if (on) { e.stopPropagation(); e.preventDefault(); on = false } }, true)
  }
  /* − n + en el mismo lugar del ＋ («menos» y «mas» son los atributos data-* de cada app; «nom» ya viene escapado) */
  const paso = (n, menos, mas, nom) => `<span class="nxp${n ? ' con' : ''}">${n ? `<button type="button" ${menos} aria-label="Quitar uno de ${nom}">−</button><b aria-live="polite">${n}</b>` : ''}<button type="button" ${mas} aria-label="Agregar ${nom}">+</button></span>`;
  function pasoAnima(el, antes, ahora) { if (!el || antes === ahora) return; if (!antes && ahora) anima(el, [{ clipPath: 'inset(0 0 0 calc(100% - 40px) round 20px)' }, { clipPath: 'inset(0 0 0 0 round 20px)' }], { duration: 220 }); const b = el.querySelector('b'); if (b) anima(b, [{ transform: `translateY(${ahora > antes ? 9 : -9}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 170 }) }

  /* ventana completa: o = {titulo, texto, datos:[[k,v]], motivos:[…] o null si no hace falta, verbo, hecho, no, ok:async motivo => '' o texto del error} */
  function hoja(o) {
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), foco = document.activeElement;
    const d = document.createElement('div'); d.className = 'nxh';
    d.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${esc(o.titulo)}"><h2>${esc(o.titulo)}</h2><p>${esc(o.texto)}</p><dl>${(o.datos || []).map(x => `<div><dt>${esc(x[0])}</dt><dd>${esc(x[1])}</dd></div>`).join('')}</dl>${o.motivos ? chips(o.motivos.map(esc)) + '<input data-motivo aria-label="Otro motivo" placeholder="O escribe otro motivo" maxlength="200" autocomplete="off">' : ''}<div data-g></div><button type="button" class="nxg-sale">${esc(o.no || 'Cancelar')}</button></div>`;
    const mo = d.querySelector('[data-motivo]'); let enCurso = false;
    const tecla = e => { if (e.key === 'Escape') { e.stopPropagation(); cierra() } else if (e.key === 'Tab') { const F = [...d.querySelectorAll('button,input')], a = document.activeElement, i = F.indexOf(a); if (i < 0 || (e.shiftKey ? i === 0 : i === F.length - 1)) { e.preventDefault(); F[e.shiftKey ? F.length - 1 : 0].focus() } } };
    const cierra = () => { if (enCurso) return; removeEventListener('keydown', tecla, true); d.remove(); try { foco && foco.focus() } catch (_) { } };
    document.body.append(d);
    const g = gesto(d.querySelector('[data-g]'), { verbo: o.verbo, hecho: o.hecho, falta: () => mo && mo.value.trim().length < 3 ? 'Elige o escribe el motivo' : '', ok: async () => { enCurso = true; d.querySelector('.nxg-sale').disabled = true; let mal = ''; try { mal = await o.ok(mo ? mo.value.trim() : '') } catch (e) { mal = String(e && e.message || e) } enCurso = false; if (mal && d.isConnected) { d.querySelector('.nxg-sale').disabled = false; g.arma() } else cierra() } });
    if (mo) { const m = () => { marca(d, mo.value); g.base() }; mo.oninput = m; d.querySelector('.nxg-mot').onclick = e => { const b = e.target.closest('button'); if (b) { mo.value = b.textContent; m() } } }
    d.querySelector('.nxg-sale').onclick = cierra; d.onclick = e => { if (e.target === d) cierra() }; addEventListener('keydown', tecla, true);
    (d.querySelector('.nxg-mot button') || g.el).focus({ preventScroll: true });
    anima(d.firstElementChild, [{ transform: 'translateY(40px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240 }); return { cierra }
  }
  window.NXG = { gesto, chips, marca, tira, cierraTira, recoge, deslizable, paso, pasoAnima, anima, calma, hoja };
})();
