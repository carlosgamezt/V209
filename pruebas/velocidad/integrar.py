#!/usr/bin/env python3
"""Integra la medición de Velocidad (v735) en nexa/index.html. Idempotente: si ya está, no hace nada."""
import re, sys, pathlib
R = pathlib.Path(__file__).resolve().parents[2]
ver = sys.argv[1] if len(sys.argv) > 1 else 'v735'
ix = R / 'nexa/index.html'; s = ix.read_text()
if 'const NXVEL=' not in s:
    js = (R / 'pruebas/velocidad/medir.js').read_text().rstrip() + "\nrender=(f=>function(){const r=f.apply(this,arguments);try{NXVEL.tras()}catch(_){}return r})(render);\n"
    a = '(async()=>{await initData();'
    assert s.count(a) == 1; s = s.replace(a, js + a)
    s = s.replace("  mfaUi: false\n};", "  mfaUi: false,\n  /* v735 · medición silenciosa de velocidad por pantalla y rol (una escritura al día por usuario). Apagar: false. */\n  velocidad: true\n};", 1)
    IC = "vl:'<svg viewBox=\"0 0 48 48\"><path d=\"M6 34a18 18 0 0 1 36 0z\" fill=\"var(--nxi2)\"/><path d=\"M24 34l9-12\" stroke=\"var(--nxi1)\" stroke-width=\"4\" stroke-linecap=\"round\"/><circle cx=\"24\" cy=\"34\" r=\"4\" fill=\"var(--nxi1)\"/></svg>',\n"
    s = s.replace("const IC={\n", "const IC={\n" + IC, 1)
    t = "L.push({k:'wm',n:'Monitor WhatsApp',u:'whatsapp-monitor.html',lk:1});"
    assert s.count(t) == 1; s = s.replace(t, t + "L.push({k:'vl',n:'Velocidad',u:'velocidad.html',lk:1});")
    s = s.replace('<script id="nx-apps-js">/* ', '<script id="nx-apps-js">/* ' + ver + ' · mosaico «Velocidad» (solo el creador): cuánto espera cada rol en cada pantalla de Planes de Acción. ', 1)
s = re.sub(r"const APP_VER='v\d+'", f"const APP_VER='{ver}'", s, count=1)
s = re.sub(r"<title>Nexa v\d+</title>", f"<title>Nexa {ver}</title>", s, count=1)
ix.write_text(s)
for f, pat, rep in [('nexa/sw.js', r'v\d+', ver), ('nexa/manifest.webmanifest', r'"Nexa \(v\d+\)"', f'"Nexa ({ver})"')]:
    p = R / f; t = p.read_text()
    t = re.sub(pat, rep, t, count=2 if f.endswith('sw.js') else 1); p.write_text(t)
h = R / 'nexa/_headers'; t = h.read_text()
if '/velocidad.html' not in t: h.write_text(t.rstrip('\n') + '\n\n/velocidad.html\n  Cache-Control: no-cache\n')
(R / 'nexa/version.json').write_text('{"v":"%s"}\n' % ver)
print('ok', ver)
