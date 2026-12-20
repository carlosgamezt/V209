"""Integra Ausencias STG (v602) en nexa/index.html. Idempotente: vuelve a reemplazar los bloques marcados.
Fuente: pruebas/ausencias/fuente/aus.js y aus.css. Uso: python3 pruebas/ausencias/integrar.py [versión]"""
import re, sys, pathlib
R = pathlib.Path(__file__).resolve().parents[2]; H = R / 'nexa/index.html'; D = pathlib.Path(__file__).parent / 'fuente'
VER = sys.argv[1] if len(sys.argv) > 1 else 'v602'
s = H.read_text(encoding='utf-8')
css = (D / 'aus.css').read_text(encoding='utf-8'); js = (D / 'aus.js').read_text(encoding='utf-8')

def bloque(s, tag, ini, fin, cont, ancla):
    s = re.sub(re.escape(ini) + r'.*?' + re.escape(fin), '', s, flags=re.S)
    i = s.rfind(ancla) if tag == 'js' else s.find(ancla)
    assert i > 0, ancla
    return s[:i] + ini + cont + fin + s[i:]

s = bloque(s, 'css', '<style id="aus-css" data-oscuro="propio">', '</style>', css, '</head><body>')
s = bloque(s, 'js', '<script id="aus-js">', '</script>', js, '</body></html>')

def rep(old, new, n=1):
    global s
    if new in s: return
    c = s.count(old); assert c == n, (c, old[:90]); s = s.replace(old, new)

# matriz de permisos: la pantalla «aus» se agrega con ausPerm (la seguridad real está en las reglas de pa_aus)
rep("return typeof vacPerm==='function'?vacPerm(k,p):p}});",
    "if(typeof vacPerm==='function')p=vacPerm(k,p);return typeof ausPerm==='function'?ausPerm(k,p):p}});")
rep("epp:'EPP',vac:'Vacaciones'}", "epp:'EPP',vac:'Vacaciones',aus:'Ausencias'}")
rep("epp:'Solicitudes de EPP',vac:'Vacaciones STG'}", "epp:'Solicitudes de EPP',vac:'Vacaciones STG',aus:'Ausencias STG'}")
# botón ATRÁS: cierra la hoja abierta antes de cambiar de pantalla
rep("  if(view==='vac'&&document.querySelector('.vcov')){vacCerrar();done();return}",
    "  if(view==='vac'&&document.querySelector('.vcov')){vacCerrar();done();return}\n  if(view==='aus'&&document.querySelector('.aov')){ausCerrar();done();return}")
# versión
s = re.sub(r"const APP_VER='v\d+'", f"const APP_VER='{VER}'", s)
nota = f"/* {VER} · Ausencias STG: la sucursal reporta o solicita ausencias por código de colaborador (personal de Vacaciones STG), el supervisor autoriza/rechaza y corrige con historial, «No se ha presentado» espera motivo, consolidado MENSUAL con Excel y correo por Outlook (Excel adjunto). Tablas pa_aus, pa_aus_foto y pa_aus_cfg (ausencias_stg.sql). Interruptor: localStorage nx_aus=0. */\n"
if nota not in s: s = s.replace(f"const APP_VER='{VER}'", nota + f"const APP_VER='{VER}'", 1)
s = re.sub(r'tema\.js\?v=\d+', 'tema.js?v=' + VER[1:], s)
H.write_text(s, encoding='utf-8')
for f, pat in [('nexa/sw.js', r'v\d{3}'), ('nexa/manifest.webmanifest', r'v\d{3}')]:
    p = R / f; t = p.read_text(encoding='utf-8'); p.write_text(re.sub(pat, VER, t), encoding='utf-8')
print('ok', VER, len(s))
