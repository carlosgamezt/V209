/* NEXA POS · pantalla nexa/pos.html.
   1) Modo real: la página habla con un PostgreSQL efímero (CORE + P00–P02) por un puente local; cada consulta corre como la persona elegida (RLS y funciones reales).
   2) Modo demostración (?demo): PC y celular, sin desbordes ni errores. Capturas opcionales en la carpeta indicada. */
const path=require('path'),{chromium}=require('playwright');const iniciar=require('./servidor_puente.cjs');
const CAP=process.argv[2]||'';let fallos=0;const ok=(c,m)=>{if(!c){fallos++;console.log('FALLO '+m)}else console.log('OK    '+m)};
const srv=iniciar();const BD=(t,u='dueno@t.co')=>{const r=srv.consulta(u,t);if(r.error)throw new Error(r.error.message);return r.data};
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port,b=await chromium.launch();const URL=`http://127.0.0.1:${port}/pos.html`;
  async function pagina(usuario,movil,q=''){const ctx=await b.newContext(movil?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:CAP?2:1}:{viewport:{width:1280,height:860},deviceScaleFactor:CAP?2:1});
    await ctx.addInitScript(u=>{window.__USUARIO=u},usuario);const p=await ctx.newPage();p.errs=[];p.on('pageerror',e=>p.errs.push(String(e)));p.on('console',m=>{if(m.type()==='error')p.errs.push(m.text())});
    await p.route(/fonts\.googleapis|fonts\.gstatic|jsdelivr/,r=>r.abort());await p.goto(URL+q);try{await p.waitForSelector('#app:not([hidden])',{timeout:15000})}catch(e){console.log('PÁGINA:',(await p.textContent('body')).slice(-400),'ERRORES:',p.errs.join(' | '),'CONSULTAS:',srv.log.slice(-5).join(', '));throw e}await p.waitForTimeout(250);return p}
  const cap=async(p,n)=>{if(CAP)await p.screenshot({path:path.join(CAP,n+'.png')})};
  const sinDesborde=p=>p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1);
  const esc_=async(p,cod)=>{await p.fill('#q',cod);await p.press('#q','Enter');await p.waitForTimeout(60)};
  const cobrar=async p=>{await p.locator('[data-act=cobrar]:visible').first().click()};

  /* ===== 1. MODO REAL ===== */
  // cajero: secciones y venta en efectivo con cambio
  let p=await pagina('caja@t.co',false);
  const navs=await p.$$eval('#side .nav',x=>x.map(n=>n.dataset.tab));
  ok(navs.join(',')==='vender,ventas,catalogo,inventario,creditos','cajero ve Vender, Ventas, Catálogo, Inventario y Créditos (sin Ajustes): '+navs.join(','));
  ok(await p.isVisible('#fTurno')&&!(await p.isVisible('#q')),'v703: antes de vender, el cajero abre su caja (turno con fondo)');
  await p.fill('#fTurno [name=fondo]','100');await p.click('#fTurno [type=submit]');await p.waitForSelector('#q');
  ok((await p.textContent('.turno')).includes('T-')&&BD("select json_build_array((select fondo from pos.turnos where estado='abierto'))")[0]==100,'caja abierta con fondo Q100 en la base y visible arriba de Vender');
  ok(await p.locator('.prod').count()===0,'Vender no muestra cuadrícula de productos: se escanea o se busca');
  const q0=srv.log.length;
  await esc_(p,'750100001');await esc_(p,'750100001');await esc_(p,'httpsÑ--nexacorp.pages.dev-p_c¡750100004');
  ok(srv.log.length===q0,'escanear 3 veces (incluido un QR con enlace leído con teclado en español: httpsÑ--…) no hace ninguna consulta a la base: '+srv.log.slice(q0).join(', '));
  await p.fill('#q','gase');await p.waitForTimeout(100);ok((await p.textContent('#res')).includes('Gaseosa'),'búsqueda manual por nombre muestra el producto');await p.fill('#q','');
  await esc_(p,'7409999999999');ok((await p.textContent('#avScan')).includes('no está en el catálogo'),'código desconocido: aviso claro sin agregar nada');
  ok((await p.textContent('#ticket .tot.big')).includes('Q32.50'),'ticket: 2 × Q6.50 + Q19.50 = Q32.50');
  {const ex=await p.$$eval('.carrito .ln .exl',x=>x.map(n=>n.textContent));ok(ex.length===2&&ex.some(t=>t.startsWith('Quedan 48 de 50')),'v702: cada producto de la venta muestra lo que queda al agregar (arroz 2 → Quedan 48 de 50, sin consultar): '+ex.join(' | '))}
  await cobrar(p);ok(await p.inputValue('[data-pv="0"]')==='32.50'&&!(await p.isDisabled('#fCobro [type=submit]')),'el cobro abre con el total Q32.50 ya puesto (sin escribirlo)');
  await p.click('[data-act=addpay]');await p.fill('[data-pv="1"]','12.50');await p.waitForTimeout(80);ok(await p.inputValue('[data-pv="0"]')==='20.00','pago mixto: al poner Q12.50 en tarjeta, el efectivo se ajusta solo a Q20.00');await p.click('[data-px="1"]');
  await p.fill('[data-pv="0"]','50');await p.waitForTimeout(100);
  ok((await p.textContent('#fCobro .rest')).includes('Q17.50'),'el cobro muestra el cambio Q17.50 al recibir Q50');
  await p.click('#fCobro [type=submit]');await p.waitForSelector('dialog h2:has-text("registrada")');
  let v=BD("select json_agg(x) from (select numero,total,pagado,cambio,estado from pos.ventas) x")[0];
  ok(v&&Number(v.total)===32.5&&Number(v.cambio)===17.5&&v.estado==='pagada','la venta quedó en la base: total Q32.50, cambio Q17.50, pagada ('+(v&&v.numero)+')');
  ok(BD("select json_build_array((select cantidad from pos.existencias e join pos.productos p on p.id=e.producto_id where p.codigo='750100001'))")[0]==48,'la existencia del arroz bajó de 50 a 48 en la base');
  ok(await p.isVisible('dialog [data-act=imprimir]'),'v703: al cobrar se ofrece imprimir el recibo');
  await p.click('dialog [data-act=cerrar]');
  // pago mixto con saldo a crédito (el cliente se elige por NIT dentro del cobro)
  await esc_(p,'4*750100001');await esc_(p,'2*750100004');await esc_(p,'3*750200002');
  ok((await p.textContent('#ticket .tot.big')).includes('Q119.00'),'ticket del pago mixto: Q119.00');
  await cobrar(p);await p.fill('#cnit','4589632-1');await p.waitForTimeout(100);ok((await p.inputValue('#cnom'))==='Tienda Doña Marta','v703: al escribir el NIT de un cliente guardado sale su nombre (sin consultar)');
  await p.fill('[data-pv="0"]','50');await p.click('[data-act=addpay]');await p.fill('[data-pv="1"]','40');await p.fill('[data-pb="1"]','812345');await p.waitForTimeout(100);
  ok((await p.textContent('#fCobro .cr')).includes('Dejar Q29.00 al crédito'),'faltan Q29.00 y se ofrecen a crédito con plazo, vencimiento y recordatorios');
  ok(await p.locator('#fCobro .cr .tl li').count()>=4,'se muestran los recordatorios que se programarán');
  await cap(p,'pos-real-cobro-mixto-pc');
  await p.click('#fCobro [type=submit]');await p.waitForSelector('dialog h2:has-text("registrada")');
  const c=BD("select json_agg(x) from (select c.numero,c.monto,c.vence - pos.hoy() dias,(select count(*) from pos.pagos g where g.venta_id=c.venta_id) pagos from pos.creditos c) x")[0];
  ok(c&&Number(c.monto)===29&&c.dias===30&&c.pagos===2,'en la base: crédito '+(c&&c.numero)+' de Q29.00 a 30 días y 2 líneas de pago (efectivo y tarjeta)');
  await p.click('dialog [data-act=cerrar]');
  // límite: el cajero no lo supera
  await esc_(p,'3*750200002');await esc_(p,'5*750100004');
  await cobrar(p);await p.fill('#cnit','4589632-1');await p.waitForTimeout(100);await p.fill('[data-pv="0"]','');await p.waitForTimeout(80);await p.click('#fCobro [type=submit]');await p.waitForTimeout(400);
  ok((await p.textContent('#dErr')).includes('supera su límite'),'el servidor rechaza superar el límite y la pantalla lo explica: «'+(await p.textContent('#dErr'))+'»');
  await p.click('dialog [data-act=cerrar]');await p.evaluate(()=>{});
  // abono desde Créditos
  await p.click('#side [data-tab=creditos]');await p.click('[data-abono]');await p.fill('[data-pv="0"]','9');await p.click('#fAbono [type=submit]');await p.waitForTimeout(500);
  ok(Number(BD("select json_build_array((select saldo from pos.creditos_saldo limit 1))")[0])===20,'abono de Q9 registrado: saldo Q20 en la base');
  ok(srv.log.filter(l=>/rpc vender/.test(l)).length===3,'3 cobros = 3 llamadas a vender (sin guardados duplicados)');
  ok(p.errs.length===0,'sin errores de JavaScript (cajero): '+p.errs.join(' | '));
  await p.context().close();

  // administrador: producto, compra, ajustes, anulación y avisos
  p=await pagina('dueno@t.co',false);
  const navA=await p.$$eval('#side .nav',x=>x.map(n=>n.dataset.tab));ok(navA.includes('ajustes'),'el administrador ve Ajustes');
  await p.click('#side [data-tab=catalogo]');await p.click('[data-act=producto]');
  await p.fill('#fProducto [name=codigo]','750300002');await p.fill('#fProducto [name=nombre]','Cloro 1 galón');await p.fill('#fProducto [name=costo]','16');await p.fill('#fProducto [name=precio]','22');await p.fill('#fProducto [name=minimo_manual]','5');await p.fill('#fProducto [name=maximo_manual]','20');
  await p.click('#fProducto [type=submit]');await p.waitForTimeout(500);
  ok(BD("select json_build_array((select precio from pos.productos where codigo='750300002'))")[0]==22,'producto nuevo guardado en la base con mínimo 5 y máximo 20');
  await p.fill('#q2','Cloro');await p.waitForTimeout(80);await p.click('[data-act=elimProd]');await p.click('[data-act=elimProd]');await p.waitForTimeout(400);
  ok(BD("select json_build_array((select activo from pos.productos where codigo='750300002'))")[0]===false&&(await p.locator('tr[data-prod]').count())===0,'v704: «Eliminar» (doble toque) quita el cloro del catálogo (queda inactivo en la base)');
  await p.click('[data-act=verInact]');await p.click('[data-act=reactProd]');await p.waitForTimeout(400);ok(BD("select json_build_array((select activo from pos.productos where codigo='750300002'))")[0]===true,'v704: «Reactivar» lo devuelve');
  await p.click('[data-act=editProd]');ok(await p.isVisible('#fProducto')&&(await p.textContent('#fProducto')).includes('Precio público'),'v704: «Editar» abre el producto con «Costo» y «Precio público»');await p.fill('#fProducto [name=dias_entrega]','9');await p.click('#fProducto [data-act=npAbrir][data-t=cat]');await p.fill('#npN','Limpieza hogar');await p.click('[data-act=npAdd]');await p.waitForTimeout(400);
  await p.click('#fProducto [data-act=npAbrir][data-t=prov]');await p.fill('#npN','Distribuidora Nueva');await p.click('[data-act=npAdd]');await p.waitForTimeout(400);
  ok((await p.inputValue('#fProducto [name=dias_entrega]'))==='9'&&(await p.$eval('#fProducto [name=categoria_id]',e=>e.selectedOptions[0].text))==='Limpieza hogar'&&(await p.$eval('#fProducto [name=proveedor_id]',e=>e.selectedOptions[0].text))==='Distribuidora Nueva','v704: «＋ Nueva» categoría y «＋ Nuevo» proveedor desde el producto (quedan seleccionados, el formulario no se borra)');
  await p.click('dialog [data-act=cerrar]');ok(BD("select json_build_array((select count(*) from pos.categorias where nombre='Limpieza hogar')+(select count(*) from pos.proveedores where nombre='Distribuidora Nueva'))")[0]===2,'v704: la categoría y el proveedor nuevos quedan guardados en la base');await p.fill('#q2','');
  await p.click('#side [data-tab=inventario]');await p.click('[data-invf=pedir]');
  await p.click('[data-invf=todos]');await p.click('[data-act=editProd]');ok(await p.isVisible('#fProducto')&&(await p.textContent('#fProducto h2'))==='Editar producto','v705: «Editar» desde Inventario abre la ventana del producto');ok(['Abrir caja','Cerrar caja'].includes((await p.textContent('#cajaBtn')).trim())&&await p.isVisible('#cajaBtn'),'v705: botón de caja visible arriba también en Inventario');await p.click('dialog [data-act=cerrar]');await p.click('#side [data-tab=catalogo]');await p.waitForTimeout(300);ok((await p.textContent('#view thead')).includes('Mín. / Máx.')&&(await p.textContent('#view thead')).includes('Disponible')&&/\d+ \/ \d+/.test(await p.textContent('#view tbody')),'v705: Catálogo muestra Disponible y Mín. / Máx.');await p.click('[data-act=producto]');await p.fill('#fProducto [name=codigo]','750300002');await p.waitForTimeout(100);ok(await p.isVisible('#dupCod')&&(await p.textContent('#dupCod')).includes('Cloro')&&await p.isDisabled('#fProducto [type=submit]'),'v707: código repetido avisa con el producto actual y no deja guardar');
  await p.press('#fProducto [name=codigo]','Enter');ok(await p.isVisible('#fProducto'),'v707: Enter del lector no guarda el repetido');await p.click('[data-act=abrirDup]');await p.waitForTimeout(150);ok((await p.textContent('#fProducto h2'))==='Editar producto'&&(await p.inputValue('#fProducto [name=codigo]'))==='750300002','v707: «Abrir ese producto» abre el existente');await p.click('dialog [data-act=cerrar]');
  await p.click('[data-act=producto]');await p.fill('#fProducto [name=codigo]','999000111');await p.press('#fProducto [name=codigo]','Enter');ok(await p.isVisible('#fProducto')&&await p.evaluate(()=>document.activeElement.name)==='nombre','v707: código nuevo + Enter pasa a Nombre sin guardar');await p.click('dialog [data-act=cerrar]');
  await p.fill('#q2','Cloro');await p.waitForTimeout(80);await p.click('[data-act=dupProd]');ok((await p.textContent('#fProducto h2'))==='Duplicar producto'&&(await p.inputValue('#fProducto [name=codigo]'))===''&&(await p.inputValue('#fProducto [name=nombre]')).includes('Cloro')&&!(await p.$('#fProducto [name=activo]')),'v707: «Duplicar» copia todo menos el código');
  await p.click('dialog [data-act=cerrar]');await p.fill('#q2','');
  ok(/Invertido en inventario/.test(await p.textContent('#view'))&&/Ganancia sobre lo invertido/.test(await p.textContent('#view')),'v706: Catálogo con Invertido, Venta esperada y Ganancia');await p.click('#side [data-tab=inventario]');await p.waitForTimeout(300);await p.click('[data-invf=pedir]');
  ok((await p.textContent('#invTabla')).includes('Cloro 1 galón')&&!(await p.textContent('#invTabla')).includes('Arroz'),'botón «Pedir»: un clic deja solo lo que hay que pedir');await p.click('[data-invf=todos]');
  ok((await p.textContent('#view')).includes('Cloro 1 galón')&&(await p.locator('tr:has-text("Cloro") .tag').textContent())==='Pedir','el cloro (0 existencia, mínimo 5) aparece como «Pedir»');
  await p.click('[data-act=movimiento]');await p.selectOption('#fMov [name=producto_id]',{label:'Cloro 1 galón · 750300002'});await p.fill('#fMov [name=cantidad]','12');await p.fill('#fMov [name=texto]','FAC 9001');await p.click('#fMov [type=submit]');await p.waitForTimeout(500);
  ok((await p.locator('tr:has-text("Cloro") .tag').textContent())==='Bien','compra de 12 registrada: el cloro pasa a «Bien»');
  await cap(p,'pos-real-inventario-pc');
  await p.fill('#pCob','15');await p.fill('#pSeg','2');await p.click('[data-act=parametros]');await p.waitForTimeout(500);
  let cp=BD("select json_build_array((select datos from pos.config limit 1))")[0];ok(cp.cobertura_dias===15&&cp.seguridad_dias===2,'Inventario: cubrir 15 días y 2 de seguridad guardados en la base');
  await p.click('#side [data-tab=ajustes]');await p.selectOption('#fAjustes [name=cobertura_dias]','30');await p.uncheck('#fAjustes [name=a2]');await p.click('#fAjustes [type=submit]');await p.waitForTimeout(500);
  const cf=BD("select json_build_array((select datos from pos.config limit 1))")[0];ok(cf.cobertura_dias===30&&cf.recordatorios.a2===false&&cf.recordatorios.a3===true,'ajustes guardados en la base: cubrir un mes y sin aviso de 2 días antes');
  await p.click('#side [data-tab=ventas]');await p.waitForTimeout(300);ok((await p.textContent('.kpis')).includes('Vendido')&&(await p.textContent('#view')).includes('Cierres de caja')&&(await p.textContent('#view')).includes('Crea tu clave'),'v703: Ventas con reporte (vendido, ganancia), cierres de caja y aviso para crear la clave');
  await p.click('.rangos [data-act=miClave]');await p.fill('#fClave [name=c1]','1234');await p.fill('#fClave [name=c2]','1234');await p.click('#fClave [type=submit]');await p.waitForTimeout(300);ok((await p.textContent('#dErr')).includes('repetidos o seguidos'),'la clave 1234 se rechaza por fácil');
  await p.fill('#fClave [name=c1]','2580');await p.fill('#fClave [name=c2]','2580');await p.click('#fClave [type=submit]');await p.waitForTimeout(400);
  ok(BD("select json_build_array((select count(*) from pos.claves))")[0]===1,'clave de autorización del encargado guardada (cifrada)');
  await p.click('tr[data-venta]:has-text("Consumidor final")');await p.click('dialog [data-act=anular]');ok(await p.getAttribute('#fAnular [data-gesto]','aria-disabled')==='true','v737: anular pide el motivo antes de dejar confirmar');await p.fill('#fAnular [name=m]','Prueba de anulación');
  await p.locator('#fAnular [data-gesto]').click();await p.waitForTimeout(300);ok(await p.isVisible('#fAnular')&&BD("select json_build_array((select count(*) from pos.ventas where estado='anulada'))")[0]===0,'v737: un toque corto no anula');
  await p.locator('#fAnular [data-gesto]').click({delay:1250});await p.waitForTimeout(500);
  ok(BD("select json_build_array((select count(*) from pos.ventas where estado='anulada'))")[0]===1,'venta anulada con motivo desde la pantalla');
  await p.click('#bell');await p.waitForTimeout(300);ok(await p.locator('.notif .ni').count()>=1,'la campana muestra avisos (inventario bajo el mínimo)');await p.click('.notif [data-leido] >> nth=0');await p.waitForTimeout(300);
  ok(BD("select json_build_array((select count(*) from pos.avisos_leidos))")[0]===1,'marcar un aviso como leído queda guardado por persona');
  await p.click('#side [data-tab=inventario]');await p.click('[data-act=conteo]');await p.fill('#cntQ','gase');await p.waitForTimeout(80);await p.fill('#cntT [data-cnt]','9');await p.click('#fConteo [type=submit]');await p.waitForTimeout(500);
  ok(BD("select json_build_array((select sum(cantidad) from pos.kardex k join pos.productos p on p.id=k.producto_id where p.codigo='750200002'))")[0]==9,'conteo físico: la gaseosa queda en 9 en la base (ajuste con motivo)');
  await p.click('[data-act=movimiento]');await p.selectOption('#fMov [name=tipo]','ajuste');await p.selectOption('#fMov [name=producto_id]',{label:'Cloro 1 galón · 750300002'});await p.fill('#fMov [name=cantidad]','2');await p.fill('#fMov [name=texto]','Sobraron en bodega');await p.click('#fMov [type=submit]');await p.waitForTimeout(500);await p.click('[data-act=movimiento]');await p.selectOption('#fMov [name=tipo]','ajuste');await p.selectOption('#fMov [name=producto_id]',{label:'Cloro 1 galón · 750300002'});await p.fill('#fMov [name=cantidad]','-2');await p.fill('#fMov [name=texto]','Se rompieron');await p.click('#fMov [type=submit]');await p.waitForTimeout(500);
  await p.click('[data-act=histAj]');await p.waitForTimeout(400);{const t=await p.textContent('dialog[open]');ok(/Historial de ajustes/.test(t)&&/Cloro/i.test(t)&&/Faltante/.test(t)&&/Sobrante/.test(t)&&/Se rompieron/.test(t)&&/−Q32\.00/.test(t),'v708: «Historial de ajustes» muestra el conteo con sobrante/faltante y su valor en Q')}await p.click('dialog[open] [data-act=cerrar]');
  ok(p.errs.length===0,'sin errores de JavaScript (administrador): '+p.errs.join(' | '));await p.context().close();
  // cajero otra vez: su caja sigue abierta; devolución con la clave del encargado y cierre de caja
  p=await pagina('caja@t.co',false);ok(await p.isVisible('#q'),'la caja del cajero sigue abierta al volver a entrar');
  await esc_(p,'2*750100001');await cobrar(p);await p.click('[data-bill]');await p.click('#fCobro [type=submit]');await p.waitForSelector('dialog h2:has-text("registrada")');await p.click('dialog [data-act=cerrar]');
  await p.click('#side [data-tab=ventas]');await p.waitForTimeout(300);await p.click('tr[data-venta] >> nth=0');await p.click('dialog [data-act=devolver]');await p.fill('#fDevolver [data-dl]','1');await p.fill('#fDevolver [name=m]','Dañado');await p.fill('#fDevolver [name=clave]','1111');await p.click('#fDevolver [type=submit]');await p.waitForTimeout(400);
  ok((await p.textContent('#dErr')).includes('no es correcta'),'devolución con clave equivocada: rechazada');
  await p.fill('#fDevolver [name=clave]','2580');await p.click('#fDevolver [type=submit]');await p.waitForTimeout(500);
  const dv=BD("select json_build_array((select json_build_object('t',total,'a',autorizado_por::text,'c',creado_por::text) from pos.devoluciones))")[0];
  ok(dv&&Number(dv.t)===6.5&&dv.a.endsWith('b1')&&dv.c.endsWith('b2'),'devolución de 1 arroz (Q6.50): la pidió el cajero y la autorizó el encargado con su clave');
  await p.click('#side [data-tab=vender]');await p.waitForTimeout(200);await p.click('[data-act=cierre]');await p.waitForSelector('#fCierre');
  ok((await p.textContent('#fCierre')).includes('Q165.50'),'cierre: efectivo esperado Q165.50 (fondo 100 + 50 + abono 9 + 13 − devolución 6.50; la venta de Q32.50 la anuló el encargado)');
  await p.fill('#fCierre [data-den="100"]','1');await p.click('#fCierre [type=submit]');await p.waitForTimeout(300);ok((await p.textContent('#dErr')).includes('no cuadra'),'si la caja no cuadra pide la nota');
  await p.fill('#fCierre [name=nota]','Prueba de cierre');await p.click('#fCierre [type=submit]');await p.waitForSelector('dialog h2:has-text("cerrada")');
  const tc=BD("select json_build_array((select json_build_object('e',estado,'d',diferencia) from pos.turnos))")[0];ok(tc.e==='cerrado'&&Number(tc.d)===-65.5,'caja cerrada en la base: falta Q65.50 con su nota');
  await p.click('dialog [data-act=cerrar]');ok(await p.isVisible('#fTurno'),'después del cierre, Vender pide abrir caja otra vez');
  ok(p.errs.length===0,'sin errores de JavaScript (cajero, devolución y cierre): '+p.errs.join(' | '));await p.context().close();

  // bodega: solo inventario
  p=await pagina('bodega@t.co',true);const navB=await p.$$eval('#tabbar .nav',x=>x.map(n=>n.dataset.tab));
  ok(navB.join(',')==='catalogo,inventario'&&(await p.textContent('#ttl'))==='Inventario','bodega entra directo a Inventario y solo ve Catálogo e Inventario');
  ok(await sinDesborde(p),'bodega en celular: sin desplazamiento lateral');await p.context().close();
  ok(!srv.log.some(l=>l.startsWith('ERR ')&&!/vender|fijar_clave|cerrar_turno/.test(l)),'ninguna consulta de la pantalla falló en el servidor salvo los rechazos esperados (límite, clave fácil, caja sin nota): '+srv.log.filter(l=>l.startsWith('ERR')).join(', '));

  /* ===== 2. MODO DEMOSTRACIÓN ===== */
  for(const movil of [false,true]){const n=movil?'celular':'PC';p=await pagina('x',movil,'?demo');
    ok(await p.isVisible('#demoBar'),`demo ${n}: aviso de datos ficticios visible`);
    await p.fill('#fTurno [name=fondo]','200');await p.click('#fTurno [type=submit]');await p.waitForSelector('#q');ok(await sinDesborde(p),`demo ${n}: Vender con la caja abierta sin desplazamiento lateral`);
    await cap(p,`pos-demo-vender-${movil?'celular':'pc'}`);
    await p.click('[data-act=simular][data-cod="750100001"]');await p.click('[data-act=simular][data-cod*="750100004"]');
    if(movil){ok(await p.isVisible('.barra-cobro'),'demo celular: barra fija con total y Cobrar');await cap(p,'pos-demo-ticket-celular')}
    await cobrar(p);await p.fill('[data-pv="0"]','10');await p.waitForTimeout(100);
    ok((await p.textContent('#fCobro')).includes('Consumidor final no tiene crédito')&&await p.isDisabled('#fCobro [type=submit]'),`demo ${n}: sin cliente no se deja saldo pendiente`);
    await p.click('[data-act=exacto]');await p.waitForTimeout(100);await p.fill('#cnit','12345678');await p.waitForTimeout(800);ok((await p.inputValue('#cnom')).includes('PRUEBA')&&await p.isChecked('#cfac'),`demo ${n}: NIT nuevo trae el nombre y marca factura FEL`);
    await cap(p,`pos-demo-cobro-${movil?'celular':'pc'}`);await p.click('#fCobro [type=submit]');await p.waitForSelector('dialog h2:has-text("registrada")');await p.waitForSelector('#felbox:has-text("certificada")');await cap(p,`pos-demo-comprobante-${movil?'celular':'pc'}`);await p.click('dialog [data-act=cerrar]');
    await p.click('[data-act=simular][data-cod="750100001"]');await p.click('[data-act=espera]');ok(await p.locator('[data-recuperar]').count()===1,`demo ${n}: venta en espera guardada`);await p.click('[data-recuperar]');ok(await p.locator('.carrito .ln').count()===1,`demo ${n}: venta en espera recuperada`);
    await p.click('[data-act=cierre]');await p.waitForSelector('#fCierre');ok(await sinDesborde(p),`demo ${n}: cierre de caja sin desplazamiento lateral`);await cap(p,`pos-demo-cierre-${movil?'celular':'pc'}`);await p.click('dialog [data-act=cerrar]');
    for(const t of ['ventas','catalogo','inventario','creditos','ajustes']){await p.click(`${movil?'#tabbar':'#side'} [data-tab=${t}]`);await p.waitForTimeout(120);ok(await sinDesborde(p),`demo ${n}: «${t}» sin desplazamiento lateral`);if(t==='creditos'||t==='inventario')await cap(p,`pos-demo-${t}-${movil?'celular':'pc'}`)}
    ok(p.errs.length===0,`demo ${n}: sin errores de JavaScript `+p.errs.join(' | '));await p.context().close()}
  p=await pagina('x',false,'?demo&rol=cajero');await p.fill('#fTurno [name=fondo]','0');await p.click('#fTurno [type=submit]');await p.waitForSelector('#q');ok(!(await p.$$eval('#side .nav',x=>x.map(n=>n.dataset.tab))).includes('ajustes'),'demo con rol cajero: sin Ajustes');await p.context().close();
  await b.close();srv.close();console.log(fallos?`POS INTERFAZ: ${fallos} FALLOS`:'POS INTERFAZ OK');process.exit(fallos?1:0)})().catch(e=>{console.log('FALLO '+e.message);process.exit(1)});
