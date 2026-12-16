/* PostgREST MÍNIMO para pruebas locales de NEXA Mesa: traduce las peticiones REST de supabase-js (subconjunto que usa nexa/restaurante.html)
   a SQL sobre el PostgreSQL LOCAL con CORE + R00 reales, ejecutado COMO el usuario del token (t.como → rol authenticated, claims y sesión).
   Así la prueba de interfaz pasa por la RLS, los disparadores y las funciones reales. Nunca se conecta a producción. Uso: node mini_postgrest.cjs PUERTO PGPUERTO BD */
const http = require('http'), { execFileSync } = require('child_process');
const [PORT, PGPORT, DB] = process.argv.slice(2);
const lit = v => v === null || v === undefined ? 'null' : typeof v === 'boolean' ? (v ? 'true' : 'false') : typeof v === 'number' ? String(v)
  : Array.isArray(v) ? (v.length && v.every(x => typeof x === 'number') ? `'{${v.join(',')}}'` : v.length && v.every(x => /^[0-9a-f-]{36}$/i.test(String(x))) ? `'{${v.join(',')}}'` : `'${JSON.stringify(v).replace(/'/g, "''")}'`)
  : typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'` : `'${String(v).replace(/'/g, "''")}'`;
const ident = s => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('identificador'); return s };
function cond(col, expr) {
  const i = expr.indexOf('.'), op = expr.slice(0, i), val = expr.slice(i + 1); const c = ident(col);
  if (op === 'is') return `${c} is ${val === 'null' ? 'null' : val === 'true' ? 'true' : 'false'}`;
  if (op === 'in') return `${c} in (${val.replace(/^\(|\)$/g, '').split(',').map(x => lit(decodeURIComponent(x))).join(',')})`;
  const m = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]; if (!m) throw new Error('operador ' + op);
  return `${c} ${m} ${lit(val)}`;
}
function where(u) {
  const w = [];
  for (const [k, v] of u.searchParams) {
    if (['select', 'order', 'limit', 'offset', 'columns'].includes(k)) continue;
    if (k === 'or') { const ps = []; let d = 0, a = ''; for (const ch of v.replace(/^\(|\)$/g, '')) { if (ch === ',' && !d) { ps.push(a); a = ''; continue } if (ch === '(') d++; if (ch === ')') d--; a += ch } ps.push(a); w.push('(' + ps.map(p => { const [c, ...r] = p.split('.'); return cond(c, r.join('.')) }).join(' or ') + ')'); continue }
    w.push(cond(k, v));
  }
  return w.length ? ' where ' + w.join(' and ') : '';
}
const cols = u => (u.searchParams.get('select') || '*').split(',').map(c => c === '*' ? '*' : ident(c.trim())).join(',');
const order = u => { const o = u.searchParams.get('order'); return o ? ' order by ' + o.split(',').map(x => { const [c, d] = x.split('.'); return ident(c) + (d === 'desc' ? ' desc' : '') }).join(',') : '' };
function run(email, sql) {
  const [pre, val] = Array.isArray(sql) ? sql : ['', sql];
  const full = `begin; select t.como(${lit(email)}); ${pre} select '@@' || coalesce((${val})::text, 'null'); commit;`;
  try { const out = execFileSync('psql', ['-h', '/tmp', '-p', PGPORT, '-U', 'postgres', '-d', DB, '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-c', full], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const i = out.indexOf('@@'); return { ok: true, body: i >= 0 ? out.slice(i + 2).trimEnd() : 'null' } }
  catch (e) { const s = String(e.stderr || e.message); const m = s.match(/ERROR:\s+([0-9A-Z]{5}): (.*)/); return { ok: false, code: m ? m[1] : 'XX000', message: m ? m[2] : s.slice(0, 300) } }
}
http.createServer((req, res) => {
  const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'Access-Control-Expose-Headers': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, H); return res.end() }
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    try {
      const u = new URL(req.url, 'http://x'); const send = (st, body) => { if (process.env.MP_LOG) console.log('  ->', st, String(body).slice(0, 80)); res.writeHead(st, { ...H, 'Content-Type': 'application/json' }); res.end(body) };
      if (u.pathname.startsWith('/auth/v1/')) return send(200, '{}');
      const tok = String(req.headers.authorization || '').replace('Bearer ', ''); let email = null;
      try { email = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString()).email } catch (_) {}
      const schema = ident(req.headers['accept-profile'] || req.headers['content-profile'] || 'res');
      const one = /vnd\.pgrst\.object/.test(req.headers.accept || '');
      const p = u.pathname.replace('/rest/v1/', ''); let sql;
      if (p.startsWith('rpc/')) {
        const fn = ident(p.slice(4)), a = b ? JSON.parse(b) : {};
        sql = `select to_json(${schema}.${fn}(${Object.entries(a).map(([k, v]) => `${ident(k)} := ${k === 'p_prefijos' && Array.isArray(v) ? `array[${v.map(x => lit(String(x))).join(',')}]::text[]` /* C29: text[] */ : lit(v)}`).join(', ')}))`;
      } else {
        const t = `${schema}.${ident(p)}`, lim = u.searchParams.get('limit');
        if (req.method === 'GET') sql = `select ${one ? 'row_to_json(x)' : "coalesce(json_agg(x), '[]')"} from (select ${cols(u)} from ${t}${where(u)}${order(u)}${lim ? ' limit ' + (+lim) : ''}) x`;
        else if (req.method === 'POST') { const rows = [].concat(JSON.parse(b)); const ks = Object.keys(rows[0]).map(ident);
          const ins = `insert into ${t} (${ks.join(',')}) values ${rows.map(r => '(' + ks.map(k => lit(r[k])).join(',') + ')').join(',')} returning ${u.searchParams.get('select') ? cols(u) : 'id'}`;
          sql = [`with x as (${ins})`, `select ${one ? 'row_to_json(x)' : "coalesce(json_agg(x), '[]')"} from x`] }
        else if (req.method === 'PATCH') { const o = JSON.parse(b); sql = [`with x as (update ${t} set ${Object.entries(o).map(([k, v]) => `${ident(k)} = ${lit(v)}`).join(', ')}${where(u)} returning ${u.searchParams.get('select') ? cols(u) : '1'})`, u.searchParams.get('select') ? "select coalesce(json_agg(x), '[]') from x" : 'select count(*) from x'] }
        else if (req.method === 'DELETE') sql = [`with x as (delete from ${t}${where(u)} returning 1)`, 'select count(*) from x'];
      }
      const r = run(email, sql); console.log(req.method, u.pathname + u.search, r.ok ? 'ok' : r.code + ' ' + r.message);
      if (!r.ok) return send(r.code === '42501' ? 403 : 400, JSON.stringify({ code: r.code, message: r.message, details: null, hint: null }));
      if (req.method === 'PATCH' && u.searchParams.get('select')) return send(200, r.body);   /* .update().select(): devuelve las filas cambiadas, como PostgREST */
      if (req.method === 'PATCH' || req.method === 'DELETE') { res.writeHead(204, H); return res.end() }
      if (req.method === 'POST' && !p.startsWith('rpc/') && !u.searchParams.get('select')) { res.writeHead(201, { ...H, 'Content-Length': '0' }); return res.end() }
      if (one && r.body === 'null' && !p.startsWith('rpc/')) return send(406, JSON.stringify({ code: 'PGRST116', message: 'sin filas' }));
      send(200, r.body);
    } catch (e) { res.writeHead(400, { ...H, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ code: 'PGRST100', message: String(e.message) })) }
  });
}).listen(+PORT, () => console.log('mini PostgREST en', PORT));
