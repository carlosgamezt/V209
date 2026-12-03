# Estado de NEXA FEL: límite mensual, anulación y NCRE en TEST (3/12/2026)

Todo lo de este documento está probado en LOCAL (PostgreSQL temporal, PGlite, Digifact y CORE simulados). Nada se aplicó todavía en `nexa-fel-test` ni en producción.

## Decisiones de Carlos (3/12/2026)
- El límite lo define NEXA CORE y FEL lo obedece. Solo cuentan los documentos **certificados**, por mes calendario en hora de Guatemala. Aviso al 80 % y bloqueo al 100 %, **antes** de enviar nada a Digifact.
- Cuentan todos los tipos de documento de la SAT por igual: factura, factura cambiaria, pequeño contribuyente, recibo, notas. Rechazos y anulaciones no cuentan. Era la opción recomendada en la tarjeta de decisión; queda pendiente que Carlos la confirme.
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
- **NCRE:** se habilita cuando la migración 31 (`mig31` en la cadena) está aplicada, porque `fel_tipos_certificacion_test()` la incluye. No hace falta ningún interruptor más.
- **Para encenderlas en `nexa-fel-test`:**
  1. Pasar esta rama a `fel-finalizacion-20261129`. El flujo hospedado solo corre desde esa rama.
  2. Correr la fase `migraciones` del flujo hospedado: aplica las pendientes de la cadena, incluidas 31, 32 y M-Z16.
  3. Correr la fase `desplegar` con `digifact=habilitado` y `digifact_anulacion=test`.
  - Cada corrida necesita la aprobación de Carlos en el entorno protegido `fel-test`.

## Siguiente paso exacto
Con la autorización de Carlos: pasar la rama a `fel-finalizacion-20261129`, correr `migraciones` y luego `desplegar` (con digifact habilitado y anulación `test`). Después, probar en la pantalla una factura → NCRE y una anulación con Digifact TEST.
