# NEXA FEL · Apple Signature V3 · vista previa aislada

Estado: **implementada en la rama `fel-apple-v3-vista-previa` (base 3c37db4 = 084906d + documentación); NO publicada en el TEST oficial ni en producción.** Referencia visual: `nexa-fusionado-v3.html`.

## Qué cambia (solo presentación)
- `fel/demo-facturacion/web/css/apple.css` (nuevo, se carga después de `demo.css`): tokens Apple Signature (azul #0071e3, fondo #f5f5f7, lateral #ededf0, tarjetas blancas, botones en píldora), menú lateral, cabecera, banda de simulación, botones, campos, pestañas, listas.
- **Panel:** 8 indicadores en una fila (≥1280 px; 2 columnas en teléfono), tarjetas bajas, gráfico de 150 px (120 px en teléfono).
- **Nueva factura:** control NIT/CUI/CF/Otro segmentado, tarjetas compactas, buscador de producto y escáner en una fila (escritorio), lista de resultados más alta; observaciones bajo demanda (ya existían); totales sin cambios de lógica.
- **Facturas emitidas:** buscador siempre visible + botón «Filtros» con conteo de filtros activos (`lista.js`: el `<details class="filtros-mas">` conserva su `<summary>`; el panel de filtros pasó a un `div` hermano que se abre/cierra con el evento `toggle`); tarjetas bajas en teléfono (≈ 185 px frente a ≈ 310 px); mismos datos y acciones.
- Fuente: `web/fonts/InterVariable.woff2` (Inter Variable latino, 48 KB, archivo propio, `font-display: swap`, sin precarga). Fuente nativa de Apple primero donde existe (`@supports (font:-apple-system-body)`: Safari iOS/macOS); en el resto, Inter. Nota: Chromium trata `-apple-system` como la fuente del sistema en cualquier plataforma, por eso Inter se antepone fuera de Apple (en Windows/Android/Linux).
- Se retiran Google Fonts (CSS, preconexiones y `font-src fonts.gstatic.com`): CSP más estricta (`style-src 'self'; font-src 'self'`) en `nube/pages/_headers` y `servidor.ts`. `_headers`: `/web/fonts/*` con `Cache-Control: public, max-age=31536000, immutable`. Cloudflare comprime con Brotli los tipos de texto; el WOFF2 ya viene comprimido.
- `navegador/build.mjs`: copia `web/fonts` a la demostración en el navegador (vista previa).
- Sin cambios en: motor fiscal, Digifact, certificación, idempotencia, autenticación, RLS, permisos, migraciones (hasta M-Z15), NEXA original, datos ni caché de datos. No se añadieron animaciones ni dependencias.

## Pruebas (local, banco existente)
e2e, e2e_movil, e2e_rediseno, e2e_practico, e2e_tipos, e2e_vistas, e2e_receptor: OK (sin desbordes 320–1440 px, objetivos táctiles ≥ 40 px). `nube/construir_pagina_test.ts`: OK (controles de secretos y CSP). `medir_navegacion` (red lenta emulada, PGlite local): carga inicial 3129 → 3119 ms; +1 solicitud (apple.css, 11 KB) y la fuente (48 KB) se descarga después del primer pintado; navegación y Panel/Nueva/Clientes sin cambios.
Hallazgo previo, NO causado por V3: `navegador/pruebas/e2e_navegador.cjs` falla igual en 3c37db4 («rótulo SIMULADO visible»: la banda ahora dice «TEST · SIN VALOR FISCAL»).

## «Apple fijo»: mismo aspecto en todos los equipos (2026-12-02, aprobado por Carlos)
Propuesta y prototipo antes/después: artifact «Nexa Apple fijo». Solo presentación.
- `web/css/nexa-apple-fijo.css` (nuevo, hoja compartida para FEL, Hotel y siguientes productos; se carga al final): Inter Variable en todos los equipos, `color-scheme: light`, controles con dibujo propio (select con flecha, fecha, número sin flechas, búsqueda, casillas y opciones, barras de desplazamiento finas), selección de texto, sin resaltado de toque, campos de 16 px en pantallas táctiles (iOS ya no hace zoom al escribir).
- `apple.css`: se retira la letra nativa de Apple (`@supports (font:-apple-system-body)`) y el modo oscuro (la referencia V48 es solo clara); se fijan en claro las variables que `fel.css`/`demo.css` cambiaban en oscuro; cabecera de vidrio (blur 20 px, saturación 180 %, como apple.com); barra inferior del teléfono flotante de vidrio (como iOS 26/27), mismos botones y orden.
- Motivo de Inter también en iPhone/Mac: la licencia de SF Pro no permite servirla a Windows/Android, y solo una letra común da el mismo aspecto.
- Pruebas: e2e, e2e_movil, e2e_rediseno, e2e_practico, e2e_tipos, e2e_vistas, e2e_receptor OK; prueba de navegador (dist-navegador) 46 en verde. Barra inferior de 58 px (la prueba exige 56–60).
- Verificado (Chromium, teléfono en modo oscuro): 9 pantallas × 320/360/375/390/412/1440 px sin desplazamiento horizontal, fondo claro, Inter cargada, campos ≥ 16 px en móvil. No se puede igualar al 100 % el suavizado de letra de Windows (ClearType).

## Pendiente
Aprobación visual del usuario → sustituir la interfaz oficial de TEST (solo entonces) → medir en la arquitectura real (autenticación, consultas remotas). Caché de datos de sesión, reducción adicional del DOM y acotar recálculos de estilos quedan para esa fase sobre medidas reales (la lista ya construye una sola disposición: la adaptación a teléfono es CSS sobre el mismo DOM).
