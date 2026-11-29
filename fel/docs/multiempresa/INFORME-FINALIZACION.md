# NEXA FEL · informe de finalización local (29-nov-2026)

Rama `fel-finalizacion-20261129` (desde `fel-proveedores-diseno`, referencia histórica `53857a9` + `bac4f24`, que queda intacta y recuperable). Todo local y simulado: sin producción, sin `nexa-demo`, sin CORE ni Operaciones, sin Resend, sin certificación real, sin costos, sin migraciones aplicadas en proyectos reales. Cada capacidad nueva está APAGADA por defecto.

## 1. Qué se terminó (y dónde)
| Frente | Estado | Documento / pruebas |
|---|---|---|
| CI roto (paginación) | Corregido: había una carrera en la prueba (esperaba `h1`, que existe en la pantalla de acceso) y la CSP bloqueaba `waitForFunction`. Además el CI **no ejecutaba** la mayoría de las pruebas Deno de la aplicación: ahora corre `deno test -A tests/` y comprueba los tipos de `nube/sistema.ts` | `.github/workflows/fel-tests.yml` |
| W5 delegación a `nexa-sys` | Implementada: la función de usuarios envía el JWT de la persona; `nexa-sys` lo verifica, toma la empresa de la base y ejecuta `fel_sys_*`. 10 pruebas, 3 mutaciones detectadas (+1 equivalente) | `src/delegacion_*.ts`, `tests/delegacion_sistema_test.ts` |
| W6 login por Supabase Auth + MFA | Implementado (BFF, cookies HttpOnly, rotación de refresh, revocación inmediata) y M-W de retiro del login de demostración con reversión. 12 pruebas + navegador; 12/12 mutaciones | `W6-LOGIN-SUPABASE-AUTH.md` |
| Integración con CORE | FEL como módulo remoto `fel`: pase de un solo uso, mapeo cerrado de permisos, aprovisionamiento idempotente del bolsón simulado, revocación. 15 pruebas, 7 mutaciones | `INTEGRACION-CORE.md`, `M-CORE_*.sql` |
| Anulación Digifact TEST | De punta a punta contra Digifact simulado (write-ahead, desconocido sin reintento, conciliación, integridad). 259 pruebas de proveedores, 10/10 mutaciones; paso `anular-test` preparado | `docs/anulacion-digifact-test.md`, `docs/migracion-32/` |
| Correo (causa y corrección) | La restricción era de NEXA FEL (listas cerradas por entorno), no de Digifact. Regla única TEST/producción, destinatarios de prueba administrables, proveedor por empresa con exclusión mutua, estados de envío, webhook firmado, procedimiento DNS | `CORREO-DESTINATARIOS-TEST-Y-PRODUCCION.md`, `CORREO-PROVEEDORES-EVALUACION.md`, `M-X_*.sql` |
| Lector de códigos de barras HID | Implementado (ráfagas, campo dedicado, una consulta ligera por escaneo) | `web/js/lector_barras.js`, `e2e_lector_barras.cjs` |

## 2. Resultados (suite integral sobre el árbol combinado)
SIMULADO/LOCAL, no hospedado: tipos `deno check` 0 errores · Deno de la aplicación **213 pasan, 0 fallan** (10 omitidas por diseño) · proveedores **259** · e2e de navegador **23 de 23** (PC y móvil) · SQL en PostgreSQL local: multiempresa, rol-app, carga, respaldo, rotación, retiro del login de demostración, destinatarios de correo: todos OK. HOSPEDADO (`nexa-fel-test`) y Digifact TEST real: **no ejecutados**.

## 3. Requiere al propietario / `nexa-fel-test` (nada de esto se hizo)
1. Crear `nexa-fel-test` y el entorno `ensayo-1e` (ver `SECUENCIA-Y-LISTAS-NEXA-FEL-TEST.md`); ejecutar W0, W5, W6 y 1E, y aplicar M-CORE, M-W0/M-W, M-X y la migración 32 en ese orden (M-CORE depende de las tablas que M-W retira: adaptarla antes).
2. Aprobar en `demo-privada` las pruebas reales de Digifact TEST pendientes (`anular-test` y sus consultas).
3. Correo comercial: cuenta de Resend, subdominio remitente verificado (SPF, DKIM, DMARC, MX de retorno), API key y secreto del webhook; revisar sin pegar valores las variables de destinatarios del despliegue (causa probable de «solo llega a mi correo»).
4. Decisiones: logotipo por empresa (no hay almacén de logotipos), coordinación con Digifact del correo/logotipo, plazo SAT de anulación.

## 4. Riesgos abiertos
R1/R2/R3 siguen sin declararse cerrados globalmente hasta la verificación hospedada. `fel_auditar` dentro de una petición falla cerrado con Supabase Auth (arrastrado de W5). Alta de TOTP, cambio/recuperación de contraseña e invitaciones no están en el BFF. Cuota de Supabase no medida.

## 5. Despliegue y reversión
Nada se despliega automáticamente. Orden de activación: ver cada documento y la secuencia de `nexa-fel-test`. Reversión: cada propuesta SQL trae su `reversion-*.sql` probado; los interruptores (`FEL_CORE`, `FEL_AUTH`, `FEL_SYS_FISCAL`/`FEL_SISTEMA_URL`, `FEL_DIGIFACT_ANULACION`, proveedor de correo por empresa) se apagan quitando la variable; el candidato estable anterior es `53857a9`.


---
## Actualización final (29-nov-2026, commit `ea8c6e1`, CI de GitHub en verde)
Segunda ronda local, sin intervención del propietario: auth completa (TOTP, cambio/recuperación de contraseña, invitaciones, `fel_auditar` con JWT: `W6B-CUENTAS-SUPABASE-AUTH.md`), logotipo y correo personalizado con proveedores simulados (`CORREO-LOGOTIPO-Y-PERSONALIZACION.md`), normativa SAT de anulaciones con validación de plazo (`docs/anulacion-normativa-sat.md`), CORE↔W6 con sesión efímera de Auth (`INTEGRACION-CORE.md`), cadena única de migraciones (`CADENA-DE-MIGRACIONES.md`) y procedimiento hospedado automatizado (`PROCEDIMIENTO-HOSPEDADO-CONSOLIDADO.md`, flujo `fel-hospedado.yml`).
Verificación: local — tipos 0 errores, Deno 271, proveedores 287, e2e 26/26, cadena de 35 pasos y 54 pruebas con reversión; CI de GitHub (PostgreSQL 17, Chromium del CI, Windows): todos los jobs en verde, incluidos los pasos nuevos (e2e adicionales y job de propuestas SQL, que antes no se ejecutaban). Fallos de CI hallados y corregidos: carga de CSP en los predicados de Playwright, carreras de las propias pruebas (login, reloj), orden de evaluación del planificador en PG17 para funciones SECURITY INVOKER y falta de Deno en el job SQL.
No ejecutado (requiere `nexa-fel-test`/autorizaciones): todo lo hospedado, Digifact TEST real, Resend/DNS, CORE real.

---
## Preparación de la prueba REAL con Digifact TEST (29-nov-2026, local/simulado; NO ejecutada en ningún proyecto)
Estado: **ninguna ejecución hospedada, ningún correo real desde la aplicación**. Preparado para `nexa-fel-test` (aún no creado): `fel-hospedado.yml` con `digifact`, `digifact_correo`, `con_pagina` y `cuenta_correo` (todo apagado por defecto), fases `digifact`, `pagina` y `cuenta`, `retirar` ampliado, y la lista manual única en `PROCEDIMIENTO-HOSPEDADO-CONSOLIDADO.md` §00. Defecto real corregido: la función hospedada `nexa-api` solo descontaba el prefijo `nexa-demo` de la ruta (habría respondido 404 a todo). Detalle y límites: `PROCEDIMIENTO-HOSPEDADO-CONSOLIDADO.md` §00 y `CORREO-DESTINATARIOS-TEST-Y-PRODUCCION.md` §10.1.
