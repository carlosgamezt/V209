#!/usr/bin/env python3
"""Arma el prototipo antes/después de Cobro y factura (Hotel) a partir de nexa/hotel.html, sin modificarlo.
Uso: python3 construir.py <carpeta de salida>. Datos ficticios (modo demostración); no se conecta a Supabase ni a Digifact."""
import re,sys,shutil,pathlib
aqui=pathlib.Path(__file__).parent;nexa=aqui.parents[2]/'nexa';sal=pathlib.Path(sys.argv[1]);(sal/'apple').mkdir(parents=True,exist_ok=True)
h=(nexa/'hotel.html').read_text()
def cambia(t,a,b):
    assert t.count(a)==1,(t.count(a),a);return t.replace(a,b)
h=cambia(h,'<script src="config.js"></script><script src="supabase.js"></script><script src="apple/nx-empresas.js?v=704"></script><script src="apple/nx-volver.js?v=717"></script><script src="apple/nx-actualizar.js?v=717"></script>','<script>window.HOT_DEMO=1</script>')
h=cambia(h,"if(!history.pushState||!window.__NXB)return;","return;")       # sin historial: es un marco dentro de otra página
h=cambia(h,"async function verNexa(cb){","async function verNexa(cb){return;")  # sin version.json
h=cambia(h,"${facWaOn()&&!S.demo?`<div class=\"fac-wa-c\">","${facWaOn()?`<div class=\"fac-wa-c\">") # en producción sí sale
h=cambia(h,'<script src="apple/tema.js',"<script>try{localStorage.length}catch(_){const m={};Object.defineProperty(window,'localStorage',{value:{getItem:k=>k in m?m[k]:null,setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]}}})}</script>"+'<script src="apple/tema.js') # el visor puede no dejar guardar
h=re.sub(r'<link rel="(icon|apple-touch-icon)"[^>]*>','',h)
for n in('antes','despues'):
    x=h.replace('</body>','<link rel="stylesheet" href="comun.css"><script src="comun.js"></script>'+('<link rel="stylesheet" href="despues.css">' if n=='despues' else '')+f'<script src="{n}.js"></script></body>')
    (sal/f'{n}.html').write_text(x)
for f in set(re.findall(r'(?:src|href|data-oscuro)="(apple/[^"?]+)',h)):shutil.copy(nexa/f,sal/f)
for f in(nexa/'apple').glob('*.woff2'):shutil.copy(f,sal/'apple'/f.name)
for f in('index.html','comun.css','comun.js','antes.js','despues.css','despues.js'):shutil.copy(aqui/f,sal/f)
