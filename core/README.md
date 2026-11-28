# NEXA CORE
Infraestructura común de NEXA: **identidad centralizada, empresas, usuarios con una o varias empresas, roles y permisos por empresa y módulo, planes y suscripciones, activación/aprovisionamiento de módulos, configuración, auditoría y eventos**. Cada módulo (NEXA, FEL, POS, Hotel, Colegios…) conserva su proyecto de Supabase, sus tablas y su lógica; CORE solo decide quién es la persona, a qué empresa pertenece, qué módulos tiene contratados y qué puede hacer en cada uno.
Reglas: `CLAUDE.md` y `docs/egress/ESTANDAR-DESARROLLO-NEXA.md` §8 (obligatorios). Estado: **desarrollo local, sin publicar**. Sede definitiva: el proyecto Supabase de NEXA principal (no se aplica en producción sin autorización).
- `docs/AUDITORIA-COMPATIBILIDAD.md` — qué existe hoy (NEXA v517, NEXA FEL), qué se reutiliza y qué decisiones faltan.
- `docs/ARQUITECTURA.md` — modelo de datos, contratos de API/eventos, seguridad, escalabilidad y cómo se agrega un módulo.
- `docs/FASE0.md` — fase 0 en «pa carlos» (condiciones, verificación, exposición de `api`).
- `docs/PASE-DE-MODULO.md` — contrato del pase (módulos remotos como FEL). `docs/INTEGRACION-NEXA-PA-CARLOS.md` — integración progresiva con NEXA principal.
- `supabase/migraciones/C00…C11` y `reversion.sql` — `core` (interno), `api` (personas), `core_sys` (módulos remotos), `core_rls` (RLS de módulos locales), pase, integración de Operaciones; idempotentes y reversibles.
- `supabase/functions/core-modulos/` — pasarela firmada (Edge Function, no desplegada). `sdk/` — SDK y módulo simulado. `plantilla-modulo/` — plantilla de módulo local.
- `manifiestos/*.json` — manifiestos de Operaciones (roles de fábrica de NEXA), FEL (remoto, bolsón), POS, Hotel y Colegios (locales).
- Pruebas: `pruebas/core/suite_core.sh` (PostgreSQL local + mutaciones). **No toca ningún proyecto real.**
