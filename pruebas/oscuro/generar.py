"""Genera la «hoja oscura» de una pantalla de Nexa a partir de sus hojas claras.
Toma cada regla con colores, conserva su selector (prefijado con html[data-tema=oscuro]) y su orden,
y traduce cada color a su equivalente oscuro estilo Apple según su papel (fondo, texto, borde, sombra).
Solo presentación: no toca datos, permisos ni lógica. Uso: python3 generar.py salida.css entrada1.css|.html ..."""
import re, sys, colorsys
PAL = [(3,(255,69,58)),(36,(255,159,10)),(52,(255,214,10)),(135,(48,209,88)),(178,(102,212,207)),(192,(64,200,224)),(218,(10,132,255)),(252,(94,92,230)),(280,(191,90,242)),(345,(255,55,95))]
NAMED = {'white':(255,255,255,1),'black':(0,0,0,1),'transparent':None}
P = 'html[data-tema=oscuro]'
PSEUDO=[False]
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
def neutral(r,g,b): return max(r,g,b)-min(r,g,b)<20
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
            elif l<=.75: v=152-(l-.5)/.25*53
            else: v=99
            return gray(v,a)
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
    if role=='text': return fmt(*base,a) if base!=(10,132,255) else fmt(64,156,255,a)
    if role=='border':
        return fmt(*base,a*.45) if l>.8 else fmt(*base,a)
    if l>.82: return fmt(*base,a*.2)                              # fondos pastel → tinte translúcido
    return fmt(*base,a)
COL=re.compile(r'#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b')
def role_of(prop,val):
    p=prop.lower()
    if p.startswith('--'):
        if re.search(r'ink|text|mut|fg|tc\b',p): return 'text'
        if re.search(r'line|sep|border|ring',p): return 'border'
        if 'shadow' in p: return 'shadow'
        return 'bg'
    if p in('color','fill','stroke','caret-color','-webkit-text-fill-color','text-decoration-color','accent-color'): return 'text'
    if p.startswith('border') or p.startswith('outline') or p=='column-rule': return 'border'
    if 'shadow' in p: return 'shadow'
    if p.startswith('background') or p=='scrollbar-color': return 'bg'
    return None
def conv_val(prop,val):
    role=role_of(prop,val)
    if role is None: return None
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
        if decls and any(COL.search(d.split(':',1)[1]) or '%23' in d for d in decls) or decls and any(re.search(r':\s*(none|0|transparent|inherit|unset|initial|revert)\b',d) for d in decls): res.append(pref(head)+'{'+';'.join(decls)+'}')
    return ''.join(res)
def leer(f):
    t=open(f,encoding='utf-8').read()
    if f.endswith('.html'):
        t=re.sub(r'<script\b[^>]*>.*?</script>','',t,flags=re.S)  # plantillas de impresión dentro de JS: fuera
        t='\n'.join(c for a,c in re.findall(r'<style([^>]*)>(.*?)</style>',t,re.S) if 'data-oscuro="propio"' not in a)  # v582: los bloques que ya traen su propio oscuro no se traducen
    return re.sub(r'/\*.*?\*/','',t,flags=re.S)
if __name__=='__main__':
    out=sys.argv[1]; extra=[f for f in sys.argv[2:] if f.startswith('+')]; ent=[f for f in sys.argv[2:] if not f.startswith('+')]
    css=''.join(walk(leer(f)) for f in ent)+''.join(re.sub(r'/\*.*?\*/','',open(f[1:],encoding='utf-8').read(),flags=re.S) for f in extra)
    open(out,'w',encoding='utf-8').write('/* NEXA · modo oscuro. GENERADO por pruebas/oscuro/generar.py desde las hojas claras (no editar a mano; ajustes en pruebas/oscuro/base-*.css).\n   Solo pantalla: impresiones y facturas siguen en blanco. */\n@media screen{'+css+'}\n')
    print(out,len(css))
