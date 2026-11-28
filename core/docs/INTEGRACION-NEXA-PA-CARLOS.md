# NEXA CORE · integración progresiva con NEXA principal («pa carlos»)
Decisión 1: CORE vive en el proyecto Supabase de NEXA principal, con separación lógica (esquemas `core`, `api`, `core_sys`, `core_rls`; módulos con esquema propio). **Nada de esto se ha aplicado en producción**; este es el procedimiento ya ensayado en local (`pruebas/core/test_integracion_nexa.sh`: réplica de NEXA con sus 8 políticas RLS reales).

## Fases (cada una reversible; ninguna toca `pa_docs`/`pa_profiles`)
| Fase | Qué se hace | Qué se demostró en local | Autorización |
|---|---|---|---|
| 0 | Aplicar `C00…C11` mediante `supabase/auto/core_fase0.sql` (esquemas nuevos + perfiles CORE de las personas existentes; ver `FASE0.md`) | El esquema `public` queda **idéntico** (tablas, columnas, políticas, funciones, permisos, triggers, filas y versiones de fila); matriz de escritura RLS 144/144 sin diferencias | **Requerida** (publicar SQL a producción) |
| 1 | `api.pla_integrar_operaciones(false)` (ensayo) | Solo informa: perfiles, integrables, roles propios sin mapeo, huérfanos | Lectura |
| 2 | `api.pla_integrar_operaciones(true, nombre, propietario)` + `api.pla_sincronizar_operaciones()` | Espejo de identidad en CORE (empresa, membresías con `origen='operaciones'`, rol y alcance); NEXA idéntico; RLS de NEXA decide igual | **Requerida** |
| 3 | CORE como fuente de verdad de identidad (NEXA lee de CORE) | **No implementada**: requiere diseño con el cliente y autorización | Futura |
| Reversión | `api.pla_revertir_operaciones()`; en último caso `reversion.sql` | NEXA queda exactamente como estaba | — |

## Requisitos previos en el proyecto
1. **Exponer el esquema `api` en la Data API** (Settings → API → Exposed schemas) y **no** exponer `core`, `core_sys`, `core_rls`. Los módulos locales exponen su propio esquema si lo necesitan.
2. Crear el primer administrador de plataforma (una vez, por SQL del propietario, con su `auth.users.id` real): `insert into core.plataforma_admins (user_id, nivel) values ('<uuid>', 'maestro');` y activar su verificación en dos pasos (las operaciones de plataforma exigen aal2).
3. Registrar el módulo con su manifiesto: `select api.pla_modulo_registrar('<contenido de core/manifiestos/operaciones.json>'::jsonb)`.
4. Ensayo con los perfiles reales (solo lectura): `select api.pla_integrar_operaciones(false)`. Los roles propios de NEXA (`cfg.roles`) **no** se mapean automáticamente (sus permisos viven en `pa_docs`): se informan en `roles_sin_mapeo` y se omiten hasta decidir su traducción.

## Cuidado con
- Al aplicar `C00…C11` a producción las **funciones y tablas nuevas no tienen efecto sobre NEXA** (probado), pero es una migración: seguir el flujo `supabase/auto` con auto-verificación y reversión, y comprobar con «Consultar Supabase (solo lectura)».
- Los trabajos programados de NEXA (`pg_cron`, `recordatorios-de-nexa`) no se tocan.
- Egress: CORE no agrega lecturas a NEXA; el contexto (`api.mi_contexto`) es una llamada por sesión.
