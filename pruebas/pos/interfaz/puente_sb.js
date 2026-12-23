// Puente de pruebas: reemplaza supabase.js en la página y envía cada consulta al servidor local de la prueba,
// que la ejecuta en un PostgreSQL efímero COMO la persona elegida (RLS, disparadores y funciones reales de CORE y POS). Nunca toca producción.
window.PA_CONFIG={url:'http://puente.invalid',key:'prueba'};
(function(){
  const post=b=>fetch('/__q',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.assign({usuario:window.__USUARIO||localStorage.getItem('__usuario')||'caja@t.co'},b))}).then(r=>r.json());
  function tabla(schema,t){const q={schema,t,op:'select',f:[]};const b={
    select(c){if(q.op==='select')q.cols=c;else q.ret=c;return b},insert(r){q.op='insert';q.rows=[].concat(r);return b},update(o){q.op='update';q.set=o;return b},
    eq(k,v){q.f.push([k,v]);return b},in(k,v){q.f.push([k,v,'in']);return b},order(k,o){q.order=[k,!(o&&o.ascending===false)];return b},limit(n){q.limit=n;return b},maybeSingle(){q.single=true;return b},single(){q.single=true;return b},
    then(res,rej){return post(q).then(r=>{if(!r.error&&q.single)r.data=(r.data||[])[0]||null;return r}).then(res,rej)}};return b}
  const cli={auth:{getSession:async()=>({data:{session:{user:{email:window.__USUARIO||'x'}}}}),refreshSession:async()=>({}),signOut:async()=>({}),stopAutoRefresh(){}},
    schema:s=>({from:t=>tabla(s,t),rpc:(fn,args)=>post({schema:s,op:'rpc',fn,args:args||{}})}),functions:{invoke:async()=>({error:{message:'sin funciones en la prueba'}})}};
  window.supabase={createClient:()=>cli};
})();
