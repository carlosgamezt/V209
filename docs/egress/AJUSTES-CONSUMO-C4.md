# C4 · Avisos en vivo por Broadcast (Restaurantes y Planes) — PREPARADO, SIN PUBLICAR

## Por qué (REAL, producción, `consumo_diario.sql`)
- Con alguien conectado, el servidor de Realtime consulta el WAL sin parar para «Postgres Changes» (canales `pa-docs` de Planes y `mesa-<empresa>` de Restaurantes).
- Ese sondeo fue **65–75 % del tiempo de base en días hábiles** (29–30 dic: ~380–450 s de 549–603 s/día; 31 dic: 70 % de 296 s).
- Cuesta según el **tiempo conectado**, no según los cambios: pa_docs recibe ~70 escrituras/día frente a 33–70 mil sondeos.
- Filtrar por sucursal no lo baja. Broadcast sí: el aviso lo envía un disparador **solo cuando algo cambia**, y el sondeo del WAL termina cuando ningún cliente usa Postgres Changes.

## Qué cambia
| Pieza | Archivo | Qué hace |
|---|---|---|
| C4a (servidor) | `supabase/auto/consumo_c4a_broadcast_restaurantes.sql` | Disparador `res.rt_avisar` en productos, mesas, cuentas, lineas y comandas, que envía `realtime.send` a canales privados `res:<empresa>:carta/mesas/sala/comandas/cocina/barra`. La política `res_rt_lee` sobre `realtime.messages` deja unirse solo con los mismos permisos que la política _sel de cada tabla. |
| C4b (servidor) | `supabase/auto/consumo_c4b_broadcast_planes.sql` | Disparador `pa_rt_avisar` en pa_docs, que envía a `pa:general`, `pa:plans:<región>`/`todas` y `pa:u:<usuario>`. **El aviso no lleva datos** (colección, id, fecha), y la pantalla los pide por REST con su RLS. |
| Pantallas | `nexa/restaurante.html` (`escucharB`), `nexa/index.html` (`listenB`) | Solo usan Broadcast si el interruptor está encendido. Si no, siguen exactamente como hoy. |
| Reversión | `C4_reversion.sql` | Quita disparadores, políticas y funciones. Los datos no se tocan. |

## Interruptores (apagado por omisión)
- Restaurantes, por restaurante: `res.config.datos.tiempo_real = 'broadcast'`.
- Planes: `cfg.tiempoReal = 'broadcast'` en el documento meta.
- Si se borra la clave, vuelve Postgres Changes en la siguiente carga.

## Pruebas (SIMULADO, banco local)
- `test_consumo_c4.sh`:
  - **Restaurantes:** 112 casos persona×fila; las 68 filas visibles coinciden exactamente con las que llegan por un canal permitido. Se comprobaron 56 combinaciones persona×canal en 8 canales. El borrado manda solo el id. El sabotaje (abrir barra a cocina) se detecta. Es idempotente y la reversión funciona.
  - **Planes:** 594 casos en 11 perfiles, sin ningún faltante. 19 avisos de documentos no visibles llegan sin datos.
- `broadcast_planes.cjs` (navegador): 7 comprobaciones.
- `test_broadcast_restaurante.sh` (navegador con PostgreSQL y RLS reales, sondeo de respaldo apagado): 17 comprobaciones.
  - El mesero y la caja se unen a carta, mesas, sala y comandas; cocina solo a carta y cocina.
  - Cocina recibe su comanda y no la de barra.
  - La caja ve la cuenta, las líneas y la mesa ocupada.
  - El mesero ve «listo» y «agotado».
  - Al borrar una línea, desaparece.
- Las pruebas se añadieron a `suite_integral.sh`.

## Compromisos conocidos
- Los disparadores son `SECURITY DEFINER` (con `search_path ''` y sin EXECUTE para public/anon/authenticated). Es necesario porque escriben en `realtime.messages`.
- Restaurantes: el aviso lleva la fila, como hoy Postgres Changes, y solo llega a quien la puede ver.
- Planes: un supervisor de la región recibe el id de un plan que no le toca, pero no sus datos.
- Planes hace una lectura REST por aviso, unas ~70 al día.
- Ahorro esperado: unos 200–450 s de base al día, pero **solo cuando todos los clientes estén cambiados** (cualquier pestaña antigua con Postgres Changes mantiene el sondeo). Se medirá con `consumo_diario.sql` antes y después.

## Publicación (requiere autorización de Carlos, en pasos)
1. Copiar C4a y C4b a `supabase/auto/` → `Publicar Supabase`. No cambia nada visible porque los interruptores están apagados.
2. Publicar las pantallas (nueva versión de Nexa).
3. Encender el piloto en un restaurante (Restaurante Mayor o La Casa del Marisco) y medir 1–2 días. Después, encender el resto y Planes.
4. Cuando los dos días de consumo muestren que el sondeo del WAL bajó, se puede (opcional) sacar las tablas de la publicación `supabase_realtime`. Hacerlo requiere otra autorización.
