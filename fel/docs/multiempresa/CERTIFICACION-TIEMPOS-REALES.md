# Tiempos reales de certificación en nexa-fel-test (1-dic-2026, fase `tiempos-reales`, solo lectura)

Fuente: auditoría de los últimos 7 días de la empresa de pruebas (`envio_iniciado` → `certificada`; duración del envío a Digifact, que incluye el chequeo previo anti-duplicados). Solo milisegundos; sin datos personales.

| quién | correo | N | p50 ms | p95 ms | máx ms |
|---|---|---|---|---|---|
| propietario (real) | con correo | 4 | 2 594 | 2 934 | 2 970 |
| propietario (real) | sin correo | 2 | 10 457 | 17 108 | 17 847 |
| personas de prueba | sin correo | 16 | 2 392 | 17 701 | 18 042 |

- Con correo, el envío a Digifact tarda 2,3–3,0 s (el correo viaja DENTRO de la llamada de certificación). El único registro «correo.tiempos» real: chequeo previo 1,0 s + envío ≈ 3,4 s = 4,4 s esperando a Digifact.
- Hay picos de ≈ 17–18 s en ~9 % de las certificaciones (2 de las 22 del periodo; el mismo orden en el propietario y en las personas de prueba): es Digifact TEST, no NEXA. Con NEXA+Supabase sumando ≈ 0,8 s (medición `medir`).
- La entrega del correo al buzón NO es medible desde NEXA (Digifact no la confirma).
- El chequeo previo (≈ 1,0 s) es el control anti-duplicados («Digifact no deduplica por referencia»): no se elimina.
