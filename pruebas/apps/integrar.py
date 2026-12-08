#!/usr/bin/env python3
"""v575 · Integra la pantalla Apps en nexa/index.html (CSS y JS en línea) y limpia el encabezado.
Reejecutable: reemplaza los bloques <style id="nx-apps"> y <script id="nx-apps-js"> si ya existen."""
import re, pathlib
R = pathlib.Path(__file__).resolve().parents[2]
F = R / 'nexa/index.html'
h = F.read_text(encoding='utf-8')
css = (R / 'pruebas/apps/nx-apps.css').read_text(encoding='utf-8')
js = (R / 'pruebas/apps/nx-apps.js').read_text(encoding='utf-8')

def once(old, new):
    global h
    n = h.count(old)
    assert n == 1, (n, old[:90])
    h = h.replace(old, new)

# 1) CSS y JS
h = re.sub(r'<style id="nx-apps">.*?</style>', '', h, flags=re.S)
h = re.sub(r'<script id="nx-apps-js">.*?</script>\n?', '', h, flags=re.S)
i = h.index('</style></head><body>')  # la primera; la segunda está dentro de una plantilla de impresión
h = h[:i] + '</style><style id="nx-apps">' + css + '</style><script id="nx-apps-js">' + js + '</script><style>' + h[i:]

# 2) Encabezado: Instalar, Avisos, Hotel, Acceso, Gastos, 🔐 y Salir salen; entran «Apps» (si hay 2+ apps) y el menú Perfil
INST = '<button class="sec pwaHd hb" style="display:none" onclick="pwaInstall()" title="Instalar app"><img class="hi" src="icon-192.png?v=473" alt="">Instalar</button>'
if INST in h:
    once(INST, '')
a = h.index("${(Push.on===undefined&&(Push.on=false,Push.check()),'')}")
b = h.index('Salir</button></header>')
seg = h[a:b + len('Salir</button></header>')]
assert seg.count('</header>') == 1 and 'location.href=\\\'hotel.html\\\'' in seg and 'logout()' in seg, seg[:200]
h = h[:a] + "${(Push.on===undefined&&(Push.on=false,Push.check()),'')}<button class=\"nxav\" onclick=\"nxPerfil(this)\" title=\"Mi cuenta\" aria-label=\"Mi cuenta\">${nxIni()}</button></header>" + h[b + len('Salir</button></header>'):]
# botón «Apps» junto al título
once('${me.role!==\'admin\'?`<span class="hwho"',
     '${nxAppsVarias()?`<button class="nxapb" onclick="nxApps(\'menu\',this)" title="Cambiar de app" aria-label="Cambiar de app"><span class="nxmini"><svg viewBox="0 0 48 48"><rect x="10" y="8" width="28" height="34" rx="6" fill="var(--nxb2)"/><rect x="17" y="5" width="14" height="7" rx="3.5" fill="var(--nxb1)"/><path d="M17 26l5 5 9-10" fill="none" stroke="var(--nxb1)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="nxapt">Planes</span><i>▾</i></button>`:\'\'}${me.role!==\'admin\'?`<span class="hwho"')

# 3) Al detectar las apps (misma consulta mi_contexto de siempre), mostrar la pantalla Apps una vez por sesión
once("if(window.__HOTEL||window.__PLAT)render()}catch(_){}}",
     "if(window.__HOTEL||window.__PLAT){render();nxAppsAuto()}}catch(_){}}")
F.write_text(h, encoding='utf-8')
print('ok', len(h))
