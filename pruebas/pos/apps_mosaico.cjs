/* NEXA POS · mosaico «POS» en Apps (nexa/index.html v698): aparece solo con el módulo pos y un rol pos.* (o para el creador), la cuenta que solo tiene POS entra directo,
   y pos.html cuenta como «última app». Se extraen las funciones reales del index.html y se evalúan con distintos contextos (sin red ni Supabase). */
const fs=require('fs'),path=require('path');const H=fs.readFileSync(path.join(__dirname,'../../nexa/index.html'),'utf8');let f=0;const ok=(c,m)=>{if(!c)f++;console.log((c?'OK    ':'FALLO ')+m)};
const L=H.match(/function lista\(\)\{[\s\S]*?\n return L\}/)[0];
const lista=(w)=>new Function('window','navCount',L+';return lista()')(w,()=>0).map(x=>x.k+':'+(x.u||''));
ok(!lista({__PISOS:true}).some(x=>x.startsWith('po:')),'sin módulo POS no aparece el mosaico');
ok(lista({__POS:true}).includes('po:pos.html'),'con módulo POS aparece «POS» → pos.html');
ok(lista({__PLAT:true}).includes('po:pos.html'),'el creador ve «POS»');
const he=H.match(/async function hotelEnlace\(\)\{[\s\S]*?\}catch\(_\)\{\}\}/)[0];ok(/window\.__POS=es\.some\(e=>\(e\.modulos\|\|\[\]\)\.some\(m=>m&&m\.modulo==='pos'\)&&\(e\.roles\|\|\[\]\)\.some\(r=>String\(r\)\.startsWith\('pos\.'\)\)\)/.test(he),'__POS sale de mi_contexto: módulo pos + rol pos.*');
ok(/location\.replace\('pos\.html'\)/.test(H),'la cuenta que solo tiene POS entra directo a pos.html');
ok(/IC=\{[\s\S]*?po:'<svg/.test(H),'el mosaico tiene ícono propio');
ok((H.match(/\(hotel\|restaurante\|pisos\|herreria\|pos\)/g)||[]).length===3&&/\(hotel\|restaurante\|pisos\|herreria\|pos\)\\\.html\$/.test(fs.readFileSync(path.join(__dirname,'../../nexa/apple/nx-volver.js'),'utf8')),'pos.html cuenta como «última app» (Apps y botón ‹ NEXA)');
const P=fs.readFileSync(path.join(__dirname,'../../nexa/pos.html'),'utf8');
ok(/apple\/tema\.js[^>]*data-oscuro="apple\/oscuro-pos\.css"/.test(P)&&fs.existsSync(path.join(__dirname,'../../nexa/apple/oscuro-pos.css')),'pos.html tiene modo oscuro con su hoja generada');
ok(/<span data-nxv><\/span>/.test(P)&&/apple\/nx-volver\.js/.test(P)&&/apple\/nx-empresas\.js/.test(P)&&/apple\/nx-carga\.js/.test(P),'pos.html trae ‹ NEXA, selector de empresa e indicador de carga');
ok(/\/pos\.html\n  Cache-Control: no-cache/.test(fs.readFileSync(path.join(__dirname,'../../nexa/_headers'),'utf8')),'pos.html sin caché vieja (_headers)');
const NXE=fs.readFileSync(path.join(__dirname,'../../nexa/apple/nx-empresas.js'),'utf8');const pl=(NXE.match(/\n    pos: (\[\[.*\]\])\n/)||[])[1];
const man=JSON.parse(fs.readFileSync(path.join(__dirname,'../../pos/manifiesto.json'),'utf8')).roles.map(r=>r.codigo);
ok(!!pl&&JSON.parse(pl.replace(/'/g,'"')).every(p=>man.includes(p[2]))&&/'cajero'/.test(pl)&&/'administrador'/.test(pl),'v700: «Usuarios: crear y ver» para POS (plantilla con roles reales del módulo: '+(pl?JSON.parse(pl.replace(/'/g,'"')).map(p=>p[2]).join(', '):'—')+')');
console.log(f?`POS APPS: ${f} FALLOS`:'POS APPS OK');process.exit(f?1:0);
