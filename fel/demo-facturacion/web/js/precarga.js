// Precarga de «Nueva factura» desde otra app de NEXA (p. ej. Nexa Herrería): #/nueva?pre=<base64url de JSON>.
// Viaja en el FRAGMENTO (nunca llega al servidor) y se quita de la barra al leerlo. SOLO llena el formulario: la persona revisa y certifica como siempre
// (mismo guardián del servidor, mismos permisos, mismo motor). No crea clientes ni productos, no guarda nada por sí sola.
// Formato: { r: { tipo: "CF"|"NIT", numero, nombre }, l: [ { d: descripción, c: cantidad, p: precio unitario } ], o: "Nexa Herrería · P-0010" }
const RE_NUM = /^\d{1,9}(\.\d{1,6})?$/;
let pendiente = null;

/** Lee y valida la precarga del fragmento; devuelve true si la ruta traía una (válida o no). */
export function leerPrecarga(ruta) {
  const m = /^\/nueva\?(.*)$/.exec(ruta);
  if (!m) return false;
  pendiente = null;
  try {
    const b = new URLSearchParams(m[1]).get("pre") ?? "";
    const json = new TextDecoder().decode(Uint8Array.from(atob(b.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
    if (json.length > 8000) throw new Error("grande");
    const x = JSON.parse(json);
    const l = (Array.isArray(x?.l) ? x.l : []).slice(0, 50).map((i) => ({ d: String(i?.d ?? "").trim().slice(0, 500), c: String(i?.c ?? ""), p: String(i?.p ?? "") })).filter((i) => i.d && RE_NUM.test(i.c) && Number(i.c) > 0 && RE_NUM.test(i.p));
    const t = x?.r?.tipo === "NIT" ? "NIT" : "CF";
    const numero = t === "NIT" ? String(x?.r?.numero ?? "").toUpperCase().replace(/[^0-9K]/g, "").slice(0, 20) : "CF";
    const r = { tipo: numero ? t : "CF", numero: numero || "CF", nombre: String(x?.r?.nombre ?? "").trim().slice(0, 200) };
    if (l.length) pendiente = { r, l, o: String(x?.o ?? "").slice(0, 80) };
  } catch { pendiente = null; }
  return true;
}

/** Entrega la precarga UNA vez (la toma la pantalla de Nueva factura). */
export function tomarPrecarga() { const p = pendiente; pendiente = null; return p; }
