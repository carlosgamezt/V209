/* NEXA · v663 · teléfonos legibles (Carlos 15-dic-2026): al escribir un teléfono de 8 dígitos se pone un espacio después del 4.º («4226 5795»),
   en todo campo de teléfono (inputmode="tel") de todas las apps. Solo es formato: los servidores quitan espacios y guiones antes de enviar por WhatsApp.
   Con «+» o con más de 8 dígitos (código de país) se deja como se escribe. nxTelVer(t) da el mismo formato para mostrar. */
(function(){
  function ver(t){var s=String(t==null?'':t).trim(),d=s.replace(/\D/g,'');if(s.charAt(0)!=='+'&&d.length===8)return d.slice(0,4)+' '+d.slice(4);if(d.length===11&&d.indexOf('502')===0)return '+502 '+d.slice(3,7)+' '+d.slice(7);return s}
  function fmt(i){var v=i.value;if(v.charAt(0)==='+')return;var d=v.replace(/\D/g,'');if(d.length>8||/[^\d\s-]/.test(v))return;var n=d.length>4?d.slice(0,4)+' '+d.slice(4):d;if(n===v)return;
    var pos=i.selectionStart==null?v.length:i.selectionStart,antes=v.slice(0,pos).replace(/\D/g,'').length,p=pos>=v.length?n.length:antes+(antes>4?1:0);i.value=n;try{i.setSelectionRange(p,p)}catch(_){}}
  window.nxTelVer=ver;
  document.addEventListener('input',function(e){var i=e.target;if(i&&i.tagName==='INPUT'&&i.getAttribute('inputmode')==='tel')fmt(i)},true);
})();
