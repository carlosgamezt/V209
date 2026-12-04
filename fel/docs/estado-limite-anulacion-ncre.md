# Estado de NEXA FEL: límite mensual, anulación y NCRE en TEST (3/12/2026)

Probado en LOCAL y, desde el 3/12/2026 21:20 UTC, **aplicado en `nexa-fel-test`** con la autorización de Carlos. Las corridas de fel-hospedado fueron: migraciones 47203502239 (M-Z16 aplicada; mig31 y mig32 ya estaban), desplegar 47203728442 (anulación `test` encendida), pagina 47203978105 (página publicada; la comprobación final dio 503 por el arranque en frío) y arranque 47204844976 (todo en verde con sesión real). CORE (C20 y el panel) sigue sin publicar en producción.

## Decisiones de Carlos (3/12/2026)
- El límite lo define NEXA CORE y FEL lo obedece. Solo cuentan los documentos **certificados**, por mes calendario en hora de Guatemala. Aviso al 80 % y bloqueo al 100 %, **antes** de enviar nada a Digifact.
- Cuentan todos los tipos de documento de la SAT por igual: factura, factura cambiaria, pequeño contribuyente, recibo, notas. Rechazos y anulaciones no cuentan. Carlos lo confirmó el 3/12 («Todos cuentan igual»).
- Encender la anulación y la NCRE en Digifact TEST para probarlas de verdad.
- El contrato comercial con Digifact se pedirá al terminar las pruebas.

## Límite mensual (M-Z16 en FEL; C20 en CORE, rama `claude/project-thread-6nn7mm-core`)
| Pieza | Qué hace | Prueba |
|---|---|---|
| `M-Z16_limite_mensual_core.sql` (cadena, paso 47) | Crea `empresa_limites`, que guarda el último valor recibido de CORE. Una guardia en la base, en el paso `preparada → enviando`, bloquea al llegar al tope; cuenta las certificadas del mes y las que están en vuelo. Añade `fel_sys_uso_mes`, `fel_sys_limite_verificar`, `fel_sys_limites_aplicar` (auditado con origen `core`) y el cursor de eventos de CORE. | `prueba-limite-mensual.sql`, dentro de `tools/cadena-migraciones.sh todo` (reversión inversa exacta) |
| Servidor (`api_digifact.ts`) | Hace una comprobación previa en certificar y en certificar-todo. En el tope responde 409 `limite_mensual`, no llama a Digifact y el documento queda guardado. La respuesta trae `uso_mes`. Las funciones se delegan a nexa-sys. | `tests/digifact_api_test.ts` |
| Pantalla (`factura.js`) | Muestra un aviso desde el 80 % después de certificar. Al 100 % muestra el mensaje del servidor. | `tests/e2e_digifact_ciclo.cjs` |
| Trabajador de CORE (`core_aprovisionar.ts`) | Aplica el límite al aprovisionar y cuando llegan eventos (`limites_cambiados`, `suscripcion_cambiada`, `modulo_activado`), con un cursor propio. Si CORE no responde, conserva el último valor. | `tests/core_aprovisionar_test.ts` |

## Anulación y NCRE en Digifact TEST
- **Anulación:** hay una entrada nueva en `fel-hospedado.yml`, `digifact_anulacion` (`apagado` o `test`). Escribe `FEL_DIGIFACT_ANULACION='test'` solo en nexa-api, solo junto con `digifact=habilitado`, y solo para la empresa de pruebas. Además necesita la migración 32 (`mig32` en la cadena). Prueba: `tools/test-hospedado.sh`.
- **NCRE:** se habilita cuando la migración 31 (`mig31` en la cadena) está aplicada, porque `fel_tipos_certificacion_test()` la incluye. En hospedado además hace falta **M-Z17** (paso 48): da a nexa_app permiso de LECTURA sobre esa función (antes solo service_role, y el servidor no mostraba el botón de certificar en las notas). Aplicada en nexa-fel-test el 3/12 (migraciones 47213170838; pagina 47213337511 desplegó la función, su comprobación final dio 503 por arranque en frío; arranque 47213796285 en verde). La lista de documentos de origen también se corrigió (`VALOR_JSON` en `puerto_datos.ts`).
- **Para encenderlas en `nexa-fel-test`:**
  1. Pasar esta rama a `fel-finalizacion-20261129`. El flujo hospedado solo corre desde esa rama.
  2. Correr la fase `migraciones` del flujo hospedado: aplica las pendientes de la cadena, incluidas 31, 32 y M-Z16.
  3. Correr la fase `desplegar` con `digifact=habilitado` y `digifact_anulacion=test`.
  - El entorno `fel-test` hoy no pide aprobación manual: las corridas se lanzaron con la autorización escrita de Carlos en el hilo.

## Resultado de las pruebas de Carlos (3/12/2026)
- **Anulación:** REAL, verificada por Carlos en el portal de Digifact TEST.
- **NCRE a NIT (BR-0097):** CERTIFICADA en Digifact TEST.
- **NCRE a CF (BR-0100):** Digifact la rechaza con el código 5004: «El ID del Receptor no puede ser CF para este tipo de DTE». Ahora NEXA FEL lo bloquea antes de enviar (`catalogo_dte.ts`). En la lista de origen, las facturas a CF salen deshabilitadas (`tipos.js`), y al vencer el plazo de una factura a CF ya no se sugiere nota de crédito (`plazo_anulacion.ts`). Desplegado en TEST.
- El rechazo ahora guarda también la `description` de Digifact (antes solo el `message` genérico). Hay una fase hospedada nueva, `notas`, de solo lectura, para diagnosticar las NCRE.
- Pendiente: impedir una NCRE sobre una factura anulada, y anular una factura que tiene una NCRE vigente. BR-0097 apunta a BR-0096, que después se anuló.

## Plazos y límites de la SAT (4/12/2026)
| Regla | Fuente | En NEXA FEL |
|---|---|---|
| Fecha de emisión: hasta 5 días antes de la certificación, nunca futura | SAT Reglas y Validaciones §2.2.1 | Ya estaba (`fecha_emision.ts`) |
| Anular a CF: solo el día de emisión y el siguiente | §2.12.6, §2.13 | Ya estaba (`plazo_anulacion.ts`) |
| Anular a NIT: hasta el vencimiento de la declaración del IVA del período de emisión (último día hábil del mes siguiente, INFERIDO, sin feriados cargados) | §2.12.6 | Ya estaba (parámetros `anulacion_*`) |
| No se anula un documento con nota de crédito o débito vigente | §2.12.1 n.º 2 | NUEVO: M-Z18 (guardia en la base, incluye notas en vuelo) |
| No se emite una nota sobre un documento anulado | §3.8.1 n.º 8 | NUEVO: servidor (`vigente`) y M-Z18 antes de enviar |
| La fecha del origen en la nota debe coincidir con la registrada en la SAT | FEL_RCP358 | CORREGIDO: se mandaba la de certificación; ahora va la de emisión |
| Nota emitida más de dos meses después del origen: frase tipo 9, escenario 22 («no se reconoce como crédito fiscal, art. 17 Ley del IVA») | Catálogo de frases 0.6.0 | NUEVO: se agrega sola en el NUC |
| IVA de la nota ≤ IVA del origen; suma de notas ≤ total del origen | FEL_RCP333 y regla del proyecto | Ya estaba (base, al revisar) |
| Nota de crédito a CF no permitida | Digifact 5004 | Ya bloqueado (3/12) |
Aplicado en nexa-fel-test: migraciones 47238367032 (M-Z18) y despliegue de la función.

## Control de facturación y Recibo (4/12/2026)
Carlos vio el aviso rojo del 80 % en TEST y decidió (4/12, 11:24 UTC): **no limitar, llevar el control**. La cantidad asignada sirve para ver cuánto se emite y cuánto se pasa; queda la opción de bloquear. La facturación cuenta también notas de crédito y **anulaciones**. Pidió además el tipo **Recibo** (para colegios).

| Pieza | Qué hace | Prueba |
|---|---|---|
| `M-Z19_control_facturacion_recibo.sql` (cadena, paso 50) | `empresa_limites.bloquear` (por omisión false). `fel__uso_mes` = certificados de cualquier tipo + anulaciones del mes, con `exceso`. La guardia y la verificación previa bloquean solo con `bloquear`. `fel_sys_limites_aplicar` acepta el número de siempre (solo control) o `{"certificaciones_mes", "bloquear_al_llegar"}`. RECI pasa a `certificacion_test = true`. Reversión laxa (conserva la columna). | `prueba-control-facturacion.sql` en la cadena (100 pruebas, reversión inversa exacta) |
| Panel (`panel.js`, `api_practico.ts`) | Tarjeta «Facturación del mes» con barra de progreso: «N de M asignados · X sobre lo asignado», desglose certificados/anulaciones. Solo con permiso `facturacion.ver`. | `tests/` del servidor |
| Pantalla (`factura.js`) | El aviso del 80 % solo aparece con «Bloquear al llegar». | `tests/e2e_digifact_ciclo.cjs` |
| Trabajador de CORE | Manda la cantidad y `bloquear_al_llegar` (0 por omisión). | `tests/core_aprovisionar_test.ts` |
| CORE C21 (rama `claude/project-thread-6nn7mm-core`, SIN publicar) | Clave `fel.bloquear_al_llegar` (0/1) en el catálogo de límites y casilla «Bloquear al llegar» en el panel (plan y ficha de empresa). Descripción: las anulaciones cuentan. | `pruebas/core/test_auto_incremental.sh`, `test_panel_ui.sh` |

**Recibo (RECI):** ya estaba modelado (no a CF; habilitación expresa por empresa con base legal). Carlos (4/12, 11:49 UTC): no necesita el campo «Tipo» de Digifact (Universidad, Colegio o Inmobiliaria); NEXA llevará sus propios campos personalizados. **M-Z20** (cadena, paso 51) quita esa exigencia de la base; la pantalla ya no lo pide y el NUC solo manda la adenda «Tipo» si se indicó. Las reglas oficiales de la SAT para RECI (afiliación, IVA, frases) **no se pudieron leer** (el portal de la SAT y las copias del documento «Reglas y Validaciones» rechazan la lectura automática). Por eso se prueba contra Digifact TEST, como la NCRE. Primer rechazo real de Digifact TEST (4/12, 12:09 UTC): «El tipo de DTE (RECI) no debe incluir ninguna de las FRASES (1,2,3,5,6,7)» (SAT, sección 2.6); corregido con `frasesExcluidas` en el catálogo (el NUC las omite y, si no queda ninguna, no manda `AdditionlInfo`). Pendiente de confirmar: si el recibo de colegio va sin IVA (colegiaturas exentas, art. 8 Ley del IVA) y qué frase lleva.

**Para la app de Colegios (Carlos, 4/12):** habrá dos clases de recibo: el **recibo FEL** de la SAT (RECI, por NEXA FEL, con las frases 8/2 y 4/8) y el **recibo genérico** (interno, no es DTE ni pasa por Digifact), que también puede llevar la leyenda legal de exención. Cada colegio elige según su necesidad.

## Publicación de C21 y conexión con CORE (4/12/2026)
- **CORE C21 PUBLICADO en producción** (16:24 UTC, tarjeta de Carlos): base `main` 4bd5e6c (flujo «Publicar Supabase», verificación ok, catálogo `bloquear_al_llegar` + `certificaciones_mes`, 0 excepciones tocadas) y panel 2531a5e (flujo «Publicar Nexa en Cloudflare Pages», éxito).
- **FEL TEST sigue aislado de CORE** (decisión de Carlos): conectarlo exigía registrar la llave de FEL en CORE producción y CORE crearía una empresa nueva en TEST. La conexión real se hace al pasar FEL a producción. Regla de Carlos para esa conexión: no saturar la facturación ni la navegación; la sincronización con CORE va en segundo plano (trabajador), nunca en la ruta de certificar.

## Siguiente paso exacto
Carlos: (1) confirmar que RECI está habilitado en Digifact TEST para su NIT; (2) habilitar «Recibo» en Configuración → Tipos de documento de la empresa de pruebas; (3) emitir un recibo a un NIT y certificarlo; (4) revisar la barra del Panel. Si Digifact rechaza el recibo, su mensaje dice qué regla falta. Después, con su «Publica», C21 y el panel de CORE a producción. El tope de prueba de TEST (69) ahora es solo una cantidad asignada (no bloquea).

Anterior: La anulación ya la probó Carlos (la vio en Digifact TEST). Falta que certifique sus dos NCRE guardadas (BR-0100 y BR-0097) y confirme en Digifact TEST. Después, con su autorización expresa, se publica C20 y el panel de CORE en producción (`main`).
