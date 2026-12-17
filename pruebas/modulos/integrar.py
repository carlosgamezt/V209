#!/usr/bin/env python3
"""PROTOTIPO · Sistegua en módulos. Inserta nx-modulos.css/js en una COPIA de nexa/index.html (idempotente).
Uso: python3 pruebas/modulos/integrar.py ENTRADA.html SALIDA.html
No toca nexa/index.html salvo que se le pase como salida (solo al publicar, con autorización)."""
import sys, re, pathlib
D = pathlib.Path(__file__).parent
src, out = sys.argv[1], sys.argv[2]
h = open(src, encoding='utf-8').read()
css = (D / 'nx-modulos.css').read_text(encoding='utf-8')
js = (D / 'nx-modulos.js').read_text(encoding='utf-8')
h = re.sub(r'<style id="nx-modulos">.*?</style>', '', h, flags=re.S)
h = re.sub(r'<script id="nx-modulos-js">.*?</script>', '', h, flags=re.S)

def rep(a, b, n=1):
    global h
    if b in h: return
    assert h.count(a) >= 1, 'no encontrado: ' + a[:60]
    h = h.replace(a, b, n)

# 1) render(): el menú muestra solo las vistas del módulo actual
rep("if(!VW.includes(view))view='dash';",
    "if(typeof modVW==='function')VW=modVW(VW);if(!VW.includes(view))view=VW.includes('dash')?'dash':VW[0];")
rep("const P=PERMS[me.role],VW=P.views", "const P=PERMS[me.role];let VW=P.views")
# 2) botón ATRÁS: en la primera pantalla del módulo vuelve a «Módulos»
rep("  if(view!=='dash'){let S=window.__VS||[],pv='dash';",
    "  if(typeof modAtras==='function'&&modAtras()){done();return}\n  if(view!=='dash'){let S=window.__VS||[],pv='dash';")
# 3) la app se llama Sistegua en Apps
h = h.replace("L.push({k:'sg',n:'Planes de acción',b});", "L.push({k:'sg',n:'Sistegua',b});")
h = h.replace('<h2 class="nxgh nxg1">Planes de acción</h2>', '<h2 class="nxgh nxg1">Sistegua</h2>')
# 4) hoja y script
i = h.index('</head>'); h = h[:i] + '<style id="nx-modulos">' + css + '</style>' + h[i:]
a = h.index('<script id="nx-apps-js">'); b = h.index('</script>', a) + len('</script>')
h = h[:b] + '<script id="nx-modulos-js">' + js + '</script>' + h[b:]
open(out, 'w', encoding='utf-8').write(h)
print('ok', len(h))
