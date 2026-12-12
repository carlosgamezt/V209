#!/usr/bin/env bash
# Vuelve a incrustar pruebas/apps/nx-apps.css|js en nexa/index.html (ya integrado desde v575). La versión se sube aparte.
set -e; cd "$(dirname "$0")/../.."
python3 - <<'PY'
import re
f='nexa/index.html';s=open(f,encoding='utf-8').read()
css=open('pruebas/apps/nx-apps.css',encoding='utf-8').read();js=open('pruebas/apps/nx-apps.js',encoding='utf-8').read()
assert len(re.findall(r'<style id="nx-apps">.*?</style>',s,flags=re.S))==1 and len(re.findall(r'<script id="nx-apps-js">.*?</script>',s,flags=re.S))==1
s=re.sub(r'<style id="nx-apps">.*?</style>',lambda m:'<style id="nx-apps">'+css+'</style>',s,flags=re.S)
s=re.sub(r'<script id="nx-apps-js">.*?</script>',lambda m:'<script id="nx-apps-js">'+js+'</script>',s,flags=re.S)
open(f,'w',encoding='utf-8').write(s);print('ok')
PY
