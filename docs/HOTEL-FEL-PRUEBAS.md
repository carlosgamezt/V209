# NEXA Hotel · factura electrónica de PRUEBAS (Digifact TEST)

Pedido de Carlos (3-dic-2026): usar en Hotel la misma API de Digifact que ya usa NEXA FEL, en pruebas, para obtener certificaciones reales de TEST con la empresa «Hotel Del Río PR».

## Qué es
- **Motor:** el de NEXA FEL **sin cambios** (`supabase/functions/hotel-fel/_fel/`, copia literal de `fel/proveedores/src` en la rama `fel-finalizacion-20261129`, commit `3c37db4`; `SHA256SUMS` lo vigila). Conserva todas sus garantías: preparar antes de enviar, huella del emisor aprobada, chequeo previo en el reporte de Digifact, **un solo envío por documento**, resultado incierto ⇒ «desconocida» y se **concilia** por la referencia (nunca se reenvía), XML/PDF reales validados.
- **Lo propio de Hotel:** `almacen.ts` (tablas `hot.fel_*`), `entorno.ts` (canal de TEST por secretos), `handler.ts` (acciones `estado`, `nit`, `preparar`, `certificar`, `conciliar`, `descargar`).
- **Base (H09):** `hot.fel_documentos` (una por reserva), `hot.fel_operaciones`, `hot.fel_artefactos`, `hot.fel_bitacora`; solo ambiente `test` (CHECK); transiciones y lo certificado inmutables por disparador; nada se borra. Lectura por RLS (`caja.ver`, `caja.cobrar`, `reservas.ver`); escribe solo la función. `hot.fel_contexto(reserva)` (SECURITY INVOKER) decide con la sesión de la persona qué se factura: hospedaje + consumos vigentes = cargos de `hot.cuenta`.
- **Quién emite:** quien tiene `caja.cobrar` (administrador, gerente, recepción con caja, cajero). Recepción y auditor solo ven.
- **Pantalla:** botón «Factura» en la estadía (en casa) y en la reserva con salida. NIT → «Buscar nombre en SAT», o Consumidor final, o DPI; correo opcional (Digifact envía la factura); «Revisar factura» → «Certificar en pruebas» → serie, número, autorización, PDF y XML. Etiqueta visible «PRUEBAS · Digifact TEST · sin valor fiscal». `window.hotFacturar(reserva,{receptor,correo})` para el cobro del check-in (otro hilo).

## Límites conocidos
- Emisor = el NIT de pruebas de Digifact que ya usa FEL (los datos del emisor salen de `FEL_DIGIFACT_TEST_EMISOR`), no el nombre de Hotel Del Río.
- Hospedaje: IVA 12 % y TURISMO HOSPEDAJE 10 % incluidos en el precio (v731; porcentaje en Gestión → Configuración). Consumos: solo IVA. NEXA FEL (la app aparte) todavía no certifica turismo.
- Las credenciales de TEST se comparten con FEL (excepción a «no compartir claves entre proyectos», aceptada solo para pruebas; producción irá por NEXA FEL).
- Los secretos de funciones de Supabase son de todo el proyecto (cualquier función de CORE podría leerlos).

## Activar (con autorización de Carlos)
1. Publicar en `main` (en pasos): `supabase/auto/hotel_h09_fel_pruebas.sql` + función `hotel-fel` → verificar → `nexa/hotel.html`.
2. Activar sin escribir claves: GitHub → Actions → «Hotel · activar o apagar la factura de pruebas» → Run workflow (modo `activar`, empresa `Hotel Del Río PR`, confirmar `HOTEL-PRUEBAS`). Copia las credenciales de Digifact TEST del entorno `demo-privada` (las de FEL) a la función. Si el entorno no permite `main`, en GitHub → Settings → Environments → demo-privada → agregar `main` a las ramas permitidas.
3. Apagar: el mismo flujo con modo `apagar` (inmediato, no borra nada).

## Pruebas (locales; nunca tocan Digifact real ni producción)
`pruebas/hotel/suite_hotel_fel.sh`: motor sin cambios, archivo auto generado, H01–H05 (122), H09 (29), auto sobre réplica de producción (19), función de punta a punta con PostgreSQL real y Digifact simulado (8 pruebas: permisos, un envío, repetir no reenvía, cuenta cambiada, respuesta perdida → conciliación, sin fugas de la contraseña), interfaz en celular y PC (19) y las 4 pantallas de Hotel existentes.
