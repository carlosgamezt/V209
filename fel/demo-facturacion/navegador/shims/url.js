// node:url para navegador: solo lo imprescindible (no se leen archivos del disco en esta variante).
export function fileURLToPath(u) { const s = typeof u === "string" ? u : u.href; return decodeURIComponent(s.replace(/^file:\/\//, "")); }
export function pathToFileURL(p) { return new URL("file://" + p); }
export default { fileURLToPath, pathToFileURL };
