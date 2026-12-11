// Formato de factura de la empresa (Carlos, 11-dic-2026: «Ajustes › Formato de factura»). El propietario o el administrador eligen UNA vez:
// estilo de carta (A–L, también en media carta), estilo de ticket (1–6), color, logotipo sí/no, papel por defecto y lo que se manda por WhatsApp.
// Solo DISEÑO: lo fiscal (serie, autorización, impuestos, frases, QR, certificador) sale siempre del XML certificado. El servidor y la base validan cada valor.
import { h, boton, toast, mensajeError, poner } from "/app/js/ui.js";
import { api } from "./api.js";

export const ESTILOS_CARTA = [["A", "Clásica", "Recuadro del documento a la derecha."], ["B", "Minimal", "Sin cajas, líneas finas."], ["C", "Banda", "Franja de color arriba."], ["D", "Lateral", "Columna de color con los datos."],
  ["E", "Tradicional", "Cuadros con bordes. Ideal en B/N."], ["F", "Destacada", "El total grande arriba."], ["G", "Elegante", "Centrada, con regla fina."], ["H", "Corporativa", "Barra bicolor. La de siempre."],
  ["I", "Geométrica", "Esquina de color diagonal."], ["J", "Marco", "Borde fino en toda la hoja."], ["K", "Original y copia", "Dos medias hojas en una carta."], ["L", "Numeral", "El número grande."]];
export const ESTILOS_TICKET = [["1", "Centrado", "El clásico, todo centrado."], ["2", "Compacto", "Logo al lado; gasta menos papel."], ["3", "Contraste", "Título y total en negro."],
  ["4", "Recuadros", "Cada sección en un cuadro."], ["5", "Letra grande", "Más fácil de leer."], ["6", "Izquierda", "Alineado a la izquierda."]];
const COLORES = [["#0071E3", "Azul Nexa"], ["#1D1D1F", "Grafito"], ["#1E7F4F", "Verde"], ["#C8102E", "Rojo"], ["#6E3FC9", "Morado"], ["#B35C00", "Naranja"]];
const PAPELES = [["carta", "Carta"], ["mediacarta", "Media carta"], ["ticket", "Ticket 80 mm"], ["ticket58", "Ticket 58 mm"]];

let memo = null;
/** Formato de la empresa (leído una vez; se olvida al guardar o al cerrar sesión). Nunca lanza: sin respuesta, el formato por defecto. */
export function formatoEmpresa() { return (memo ??= api.formatoFactura().catch(() => ({ carta: "H", ticket: "1", color: "#0071E3", bn: false, sinLogo: false, papel: "carta", envio: "carta" }))); }
export const olvidarFormato = () => { memo = null; };
if (typeof document !== "undefined") document.addEventListener("fel-sesion-vencida", olvidarFormato);

export function panelFormatoFactura() {
  const raiz = h("div", { class: "ff" }), err = h("p", { class: "err", role: "alert" });
  let f = null, ocupado = false, cambiado = false;
  const seg = (nombre, opciones, valor, al, dis) => h("div", { class: "seg", role: "radiogroup", "aria-label": nombre }, ...opciones.map(([v, et]) =>
    h("label", { class: "seg-op" }, h("input", { type: "radio", name: `ff-${nombre}`, value: v, checked: v === valor, disabled: dis, onchange: () => al(v) }), h("span", {}, et))));
  const tarjetas = (lista, tipo, valor, al, dis) => h("div", { class: `ff-grid ff-grid-${tipo}`, role: "radiogroup", "aria-label": tipo === "carta" ? "Estilo de carta" : "Estilo de ticket" }, ...lista.map(([k, n, ds]) =>
    h("button", { type: "button", class: "ff-op", role: "radio", "aria-checked": String(k === valor), "data-estilo": k, disabled: dis, onclick: () => al(k) },
      h("span", { class: `ff-mini ff-mini-${tipo}` }, h("img", { src: `/web/icons/estilos/${tipo}-${k}.webp`, alt: "", loading: "lazy", width: tipo === "carta" ? 306 : 126, height: tipo === "carta" ? 396 : 374 })),
      h("span", { class: "ff-nom" }, h("strong", {}, n), h("em", {}, k)), h("small", { class: "mut" }, ds))));
  const paso = (n, t, sub, ...hijos) => h("section", { class: "card ff-paso" }, h("div", { class: "ff-tit" }, h("span", { class: "ff-num" }, String(n)), h("h2", { class: "card-t" }, t)), sub ? h("p", { class: "mut" }, sub) : null, ...hijos);
  const cambiar = (k, v) => { f = { ...f, [k]: v }; cambiado = true; pintar(); };
  async function guardar() {
    if (ocupado) return; ocupado = true; err.textContent = ""; pintar();
    try { f = await api.guardarFormatoFactura({ carta: f.carta, ticket: f.ticket, color: f.color, bn: f.bn, sinLogo: f.sinLogo, papel: f.papel, envio: f.envio }); olvidarFormato(); cambiado = false; toast("Formato de factura guardado"); }
    catch (x) { err.textContent = mensajeError(x); }
    ocupado = false; pintar();
  }
  function pintar() {
    if (!f) return;
    const puede = !!f.puede_administrar && f.disponible !== false, dis = !puede || ocupado;
    const c = ESTILOS_CARTA.find((x) => x[0] === f.carta) ?? ESTILOS_CARTA[7], t = ESTILOS_TICKET.find((x) => x[0] === f.ticket) ?? ESTILOS_TICKET[0];
    const colorLibre = h("input", { type: "color", value: f.color, "aria-label": "Color de tu marca", disabled: dis, onchange: (e) => cambiar("color", e.target.value.toUpperCase()) });
    poner(raiz,
      h("p", { class: "mut ff-intro" }, "Elige una sola vez cómo se ven tus facturas. NEXA las imprime y las manda por WhatsApp con este formato, sin preguntarte nada al facturar. Lo fiscal (serie, autorización, impuestos, frases y QR) siempre sale del documento certificado."),
      f.disponible === false ? h("p", { class: "aviso aviso-ambar" }, h("span", {}, "Disponible en producción.")) : null,
      paso(1, "Estilo para hoja carta", "Para impresora láser o de inyección y el PDF que se envía. El mismo estilo sale en media carta.", tarjetas(ESTILOS_CARTA, "carta", f.carta, (k) => cambiar("carta", k), dis)),
      paso(2, "Estilo para ticket", "Para impresora térmica de 80 o 58 mm, siempre en negro.", tarjetas(ESTILOS_TICKET, "ticket", f.ticket, (k) => cambiar("ticket", k), dis)),
      paso(3, "Color y logotipo", null,
        h("div", { class: "ff-fila" }, h("div", { class: "ff-colores", role: "radiogroup", "aria-label": "Color de la hoja carta" },
          ...COLORES.map(([v, n]) => h("button", { type: "button", class: "ff-color", role: "radio", "aria-checked": String(f.color === v), "aria-label": n, title: n, style: `background:${v}`, disabled: dis, onclick: () => cambiar("color", v) })),
          h("label", { class: "ff-color-libre", title: "Color de tu marca" }, colorLibre, h("span", {}, "Tu color"))),
          h("label", { class: "ff-chk" }, h("input", { type: "checkbox", checked: f.bn, disabled: dis, onchange: (e) => cambiar("bn", e.target.checked) }), h("span", {}, "Blanco y negro"))),
        h("label", { class: "ff-chk" }, h("input", { type: "checkbox", checked: f.sinLogo, disabled: dis, onchange: (e) => cambiar("sinLogo", e.target.checked) }), h("span", {}, "No poner el logotipo (sale el nombre de la empresa)")),
        h("p", { class: "mut" }, "El logotipo es el de Configuración › Empresa. En el PDF sale cuando está en formato JPEG.")),
      paso(4, "Papel", null,
        h("div", { class: "ff-op-fila" }, h("h3", {}, "Al imprimir, usar"), seg("papel", PAPELES, f.papel, (v) => cambiar("papel", v), dis), h("p", { class: "mut" }, "Siempre puedes cambiarlo en una factura al imprimirla.")),
        h("div", { class: "ff-op-fila" }, h("h3", {}, "Por WhatsApp, mandar"), seg("envio", [["carta", "Hoja carta"], ["ticket", "Ticket"]], f.envio, (v) => cambiar("envio", v), dis), h("p", { class: "mut" }, "Es el PDF que recibe tu cliente."))),
      h("div", { class: "ff-barra" }, h("span", { class: "ff-res" }, h("strong", {}, `Carta ${c[0]} · ${c[1]}`), " · ", h("strong", {}, `Ticket ${t[0]} · ${t[1]}`), ` · imprime en ${PAPELES.find((p) => p[0] === f.papel)?.[1].toLowerCase()}`),
        err, puede ? boton(ocupado ? "Guardando…" : "Guardar formato", { id: "ff-guardar", disabled: ocupado || !cambiado, onclick: guardar }) : h("span", { class: "mut" }, "Solo el propietario o un administrador lo cambian.")));
  }
  poner(raiz, h("p", { class: "mut" }, "Cargando…"));
  api.formatoFactura().then((x) => { f = x; pintar(); }).catch((x) => poner(raiz, h("p", { class: "err", role: "alert" }, mensajeError(x))));
  return raiz;
}
