// C1: el aviso de pendientes (mode badge, real, no dry) se omite cuando la huella no cambió y se recalcula cuando cambia o pasan 2 h.
// Ejecuta la función de verdad con Deno contra un PostgREST simulado. Sin la función de huella: corrida completa como antes.
import { generateKeyPairSync } from 'node:crypto'
const plan = (id: string) => ({ id, status: 'En proceso', region: 2, branch: 'Mixco', type: 'Inventarios', acts: [{ st: 'Pendiente', deadline: '2026-12-01', dr: null, tl: [] }] })
const PL = [plan('P1')]
const users = [{ id: 'u1', role: 'sucursal', region: '2', branch: 'Mixco', assigned: null }]
let huella = 'H1', huellaOk = true, estado: any = null, lecturas = 0, pushLeidos = 0
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } })
const fake = Deno.serve({ port: 0, onListen() {} }, async (r) => {
  const u = new URL(r.url), p = u.pathname
  if (p.endsWith('/rpc/nexa_cron_check')) return json(true)
  if (p.endsWith('/rpc/nexa_badge_huella')) return huellaOk ? json(huella) : json({ message: 'no existe' }, 404)
  if (p.endsWith('/rpc/nexa_recordatorios_planes')) { lecturas++; return json(PL) }
  if (p.endsWith('/nexa_badge_estado')) {
    if (r.method === 'GET') return estado ? json(estado) : json(null, 406)
    const b = await r.json(); estado = Array.isArray(b) ? b[0] : b; return json([estado], 201)
  }
  if (p.endsWith('/pa_push')) { pushLeidos++; return json([]) }
  if (p.endsWith('/pa_docs')) {
    const col = (u.searchParams.get('col') || '').replace('eq.', '')
    if (col === 'users') return json(users)
    if (col === 'meta') return json({ data: {} })
    return json([])
  }
  return json([])
})
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const pubJwk: any = publicKey.export({ format: 'jwk' }), privJwk: any = privateKey.export({ format: 'jwk' })
const b64 = (s: string) => Buffer.from(s, 'base64url')
const VPUB = Buffer.concat([Buffer.from([4]), b64(pubJwk.x), b64(pubJwk.y)]).toString('base64url'), VPRIV = privJwk.d
const PORT = 18700 + Math.floor(Math.random() * 500)
const envBase: Record<string, string> = { SUPABASE_URL: `http://127.0.0.1:${fake.addr.port}`, SB_SECRET: 'x', VAPID_PUBLIC_KEY: VPUB, VAPID_PRIVATE_KEY: VPRIV, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${PORT}` }
const arrancar = async (extra: Record<string, string> = {}) => {
  const c = new Deno.Command(Deno.execPath(), { args: ['run', '-A', new URL('../../supabase/functions/recordatorios-de-nexa/index.ts', import.meta.url).pathname], env: { ...envBase, ...extra }, stdout: 'null', stderr: 'null' }).spawn()
  for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.body?.cancel()); break } catch { await new Promise((r) => setTimeout(r, 250)) } }
  return c
}
let fallos = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallos++ }
const badge = async () => (await fetch(`http://127.0.0.1:${PORT}/`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-cron-secret': 's' }, body: JSON.stringify({ mode: 'badge' }) })).json()
let child = await arrancar()
let r = await badge(); ok(r.ok && !r.omitido && lecturas === 1 && estado?.huella === 'H1', 'primera corrida: completa y guarda la huella')
r = await badge(); ok(r.ok && r.omitido === true && lecturas === 1 && pushLeidos === 1, 'misma huella: se omite (sin leer planes ni suscripciones)')
huella = 'H2'; r = await badge(); ok(r.ok && !r.omitido && lecturas === 2 && estado.huella === 'H2', 'cambió un plan/usuario/descarga/suscripción: corrida completa')
estado.corrida = new Date(Date.now() - 3 * 3600e3).toISOString(); r = await badge(); ok(!r.omitido && lecturas === 3, 'misma huella pero más de 2 h sin corrida completa: corrida completa')
r = await (await fetch(`http://127.0.0.1:${PORT}/`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-cron-secret': 's' }, body: JSON.stringify({ mode: 'badge', dry: true }) })).json()
ok(r.dry && lecturas === 4, 'modo de prueba (dry): nunca se omite')
huellaOk = false; r = await badge(); ok(!r.omitido && lecturas === 5, 'sin la función de huella (C1 no aplicada): corrida completa como hoy')
child.kill(); await new Promise((r) => setTimeout(r, 300))
huellaOk = true; child = await arrancar({ BADGE_OMITIR: 'no' }); r = await badge(); r = await badge(); ok(!r.omitido && lecturas === 7, 'interruptor BADGE_OMITIR=no: siempre corrida completa')
child.kill(); await fake.shutdown(); console.log(fallos ? 'C1 FALLO ' + fallos : 'C1 OK'); Deno.exit(fallos ? 1 : 0)
