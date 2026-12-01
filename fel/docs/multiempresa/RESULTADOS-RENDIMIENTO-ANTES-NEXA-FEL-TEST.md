# Medición real ANTES de la optimización conjunta (nexa-fel-test, 1-dic-2026)

Ejecución de fel-hospedado fase `medir` (run 46554113270) contra el despliegue anterior. Persona de prueba, certificaciones de PRUEBA en Digifact TEST, sin correo. ms; N pequeño: indicativo, no estadística.

```
== MEDICIÓN HOSPEDADA «medicion» · ms · total = visto por el cliente; fn = dentro de la función; NEXA = fn − (db+datapi+auth+sys+dfx); db = pooler (ms/N° consultas); datapi = Data API; auth = Supabase Auth; sys = nexa-sys; dfx = Digifact; arr = arranque en frío (máx) ==
| etapa                                | N  | p50    | p95    | fn p50 | NEXA   | db    /N | datapi | auth  | sys   | dfx    | arr    | HTTP |
|--------------------------------------|----|--------|--------|--------|--------|----------|--------|-------|-------|--------|--------|------|
| Cloudflare estático /                |  5 |     58 |    150 |      – |      – |     0/ 0 |      0 |     0 |     0 |      0 |      0 | 200 |
| Cloudflare estático /web/js/main.js  |  5 |     42 |     46 |      – |      – |     0/ 0 |      0 |     0 |     0 |      0 |      0 | 200 |
| Cloudflare estático /web/js/factura.js |  5 |     47 |     59 |      – |      – |     0/ 0 |      0 |     0 |     0 |      0 |      0 | 200 |
| inicio de sesión (BFF /api/auth/login) |  3 |    490 |   1202 |    278 |    -40 |    65/ 5 |     93 |   154 |     0 |      0 |     73 | 200 |
diag: HTTP 200 · select 1 ×4 dentro de la función (ms) [5,4,4,2] · región de la función us-west-1 · región de la base us-west-1 · puerto 6543
| GET /api/sesion                      |  5 |    154 |    169 |     35 |      1 |     0/ 0 |     33 |     0 |     0 |      0 |      0 | 200 |
| panel: GET /api/estado               |  5 |    219 |    267 |    107 |      3 |     0/ 0 |    102 |     0 |     0 |      0 |      0 | 200 |
| clientes (página 1)                  |  5 |    154 |    219 |     54 |      2 |     0/ 0 |     52 |     0 |     0 |      0 |      0 | 200 |
| productos/conceptos (página 1)       |  5 |    156 |    233 |     55 |      3 |     0/ 0 |     53 |     0 |     0 |      0 |      0 | 200 |
| documentos (lista)                   |  5 |    178 |    202 |     60 |      3 |     0/ 0 |     57 |     0 |     0 |      0 |      0 | 200 |
| tipos de documento                   |  5 |    152 |    184 |     48 |      2 |     0/ 0 |     42 |     0 |     0 |      0 |      0 | 200 |
| estado Digifact                      |  5 |    148 |    487 |     47 |      2 |     0/ 0 |     41 |     0 |     0 |      0 |      0 | 200 |
| estado del correo                    |  5 |    146 |    259 |     22 |      2 |     0/ 0 |     20 |     0 |     0 |      0 |      0 | 200 |
| fecha de emisión                     |  5 |    121 |    148 |     23 |      2 |     0/ 0 |     21 |     0 |     0 |      0 |      0 | 200 |
| GET /api/estado por la PÁGINA        |  5 |    191 |    226 |     88 |      3 |     0/ 0 |     86 |     0 |     0 |      0 |      0 | 200 |
| GET /api/estado DIRECTO a la función |  5 |    806 |   1957 |    719 |      5 |     0/ 0 |    709 |     0 |     0 |      0 |    728 | 200 |
   región del borde que atendió (directo, sin fijar): us-east-1
| GET /api/estado DIRECTO con x-region=us-west-1 |  5 |    226 |    276 |     72 |      3 |     0/ 0 |     69 |     0 |     0 |      0 |      0 | 200 |
   región del borde que atendió (x-region=us-west-1): us-west-1 · HTTP 200
| ciclo: guardar                       |  3 |    402 |    554 |    293 |      5 |     0/ 0 |    207 |     0 |    94 |      0 |      0 | 200 |
| ciclo: revisar                       |  1 |    318 |    318 |    215 |      4 |     0/ 0 |    142 |     0 |    69 |      0 |      0 | 200 |
| ciclo: validar destinatario          |  1 |    259 |    259 |    139 |      7 |     0/ 0 |     36 |     0 |    96 |      0 |      0 | 200 |
| ciclo: preparar                      |  1 |    359 |    359 |    212 |      7 |    18/ 2 |     80 |     0 |   107 |      0 |      0 | 200 |
| ciclo: certificar                    |  1 |   6428 |   6428 |   6324 |    310 |    67/ 5 |    212 |     0 |   433 |   5302 |      0 | 200 |
      ↳ Digifact «ciclo: certificar»: token p50 633 ms (máx 633) · envío/certificación p50 3191 ms (máx 3191) · otro 1478 ms
| ciclo: certificar-todo (la acción de la pantalla) |  2 |   3493 |  18101 |   3366 |     54 |    74/ 7 |    278 |     0 |   369 |   2522 |      0 | 200 |
      ↳ Digifact «ciclo: certificar-todo (la acción de la pantalla)»: token p50 0 ms (máx 0) · envío/certificación p50 1930 ms (máx 16507) · otro 481 ms
| ciclo: XML certificado               |  3 |    245 |    272 |     93 |      3 |    23/ 3 |     67 |     0 |     0 |      0 |      0 | 200 |
| ciclo: PDF certificado               |  3 |    335 |    396 |    105 |      3 |    29/ 2 |     73 |     0 |     0 |      0 |      0 | 200 |
```

Lectura: NEXA aporta 3–54 ms por operación; Supabase (Data API/nexa-sys/pooler) 60–500 ms; la certificación depende de Digifact TEST (token ≈ 0,6 s; certificación 1,9–3,2 s típica, hasta 16–19 s en picos). Llamada directa a la función sin la región de la base: 640 ms; con x-region=us-west-1: 195 ms; por la página (que la envía): 133 ms.
