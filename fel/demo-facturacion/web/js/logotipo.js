// Logotipo de la empresa. Dos piezas:
//   · `logotipoEmpresa()` — metadatos del logotipo (existe, hash, tamaño…) leídos UNA vez y reutilizados (la imagen la sirve el servidor con ETag/Cache-Control por hash: no se descarga de nuevo si no cambió).
//   · `panelLogotipo(ctx)` — tarjeta de Configuración → Empresa: vista previa, subir/reemplazar y quitar. El servidor valida y limpia (PNG/JPEG/WebP, hasta 256 KB, 32–2000 px, sin SVG); esta pantalla solo adelanta los mensajes más comunes.
import { h, boton, insignia, modal, toast, mensajeError, poner } from "/app/js/ui.js";
import { api } from "./api.js";

const MAX = 262144, TIPOS = ["image/png", "image/jpeg", "image/webp"], ETIQUETA = { "image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WebP" };
let memo = null;   // promesa de los metadatos (vigente mientras no se cambie el logotipo ni se cierre la sesión)
export const olvidarLogotipo = () => { memo = null; };
if (typeof document !== "undefined") document.addEventListener("fel-sesion-vencida", olvidarLogotipo);
/** Metadatos del logotipo de la empresa (o { existe: false }). Nunca lanza: sin respuesta se asume que no hay logotipo (la pantalla sigue con su aspecto de siempre). */
export function logotipoEmpresa() { return (memo ??= api.logotipoEstado().catch(() => ({ existe: false }))); }

const kb = (n) => (n >= 1024 ? `${(n / 1024).toFixed(n >= 10240 ? 0 : 1)} KB` : `${n} B`);
const DESCARTADO = { datos_despues_del_final: "datos añadidos al final del archivo", metadatos_de_VP8X: "metadatos del archivo" };
const resumenDescartado = (l) => (l?.length ? `Se quitaron datos ocultos de la imagen (${[...new Set(l.map((x) => DESCARTADO[x] ?? (/^(EXIF|APP1|eXIf)$/.test(x) ? "ubicación y datos de la cámara (EXIF)" : /^(XMP|iTXt|tEXt|zTXt|COM)$/.test(x) ? "textos y comentarios" : "metadatos")))].join(", ")}).` : "");

export function panelLogotipo(ctx) {
  const puede = ctx.tiene("empresa.logotipo");
  const raiz = h("div", { class: "card", "data-panel": "logotipo" }), err = h("p", { class: "err", role: "alert" }), aviso = h("p", { class: "mut logo-aviso", role: "status", "aria-live": "polite" });
  let meta = null, pendiente = null, urlLocal = null, ocupado = false;
  const liberar = () => { urlLocal = null; };   // la vista previa del archivo elegido es una URL «data:» (la política de seguridad de la aplicación solo admite imágenes propias y «data:», no «blob:»)

  async function cargar() { olvidarLogotipo(); try { meta = await logotipoEmpresa(); } catch { meta = { existe: false }; } pintar(); }
  function elegir(archivo) {
    err.textContent = ""; aviso.textContent = ""; liberar(); pendiente = null;
    if (!archivo) { pintar(); return; }
    if (!TIPOS.includes(archivo.type)) { err.textContent = archivo.type === "image/svg+xml" ? "No se admiten archivos SVG por seguridad. Usa un logotipo en PNG, JPEG o WebP." : "El archivo debe ser una imagen PNG, JPEG o WebP."; pintar(); return; }
    if (archivo.size > MAX) { err.textContent = `El logotipo pesa ${kb(archivo.size)} y el máximo es 256 KB. Reduce su tamaño y vuelve a intentarlo.`; pintar(); return; }
    pendiente = archivo; pintar();
    const lector = new FileReader(); lector.onload = () => { if (pendiente === archivo) { urlLocal = String(lector.result); pintar(); } }; lector.readAsDataURL(archivo);
  }
  async function guardar() {
    if (!pendiente || ocupado) return; ocupado = true; err.textContent = ""; pintar();
    try {
      const r = await api.subirLogotipo(pendiente); pendiente = null; liberar(); ocupado = false; await cargar();
      toast(r.sin_cambios ? "Es el mismo logotipo: no hubo cambios" : "Logotipo guardado"); aviso.textContent = resumenDescartado(r.descartado);
    } catch (x) { ocupado = false; err.textContent = mensajeError(x); pintar(); }
  }
  function quitar() {
    let m; const ok = boton("Quitar logotipo", { tipo: "pri", id: "logo-quitar-ok", onclick: async () => { ok.disabled = true; try { await api.quitarLogotipo(); m.cerrar(); toast("Logotipo quitado"); aviso.textContent = ""; await cargar(); } catch (x) { m.cerrar(); err.textContent = mensajeError(x); } } });
    m = modal({ titulo: "Quitar el logotipo", ancho: "sm", contenido: [h("p", { class: "mut" }, "Los correos y la vista previa volverán a mostrar solo el nombre de la empresa. Puedes subir otro cuando quieras.")], pie: [boton("Cancelar", { tipo: "sec", id: "logo-quitar-cancelar", onclick: () => m.cerrar() }), ok] });
  }
  function pintar() {
    const input = h("input", { type: "file", id: "logo-archivo", class: "logo-archivo", accept: TIPOS.join(","), "aria-label": "Elegir imagen del logotipo", hidden: true, onchange: (e) => elegir(e.target.files?.[0] ?? null) });
    const actual = meta?.existe ? h("img", { class: "logo-img", id: "logo-actual", src: api.logotipoUrl(meta.sha256), alt: "Logotipo actual de la empresa", width: meta.ancho, height: meta.alto }) : h("div", { class: "logo-vacio", "aria-hidden": "true" }, "N");
    const nuevo = pendiente && urlLocal ? h("img", { class: "logo-img", id: "logo-nuevo", src: urlLocal, alt: "Vista previa del logotipo elegido" }) : null;
    const datos = meta?.existe ? h("p", { class: "mut logo-datos" }, `${ETIQUETA[meta.mime] ?? meta.mime} · ${meta.ancho}×${meta.alto} px · ${kb(meta.tamano)} · versión ${meta.version}`) : h("p", { class: "mut logo-datos" }, "Todavía no hay logotipo: los correos y la vista previa muestran el nombre de la empresa.");
    poner(raiz, h("h2", { class: "card-t" }, "Logotipo de la empresa"),
      h("p", { class: "mut" }, "Aparece en la vista previa del documento y en el correo de la factura. PNG, JPEG o WebP, hasta 256 KB, entre 32 y 2000 píxeles por lado. Por seguridad no se admite SVG y se quitan los datos ocultos de la imagen."),
      h("div", { class: "logo-fila" }, h("figure", { class: "logo-caja" }, actual, h("figcaption", {}, meta?.existe ? "Logotipo actual" : "Sin logotipo")), nuevo ? h("figure", { class: "logo-caja logo-caja-nuevo" }, nuevo, h("figcaption", {}, `Nuevo: ${pendiente.name.slice(0, 40)} (${kb(pendiente.size)})`)) : null),
      datos, puede ? input : null, err, aviso,
      puede ? h("div", { class: "acciones-fila logo-acciones" },
        boton(meta?.existe ? "Reemplazar logotipo" : "Elegir imagen", { tipo: pendiente ? "sec" : "pri", id: "logo-elegir", disabled: ocupado, onclick: () => input.click() }),
        pendiente ? boton(ocupado ? "Guardando…" : "Guardar logotipo", { tipo: "pri", id: "logo-guardar", disabled: ocupado, onclick: guardar }) : null,
        pendiente ? boton("Cancelar", { tipo: "sec", id: "logo-cancelar", disabled: ocupado, onclick: () => elegir(null) }) : null,
        meta?.existe && !pendiente ? boton("Quitar", { tipo: "sec", id: "logo-quitar", onclick: quitar }) : null)
        : h("p", { class: "aviso" }, h("span", {}, "Solo el propietario y los administradores pueden cambiar el logotipo.")));
  }
  poner(raiz, h("h2", { class: "card-t" }, "Logotipo de la empresa"), h("p", { class: "mut" }, "Cargando…")); cargar();
  return raiz;
}
