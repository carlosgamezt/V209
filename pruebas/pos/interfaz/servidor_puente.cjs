// Servidor de la prueba: sirve nexa/ (con el puente en lugar de supabase.js y config.js) y ejecuta las consultas en el PostgreSQL efímero con psql.
const http=require('http'),fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
const ROOT=path.resolve(__dirname,'../../../nexa'),PUENTE=fs.readFileSync(path.join(__dirname,'puente_sb.js'));
const TIPOS={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json',woff2:'font/woff2',png:'image/png',svg:'image/svg+xml'};
const lit=v=>v===null||v===undefined?'null':typeof v==='number'?String(v):typeof v==='boolean'?String(v):"'"+(typeof v==='object'?JSON.stringify(v):String(v)).replace(/'/g,"''")+"'";
const id=s=>{if(!/^[a-z_][a-z0-9_]*$/.test(s))throw new Error('identificador no válido '+s);return s};
const SRF=new Set(['inventario_estado','avisos']);
function sql(q){const s=id(q.schema),w=(q.f||[]).map(([k,v,o])=>o==='in'?`${id(k)} in (${[].concat(v).map(lit).join(',')||'null'})`:`${id(k)} = ${lit(v)}`).join(' and ')||'true';
  if(q.op==='rpc'){const a=Object.entries(q.args).map(([k,v])=>`${id(k)} => ${lit(v)}`).join(', ');return SRF.has(q.fn)?`select coalesce(json_agg(x), '[]') from ${s}.${id(q.fn)}(${a}) x`:`select json_build_array(${s}.${id(q.fn)}(${a}))`}
  if(q.op==='select'){const c=(q.cols||'*').split(',').map(x=>id(x.trim())).join(', ');return `select coalesce(json_agg(x), '[]') from (select ${c} from ${s}.${id(q.t)} where ${w}${q.order?` order by ${id(q.order[0])} ${q.order[1]?'asc':'desc'}`:''}${q.limit?' limit '+Number(q.limit):''}) x`}
  if(q.op==='insert'){const ks=Object.keys(q.rows[0]).map(id);if(q.ret)return `with x as (insert into ${s}.${id(q.t)} (${ks.join(', ')}) select ${ks.join(', ')} from json_populate_recordset(null::${s}.${id(q.t)}, ${lit(q.rows)}) returning ${q.ret.split(',').map(c=>id(c.trim())).join(', ')}) select coalesce(json_agg(x), '[]') from x`;return `insert into ${s}.${id(q.t)} (${ks.join(', ')}) select ${ks.join(', ')} from json_populate_recordset(null::${s}.${id(q.t)}, ${lit(q.rows)}); select json_build_array(1)`}
  if(q.op==='update'){const st=Object.entries(q.set).map(([k,v])=>`${id(k)} = ${lit(v)}`).join(', ');return `update ${s}.${id(q.t)} set ${st} where ${w}; select json_build_array(1)`}
  throw new Error('operación no soportada')}
function correr(usuario,texto){const env=Object.assign({},process.env,{PGOPTIONS:'-c client_min_messages=warning'});
  try{const out=execFileSync(process.env.PSQL,['-h','/tmp','-p',process.env.PGPORT,'-U','postgres','-d',process.env.PGDB,'-X','-q','-At','-v','ON_ERROR_STOP=1','-c',`begin; select t.como(${lit(usuario)}); ${texto}; commit;`],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']});
    const l=out.trim();return{data:JSON.parse(l||'null')}}
  catch(e){const m=String(e.stderr||e.message).match(/ERROR:\s+(.*)/);return{data:null,error:{message:m?m[1]:String(e.message),code:/permission denied|row-level/.test(m&&m[1]||'')?'42501':'P0001'}}}}
module.exports=function iniciar(){const log=[];const srv=http.createServer((q,r)=>{
  if(q.method==='POST'&&q.url==='/__q'){let b='';q.on('data',c=>b+=c);q.on('end',()=>{let res;try{const j=JSON.parse(b);res=correr(j.usuario,sql(j));if(!res.error&&j.op!=='select'&&j.op!=='rpc'&&!j.ret)res.data=null;else if(!res.error&&j.op==='rpc'&&!SRF.has(j.fn))res.data=res.data[0];log.push((res.error?'ERR ':'')+j.op+' '+(j.t||j.fn))}catch(e){res={data:null,error:{message:String(e.message)}}}r.writeHead(200,{'content-type':'application/json'});r.end(JSON.stringify(res))});return}
  const p=decodeURIComponent(q.url.split('?')[0]);if(p==='/supabase.js'||p==='/config.js'){r.writeHead(200,{'content-type':'text/javascript'});return r.end(p==='/supabase.js'?PUENTE:'')}
  const f=path.join(ROOT,p);if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':TIPOS[p.split('.').pop()]||'application/octet-stream'});fs.createReadStream(f).pipe(r)});
  srv.log=log;srv.consulta=(u,t)=>correr(u,t);return srv};
