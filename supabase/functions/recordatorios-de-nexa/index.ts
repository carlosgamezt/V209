// Función "recordatorios" de Nexa: avisos automáticos por fecha de vencimiento de los planes de acción.
// La ejecuta Supabase solo (pg_cron) a las 8:30 a. m. ("am") y 1:00 p. m. ("pm") hora de Guatemala.
// Destinatarios: la SUCURSAL recibe los días que le faltan; el SUPERVISOR solo cuando hay evidencias por revisar; Inventarios no recibe recordatorios (su aviso es al completarse el plan, ya existente en la app).
// Reglas: faltan 3, 2, 1 y 0 días -> 2 avisos al día (am y pm).
// Ya vencido -> UN solo aviso final, el día siguiente al plazo (1 día de atraso). Solo actividades que no están aprobadas.
// Dos tareas más (misma función, se eligen con "mode" en el cuerpo de la llamada):
//  - mode "unread": cada hora (7 a. m. a 7 p. m.) avisa a la SUCURSAL que no ha abierto un plan asignado: a las 4, 8 y 12 horas.
//  - mode "badge": cada 15 min repone el aviso fijo (y el numerito del ícono) si el usuario lo borró: "N planes por revisar" para supervisores, administrador (región 2) y sucursales,
//    y "N planes por descargar" para Inventarios (planes completados con informe disponible que nadie de Inventarios ha descargado).
//  - mode "unread" también avisa a INVENTARIOS cuando un informe lleva 4, 8 y 12 horas disponible sin que nadie de Inventarios lo descargue.
// Usa los mismos secretos que super-api: SB_SECRET (o SUPABASE_SERVICE_ROLE_KEY), VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT.
// Secreto nuevo: CRON_SECRET (cualquier texto largo). Desplegar con "Verify JWT" DESACTIVADO (se protege con CRON_SECRET).
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const env = (n: string) => Deno.env.get(n) || ''
const db = () => createClient(env('SUPABASE_URL'), env('SB_SECRET') || env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } })

/* ===== NÚCLEO (lógica pura, probada con fechas simuladas) ===== */
const HECHO_PENDIENTE = ['Pendiente', 'Rechazada'] // la sucursal debe actuar
const HECHO_REVISION = ['Enviada'] // el supervisor debe revisar
const FINAL_DIAS = 1 // el aviso final sale solo al día siguiente del plazo (1 día de atraso)

function diasQueFaltan(deadline: string, hoy: string) {
  return Math.round((Date.parse(deadline + 'T00:00:00Z') - Date.parse(hoy + 'T00:00:00Z')) / 864e5)
}
// ¿toca avisar con d días restantes en este turno ("am"/"pm")?  devuelve 'normal' | 'final' | null
function tocaAvisar(d: number, slot: string) {
  if (d >= 0 && d <= 3) return 'normal' // 3,2,1,0: dos veces al día
  if (d < 0 && d >= -FINAL_DIAS) return 'final' // vencido: un solo aviso final
  return null
}
const plural = (n: number, s: string, p: string) => (n === 1 ? `${n} ${s}` : `${n} ${p}`)
function textoSucursal(id: string, d: number, n: number, kind: string) {
  const act = plural(n, 'actividad', 'actividades')
  if (kind === 'final') return `🔴 Último aviso · ${id}: el plazo venció ayer y quedaron ${act} sin culminar. Serán revisadas.`
  if (d === 0) return `🔴 HOY vence el plan ${id}. Tienes ${act} sin entregar. Entrégalas hoy.`
  if (d === 1) return `🔴 ${id}: te queda 1 día. Tienes ${act} por entregar.`
  if (d === 2) return `🔴 ${id}: te quedan 2 días. Tienes ${act} por entregar.`
  if (d === 3) return `⚠️ ${id}: te quedan 3 días. Tienes ${act} por entregar.`
  return `Recordatorio · ${id}: te quedan ${d} días para entregar ${act}.`
}
function textoSupervisor(id: string, branch: string, d: number, nRev: number, kind: string) {
  const ev = plural(nRev, 'evidencia', 'evidencias')
  if (kind === 'final') return `🔴 Último aviso · ${branch} ${id}: el plazo venció ayer y hay ${ev} sin revisar.`
  const cuando = d === 0 ? 'HOY vence el plazo' : d === 1 ? 'falta 1 día' : `faltan ${d} días`
  const rojo = d <= 2 ? '🔴 ' : d === 3 ? '⚠️ ' : ''
  return `${rojo}${branch} ${id}: ${cuando} y hay ${ev} por revisar.`
}
// plans: [{id,status,region,branch,acts:[{st,deadline,dr}]}]  users: [{id,role,region,branch}]  sent: Set de claves ya enviadas
function construirAvisos(plans: any[], users: any[], hoy: string, slot: string, sent: Set<string>) {
  const out: any[] = []
  for (const p of plans) {
    if (!p || p.status !== 'En proceso') continue
    const acts = (p.acts || []).filter((a: any) => a && a.deadline && !a.dr)
    const pend = acts.filter((a: any) => HECHO_PENDIENTE.includes(a.st))
    const rev = acts.filter((a: any) => HECHO_REVISION.includes(a.st))
    const sucs = users.filter((u) => u.role === 'sucursal' && String(u.region) === String(p.region) && u.branch === p.branch).map((u) => u.id)
    const sups = users.filter((u) => u.role === 'supervisor' && String(u.region) === String(p.region)).map((u) => u.id)
    const minD = (l: any[]) => l.length ? Math.min(...l.map((a) => diasQueFaltan(a.deadline, hoy))) : null
    // Sucursal: solo lo que ella debe entregar
    const dS = minD(pend)
    if (dS !== null && sucs.length) {
      const kind = tocaAvisar(dS, slot)
      if (kind) {
        const dl = pend.map((a: any) => a.deadline).sort()[0]
        const key = kind === 'final' ? `${p.id}|suc|final|${dl}` : `${p.id}|suc|${hoy}|${slot}`
        const nVenc = kind === 'final' ? pend.filter((a: any) => diasQueFaltan(a.deadline, hoy) < 0).length : pend.filter((a: any) => diasQueFaltan(a.deadline, hoy) === dS).length
        if (!sent.has(key)) out.push({ key, to: sucs, plan: p.id, branch: p.branch, urgent: kind === 'final' || dS <= 2, text: textoSucursal(p.id, dS, nVenc, kind), kind, d: dS, aud: 'sucursal' })
      }
    }
    // Supervisor: SOLO cuando hay evidencias enviadas por revisar (el plazo se cuenta con esas actividades)
    const dV = minD(rev)
    if (dV !== null && sups.length) {
      const kind = tocaAvisar(dV, slot)
      if (kind) {
        const dl = rev.map((a: any) => a.deadline).sort()[0]
        const key = kind === 'final' ? `${p.id}|sup|final|${dl}` : `${p.id}|sup|${hoy}|${slot}`
        const nRev = rev.filter((a: any) => kind === 'final' ? diasQueFaltan(a.deadline, hoy) < 0 : diasQueFaltan(a.deadline, hoy) === dV).length
        if (!sent.has(key)) out.push({ key, to: sups, plan: p.id, branch: p.branch, urgent: kind === 'final' || dV <= 2, text: textoSupervisor(p.id, p.branch, dV, nRev, kind), kind, d: dV, aud: 'supervisor' })
      }
    }
  }
  return out
}
// Planes asignados que la sucursal aún no ha abierto. Cada aviso de "Nuevo plan" se marca como leído al abrir el plan o la notificación.
const SIN_LEER_CADA_H = 4, SIN_LEER_MAX = 3
function construirSinLeer(notifs: any[], plans: any[], users: any[], ahora: number, sent: Set<string>) {
  const out: any[] = []
  const porId = new Map(plans.map((p) => [p.id, p]))
  const sucs = new Set(users.filter((u) => u.role === 'sucursal').map((u) => u.id))
  for (const n of notifs) {
    if (!n || !n.pid || !/^Nuevo plan /.test(n.text || '') || n.rec) continue
    const p = porId.get(n.pid)
    if (!p || p.status !== 'En proceso') continue
    if (!(p.acts || []).some((a: any) => a && HECHO_PENDIENTE.includes(a.st) && !a.dr)) continue
    const k = Math.floor((ahora - Number(n.ts || 0)) / (SIN_LEER_CADA_H * 3600e3))
    if (k < 1 || k > SIN_LEER_MAX) continue
    const to = (n.to || []).filter((id: string) => sucs.has(id) && !(n.read || []).includes(id))
    if (!to.length) continue
    const key = `${n.id}|sin-leer|${k}`
    if (sent.has(key)) continue
    out.push({ key, to, plan: p.id, branch: p.branch, urgent: false, aud: 'sucursal', kind: 'sin-leer', d: 0,
      text: `⏰ ${p.id}: tienes un plan asignado que aún no abres (hace ${k * SIN_LEER_CADA_H} horas). Ábrelo y revisa tus actividades.` })
  }
  return out
}
// Informes de Inventarios disponibles que nadie de Inventarios ha descargado (tabla pa_descargas). Disponible = plan Completado y (informe enviado o envío por correo desactivado).
const disponible = (p: any, invMailOn: boolean) => p && p.type === 'Inventarios' && p.status === 'Completado' && (p.sent || !invMailOn)
const sucPermitidas = (u: any, users: any[]) => {
  if (!Array.isArray(u.assigned)) return null // sin lista = todas las sucursales
  return new Set(users.filter((x) => u.assigned.includes(x.id)).map((x) => `${x.region}|${x.branch}`))
}
function horaDisponible(p: any) {
  if (p.sentAt) return Number(p.sentAt)
  let t = 0
  for (const a of p.acts || []) for (const x of a.tl || []) if (x && x[0] === 'a') t = Math.max(t, Number(x[1]) || 0)
  return t
}
function construirSinDescargar(plans: any[], users: any[], descargados: Set<string>, invMailOn: boolean, ahora: number, sent: Set<string>) {
  const out: any[] = []
  const invs = users.filter((u) => u.role === 'inventarios')
  for (const p of plans) {
    if (!disponible(p, invMailOn) || descargados.has(p.id)) continue
    const t = horaDisponible(p)
    if (!t) continue
    const k = Math.floor((ahora - t) / (SIN_LEER_CADA_H * 3600e3))
    if (k < 1 || k > SIN_LEER_MAX) continue
    const to = invs.filter((u) => { const sp = sucPermitidas(u, users); return !sp || sp.has(`${p.region}|${p.branch}`) }).map((u) => u.id)
    if (!to.length) continue
    const key = `${p.id}|dl|${k}`
    if (sent.has(key)) continue
    out.push({ key, to, plan: p.id, branch: p.branch, urgent: false, aud: 'inventarios', kind: 'sin-descargar', d: 0,
      text: `⏳ ${p.id} (${p.branch}): el informe está disponible y aún no se ha descargado (hace ${k * SIN_LEER_CADA_H} horas).` })
  }
  return out
}
// Cuántos pendientes tiene cada usuario para el aviso fijo (mismo criterio que super-api) y de qué sucursales (las más recientes primero)
function contarPendientes(plans: any[], users: any[], descargados: Set<string> = new Set(), invMailOn = true) {
  const out: Array<{ id: string; n: number; lab: string; kind?: string }> = []
  for (const u of users) {
    if (u.role === 'inventarios') {
      const sp = sucPermitidas(u, users)
      const ramas = new Map<string, number>()
      let n = 0
      for (const p of plans) {
        if (!disponible(p, invMailOn) || descargados.has(p.id)) continue
        if (sp && !sp.has(`${p.region}|${p.branch}`)) continue
        n++; ramas.set(p.branch, Math.max(ramas.get(p.branch) || 0, horaDisponible(p)))
      }
      if (n <= 0) continue
      const l = [...ramas.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0])
      out.push({ id: u.id, n, kind: 'dl', lab: !l.length ? '' : l.length === 1 ? l[0] : l[0] + ' y ' + (l.length - 1) + (l.length === 2 ? ' sucursal más' : ' sucursales más') })
      continue
    }
    if (u.role !== 'sucursal' && u.role !== 'supervisor' && u.role !== 'admin') continue
    let n = 0
    const ramas = new Map<string, number>()
    for (const p of plans) {
      if (!p) continue
      if (u.role === 'sucursal') {
        if (p.status === 'En proceso' && String(p.region) === String(u.region) && p.branch === u.branch && (p.acts || []).some((a: any) => HECHO_PENDIENTE.includes(a.st))) n++
      } else if (u.role === 'admin' ? String(p.region) === '2' : String(p.region) === String(u.region)) { // el administrador ve la región 2, igual que en los avisos normales
        let t = 0, c = 0
        for (const a of p.acts || []) if (a && a.st === 'Enviada') { c++; for (const x of a.tl || []) if (x && x[0] === 'e') t = Math.max(t, Number(x[1]) || 0) }
        if (c) { n += c; ramas.set(p.branch, Math.max(ramas.get(p.branch) || 0, t)) }
      }
    }
    if (n <= 0) continue
    const l = [...ramas.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0])
    const lab = !l.length ? '' : l.length === 1 ? l[0] : l[0] + ' y ' + (l.length - 1) + (l.length === 2 ? ' sucursal más' : ' sucursales más')
    out.push({ id: u.id, n, lab, kind: '' })
  }
  return out
}
/* ===== FIN DEL NÚCLEO ===== */

const hoyGT = () => new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10) // Guatemala = UTC-6, sin horario de verano

async function enviar(a: any, avisos: any[]) {
  const pub = env('VAPID_PUBLIC_KEY'), priv = env('VAPID_PRIVATE_KEY')
  if (pub && priv) webpush.setVapidDetails(env('VAPID_SUBJECT') || 'mailto:operaciones2@sistegua.com', pub, priv)
  let enviados = 0
  for (const x of avisos) {
    // 1) se reserva la clave primero: si la función corre dos veces, el segundo intento no repite el aviso
    const { error: ke } = await a.from('pa_recordatorios').insert({ clave: x.key, plan_id: x.plan, audiencia: x.aud })
    if (ke) continue
    // 2) aviso dentro de la app (campana), en rojo si es urgente
    const nid = 'n' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)
    await a.from('pa_docs').insert({ col: 'notifs', id: nid, data: { id: nid, text: x.text, to: x.to, ts: Date.now(), read: [], pid: x.plan, urgent: x.urgent, rec: true } })
    // 3) aviso push al teléfono/computadora (al supervisor se le agrega la sucursal en el título)
    if (pub && priv) {
      const { data: subs } = await a.from('pa_push').select('endpoint,sub').in('user_id', x.to)
      const titulo = (x.urgent ? 'Nexa · 🔴 Urgente' : 'Nexa · Recordatorio') + (x.aud === 'supervisor' && x.branch ? ' · ' + x.branch : '')
      const payload = JSON.stringify({ title: titulo.slice(0, 60), body: x.text.slice(0, 180), pid: x.plan })
      await Promise.all((subs || []).map(async (s: any) => {
        try { await webpush.sendNotification(s.sub, payload, { TTL: 43200, urgency: 'high' }); enviados++ }
        catch (e: any) { if (e && (e.statusCode === 404 || e.statusCode === 410)) await a.from('pa_push').delete().eq('endpoint', s.endpoint) }
      }))
    }
  }
  return enviados
}

// Autenticación de las tareas programadas: el secreto vive solo en la base (tabla nexa_cron_secret) y se comprueba con nexa_cron_check; la función no lo lee ni lo registra.
// (El CRON_SECRET del entorno ya no se usa: quedó anulado en la rotación.)
const BADGE_MAX_SIN_CORRER_MS = 2 * 3600e3
async function autorizado(req: Request) {
  const h = req.headers.get('x-cron-secret') || ''
  if (!h || h.length > 200) return false
  try { const { data } = await db().rpc('nexa_cron_check', { p: h }); return data === true } catch (_) { return false }
}

Deno.serve(async (req) => {
  try {
    if (!(await autorizado(req))) return json({ ok: false, error: 'No autorizado' }, 401)
    const b = await req.json().catch(() => ({}))
    const slot = b.slot === 'pm' ? 'pm' : 'am'
    const mode = b.mode === 'unread' ? 'unread' : b.mode === 'badge' ? 'badge' : 'recordatorios'
    const dry = !!b.dry // prueba: muestra qué enviaría, sin enviar ni guardar nada
    const hoy = dry && /^\d{4}-\d{2}-\d{2}$/.test(b.today || '') ? b.today : hoyGT()
    const a = db()
    // C1 (consumo): el aviso de pendientes solo recalcula si cambió algo que entra en el contador (huella barata en la base).
    // Si nada cambió, los contadores serían idénticos: no se lee ni se reenvía. Una corrida completa al menos cada 2 h.
    // Apagado con el secreto BADGE_OMITIR=no; si la huella no existe o falla, corrida completa como antes.
    let huella = ''
    if (mode === 'badge' && !dry && env('BADGE_OMITIR') !== 'no') {
      try {
        const h = await a.rpc('nexa_badge_huella')
        if (!h.error && typeof h.data === 'string') {
          huella = h.data
          const { data: st } = await a.from('nexa_badge_estado').select('huella,corrida').eq('id', 1).maybeSingle()
          if (st && st.huella === huella && Date.now() - Date.parse(st.corrida) < BADGE_MAX_SIN_CORRER_MS) return json({ ok: true, mode, omitido: true, motivo: 'sin cambios' })
        }
      } catch (_) { huella = '' }
    }
    // Lectura mínima: PostgreSQL entrega solo los campos que usa esta función y solo los planes que pueden generar aviso o contador en este modo (nexa_recordatorios_planes).
    // Retroceso 1: vista ligera (pa_docs_lite); retroceso 2: tabla completa. En los tres casos el resultado es el mismo: aquí solo se usan fechas, estados y asignaciones.
    const modoLect = mode === 'badge' ? 'badge' : mode === 'unread' ? 'unread' : 'recordatorios'
    let plans: any[] = [], fuente = ''
    const forzarVista = dry && b.legacy === true // solo en pruebas: obliga a usar la vista ligera para comparar resultados con la lectura mínima
    const mini = forzarVista ? { error: { message: 'forzado' }, data: null } as any : await a.rpc('nexa_recordatorios_planes', { p_modo: modoLect })
    if (!mini.error && Array.isArray(mini.data)) { plans = mini.data; fuente = 'lectura minima' }
    else {
      console.error('recordatorios: la lectura mínima no respondió:', mini.error && mini.error.message)
      const lite = await a.from('pa_docs_lite').select('data').eq('col', 'plans').limit(5000)
      const { data: pl } = lite.error ? await a.from('pa_docs').select('data').eq('col', 'plans').limit(5000) : lite
      plans = (pl || []).map((r: any) => r.data); fuente = lite.error ? 'tabla (RETROCESO: la vista no está disponible)' : 'vista ligera (retroceso)'
    }
    // Medición real de lo que lee cada corrida (queda en la respuesta de pg_net y en los registros de la función)
    const lectura = { fuente, modo: modoLect, planes: plans.length, kb_planes: Math.round(JSON.stringify(plans).length / 1024) }
    // Usuarios: solo los 4 campos usados (antes se bajaba el registro completo de cada usuario)
    let users: any[] = []
    const us = await a.from('pa_docs').select('id,role:data->>role,region:data->>region,branch:data->>branch,assigned:data->assigned').eq('col', 'users').limit(5000)
    if (!us.error) users = (us.data || []).map((r: any) => ({ id: r.id, role: r.role, region: r.region, branch: r.branch, assigned: r.assigned }))
    else {
      const { data: full } = await a.from('pa_docs').select('id,data').eq('col', 'users').limit(5000)
      users = (full || []).map((r: any) => ({ id: r.id, role: r.data && r.data.role, region: r.data && r.data.region, branch: r.data && r.data.branch, assigned: r.data && r.data.assigned }))
    }
    ;(lectura as any).usuarios = users.length
    console.log('recordatorios lectura', JSON.stringify(lectura))
    // Configuración y descargas: solo los modos que las usan (el recordatorio diario por fecha no las necesita)
    let invMailOn = true
    let descargados = new Set<string>()
    if (modoLect !== 'recordatorios') {
      const { data: cf } = await a.from('pa_docs').select('data').eq('col', 'meta').eq('id', 'cfg').maybeSingle()
      invMailOn = !(cf && cf.data && cf.data.invMail === false)
      try {
        const { data: dl } = await a.from('pa_descargas').select('plan_id,role,manual').or('role.eq.inventarios,manual.eq.true').limit(20000)
        descargados = new Set((dl || []).map((r: any) => r.plan_id))
      } catch (_) { /* si la tabla aún no existe, no hay avisos de descarga */ }
    }

    if (mode === 'badge') {
      const lista = contarPendientes(plans, users, descargados, invMailOn)
      if (dry) return json({ ok: true, dry: true, mode, total: lista.length, usuarios: lista, lectura })
      const pub = env('VAPID_PUBLIC_KEY'), priv = env('VAPID_PRIVATE_KEY')
      if (!pub || !priv) return json({ ok: false, error: 'Faltan las claves VAPID' }, 500)
      webpush.setVapidDetails(env('VAPID_SUBJECT') || 'mailto:operaciones2@sistegua.com', pub, priv)
      let n = 0
      for (const u of lista) {
        const { data: subs } = await a.from('pa_push').select('endpoint,sub').eq('user_id', u.id)
        const payload = JSON.stringify({ title: 'Nexa', body: '', refresh: true, pend: u.n, lab: u.lab, kind: u.kind || '' })
        await Promise.all((subs || []).map(async (s: any) => {
          try { await webpush.sendNotification(s.sub, payload, { TTL: 900, urgency: 'normal' }); n++ }
          catch (e: any) { if (e && (e.statusCode === 404 || e.statusCode === 410)) await a.from('pa_push').delete().eq('endpoint', s.endpoint) }
        }))
      }
      if (huella) { try { await a.from('nexa_badge_estado').upsert({ id: 1, huella, corrida: new Date().toISOString() }) } catch (_) { /* la próxima corrida será completa */ } }
      return json({ ok: true, mode, usuarios: lista.length, push: n, lectura })
    }

    const { data: ya } = await a.from('pa_recordatorios').select('clave').gte('created_at', new Date(Date.now() - 20 * 864e5).toISOString()).limit(20000)
    const sent = new Set((ya || []).map((r: any) => r.clave))
    let avisos: any[]
    if (mode === 'unread') {
      const desde = Date.now() - (SIN_LEER_MAX + 1) * SIN_LEER_CADA_H * 3600e3
      const { data: nt } = await a.from('pa_docs').select('data').eq('col', 'notifs').gte('data->>ts', String(desde)).limit(5000)
      avisos = construirSinLeer((nt || []).map((r: any) => r.data), plans, users, Date.now(), sent).concat(construirSinDescargar(plans, users, descargados, invMailOn, Date.now(), sent))
    } else avisos = construirAvisos(plans, users, hoy, slot, sent)
    if (dry) return json({ ok: true, dry: true, mode, hoy, slot, lectura, total: avisos.length, avisos: avisos.map((x) => ({ plan: x.plan, para: x.aud, d: x.d, urgente: x.urgent, texto: x.text })) })
    const push = await enviar(a, avisos)
    return json({ ok: true, mode, hoy, slot, avisos: avisos.length, push, lectura })
  } catch (e: any) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500)
  }
})
