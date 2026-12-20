"""Integra las mejoras de la auditoría (v575) en nexa/index.html. Idempotente: vuelve a reemplazar los bloques marcados.
Uso: python3 pruebas/sistegua/mejoras/integrar.py [versión]"""
import re, sys, pathlib
R = pathlib.Path('/home/user/V209'); H = R / 'nexa/index.html'; D = pathlib.Path(__file__).parent
VER = sys.argv[1] if len(sys.argv) > 1 else 'v577'
s = H.read_text(encoding='utf-8')
css = (D / 'mejoras.css').read_text(encoding='utf-8'); js = (D / 'mejoras.js').read_text(encoding='utf-8')

def bloque(s, tag, ini, fin, cont, ancla):
    s = re.sub(re.escape(ini) + r'.*?' + re.escape(fin), '', s, flags=re.S)
    i = s.rfind(ancla) if tag == 'js' else s.find(ancla)
    assert i > 0, ancla
    return s[:i] + ini + cont + fin + s[i:]

s = bloque(s, 'css', '<style id="mejoras-auditoria">', '</style>', css, '</head><body>')
oc = (D / 'mejoras-oscuro.css').read_text(encoding='utf-8')
s = bloque(s, 'css', '<style id="mejoras-oscuro" data-oscuro="propio">', '</style>', oc, '</head><body>')
s = bloque(s, 'js', '<script id="mejoras-auditoria">', '</script>', js, '</body></html>')

def rep(old, new, n=1):
    global s
    if new in s: return
    c = s.count(old); assert c == n, (c, old[:90]); s = s.replace(old, new)

# 4. Detalle: siguiente paso, estado único por actividad y «Eliminar plan» dentro de «Más»
rep("${progBar(p)}${etapas(p)}", "${progBar(p)}${etapas(p)}${window.mjSig?mjSig(p):''}")
old = "${a.st!=='Aprobada'&&a.deadline<today()?'<span class=\"tag Rechazada\">Vencida</span>':''}${a.eff?`<span class=\"tag ${effCls[a.eff]}\">${a.eff}</span>`:''}${a.dr?'<span class=\"tag Pendiente\">Foto lista</span>':''}<span class=\"tag ${a.st}\">${a.st}</span>"
rep(old, "${window.MJ&&MJ.on()?mjEstado(p,a):`" + old + "`}")
old = "${canDelPlan(p)?`<button class=\"no\" onclick=\"delPlan('${p.id}')\">Eliminar plan</button>`:''}"
rep(old, "${canDelPlan(p)?(window.MJ&&MJ.on()?`<details class=\"mjmas\"><summary>Más</summary><button class=\"no\" onclick=\"delPlan('${p.id}')\">Eliminar plan</button></details>`:`<button class=\"no\" onclick=\"delPlan('${p.id}')\">Eliminar plan</button>`):''}")
# 3. Indicadores: unidad y quién debe el atraso
old = "const kpiDash=ps=>{const ev=ps.reduce((t,p)=>t+p.acts.filter(a=>a.st==='Enviada').length,0),"
rep(old, "const kpiDash=ps=>{const SUBK=(()=>{if(!(window.MJ&&MJ.on()))return{};const np=ps.filter(p=>p.acts.some(a=>a.st==='Enviada')).length,w=ps.filter(p=>tst(p)==='atrasado'&&!p.acts.some(a=>['Pendiente','Rechazada'].includes(a.st)&&!a.dr)).length;return{ev:np?'en '+np+' plan'+(np>1?'es':''):'',atrasado:w?w+' espera'+(w>1?'n':'')+' revisión':''}})();const ev=ps.reduce((t,p)=>t+p.acts.filter(a=>a.st==='Enviada').length,0),")
rep("<b>${n}</b><span>${l}</span>${p?`<svg class=\"kr\"", "<b>${n}</b><span>${l}${SUBK[k]?` <em class=\"mjsub\">· ${SUBK[k]}</em>`:''}</span>${p?`<svg class=\"kr\"")
# 12. Planes por tipo: un tipo distinto (antiguo o importado) cuenta como «Otro» y los porcentajes suman 100
rep("const TY=['Operaciones','Inventarios','Externos','Otro'].map(k=>({k,n:ps.filter(p=>p.type===k).length}))",
    "const TY=['Operaciones','Inventarios','Externos','Otro'].map(k=>({k,n:ps.filter(p=>k==='Otro'?!['Operaciones','Inventarios','Externos'].includes(p.type):p.type===k).length}))")
# versión
s = re.sub(r"const APP_VER='v\d+'", f"const APP_VER='{VER}'", s)
nota = f"/* {VER} · Planes de Acción: mejoras de la auditoría (inicio «Hoy» de la sucursal, revisión rápida, «Qué atender hoy», siguiente paso del plan, actividades frecuentes). Interruptor: PA_CONFIG.mejoras=false. */\n"
if nota not in s: s = s.replace(f"const APP_VER='{VER}'", nota + f"const APP_VER='{VER}'", 1)
H.write_text(s, encoding='utf-8')
for f, pat in [('nexa/sw.js', r'v\d{3}'), ('nexa/manifest.webmanifest', r'v\d{3}')]:
    p = R / f; t = p.read_text(encoding='utf-8'); p.write_text(re.sub(pat, VER, t), encoding='utf-8')
print('ok', VER, len(s))
