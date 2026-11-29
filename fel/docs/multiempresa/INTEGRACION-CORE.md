# NEXA FEL como módulo remoto de NEXA CORE (código `fel`) · v2: sesión REAL de Supabase Auth

Estado: **preparado y probado SOLO en local y SIMULADO** (CORE simulado + pasarela real vendorizada + PGlite + PostgreSQL 16 temporal + GoTrue simulado + Chromium). Nada aplicado, nada desplegado, ninguna llamada a CORE ni a Supabase reales. **APAGADO por defecto** (`FEL_CORE=1` lo enciende, y exige `FEL_AUTH=supabase`): con él apagado no se carga código nuevo ni cambia nada de lo existente. El inicio de sesión independiente de FEL no se sustituye ni se debilita: convive.
Contrato de CORE (solo lectura): `V209/core/docs/PASE-DE-MODULO.md`. El SDK del módulo está vendorizado en `src/core_sdk.ts`; la pasarela, en `tests/core/pasarela_handler.ts` (copia idéntica).
Cadena de migraciones y su orden: `CADENA-DE-MIGRACIONES.md` (M-CORE es la última, después de M-W).

## 0. Decisión de diseño (el problema y por qué esta solución)
**Problema.** M-CORE v1 guardaba las sesiones `core_*` en `demo_sesiones`/`demo_credenciales`, que **M-W retira** (R1: la aplicación no debe poder fabricar sesiones). Con `FEL_AUTH=supabase` la única identidad es la persona del JWT: PostgREST verifica el JWT, la base comprueba la sesión viva en `auth.sessions`, la empresa por membresía, los permisos (RLS: `fel_tiene_permiso(auth.uid())`) y el MFA (`aal`). Una persona que entra por pase de CORE no tiene contraseña de FEL: hay que darle una sesión válida **sin contraseña** sin abrir un camino de identidad que la base no pueda controlar.

**Opciones evaluadas**
| Opción | Qué es | Veredicto |
|---|---|---|
| (a) tercera clase de identidad | el servidor y la base aceptan una «sesión de CORE» (cookie propia + tabla) además del JWT | **Descartada.** Con la Data API toda llamada sin JWT llega como `anon` (sin privilegios sobre `api.*`): habría que dar EXECUTE a `anon` o inventar un transporte; y TODA la seguridad de datos (política restrictiva `sesion_viva` en cada tabla, `fel_tiene_permiso`, las lecturas `SECURITY INVOKER`, `fel__ctx`) está escrita sobre `auth.uid()` + `auth.sessions`: habría que añadir una rama a cada política (modificar RLS existente, prohibido sin autorización) y multiplicar la superficie. |
| (b1) sesión real de Auth con `generate_link` + `verify` | el BFF emite el enlace por la API de administración | **Descartada.** Exige la **llave de servicio en la función de usuarios** (la que ve internet): comprometerla = comprometer el proyecto (la llave de servicio salta RLS). El BFF de W6 solo tiene la llave pública, y es un principio que se conserva. |
| (b2) componente aparte con la llave de servicio | otra función pública con clave de módulo + llave de servicio | **Descartada.** Un componente más expuesto con el mayor privilegio. `nexa-sys` no puede ser público (su interfaz tiene una prueba: solo `POST /tick` con secreto). |
| (b3) inyectar un token de un solo uso en `auth.one_time_tokens` | la base fabrica el enlace y el BFF lo canjea por `/verify` con la llave pública | **Descartada.** Depende del esquema interno y del algoritmo de hash de GoTrue, sin forma de verificarlo aquí. |
| **(b4) ELEGIDA** | sesión **real** de Supabase Auth abierta con una **contraseña EFÍMERA** (≤ 20 s, de un solo uso, generada por la base, nunca en reposo) de una cuenta sintética de CORE, con la **llave pública**, más un **arrendamiento** de la concesión que impone la base en cada petición | Ver argumentos. |

**Cómo funciona (b4).** (1) CORE canjea el pase (firma Ed25519). (2) `fel_core_vinculo`: ¿la persona está vinculada? Si no, queda una **solicitud** que decide un administrador de FEL. (3) `fel_core_credencial_abrir`: la base valida (empresa activa, vínculo activo, permisos permitidos, cuenta exclusiva y sintética, concesión nueva) y **pone una contraseña efímera** en `auth.users.encrypted_password` (bcrypt, `extensions.crypt`) y la devuelve a quien llama. (4) El servidor inicia sesión en GoTrue con la llave **pública** (igual que el login por contraseña) → JWT real, `auth.sessions` real. (5) `fel_core_credencial_confirmar`: la base comprueba que la sesión de Auth es de **esa** cuenta, la liga a la concesión, **borra la contraseña** y empieza el arrendamiento. (6) Las cookies `fel_at`/`fel_rt` son las del login de siempre. Desde ahí **todo lo decide la base como con cualquier persona**: `auth.uid()`, sesión viva, empresa por membresía, permisos exactos, RLS, `aal`. No hay una sola política modificada.

**Argumentos de seguridad**
1. **La base decide identidad, empresa y MFA igual que con JWT** (sin rama nueva): el cliente no afirma nada. Los permisos efectivos son *exactamente* los traducidos de CORE y además limitados por una **lista permitida propia de la base** (`fel__core_permisos_permitidos`, idéntica por prueba al mapeo del servidor): ni un servidor comprometido puede pedir `usuarios.*`, `auditoria.ver`, etc.
2. **Sin llave de servicio en la función de usuarios.** La cuenta de Auth sintética (`core-<12 hex>@fel.invalid`) la crea el **trabajador** (`nexa-sys`, única función con la llave de servicio) por la API de administración; el servidor de usuarios **no puede vincular ni crear usuarios** (nexa_app no ejecuta `fel_sys_core_*`; prueba con conexión real).
3. **Sin contraseña en reposo.** La contraseña existe ≤ 20 s, la genera la base (244 bits), solo la conocen la base (hash) y el servidor (memoria), se borra al confirmar/anular, y `fel_sys_core_limpiar` borra cualquiera que sobre. La base se niega a poner contraseña a una cuenta que no sea exactamente la sintética de CORE, ni de la plataforma, ni miembro de otra empresa. Una sesión de Auth de una cuenta de CORE que no esté ligada a una concesión confirmada **no sirve** (probado: aunque alguien capture la contraseña y la use a tiempo).
4. **Arrendamiento impuesto por la base (falla cerrada).** `fel__sesion_viva()` exige, para cuentas vinculadas, una fila activa y vigente de **esta** sesión de Auth, con el vínculo activo y la empresa activa. Si nadie la renueva (CORE revocó, CORE caído, trabajador caído, se quitó `FEL_CORE`) **la sesión muere sola**. Renuevan el servidor (solo hasta el **techo** `sistema_hasta`) y el trabajador (renueva también el techo): un servidor comprometido que invente concesiones queda **acotado al techo** (por omisión 300 s), tras el cual debe confirmar el sistema con CORE.
5. **Aislamiento.** Una persona de CORE en dos empresas tiene **dos cuentas de FEL** (una por empresa y persona): no hay forma de «elegir empresa» ni de cruzar.
6. **Reversión limpia y apagado probado** (§7).

**Decisiones que el propietario puede cambiar (documentadas, no ocultas)**
- Una sesión de CORE es **aal1** en FEL: las operaciones sensibles (certificar, anular, usuarios, canales… las que ya exigen `fel__exigir_aal2`) las **niega la base** hasta que CORE entregue `aal` en la concesión (cambio de contrato en CORE) o la persona inscriba el TOTP de FEL. Es conservador; no se infiere MFA que CORE no dice.
- **No se vincula a una persona de FEL ya existente** (con contraseña/TOTP): la base lo rechaza. Cada persona de CORE recibe una cuenta propia, sin contraseña. Evita dos caminos de entrada a una misma identidad y la escalada por vinculación.
- Dar acceso (aprobar/reactivar un vínculo) exige **aal2**; quitarlo (rechazar/revocar), no.

## 1. Flujo
```
Navegador (sesión CORE) ─► CORE: api.pase_emitir(empresa,'fel',SHA-256(V)) → pase P (60 s, un solo uso)
Navegador ─► FEL  /#/core?p=P&v=V   (FRAGMENTO: no llega al servidor; web/js/core_pase.js lo quita de la barra al leerlo)
Navegador ─► FEL  POST /api/core/pase {pase:P, verificador:V}   (x-demo: 1, origen propio, límite 20/min por IP)
FEL (función de usuarios) ─► core-modulos: pase_canjear firmado Ed25519 (fecha ±60 s, nonce, huella del cuerpo) → concesión + empresa + persona + PERMISOS REALES
FEL ─► base (nexa_app): fel_core_vinculo → fel_core_credencial_abrir → [GoTrue /token con la llave PÚBLICA] → fel_core_credencial_confirmar
FEL ─► navegador: cookies fel_at / fel_rt (HttpOnly; Secure; SameSite=Strict), igual que el login
Cada petición: auth.envolver verifica el JWT y api.mi_persona (la base: sesión viva + arrendamiento); la guardia de CORE verifica la concesión (caché de TTL; sensibles ≤ 5 s) y renueva el arrendamiento; CORE dice «no» → fel_core_revocar (se borra la sesión de Auth)
```
Reutilizar el pase falla (lo decide CORE: `pase_reutilizado`, y además revoca la concesión ya abierta: **probado en el navegador**). Verificador incorrecto, pase de otro módulo, sesión de CORE cerrada, pase vencido: rechazo sin sesión. **Fail-closed:** CORE caído → `503` sin tocar las cookies (fallo transitorio) y, si dura más que el arrendamiento, la base la corta sola. Un `401` de la pasarela al canjear se reporta como «CORE no disponible» (clave del módulo mal configurada), no como «pase malo».

## 2. Vinculación y aprovisionamiento (todo lo que crea cuentas lo hace el trabajador)
- **Aprovisionamiento** (`tickCore`, en `nexa-sys`): `aprov_tomar` → `fel_sys_core_aprovisionar`: empresa de FEL con el **mismo id** que en CORE, régimen general, `emision_real_habilitada = false` (se ignora cualquier valor de CORE), cuenta de bolsón **SIMULADA** propia, canal `mock` simulado y, si CORE da `config.admin_inicial`, su cuenta sintética + vínculo (membresía **inactiva** hasta su primer pase) → `aprov_completar`. Idempotente. `suspender`/`desactivar` → empresa suspendida, sesiones cerradas, membresías inactivas.
- **Primer administrador:** el normal es `admin_inicial` del aprovisionamiento. `FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN=1` (solo el **trabajador** lo lee; apagado por omisión) vincula a la **primera** persona con `configuracion.gestionar` de una empresa sin vínculos (atómico: la segunda recibe «ya tiene personas vinculadas»).
- **Persona sin vínculo:** un pase válido deja una **solicitud** (`core_solicitudes`: nombre y correo de CORE; no crea cuenta ni da acceso). Una solicitud rechazada se queda rechazada.
- **Administración (API + pantalla):** `GET /api/core/vinculos` y `POST /api/core/vinculos/decidir {core_user, decision: aprobar|rechazar|revocar|reactivar}` → `api.core_vinculos_listar` / `api.core_vinculo_decidir` (Data API con el JWT de quien administra). Permiso **`core.vincular`** (nuevo; lo tienen `propietario` y `administrador` de FEL y se concede por CORE solo con `configuracion.gestionar`); la base decide. **Aprobar y reactivar exigen aal2**; revocar corta las sesiones abiertas, borra las de Auth y desactiva la membresía; nadie revoca su propio vínculo. Tras aprobar, el trabajador crea la cuenta y vincula en su siguiente ciclo (la persona entra desde entonces). Pantalla: `web/js/core_vinculos.js` («Personas de NEXA», menú solo con Supabase Auth y el permiso). Entrada por pase: `web/js/core_pase.js`.

## 3. Variables de entorno (solo nombres; los valores NUNCA se imprimen)
| Función | Variables |
|---|---|
| **usuarios** (`nube/funcion.ts`) | `FEL_CORE` (=1) · `FEL_CORE_URL` (https salvo local) · `FEL_CORE_KID` · `FEL_CORE_CLAVE_PRIVADA` (**secreto**, Ed25519 pkcs8 base64url) · `FEL_CORE_MODULO` (por omisión `fel`) · `FEL_CORE_TTL_S` (0–300, 60) · `FEL_CORE_LEASE_S` (30–600 y ≥ 2×TTL; por omisión 3×TTL, mín. 120) · `FEL_CORE_TECHO_S` (60–900 y ≥ lease; 300). Exige `FEL_AUTH=supabase`. **No** lleva `FEL_SYS_*` ni llave de servicio para CORE. |
| **sistema** (`nube/sistema.ts`, `nexa-sys`) | las mismas `FEL_CORE_*` + `FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN` + `FEL_CORE_APAGAR` (=1 **con `FEL_CORE` quitado**: cada `tick` ejecuta `fel_sys_core_apagar()`, el apagado completo sin `psql`) + `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (alta de las cuentas sintéticas por la API de administración; que la plataforma entrega a la función). El `tick` ya programado ejecuta también el ciclo de CORE y responde **solo conteos** bajo `core`. |

## 4. Tabla de mapeo (lista cerrada: `MAPEO_PERMISOS` en `src/core_modulo.ts`) y lista permitida de la base
| Permiso CORE (módulo `fel`) | Permisos FEL que concede |
|---|---|
| `documentos.ver` | empresa.ver, clientes.ver, conceptos.ver, borradores.ver, historial.ver, fiscal.ver, establecimientos.ver, canales.ver, artefactos.descargar |
| `documentos.emitir` | borradores.crear, borradores.editar, borradores.revisar, borradores.archivar, fiscal.certificar |
| `documentos.anular` | fiscal.anular |
| `clientes.gestionar` | clientes.ver, clientes.escribir |
| `conceptos.gestionar` | conceptos.ver, conceptos.escribir |
| `configuracion.gestionar` | empresa.editar, establecimientos.ver, establecimientos.gestionar, canales.ver, canales.configurar, **core.vincular** |

Permiso desconocido = **nada**; sin ningún permiso traducido no hay sesión ni vínculo. Nunca por CORE: `usuarios.*`, `conciliacion.aprobar`, `fiscal.conciliar`, `agentes.administrar`, `auditoria.ver`, `consumo.ver`, `facturacion.ver` ni cualquier permiso futuro: la **base** solo concede lo de una lista permitida propia y una prueba comprueba que es **idéntica** a la unión de los destinos del mapeo. La membresía de la persona refleja exactamente lo traducido (rol más cercano, nunca «propietario», y la diferencia en `permisos_extra`/`permisos_revocados`); si los permisos de CORE cambian, la sesión se cierra (se entra de nuevo con pase; nunca se amplían en silencio).

## 5. Revocación y latencia máxima
| Situación | Latencia máxima hasta perder el acceso en FEL |
|---|---|
| Ruta sensible (certificar, anular, usuarios, empresa, admin, tipos, configuración, canales, vínculos; métodos que escriben) | **5 s** (`ANTIGUEDAD_SENSIBLE_MS`: solo se repite la consulta si la última comprobación es más vieja) |
| Cualquier otra petición con sesión abierta | **`FEL_CORE_TTL_S`** (60 s por omisión; 0 = en cada petición, mínimo 250 ms de caché contra ráfagas) |
| Sin tráfico (nadie navega) | TTL + un ciclo del `tick` de `nexa-sys` (el trabajador verifica las sesiones que el sistema no confirmó hace más del TTL) |
| Vínculo revocado o empresa suspendida/módulo desactivado | **en la siguiente petición** (la base lo comprueba en `fel__sesion_viva`; además se cierran las sesiones) |
| CORE inaccesible | `503` desde el siguiente vencimiento de caché; si dura más que el arrendamiento (**`FEL_CORE_LEASE_S`**, 180 s por omisión), la base corta sola |
| Sin servidor ni trabajador (se quitó `FEL_CORE`) | **≤ `FEL_CORE_LEASE_S`**: nadie renueva el arrendamiento y la sesión muere sola |
| Servidor comprometido que inventa concesiones | acotado al **techo** `FEL_CORE_TECHO_S` (300 s) |
Sin consultas redundantes: ráfaga dentro del TTL = 0 consultas; vencido con N peticiones simultáneas = 1; las cuentas que no son de CORE no gastan ni una consulta a CORE; el trabajador no re-verifica lo verificado hace menos del TTL.

## 6. Datos y privilegios (M-CORE v2, propuesta, no activa)
Tablas (RLS activo, sin políticas ni privilegios para nadie): `core_empresas`, `core_vinculos`, `core_solicitudes`, `fel_core_sesiones` (+ `zz_respaldo_m_core`, solo para la reversión exacta). Único cambio a lo existente: `fel__sesion_viva()` (M-L) se redefine para exigir, **solo a cuentas vinculadas a CORE**, la fila vigente (idéntica para las demás; la reversión la restaura byte a byte). Permiso nuevo `core.vincular`.
| Rol | Ejecuta |
|---|---|
| `nexa_app` (función de usuarios) | `fel_core_vinculo`, `fel_core_solicitud_registrar`, `fel_core_rechazo_registrar`, `fel_core_credencial_abrir/confirmar/anular`, `fel_core_sesion_de_auth`, `fel_core_lease_renovar`, `fel_core_revocar`. **No** `fel_sys_core_*`, ni el apagado, ni las internas `fel__core_*`, ni ninguna tabla. |
| `nexa_sys` (trabajador) | solo `fel_sys_core_*` (`aprovisionar`, `vincular`, `solicitudes_tomar`, `empresa_estado`, `sesiones_pendientes`, `lease_renovar`, `revocar`, `limpiar`, `auditar`, `apagar`). Sigue ejecutando **solo** `fel_sys_*` (la prueba de `nexa_sys` no cambia). |
| `authenticated` | solo `api.core_vinculos_listar` y `api.core_vinculo_decidir` (identidad = JWT; permiso `core.vincular`). |
| `service_role` | las `fel_core_*`/`fel_sys_core_*` y `fel_core_apagar()` (procedimiento del operador). |
| `anon`, `PUBLIC` | nada. |

## 7. Apagado completo y reversión
1. **Quitar `FEL_CORE`** de la función de usuarios y de `nexa-sys` y reiniciar: ya no se atienden pases ni se renuevan arrendamientos → **las sesiones de CORE ya abiertas mueren solas en ≤ `FEL_CORE_LEASE_S`** (probado: sesión abierta, servidor reiniciado sin `FEL_CORE`, arrendamiento vencido → `401`; las cuentas normales siguen).
2. **Corte inmediato (opcional, sin esperar el arrendamiento):** `select public.fel_core_apagar();` (service_role) o, sin `psql`, `FEL_CORE_APAGAR=1` en `nexa-sys` con `FEL_CORE` quitado (el `tick` llama a `fel_sys_core_apagar()` en cada ciclo; solo conteos en la respuesta). Cierra TODAS las sesiones ligadas, **borra todas las sesiones de Auth de cuentas de CORE** y cualquier contraseña efímera, desactiva las membresías de las personas vinculadas y audita (`core.apagado`). Idempotente. Es un corte, no una cerradura: con `FEL_CORE` encendido de nuevo se vuelve a entrar con pase.
3. **Reversión** (`M-CORE_reversion.sql`; antes que M-W): ejecuta el corte, restaura `fel__sesion_viva` **exacta** (definición guardada), retira el permiso `core.vincular` (y su rastro en membresías), las funciones y las tablas. **Conserva** empresas, cuentas y perfiles de las personas vinculadas (membresías inactivas, sin forma de entrar: no tienen contraseña), bolsón y auditoría. Probada en PGlite y en PostgreSQL 16 por **huella estructural**: tras revertir, la estructura es idéntica a la anterior a M-CORE.

## 8. Cableado
- `nube/funcion.ts`: bloque `FEL_CORE=1` con las mismas guardas que el resto (apagado por defecto; exige `FEL_AUTH=supabase`; se niega a arrancar sin la propuesta M-CORE o con configuración inválida, sin imprimir la clave); `core.envolver(auth)` atiende `/api/core/pase` **antes** de exigir sesión; `extras.core` (gancho ya existente de `crearApi`) hace de guardia y atiende `/api/core/vinculos*`. **No importa** el trabajador ni nombra la credencial de sistema (guardas estáticas, `tests/core_servidor_test.ts`; `tests/secreto_sistema_test.ts` sigue en verde).
- `nube/sistema.ts` + `src/sistema.ts`: el `tick` ejecuta además `tickCore` si `FEL_CORE=1` (opción `core` del manejador; respuesta solo con conteos; sin ella, idéntica a la de siempre).
- `servidor.ts` (local de cookies propias): con `FEL_CORE=1` **se niega** (no hay Supabase Auth); en local se usa `tests/servidor_core.ts` (GoTrue y CORE simulados).
- `src/api.ts`: sin cambios (el gancho `extras.core` ya existía).

## 9. Archivos y pruebas
Código: `src/core_sdk.ts` (sin cambios), `src/core_modulo.ts` (reescrito), `src/core_aprovisionar.ts` (trabajador), `web/js/core_pase.js` y `web/js/core_vinculos.js` (nuevos), cambios mínimos en `web/js/main.js`, `nube/funcion.ts`, `nube/sistema.ts`, `src/sistema.ts`, `servidor.ts`. SQL: `propuesta/M-CORE_integracion_core.sql` (v2) y `M-CORE_reversion.sql`, `reversion-M-L.sql` (nueva: la cadena la necesitaba), pruebas `prueba-core.sql` y `prueba-core-roles.sql`; correcciones de exactitud a `reversion-M-W.sql` y `reversion-M-Q.sql` y a la cuenta de `prueba-rol-app.sql` (ver `CADENA-DE-MIGRACIONES.md`). Herramientas: `tools/cadena-migraciones.sh` (+ `.lista`, `cadena-huella.sql`), `tools/mutaciones-core.sh`.
Pruebas (todas locales y simuladas):
| Prueba | Qué cubre |
|---|---|
| `deno test -A tests/core_modulo_test.ts` (15) | traducción y paridad con la base; pase correcto (sesión real, cookies, permisos exactos, sin contraseña); pase reutilizado / verificador incorrecto / ajeno / sin cabecera / otro origen; firma ajena, clave revocada, nonce y cuerpo alterado; escalada por mapeo; cuentas ajenas; convivencia con la MFA por rol (M-Y2); persona sin vínculo → solicitud → aprobación (aal2) → trabajador → entra → revocar; caché sin consultas redundantes; revocación (permiso, persona, empresa, módulo, sin tráfico, CORE caído); **sesión con `FEL_CORE` apagado**, `fel_core_apagar`; arrendamiento y techo; contraseña efímera; aislamiento A/B; configuración. |
| `deno test -A tests/core_aprovisionar_test.ts` (4) | aprovisionamiento, idempotencia, fallos sin dejar nada a medias, privilegios y reversión. |
| `deno test -A tests/core_servidor_test.ts` (4) | servidor como **proceso**, `nube/funcion.ts` (guardas de arranque), `tick` de `nexa-sys`, guardas estáticas. |
| `node tests/e2e_core.cjs` | **navegador** (PC 1100 y móvil 390): entrada por pase sin contraseña, fragmento quitado, cookies, solicitud, aprobación solo con aal2, revocación, reutilización. |
| `bash tools/cadena-migraciones.sh todo` | cadena completa en PostgreSQL 16: aplicar con verificación, reversión inversa con huella, reaplicar; incluye `prueba-core.sql` y las pruebas **como `nexa_app` y `nexa_sys`** con conexión real. |
| `bash tools/mutaciones-core.sh` | 22 defectos introducidos a propósito (SQL y TypeScript): cada uno debe hacer fallar una prueba. |

## 10. Qué falta verificar en hospedado (`nexa-fel-test`; nada de esto se probó aquí)
1. **Escritura de `auth.users.encrypted_password` por una función `SECURITY DEFINER` de `postgres`**, que GoTrue acepte el bcrypt de `extensions.crypt(…, gen_salt('bf'))` en `POST /token?grant_type=password`, que `email_confirmed_at` sea suficiente y que `delete from auth.sessions` cierre la sesión (el simulador reproduce lo documentado, no la versión desplegada). Si algo difiere, esta es la pieza a ajustar (el resto del diseño no cambia).
2. **Límites de GoTrue**: las entradas por pase cuentan en los límites de inicio de sesión por IP (todas salen de la función); medir con carga real y, si hace falta, pedir un aumento al proyecto.
3. Aplicar M-CORE (procedimiento autorizado, con respaldo) y comprobar con conexiones reales `nexa_app`/`nexa_sys` (en local ya se hizo con roles reales de PostgreSQL 16).
4. Registrar en CORE la clave **pública** de FEL (`api.pla_modulo_clave_registrar('fel', kid, pública)`); la privada solo como secreto de **ambas** funciones (usuarios y sistema; nunca en el repositorio).
5. Pasarela `core-modulos` real: reloj (±60 s), latencia, 429; módulo `fel` activo en CORE; medir la latencia de revocación real (la de §5 es la de diseño).
6. Con **varias instancias** de la función: el caché de concesión es por instancia (otra instancia pregunta a la base una vez por sesión); medir.
7. Prueba con CORE real (navegador real → `api.pase_emitir` → FEL) y que CORE entregue la URL de entrada con el fragmento `#/core?p=…&v=…`.
8. Decidir con el propietario: `aal` de CORE en la concesión (§0), `FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN`, TTL/arrendamiento/techo.

## 11. Riesgos residuales (honestos)
- **El camino de la contraseña efímera es la pieza que depende de internos de Auth** (§10.1); está acotada (20 s, un solo uso, borrada, cuenta exclusiva) pero no verificada contra GoTrue real.
- Un servidor de usuarios comprometido **con su clave privada y su conexión de base** puede canjear pases **válidos** que le lleguen y, hasta el techo, abrir sesiones de personas ya vinculadas con permisos dentro de la lista permitida; después el sistema debe confirmar con CORE. Mitigación: `api.pla_modulo_clave_revocar` en CORE (efecto inmediato), rotación de `kid`, techo corto.
- **Hay una dependencia dura del trabajador**: sin `nexa-sys` ciclando, las sesiones de CORE mueren al llegar el techo (fallo cerrado, documentado).
- Dentro del TTL una revocación no se ve en rutas no sensibles (latencia documentada; baja `FEL_CORE_TTL_S` si hace falta).
- La membresía de una persona de CORE se **sobrescribe con los permisos de su último pase** (la de más de una pestaña): si CORE la reduce, las demás sesiones pierden de inmediato; si la amplía, las anteriores ganan lo mismo hasta su siguiente verificación (que las cierra por permisos distintos).
- Convivencia con la política de cuentas en paralelo (M-Y2: MFA obligatoria **por rol**): las personas de CORE reciben **solo** el rol `emisor` o `lector` (la base nunca les da `propietario` ni `administrador`) y se probó, con `exigirMfaRol` encendido y M-Y2 aplicada, que **no** se les fuerza un TOTP propio; si M-Y2 cambiara su definición de rol administrativo para incluir `emisor`, esas personas tendrían que inscribir TOTP (la prueba lo detectaría).
- **La gobernanza local de FEL no se bloqueó:** un propietario de FEL con aal2 puede editar desde «Usuarios» la membresía de una persona de CORE (rol/permisos extra); se **sobrescribe en el siguiente pase** y no la ve el arrendamiento (que compara con lo que dice CORE). Si se quiere que CORE sea la única autoridad de esas personas, falta un disparador en `miembros` que rechace los cambios de cuentas vinculadas fuera de las funciones de M-CORE (pendiente; no es parte del contrato de CORE).
- El inicio de sesión **por contraseña** de FEL sigue existiendo para las cuentas normales; las cuentas de CORE no lo tienen.
