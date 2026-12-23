"""Integra Rutas y gastos de supervisores (v683) en nexa/index.html. Idempotente: vuelve a reemplazar el bloque marcado.
Fuente: pruebas/rutas/fuente/rut.js y rut.css (el CSS va dentro de un Shadow DOM). Uso: python3 pruebas/rutas/integrar.py [versión]"""
import re, sys, pathlib
R = pathlib.Path(__file__).resolve().parents[2]; H = R / 'nexa/index.html'; D = pathlib.Path(__file__).parent / 'fuente'
VER = sys.argv[1] if len(sys.argv) > 1 else 'v683'
s = H.read_text(encoding='utf-8')
css = (D / 'rut.css').read_text(encoding='utf-8'); js = (D / 'rut.js').read_text(encoding='utf-8')
css_min = re.sub(r'\s*\n\s*', '', css).replace('\\', '\\\\').replace('`', '\\`').replace('${', '\\${')
js = js.replace('/*__RUT_CSS__*/', css_min)
ini, fin = '<script id="rut-js">', '</script>'
s = re.sub(re.escape(ini) + r'.*?' + re.escape(fin), '', s, flags=re.S)
i = s.rfind('</body></html>'); assert i > 0
s = s[:i] + ini + js + fin + s[i:]

def rep(old, new, n=1):
    global s
    if new in s: return
    c = s.count(old); assert c == n, (c, old[:90]); s = s.replace(old, new)

rep("if(typeof vacPerm==='function')p=vacPerm(k,p);return typeof ausPerm==='function'?ausPerm(k,p):p}});",
    "if(typeof vacPerm==='function')p=vacPerm(k,p);if(typeof ausPerm==='function')p=ausPerm(k,p);return typeof rutPerm==='function'?rutPerm(k,p):p}});")
# cambios sin guardar: al cambiar de pantalla pregunta «¿Guardar los cambios?»
rep("window.VH=[];const go=v=>{", "window.VH=[];const go=v=>{if(typeof rutGuard==='function'&&rutGuard(v))return;")
# botón ATRÁS: cierra el PDF o la hoja de Rutas
rep("  if(view==='aus'&&document.querySelector('.aov')){ausCerrar();done();return}",
    "  if(view==='aus'&&document.querySelector('.aov')){ausCerrar();done();return}\n  if(view==='rut'&&typeof rutAtras==='function'&&rutAtras()){done();return}")
s = re.sub(r"const APP_VER='v\d+'", f"const APP_VER='{VER}'", s)
s = re.sub(r"<title>Nexa v\d+</title>", f"<title>Nexa {VER}</title>", s)
NOTAS = {'v711': "/* v711 · Rutas y gastos: el administrador elige otra región arriba, queda seleccionada y ve las rutas guardadas de esa región solo para consulta (función pa_rutas_region); las suyas no cambian. */\n", 'v710': "/* v710 · Selector de región del administrador: coincide con la región de Nuevo plan y de Rutas y gastos; en un mes nuevo de Rutas la región elegida sí se aplica. */\n", 'v709': "/* v709 · Rutas y gastos: «Descargar PDF» baja el archivo directo (PDF real carta horizontal, sin abrir el panel de impresoras) y hay un botón «Imprimir» aparte. */\n", 'v691': "/* v691 · Rutas y gastos: el borrador de cambios sin guardar también se guarda en la nube (columna borrador de pa_rutas, una escritura cada pocos segundos mientras se edita) y la pregunta «¿Guardar los cambios?» sale en cualquier dispositivo. */\n", 'v689': "/* v689 · Rutas y gastos: si se cierra la página o se sale con Home con cambios sin guardar, quedan como borrador en este equipo (localStorage, sin consultas extra) y al volver a Rutas y gastos pregunta «¿Guardar los cambios?» (Descartar / Revisar / Guardar). */\n", 'v687': "/* v687 · Rutas y gastos: la tecla ESC cierra la vista del PDF y las hojas abiertas. */\n", 'v685': "/* v685 · Rutas y gastos: el monto por semana suma en tiempo real al escribir (sin Enter, como el arqueo) y solo se escribe en días hábiles (lunes a viernes) o en días con ruta; el administrador sin región toma la región de sus meses guardados. */\n"}
nota = NOTAS.get(VER) or f"/* {VER} · Rutas y gastos: cada supervisor (y el administrador que supervisa una región) arma su programación mensual de rutas tipo Excel (lugares × días por tipo) y el monto de acreditación por semana; «Quitar gastos» deja solo las rutas; PDF y Excel carta horizontal «MMAA RUTAS MES R#». Tabla pa_rutas, cada quien solo lo suyo (rutas_supervisores.sql). Interruptor: localStorage nx_rut=0. */\n"
if nota not in s: s = s.replace(f"const APP_VER='{VER}'", nota + f"const APP_VER='{VER}'", 1)
H.write_text(s, encoding='utf-8')
for f in ['nexa/sw.js', 'nexa/manifest.webmanifest']:
    p = R / f; t = p.read_text(encoding='utf-8'); p.write_text(re.sub(r'v\d{3}', VER, t), encoding='utf-8')
print('integrado', VER)
