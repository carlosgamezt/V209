# DESIGN.md — NEXA

Sistema visual de **NEXA** (Planes de Acción / Sistegua, Hotel, Restaurantes, Pisos, Herrería, Gastos, NEXA FEL y toda app nueva: Taller, Parqueos, Colegios…).
Formato tipo [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) / Google Stitch: una IA o una persona debe poder leerlo y producir una pantalla que se vea NEXA desde el primer día, sin corregir después.

> **Fuente de verdad.** Todo lo de aquí sale del código publicado, no es una propuesta. Si este archivo y el código no coinciden, manda el código y se corrige este archivo.
> Archivos base: `nexa/apple/nexa-tokens.css` (colores claro/oscuro), `nexa/apple/nexa-apple-fijo.css` (letra y controles), `nexa/apple/tema.js` (Claro/Oscuro/Automático), `nexa/apple/nx-volver.js` (botón «‹ NEXA vXXX»), `nexa/herreria.html` (app más reciente, plantilla de referencia), `nexa/restaurante.html` (tabla tipo Excel, caja), `pruebas/apps/nx-apps.css` (pantalla Apps).
> Reglas que acompañan a este archivo: `CLAUDE.md` y `docs/egress/ESTANDAR-DESARROLLO-NEXA.md` (§8 obligatorio, §9 modo oscuro). Vista previa: `docs/diseno/preview.html`.

---

## 1. Tema visual y atmósfera

**«Apple fijo»**: el aspecto de las apps de Apple, igual en Windows, Android, iPhone y Mac, en cualquier navegador.

- **Herramienta de trabajo, no página de anuncio.** Se usa todo el día en caja, recepción, sucursal y bodega. Densidad útil, cero adorno.
- **Teléfono primero.** La mayoría de usuarios trabaja en un Samsung con Chrome o con la app instalada. La PC es la segunda vista, no la primera.
- **Calma y orden.** Fondo gris muy claro (#f5f5f7), tarjetas blancas sin borde visible, un solo azul para la acción, texto casi negro. El color se reserva para el estado (verde, ámbar, rojo).
- **Una sola letra** (Inter Variable empaquetada) en todo lugar.
- **Vidrio solo en lo que flota**: barra superior del teléfono, barra inferior y menú lateral. Nunca en tarjetas.
- **Claro, Oscuro o Automático** (por omisión Automático). Facturas, recibos e impresiones siempre en blanco.

## 2. Paleta de colores

Usar SIEMPRE las variables `--nx-*` de `nexa/apple/nexa-tokens.css`. Así el modo oscuro sale solo y con contraste AA (4.5:1) comprobado.

### 2.1 Claro (por omisión)

| Variable | Hex | Rol |
|---|---|---|
| `--nx-fondo` | `#f5f5f7` | Fondo de la app (también `theme-color`) |
| `--nx-tarjeta` | `#ffffff` | Tarjetas, hojas, tablas |
| `--nx-elevado` | `#ffffff` | Menús y ventanas encima de tarjetas |
| `--nx-campo` | `#f2f2f7` | Relleno de campos, segmentados, botón secundario |
| `--nx-texto` | `#1d1d1f` | Texto principal |
| `--nx-texto-2` | `#6e6e73` | Texto secundario, etiquetas |
| `--nx-linea` | `#d2d2d7` | Separadores y bordes (en filas usar `#e5e5ea`) |
| `--nx-azul` | `#0066cc` | Texto/enlace azul, pestaña activa |
| `--nx-azul-boton` | `#0071e3` | **Botón principal** (Apple V48) |
| `--nx-sobre-color` | `#ffffff` | Texto sobre botón de color |
| `--nx-verde` | `#1f7a35` | OK, cobrado, Sobra, activo |
| `--nx-naranja` | `#c93400` | Por vencer, atención |
| `--nx-rojo` | `#d70015` | Error, Falta, salir, anular |
| `--nx-rojo-boton` | `#d70015` | Botón destructivo |
| `--nx-morado` | `#7d3fb8` | Uso muy raro (categorías); nunca de acento |
| `--nx-vidrio` | `rgba(255,255,255,.72)` | Barras flotantes con desenfoque |

Fondos suaves de estado (chips, avisos): azul `#e8f1fc`, verde `#e8f6ee`, ámbar `#fff4e0`, rojo `#ffebee`.

### 2.2 Oscuro (v588, contraste AA)

| Variable | Hex | Nota |
|---|---|---|
| `--nx-fondo` | `#000000` | |
| `--nx-tarjeta` | `#1c1c1e` | |
| `--nx-elevado` / `--nx-campo` | `#2c2c2e` | |
| `--nx-texto` | `#f5f5f7` | |
| `--nx-texto-2` | `#98989d` | Gris de texto mínimo permitido: `#8e8e8e` |
| `--nx-linea` | `#38383a` | |
| `--nx-azul` | `#5daeff` | Texto azul más claro |
| `--nx-azul-boton` | `#0071e3` | El botón NO cambia: fondo sólido profundo con letra blanca |
| `--nx-verde` | `#30d158` | |
| `--nx-naranja` | `#ff9f0a` | |
| `--nx-rojo` | `#ff8179` | Texto rojo más claro |
| `--nx-rojo-boton` | `#d70015` | Botón destructivo sigue profundo |
| `--nx-morado` | `#d38ff6` | |
| `--nx-vidrio` | `rgba(22,22,24,.72)` | |

Regla de oscuro: **texto de color = más claro; fondo sólido con letra blanca = más profundo.**

### 2.3 Colores con significado fijo

- **Azul** = acción y selección. Un solo botón azul por zona.
- **Verde** = bien: aprobado, cobrado, cuadrado, **Sobra**.
- **Ámbar/naranja** = por vencer, pendiente, atención.
- **Rojo** = mal o irreversible: vencido, **Falta**, anular, salir.
- **Gris** = neutro, archivado, anulado (anulado además se tacha).
- Nunca depender solo del color: siempre va texto («Falta Q12.50», «Vencida»).

## 3. Tipografía

```css
@font-face{font-family:"InterVariable";src:url("apple/InterVariable.woff2") format("woff2");font-weight:100 900;font-display:swap}
body{font:15px/1.45 InterVariable,Inter,-apple-system,system-ui,sans-serif;letter-spacing:-.011em;-webkit-font-smoothing:antialiased}
```

- Inter Variable empaquetada (`nexa/apple/InterVariable.woff2`). SF Pro no se puede servir fuera de equipos Apple, por eso Inter en todos.
- Cargar `apple/nexa-apple-fijo.css` **al final** (después de la hoja de la app).

| Uso | Tamaño | Peso | Interletra |
|---|---|---|---|
| Título de pantalla (h1) PC | 28 px (V48: hasta 32–36) | 700 | −0.025em |
| Título de pantalla teléfono | 26 px | 700 | −0.025em |
| Título de tarjeta (h2) / hoja | 17 px / 20 px | 600–700 | −0.015em / −0.02em |
| Cifra grande (KPI) | 26 px PC / 22 px teléfono | 700 | −0.025em |
| Texto | 15 px (PC densa: 14 px) | 400–500 | −0.011em |
| Secundario, filas | 13–13.5 px | 400–600 | |
| Etiqueta de campo | 13 px | 600, color secundario | |
| Barra inferior | 10.5 px | 600 | |
| Tabla tipo Excel | 12.5 px | 400 (encabezado 600) | |
| **Campos en táctil** | **16 px siempre** | | evita el acercamiento del iPhone |

- Montos y números: `font-variant-numeric:tabular-nums`, sin cortar (`white-space:nowrap`), formato `Q1,234.50`.
- Frases en tipo oración («Nueva cotización»), nunca MAYÚSCULAS espaciadas como adorno. Única excepción: encabezados de columnas pequeños de tablas de detalle.

## 4. Componentes

### 4.1 Botones

| Tipo | Estilo |
|---|---|
| Principal | fondo `#0071e3`, letra blanca 600, radio 12 px, `min-height:44px`, padding 11×16 |
| Secundario | fondo `--nx-campo` (`#f0f0f3`/`#f2f2f7`), letra del texto |
| Fantasma / enlace | sin fondo, letra `#0066cc` 600 |
| Confirmación | verde `#1a7f45` con letra blanca (cobrar, enviar por WhatsApp) |
| Destructivo | fondo rojo suave `#ffebee`, letra `#d70015`; el sólido rojo solo en la confirmación final |
| Pequeño | radio 9 px, `min-height:34px`, 13.5 px (solo PC o filas) |
| Ancho completo | `width:100%`, padding 15, 17 px (acción final de una hoja en teléfono) |
| Píldora (V48) | radio 999 px: acción principal de cabeceras en Sistegua/FEL |

Presionado: `transform:scale(.97–.98)`. Desactivado: `opacity:.45`. Foco: `outline:2px solid #0071e3; outline-offset:2px`.

### 4.2 Tarjetas

```css
.card{background:var(--nx-tarjeta);border-radius:18px;padding:16px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 0 0 1px rgba(0,0,0,.05)}
/* oscuro: box-shadow:0 0 0 1px #38383a */
```
- Separación entre tarjetas 14–16 px. Título dentro: 17 px, dato auxiliar a la derecha en 13 px gris.
- No anidar tarjetas dentro de tarjetas.

### 4.3 Campos

- Relleno `#fff` con borde `--nx-linea` (apps nuevas) o `#f2f2f7` sin borde (V48); radio 10–12 px; `min-height:44px`; padding 10×12.
- **16 px en pantallas táctiles** (`@media (max-width:900px),(pointer:coarse)`).
- Foco: borde `#0071e3` + halo `0 0 0 3px rgba(0,113,227,.2)`.
- Etiqueta arriba (13 px, 600, gris). Placeholder `#a1a1a6`.
- Controles dibujados por NEXA (no los del sistema): lista con flecha SVG propia, casillas 20–22 px radio 6 px azul con palomita blanca, opciones redondas, barras de desplazamiento finas `#c7c7cc`. Todo esto ya lo da `nexa-apple-fijo.css`.
- Números de dinero: `inputmode="decimal"`.

### 4.4 Navegación

- **PC (> 760 px):** menú lateral de 232 px con vidrio, marca arriba (logo 30 px radio 8 + nombre 17 px 700), botones de 10×12 radio 10; activo con fondo `#e8f1fc` y letra `#0066cc`; contador a la derecha en píldora gris.
- **Teléfono (≤ 760 px):** el menú lateral desaparece.
  - **Barra superior** fija de una sola fila delgada: vidrio `saturate(180%) blur(20px)`, borde inferior, respeta `env(safe-area-inset-top)`.
  - **Barra inferior** fija: 4–5 botones (ícono 20 px + texto 10.5 px), activo en azul; botón central «＋» redondo de 46 px azul cuando la app crea cosas; respeta `env(safe-area-inset-bottom)`. El contenido deja `padding-bottom: calc(96px + env(safe-area-inset-bottom))`.
- **Botón «‹ NEXA vXXX»** en toda app: `<span data-nxv></span>` + `apple/nx-volver.js`. Píldora gris translúcida de 32 px, lleva a `./#apps`. Cero consultas.
- **Botón ATRÁS del teléfono**: toda pantalla, hoja o ventana nueva se integra al manejador ATRÁS que ya tiene la app (Planes: `window.__VS`; Hotel, Gastos, Herrería: `window.__NXB`); ninguna ventana debe sacar al usuario de la app por error.
- **Segmentado** (2–4 opciones): fondo gris radio 12, opción activa blanca con sombra leve.
- **Chips de filtro**: píldora con borde; activo = fondo del texto e inverso (negro con letra clara).

### 4.5 Pantalla Apps (lanzador)

- Mosaicos blancos estilo Humand, ícono SVG de dos tonos en pastel, radio 26 px (máx. 150 px en PC).
- **Teléfono: 4 por fila, compactos (62 px)**, agrupados por secciones.
- Insignia roja `#ff3b30` para pendientes; candado para apps privadas (Gastos).

### 4.6 Estados (punto + texto)

```html
<span class="dot c-ok">Cobrado</span>  <!-- punto de 8 px del color + texto 13 px 600 -->
```
- **Hotel: nunca etiquetas píldora de color**; se usa punto + texto + número.
- Etiqueta (`.tag`) cuadrada de radio 6 px solo para tipos de documento (R = recibo, F = factura) dentro de tablas.

### 4.7 Indicadores (KPI)

- Rejilla de 4 en PC, 2 en teléfono (≤ 1100 px). Etiqueta 13 px gris → cifra 26/22 px 700 → comparación 12.5 px gris.
- Solo números reales que cuadran; nunca cifras de relleno.

### 4.8 Listas de filas

- Fila: título 600 + subtítulo 13 px gris a la izquierda; monto 16 px 700 y estado a la derecha. Separador `--nx-linea` de 1 px; la última sin línea. Padding 12×6. Fila tocable con fondo gris al pasar.

### 4.9 Tabla tipo Excel (historiales, cierres, consolidados)

Modelo: Historial de Restaurantes v623 (`table.xg`).
- Letra 12.5 px, fila de **22 px**, celdas con borde `#e1e1e6`, sin redondeos internos; contenedor con borde `#d4d4d8` radio 8 y desplazamiento propio.
- Encabezado fijo (`position:sticky`) fondo `#f3f4f6`, ordenable (flecha pequeña); columna ordenada en `#dfeafb`.
- Números a la derecha con `tabular-nums`; pie de totales fijo abajo en negrita.
- Fila anulada: gris `#9a9aa0` y tachada.
- Celdas editables (cuadre de caja): fondo amarillo muy pálido `#fffdf0`, sin borde.
- **Sobra en verde, Falta en rojo, Cuadrado en verde**, siempre con la palabra y el monto.

### 4.10 Hojas (ventanas) y avisos

- Fondo oscurecido `rgba(0,0,0,.4)`; hoja `--nx-tarjeta`, radio 20, ancho 620 px (amplia 820), padding 20, sombra `0 20px 60px rgba(0,0,0,.3)`.
- **Hoja de cobro (v733, Hotel):** en teléfono sale desde abajo (radio 22 arriba, asa, se baja con el dedo) y en PC al centro (460 px). El botón final dice la acción exacta («Cobrar Q X») o qué falta. El resultado aparece en la misma hoja con pasos, y lo que tarda sigue en segundo plano con un aviso en píldora abajo; los errores no se van solos. Clases `.c2`, `.c2-pil` de `apple/hotel.css`.
- **Quitar y eliminar (v737, `apple/nx-gesto.js`):** lo recuperable se quita de una vez y sale «Deshacer» 6 s (`NXG.tira`); lo irreversible (anular, eliminar) pide motivo sin ninguno elegido y **mantener presionado 1 s** (`NXG.gesto`, o `NXG.hoja` con la ventana completa). Nunca `confirm()`/`prompt()` del navegador para eliminar. Cantidades: − n + en el mismo lugar del ＋ (`NXG.paso`).
- Encabezado: título 20 px + cerrar. Pie pegado abajo con botones que se reparten el ancho.
- Aviso (toast): píldora negra `#1d1d1f` con letra blanca 14 px 600, abajo al centro (encima de la barra inferior); en oscuro se invierte.

### 4.11 Íconos

- SVG de trazo propio: 20 px, `stroke-width:1.8`, puntas redondeadas, `currentColor`. **Nunca emojis como íconos.**

### 4.12 Modo compacto (caja, cocina, barra, parqueo, taller)

Decisión de Carlos (12-dic-2026): **Apple (A) para todo**, y en las pantallas de trabajo rápido (cobro en caja, comandas de cocina y barra, entrada y salida de parqueo, recepción del taller) una versión **compacta** del mismo estilo para ver más a la vez. Se descartó la versión de letra y botones grandes («Mostrador grande»): Carlos la encontró demasiado grande. Prototipo: https://claude.ai/artifact/Xm7oYZCqvEvmcbLknNAM7i

Se activa con una clase en la pantalla (`.compacto`); mismos colores `--nx-*`, misma letra.

| Elemento | Apple (A) | Compacto |
|---|---|---|
| Texto base | 15 px | 14 px; nombre de fila 14.5 px 600; secundario 12 px |
| Título de pantalla | 26–28 px | 20 px 700 |
| Filas | 12 px de alto interno | 8 px; alto mínimo 44 px (táctil); línea de 1 px |
| Contenedor | tarjeta radio 18 | grupo radio 12 |
| Total a cobrar | — | 24 px 700, alineado a la derecha |
| Forma de pago | — | segmentado de 4 opciones (36 px) en una fila |
| Botón principal | 44 px, 17 px | 44 px, 16 px, ancho completo |
| Comandas | — | 2 columnas en teléfono (más en PC), 13.5 px, notas en naranja, «Listo» de 34 px por comanda |

Reglas: una sola acción principal (azul) por pantalla; montos con `tabular-nums`; lo hecho se atenúa (opacidad .45) en lugar de desaparecer de golpe.

## 5. Layout y espaciado

- Escala: 4 · 6 · 8 · 10 · 12 · 14 · 16 · 20 · 24 px.
- Margen de contenido: PC `22px max(3vw,16px) 40px`; teléfono 14 px a los lados.
- Cabecera de pantalla: título + subtítulo gris + acciones a la derecha (en teléfono las acciones pasan abajo a todo el ancho).
- Rejillas: 2 columnas `1fr 360px` (detalle + resumen) en PC → 1 columna en teléfono. Formularios en 2–3 columnas que bajan a 1.
- Radios: chips/píldoras 999 · hoja 20 · tarjeta 18 · botón/campo 12 · menú 10 · botón pequeño 9 · casilla 6 · tabla Excel 8.
- Nada de desplazamiento horizontal en la página (solo dentro de tablas).

## 6. Elevación y profundidad

| Nivel | Uso | Sombra |
|---|---|---|
| 0 | Fondo | ninguna |
| 1 | Tarjeta | `0 1px 2px rgba(0,0,0,.04), 0 0 0 1px rgba(0,0,0,.05)` |
| 2 | Barras flotantes | vidrio `--nx-vidrio` + `backdrop-filter:saturate(180%) blur(20px)` + línea de 1 px |
| 3 | Menú emergente | `0 10px 30px rgba(0,0,0,.18)` |
| 4 | Hoja / ventana | `0 20px 60px rgba(0,0,0,.3)` |

En oscuro las tarjetas se separan por tono (`#1c1c1e` sobre `#000`) y un anillo de 1 px, no por sombra.

## 7. Movimiento

- Solo `transform` y `opacity`; 120–250 ms; `cubic-bezier(.2,.8,.2,1)` (entradas de hoja `.24s`, fondo `.18s`).
- Nunca desde `scale(0)`; empezar en `.95` con opacidad.
- Siempre `@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`.
- Las pantallas heredadas de V48 (Sistegua/FEL) van sin animaciones: no agregarlas.

## 8. Lo que sí y lo que no

**Sí**
- Variables `--nx-*`; un botón azul por zona; estados con palabra; montos con `tabular-nums`.
- Probar a **360, 412, 820 y 1100 px**, en claro y en oscuro.
- Valores por defecto inteligentes (empresa, sucursal, fecha de hoy) y formularios cortos.
- Objetivos táctiles de 44 px en teléfono.
- Mostrar la versión con «‹ NEXA vXXX».
- Pantallas que funcionan con pocos datos: cargar solo lo visible, sincronizar en segundo plano, nada de consultas repetidas.

**No**
- **Amarillo sobre blanco** y **morado sobre negro** (no se leen).
- Degradados morados, neón, sombras gigantes, vidrio en tarjetas, tres tarjetas iguales por todo.
- Emojis como íconos; MAYÚSCULAS espaciadas como adorno; más de una letra.
- Etiquetas píldora de color en Hotel.
- Controles nativos del sistema (listas, fechas, casillas) sin la hoja Apple fijo.
- Campos de menos de 16 px en teléfono.
- Cambiar la identidad o funciones aprobadas sin que Carlos lo pida (prototipo primero).
- Consultas a Supabase por cada toque, sondeos (polling) o guardados duplicados.

## 9. Responsive

| Ancho | Cambio |
|---|---|
| ≤ 1100 px | KPI 4 → 2 columnas; detalle + resumen pasan a una columna |
| ≤ 900 px o táctil | Campos a 16 px |
| ≤ 760 px | Sin menú lateral; barra superior de una fila + barra inferior fija; acciones a todo el ancho; formularios en 1 columna |
| ≤ 360 px | Comprobar que nada se corte (montos, nombres largos) |

Barras fijas siempre con `env(safe-area-inset-*)`; `viewport-fit=cover`; `<meta name="theme-color" content="#f5f5f7">`.

## 10. Modo oscuro e impresión

Obligatorio para toda app de `nexa/` (Estándar §9):

```html
<meta charset="utf-8"><script src="apple/tema.js?v=VERSION" data-oscuro="apple/oscuro-NOMBRE.css"></script>
```
- Claro / Oscuro / Automático (por omisión), guardado por dispositivo (`localStorage nexa_tema`); interruptor de apagado `nexa_tema_off=1`.
- La hoja oscura se genera: `bash pruebas/oscuro/generar_todo.sh`; comprobar con `bash pruebas/oscuro/verificar.sh` y `node pruebas/oscuro/contraste.cjs oscuro` (0 textos bajo 4.5:1).
- **Facturas, recibos, PDF e impresiones siempre en blanco**; zonas que deben verse claras en pantalla: clase `nx-claro`.
- `@media print`: ocultar menú, barras y botones.

## 11. Facturas y documentos impresos

- Contenido (impuestos, totales, frases) **tomado del XML certificado**; no agregar ni quitar nada que la SAT no tenga.
- Estilo por omisión «H · Corporativa» (carta) y ticket corporativo 80/58 mm; cada empresa puede elegir su formato en Ajustes › Formato de factura.
- Logo del emisor arriba; QR SAT; pie con datos del certificador y franja de Nexa (logo oficial + «¿Te gusta esta factura? Pide Nexa para tu negocio» + «Tel. 4226 5795»).
- CF sale «NIT: CF / CONSUMIDOR FINAL». Tickets solo negro; carta azul `#0071E3` con opción B/N.

## 12. Referencia rápida

```
Fondo #f5f5f7 · Tarjeta #fff · Texto #1d1d1f · Secundario #6e6e73 · Línea #d2d2d7/#e5e5ea
Acción #0071e3 (botón) · #0066cc (texto azul) · Verde #1f7a35 · Naranja #c93400 · Rojo #d70015
Oscuro: #000 / #1c1c1e / #2c2c2e · texto #f5f5f7 / #98989d · azul #5daeff · rojo #ff8179 · verde #30d158
Letra Inter Variable · 15 px cuerpo · 28 px título · campos 16 px en táctil
Radios 18 tarjeta · 12 botón/campo · 20 hoja · 999 píldora · Botón alto 44 px
Teléfono ≤ 760 px: barra superior de vidrio + barra inferior + safe-area
```

## 13. Instrucciones para agentes (prompts)

Al crear una app o pantalla nueva de NEXA:

1. Partir de `nexa/herreria.html` como plantilla (estructura `.app` → `.side` + `main`, `.mtop`, `.tabbar`, `.card`, `.btn`, `.field`, `.row`, `.kpis`, `.sheet`, `.toast`), cambiando solo lo propio del negocio.
2. En el `<head>`: `tema.js` con su hoja oscura, `@font-face` InterVariable, `theme-color #f5f5f7`; al final `apple/nexa-apple-fijo.css`; en la cabecera `<span data-nxv></span>` + `apple/nx-volver.js`.
3. Colores solo con `--nx-*` (o variables propias que apunten a ellos). Nada de hex sueltos en estilos en línea.
4. Diseñar primero el teléfono (360/412 px) y luego la PC (1100 px).
5. Historiales y cierres: tabla tipo Excel §4.9. Estados: punto + texto §4.6. Pantallas de caja, cocina, barra, parqueo o taller: modo compacto §4.12.
6. Antes de publicar: prototipo para Carlos, generar oscuro y contraste (§10), probar 4 anchos.

Ejemplos de pedido:
- «Haz la pantalla de Caja de NEXA Parqueos según DESIGN.md: lista de tickets abiertos como filas (placa, hora de entrada, tiempo, monto), botón principal “Cobrar” y barra inferior Entradas · Caja · ＋ · Abonados · Ajustes.»
- «Crea el Historial de Taller con la tabla tipo Excel de DESIGN.md §4.9: fecha, orden, cliente, vehículo, recibo/factura, total; totales fijos abajo; anuladas tachadas.»
- «Haz la pantalla de Cocina de Restaurantes en modo compacto (DESIGN.md §4.12): comandas en 2 columnas, notas en naranja, botón “Listo” por comanda.»
- «Revisa esta pantalla contra DESIGN.md §8 y dime qué rompe, en orden de impacto.»
