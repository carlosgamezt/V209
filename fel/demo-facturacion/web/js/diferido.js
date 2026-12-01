// Carga DIFERIDA de los paneles secundarios de un documento RECIÉN certificado (detalle de Digifact y envío por correo): el resultado (serie, número, PDF/Ticket bajo demanda) ya está en pantalla con lo que devolvió la certificación;
// el detalle (operaciones, historial de correos…) se pide solo cuando la persona interactúa o se desplaza (o si cambia de pantalla y vuelve, como siempre). Si no interactúa, esas lecturas no se hacen.
let pendientes = [], armado = false;
export function diferir(docId, fn) {
  if (globalThis.__felPostCert !== docId || typeof document === "undefined") return fn();
  pendientes.push(fn);
  if (armado) return;
  armado = true;
  const disparar = () => { for (const ev of EVENTOS) document.removeEventListener(ev, disparar, true); armado = false; const p = pendientes; pendientes = []; for (const f of p) try { f(); } catch { /* un panel no bloquea a otro */ } };
  const EVENTOS = ["scroll", "pointerdown", "keydown", "touchstart", "wheel"];
  for (const ev of EVENTOS) document.addEventListener(ev, disparar, { capture: true, passive: true, once: false });
}
