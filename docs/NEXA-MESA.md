# NEXA Mesa — punto de venta para restaurantes (fase 1)

Módulo local «restaurante» de NEXA CORE (mismo proyecto de Supabase, esquema propio `res`), igual que Hotel (`hot`). No toca Planes de Acción (`public`), Hotel, NEXA POS (`pos`) ni FEL. En NEXA aparece como el mosaico «Restaurantes» de Apps (v604).
Prototipo aprobado por Carlos el 4-dic-2026 («me parece, implementemoslo»): https://claude.ai/artifact/TVvsZB9rC1JYyF7PkcQsa9

## Qué incluye
| Pantalla | Quién la ve (rol) | Qué hace |
|---|---|---|
| Salón | administrador, encargado, mesero, cajero, lector | Mesas por zona y estado (libre, ocupada, pidió la cuenta, por limpiar), aviso de platos listos, para llevar |
| Comanda | administrador, encargado, mesero | Abrir mesa, productos con opciones (término, guarnición), asiento y nota; enviar parte la comanda sola: comida → Cocina, bebidas → Barra, «Directo» no pasa por pantallas |
| Cocina / Barra | cocina / bartender (y encargado) | Comandas con temporizador (cocina 10/15 min, barra 4/7 min, configurables), resumen «para preparar», tachar platos, Listo/Recuperar, agotados |
| Caja | cajero, encargado | Turno con fondo, cobro de una cuenta, partes iguales o por producto, propina sugerida voluntaria (10 % por omisión), efectivo con cambio, tarjeta, transferencia, mixto, NIT; cierre con arqueo |
| Carta | administrador | Carta, precios, estación, opciones, mesas, ajustes; «Cargar carta y mesas de ejemplo» |

Anular un plato ya enviado exige el permiso `comanda.anular` (encargado o administrador) y un motivo; queda quién lo anuló. Lo no enviado se quita sin más.

## Factura FEL (10-dic-2026)
- Al cobrar, la caja ofrece la factura: abre NEXA FEL producción (`https://nexa-fel.pages.dev/#/nueva?pre=…`, mismo contrato que Herrería, `web/js/precarga.js`) con NIT, nombre y productos ya llenos. La persona revisa y certifica en NEXA FEL: mismo motor, permisos y guardián del servidor; Mesa no certifica ni guarda credenciales.
- Las líneas son las del cobro; si el cobro fue por partes iguales sale una sola línea «Consumo de alimentos y bebidas» por el monto.
- La propina NO va en la factura por omisión; Carta → Ajustes permite incluirla como línea «Propina» (confirmar con el contador).
- Después se anota serie y número (`res.pago_fel`, solo `caja.cobrar`, una sola vez: registro permanente). «Cobros del turno» muestra cuáles faltan por facturar.
- La empresa debe estar habilitada en NEXA FEL producción (alta en Digifact) para certificar.

## Seguridad (en el servidor)
- RLS en las 8 tablas con `core_rls.empresas_con('restaurante', permiso)`; cocina solo ve sus comandas y líneas (`estacion = 'cocina'`), barra las suyas; cocina y barra no ven cuentas ni pagos.
- Disparadores (SECURITY INVOKER): el precio, el nombre y la estación de cada línea salen de la carta (el cliente no puede ponerlos); transiciones de estado según el permiso real; lo enviado no se edita ni se borra; una línea cobrada no se anula; una sola caja abierta por empresa.
- Funciones `res.abrir_cuenta`, `res.enviar`, `res.comanda_estado`, `res.cobrar`, `res.turno_cerrar`: todas SECURITY INVOKER; ninguna DEFINER; nada ejecutable por anon.

## Consumo de Supabase (regla de Carlos: sin picos de consultas)
- Sin sondeo: cocina, barra, salón y caja reciben los cambios por **Realtime** (un canal por sesión, una suscripción por tabla, filtrada por empresa; la RLS decide qué llega). Se publican solo `comandas, cuentas, lineas, mesas, productos` (no pagos, turnos ni config).
- Respaldo solo si Realtime cae: una resincronización incremental (`actualizado_en`) al volver y, mientras tanto, cada 30 s y nunca con la pestaña oculta.
- Tras cada acción se actualiza la pantalla localmente con lo confirmado por el servidor (sin recargar todo); después de cobrar solo se leen los pagos nuevos del turno (1 petición).
- Carga inicial acotada (cuentas abiertas, comandas de las últimas 14 h) y columnas explícitas (sin `select *`). Botones bloqueados mientras se guarda (sin guardados dobles).
- **Pendiente de medir en real** (no se puede en el banco local): mensajes de Realtime por día y egress de una jornada. Estimación: cada cambio de línea ≈ 0,4 KB por dispositivo suscrito.

## Pruebas (SIMULADO, banco local)
- `pruebas/restaurante/test_restaurante_base.sh`: 58 comprobaciones (RLS por rol y estación, precios, flujo completo, anulación, cobro por producto, partes iguales y mixto, cierre de turno, aislamiento, suspensión, módulo desactivado, anon).
- `pruebas/restaurante/test_restaurante_auto.sh`: el archivo automático EXACTO como `postgres` sin superusuario sobre la réplica de NEXA con CORE de producción; mutación (tabla sin RLS → se deshace todo), repetición idempotente sin pisar el catálogo, Realtime, matriz de Planes de Acción intacta, reversión que conserva datos y reinstalación.
- `pruebas/restaurante/test_restaurante_interfaz.sh`: `nexa/restaurante.html` real contra PostgreSQL local con CORE + R00 por un PostgREST mínimo (`interfaz/mini_postgrest.cjs`), 4 personas (administrador, cajero, mesero en celular, cocina): 18 comprobaciones. Aquí no hay Realtime: se prueba el respaldo.
- Modo demostración: `restaurante.html?demo` (solo en local o vista previa `*.pages.dev`); `&rol=mesero|cocina|bartender|cajero` para ver cada rol.

## Publicar (requiere autorización de Carlos) — en pasos
1. Merge a `main` de `supabase/auto/restaurante_r00_base.sql` → «Publicar Supabase» lo aplica (crea `res`, registra el módulo en el catálogo de CORE si no existe, publica las 5 tablas en Realtime). Verificar con «Consultar Supabase» → `restaurante_verificar.sql` (esperado: 8 tablas, 0 sin RLS, 0 definer, 0 anon, 5 en Realtime, 7 roles).
2. **Paso manual de Carlos (como con Hotel):** Supabase → Project Settings → Data API → Exposed schemas → agregar `res` → Save.
3. Publicar `nexa/` (v604: `restaurante.html` y mosaico «Restaurantes» en Apps).
4. Panel maestro (core.html): activar «NEXA Mesa» para la empresa del restaurante y dar acceso con los roles: Administrador, Encargado de turno, Mesero, Cocina, Bartender, Cajero, Lector.
5. El administrador entra a Mesa → Carta → «Cargar carta y mesas de ejemplo» (o su carta) y abre el turno en Caja.

Reversión: `restaurante/migraciones/R00_reversion.sql` (mueve las tablas a `res_respaldo_r00`, quita las funciones y Realtime; no borra datos). Para apagar el módulo a una empresa: «Desactivar» en el panel maestro (los datos se conservan).

## Pendiente (siguientes fases)
- Anotar serie y número automáticamente (hoy se copian de NEXA FEL). Confirmar con el contador cómo va la propina en la factura.
- Tiempos de servicio y «Marchar», PIN del encargado en el mismo dispositivo, reportes de ventas, propinas por mesero y tiempos.
- Recetas e inventario por insumo enlazando `res.productos.pos_producto_id` con `pos.productos` de NEXA POS.
- Para llevar a domicilio, reservaciones, pedido por QR.
