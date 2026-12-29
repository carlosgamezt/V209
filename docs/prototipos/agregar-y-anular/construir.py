#!/usr/bin/env python3
"""Arma el prototipo antes/después de «agregar productos» y «anular o borrar» a partir de nexa/restaurante.html y nexa/pos.html, sin modificarlos.
Uso: python3 construir.py <carpeta de salida>. Datos ficticios (modo demostración); no se conecta a Supabase ni a Digifact.
Los .js de cada lado se insertan DENTRO del bloque de la app (sus variables no son globales), justo antes de boot()."""
import re,sys,shutil,pathlib
aqui=pathlib.Path(__file__).parent;nexa=aqui.parents[2]/'nexa';sal=pathlib.Path(sys.argv[1]);(sal/'apple').mkdir(parents=True,exist_ok=True)
def cambia(t,a,b):
    assert t.count(a)==1,(t.count(a),a);return t.replace(a,b)
MEM="<script>try{localStorage.length}catch(_){const m={};Object.defineProperty(window,'localStorage',{value:{getItem:k=>k in m?m[k]:null,setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]}}})}</script>"
lee=lambda n:(aqui/n).read_text()
def app(archivo,corto,bandera):
    h=(nexa/archivo).read_text()
    h,n=re.subn(r'<script src="config\.js"></script>(<script src="[^"]+"></script>)+',f'<script>window.{bandera}=1</script><script src="gesto.js"></script><script src="comun.js"></script>',h);assert n==1
    if corto=='pos':h=cambia(h,"if(!history.pushState||!window.__NXB)return;","return;")   # sin historial: es un marco dentro de otra página
    if corto=='res':h=cambia(h,"async function verNexa(){","async function verNexa(){return;")
    h=cambia(h,'<script src="apple/tema.js',MEM+'<script src="apple/tema.js')
    h=re.sub(r'<link rel="(icon|apple-touch-icon|manifest)"[^>]*>','',h)
    for lado in('antes','despues'):
        js=(lee(f'{corto}-despues.js') if lado=='despues' else '')+lee(f'{corto}-guion.js')
        x=cambia(h,'\nboot();\n}\n</script>',f'\nconst LADO="{lado}";\n{js}\nboot();\n}}\n</script>')
        x=x.replace('</body>','<link rel="stylesheet" href="comun.css"></body>')
        (sal/f'{corto}-{lado}.html').write_text(x)
    for f in set(re.findall(r'(?:src|href|data-oscuro)="(apple/[^"?]+)',h)):shutil.copy(nexa/f,sal/f)
app('restaurante.html','res','MESA_DEMO');app('pos.html','pos','POS_DEMO')
for lado in('antes','despues'):(sal/f'arq-{lado}.html').write_text(lee('arqueo.html').replace('__LADO__',lado))
for f in(nexa/'apple').glob('*.woff2'):shutil.copy(f,sal/'apple'/f.name)
for f in('index.html','comun.css','comun.js','gesto.js'):shutil.copy(aqui/f,sal/f)
