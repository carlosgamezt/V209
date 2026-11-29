// Los navegadores ELIMINAN la cabecera Set-Cookie de cualquier `new Response(...)` (es una «forbidden response-header name»), pero el servidor de la demostracion
// entrega la sesion por Set-Cookie. Esta subclase guarda aparte los Set-Cookie del init (propiedad no enumerable `__setCookie`) para que worker.ts los lea y el puente
// los guarde en su jarra logica. El comportamiento de la Response nativa no cambia.
const Nativa = globalThis.Response;
function leer(h) {
  const r = [];
  if (!h) return r;
  if (typeof h.getSetCookie === "function") { try { r.push(...h.getSetCookie()); } catch { /* sin soporte */ } }
  if (r.length) return r;
  const pares = Array.isArray(h) ? h : typeof h.entries === "function" ? [...h.entries()] : Object.entries(h);
  for (const [k, v] of pares) if (String(k).toLowerCase() === "set-cookie") r.push(String(v));
  return r;
}
class RespuestaConCookies extends Nativa {
  constructor(cuerpo, init) { super(cuerpo, init); const sc = leer(init && init.headers); if (sc.length) Object.defineProperty(this, "__setCookie", { value: sc }); }
}
globalThis.Response = RespuestaConCookies;
export const setCookiesDe = (resp) => resp.__setCookie ?? (typeof resp.headers.getSetCookie === "function" ? resp.headers.getSetCookie() : []);
