// AsyncLocalStorage PARA NAVEGADOR (reemplaza node:async_hooks en el paquete del Web Worker).
// El navegador no tiene AsyncLocalStorage. Este reemplazo es CORRECTO solo bajo una condicion que el worker garantiza:
// las peticiones se atienden UNA A UNA (cola/mutex en worker.ts). Dentro de una peticion el «almacen actual» es el de la ultima llamada a run()
// que sigue pendiente, y se restaura al terminar (pila). Sin la cola, dos peticiones concurrentes se pisarian el contexto (identidad, empresa, sesion).
// Se usa solo run() y getStore() en el codigo; exit/enterWith/disable se ofrecen por compatibilidad.
export class AsyncLocalStorage {
  #almacen; #hay = false;
  run(almacen, fn, ...args) {
    const previo = this.#almacen, huboPrevio = this.#hay;
    const restaurar = () => { this.#almacen = previo; this.#hay = huboPrevio; };
    this.#almacen = almacen; this.#hay = true;
    let r;
    try { r = fn(...args); } catch (e) { restaurar(); throw e; }
    if (r && typeof r.then === "function") return r.finally(restaurar);   // asincrona: el contexto vive hasta que la promesa se resuelve
    restaurar(); return r;
  }
  getStore() { return this.#hay ? this.#almacen : undefined; }
  exit(fn, ...args) { const a = this.#almacen, h = this.#hay; this.#almacen = undefined; this.#hay = false; try { return fn(...args); } finally { this.#almacen = a; this.#hay = h; } }
  enterWith(almacen) { this.#almacen = almacen; this.#hay = true; }
  disable() { this.#almacen = undefined; this.#hay = false; }
}
export default { AsyncLocalStorage };
