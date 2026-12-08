"""Genera la «hoja oscura» de una pantalla de Nexa a partir de sus hojas claras.
Toma cada regla con colores, conserva su selector (prefijado con html[data-tema=oscuro]) y su orden,
y traduce cada color a su equivalente oscuro estilo Apple según su papel (fondo, texto, borde, sombra).
Solo presentación: no toca datos, permisos ni lógica. Uso: python3 generar.py salida.css entrada1.css|.html ..."""
import re, sys, colorsys
PAL = [(3,(255,69,58)),(25,(255,159,10)),(52,(255,214,10)),(135,(48,209,88)),(178,(102,212,207)),(192,(64,200,224)),(218,(10,132,255)),(252,(94,92,230)),(280,(191,90,242)),(345,(255,55,95))]
NAMED = {'white':(255,255,255,1),'black':(0,0,0,1),'transparent':None}
P = 'html[data-tema=oscuro]'
PSEUDO=[False]
# Contraste AA (4.5:1): el texto de color usa una versión más clara del tono; el fondo sólido de botones y
# avisos (con letra blanca) usa una más profunda. Bordes y tintes pastel usan el tono iOS normal.
TXT={(255,69,58):(255,129,121),(10,132,255):(93,174,255),(94,92,230):(158,157,240),(255,55,95):(255,123,149),(191,90,242):(211,143,246)}
FON={(255,69,58):(215,0,21),(10,132,255):(0,113,227),(94,92,230):(88,86,214),(255,55,95):(211,15,69),(191,90,242):(154,69,200)}
VAR_DEF={}  # --variable → valores definidos (para resolver var() de uso mixto: texto y fondo)
def parse(c):
    c=c.strip().lower()
    if c in NAMED: return NAMED[c]
    m=re.fullmatch(r'#([0-9a-f]{3,8})',c)
    if m:
        h=m.group(1)
        if len(h) in (3,4): h=''.join(x*2 for x in h)
        a=int(h[6:8],16)/255 if len(h)==8 else 1
        return (int(h[0:2],16),int(h[2:4],16),int(h[4:6],16),a)
    m=re.fullmatch(r'rgba?\(([^)]*)\)',c)
    if m:
        p=re.split(r'[\s,/]+',m.group(1).strip())
        try:
            v=[float(x[:-1])*2.55 if x.endswith('%') else float(x) for x in p[:3]]
            a=p[3] if len(p)>3 else '1'; a=float(a[:-1])/100 if a.endswith('%') else float(a)
            return (*v,a)
        except: return None
    return None
def fmt(r,g,b,a):
    r,g,b=[max(0,min(255,round(x))) for x in (r,g,b)]
    return f'#{r:02x}{g:02x}{b:02x}' if a>=.999 else f'rgba({r},{g},{b},{round(a,3)})'
def hsl(r,g,b):
    h,l,s=colorsys.rgb_to_hls(r/255,g/255,b/255); return h*360,s,l
def vivid(h):
    best=min(PAL,key=lambda p:min(abs(p[0]-h),360-abs(p[0]-h))); return best[1]
def neutral(r,g,b):  # grises, incluidos los gris-azulados oscuros (#475569) que son texto secundario
    if max(r,g,b)-min(r,g,b)<20: return True
    h,s,l=hsl(r,g,b); return l<.5 and s<.25
def gray(v,a): return fmt(v,v,v+2 if v<250 else v,a)
def mapc(col,role):
    r,g,b,a=col; h,s,l=hsl(r,g,b)
    if role=='shadow':
        return fmt(255,255,255,min(a,.08)) if l>.6 else fmt(0,0,0,min(1,a*2.2))
    if neutral(r,g,b):
        if role=='text':
            if l>.97: return fmt(r,g,b,a)                       # texto blanco sobre botones de color: igual
            if l<=.13: v=245
            elif l<=.5: v=245-(l-.13)/.37*93
            elif l<=.75: v=152-(l-.5)/.25*10
            else: v=142
            return gray(max(v,142),max(a,.85) if a<1 else a)
        if role=='border':
            if l>.97: return fmt(255,255,255,min(a,.1))
            v=56 if l>=.9 else 72 if l>=.8 else 99 if l>=.5 else 152
            return gray(v,a)
        # fondo
        if a<.5 and l<.3: return fmt(255,255,255,min(1,a*1.6))   # velos negros de hover → velo claro
        if l>=.985: v=28
        elif l>=.94: v=44
        elif l>=.88: v=58
        elif l>=.75: v=72
        elif l>=.45: v=99
        else: v=58
        return gray(v,a)
    base=vivid(h)
    if role=='text' and l>.85: return fmt(r,g,b,a)               # texto pálido (sobre barras de color): igual
    if role=='text': return fmt(*TXT.get(base,base),a)
    if role=='border':
        return fmt(*base,a*.45) if l>.8 else fmt(*base,a)
    if l>.82: return fmt(*base,a*.2)                              # fondos pastel → tinte translúcido
    if a<.5: return fmt(*base,a)                                  # velos de color: tono normal
    return fmt(*FON.get(base,base),a)
COL=re.compile(r'#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b')
VAR_USO={}  # --variable → {papel: veces}, llenado antes de generar (uso real en las hojas)
def role_of(prop,val):
    p=prop.lower()
    if p.startswith('--'):
        uso=VAR_USO.get(p)
        if uso: return max(uso,key=uso.get)
        if re.search(r'ink|text|mut|fg|tc\b|tinta|gris|texto|letra',p): return 'text'
        if re.search(r'line|sep|border|ring|linea|borde',p): return 'border'
        if 'shadow' in p or 'sombra' in p: return 'shadow'
        c=COL.search(val); c=parse(c.group(0)) if c else None
        if c and neutral(*c[:3]) and hsl(*c[:3])[2]<.5: return 'text'   # gris oscuro sin uso conocido: casi siempre es texto
        return 'bg'
    if p in('color','fill','stroke','caret-color','-webkit-text-fill-color','text-decoration-color','accent-color'): return 'text'
    if p.startswith('border') or p.startswith('outline') or p=='column-rule': return 'border'
    if 'shadow' in p: return 'shadow'
    if p.startswith('background') or p=='scrollbar-color': return 'bg'
    return None
def conv_val(prop,val):
    role=role_of(prop,val)
    if role is None: return None
    if role in('text','bg') and not prop.startswith('--'):
        def sust(m):  # var(--x) con un solo valor de color vivo, usada como texto Y como fondo: color concreto según su papel aquí
            v=m.group(1).lower(); vals=VAR_DEF.get(v,set()); uso=VAR_USO.get(v,{})
            if len(vals)!=1 or not('text' in uso and 'bg' in uso) or max(uso,key=uso.get)==role: return m.group(0)
            c=COL.fullmatch(next(iter(vals)).strip())
            c=parse(c.group(0)) if c else None
            if not c: return m.group(0)
            return mapc(c,role)
        val=re.sub(r'var\((--[\w-]+)(?:\s*,[^()]*)?\)',sust,val)
    if prop.lower().startswith('--') and not COL.search(val): return None
    def rep(m):
        c=parse(m.group(0))
        if c is None: return m.group(0)
        if prop.lower()=='stroke' and neutral(*c[:3]) and hsl(*c[:3])[2]>.97: return fmt(28,28,30,c[3])  # halo blanco de textos → halo oscuro
        if PSEUDO[0] and role=='bg' and neutral(*c[:3]) and hsl(*c[:3])[2]>.97: return m.group(0)  # bolitas de interruptores y marcas: siguen blancas
        return mapc(c,role)
    out=[];i=0
    for m in re.finditer(r'url\((?:"[^"]*"|\'[^\']*\'|[^)]*)\)',val):  # svg en url(): colores codificados como texto
        out.append(COL.sub(rep,val[i:m.start()]))
        out.append(re.sub(r'%23([0-9a-fA-F]{6})',lambda k:mapc(parse('#'+k.group(1)),'text').replace('#','%23') if len(mapc(parse('#'+k.group(1)),'text'))==7 else k.group(0),m.group(0)))
        i=m.end()
    out.append(COL.sub(rep,val[i:]))
    return ''.join(out)  # se emite aunque no cambie: conserva el orden de la cascada (border:0, background:none…)
def split_decl(body):
    parts=[];d=0;q=None;cur=''
    for ch in body:
        if q:
            cur+=ch
            if ch==q: q=None
            continue
        if ch in'"\'': q=ch
        elif ch=='(': d+=1
        elif ch==')': d-=1
        elif ch==';' and d==0: parts.append(cur);cur='';continue
        cur+=ch
    parts.append(cur); return [p for p in parts if p.strip()]
def pref(sel):
    out=[]
    for s in re.split(r',(?![^()]*\))',sel):
        s=s.strip()
        if not s: continue
        if re.match(r'html\b',s): s=P+s[4:]
        elif s.startswith(':root'): s=P+s
        else: s=P+' '+s
        out.append(s)
    return ','.join(out)
def walk(css):
    res=[];i=0;n=len(css)
    while i<n:
        j=css.find('{',i)
        if j<0: break
        head=css[i:j].strip(); d=1;k=j+1;q=None
        while k<n and d:
            ch=css[k]
            if q:
                if ch==q: q=None
            elif ch in'"\'': q=ch
            elif ch=='{': d+=1
            elif ch=='}': d-=1
            k+=1
        body=css[j+1:k-1]; i=k
        if head.startswith('@'):
            if re.match(r'@(media|supports|container|layer)',head) and 'prefers-color-scheme' not in head and 'print' not in head:
                inner=walk(body)
                if inner: res.append(head+'{'+inner+'}')
            continue
        if 'prefers-color-scheme' in head or re.search(r'logo|marca',head,re.I): continue
        decls=[]; PSEUDO[0]=bool(re.search(r':(after|before)\b',head))
        for dcl in split_decl(body):
            if ':' not in dcl: continue
            p,v=dcl.split(':',1); p=p.strip()
            nv=conv_val(p,v)
            if nv is not None: decls.append(p+':'+nv.strip())
        decls=asegurar(decls)
        if decls and any(COL.search(d.split(':',1)[1]) or '%23' in d for d in decls) or decls and any(re.search(r':\s*(none|0|transparent|inherit|unset|initial|revert)\b',d) for d in decls): res.append(pref(head)+'{'+';'.join(decls)+'}')
    return ''.join(res)
def lum(c):
    v=[x/255 for x in c[:3]]; v=[x/12.92 if x<=.03928 else ((x+.055)/1.055)**2.4 for x in v]
    return .2126*v[0]+.7152*v[1]+.0722*v[2]
def asegurar(decls):
    """Si la misma regla pone fondo sólido y color de letra, garantiza 4.5:1 (si no, letra blanca o negra)."""
    fondo=letra=None
    for i,d in enumerate(decls):
        p,v=d.split(':',1); p=p.strip().lower()
        if p in('background','background-color'):
            cs=COL.findall(v)
            if len(cs)==1 and 'gradient' not in v and 'url(' not in v:
                c=parse(cs[0])
                if c and c[3]>=.95: fondo=c
        elif p=='color':
            cs=COL.findall(v)
            if len(cs)==1 and v.strip().replace('!important','').strip()==cs[0]:
                c=parse(cs[0])
                if c and c[3]>=.95: letra=(i,c,p)
    if not fondo or not letra: return decls
    i,c,p=letra; lf,lt=lum(fondo),lum(c)
    if (max(lf,lt)+.05)/(min(lf,lt)+.05)>=4.5: return decls
    nueva='#ffffff' if (1.05)/(lf+.05)>=(lf+.05)/.05 else '#000000'
    imp=' !important' if 'important' in decls[i] else ''
    decls=list(decls); decls[i]=p+':'+nueva+imp; return decls
def contar_usos(css):
    for m in re.finditer(r'(--[\w-]+)\s*:\s*([^;{}]+)',css): VAR_DEF.setdefault(m.group(1).lower(),set()).add(m.group(2).strip())
    for m in re.finditer(r'([-a-zA-Z]+)\s*:\s*([^;{}]*var\(--[^;{}]*)',css):
        prop=m.group(1).lower()
        if prop.startswith('--'): continue
        r=role_of(prop,'')
        if not r: continue
        for v in re.findall(r'var\((--[\w-]+)',m.group(2)):
            d=VAR_USO.setdefault(v.lower(),{}); d[r]=d.get(r,0)+1
def leer(f):
    t=open(f,encoding='utf-8').read()
    if f.endswith('.html'):
        t=re.sub(r'<script\b[^>]*>.*?</script>','',t,flags=re.S)  # plantillas de impresión dentro de JS: fuera
        t='\n'.join(re.findall(r'<style(?![^>]*data-oscuro="propio")[^>]*>(.*?)</style>',t,re.S))
    return re.sub(r'/\*.*?\*/','',t,flags=re.S)
if __name__=='__main__':
    out=sys.argv[1]; extra=[f for f in sys.argv[2:] if f.startswith('+')]; ent=[f for f in sys.argv[2:] if not f.startswith('+')]
    textos=[leer(f) for f in ent]
    for t in textos: contar_usos(t)
    css=''.join(walk(t) for t in textos)+''.join(re.sub(r'/\*.*?\*/','',open(f[1:],encoding='utf-8').read(),flags=re.S) for f in extra)
    open(out,'w',encoding='utf-8').write('/* NEXA · modo oscuro. GENERADO por pruebas/oscuro/generar.py desde las hojas claras (no editar a mano; ajustes en pruebas/oscuro/base-*.css).\n   Solo pantalla: impresiones y facturas siguen en blanco. */\n@media screen{'+css+'}\n')
    print(out,len(css))
