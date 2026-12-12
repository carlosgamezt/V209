#!/usr/bin/env python3
"""Construye nexa/pisos.html (app NEXA Pisos) a partir del PROTOTIPO aprobado por Carlos (pisos/prototipo/nexa-pisos.html) + la capa REAL (pisos/pantalla/real.js).
Modo DEMO (solo ?demo en localhost o vista previa *.pages.dev): el prototipo tal cual, datos en el navegador.
Modo REAL (NEXA en producción): mismos diseños y pantallas, con datos del esquema «pis» de CORE y factura de PRUEBAS integrada en el cobro (función pisos-fel).
Cada cambio al prototipo es una sustitución exacta que debe aparecer el número de veces indicado (si el prototipo cambia, el script se detiene).
Uso: python3 pisos/herramientas/construir_pantalla.py            (escribe nexa/pisos.html)
     python3 pisos/herramientas/construir_pantalla.py --verificar (comprueba que nexa/pisos.html es el generado)"""
import pathlib, sys
R = pathlib.Path(__file__).resolve().parents[2]
SALIDA = R / "nexa/pisos.html"

CSS = """@font-face{font-family:"Inter";src:url("apple/InterVariable.woff2") format("woff2");font-weight:100 900;font-style:normal;font-display:swap}
[hidden]{display:none!important}
.gate{min-height:100vh;display:grid;place-items:center;padding:24px}.gate .card{max-width:440px;text-align:center;padding:28px}.gate .logo{margin:0 auto 12px}.gate h1{font-size:22px;margin:0 0 8px}.gate p{color:var(--mut);margin:0}
.pbar{height:4px;background:var(--line);border-radius:4px;overflow:hidden;margin-top:6px}.pbar i{display:block;height:100%;width:35%;background:var(--pri);border-radius:4px;animation:pbm 2.5s ease-in-out infinite}
.pbar.ok i{width:100%;animation:none;background:#1a9b4b}.pbar.no i{width:100%;animation:none;background:#c98a00}.pbar.mal i{width:100%;animation:none;background:#d92d20}
@keyframes pbm{0%{transform:translateX(-100%)}100%{transform:translateX(290%)}}
.pst small{display:block;margin-top:4px;font-size:12.5px;color:var(--mut)}.pst .okt{color:#1a7f37}.pst .malt{color:#b42318}
#realpie{font-size:12.5px;color:var(--mut);line-height:1.5}
body:not(.demo) .mtop [data-nxv]:not(:empty)+.logo{display:none}
@media print{.side,.tabbar,#mbar,.sheet .ft,.x-btn{display:none!important}.ov{position:static!important;background:none!important}.sheet{box-shadow:none!important;max-height:none!important}}
/* v627 · modo compacto (DESIGN.md §4.12): body.cpt solo en Vender (Pisos). Solo presentación: tamaños y espacios. */
body.cpt .pick .tx{width:44px;height:44px;border-radius:9px}
body.cpt .pick .x b{font-size:14.5px}
body.cpt .pick .x span{font-size:12px}
body.cpt .res{gap:6px;padding:10px 12px;border-radius:12px;margin-bottom:8px}
body.cpt .res .n{font-size:30px}
body.cpt .res .u{font-size:15px}
body.cpt .res .sub{font-size:13px}
body.cpt .chips{gap:5px}
body.cpt .chip{padding:4px 10px;font-size:13px}
body.cpt .ib{width:34px;height:34px}
body.cpt .acc{padding:6px 0;font-size:13px}
body.cpt .top h1{font-size:20px}
"""

# (texto del prototipo, reemplazo, veces)
CAMBIOS = [
  # --- cabecera: sin fuentes externas, sin indexar, ícono de NEXA, Supabase de NEXA ---
  ('<title>Nexa Pisos · El Punto de la Cerámica</title>', '<title>NEXA Pisos</title>\n<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#f5f5f7"><link rel="icon" href="icon-192.png?v=424"><link rel="apple-touch-icon" href="apple-touch-icon.png">', 1),
  # --- v629: modo oscuro automático de todo Nexa (apple/tema.js + hoja generada) ---
  ('<meta charset="utf-8">', '<meta charset="utf-8"><script src="apple/tema.js?v=588" data-oscuro="apple/oscuro-pisos.css"></script>', 1),
  ('<link rel="preconnect" href="https://fonts.googleapis.com">\n<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">\n', '', 1),
  ('<style>\n/* VOICE:', '<style>\n' + CSS + '/* VOICE:', 1),
  ('<div>Nexa Pisos<small>El Punto de la Cerámica</small></div>', '<div>Nexa Pisos<small id="brandsub">El Punto de la Cerámica</small></div>', 1),
  ('      <label for="rol">Ver como (prototipo)</label>\n      <select id="rol"><option value="ger">Gerente general</option><option value="ven">Vendedor</option><option value="bod">Bodega</option></select>\n',
   '      <div id="rolbox" style="display:contents"><label for="rol">Ver como (prototipo)</label>\n      <select id="rol"><option value="ger">Gerente general</option><option value="ven">Vendedor</option><option value="bod">Bodega</option></select></div>\n', 1),
  ('      <span style="margin-top:6px">Prototipo:', '      <span id="realpie"></span>\n      <span id="protonote" style="margin-top:6px">Prototipo:', 1),
  ('<div id="modal"></div>', '<div id="modal"></div>\n<div id="gate"></div>\n<script src="config.js"></script><script src="supabase.js"></script><script src="apple/nx-empresas.js?v=632"></script><script src="apple/nx-volver.js?v=614"></script>', 1),
  # --- v614: «‹ NEXA» con la versión en la barra del teléfono (en PC siguen en el pie del menú) ---
  ('<div class="mtop"><span class="logo">', '<div class="mtop"><span data-nxv></span><span class="logo">', 1),
  # --- v627: modo compacto (DESIGN.md §4.12) solo en Vender ---
  ("function render(keep){\n if(!can(st.v))st.v='inicio';\n", "function render(keep){\n if(!can(st.v))st.v='inicio';\n document.body.classList.toggle('cpt',st.v==='vender');\n", 1),
  # --- guardar: en REAL solo la sucursal elegida (los datos viven en el servidor) ---
  ("const save=()=>{try{", "const save=()=>{if(REAL){try{localStorage.setItem('pisos.ui',JSON.stringify({suc:st.suc}))}catch(e){}return}try{", 1),
  ("bod:['inicio','despachos','existencias','catalogo','como']})[st.rol].includes(k);", "bod:['inicio','despachos','existencias','catalogo','como']})[st.rol].includes(k)&&!(REAL&&(k==='como'||(R.lector&&['vender','ajustes','despachos'].includes(k))));", 1),
  # --- precios como el servidor: precio por unidad redondeado, lista también en accesorios ---
  ("const pm=(p.promo?p.p*(1-p.promo/100):p.p)*(1-lista/100);pis+=l.u*m2u(p)*pm;", "const lt=Math.round(pUnit(p)*(1-lista/100)*100)/100;pis+=Math.round(l.u*lt*100)/100;", 1),
  ("let ac=0;v.acc.forEach(a=>{const x=SS.acc.find(y=>y.id===a.a);ac+=a.c*x.p;", "let ac=0;v.acc.forEach(a=>{const x=SS.acc.find(y=>y.id===a.a);ac+=Math.round(a.c*Math.round(x.p*(1-lista/100)*100)/100*100)/100;", 1),
  ("q(precio(p)*m2u(p))", "q(pUnit(p))", 4),
  # --- accesorios sugeridos: solo los que la empresa tiene ---
  ("if(p.peg){const a=A(p.peg);", "if(p.peg&&A(p.peg)){const a=A(p.peg);", 1),
  ("if(p.j){const L=", "if(p.j&&A('A3')){const L=", 1),
  ("if(p.zoc&&c.modo==='med'){", "if(p.zoc&&c.modo==='med'&&A('A4')){", 1),
  ("if(Math.max(...p.fmt)>=60&&!p.spc)", "if(Math.max(...p.fmt)>=60&&!p.spc&&A('A5'))", 1),
  ("if(p.spc)sug.push", "if(p.spc&&A('A6'))sug.push", 1),
  # --- cobrar / cotizar ---
  ("function cerrar(tipo){const v=st.cart,cur=CUR();", "function cerrar(tipo){if(REAL)return cerrarReal(tipo);const v=st.cart,cur=CUR();", 1),
  ("<input id=\"cn\" value=\"${esc(v.cli.n)}\" placeholder=\"Consumidor final\"></div></div>", "<input id=\"cn\" value=\"${esc(v.cli.n)}\" placeholder=\"Consumidor final\"></div></div><div class=\"pst\" id=\"cnit-st\" style=\"margin:-6px 0 8px\">${REAL?pstHtml(R.nitSt):''}</div>", 1),
  ("<button class=\"${v.doc==='F'?'on':''}\" data-act=\"doc\" data-k=\"F\">Factura FEL</button></div>`:''}",
   "<button class=\"${v.doc==='F'?'on':''}\" data-act=\"doc\" data-k=\"F\">Factura FEL${REAL?' (pruebas)':''}</button></div>`:''}${REAL&&!emp.fel&&R.felT&&R.felT.motivo?`<p class=\"small\" style=\"color:var(--bad);margin:8px 0 0\">Factura no disponible: ${esc(R.felT.motivo)}</p>`:''}", 1),
  ("else if(id==='cnit'){st.cart.cli.nit=t.value.toUpperCase();", "else if(id==='cnit'){st.cart.cli.nit=t.value.toUpperCase();if(REAL)autoNombre(t);", 1),
  # --- documento de una venta guardada: precios y descuento tal como los guardó el servidor ---
  ("function docHtml(v){const cur=SU(v.suc),emp=S.emp[cur.e],t=totales(v),", "function docHtml(v){const cur=SU(v.suc),emp=S.emp[cur.e],t=v.id?Object.assign(totales(v),{desc:v.dscT||0,fl:0}):totales(v),", 1),
  ("<td class=\"n\">${q(pm*m2u(p))}</td><td class=\"n\">${q(l.u*m2u(p)*pm)}</td>", "<td class=\"n\">${q(l.pr!=null?l.pr:pm*m2u(p))}</td><td class=\"n\">${q(l.tt!=null?l.tt+(l.dsc||0):l.u*m2u(p)*pm)}</td>", 1),
  ("<td class=\"n\">${q(a.p)}</td><td class=\"n\">${q(x.c*a.p)}</td>", "<td class=\"n\">${q(x.pr!=null?x.pr:a.p)}</td><td class=\"n\">${q(x.tt!=null?x.tt+(x.dsc||0):x.c*a.p)}</td>", 1),
  ("${T&&v.doc.t==='F'?'<br>Simulada: en la app real, DTE certificado':''}", "${T&&v.doc.t==='F'?(REAL?(v.fel?'<br>FEL de PRUEBAS · Serie '+esc(v.fel.serie)+' · No. '+esc(v.fel.numero):'<br>Factura por certificar'):'<br>Simulada: en la app real, DTE certificado'):''}", 1),
  ("<b>${esc(emp.n)}</b>Sucursal ${esc(cur.n)} · ${esc(cur.z)}<br>NIT de la empresa</div>", "<b>${esc(emp.n)}</b>${esc(cur.n)}${cur.z?' · '+esc(cur.z):''}${REAL?'':'<br>NIT de la empresa'}</div>", 1),
  # --- WhatsApp de recibos y cotizaciones: se abre WhatsApp con el mensaje (la factura va como PDF desde «Factura FEL») ---
  ("le saluda El Punto de la Cerámica, sucursal ${SU(v.suc).n}", "le saluda ${REAL?S.emp.E1.c:'El Punto de la Cerámica'}, ${REAL?'':'sucursal '}${SU(v.suc).n}", 1),
  ("<small>${esc(v.cli.tel||'sin teléfono')} · simulado</small>", "<small>${esc(v.cli.tel||'sin teléfono')}${REAL?'':' · simulado'}</small>", 1),
  ("<p class=\"small mut\">En la app real se envía con el número de Nexa y adjunta el PDF con el formato de Nexa.</p><div class=\"ft\"><button class=\"btn\" data-act=\"copy\" data-k=\"${esc(txt)}\">Copiar mensaje</button>",
   "${REAL?'<p class=\"small mut\">Se abre WhatsApp con el mensaje listo para enviar. La factura FEL se envía como PDF desde «Factura FEL».</p>':'<p class=\"small mut\">En la app real se envía con el número de Nexa y adjunta el PDF con el formato de Nexa.</p>'}<div class=\"ft\"><button class=\"btn\" data-act=\"copy\" data-k=\"${esc(txt)}\">Copiar mensaje</button>${REAL?`<a class=\"btn ok\" target=\"_blank\" rel=\"noopener\" href=\"https://wa.me/${waNum(v.cli.tel)}?text=${encodeURIComponent(txt)}\">${ic('wa')} Abrir WhatsApp</a>`:''}", 1),
  # --- reportes: en REAL vienen de pis.resumen (una consulta por período), sin historial simulado ---
  ("function txDia(sid,d){const key=sid+d;", "function txDia(sid,d){if(REAL)return rsDia(sid,d);const key=sid+d;", 1),
  ("if(g==='ven')return[...new Set(Object.values(VENDS).flat())].map(v=>[v,v]);", "if(g==='ven')return(REAL?[...new Set(R.RS.rows.map(r=>r.ven))].sort():[...new Set(Object.values(VENDS).flat())]).map(v=>[v,v]);", 1),
  ("if(g==='p')return S.prod.map(p=>[p.id,p.n]);", "if(g==='p')return S.prod.map(p=>[p.id,p.n]).concat(REAL?S.acc.map(a=>[a.id,a.n]):[]);", 1),
  ("sucs.forEach(sid=>{if(VENDS[sid])txDia(sid,d)", "sucs.forEach(sid=>{if(REAL||VENDS[sid])txDia(sid,d)", 1),
  ("function panelPeriodo(){const f=st.filt,fx=f.fx||{},H=hoy(),R=rangoIni(),N=nDias(R.a,R.b),op=f.fo;", "function panelPeriodo(){const f=st.filt,fx=f.fx||{},H=hoy(),R=rangoIni(),N=nDias(R.a,R.b),op=f.fo;if(REAL)rsAsegurar(addD(R.a,-N),R.b);", 1),
  ("const porD={},UU=(f.mv||'q')==='u';", "const nV=rows.reduce((t,r)=>t+(r.n||1),0),porD={},UU=(f.mv||'q')==='u';", 1),
  ("G[k].n++;", "G[k].n+=(r.n||1);", 1),
  ("<div class=\"v\">${rows.length}</div><div class=\"d\">ticket promedio ${q(rows.length?tot/rows.length:0)}</div>", "<div class=\"v\">${Math.round(nV)}</div><div class=\"d\">ticket promedio ${q(nV?tot/nV:0)}</div>", 1),
  ("<td style=\"text-align:right\">${x.n}</td>", "<td style=\"text-align:right\">${f2(Math.round(x.n*10)/10)}</td>", 1),
  ("Días anteriores a hoy son datos de ejemplo. En la app real el filtro se resuelve en una sola consulta al servidor.", "${REAL?(window.R_.RS.cargando?'Cargando las ventas del período…':'Ventas del servidor: una sola consulta por período; los filtros se aplican aquí sin volver a consultar.'):'Días anteriores a hoy son datos de ejemplo. En la app real el filtro se resuelve en una sola consulta al servidor.'}", 1),
  ("const histDia=(sid,d)=>{if(d>=hoy()||!BASED[sid])return 0;", "const histDia=(sid,d)=>{if(REAL||d>=hoy()||!BASED[sid])return 0;", 1),
  ("const ventaDia=(d,sucs)=>sucs", "const ventaDia=(d,sucs)=>REAL?rsSum(d,d,sucs):sucs", 1),
  ("const sumaRango=(a,b,sucs)=>{let t=0;", "const sumaRango=(a,b,sucs)=>{if(REAL)return rsSum(a,b,sucs);let t=0;", 1),
  ("function resumenVentas(sucs){const T=new Date(hoy()+'T12:00'),H=hoy();",
   "function resumenVentas(sucs){if(REAL&&!R.P['reportes.ver']){const vs=S.ven.filter(v=>v.tipo==='V'&&v.f===hoy()&&sucs.includes(v.suc));return`<div class=\"kpis\"><div class=\"card kpi\"><div class=\"l\">Venta del día</div><div class=\"v\">${q(vs.reduce((t,v)=>t+v.total,0))}</div><div class=\"d\">${vs.length} venta${vs.length===1?'':'s'}</div></div></div>`}const T=new Date(hoy()+'T12:00'),H=hoy();", 1),
  ("const vHoy=ventaDia(H,sucs),", "if(REAL)rsAsegurar(loc(l7)<loc(pIni)?loc(l7):loc(pIni),H);const vHoy=ventaDia(H,sucs),", 1),
  ("const meta=Math.round(sucs.reduce((t,s)=>t+(BASED[s]||0),0)*26/1000)*1000;", "const meta=REAL?num(S.cfg.meta):Math.round(sucs.reduce((t,s)=>t+(BASED[s]||0),0)*26/1000)*1000;", 1),
  ("<div class=\"card kpi\"><div class=\"l\">Acumulado del mes vs meta</div><div class=\"v\">${Math.round(vMes/meta*100)}%</div><div class=\"truck\"><i style=\"width:${Math.min(100,vMes/meta*100)}%\"></i></div><div class=\"d\">meta ${q(meta)} · al ritmo actual cierra en ${q(proy)}</div></div>",
   "${meta?`<div class=\"card kpi\"><div class=\"l\">Acumulado del mes vs meta</div><div class=\"v\">${Math.round(vMes/meta*100)}%</div><div class=\"truck\"><i style=\"width:${Math.min(100,vMes/meta*100)}%\"></i></div><div class=\"d\">meta ${q(meta)} · al ritmo actual cierra en ${q(proy)}</div></div>`:`<div class=\"card kpi\"><div class=\"l\">Proyección del mes</div><div class=\"v\">${q(proy)}</div><div class=\"d\">al ritmo actual · ${st.rol==='ger'?'defina la meta en Ajustes':'sin meta definida'}</div></div>`}", 1),
  # --- cierre del día ---
  ("z=st.cz[sid]||(st.cz[sid]={fondo:'500',", "z=st.cz[sid]||(st.cz[sid]={fondo:String(S.cfg.fondo!=null?S.cfg.fondo:500),", 1),
  ("Al cerrar se envía el resumen al gerente por WhatsApp (simulado) y las ventas de hoy quedan bloqueadas.", "${REAL?'Al cerrar queda registrado quién cerró, lo contado y la diferencia. Solo el gerente puede reabrir el día.':'Al cerrar se envía el resumen al gerente por WhatsApp (simulado) y las ventas de hoy quedan bloqueadas.'}", 1),
  # --- venta guardada: botón de la factura integrada ---
  ("<div class=\"ft\"><button class=\"btn\" data-act=\"wa\" data-k=\"${esc(v.num)}\">${ic('wa')} WhatsApp</button>${ab?",
   "<div class=\"ft\">${REAL&&v.tipo==='V'&&v.doc&&v.doc.t==='F'?`<button class=\"btn pri\" data-act=\"felV\" data-k=\"${esc(v.num)}\">${ic('doc')} Factura FEL</button>`:''}<button class=\"btn\" data-act=\"wa\" data-k=\"${esc(v.num)}\">${ic('wa')} WhatsApp</button>${ab?", 1),
  # --- catálogo y producto ---
  ("data-act=\"toast\" data-k=\"En la app real: alta de producto con foto a OneDrive\">${ic('plus')} Producto</button>", "data-act=\"${REAL?'nuevoP':'toast'}\" data-k=\"En la app real: alta de producto con foto a OneDrive\">${ic('plus')} Producto</button>", 1),
  ("<div class=\"sub\">Fotos alojadas en OneDrive; Nexa solo guarda la ruta. Toque un piso", "<div class=\"sub\">${REAL?'':'Fotos alojadas en OneDrive; Nexa solo guarda la ruta. '}Toque un piso", 1),
  ("if(t.type==='file'&&d.act==='foto'){if(!t.files.length)return;", "if(t.type==='file'&&d.act==='foto'){if(REAL){toast('Las fotos con OneDrive llegan en la siguiente fase');return}if(!t.files.length)return;", 1),
  # --- ajustes: en REAL se guardan en pis.config ---
  ("if(id.startsWith('cp-')){S.cfg.pat[id.slice(3)]=Math.max(0,+t.value||0);save();return}", "if(id.startsWith('cp-')){S.cfg.pat[id.slice(3)]=Math.max(0,+t.value||0);save();cfgCambio();return}", 1),
  ("else S.cfg[k]=v;save();return}});", "else S.cfg[k]=v;save();cfgCambio();return}});", 1),
  ("<input id=\"cf-apartado\" type=\"number\" min=\"0\" value=\"${c.apartado}\"></div>", "<input id=\"cf-apartado\" type=\"number\" min=\"0\" value=\"${c.apartado}\"></div>${REAL?`<div class=\"set\"><div class=\"x\"><b>Fondo de caja</b><span>Se propone al cerrar el día</span></div><input id=\"cf-fondo\" type=\"number\" min=\"0\" value=\"${c.fondo}\"></div><div class=\"set\"><div class=\"x\"><b>Meta de venta del mes</b><span>Todas las sucursales (Q)</span></div><input id=\"cf-meta\" type=\"number\" min=\"0\" value=\"${c.meta||0}\"></div>`:''}", 1),
  # --- render: sin datos todavía, pantalla para empezar ---
  ("+VIEWS[st.v][2]();\n if(keep)main.scrollTop=sc;", "+(REAL&&(!S.suc.length||!S.prod.length)?vacio():VIEWS[st.v][2]());\n if(keep)main.scrollTop=sc;", 1),
  # --- menú «Más» en el teléfono ---
  ("<div class=\"f2\" style=\"margin-top:12px\"><div class=\"field\"><label for=\"rolm\">Ver como (prototipo)</label>", "<div class=\"f2\" style=\"margin-top:12px\">${REAL?'':`<div class=\"field\"><label for=\"rolm\">Ver como (prototipo)</label>", 1),
  ("${$('#tema').value===k?'selected':''}>${t}</option>`).join('')}</select></div></div>\n <p class=\"small mut\">Prototipo con datos de ejemplo guardados solo en este navegador. Factura, WhatsApp y OneDrive simulados.</p><button class=\"btn ghost sm\" data-act=\"reset\">Volver a los datos de ejemplo</button>`)}",
   "${$('#tema').value===k?'selected':''}>${t}</option>`).join('')}</select></div></div>\n ${REAL?`<p class=\"small mut\">${esc(R.empNombre)} · ${esc(R.me.nombre||'')}</p><div style=\"display:flex;gap:8px;flex-wrap:wrap\"><button class=\"btn sm\" data-act=\"actualizar\">${ic('swap')} Actualizar</button><a class=\"btn sm\" href=\"./#apps\">Volver a NEXA</a></div>`:'<p class=\"small mut\">Prototipo con datos de ejemplo guardados solo en este navegador. Factura, WhatsApp y OneDrive simulados.</p><button class=\"btn ghost sm\" data-act=\"reset\">Volver a los datos de ejemplo</button>'}`)}", 1),
  ("<select id=\"rolm\">${[['ger','Gerente general'],['ven','Vendedor'],['bod','Bodega']].map(([k,t])=>`<option value=\"${k}\" ${st.rol===k?'selected':''}>${t}</option>`).join('')}</select></div>",
   "<select id=\"rolm\">${[['ger','Gerente general'],['ven','Vendedor'],['bod','Bodega']].map(([k,t])=>`<option value=\"${k}\" ${st.rol===k?'selected':''}>${t}</option>`).join('')}</select></div>`}", 1),
  # --- capa REAL y arranque ---
  ("const KEY='nexa_pisos_v8';", "const KEY='nexa_pisos_v8';\n/*REAL*/", 1),
  ("\n};\ndocument.addEventListener('click',", "\n};\nconst ACT0=Object.assign({},ACT);Object.keys(ACTR).forEach(k=>{ACT[k]=(d,e,el)=>REAL?ACTR[k](d,e,el):(ACT0[k]&&ACT0[k](d,e,el))});\ndocument.addEventListener('click',", 1),
  ("window.addEventListener('hashchange',()=>{const k=location.hash.slice(1);if(VIEWS[k]&&k!==st.v){st.v=k;render()}});\nrender();", "window.addEventListener('hashchange',()=>{const k=location.hash.slice(1);if(VIEWS[k]&&k!==st.v){st.v=k;render()}});\nboot();", 1),
]

def bloques_ajustes(s):
    """En REAL: la tarjeta de facturación informa el estado de la factura integrada; sin flete (no hay entrega a domicilio) ni OneDrive simulado."""
    a = s.index('<div class="card"><h2>Empresas y facturación</h2>')
    b = s.index('\n <div class="card"><h2>Desperdicio por forma de instalación</h2>')
    orig = s[a:b]
    # el bloque original lleva plantillas internas: se evalúa como plantilla anidada, así que en lugar de escaparlo se envuelve sin escapar
    nuevo = "${REAL?`<div class=\"card\"><h2>Facturación</h2><div class=\"set\"><div class=\"x\"><b>${esc(S.emp.E1.n)}</b><span>Recibos siempre activos. Factura FEL integrada en el cobro: ${felOn()?'disponible (PRUEBAS, Digifact TEST)':'no disponible'+(R.felT&&R.felT.motivo?' · '+esc(R.felT.motivo):'')}. La activa NEXA por empresa.</span></div></div></div>`:`" + orig + "`}"
    s = s[:a] + nuevo + s[b:]
    a = s.index('\n <div class="card"><h2>Flete</h2>')
    b = s.index('<span class="dot c-ok">Conectado</span></div></div>') + len('<span class="dot c-ok">Conectado</span></div></div>')
    s = s[:a] + "\n ${REAL?'':`" + s[a + 1:b] + "`}" + s[b:]
    return s

def bloque_fotos(s):
    """En REAL la ficha del producto ofrece «Ingresar mercadería» (gerente) en lugar de las fotos simuladas de OneDrive."""
    a = s.index('<div class="banner info" style="margin-top:10px">${ic(\'cloud\')}')
    fin = '<div class="prog" id="fprog" hidden><i></i></div>`:\'\'}'
    b = s.index(fin) + len(fin)
    return s[:a] + "${REAL?(st.rol==='ger'&&!R.lector?`<button class=\"btn\" style=\"width:100%;margin-top:10px\" data-act=\"ingresar\" data-k=\"${p.id}\">${ic('plus')} Ingresar mercadería</button>`:''):`" + s[a:b] + "`}" + s[b:]

def generar():
    s = (R / "pisos/prototipo/nexa-pisos.html").read_text()
    s = s.replace('<meta name="claude:search" content="', '<!-- ', 1)
    i = s.index('<!-- '); j = s.index('">', i); s = s[:i] + s[j + 2:].lstrip('\n')
    for viejo, nuevo, veces in CAMBIOS:
        n = s.count(viejo)
        if n != veces:
            raise SystemExit(f"El prototipo cambió: se esperaban {veces} y hay {n} de:\n{viejo[:160]}")
        s = s.replace(viejo, nuevo)
    s = bloques_ajustes(s)
    s = bloque_fotos(s)
    real = (R / "pisos/pantalla/real.js").read_text()
    s = s.replace("/*REAL*/", "let REAL=false;\n" + real + "window.R_=R;", 1)
    cab = "<!-- NEXA Pisos (módulo «pisos» de CORE, esquema pis). GENERADO por pisos/herramientas/construir_pantalla.py desde el prototipo aprobado + pisos/pantalla/real.js. NO EDITAR A MANO. -->\n"
    return s.replace("<!DOCTYPE html>\n", "<!DOCTYPE html>\n" + cab, 1)

if __name__ == "__main__":
    t = generar()
    if "--verificar" in sys.argv:
        if SALIDA.read_text() != t: raise SystemExit("nexa/pisos.html no coincide con lo generado")
        print("nexa/pisos.html OK"); sys.exit(0)
    SALIDA.write_text(t); print("escrito", SALIDA.relative_to(R), len(t), "bytes")
