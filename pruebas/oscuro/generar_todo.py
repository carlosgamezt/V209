"""Genera la hoja oscura de TODAS las apps de Nexa, sin lista fija.
Cada nexa/*.html que carga apple/tema.js con data-oscuro="apple/oscuro-X.css" entra solo:
se leen sus hojas locales (<link rel=stylesheet>, en orden) y sus <style> en línea, y se agregan
pruebas/oscuro/base-comun.css + pruebas/oscuro/base-X.css (si existe, para ajustes propios).
Una app nueva solo necesita la línea de tema.js en su <head>. Uso: python3 pruebas/oscuro/generar_todo.py"""
import glob, os, re, subprocess, sys
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')); O = os.path.join(R, 'pruebas', 'oscuro')
apps = []
for html in sorted(glob.glob(os.path.join(R, 'nexa', '*.html'))):
    t = open(html, encoding='utf-8').read()
    m = re.search(r'<script[^>]*src="apple/tema\.js[^"]*"[^>]*data-oscuro="([^"]+)"', t)
    if not m: continue
    salida = os.path.join(R, 'nexa', m.group(1).split('?')[0]); slug = re.sub(r'^oscuro-|\.css$', '', os.path.basename(salida))
    hojas = [os.path.join(R, 'nexa', h.split('?')[0]) for h in re.findall(r'<link[^>]*rel="stylesheet"[^>]*href="(?!https?:|//)([^"]+)"', t) + re.findall(r'<link[^>]*href="(?!https?:|//)([^"]+)"[^>]*rel="stylesheet"', t)]
    hojas = list(dict.fromkeys(h for h in hojas if os.path.exists(h)))
    extra = ['+' + os.path.join(O, 'base-comun.css')] + (['+' + os.path.join(O, f'base-{slug}.css')] if os.path.exists(os.path.join(O, f'base-{slug}.css')) else [])
    subprocess.run([sys.executable, os.path.join(O, 'generar.py'), salida, *hojas, html, *extra], check=True)
    apps.append(os.path.basename(html))
print('Apps con modo oscuro:', ', '.join(apps))
