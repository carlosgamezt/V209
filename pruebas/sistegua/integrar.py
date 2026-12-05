# Integra «Apple fijo» en nexa/index.html (solo presentación). Idempotente: no hace nada si ya está.
import re,sys
P='nexa/index.html';s=open(P,encoding='utf-8').read()
if 'id="apple-fijo"' in s: sys.exit('ya integrado')
fijo=open('nexa/apple/nexa-apple-fijo.css',encoding='utf-8').read()
sis=open('nexa/apple/sistegua-apple.css',encoding='utf-8').read().replace('url("InterVariable.woff2")','url("apple/InterVariable.woff2")')
# 1) siempre claro
s=s.replace('<html lang="es" ','<html lang="es" data-theme="light" ',1)
n=s.count('@media(prefers-color-scheme:dark)');s=s.replace('@media(prefers-color-scheme:dark)','@media(prefers-color-scheme:dark) and (max-width:0px)')
s=s.replace('<meta name="theme-color" content="#EDEEF9" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121318" media="(prefers-color-scheme: dark)">','<meta name="theme-color" content="#f5f5f7">',1)
s=s.replace('<meta name="color-scheme" content="light dark">','<meta name="color-scheme" content="light">',1)
# 2) pantalla de arranque con la paleta nueva
s=s.replace('html,body{background:#EDEEF9}','html,body{background:#f5f5f7}',1).replace('background:#EDEEF9;z-index:5}','background:#f5f5f7;z-index:5}',1)
s=s.replace('border:3px solid rgba(70,84,245,.22);border-top-color:#4654F5','border:3px solid rgba(0,113,227,.2);border-top-color:#0071e3',1)
# 3) letra Plus Jakarta ya no se usa: se quita su descarga (una petición menos)
gf='<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" media="print" onload="this.media=\'all\'"><noscript><link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet"></noscript>'
assert gf in s; s=s.replace(gf,'',1)
s=s.replace('<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>','<link rel="preload" href="apple/InterVariable.woff2" as="font" type="font/woff2" crossorigin>',1)
# 4) hojas en línea al final del <head> (sin peticiones extra)
i=s.index('</head>');s=s[:i]+'<style id="apple-fijo">'+fijo+'\n'+sis+'</style>'+s[i:]
# 5) versión
s=s.replace("APP_VER='v566'","APP_VER='v567'")
open(P,'w',encoding='utf-8').write(s);print('ok, media oscuras neutralizadas:',n)
