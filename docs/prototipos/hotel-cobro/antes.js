/* ANTES · v731. En modo demostración la app no certifica; aquí se repite el orden que sigue hoy en producción (guardarReal + hotFacturar + felLista0 de nexa/hotel.html),
   usando la ventana «Factura certificada» real (felVer). */
SUB.fCob=async f=>{const r=D().reservas.find(x=>x.id===Number(f.dataset.id)),c=leerCobro(f);if(typeof c==='string')return $('#hotErr').textContent=c;if(!c.lineas.length)return $('#hotErr').textContent='Indica el monto a cobrar.';
  PT.t0=performance.now();const tot=c.lineas.reduce((a,x)=>a+x.monto,0),txt=`Cobro registrado: ${Q(tot)}${c.lineas.length>1?` en ${c.lineas.length} formas de pago`:` (${c.lineas[0].metodo})`}.`,caso=PT.caso,d=docDe(r,c);
  f.querySelector('[type=submit]').disabled=true;await espera(PT.GUARDAR+PT.CERT);cobroDemo(r,c.lineas);
  const lista=()=>{S.felT=null;FEL.id=r.id;FEL.parte=null;FEL.e={habilitado:true,puedeCertificar:true,documento:d,operaciones:[],reserva:{}};S.felHecha=r.id;felVer()};
  if(caso==='bien')dlg.addEventListener('close',()=>setTimeout(()=>{if(!dlg.open)lista()},30),{once:true});
  if(caso==='tarda')aviso('Digifact está tardando en responder. Se consulta el resultado solo, sin reenviar…');
  if(caso==='rechaza')aviso('Digifact rechazó la factura: revisa los datos. El cobro quedó registrado.','mal');
  dlg.close();ptLibre();await espera(350);ir(S.vista,undefined);aviso(txt);
  if(caso==='tarda'){await espera(PT.TARDA);aviso('Factura certificada.');if(!dlg.open)lista()}};
['felImp','felEnviar','felPdf','felXml','efWa'].forEach(k=>ACT[k]=()=>{const e=$('#hotErr');if(e){e.textContent='En el prototipo no se imprime ni se envía nada.'}});
PT.sigue=async()=>{await espera(PT.GUARDAR+PT.CERT+2600+(PT.caso==='tarda'?PT.TARDA:0));if(dlg.open)await toca('#dlg .dlg-pie button');avisa('fin')};
