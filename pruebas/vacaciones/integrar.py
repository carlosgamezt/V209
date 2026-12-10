"""Integra Vacaciones STG (v594) en nexa/index.html. Idempotente: vuelve a reemplazar los bloques marcados.
Fuente: pruebas/vacaciones/fuente/vac.js y vac.css. Uso: python3 pruebas/vacaciones/integrar.py [versión]"""
import re, sys, pathlib
R = pathlib.Path(__file__).resolve().parents[2]; H = R / 'nexa/index.html'; D = pathlib.Path(__file__).parent / 'fuente'
VER = sys.argv[1] if len(sys.argv) > 1 else 'v594'
s = H.read_text(encoding='utf-8')
css = (D / 'vac.css').read_text(encoding='utf-8'); js = (D / 'vac.js').read_text(encoding='utf-8')

def bloque(s, tag, ini, fin, cont, ancla):
    s = re.sub(re.escape(ini) + r'.*?' + re.escape(fin), '', s, flags=re.S)
    i = s.rfind(ancla) if tag == 'js' else s.find(ancla)
    assert i > 0, ancla
    return s[:i] + ini + cont + fin + s[i:]

s = bloque(s, 'css', '<style id="vac-css" data-oscuro="propio">', '</style>', css, '</head><body>')
s = bloque(s, 'js', '<script id="vac-js">', '</script>', js, '</body></html>')

def rep(old, new, n=1):
    global s
    if new in s: return
    c = s.count(old); assert c == n, (c, old[:90]); s = s.replace(old, new)

# matriz de permisos: la pantalla «vac» se agrega con vacPerm (la seguridad real está en las reglas de pa_vac)
rep("const PERMS=new Proxy({},{get:(_,k)=>{const p=permOf(k);return typeof eppPerm==='function'?eppPerm(k,p):p}});",
    "const PERMS=new Proxy({},{get:(_,k)=>{let p=permOf(k);if(typeof eppPerm==='function')p=eppPerm(k,p);return typeof vacPerm==='function'?vacPerm(k,p):p}});")
rep("datosmes:'Datos mes',epp:'EPP'}", "datosmes:'Datos mes',epp:'EPP',vac:'Vacaciones'}")
rep("datosmes:'Datos del mes para supervisión',epp:'Solicitudes de EPP'}", "datosmes:'Datos del mes para supervisión',epp:'Solicitudes de EPP',vac:'Vacaciones STG'}")
# botón ATRÁS: cierra la hoja abierta antes de cambiar de pantalla
rep("  if(view==='epp'&&typeof EPP!=='undefined'&&EPP.sub){EPP.sub=null;render();done();return}",
    "  if(view==='epp'&&typeof EPP!=='undefined'&&EPP.sub){EPP.sub=null;render();done();return}\n  if(view==='vac'&&document.querySelector('.vcov')){vacCerrar();done();return}")
# versión
s = re.sub(r"const APP_VER='v\d+'", f"const APP_VER='{VER}'", s)
nota = f"/* {VER} · Vacaciones STG: programación de vacaciones del personal por sucursal (15 días hábiles sin domingos ni asuetos, goce + cobro, quién cubre con comodines sin choques, propuesta de la sucursal → supervisor programa → RR. HH. confirma). Tablas pa_vac_col y pa_vac (vacaciones_stg.sql). Interruptor: localStorage nx_vac=0. */\n"
if nota not in s: s = s.replace(f"const APP_VER='{VER}'", nota + f"const APP_VER='{VER}'", 1)
s = re.sub(r'tema\.js\?v=\d+', 'tema.js?v=' + VER[1:], s)
H.write_text(s, encoding='utf-8')
for f, pat in [('nexa/sw.js', r'v\d{3}'), ('nexa/manifest.webmanifest', r'v\d{3}')]:
    p = R / f; t = p.read_text(encoding='utf-8'); p.write_text(re.sub(pat, VER, t), encoding='utf-8')
print('ok', VER, len(s))
