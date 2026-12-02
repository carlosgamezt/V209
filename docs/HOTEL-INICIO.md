# NEXA Hotel · punto de partida sobre NEXA CORE
Hotel es un módulo **local** de CORE: mismo proyecto de Supabase, esquema propio `hot`, identidad y permisos de CORE (no hay usuarios, empresas ni roles propios). Ya está listo y probado (`pruebas/hotel/test_hotel_base.sh`, 15 comprobaciones):
- `hotel/manifiesto.json`: permisos (`reservas.ver/gestionar`, `habitaciones.gestionar`, `checkin.operar`, `limpieza.operar`) y roles de fábrica (administrador, recepción, limpieza, lector); `hospedaje: local`, `esquema: hot`, `provisionador: hot.provisionar_empresa`.
- `hotel/migraciones/H00_esquema_base.sql`: `hot.config` y `hot.habitaciones` con RLS por empresa y permiso (`core_rls`), permisos explícitos, disparadores que limitan a recepción/limpieza a cambiar solo el estado, aprovisionamiento idempotente.
- Activación: el administrador maestro registra el manifiesto y activa el módulo para la empresa desde el panel (Módulos → Registrar; Empresa → Activar módulo). CORE ejecuta `hot.provisionar_empresa(empresa)` al instante.

## Reglas para construir Hotel (sin duplicar CORE y sin repetir el problema de consumo)
1. Toda tabla: `empresa_id` + índice `(empresa_id, actualizado_en desc)`; políticas con `empresa_id = any ((select core_rls.empresas_con('hotel','<permiso>'))::uuid[])` (una evaluación por consulta).
2. Permisos explícitos con `grant`/`revoke` (la exposición automática de public está desactivada y Hotel vive en `hot`). Exponer `hot` en la Data API solo cuando el cliente lo necesite.
3. Lecturas ligeras: columnas necesarias, paginación por clave, agregados (ocupación, ingresos) en funciones/vistas de PostgreSQL; nada de `select *` ni Base64 en filas listadas (fotos de habitaciones o documentos: carga directa a almacenamiento con credenciales temporales, solo la referencia en la fila).
4. Sincronización incremental por `actualizado_en`; Realtime solo para estados operativos (habitaciones, limpieza) y por empresa.
5. Cada migración: aditiva, idempotente, con reversión probada y prueba en `pruebas/hotel/`; archivos de producción por el flujo `supabase/auto` con verificación interna.
6. Hecho en banco local: H01 (estructura física) y H02 (huéspedes y reservas sin dobles reservas), pruebas en `pruebas/hotel/test_hotel_h01_h02.sh`; interfaz `nexa/hotel.html` conectada para Habitaciones y Gestión. Siguiente: reservas reales en la interfaz, H03 estadías y H04 caja.
