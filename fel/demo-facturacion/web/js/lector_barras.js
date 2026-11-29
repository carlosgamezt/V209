// Lector de códigos de barras en modo teclado (HID «keyboard wedge», Bluetooth o USB): teclea el código muy rápido y termina con Intro.
// Detección: una RÁFAGA de al menos MIN_RAFAGA teclas con menos de INTERVALO_MS entre una y otra. El tecleo humano nunca llega a ese ritmo, así que no se confunde.
// Las primeras teclas de la ráfaga ya pudieron escribirse en el campo enfocado: al confirmar la ráfaga se restaura el campo a como estaba (sin perder lo que la persona había escrito).
// Si la ráfaga termina SIN Intro (era tecleo humano muy rápido), nada se pierde. Sin dependencias, sin eval, sin scripts en línea.
export const INTERVALO_MS = 50;   // tiempo máximo entre teclas consecutivas de un lector
export const MIN_RAFAGA = 3;      // teclas seguidas para considerar que es un lector (y no una persona)
export const INTERVALO_CAMPO_MS = 30; // con el foco EN un campo de texto, todas las pausas de la ráfaga deben ser aún menores (un lector real teclea a 5–25 ms por tecla)
export const MIN_EN_CAMPO = 6;     // con el foco EN un campo de texto se exige una ráfaga más larga (los códigos de barras tienen 6+ caracteres) y terminada en Intro
export const MIN_LARGO_CODIGO = 3; // un código escaneado con menos caracteres solo se admite en el campo «Escanear código»

const editable = (el) => !!el && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(el.type)));
const escribible = (el) => el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT") && typeof el.value === "string" && el.selectionStart !== null && el.selectionStart !== undefined;
function insertar(el, texto) {   // devuelve el texto al campo y avisa a sus controladores de `input`
  try { el.setRangeText(texto, el.selectionStart, el.selectionEnd, "end"); el.dispatchEvent(new Event("input", { bubbles: true })); } catch { /* campo sin selección: nada que devolver */ }
}

/**
 * Escucha el documento mientras `activo()` sea verdadero y `vivo()` también (si `vivo()` es falso, se desinstala solo).
 * `alCodigo(codigo)` recibe cada código leído. `omitir` es el campo dedicado «Escanear código» (se comporta como un campo normal con Intro).
 * Dos casos, para NUNCA perder lo que escribe una persona:
 *  - Foco fuera de un campo de texto: la ráfaga se retiene desde la 3.ª tecla (no hay nada que corromper); sin Intro a tiempo se devuelve al campo, si lo hubiera.
 *  - Foco en un campo de texto: NO se bloquea ninguna tecla (el tecleo rápido sigue escribiendo). Solo si la ráfaga rápida de MIN_EN_CAMPO o más teclas termina en Intro, se toma por lector:
 *    se restaura el campo a como estaba antes de la ráfaga y el código va al ítem.
 * Devuelve { detener }.
 */
export function instalarLector({ alCodigo, activo = () => true, vivo = () => true, omitir = null, intervalo = INTERVALO_MS, minRafaga = MIN_RAFAGA, minEnCampo = MIN_EN_CAMPO, intervaloCampo = INTERVALO_CAMPO_MS, ahora = () => performance.now() }) {
  let buf = "", ultimo = 0, pausaMax = 0, confirmada = false, objetivo = null, previo = null, temporizador = 0;
  const reiniciar = () => { clearTimeout(temporizador); buf = ""; pausaMax = 0; confirmada = false; objetivo = null; previo = null; };
  function devolver() {   // la ráfaga (fuera de campo) terminó sin Intro: era una persona tecleando; el texto retenido vuelve al campo
    const t = buf, el = objetivo, conf = confirmada; reiniciar();
    if (conf && t && escribible(el) && document.activeElement === el) insertar(el, t);
  }
  function restaurar() { if (previo && escribible(objetivo) && objetivo.value !== previo.v) { objetivo.value = previo.v; try { objetivo.setSelectionRange(previo.a, previo.b); } catch { /* sin selección */ } objetivo.dispatchEvent(new Event("input", { bubbles: true })); } }
  function alTecla(ev) {
    if (!vivo()) { detener(); return; }
    if (!activo() || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey || (omitir && ev.target === omitir)) { if (confirmada) devolver(); else reiniciar(); return; }
    const t = ahora(), enter = ev.key === "Enter", car = ev.key.length === 1, enCampo = escribible(ev.target);
    if (enter) {
      const largo = buf.length, ok = enCampo ? largo >= minEnCampo && pausaMax <= intervaloCampo && t - ultimo <= intervaloCampo * 2 : confirmada && largo >= MIN_LARGO_CODIGO;
      if (ok) { ev.preventDefault(); ev.stopImmediatePropagation(); const c = buf; if (enCampo) restaurar(); reiniciar(); alCodigo(c); return; }
      if (confirmada) devolver(); else reiniciar();
      return;
    }
    if (!car) return;   // Mayús, flechas, etc.: no rompen ni cuentan en la ráfaga
    if (buf && t - ultimo > intervalo) { if (confirmada) devolver(); else reiniciar(); }
    if (buf) pausaMax = Math.max(pausaMax, t - ultimo);
    ultimo = t;
    if (!buf) { objetivo = ev.target; previo = enCampo ? { v: ev.target.value, a: ev.target.selectionStart, b: ev.target.selectionEnd } : null; }
    buf += ev.key;
    if (enCampo) return;   // en un campo de texto nunca se retiene nada: se decide al llegar el Intro
    if (!confirmada && buf.length >= minRafaga) confirmada = true;
    if (confirmada) { ev.preventDefault(); ev.stopImmediatePropagation(); }
    clearTimeout(temporizador); temporizador = setTimeout(devolver, Math.max(150, intervalo * 3));   // sin Intro a tiempo: no era un lector
  }
  document.addEventListener("keydown", alTecla, true);
  function detener() { document.removeEventListener("keydown", alTecla, true); reiniciar(); }
  return { detener };
}

/** Busca el concepto de código EXACTO con consultas ligeras a la lista paginada (q = código, 50 por página, normalmente UNA sola petición). Devuelve el concepto o null. */
export async function buscarPorCodigo(api, codigo, maxPaginas = 3) {
  const cod = String(codigo).trim(); if (!cod) return null;
  const igual = (c) => c.codigo === cod, igualCI = (c) => String(c.codigo).toLowerCase() === cod.toLowerCase();
  for (let pagina = 1; pagina <= maxPaginas; pagina++) {
    const r = await api.conceptosPagina({ pagina, tam: 50, q: cod.slice(0, 60), tipo: "todos", inactivos: 0 });
    const c = r.items.find(igual) ?? r.items.find(igualCI); if (c) return c;
    if (pagina >= r.paginas) break;
  }
  return null;
}
