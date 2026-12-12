"""Integra Solicitudes de EPP (v590) en nexa/index.html. Idempotente: vuelve a reemplazar los bloques marcados.
Fuente: pruebas/epp/fuente/epp.js y epp.css. Uso: python3 pruebas/epp/integrar.py [versión]"""
import re, sys, pathlib
R = pathlib.Path(__file__).resolve().parents[2]; H = R / 'nexa/index.html'; D = pathlib.Path(__file__).parent / 'fuente'
VER = sys.argv[1] if len(sys.argv) > 1 else 'v590'
s = H.read_text(encoding='utf-8')
css = (D / 'epp.css').read_text(encoding='utf-8'); js = (D / 'epp.js').read_text(encoding='utf-8')

def bloque(s, tag, ini, fin, cont, ancla):
    s = re.sub(re.escape(ini) + r'.*?' + re.escape(fin), '', s, flags=re.S)
    i = s.rfind(ancla) if tag == 'js' else s.find(ancla)
    assert i > 0, ancla
    return s[:i] + ini + cont + fin + s[i:]

s = bloque(s, 'css', '<style id="epp-css" data-oscuro="propio">', '</style>', css, '</head><body>')
s = bloque(s, 'js', '<script id="epp-js">', '</script>', js, '</body></html>')

def rep(old, new, n=1):
    global s
    if new in s: return
    c = s.count(old); assert c == n, (c, old[:90]); s = s.replace(old, new)

# matriz de permisos: la pantalla «epp» (la seguridad real está en las reglas de pa_epp)
rep(" admin:{views:['dash','plans','nuevo','review','hist','arqueos','sup',", " admin:{views:['dash','plans','nuevo','review','hist','arqueos','epp','sup',")
rep(" supervisor:{views:['dash','plans','nuevo','review','hist','arqueos','users']", " supervisor:{views:['dash','plans','nuevo','review','hist','arqueos','epp','users']")
rep(" visualizador:{views:['dash','plans','hist']", " visualizador:{views:['dash','plans','hist','epp']")
rep(" sucursal:{views:['dash','todo','rev','plans','datosmes','arqueos']", " sucursal:{views:['dash','todo','rev','plans','datosmes','arqueos','epp']")
rep("const PERMS=new Proxy({},{get:(_,k)=>permOf(k)});", "const PERMS=new Proxy({},{get:(_,k)=>{const p=permOf(k);return typeof eppPerm==='function'?eppPerm(k,p):p}});")
rep("arqueos:'Arqueos',sup:'Supervisión',datosmes:'Datos mes'}", "arqueos:'Arqueos',sup:'Supervisión',datosmes:'Datos mes',epp:'EPP'}")
rep("arqueos:'Arqueos',sup:'Supervisión mensual',datosmes:'Datos del mes para supervisión'}", "arqueos:'Arqueos',sup:'Supervisión mensual',datosmes:'Datos del mes para supervisión',epp:'Solicitudes de EPP'}")
# botón ATRÁS: cierra la solicitud abierta o el formulario antes de cambiar de pantalla
rep("  if(view==='arqueos'&&ARQ.d){arqBack();done();return}", "  if(view==='arqueos'&&ARQ.d){arqBack();done();return}\n  if(view==='epp'&&typeof EPP!=='undefined'&&EPP.sub){EPP.sub=null;render();done();return}")
# versión
s = re.sub(r"const APP_VER='v\d+'", f"const APP_VER='{VER}'", s)
nota = f"/* {VER} · Solicitudes de EPP: la sucursal pide equipo de protección (varios EPP por colaborador, con talla y cantidad), el supervisor aprueba o rechaza, «Envío por sucursal» resume qué mandar y la sucursal confirma recibido. Tabla pa_epp con reglas por rol (epp_solicitudes.sql). Interruptor: localStorage nx_epp=0. */\n"
if nota not in s: s = s.replace(f"const APP_VER='{VER}'", nota + f"const APP_VER='{VER}'", 1)
s = re.sub(r'tema\.js\?v=\d+', 'tema.js?v=' + VER[1:], s)
H.write_text(s, encoding='utf-8')
for f, pat in [('nexa/sw.js', r'v\d{3}'), ('nexa/manifest.webmanifest', r'v\d{3}')]:
    p = R / f; t = p.read_text(encoding='utf-8'); p.write_text(re.sub(pat, VER, t), encoding='utf-8')
print('ok', VER, len(s))
