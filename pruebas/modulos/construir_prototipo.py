#!/usr/bin/env python3
"""PROTOTIPO navegable de Sistegua en módulos: app real + Supabase falso del banco (sin URL ni clave reales).
Uso: python3 pruebas/modulos/construir_prototipo.py ENTRADA_INTEGRADA.html SALIDA_DIR"""
import re, sys, shutil, pathlib
src = open(sys.argv[1], encoding='utf-8').read(); out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
fake = open('/home/user/V209/pruebas/egress/fake_supabase.js', encoding='utf-8').read()
src = re.sub(r'https://[a-z0-9]{20}\.supabase\.co', 'https://fake.supabase.co', src)
src = re.sub(r'sb_publishable_[A-Za-z0-9_-]{10,}', 'k', src)
src = src.replace("navigator.serviceWorker.register('sw.js')", "Promise.resolve()")
pre = '''<script>/* PROTOTIPO: datos de prueba, sin conexión a Supabase real */
try{localStorage.removeItem('nx_salio')}catch(_){}
window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};
window.__EG={maxPlans:30,acts:4,thumbs:8,notifs:60,arqueos:30,descargas:30,mensual:30,caps:{},user:'admin'};
(()=>{let r='admin';try{r=localStorage.getItem('proto_rol')||'admin'}catch(_){}
const ID={admin:'admin',supervisor:'sup1',sucursal:'br1-4ta.calle',visualizador:'vis'};__EG.user=ID[r]||'admin';})();
</script><script>''' + fake + '''</script><script>
(()=>{const _f=window.fetch;window.fetch=(u,o)=>{const s=String(u&&u.url||u);if(/functions\\/v1\\//.test(s))return Promise.resolve(new Response('{"ok":true}',{headers:{'content-type':'application/json'}}));if(/version\\.json/.test(s))return Promise.resolve(new Response('{}',{headers:{'content-type':'application/json'}}));return _f(u,o)};})();
</script>'''
bar = '''<div id="protoBar"><div><button data-mod="1">Módulos</button><button data-mod="0">Antes</button><span></span>
<button data-rol="admin">Admin</button><button data-rol="supervisor">Supervisor</button><button data-rol="sucursal">Sucursal</button><button id="protoHide" title="Ocultar">✕</button></div></div>
<style>#protoBar{position:fixed;z-index:2147483000;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 92px);font:600 12px/1 system-ui,sans-serif}#protoBar>div{background:rgba(29,29,31,.86);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);color:#fff;border-radius:999px;padding:5px;display:flex;align-items:center;gap:3px;box-shadow:0 8px 24px rgba(0,0,0,.25);white-space:nowrap}#protoBar span{width:1px;height:16px;background:rgba(255,255,255,.25);margin:0 2px}#protoBar button{all:unset;cursor:pointer;padding:6px 8px;border-radius:999px;color:#fff;opacity:.85}#protoBar button.on{background:#0071e3;opacity:1}@media(min-width:761px){#protoBar{bottom:18px}}</style>
<script>(()=>{const B=document.getElementById('protoBar');let r='admin',m='1';try{r=localStorage.getItem('proto_rol')||'admin';m=localStorage.getItem('nx_mod')==='0'?'0':'1'}catch(_){}
const reset=()=>{try{sessionStorage.clear()}catch(_){}location.reload()};
B.querySelectorAll('[data-mod]').forEach(b=>{if(b.dataset.mod===m)b.classList.add('on');b.onclick=()=>{localStorage.setItem('nx_mod',b.dataset.mod);reset()}});
B.querySelectorAll('[data-rol]').forEach(b=>{if(b.dataset.rol===r)b.classList.add('on');b.onclick=()=>{localStorage.setItem('proto_rol',b.dataset.rol);reset()}});
document.getElementById('protoHide').onclick=()=>B.remove()})()</script>'''
src = src.replace('<head>', '<head>' + pre, 1)
i = src.rfind('</body>'); src = src[:i] + bar + src[i:]
assert 'znicbyz' not in src and not re.search(r'sb_publishable_[A-Za-z0-9_-]{10,}', src)
(out / 'index.html').write_text(src, encoding='utf-8')
N = pathlib.Path('/home/user/V209/nexa')
for f in ['apple/tema.js', 'apple/nx-carga.js', 'apple/oscuro-sistegua.css', 'apple/InterVariable.woff2', 'icon-192.png', 'apple-touch-icon.png']:
    (out / f).parent.mkdir(parents=True, exist_ok=True); shutil.copy(N / f, out / f)
print(len(src))
