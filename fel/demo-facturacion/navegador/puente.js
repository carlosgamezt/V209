// PUENTE de la demostracion de NEXA FEL en el NAVEGADOR (script clasico, se carga ANTES que los modulos de la aplicacion; la interfaz de web/ no se modifica).
//  · Arranca el Web Worker (API simulada + PostgreSQL/PGlite) y reemplaza window.fetch SOLO para /api/* (se atiende en el navegador; nada va a la red).
//  · Cookie de sesion: el navegador no deja que un worker fije cookies; el servidor devuelve Set-Cookie y aqui se guarda en una JARRA LOGICA que se reinyecta en cada peticion interna.
//    Memoria: la jarra solo vive en esta pestaña. Modo persistente (?persistir=1): tambien en localStorage (las sesiones viven en la base guardada).
//  · Defensa en profundidad: cualquier fetch a OTRO origen se rechaza aqui (ademas de la politica CSP connect-src 'self').
//  · Parametros de URL (se retiran de la barra tras leerse):  ?persistir=1 guarda en IndexedDB · ?persistir=0 vuelve a memoria · ?reiniciar=1 borra lo guardado.
(() => {
  "use strict";
  const CFG = /*CFG*/ {};
  const ORIGEN = location.origin, nativo = window.fetch.bind(window);
  const K_PERSISTIR = "fel_nav_persistir", K_COOKIES = "fel_nav_cookies", CANDADO = "nexa-fel-demo-idb";
  const bloqueados = []; let estado = { fase: "iniciando", modo: "memoria", texto: "", error: null };

  // ---- parametros de URL
  const q = new URLSearchParams(location.search); let persistir = false, reiniciar = false; const modoCorreo = ["test", "produccion"].includes(q.get("correo")) ? q.get("correo") : undefined;
  try {
    if (q.get("persistir") === "1") localStorage.setItem(K_PERSISTIR, "1"); else if (q.get("persistir") === "0") localStorage.removeItem(K_PERSISTIR);
    persistir = localStorage.getItem(K_PERSISTIR) === "1"; reiniciar = q.get("reiniciar") === "1";
  } catch { /* sin almacenamiento: solo memoria */ }
  if (q.has("persistir") || q.has("reiniciar") || q.has("correo")) { q.delete("persistir"); q.delete("reiniciar"); q.delete("correo"); const s = q.toString(); history.replaceState(null, "", location.pathname + (s ? "?" + s : "") + location.hash); }

  // ---- jarra logica de cookies (solo pares nombre=valor; Max-Age=0 o valor vacio borran)
  const jarra = new Map();
  const guardarJarra = () => { try { if (estado.modo === "idb") localStorage.setItem(K_COOKIES, JSON.stringify([...jarra])); } catch { /* ignorado */ } };
  const cookiesGuardar = (lista) => { for (const sc of lista) { const [par, ...attrs] = sc.split(";"), i = par.indexOf("="); if (i < 1) continue; const n = par.slice(0, i).trim(), v = par.slice(i + 1).trim(); if (v === "" || attrs.some((a) => /^\s*max-age\s*=\s*0*\s*$/i.test(a))) jarra.delete(n); else jarra.set(n, v); } guardarJarra(); };
  const cabeceraCookie = () => [...jarra].map(([k, v]) => `${k}=${v}`).join("; ");

  // ---- texto de carga (el mismo parrafo «Cargando la demostracion…» de index.html)
  const pintar = (texto, error) => { estado.texto = texto; const p = document.querySelector("#app .cargando"); if (p) p.textContent = error ? texto : `Cargando la demostración… ${texto}`; };

  // ---- Web Worker
  let worker = null, siguiente = 1, esperaAmbiente = null; const pend = new Map(); let finListo, falloListo; const listo = new Promise((a, b) => { finListo = a; falloListo = b; }); listo.catch(() => {});
  // Candado Web Locks: se retiene mientras viva la pestaña. Al RECARGAR, la pagina anterior libera el candado un instante despues de que la nueva arranca: se espera hasta 5 s antes de concluir que otra pestaña lo usa.
  async function candado() { if (!navigator.locks) return true; return await new Promise((res) => { const ab = new AbortController(), t = setTimeout(() => ab.abort(), 5000); navigator.locks.request(CANDADO, { signal: ab.signal }, () => { clearTimeout(t); res(true); return new Promise(() => {}); }).catch(() => res(false)); }); }
  const borrarIdb = () => new Promise((ok) => { const r = indexedDB.deleteDatabase("/pglite/nexa-fel-demo"); r.onsuccess = r.onerror = r.onblocked = () => ok(); });
  (async () => {
    try {
      let modoIdb = false;
      if (reiniciar) { try { await borrarIdb(); localStorage.removeItem(K_COOKIES); } catch { /* ignorado */ } }
      if (persistir) { modoIdb = await candado(); if (!modoIdb) pintar("Otra pestaña usa los datos guardados: esta trabaja en memoria."); }
      if (modoIdb) { try { for (const [k, v] of JSON.parse(localStorage.getItem(K_COOKIES) || "[]")) jarra.set(k, v); } catch { /* ignorado */ } } else { try { localStorage.removeItem(K_COOKIES); } catch { /* ignorado */ } }
      estado.modo = modoIdb ? "idb" : "memoria";
      worker = new Worker(CFG.worker, { type: "module" });
      worker.onmessage = (ev) => {
        const m = ev.data;
        if (m.t === "progreso") { estado.fase = "cargando"; pintar(m.texto); }
        else if (m.t === "listo") { estado = { ...estado, fase: "listo", modo: m.modo, correo: m.correo, version: m.version }; finListo(); if (navigator.serviceWorker && navigator.serviceWorker.ready) navigator.serviceWorker.ready.then((r) => r.active && r.active.postMessage({ t: "cachear-grandes" })).catch(() => {}); }
        else if (m.t === "fallo") { estado.fase = "fallo"; estado.error = m.mensaje; pintar("No se pudo iniciar la demostración en este navegador. Usa una versión reciente de Chrome, Edge, Firefox o Safari. (" + String(m.mensaje).split("\n")[0].slice(0, 160) + ")", true); falloListo(new Error(m.mensaje)); for (const [, p] of pend) p.mal(new TypeError("Failed to fetch")); pend.clear(); }
        else if (m.t === "ambiente-ok") { const f = esperaAmbiente; esperaAmbiente = null; if (f) f(m.valor); }
        else if (m.t === "res") { const p = pend.get(m.id); if (p) { pend.delete(m.id); p.ok(m); } }
      };
      worker.onerror = (e) => { estado.fase = "fallo"; estado.error = String(e.message || e); falloListo(new Error(estado.error)); };
      pintar("Preparando la base de datos simulada en tu navegador (la primera vez tarda unos segundos)…");
      worker.postMessage({ t: "iniciar", persistente: modoIdb, wasmUrl: CFG.wasm, dataUrl: CFG.data, modoCorreo });
    } catch (e) { estado.fase = "fallo"; estado.error = String(e); falloListo(e); }
  })();

  // peticion interna: devuelve {status, statusText, headers, body:ArrayBuffer}. `cookie` (solo pruebas) sustituye a la jarra sin tocarla.
  async function pedir({ method, url, headers, body, cookie }, signal) {
    await listo;
    if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
    const id = siguiente++, hs = headers.filter(([k]) => k.toLowerCase() !== "cookie"), c = cookie !== undefined ? cookie : cabeceraCookie();
    if (c) hs.push(["cookie", c]);
    const p = new Promise((ok, mal) => { pend.set(id, { ok, mal }); });
    worker.postMessage({ t: "req", id, method, url, headers: hs, body }, body ? [body] : []);
    const r = await (signal ? Promise.race([p, new Promise((_, mal) => signal.addEventListener("abort", () => mal(new DOMException("Aborted", "AbortError")), { once: true }))]) : p);
    if (cookie === undefined) cookiesGuardar(r.setCookie || []);
    return r;
  }
  const construir = (r, url) => { const sinCuerpo = [101, 204, 205, 304].includes(r.status); const resp = new Response(sinCuerpo ? null : r.body, { status: r.status, statusText: r.statusText, headers: r.headers }); try { Object.defineProperty(resp, "url", { value: url }); } catch { /* ignorado */ } return resp; };

  window.fetch = function (input, init) {
    let req; try { req = new Request(input, init); } catch (e) { return Promise.reject(e); }
    const u = new URL(req.url);
    if (u.origin !== ORIGEN) { bloqueados.push(req.url); return Promise.reject(new TypeError("Failed to fetch")); }   // nada sale a Internet
    if (!u.pathname.startsWith("/api/")) return nativo(req);
    return (async () => {
      const sinCuerpo = req.method === "GET" || req.method === "HEAD", body = sinCuerpo ? null : await req.arrayBuffer();
      const r = await pedir({ method: req.method, url: req.url, headers: [...req.headers.entries()], body }, req.signal);
      return construir(r, req.url);
    })();
  };

  // ---- peticiones que NO pasan por fetch() de la pagina (p. ej. <img src="/api/empresa/logotipo?v=…">): las reenvia el Service Worker a esta pagina
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", async (ev) => {
    const m = ev.data; if (!m || m.t !== "api" || !ev.ports[0]) return; const puerto = ev.ports[0];
    try { const r = await pedir({ method: m.method, url: m.url, headers: m.headers || [], body: null }); puerto.postMessage({ ok: true, status: r.status, statusText: r.statusText, headers: r.headers, body: r.body }, [r.body]); }
    catch { puerto.postMessage({ ok: false }); }
  });

  // ---- sin Service Worker que controle la pagina (primeros segundos, modo privado, HTTP sin localhost): las <img src="/api/..."> se resuelven aqui, convirtiendolas a data: (la CSP ya admite img-src data:)
  const arreglarImagen = async (img) => { try { const s = img.getAttribute("src"); if (!s || !s.startsWith("/api/") || (navigator.serviceWorker && navigator.serviceWorker.controller)) return; const r = await window.fetch(s); if (!r.ok) return; const t = r.headers.get("content-type") || "image/png"; const b = new Uint8Array(await r.arrayBuffer()); let bin = ""; for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); img.setAttribute("src", "data:" + t + ";base64," + btoa(bin)); } catch { /* sin imagen */ } };
  new MutationObserver((ms) => { for (const m of ms) { if (m.type === "attributes") { if (m.target.tagName === "IMG") arreglarImagen(m.target); continue; } for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; if (n.tagName === "IMG") arreglarImagen(n); else n.querySelectorAll && n.querySelectorAll("img[src^='/api/']").forEach(arreglarImagen); } } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });

  // ---- punto de acceso para las pruebas automaticas (no da acceso a nada que la API no ofrezca)
  window.__felNav = { ambienteCorreo: (valor) => new Promise((ok) => { esperaAmbiente = ok; worker.postMessage({ t: "ambiente", valor }); }), estado: () => ({ ...estado, bloqueados: [...bloqueados] }), bloqueados, listo, pedir: async (o) => { const r = await pedir({ method: o.method || "GET", url: ORIGEN + o.ruta, headers: Object.entries(o.headers || {}), body: o.body ? new TextEncoder().encode(o.body).buffer : null, cookie: o.cookie }); return { status: r.status, setCookie: r.setCookie, texto: new TextDecoder().decode(r.body) }; } };
})();
