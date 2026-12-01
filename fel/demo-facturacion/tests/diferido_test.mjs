// Carga diferida de paneles de un documento recién certificado (diferido.js): sin interacción no se ejecuta; con la primera interacción se ejecutan todos UNA vez; sin la marca de «recién certificado» se ejecuta de inmediato.
import assert from "node:assert/strict";
const hs = new Map(); globalThis.document = { addEventListener: (e, f) => { (hs.get(e) ?? hs.set(e, new Set()).get(e)).add(f); }, removeEventListener: (e, f) => { hs.get(e)?.delete(f); } };
const emitir = (e) => { for (const f of [...(hs.get(e) ?? [])]) f(); };
const { diferir } = await import("../web/js/diferido.js");
let n = 0; const f = () => { n++; };
globalThis.__felPostCert = null; diferir("d1", f); assert.equal(n, 1, "sin la marca de recién certificado se ejecuta de inmediato (comportamiento de siempre)");
globalThis.__felPostCert = "d1"; diferir("d1", f); diferir("d1", f); assert.equal(n, 1, "recién certificado: NO se ejecuta solo");
emit: emitir("scroll"); assert.equal(n, 3, "la primera interacción ejecuta los dos paneles UNA vez"); emitir("pointerdown"); emitir("scroll"); assert.equal(n, 3, "no se repite");
globalThis.__felPostCert = "d1"; diferir("otro", f); assert.equal(n, 4, "otro documento: inmediato");
console.log("OK diferido: sin interacción no hay lecturas; con la primera interacción se cargan una vez; documentos no recién certificados cargan como siempre");
