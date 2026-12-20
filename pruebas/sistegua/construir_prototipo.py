import re,sys
src=open('/home/user/V209/nexa/index.html',encoding='utf-8').read()
fake=open('/home/user/V209/pruebas/egress/fake_supabase.js',encoding='utf-8').read()
src=re.sub(r'https://znicbyzszdztwyecydbl\.supabase\.co','https://fake.supabase.co',src)
src=re.sub(r'sb_publishable_[A-Za-z0-9_-]{10,}','k',src)
src=src.replace("navigator.serviceWorker.register('sw.js')","Promise.resolve()")
pre='''<script>/* PROTOTIPO: datos de prueba, sin conexión a Supabase real */
try{localStorage.removeItem('nx_salio')}catch(_){}
window.__EG={maxPlans:30,acts:4,thumbs:8,notifs:60,arqueos:30,descargas:30,mensual:30,caps:{},user:'admin'};
window.__PROTO_LOOK=(()=>{try{return localStorage.getItem('proto_look')||'nuevo'}catch(_){return 'nuevo'}})();
if(window.__PROTO_LOOK==='nuevo')document.documentElement.setAttribute('data-theme','light');
</script><script>'''+fake+'''</script><script>
(()=>{let r='admin';try{r=localStorage.getItem('proto_rol')||'admin'}catch(_){}
const ID={admin:'admin',supervisor:'sup1',sucursal:'br1-4ta.calle',inventarios:'inv',visualizador:'vis'};__EG.user=ID[r]||'admin';
const _f=window.fetch;window.fetch=(u,o)=>{const s=String(u&&u.url||u);if(/functions\\/v1\\//.test(s))return Promise.resolve(new Response('{"ok":true}',{headers:{'content-type':'application/json'}}));return _f(u,o)};})();
</script>'''
look='<link id="protoA" rel="stylesheet" href="nexa-apple-fijo.css"><link id="protoB" rel="stylesheet" href="sistegua-apple.css"><script>if(window.__PROTO_LOOK!=="nuevo"){document.getElementById("protoA").remove();document.getElementById("protoB").remove()}</script>'
bar='''<div id="protoBar" style="position:fixed;z-index:2147483000;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 96px);font:600 12px/1 system-ui,sans-serif">
<div style="background:rgba(29,29,31,.86);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);color:#fff;border-radius:999px;padding:5px;display:flex;align-items:center;gap:4px;box-shadow:0 8px 24px rgba(0,0,0,.25);white-space:nowrap">
<button data-look="nuevo">Nuevo</button><button data-look="antes">Antes</button><span style="width:1px;height:16px;background:rgba(255,255,255,.25);margin:0 2px"></span>
<button data-rol="admin">Admin</button><button data-rol="supervisor">Supervisor</button><button data-rol="sucursal">Sucursal</button><button id="protoHide" title="Ocultar">✕</button></div></div>
<style>#protoBar button{all:unset;cursor:pointer;padding:6px 9px;border-radius:999px;color:#fff;opacity:.85}#protoBar button.on{background:#0071e3;opacity:1}@media(min-width:821px){#protoBar{bottom:20px!important}}</style>
<script>(()=>{const B=document.getElementById('protoBar');let r='admin';try{r=localStorage.getItem('proto_rol')||'admin'}catch(_){}
B.querySelectorAll('[data-look]').forEach(b=>{if(b.dataset.look===window.__PROTO_LOOK)b.classList.add('on');b.onclick=()=>{localStorage.setItem('proto_look',b.dataset.look);location.reload()}});
B.querySelectorAll('[data-rol]').forEach(b=>{if(b.dataset.rol===r)b.classList.add('on');b.onclick=()=>{localStorage.setItem('proto_rol',b.dataset.rol);location.reload()}});
document.getElementById('protoHide').onclick=()=>B.remove()})()</script>'''
src=src.replace('<head>','<head>'+pre,1)
src=src.replace('</head>',look+'</head>',1)
i=src.rfind('</body>'); src=src[:i]+bar+src[i:]
assert 'znicbyz' not in src and not re.search(r'sb_publishable_[A-Za-z0-9_-]{10,}',src)
open('/tmp/sg/art/index.html','w',encoding='utf-8').write(src)
print(len(src))
