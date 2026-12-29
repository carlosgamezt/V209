/* NEXA · v620 · «Formato de factura» por empresa en Hotel, Pisos y Restaurantes (Carlos, 11-dic-2026: «autorizo todo»), igual que en NEXA FEL.
   - La empresa elige UNA vez: estilo de carta (A–L, también en media carta), estilo de ticket (1–6), color, logotipo sí/no, papel al imprimir y lo que se manda por WhatsApp.
   - Se guarda en <esquema>.config.datos.formato_factura (la misma fila de Ajustes de cada app; RLS: solo quien puede cambiar los ajustes). El servidor de la factura (hotel-fel,
     pisos-fel, restaurante-fel) lo lee y arma el PDF con ese estilo; sin guardar nada, la factura sale como siempre. Lo fiscal no cambia con el estilo.
   - Una sola lectura al entrar (cargar) y otra al abrir el editor; guardar = una escritura. Cero consultas al facturar.
   Uso: NXFormato.cargar(sb, 'res', empresaId) · NXFormato.abrir({ sb, esquema: 'res', empresa, puede: true, alGuardar }) · NXFormato.tipo('carta'|'ticket') · NXFormato.nombre(...) · NXFormato.envio()
   v729 · abrir({ …, logo: true }): «Subir logo» (Carlos, 29-dic-2026). La imagen se recorta y reduce en el dispositivo a un JPEG sobre blanco y se guarda en <esquema>.config.datos.logo_factura
   { jpeg, w, h }; solo se lee al abrir el editor y al armar el PDF (cargar no la baja). El servidor de esa app tiene que leer logo_factura (hoy hotel-fel). */
(function () {
  if (window.NXFormato) return;
  var BASE = (document.currentScript && document.currentScript.src || '').replace(/[^/]*$/, '') || 'apple/';
  var CARTA = [['A', 'Clásica', 'Recuadro del documento a la derecha.'], ['B', 'Minimal', 'Sin cajas, líneas finas.'], ['C', 'Banda', 'Franja de color arriba.'], ['D', 'Lateral', 'Columna de color con los datos.'],
    ['E', 'Tradicional', 'Cuadros con bordes. Ideal en B/N.'], ['F', 'Destacada', 'El total grande arriba.'], ['G', 'Elegante', 'Centrada, con regla fina.'], ['H', 'Corporativa', 'Barra bicolor.'],
    ['I', 'Geométrica', 'Esquina de color diagonal.'], ['J', 'Marco', 'Borde fino en toda la hoja.'], ['K', 'Original y copia', 'Dos medias hojas en una carta.'], ['L', 'Numeral', 'El número grande.']];
  var TICKET = [['1', 'Centrado', 'El clásico, todo centrado.'], ['2', 'Compacto', 'Logo al lado; gasta menos papel.'], ['3', 'Contraste', 'Título y total en negro.'],
    ['4', 'Recuadros', 'Cada sección en un cuadro.'], ['5', 'Letra grande', 'Más fácil de leer.'], ['6', 'Izquierda', 'Alineado a la izquierda.']];
  var COLORES = [['#0071E3', 'Azul Nexa'], ['#1D1D1F', 'Grafito'], ['#1E7F4F', 'Verde'], ['#C8102E', 'Rojo'], ['#6E3FC9', 'Morado'], ['#B35C00', 'Naranja']];
  var PAPELES = [['carta', 'Carta'], ['mediacarta', 'Media carta'], ['ticket', 'Ticket 80 mm'], ['ticket58', 'Ticket 58 mm']];
  var DEF = { carta: 'H', ticket: '1', color: '#0071E3', bn: false, sinLogo: false, papel: 'carta', envio: 'carta' };
  var actual = null;   // formato guardado de la empresa en curso (null = nunca eligió: la factura sale como siempre)

  function normal(x) {
    var o = x && typeof x === 'object' ? x : {}, ok = function (l, v) { return l.some(function (e) { return e[0] === v }) };
    return { carta: ok(CARTA, o.carta) ? o.carta : DEF.carta, ticket: ok(TICKET, String(o.ticket)) ? String(o.ticket) : DEF.ticket,
      color: typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color.toUpperCase() : DEF.color, bn: o.bn === true, sinLogo: o.sinLogo === true,
      papel: ok(PAPELES, o.papel) ? o.papel : DEF.papel, envio: o.envio === 'ticket' ? 'ticket' : 'carta' };
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function leer(sb, esquema, empresa) {
    return Promise.resolve().then(function () { return sb.schema(esquema).from('config').select('datos').eq('empresa_id', empresa).limit(1).then(function (r) {
      if (r.error) throw r.error; var d = (r.data || [])[0]; return { existe: !!d, datos: (d && d.datos) || {} };
    }); });
  }

  /** Imagen elegida → JPEG sobre blanco, sin márgenes vacíos, máx. 900×400 px (~100 KB). Se hace en el dispositivo: no se sube el archivo original. */
  var LOGO_MAX = 160000;   // caracteres base64; el servidor rechaza más de 200000
  function prepararLogo(archivo) {
    return new Promise(function (bien, mal) {
      if (!/^image\//.test(archivo.type || '')) return mal(new Error('Elige una imagen (PNG o JPG).'));
      if (archivo.size > 15e6) return mal(new Error('La imagen es muy pesada; usa una de menos de 15 MB.'));
      var url = URL.createObjectURL(archivo), im = new Image();
      im.onerror = function () { URL.revokeObjectURL(url); mal(new Error('No se pudo abrir esa imagen. Prueba con PNG o JPG.')) };
      im.onload = function () {
        try {
          var W = im.naturalWidth || 800, H = im.naturalHeight || 400, k = Math.min(W < 600 && /svg/.test(archivo.type) ? 1200 / W : 1, 1600 / Math.max(W, H)), a = document.createElement('canvas');
          a.width = Math.max(1, Math.round(W * k)); a.height = Math.max(1, Math.round(H * k)); var x = a.getContext('2d', { willReadFrequently: true });
          x.fillStyle = '#fff'; x.fillRect(0, 0, a.width, a.height); x.drawImage(im, 0, 0, a.width, a.height);
          var p = x.getImageData(0, 0, a.width, a.height).data, x0 = a.width, y0 = a.height, x1 = -1, y1 = -1;
          for (var y = 0, i = 0; y < a.height; y++) for (var c = 0; c < a.width; c++, i += 4) if (p[i] < 240 || p[i + 1] < 240 || p[i + 2] < 240) { if (c < x0) x0 = c; if (c > x1) x1 = c; if (y < y0) y0 = y; if (y > y1) y1 = y }
          if (x1 < 0) throw new Error('El logo se ve blanco sobre papel blanco. Sube una versión con color.');
          var w = x1 - x0 + 1, h = y1 - y0 + 1, e = Math.min(1, 900 / w, 400 / h), b = document.createElement('canvas'), t;
          b.width = Math.max(1, Math.round(w * e)); b.height = Math.max(1, Math.round(h * e)); var z = b.getContext('2d'); z.imageSmoothingQuality = 'high';
          z.fillStyle = '#fff'; z.fillRect(0, 0, b.width, b.height); z.drawImage(a, x0, y0, w, h, 0, 0, b.width, b.height);
          for (var q = 0.92; q > 0.3; q -= 0.12) { t = b.toDataURL('image/jpeg', q).split(',')[1]; if (t.length <= LOGO_MAX) break }
          if (t.length > LOGO_MAX) throw new Error('No se pudo reducir esa imagen. Prueba con otra.');
          bien({ jpeg: t, w: b.width, h: b.height });
        } catch (er) { mal(er) } finally { URL.revokeObjectURL(url) }
      };
      im.src = url;
    });
  }
  function logoValido(l) { return l && typeof l.jpeg === 'string' && /^\/9j\/[A-Za-z0-9+/]+=*$/.test(l.jpeg) ? l : null }

  var st = document.createElement('style');
  st.textContent = '.nxff-velo{position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.38);display:flex;align-items:flex-end;justify-content:center}'
    + '@media(min-width:760px){.nxff-velo{align-items:center;padding:24px}}'
    + '.nxff{background:#fff;color:#1d1d1f;width:100%;max-width:880px;max-height:94vh;border-radius:20px 20px 0 0;display:flex;flex-direction:column;font:15px/1.4 Inter,-apple-system,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.25)}'
    + '@media(min-width:760px){.nxff{border-radius:20px}}'
    + '.nxff-cab{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid #e5e5ea}.nxff-cab h2{margin:0;font-size:19px;font-weight:700}'
    + '.nxff-x{border:0;background:rgba(120,120,128,.14);width:34px;height:34px;border-radius:50%;font-size:20px;line-height:1;cursor:pointer;color:inherit}'
    + '.nxff-cuerpo{overflow:auto;padding:16px 20px;display:flex;flex-direction:column;gap:18px;-webkit-overflow-scrolling:touch}.nxff-cuerpo p{margin:0}.nxff-mut{color:#6e6e73;font-size:13.5px}'
    + '.nxff-paso h3{margin:0 0 4px;font-size:16px;display:flex;gap:8px;align-items:center}.nxff-n{width:24px;height:24px;border-radius:50%;background:#0071E3;color:#fff;font-size:13px;display:grid;place-items:center;flex:none}'
    + '.nxff-grid{display:grid;gap:10px;margin-top:8px;grid-template-columns:repeat(auto-fill,minmax(132px,1fr))}.nxff-grid.t{grid-template-columns:repeat(auto-fill,minmax(110px,1fr))}'
    + '@media(max-width:600px){.nxff-grid,.nxff-grid.t{grid-template-columns:repeat(2,minmax(0,1fr))}}'
    + '.nxff-op{font:inherit;color:inherit;text-align:left;background:#fff;border:1.5px solid #d2d2d7;border-radius:14px;padding:7px;cursor:pointer;display:flex;flex-direction:column;gap:5px;min-width:0}'
    + '.nxff-op[aria-checked=true]{border-color:#0071E3;box-shadow:0 0 0 3px rgba(0,113,227,.2)}.nxff-op:disabled{cursor:default}'
    + '.nxff-mini{display:block;background:#f2f2f4;border-radius:8px;overflow:hidden}.nxff-mini img{display:block;width:100%;height:auto}'
    + '.nxff-mini.t{height:170px;display:flex;justify-content:center;align-items:flex-start;padding-top:6px}.nxff-mini.t img{width:auto;max-width:100%}'
    + '.nxff-nom{display:flex;justify-content:space-between;gap:6px;font-size:14px}.nxff-nom em{font-style:normal;font-weight:700;font-size:12px;background:#e5e5ea;border-radius:6px;padding:0 6px}'
    + '.nxff-op[aria-checked=true] .nxff-nom em{background:#0071E3;color:#fff}.nxff-op small{font-size:12px;color:#6e6e73;line-height:1.3}'
    + '.nxff-fila{display:flex;flex-wrap:wrap;gap:10px 22px;align-items:center;margin-top:8px}.nxff-col{width:34px;height:34px;border-radius:50%;border:3px solid #fff;outline:1.5px solid #d2d2d7;cursor:pointer;padding:0}'
    + '.nxff-col[aria-checked=true]{outline:2.5px solid #1d1d1f}.nxff-libre{display:flex;gap:6px;align-items:center;font-size:14px}.nxff-libre input{width:38px;height:34px;padding:0;border:1px solid #d2d2d7;border-radius:8px;background:none}'
    + '.nxff-chk{display:flex;gap:8px;align-items:center;font-size:15px;margin-top:6px}.nxff-chk input{width:20px;height:20px}'
    + '.nxff-seg{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.nxff-seg button{font:inherit;font-size:14px;border:1.5px solid #d2d2d7;background:#fff;color:inherit;border-radius:999px;padding:7px 14px;cursor:pointer;min-height:36px}'
    + '.nxff-seg button[aria-checked=true]{border-color:#0071E3;background:#0071E3;color:#fff}'
    + '.nxff-pie{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 20px calc(12px + env(safe-area-inset-bottom,0px));border-top:1px solid #e5e5ea}'
    + '.nxff-res{font-size:13.5px;color:#6e6e73}.nxff-err{color:#c8102e;font-size:14px;width:100%}.nxff-err:empty{display:none}'
    + '.nxff-btn{font:inherit;font-weight:600;border:0;border-radius:12px;padding:11px 18px;min-height:44px;background:#0071E3;color:#fff;cursor:pointer}.nxff-btn:disabled{opacity:.45;cursor:default}'
    + '.nxff-logo{display:flex;flex-wrap:wrap;gap:12px 16px;align-items:center;margin-top:12px}.nxff-lv{width:180px;height:84px;box-sizing:border-box;border:1.5px solid #d2d2d7;border-radius:12px;background:#fff;color:#6e6e73;display:grid;place-items:center;padding:8px;font-size:13px;text-align:center;flex:none}.nxff-lv.no{border-style:dashed}'
    + '.nxff-lv img{display:block;max-width:100%;max-height:64px}.nxff-la{display:flex;flex-direction:column;gap:8px;flex:1 1 220px;min-width:0}.nxff-la .nxff-fila{margin:0;gap:8px}.nxff-la .nxff-btn{padding:8px 16px;min-height:40px;font-size:14.5px}'
    + '.nxff-btn.sec{background:rgba(120,120,128,.14);color:inherit}';
  (document.head || document.documentElement).appendChild(st);

  /** Editor (hoja de pantalla completa en el teléfono, ventana en la PC). */
  function abrir(o) {
    var f = normal(actual), cambiado = false, ocupado = false, puede = o.puede !== false, logo = null, logoCambia = false;
    var velo = document.createElement('div'); velo.className = 'nxff-velo';
    velo.innerHTML = '<div class="nxff" role="dialog" aria-modal="true" aria-labelledby="nxffT"><div class="nxff-cab"><h2 id="nxffT">Formato de factura</h2><button type="button" class="nxff-x" aria-label="Cerrar">×</button></div>'
      + '<div class="nxff-cuerpo"><p class="nxff-mut">Cargando…</p></div><div class="nxff-pie"><span class="nxff-res"></span><p class="nxff-err" role="alert"></p><button type="button" class="nxff-btn" disabled>Guardar formato</button></div></div>';
    document.body.appendChild(velo);
    var cuerpo = velo.querySelector('.nxff-cuerpo'), btn = velo.querySelector('.nxff-btn'), err = velo.querySelector('.nxff-err'), res = velo.querySelector('.nxff-res');
    function cerrar() { velo.remove(); document.removeEventListener('keydown', tecla) }
    function tecla(e) { if (e.key === 'Escape') cerrar() }
    document.addEventListener('keydown', tecla);
    velo.addEventListener('click', function (e) { if (e.target === velo || e.target.closest('.nxff-x')) cerrar() });
    function tarjetas(lista, t, valor, campo) {
      return '<div class="nxff-grid' + (t ? ' t' : '') + '" role="radiogroup">' + lista.map(function (e) {
        return '<button type="button" class="nxff-op" role="radio" aria-checked="' + (e[0] === valor) + '" data-c="' + campo + '" data-v="' + e[0] + '"' + (puede ? '' : ' disabled') + '><span class="nxff-mini' + (t ? ' t' : '') + '"><img src="' + BASE + 'estilos/' + (t ? 'ticket' : 'carta') + '-' + e[0] + '.webp" alt="" loading="lazy"></span>'
          + '<span class="nxff-nom"><strong>' + esc(e[1]) + '</strong><em>' + e[0] + '</em></span><small>' + esc(e[2]) + '</small></button>';
      }).join('') + '</div>';
    }
    function seg(lista, valor, campo) { return '<div class="nxff-seg" role="radiogroup">' + lista.map(function (e) { return '<button type="button" role="radio" aria-checked="' + (e[0] === valor) + '" data-c="' + campo + '" data-v="' + e[0] + '"' + (puede ? '' : ' disabled') + '>' + esc(e[1]) + '</button>' }).join('') + '</div>' }
    function pintar() {
      var dis = puede ? '' : ' disabled', y = cuerpo.scrollTop;
      cuerpo.innerHTML = '<p class="nxff-mut">Elige una sola vez cómo se ven tus facturas. Se imprimen y se mandan por WhatsApp con este formato. Lo fiscal (serie, autorización e impuestos) siempre sale del documento certificado.</p>'
        + '<section class="nxff-paso"><h3><span class="nxff-n">1</span>Estilo para hoja carta</h3><p class="nxff-mut">El mismo estilo sale en media carta.</p>' + tarjetas(CARTA, false, f.carta, 'carta') + '</section>'
        + '<section class="nxff-paso"><h3><span class="nxff-n">2</span>Estilo para ticket</h3><p class="nxff-mut">Impresora térmica de 80 o 58 mm, siempre en negro.</p>' + tarjetas(TICKET, true, f.ticket, 'ticket') + '</section>'
        + '<section class="nxff-paso"><h3><span class="nxff-n">3</span>Color y logotipo</h3><div class="nxff-fila"><div class="nxff-fila" role="radiogroup" style="margin:0">'
        + COLORES.map(function (c) { return '<button type="button" class="nxff-col" role="radio" aria-checked="' + (f.color === c[0]) + '" aria-label="' + c[1] + '" title="' + c[1] + '" style="background:' + c[0] + '" data-c="color" data-v="' + c[0] + '"' + dis + '></button>' }).join('')
        + '<label class="nxff-libre" title="Color de tu marca"><input type="color" value="' + f.color + '" data-c="colorLibre"' + dis + '><span>Tu color</span></label></div>'
        + '<label class="nxff-chk"><input type="checkbox" data-c="bn"' + (f.bn ? ' checked' : '') + dis + '><span>Blanco y negro</span></label></div>'
        + (o.logo ? '<div class="nxff-logo"><div class="nxff-lv' + (logo ? '' : ' no') + '">' + (logo ? '<img alt="Tu logotipo" src="data:image/jpeg;base64,' + logo.jpeg + '">' : 'Aún no has subido un logo') + '</div><div class="nxff-la"><div class="nxff-fila">'
          + '<button type="button" class="nxff-btn" data-l="subir"' + dis + '>' + (logo ? 'Cambiar logo' : 'Subir logo') + '</button>' + (logo ? '<button type="button" class="nxff-btn sec" data-l="quitar"' + dis + '>Quitar</button>' : '') + '</div>'
          + '<p class="nxff-mut">PNG o JPG. Sale en la factura de esta empresa, sobre fondo blanco.</p><p class="nxff-err nxff-lerr" role="alert"></p></div></div>' : '')
        + '<label class="nxff-chk"><input type="checkbox" data-c="sinLogo"' + (f.sinLogo ? ' checked' : '') + dis + '><span>No poner el logotipo (sale el nombre)</span></label></section>'
        + '<section class="nxff-paso"><h3><span class="nxff-n">4</span>Papel</h3><p class="nxff-mut">Al imprimir, usar:</p>' + seg(PAPELES, f.papel, 'papel')
        + '<p class="nxff-mut" style="margin-top:12px">Por WhatsApp o al compartir, mandar:</p>' + seg([['carta', 'Hoja carta'], ['ticket', 'Ticket']], f.envio, 'envio') + '</section>';
      cuerpo.scrollTop = y;
      var c = CARTA.filter(function (e) { return e[0] === f.carta })[0], t = TICKET.filter(function (e) { return e[0] === f.ticket })[0];
      res.textContent = 'Carta ' + c[0] + ' · ' + c[1] + ' · Ticket ' + t[0] + ' · ' + t[1];
      btn.textContent = ocupado ? 'Guardando…' : puede ? 'Guardar formato' : 'Solo quien administra lo cambia'; btn.disabled = ocupado || !cambiado || !puede;
    }
    function cambiar(k, v) { f[k] = v; cambiado = true; pintar() }
    cuerpo.addEventListener('click', function (e) { var b = e.target.closest('button[data-c]'); if (b && !b.disabled) cambiar(b.dataset.c, b.dataset.v) });
    var fich = document.createElement('input'); fich.type = 'file'; fich.accept = 'image/*'; fich.hidden = true; fich.className = 'nxff-fich'; velo.appendChild(fich);
    cuerpo.addEventListener('click', function (e) { var b = e.target.closest('button[data-l]'); if (!b || b.disabled || !puede) return; if (b.dataset.l === 'subir') { fich.value = ''; fich.click() } else { logo = null; logoCambia = cambiado = true; pintar() } });
    fich.addEventListener('change', function () {
      var a = fich.files && fich.files[0]; if (!a) return;
      prepararLogo(a).then(function (l) { logo = l; logoCambia = cambiado = true; f.sinLogo = false; pintar() }).catch(function (x) { var z = cuerpo.querySelector('.nxff-lerr'); if (z) z.textContent = (x && x.message) || 'No se pudo usar esa imagen.' });
    });
    cuerpo.addEventListener('change', function (e) { var i = e.target, k = i.dataset && i.dataset.c; if (!k) return; if (k === 'colorLibre') cambiar('color', i.value.toUpperCase()); else if (i.type === 'checkbox') cambiar(k, i.checked) });
    btn.addEventListener('click', function () {
      if (ocupado) return; ocupado = true; err.textContent = ''; pintar();
      leer(o.sb, o.esquema, o.empresa).then(function (r) {   // se mezcla con lo que ya tiene la fila: los demás ajustes de la app no se tocan
        if (!r.existe) throw new Error('Esta empresa aún no tiene ajustes guardados en la app.');
        var datos = Object.assign({}, r.datos, { formato_factura: normal(f) }); if (logoCambia) { if (logo) datos.logo_factura = logo; else delete datos.logo_factura }
        return o.sb.schema(o.esquema).from('config').update({ datos: datos }).eq('empresa_id', o.empresa).select('empresa_id').then(function (u) {
          if (u.error) throw u.error; if (!u.data || !u.data.length) throw new Error('Tu rol no puede cambiar los ajustes de esta empresa.');
          actual = normal(f); cambiado = logoCambia = false; if (o.alGuardar) o.alGuardar(actual, datos); cerrar();
        });
      }).catch(function (x) { err.textContent = (x && x.message) || 'No se pudo guardar.'; }).then(function () { ocupado = false; if (velo.isConnected) pintar() });
    });
    leer(o.sb, o.esquema, o.empresa).then(function (r) { if (r.datos.formato_factura) actual = normal(r.datos.formato_factura); f = normal(actual); logo = logoValido(r.datos.logo_factura); pintar() })
      .catch(function () { f = normal(actual); pintar() });
  }

  window.NXFormato = {
    /** Lee el formato guardado de la empresa (una consulta). Nunca lanza. */
    cargar: function (sb, esquema, empresa) { actual = null; if (!sb || !empresa) return Promise.resolve(null); return Promise.resolve().then(function () { return sb.schema(esquema).from('config').select('formato_factura:datos->formato_factura').eq('empresa_id', empresa).limit(1) }).then(function (r) { var d = (!r.error && r.data && r.data[0]) || {}, x = d.formato_factura || (d.datos && d.datos.formato_factura); actual = x ? normal(x) : null; return actual }).catch(function () { return null }) },
    /** Fija el formato desde una config ya leída por la app (cero consultas). */
    usar: function (datos) { actual = datos && datos.formato_factura ? normal(datos.formato_factura) : null },
    abrir: abrir,
    /** Papel al imprimir: 'carta' → 'mediacarta' y 'ticket' → 'ticket58' si la empresa lo eligió. */
    tipo: function (base) { var p = actual && actual.papel; return base === 'carta' && p === 'mediacarta' ? 'mediacarta' : base === 'ticket' && p === 'ticket58' ? 'ticket58' : base },
    nombre: function (base) { var t = this.tipo(base); return t === 'mediacarta' ? 'Media carta' : t === 'ticket58' ? 'Ticket 58' : base === 'carta' ? 'Carta' : 'Ticket' },
    /** Lo que se manda por WhatsApp o se comparte: 'carta' (por defecto, Carlos 11-dic) o 'ticket'. */
    envio: function () { return actual && actual.envio === 'ticket' ? 'ticket' : 'carta' },
    /** Papel preferido para imprimir (o null si la empresa nunca eligió). */
    papel: function () { return actual ? actual.papel : null },
    resumen: function () { if (!actual) return 'Como siempre'; var c = CARTA.filter(function (e) { return e[0] === actual.carta })[0]; return 'Carta ' + c[0] + ' · ' + c[1] + ' · Ticket ' + actual.ticket }
  };
})();
