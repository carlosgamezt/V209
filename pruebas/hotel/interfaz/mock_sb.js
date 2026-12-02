// Supabase simulado para el modo real de NEXA Hotel (solo pruebas locales; reglas mínimas del servidor H00–H02)
window.PA_CONFIG={url:'https://simulado.invalid',key:'simulada'};
(function(){const M=window.__MOCK||{};const db=window.__db={hoteles:[],modulos:[],tipos_habitacion:[],habitaciones:[],reservas:[],huespedes:[],consumos:[]};let seq=100;const hoy=new Date().toISOString().slice(0,10);
  const add=(t,r)=>{r.id=++seq;db[t].push(r);return r};
  if(!M.vacio){const h=add('hoteles',{empresa_id:'E1',nombre:'Hotel Real Uno',direccion:'Zona 1',activo:true});add('hoteles',{empresa_id:'E1',nombre:'Hotel Real Dos',direccion:null,activo:true});
    const m=add('modulos',{empresa_id:'E1',hotel_id:h.id,nombre:'Torre Norte',niveles:2,orden:0,activo:true});
    const td=add('tipos_habitacion',{empresa_id:'E1',hotel_id:h.id,codigo:'doble',nombre:'Doble',capacidad:2,precio_base:500,activo:true});
    ['101','102','103','201'].forEach((c,i)=>add('habitaciones',{empresa_id:'E1',hotel_id:h.id,modulo_id:m.id,nivel:c[0]==='1'?1:2,tipo_id:td.id,tipo:'doble',capacidad:2,codigo:c,estado:i===2?'limpieza':'disponible',notas:null,activo:true}));
    const hu=add('huespedes',{empresa_id:'E1',nombre:'Huésped Real'});
    add('reservas',{empresa_id:'E1',hotel_id:h.id,codigo:'R-00001',huesped_id:hu.id,habitacion_id:db.habitaciones[0].id,primera_noche:hoy,ultima_noche:hoy,adultos:2,ninos:0,estado:'en_casa',total_hospedaje:500})}
  window.__log=[];
  function B(t){const q={t,f:[],op:'select'};const b={single(){q.single=true;return b},select(c){q.cols=c;return b},insert(r){q.op='insert';q.rows=[].concat(r);return b},update(o){q.op='update';q.set=o;return b},
    eq(k,v){q.f.push(r=>r[k]===v);return b},is(k,v){q.f.push(r=>(r[k]??null)===v);return b},in(k,v){q.f.push(r=>v.includes(r[k]));return b},gte(k,v){q.f.push(r=>r[k]>=v);return b},order(){return b},limit(){return b},
    then(res,rej){return Promise.resolve(run(q)).then(res,rej)}};return b}
  function run(q){window.__log.push(q.op+' '+q.t);
    if(M.sinH01&&q.t!=='habitaciones')return{data:null,error:{code:'42P01',message:'relation "hot.'+q.t+'" does not exist'}};
    if(M.sinExponer)return{data:null,error:{code:'PGRST106',message:'The schema must be one of the following: public'}};
    const T=db[q.t];if(q.op==='select')return{data:T.filter(r=>q.f.every(f=>f(r))).map(r=>({...r})),error:null};
    if(q.op==='insert'){for(const r of q.rows){if(q.t==='habitaciones'){if(T.some(x=>x.empresa_id===r.empresa_id&&x.hotel_id===r.hotel_id&&x.codigo===r.codigo))return{data:null,error:{code:'23505',message:'duplicate key value'}};const m=db.modulos.find(x=>x.id===r.modulo_id);if(m&&r.nivel>m.niveles)return{data:null,error:{code:'23514',message:`HOTEL_JERARQUIA: el módulo solo tiene ${m.niveles} niveles`}}}
        if(q.t==='hoteles'&&T.some(x=>x.empresa_id===r.empresa_id&&x.nombre===r.nombre))return{data:null,error:{code:'23505',message:'duplicate key value'}}
        if(q.t==='consumos'&&!db.reservas.some(x=>x.id===r.reserva_id&&x.estado==='en_casa'))return{data:null,error:{code:'23514',message:'HOTEL_ESTADIA: solo se cargan consumos a una estadía en casa'}}
        if(q.t==='reservas'){if(T.some(x=>x.habitacion_id===r.habitacion_id&&['tentativa','confirmada','en_casa'].includes(x.estado)&&x.primera_noche<=r.ultima_noche&&r.primera_noche<=x.ultima_noche))return{data:null,error:{code:'23P01',message:'conflicting key value violates exclusion constraint "reservas_sin_traslape"'}};const hb=db.habitaciones.find(x=>x.id===r.habitacion_id),tp=db.tipos_habitacion.find(x=>x.id===hb.tipo_id);if(r.adultos+r.ninos>(tp?tp.capacidad:hb.capacidad))return{data:null,error:{code:'23514',message:'HOTEL_CAPACIDAD: la habitación admite hasta '+(tp?tp.capacidad:hb.capacidad)+' personas'}}}}
      const out=q.rows.map(r=>{const x=add(q.t,q.t==='consumos'?{anulado:false,fecha:hoy,...r}:{activo:true,estado:'disponible',notas:null,...r});if(q.t==='reservas')x.codigo='R-'+String(x.id).padStart(5,'0');return{...x}});return{data:q.single?out[0]:out,error:null}}
    if(q.op==='update'){if(M.rechazarUpdate)return{data:null,error:{code:'42501',message:'HOTEL_SIN_PERMISO: solo quien gestiona habitaciones cambia código'}};T.filter(r=>q.f.every(f=>f(r))).forEach(r=>Object.assign(r,q.set));return{data:null,error:null}}}
  const E=(m,c='23514')=>({data:null,error:{code:c,message:m}});
  function rpcHot(fn,a){window.__log.push('rpc '+fn);const r=db.reservas.find(x=>x.id===a.p_reserva);if(!r)return E('HOTEL_NO_EXISTE: reserva no encontrada','P0002');const hab=id=>db.habitaciones.find(x=>x.id===id);
    if(fn==='hacer_checkin'){if(!['tentativa','confirmada'].includes(r.estado))return E('HOTEL_ESTADO: la reserva está '+r.estado);if(r.primera_noche>hoy)return E('HOTEL_FECHA: la llegada es otro día');const n=a.p_habitacion||r.habitacion_id;if(hab(n).estado!=='disponible')return E('HOTEL_HABITACION_NO_LISTA: la habitación no está lista ('+hab(n).estado+'); asigna otra');r.habitacion_id=n;r.estado='en_casa';hab(n).estado='ocupada';return{data:null,error:null}}
    if(fn==='hacer_checkout'){if(r.estado!=='en_casa')return E('HOTEL_ESTADO: la reserva no está en casa');r.estado='salida';hab(r.habitacion_id).estado='limpieza';return{data:null,error:null}}
    if(fn==='trasladar'){if(!(a.p_motivo||'').trim())return E('HOTEL_MOTIVO: el traslado requiere motivo');if(hab(a.p_habitacion).estado!=='disponible')return E('HOTEL_HABITACION_NO_LISTA: la habitación destino no está lista');hab(r.habitacion_id).estado='limpieza';hab(a.p_habitacion).estado='ocupada';r.habitacion_id=a.p_habitacion;return{data:null,error:null}}
    return E('función desconocida','42883')}
  const ctx={nombre:'Usuaria real',empresa:'Empresa Real',empresas:[{id:'E1',nombre:'Empresa Real',roles:[M.rol||'hotel.administrador'],modulos:[{modulo:'hotel'}]}]};
  window.supabase={createClient(){return{auth:{getSession:async()=>({data:{session:{user:{id:'u1'}}}})},schema(s){return s==='api'?{rpc:async()=>({data:ctx,error:null})}:{from:B,rpc:async(fn,a)=>rpcHot(fn,a)}}}}};
})();
