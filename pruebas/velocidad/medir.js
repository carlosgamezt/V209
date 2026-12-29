/* v735 · VELOCIDAD (Carlos, 29-dic-2026): cada equipo anota EN SILENCIO cuánto espera el usuario en cada pantalla de Planes de Acción
   (desde el toque hasta que terminó de llegar lo que la pantalla pidió) y, UNA VEZ AL DÍA, manda el resumen del día anterior en una sola escritura
   (api.pa_velocidad_registrar; rol, región y sucursal los pone el servidor). Sin fotos, planes ni textos. Se guarda agrupado en rangos de tiempo
   (histograma), así el resumen pesa unos cientos de bytes. Lo ve solo el creador en velocidad.html. Interruptor: PA_CONFIG.velocidad=false o el del servidor. */
const NXVEL=(()=>{const K='nx_vel',B=[250,500,750,1000,1500,2000,3000,5000,8000,15000],
 on=()=>{try{return PA_CFG.velocidad!==false&&typeof Supa!=='undefined'&&Supa.on&&!!(Supa.profile&&Supa.profile.auth_id)&&(+localStorage.getItem('nx_vel_off')||0)<Date.now()}catch(_){return false}},
 dia=d=>{d=d||new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')},
 ld=()=>{try{const o=JSON.parse(localStorage.getItem(K)||'{}');return o&&typeof o==='object'?o:{}}catch(_){return {}}},
 sv=o=>{try{localStorage.setItem(K,JSON.stringify(o))}catch(_){}},
 ctx=()=>{let red='?';try{const c=navigator.connection;if(c)red=c.type==='wifi'||c.type==='ethernet'?'wifi':(c.effectiveType||'?')}catch(_){}
   const cel=matchMedia('(max-width:760px)').matches||/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);let ca=0;try{ca=PCache.on()?1:0}catch(_){}
   return (cel?'c':'p')+'|'+red+'|'+ca};
 /* fetch de datos en curso (REST y funciones; las subidas de fotos no cuentan) */
 let inF=0,lastEnd=0,tok=0;
 try{const of=window.fetch;window.fetch=function(i,o){let u='';try{u=String(i&&i.url||i)}catch(_){}
   const c=/\/(rest|functions)\/v1\//.test(u)&&!/storage\/v1|upload|graph\.microsoft/i.test(u)&&!(o&&typeof o.body==='string'&&/"action":"(upload|od_|up_)/.test(o.body));
   const p=of.apply(this,arguments);if(!c)return p;inF++;const f=()=>{inF=Math.max(0,inF-1);lastEnd=performance.now()};p.then(f,f);return p}}catch(_){}
 function add(p,ms){if(!on()||!(ms>=0)||ms>120000)return;try{const u=Supa.profile.auth_id,o=ld(),d=dia(),U=o[u]||(o[u]={}),D=U[d]||(U[d]={v:APP_VER,m:{}}),k=p+'|'+ctx();
   if(!D.m[k]){if(Object.keys(D.m).length>=60)return;D.m[k]=B.map(()=>0).concat(0)}const h=D.m[k];let i=B.findIndex(x=>ms<x);if(i<0)i=B.length;h[i]++;D.v=APP_VER;
   Object.keys(U).sort().slice(0,-8).forEach(x=>delete U[x]);sv(o)}catch(_){}}
 /* termina cuando ya se pintó y no queda ninguna consulta de datos pendiente (dos revisiones seguidas); tope 60 s */
 function medir(p,t0,cap){if(!on())return;const tk=++tok;let q=0,pint=0;requestAnimationFrame(()=>{pint=performance.now();setTimeout(chk,40)});
   function chk(){if(tk!==tok)return;const now=performance.now();if(now-t0>(cap||60000))return;if(inF===0){if(++q>=2){add(p,Math.max(pint,lastEnd>t0?lastEnd:0)-t0);return}}else q=0;setTimeout(chk,50)}}
 /* envío: una vez por día y por persona, 15 s después de abrir, de los días anteriores que falten (máx. 7) */
 let envP=0;async function enviar(){if(envP||!on())return;envP=1;try{const u=Supa.profile.auth_id,o=ld(),U=o[u]||{},hoy=dia(),ds=Object.keys(U).filter(d=>d<hoy).sort().slice(-7);
   for(const d of ds){const r=await Supa.sb.schema('api').rpc('pa_velocidad_registrar',{p_dia:d,p_datos:U[d]});
     if(r.error){const m=String(r.error.message||r.error.code||'');if(/PGRST202|function|not find|does not exist|404/i.test(m+(r.error.code||'')))try{localStorage.setItem('nx_vel_off',String(Date.now()+864e5))}catch(_){}break}
     const o2=ld();if(o2[u])delete o2[u][d];sv(o2);if(r.data&&r.data.activo===false){try{localStorage.setItem('nx_vel_off',String(Date.now()+7*864e5));localStorage.removeItem(K)}catch(_){}break}}}catch(_){}}
 let vw=null,cr=null,ini=0,tLogin=0;
 try{document.addEventListener('click',e=>{const t=e.target;if(!t||!t.closest)return;if(t.closest('#lb'))tLogin=e.timeStamp||performance.now();
   else if(t.closest('#cok'))medir('enviar',e.timeStamp||performance.now(),90000);else if(t.closest('[onclick^="decide("]'))medir('aprobar',e.timeStamp||performance.now())},true);
  document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target&&e.target.id==='lp')tLogin=e.timeStamp||performance.now()},true)}catch(_){}
 /* se llama al final de cada render(): mide solo cuando cambió la pantalla o el plan abierto */
 function tras(){try{if(typeof me==='undefined'||!me||!db||NOCONN||CHG){if(!me){vw=null;cr=null;ini=0}return}
   const v=cur?'plan':view;if(!ini){ini=1;vw=view;cr=cur;if(tLogin){medir('entrar',tLogin);tLogin=0}else medir('abrir',0,90000);setTimeout(enviar,15000);return}
   if(view===vw&&cur===cr)return;const e=window.event;vw=view;cr=cur;medir(v,e&&e.timeStamp&&e.timeStamp<=performance.now()?e.timeStamp:performance.now())}catch(_){}}
 return {tras,add,enviar,dia}})();
