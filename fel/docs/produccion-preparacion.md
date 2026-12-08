# NEXA FEL · preparación de producción (sin habilitar nada real)

Estado: **todo lo fiscal y de pagos permanece bloqueado**. Este documento dice qué está listo, qué se enciende y con qué candados.

## 1. Piezas y dónde viven
| Pieza | Producción prevista | Estado |
|---|---|---|
| Base de datos + RLS + funciones | Supabase (Postgres). Las migraciones de `fel/supabase/migrations` se aplican tal cual | lista, probada en CI contra Supabase local real |
| API (`fel-api`) | Supabase Edge Function (Deno) | lista, con pruebas de integración |
| Interfaz | Cloudflare Pages (estáticos) + Auth de Supabase (MFA para el maestro) | la demostración usa un servidor propio y cuentas ficticias; **no** es la interfaz de producción |
| Certificador | `EmissionProvider` → `DigifactProvider` (adaptador) | **solo simulador**; contrato HTTP real pendiente de documentación oficial |
| Pagos | pasarela a elegir | **no existe**; el único medio es `simulado` |

## 2. Candados que deben seguir cerrados hasta autorización expresa
1. `proveedores_emision`: Digifact solo habilitado en ambiente `simulado` (restricción de tabla). Abrir `pruebas` o `produccion` exige una migración nueva y autorización.
2. `empresas.emision_real_habilitada = false` (interruptor por empresa, auditado) y el interruptor de plataforma de emisión real.
3. Cuentas del bolsón de `produccion`: tres cerrojos independientes (proveedor habilitado, ambiente permitido, interruptor).
4. `pagos.medio = 'simulado'` (restricción de tabla). Una pasarela real requiere migración y revisión de seguridad.
5. Los artefactos y autorizaciones simulados llevan el prefijo `SIM-`; la base rechaza mezclarlos con ambientes reales.

## 3. Secretos (solo del lado del servidor; nunca en el navegador ni en el repositorio)
Nombres previstos (sin valores): `DIGIFACT_USUARIO`, `DIGIFACT_CLAVE`, `DIGIFACT_URL_BASE` (Edge Function secrets de Supabase), `SUPABASE_SERVICE_ROLE_KEY` (solo Edge Function). El código del adaptador recibe las credenciales por inyección y no las escribe en logs ni respuestas (hay prueba de que el cuerpo de certificación no las contiene).

## 4. Lista antes de producción (riesgos reales)
1. **Fiscal:** IVA, redondeo, plazos de anulación y reglas por régimen siguen sin fuente oficial verificada (V1–V12): hoy la factura calcula base imponible, **no impuestos ni total**.
2. **Certificador:** sin documentación ni acceso a TEST, el adaptador real no existe; el riesgo es que el contrato real difiera del hipotético (autenticación, idempotencia, respuestas, errores, consumos).
3. **Autenticación:** la demostración usa contraseñas ficticias y TOTP de juguete; producción debe usar Supabase Auth con MFA obligatoria (aal2) para el maestro y políticas de recuperación.
4. **Bolsón y conciliación:** las reglas de consumo por evento son hipótesis conservadoras (todo evento desconocido consume); deben confirmarse con el proveedor.
5. **Pagos:** inexistentes; sin pasarela no hay cobro automático ni conciliación bancaria.
6. **Operación:** respaldo/restauración, monitoreo, límites de tasa, retención de PDF/XML, política de privacidad y términos, y un entorno de staging separado.
7. **Pruebas pendientes:** navegadores reales (WebKit/Firefox, teléfono físico), carga, pruebas de penetración.

8. **REQUISITO OBLIGATORIO PREVIO A PRODUCCIÓN — proveedor y ambiente reales por operación.** Hoy `digifact_operaciones` no guarda el ambiente: el cliente de Digifact solo opera en TEST (producción bloqueada en `digifact_gt.ts`), por eso el listado (M-Z12/M-Z13) rotula toda operación certificada como «Digifact · test». Antes de habilitar producción cada operación de certificación debe almacenar EXPLÍCITAMENTE su proveedor y su ambiente real (columnas con restricción de valores, escritas por el motor al preparar la operación y nunca deducidas de la autorización ni de la configuración vigente), las operaciones históricas deben quedar rotuladas como TEST, `public.fel__canal_digifact` debe leer ese valor y la prueba del listado debe fallar si una operación no lo trae. Sin esto no se habilita producción. **Estado:** la migración M-Z14 ya preparó el registro persistente (columnas `proveedor`/`ambiente` en `digifact_operaciones`, valores válidos, inmutables, relleno histórico solo con evidencia de auditoría y el listado leyendo el ambiente registrado). **Falta, y bloquea producción:** que el motor escriba ambos valores al preparar cada operación (con la escritura concedida a su rol), exigirlos (NOT NULL tras validar) y que la prueba falle si una operación no los trae. El motor no se ha tocado: cambio bajo autorización expresa.

## 5. Cambiar de certificador sin reconstruir
Un certificador nuevo implementa `EmissionProvider` (+ `ProveedorAnulacion` si anula) y se registra con un `id` en `proveedores_emision`; el orquestador, la cobertura (bolsón + monedero), la conciliación de estados desconocidos y la interfaz no cambian. `ProveedorEnrutado` ya concilia cada operación con SU proveedor.

## 6. Estado al 7-dic-2026 (publicado en FEL TEST, commit 9a71d6d)

- Probado de verdad en Digifact TEST: FACT, NCRE, RECI, anulación, correo al emitir, WhatsApp. El reenvío de correo después de emitir NO lo permite Digifact (cerrado; se usa Compartir o WhatsApp).
- Nuevo hoy: NDEB certificable en TEST (M-Z21, paso 55 de la cadena); plazo de anulación con asuetos de Guatemala (`proveedores/src/feriados_gt.ts`); PDF de NEXA con impuestos, total, frases (texto del catálogo SAT 0.6.0) y QR del verificador de la SAT leídos del XML certificado (`proveedores/src/xml_certificado.ts`, `demo-facturacion/src/qr.ts`).
- QR: URL `felpub.c.sat.gob.gt/verificador-web/publico/vistas/verificacionDte.jsf?tipo=autorizacion&numero=&emisor=&receptor=&monto=`; formato de parámetros tomado de la práctica habitual de los certificadores (no se pudo abrir el portal desde la nube): confirmarlo escaneando la primera factura REAL.
- FCAM: falta pantalla de abonos (prototipo primero). FPEQ y FESP: solo cuando un cliente los necesite.
- Plan completo para producción (Claude Doc «NEXA FEL · Paso a producción»). Pendiente de Carlos: contrato y credenciales de Digifact, base de producción (proyecto propio ≈ +10 USD/mes o dentro de CORE), verificación de Meta, pruebas de impresión y teléfono.
- Siguiente tarea exacta: candado de producción por empresa en `digifact_gt.ts` + flujo de publicación a producción con entorno protegido; luego prototipo FCAM.

## 7. Estado al 8-dic-2026 (primera factura real: Damián, pequeño contribuyente)

- Digifact confirmó (técnico de integraciones): la API de producción es `https://nucgt.digifact.com/gt.com.apinuc/api/` (la que ya tiene `URL_BASE.produccion`), mismos servicios que TEST. Usuario de API POR EMPRESA, lo crea Carlos en el portal; se carga solo como secreto. Piden una muestra de la primera factura real.
- FPEQ (factura de pequeño contribuyente) en pruebas y publicada en TEST (M-Z22, paso 57): sin `Taxes` ni `TotalTaxes`, frase 3/1, solo emisor PEQ (SAT FEL_RCP317). No se puede certificar con el usuario TEST actual (GEN): se pidió a Digifact un usuario TEST PEQ y confirmar el DocType FPEQ.
- Candado de producción (publicado en TEST, no abre nada): `crearDigifactGt` exige `produccion: PRODUCCION_AUTORIZADA`; `digifact_entorno.ts` tiene variables propias de producción (`FEL_DIGIFACT_PRODUCCION`, `FEL_DIGIFACT_PROD_*`, `DIGIFACT_PROD_*`), TEST y producción juntos = ninguno, producción exige almacén persistente; M-Z23 (paso 58) exige `empresas.emision_real_habilitada` (plataforma, `fel_admin_emision`) y tipo `certificacion_habilitada` para cada operación de producción.
- Base de producción DENTRO de CORE (ratificado por Carlos): `tools/esquema_core.py` transforma public/api → fel/fel_api; `tools/cadena-core.sh` = cadena completa transformada OK (108 pruebas); `tools/convivencia-core.sh` = CORE + FEL en una base: CORE 331 comprobaciones y superficie OK, 0 objetos de FEL en public.
- Aviso operativo: la primera fase `arranque` tras `desplegar` suele fallar en el inicio de sesión del emisor de prueba; la segunda pasa (arranque en frío).
- Siguiente tarea exacta: servidor de FEL para CORE (mismo transformador sobre el código: Data API con perfil `fel_api`, SQL `fel.`; `search_path` de nexa_app/nexa_sys), correr la suite de la API contra la base transformada; luego flujo de publicación protegido hacia el proyecto de CORE (sin la fase `auth`: el Auth es compartido) y pedir autorización para aplicarlo.

## 8. Producción dentro de CORE — estado REAL al 8-dic-2026 (tarde)
- Flujo: `.github/workflows/fel-produccion.yml` (entorno `fel-produccion`) → `tools/produccion-core.sh <fase>`. Fases que escriben piden `confirmar=PRODUCCION-NEXA-CORE`.
- **migraciones** (hecho): 58/58 pasos por la API de gestión (`tools/psql_gestion.py`, reintenta 429/5xx). Esquemas `fel` (95 tablas) y `fel_api` (144 funciones); nada en `public`. En producción el registro de cada paso va en la misma llamada; un paso completo sin registro se adopta con `tools/adopcion/<id>.sql` (M-F, tras un 429).
- **empresa** (hecho, Damián): `produccion/empresa.sql` idempotente, una transacción, a nombre del maestro de CORE: maestro de FEL (exige TOTP verificado), régimen `pequeno_contribuyente` v2 con reglas completas y verificado (la v1 semilla no se podía verificar), empresa habilitada, propietario, establecimiento 1, FPEQ predeterminada, `emision_real_disponible = true`, `fel_admin_emision`. FACT sigue visible (no es de habilitación explícita); si se usara, la SAT la rechaza para un PEQ.
- **Rótulos de producción** (código): `/api/digifact/estado` informa `ambiente: PRODUCCION`; la cabecera quita la banda de prueba, la tarjeta de emitido dice «Certificado · SAT», el panel de Digifact lo dice; el PDF usa el modo `oficial` con el contenido del XML certificado y el certificador (nombre, NIT, fecha). TEST no cambia. Prueba: `tests/pdf_oficial_test.ts`.
- **Pendiente**: token `FEL_PROD_ACCESS_TOKEN` (alcance solo CORE). Con él: `datos-api` (agrega `fel_api` a la Data API sin quitar ninguno) → `desplegar` (secretos, nexa-api/nexa-sys desde la copia, página `nexa-fel` y `validar`). Luego Carlos entra con su cuenta de CORE + TOTP y emite la FPEQ de Q1.00 a CF; enviar la muestra a Digifact.
- Ensayo local completo: `CORE_RAIZ=<checkout de V209 main> bash tools/ensayo-produccion-core.sh` (cadena, idempotencia, adopción, fase empresa dos veces, pruebas de CORE con FEL cargada).
- Conocido: `tools/test-demo-pg.sh tests/certificar_desde_app_test.ts` ya fallaba antes de estos cambios (la base de prueba no tiene la columna `proveedor` de M-Z14).

### 8.1 «Sesión no válida» al entrar (8-dic-2026, corregido con M-Z25)
- Síntoma: tras iniciar sesión, la página solo mostraba «Sesión no válida». Los registros (fase `registros`) mostraron `/api/estado`, `/api/arranque` y `/api/documentos` con 403, y por dentro `POST /rest/v1/rpc/estado_basico|estado_catalogos|documentos_listar` con 403 de la Data API.
- Causa: el esquema `fel` es nuevo en CORE y no tenía USAGE para `authenticated` (en un proyecto propio `public` ya lo trae). Las funciones `fel_api.*` son SECURITY INVOKER y leen `fel.*`, así que fallaban con «permission denied for schema fel». `puerto_datos.ts` traduce un 403 sin prefijo `FEL_` a «Sesión no válida». Las pruebas locales no lo detectaron porque `tools/shim_supabase.sql` concedía ese USAGE.
- Corrección: M-Z25 (paso 60) `grant usage on schema fel to authenticated` (no a anon ni a PUBLIC; los objetos siguen con privilegios explícitos y RLS). `servidor-core.sh` y `cadena-core.sh` lo conceden ya en la base. Cadena CORE y TEST: 112 pruebas OK.
