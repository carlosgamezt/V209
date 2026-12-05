#!/bin/bash
# Modo oscuro (PROTOTIPO): genera las hojas oscuras desde las hojas reales y arma el prototipo en /home/user/art.
# No toca nexa/: nada queda enlazado en producción. Uso: bash pruebas/oscuro/construir.sh
set -e; R=$(cd "$(dirname "$0")/../.." && pwd); O=$R/pruebas/oscuro; A=/home/user/art
python3 $O/generar.py /tmp/sg-gen.css $R/nexa/index.html
(cd $R/nexa/apple && python3 $O/generar.py /tmp/hotel-gen.css nexa-apple-v48.css hotel.css nexa-apple-fijo.css)
rm -rf $A; mkdir -p $A/apple $A/oscuro /tmp/sg/art
cat /tmp/hotel-gen.css $O/base-hotel.css > $A/oscuro/hotel-oscuro.css; cat /tmp/sg-gen.css $O/base-sg.css > $A/oscuro/sistegua-oscuro.css
cp $O/oscuro.js $O/tema.js $A/oscuro/; cp $O/inicio-prototipo.html $A/index.html
cp $R/nexa/apple/{InterVariable.woff2,nexa-apple-v48.css,hotel.css,nexa-apple-fijo.css} $A/apple/; cp $R/nexa/{icon-192.png,apple-touch-icon.png} $A/
python3 $R/pruebas/sistegua/construir_prototipo.py >/dev/null
python3 - <<'P'
import re
A='/home/user/art/';head='<script src="oscuro/tema.js"></script><script src="oscuro/oscuro.js"></script>'
s=open('/home/user/V209/nexa/hotel.html',encoding='utf-8').read()
s=s.replace('<script src="config.js"></script>','<script>window.HOT_DEMO=1;window.PA_CONFIG={url:"https://fake.supabase.co",key:"k"};</script>').replace('<script src="supabase.js"></script>','')
s=s.replace('<head>','<head>'+head,1);s=re.sub(r'(<link rel="stylesheet" href="apple/nexa-apple-fijo.css[^"]*">)',r'\1<link rel="stylesheet" href="oscuro/hotel-oscuro.css">',s,count=1)
s=re.sub(r"navigator\.serviceWorker\.register\([^)]*\)","Promise.resolve()",s)
assert 'znicbyz' not in s and not re.search(r'sb_publishable_[A-Za-z0-9_-]{10,}',s);open(A+'hotel.html','w',encoding='utf-8').write(s)
t=open('/tmp/sg/art/index.html',encoding='utf-8').read()
t=re.sub(r'<div id="protoBar".*?</script>','',t,count=1,flags=re.S).replace('<link rel="preload" href="supabase.js" as="script">','')
t=re.sub(r'<link id="protoA".*?</script>','<link rel="stylesheet" href="oscuro/sistegua-oscuro.css">',t,count=1,flags=re.S)
t=re.sub(r"window\.__PROTO_LOOK=\(.*?\)\(\);","window.__PROTO_LOOK='nuevo';",t,count=1).replace('<head>','<head>'+head,1)
assert 'sistegua-oscuro' in t and 'znicbyz' not in t;open(A+'sistegua.html','w',encoding='utf-8').write(t)
P
echo "Prototipo en $A (abrir con un servidor local). Capturas: node $O/capturas.cjs"
