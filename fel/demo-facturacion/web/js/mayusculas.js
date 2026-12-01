// Nombres de receptores SIEMPRE en mayúsculas (visualización y almacenamiento). La conversión es LOCAL (sin solicitudes): mientras se escribe y al pegar, conservando el cursor,
// sin tocar el texto durante la composición de teclados móviles/IME (se convierte en compositionend). Los nombres oficiales de Digifact no pasan por aquí: se asignan por programa, no se escriben.
// El servidor vuelve a normalizar al guardar (defensa en profundidad). `toLocaleUpperCase("es")` conserva tildes y Ñ.
export const mayus = (t) => String(t ?? "").toLocaleUpperCase("es");

/** Convierte a mayúsculas lo que la persona escribe o pega en `el` (input/textarea). `alEditar()` se llama cuando hubo escritura de la persona. */
export function instalarMayusculas(el, alEditar) {
  let componiendo = false;
  const aplicar = () => {
    const v = el.value, u = mayus(v); if (u === v) return;
    const a = el.selectionStart, b = el.selectionEnd, d = u.length - v.length; el.value = u;
    try { if (a !== null && b !== null) el.setSelectionRange(Math.max(0, a + d), Math.max(0, b + d)); } catch { /* campo sin selección */ }
  };
  el.addEventListener("compositionstart", () => { componiendo = true; }, true);
  el.addEventListener("compositionend", () => { componiendo = false; aplicar(); }, true);
  el.addEventListener("input", (e) => { alEditar?.(); if (componiendo || e.isComposing) return; aplicar(); }, true);   // en captura: corre ANTES que el manejador del campo, que ya lee el valor en mayúsculas
}
