# Prototipo navegable de la barra inferior estilo Apps (teléfono) sobre la app real, con Supabase simulado (sin URL ni claves reales).
# Uso: python3 pruebas/apps/construir_prototipo_barra.py <carpeta_salida>
import re,sys,os,shutil
R='/home/user/V209/'
out=sys.argv[1];os.makedirs(out+'/apple',exist_ok=True)
src=open(R+'nexa/index.html',encoding='utf-8').read()
fake=open(R+'pruebas/egress/fake_supabase.js',encoding='utf-8').read()
src=re.sub(r'<script src="config\.js[^"]*"></script>','<script>window.PA_CONFIG={url:"https://fake.supabase.co",key:"k"};</script>',src)
src=re.sub(r'<script src="supabase\.js[^"]*"></script>','',src)
src=re.sub(r'<link rel="preload" href="supabase\.js"[^>]*>','',src)
src=re.sub(r'<link rel="preconnect" href="https://[a-z]+\.supabase\.co"[^>]*>','',src)
src=re.sub(r'https://[a-z]{20}\.supabase\.co','https://fake.supabase.co',src)
src=re.sub(r'sb_publishable_[A-Za-z0-9_-]{10,}','k',src)
src=src.replace("navigator.serviceWorker.register('sw.js')","Promise.resolve()")
pre='''<script>/* PROTOTIPO: datos de prueba, sin conexión a Supabase real */
try{localStorage.removeItem('nx_salio')}catch(_){}
window.__EG={maxPlans:30,acts:4,thumbs:8,notifs:60,arqueos:30,descargas:30,mensual:30,caps:{},user:'admin'};
(()=>{let r='admin';try{r=localStorage.getItem('proto_rol')||'admin'}catch(_){}
const ID={admin:'admin',supervisor:'sup1',sucursal:'br1-4ta.calle'};__EG.user=ID[r]||'admin';window.__PROTO_ROL=r;
const _f=window.fetch;window.fetch=(u,o)=>{const s=String(u&&u.url||u);if(/functions\\/v1\\/|version\\.json/.test(s))return Promise.resolve(new Response('{"ok":true}',{headers:{'content-type':'application/json'}}));return _f(u,o)};
setInterval(()=>{try{if(window.__PROTO_ROL==='admin'&&typeof me!=='undefined'&&me&&!window.__PLAT){window.__PLAT=true;window.__HOTEL=true;render()}}catch(_){}},400)})();
</script><script>'''+fake+'''</script>'''
bar='''<div id="protoBar" style="position:fixed;z-index:2147483000;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 100px);font:600 12px/1 system-ui,sans-serif">
<div style="background:rgba(29,29,31,.86);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);color:#fff;border-radius:999px;padding:5px;display:flex;align-items:center;gap:4px;box-shadow:0 8px 24px rgba(0,0,0,.25);white-space:nowrap">
<span style="padding:0 6px;opacity:.7">Prototipo</span><button data-rol="admin">Carlos</button><button data-rol="supervisor">Supervisor</button><button data-rol="sucursal">Sucursal</button><button id="protoHide" title="Ocultar">✕</button></div></div>
<style>#protoBar button{all:unset;cursor:pointer;padding:6px 9px;border-radius:999px;color:#fff;opacity:.85}#protoBar button.on{background:#0071e3;opacity:1}</style>
<script>(()=>{const B=document.getElementById('protoBar');
B.querySelectorAll('[data-rol]').forEach(b=>{if(b.dataset.rol===window.__PROTO_ROL)b.classList.add('on');b.onclick=()=>{localStorage.setItem('proto_rol',b.dataset.rol);sessionStorage.clear();location.reload()}});
document.getElementById('protoHide').onclick=()=>B.remove()})()</script>'''
src=src.replace('<head>','<head>'+pre,1) if '<head>' in src else re.sub(r'(<head[^>]*>)',lambda m:m.group(1)+pre,src,1)
src=re.sub(r'(<title>[^<]*</title>)',r'\1<meta name="claude:search" content="Prototipo navegable de Nexa en el teléfono con barra inferior y pantalla Apps de mosaicos, con datos de prueba. Se puede cambiar de rol y tocar Inicio, Planes, Apps y Perfil.">',src,1)
i=src.rfind('</body>');src=src[:i]+bar+src[i:]
assert 'znicbyz' not in src and not re.search(r'sb_publishable_[A-Za-z0-9_-]{10,}',src)
open(out+'/index.html','w',encoding='utf-8').write(src)
for f in ['icon-192.png','apple-touch-icon.png','apple/InterVariable.woff2','apple/tema.js','apple/oscuro-sistegua.css']:shutil.copy(R+'nexa/'+f,out+'/'+f)
print(len(src))
