# Política de autenticación por rol y por sensibilidad (M-Z2 y M-Z3)

Estado: **PROPUESTA preparada y probada en LOCAL/SIMULADO** (PostgreSQL temporal con la cadena completa). **No se aplicó en `nexa-fel-test`, ni en `nexa-demo`, ni en CORE, ni en producción.** Aplicar M-Z2/M-Z3 **no cambia ningún comportamiento**: las reglas nuevas nacen APAGADAS. Esta parte es solo la BASE DE DATOS; el servidor (envío del código de correo, cookie de dispositivo) y la interfaz son un trabajo aparte y siguen sin hacerse.

## 1. Decisión que implementa
| Perfil | Entrada | Operaciones sensibles |
|---|---|---|
| Facturadores, cajeros, operativos (`emisor`, `lector`) | Correo y contraseña. Sin TOTP obligatorio. | El `emisor` **certifica** (y declara el consentimiento TEST del correo) con `aal1`. Nada más. |
| Administrador y propietario de empresa | Contraseña. | **Reforzada** (código reciente enviado al correo, **no es aal2**) o `aal2` real, según la operación. TOTP sigue disponible; ya no se les OBLIGA a inscribirlo si la regla está encendida. |
| Administrador maestro / plataforma | TOTP obligatorio (sin cambios). | `aal2` real. Ni el código de correo ni la excepción del emisor le sirven. |

## 2. Niveles y clases
- `aal1`: sesión viva de Supabase Auth (contraseña o pase de CORE).
- **Reforzada**: el JWT trae, en `amr`, el método `otp` con un instante dentro de la ventana (`auth_reforzada_ventana_min`, 10 por omisión, tope 60) y la sesión sigue viva (`fel__sesion_viva`). **No se presenta ni se calcula como `aal2`**: `fel__aal2()` no cambió.
- `aal2`: factor MFA real, token y sesión guardada (M-L), intacto.

Clases que declara cada envoltorio `api.*` (`fel__exigir_nivel(clase)`):

| Clase | Qué acepta | Operaciones |
|---|---|---|
| `aal2` (todo lo no reclasificado) | solo `aal2` real | anulaciones (`anulacion_iniciar`, `anulacion_simulada_iniciar`), canales (`canal_configurar`), credenciales y suspensión de Digifact (`digifact_*`), emisor (`emisor_guardar`, `emisor_aprobar`), agentes (`agente_codigo_crear`, `agente_revocar`), conciliación (`conciliacion_decidir`), autorización de órdenes (`orden_confirmacion_autorizar`), vínculos de CORE (`core_vinculo_decidir`), accesos excepcionales de plataforma (`pla_acceso_*`) |
| `administrativa` | `aal2` real, o reforzada **de propietario/administrador** (regla `auth_reforzada_correo` = 1) | usuarios (`miembro_actualizar`, `invitacion_registrar`, `invitacion_registrar_est`, `invitacion_revocar`), datos de la empresa, establecimientos, asignaciones, tipos de empresa, traslado de borradores, destinatarios y configuración del correo, logotipo |
| `fiscal_emision` | `aal2` real, o el rol `emisor` con `aal1` (regla `auth_emisor_certifica_aal1` = 1), o reforzada de propietario/administrador | `certificacion_iniciar`, `certificacion_solicitar`, `correo_consentir` |
| `sin_emisor_aal1` | igual que antes para todos, **excepto** el `emisor` con `aal1` cuando su excepción está encendida | todo `api.X` cuyo paso interno `fel_op_X` exige `fiscal.certificar` y no es de emisión: hoy `operacion_desconocida` y `operacion_resolver` (se detecta por catálogo, no por lista) |

El permiso `fiscal.certificar` **no lo tiene el rol `emisor` de origen** (solo `fiscal.ver`): lo concede `activacion-M-Z2-emisor.sql` junto con la regla, y `desactivacion-M-Z2-emisor.sql` lo retira. La excepción no es un cambio de permisos oculto: son dos pasos explícitos y reversibles.

## 3. Lo que NO cambia (y se comprueba)
- **Ninguna política RLS ni tabla existente**: la cadena compara las líneas `P|` y `T|` de la huella estructural antes y después de M-Z2 y deben ser idénticas; M-Z3 no quita ni modifica ninguna política (solo agrega las de su tabla).
- **Solo cambian las funciones previstas**: la cadena falla si cambia cualquier otra función además de los 22 envoltorios reclasificados, `fel__rol_exige_mfa` y lo nuevo.
- Aislamiento multiempresa, permisos por rol, sesión viva, auditoría y límites siguen decidiendo igual: este cambio solo mueve QUÉ NIVEL acepta cada envoltorio.
- Con ambas reglas en 0, `fel__exigir_nivel` responde **el mismo mensaje exacto** que `fel__exigir_aal2`.

## 4. Dispositivos reconocidos y sesiones (M-Z3)
- Tabla `public.dispositivos_reconocidos`: solo la **huella SHA-256** (64 hex) de un identificador aleatorio que guarda el navegador. Sin IP, sin agente de usuario y sin el valor. RLS activada (propias, de la empresa con `usuarios.gestionar` y `sesion_viva` restrictiva), sin privilegios directos: todo por funciones.
- `api.dispositivo_registrar(huella, etiqueta)`: **exige `aal2` real o reforzada vigente en ese momento**; caduca (90 días por omisión, 1–365); máximo 5 por persona (parámetros).
- `api.dispositivo_comprobar(huella)`: dice si es de la persona, vigente y no revocado. **Nunca es un nivel**: `fel__exigir_nivel` no lo mira, así que un dispositivo reconocido no sustituye a la reforzada ni a `aal2`; solo permite al servidor **omitir la verificación adicional del ingreso**. «No utilizar cookies permanentes como sustituto de la autenticación reforzada»: la cookie solo identifica el dispositivo; la sensibilidad de la operación sigue decidiéndose por el nivel del JWT.
- `api.dispositivos_listar()`, `api.dispositivos_empresa_listar()` (solo con `usuarios.gestionar`; sin huellas), `api.dispositivo_revocar(id)` (la persona los suyos siempre; el administrador los de su empresa con nivel administrativo; otra empresa ni siquiera ve que existe).
- `api.sesiones_revocar(usuario, dispositivos)`: borra **todas** las sesiones de Auth de esa cuenta (la sesión viva de M-L deja de valer al instante) y revoca sus dispositivos; exige `usuarios.gestionar` y nivel administrativo; **se niega** si la cuenta pertenece a más de una empresa o a la plataforma. Auditado (`acceso.sesiones_revocadas`).
- Auditoría con `acceso.dispositivo_registrado`, `acceso.dispositivo_revocado` y `acceso.sesiones_revocadas`, sin huellas en los datos.

## 5. Pruebas (todo LOCAL/SIMULADO)
- `prueba-nivel-autenticacion.sql`: APAGADO (mensaje exacto de antes; emisor y propietario con código de correo bloqueados), excepción del emisor ENCENDIDA con el script de activación real (certificar sí; 12 operaciones restringidas no; lector, propietario y administrador con `aal1` siguen en `aal2` real; emisor de otra empresa solo cambia de nivel, no de alcance), reforzada ENCENDIDA (vale solo para propietario/administrador; amr viejo, futuro, malformado, método `password`/`recovery`/`totp` en un token `aal1`, sin sesión viva o con ventana excedida **no** valen; la ventana es configurable con tope de 60 min), plataforma intacta, `mfa_operaciones_sensibles = 0` como antes, desactivación completa, catálogo (ningún envoltorio con `fiscal.certificar` sin clase; las clases están solo donde corresponde; privilegios).
- `prueba-dispositivos.sql`: esquema sin acceso directo, registro con verificación reciente, caducidad, límite, listar/revocar propios y de empresa, aislamiento entre empresas, revocación de sesiones (al instante, sin tocar otras cuentas), cuenta con dos empresas, sesión no viva y `anon`.
- **Mutaciones** (cada una debe romper la prueba; la cadena falla si alguna NO se detecta): excepción del emisor para cualquier rol; sin la exclusión `sin_emisor_aal1`; ventana ignorada; reforzada con método `password`; reforzada sin sesión viva; emisor obtiene reforzada; la clase `aal2` acepta reforzada; clases administrativas aceptan emisor; política de MFA que obliga al emisor con `fiscal.certificar`.
- Cadena completa `bash tools/cadena-migraciones.sh todo`: aplica, **revierte en orden inverso con huella estricta** y reaplica; las pruebas anteriores (identidad de Auth, parámetros, correo M-X/M-X2, logotipo, cuentas M-Y2) siguen en verde tras M-Z2.

## 6. Activación por fases (todas reversibles; nada se activa solo)
0. Aplicar M-Z2 y M-Z3 (cadena): sin cambio de comportamiento.
1. **Excepción del emisor**: `psql --single-transaction -f activacion-M-Z2-emisor.sql`. Reversión: `desactivacion-M-Z2-emisor.sql`.
2. **Reforzada**: `update plataforma_parametros set valor = 1 where clave = 'auth_reforzada_correo'` — **solo cuando el servidor ya sepa pedir y canjear el código de correo**; antes no hay ningún modo de obtener `amr = otp` y nadie podría cumplirla (los administradores seguirían en `aal2` real, pero ya no se les obligaría a inscribir TOTP al entrar: no encender hasta tener el flujo del código).
3. Dispositivos: el servidor decide cuándo usarlos (parámetro de servidor `FEL_AUTH_DISPOSITIVOS`, aún no existe).
Reversión de todo: `reversion-M-Z3.sql` (se niega con dispositivos vigentes) y `reversion-M-Z2.sql` (devuelve cada envoltorio a `fel__exigir_aal2` con el texto exacto y restaura `fel__rol_exige_mfa` de M-Y2).

## 7. Compatibilidad con CORE y otros módulos
- CORE: sus personas reciben solo `emisor` o `lector` y entran con sesión real de Auth `aal1`; con la excepción del emisor encendida pueden certificar sin que CORE entregue `aal` (el contrato sigue abierto en `INTEGRACION-CORE.md` §0). Dar acceso a vínculos de CORE sigue en `aal2` real.
- HOTEL, POS, COLEGIOS, OPERACIONES: cada producto tiene **su propio proyecto de Supabase**; no se comparten tablas. La política es **una plantilla única de SQL** (`fel__exigir_nivel`, `fel__reforzada`, `dispositivos_reconocidos`, `api.dispositivo_*`) cuyos nombres no llevan el prefijo del producto salvo `fel__`/`fel_`, que cada producto reemplazaría por el suyo al copiarla; la lista de operaciones por clase es la única parte propia de cada producto. El servidor (BFF) debería resolver el flujo del código de correo y de la cookie de dispositivo **una sola vez** en un módulo de autenticación común, no por módulo.

## 8. Riesgos
- **Correo comprometido = administrador comprometido** (si la reforzada es el único factor): mitigar con dispositivo nuevo, ventana corta, aviso por correo y TOTP para lo más sensible (anulaciones, canales, credenciales siguen en `aal2` real y NO aceptan reforzada).
- El emisor con `aal1` que certifica queda cubierto por los límites de operación y la auditoría, pero un robo de su contraseña permite emitir (en TEST, sin valor fiscal). Es la decisión del propietario.
- `fiscal.certificar` también da, por diseño de M-X2, declarar el consentimiento TEST del correo (clase de emisión); y `operacion_resolver`/`operacion_desconocida` quedan excluidas del emisor `aal1`.
- La política de MFA obligatoria (`mfa_requerida`) cambia para el emisor con la excepción y para propietario/administrador con la reforzada: el servidor ya la lee de `api.mi_persona`, pero la interfaz debe ofrecer inscribir TOTP "cuando una operación lo exija".
- Un reconocimiento de dispositivo mal usado por el servidor podría saltar la verificación del ingreso; por eso es solo ingreso, nunca nivel.

## 9. NO verificado (pendiente en `nexa-fel-test` u otros)
- Que Supabase real incluya `amr` con método `otp` y su instante en el JWT tras canjear el código de correo (`/verify` tipo `email`), y que ese claim se conserve al renovar el token. La base lo lee del claim; **hay que comprobarlo con una sesión real**. Si no fuera así, la reforzada no se puede cumplir y la regla debe quedar apagada.
- Que el rol que ejecuta las funciones DEFINER pueda borrar filas de `auth.sessions` en el proyecto real (`api.sesiones_revocar`); en local sí.
- El servidor: pedir y canjear el código de correo (Supabase Auth OTP por correo, con los límites y la plantilla del correo de autenticación), la cookie del dispositivo y la interfaz de dispositivos y sesiones. Hoy el plan Free con el SMTP integrado no permite cambiar plantillas y limita el envío; se evalúa aparte (Brevo u otro).
- Que la certificación completa hospedada (delegación a `nexa-sys`, Digifact TEST) siga funcionando con el emisor `aal1`; la regla de nivel solo gobierna el paso `api.*` con el JWT de la persona.

## 10. Decisiones abiertas
1. ¿Encender la excepción del emisor en `nexa-fel-test` antes que la reforzada? (recomendado: sí, es independiente y no necesita servidor nuevo.)
2. Ventana de la reforzada (10 min) y caducidad/cantidad de dispositivos (90 días / 5).
3. ¿Los administradores de empresa conservarán TOTP **opcional** o se retira la inscripción obligatoria solo cuando exista el flujo del código?
4. ¿`operacion_resolver` y `operacion_desconocida` deben pasar a `administrativa` en lugar de `aal2`-implícito? (hoy solo se excluye al emisor `aal1`; el resto igual que antes.)

## 11. Verificación hospedada (nexa-fel-test) — procedimiento y estado
Las fases del flujo `fel-hospedado.yml` (entorno `fel-test`, aprobaciones desactivadas por el propietario; **solo `nexa-fel-test`**, sin costos, sin certificación fiscal de producción, sin correo a terceros):

| Fase | Qué hace | Interruptor / reversión |
|---|---|---|
| `politica` | Aplica M-Z2 y M-Z3 en la cadena remota (`FEL_CADENA_REMOTO_POLITICA=1`, idempotente), fija ventana 10 min / dispositivos 90 días y 5 por persona, y ejecuta `activacion-M-Z2-emisor.sql` (el emisor certifica con aal1). La reforzada por correo sigue **apagada**. | `politica-revertir` ejecuta `desactivacion-M-Z2-emisor.sql` |
| `emisor-aal1` | Crea (idempotente) personas de prueba en Supabase Auth real (`@nexa-test.example`, contraseña derivada de la semilla, nunca impresa): emisor A, administrador A, emisor B. Con los **claims reales** de cada sesión evalúa, por función de la base, qué rechaza el nivel (dentro de una transacción que se deshace) y el aislamiento por RLS; luego recorre la **página real** (BFF): el emisor entra sin TOTP, crea un borrador de PRUEBA, lo revisa, lo prepara y **certifica en Digifact TEST sin correo**; el administrador sin factor no entra. | exige la excepción activa; no cambia nada permanente salvo las personas de prueba |
| `amr` | Contrato real de Supabase Auth sobre `amr` (ver §11.2). Cambia **temporalmente** `auth_reforzada_correo` y la ventana y los **restaura siempre**. | sin efecto permanente |
| `smtp` / `smtp-revertir` | Aplica (o retira) un SMTP propio del correo de **autenticación** (p. ej. Brevo) con tope de correos por hora (20 por omisión). **No contrata nada**: usa los secretos opcionales `FEL_TEST_SMTP_*` solo si el propietario los carga. El correo de facturación sigue siendo solo de Digifact. | `smtp-revertir` vuelve al servicio integrado |
| `limites` | Solo lectura: proyecto, estado y complementos de pago seleccionados (si la API lo permite). | — |

### 11.1 Límites de consumo
Este flujo **nunca cambia el plan ni contrata complementos**; el plan Free no tiene sobrecargos automáticos. Los límites de correo de Auth son los del servicio integrado hasta que el propietario configure un SMTP propio (fase `smtp`, con tope conservador); las solicitudes repetitivas ya están limitadas por persona y por IP en el servidor (recuperación, MFA, enlaces). La alerta de consumo la define el propietario en el panel de Supabase (no se automatiza ni se amplía sola).

### 11.2 Resultados: REAL vs SIMULADO
- **SIMULADO / local (`bash fel/tools/test-hospedado.sh`):** las cinco fases corren contra PostgreSQL local y una API de gestión falsa (personas por SQL, sesión viva fabricada en la base local, sin Auth ni Digifact). Comprueban: `politica` aplica y activa con los valores aprobados y es idempotente; la matriz por función (solo la emisión pasa el nivel con aal1; el administrador aal1 no obtiene nada); `smtp` no imprime la clave y rechaza topes absurdos; todo es reversible.
- **REAL (nexa-fel-test, ejecutado por el flujo `fel-hospedado.yml`):**
  - `politica`: M-Z2, M-Z3 y M-Z4 aplicadas; excepción del emisor ACTIVA; reforzada por correo APAGADA (ventana 10 min); dispositivos 90 días y 5 por persona; **M-Z5** (`operacion_resolver`/`operacion_desconocida` exigen aal2 real: antes no exigían ningún nivel al administrador con aal1), **M-Z6** (el emisor completa el ciclo: revisar y reenviar por correo; sin administración) y **M-Z7** (`nexa_app` lee `fel_tipos_dte`, que el disparador de tipos consulta al PREPARAR; SELECT y política mínima) aplicadas con su prueba.
  - `emisor-aal1`: con los claims REALES de Supabase, el emisor con aal1 pasa las 3 operaciones de emisión y la base rechaza las otras 39 de las 42 sensibles; el administrador con aal1 no obtiene ninguna; el emisor de A no ve filas de B por RLS. Por la página real: entra sin TOTP, ve solo su empresa, un documento inexistente y uno de OTRA empresa responden el MISMO 404 genérico (también al cambiar su estado), crea → revisa → prepara → **certifica en Digifact TEST con aal1 (sin correo)**, descarga XML y PDF, y certificar de nuevo no reenvía. Un administrador sin factor no entra.
  - `totp-aal2` (persona de prueba propietaria): contraseña → pide inscribir TOTP → inscripción (clave y QR) → código calculado desde la clave → **JWT real con `aal=aal2`, `amr=[totp,password]` y `session_id`** (cierra W0·3) → crea, revisa, prepara y **certifica en Digifact TEST con aal2 (sin correo)** → XML/PDF → factor eliminado. Hallazgo del contrato real: `totp.qr_code` es el SVG CRUDO (≈ 360 KB, con un comentario `<!-- Generated by SVGo -->`), no un `data:`; el servidor lo entrega en base64 (≈ 480 KB) y el cliente lo muestra.
  - `cuenta`: la cuenta real del propietario sigue vinculada como `propietario` de la Empresa A (membresía y perfil activos) y no tiene ningún factor TOTP (cero pendientes); su contraseña no se tocó.
- **NO verificado en hospedado (mejoras comerciales, §12):** fase `amr` (refuerzo por código de correo: método real, renovación del token, ventana, sesión revocada), dispositivos reconocidos, SMTP/Brevo y límites de correo. Bloqueo conocido para la fase `amr`: el token de gestión actual no puede leer la llave de servicio (falta el permiso de lectura de llaves/secretos); la fase usa el camino por SQL.

## 12. Servidor e interfaz: código de correo, dispositivos reconocidos, sesiones y límites del correo de autenticación
Estado: **código y pruebas LOCALES/SIMULADAS** (Supabase Auth simulado + base PostgreSQL local con M-Z2/M-Z3/M-Z4). **Nada se aplicó ni se ejecutó en `nexa-fel-test`**; todo nace APAGADO. Módulo: `demo-facturacion/src/auth_refuerzo.ts` (reutilizable: no sabe nada de facturación; la política vive en la base) acoplado al BFF de `auth_supabase.ts`/`auth_cuentas.ts` **sin un segundo sistema de autenticación**: usa la misma sesión de Supabase Auth y las mismas rutas `/api/auth/*`.

### 12.1 Interruptores (todos APAGADOS por omisión)
| Interruptor | Dónde | Efecto |
|---|---|---|
| `auth_reforzada_correo` = 1 | base (M-Z2) | la base acepta `amr=otp` reciente para las operaciones administrativas y deja de OBLIGAR a propietario/administrador a inscribir TOTP |
| `FEL_AUTH_REFUERZO=1` | función `nexa-api` | el servidor ofrece/exige el código del correo (rutas `refuerzo/*`) y el paso del ingreso en dispositivo nuevo |
| `FEL_AUTH_DISPOSITIVOS=1` | función `nexa-api` | rutas de dispositivos y reconocimiento del dispositivo |
Con la regla de la base apagada y el servidor encendido (o al revés) no se pide ningún código y todo sigue como antes (se prueba). **Orden de activación:** M-Z2/M-Z3/M-Z4 aplicadas → SMTP propio de Auth (el integrado de Supabase solo manda 2/hora y solo al equipo; ver `AUTH-CORREO-SMTP-BREVO.md`) → `FEL_AUTH_REFUERZO`/`FEL_AUTH_DISPOSITIVOS` → `auth_reforzada_correo = 1`. Hasta que el flujo esté validado con una sesión REAL, **TOTP sigue siendo obligatorio** para los administradores (decisión del propietario): no se enciende `auth_reforzada_correo`.

### 12.2 Política por rol (lo que implementa el servidor)
| Perfil | Ingreso | Código de correo | Dispositivo reconocido |
|---|---|---|---|
| `emisor`, `lector` (operativos) | correo y contraseña | **no aplica** (la ruta responde 403 `sin_refuerzo`) | solo informativo (registrar exige verificación reciente que ellos no tienen) |
| `propietario`/`administrador` **con TOTP** | contraseña + código de la aplicación | `409 usa_totp`: manda TOTP | opcional tras aal2 |
| `propietario`/`administrador` **sin TOTP**, regla encendida | contraseña **+ código de correo en dispositivo nuevo** | sí | exime solo el código DEL INGRESO |
| plataforma / administrador maestro | contraseña + TOTP obligatorio (sin cambios) | `403 sin_refuerzo` | — |

### 12.3 Flujo y contrato con Supabase Auth
`GET /api/auth/nivel` · `POST refuerzo/solicitar` · `POST refuerzo/verificar` · `GET dispositivos`, `dispositivos/empresa` · `POST dispositivos/registrar`, `dispositivos/revocar` · `POST sesiones/revocar` · `GET correo/estado`.
1. **Ingreso pendiente.** Administrador sin TOTP, regla encendida, sin `amr=otp` en el JWT y sin dispositivo reconocido ⇒ `login`/`/api/sesion` responden `refuerzo_requerido`; `/api/estado` y **todas** las rutas de cuenta (inscribir TOTP, cambiar contraseña, invitar, registrar dispositivo) responden 403 hasta confirmarlo. Falla CERRADO si la base no contesta.
2. **Solicitar.** El correo es el de la SESIÓN (se lee de Auth; cualquier dirección que mande el cliente se ignora). **Antes** de pedirlo a Auth se reserva cupo en la base (`api.auth_correo_reservar`, M-Z4). Sin M-Z4 o sin base no se pide nada (falla cerrado). Respuesta genérica sin código.
3. **Canjear.** `/verify` tipo `email` crea una sesión **NUEVA** del usuario. Antes de aceptarla se comprueba: mismo `sub` que la sesión que pidió el código (si no, se revoca la nueva y el mensaje es el genérico), `amr` con método `otp` y antigüedad ≤ 120 s en el JWT que firmó Auth (si no, `502 refuerzo_no_disponible`, se revoca la nueva y **no se finge nada**), y la base reconoce a la MISMA persona/empresa/rol con esa sesión. Solo entonces se reemplazan las cookies y se **revoca la sesión anterior** (no queda una sesión hermana viva).
4. **Qué ata el código.** Al **usuario** (el correo de la sesión; un código de otra cuenta no sirve) y a la **sesión** (nace una nueva y la vieja se revoca). **No** se ata a una operación concreta: la base decide por CLASE de operación (`fel__exigir_nivel`) dentro de la ventana de 10 minutos; las anulaciones, canales y credenciales siguen pidiendo `aal2` real aunque haya un código reciente. Esta limitación es deliberada y está documentada.
5. **Renovar no rejuvenece.** El instante del código vive en `amr` y Auth lo conserva al renovar el token (se prueba en el simulador, que reproduce ese comportamiento); la base compara contra ESE instante y nunca contra la emisión del token. **Debe confirmarse con Supabase real** (ver §12.8).
6. **No es aal2.** Respuestas y pantallas lo dicen ("no equivale a la verificación en dos pasos con aplicación"), `aal2:false` en `nivel`, y la auditoría usa el evento ya permitido `mfa_ok` con `factor=correo` y `aal=aal1` (sin cambiar la lista de eventos de la base).
7. **Intentos.** 5 canjes por minuto por persona y por IP; Auth invalida un código tras 5 fallos; un código es de un solo uso; incorrecto/vencido/usado/inventado dan EL MISMO mensaje.

### 12.4 Dispositivos reconocidos
Cookie `fel_dv` (HttpOnly, SameSite=Strict, Secure, 90 días) con un identificador aleatorio de **256 bits**, nuevo en cada registro (sin fijación); en la base solo el SHA-256. **Nunca sustituye autenticación**: sin sesión de Auth no sirve de nada; reconocido solo exime del código **del ingreso**; la operación sensible sigue pidiendo reforzada/aal2 vigente; registrar exige verificación reciente (lo comprueba la base); máximo 5; caducidad 90 días; revocación inmediata (propia, o por el administrador de la empresa) que además borra la cookie del navegador. Cookie robada sin contraseña, de otra persona o inventada **no se reconoce** (se prueba).

### 12.5 Sesiones
«Cerrar mis otras sesiones» (Auth `scope=others`). El propietario/administrador cierra **todas** las sesiones y revoca los dispositivos de una persona de **su** empresa (`api.sesiones_revocar`, M-Z3): exige permiso de gestión de usuarios y nivel administrativo vigente; se niega para cuentas de otra empresa, de varias empresas o de la plataforma; el emisor no puede. Efecto inmediato (la sesión viva de la base deja de valer).

### 12.6 Límites y alertas del correo de autenticación (M-Z4)
Por omisión (conservadores, por debajo de los topes de Supabase 30/hora con SMTP propio y de Brevo 300/día): **3/hora y 10/día por persona, 100/día en todo el proyecto**, espera creciente entre solicitudes (30 s, 60 s, 120 s… tope 15 min). La base cuenta ANTES de pedir (aunque Auth falle: conservador); alerta al **80 %** del tope diario (evento de auditoría una vez al día + estado `alerta` visible para la administración + `authCorreos` en el `tick` de `nexa-sys` con salud «atención» y motivo `correo_autenticacion`); **bloqueo seguro al 100 %** (mensaje «envío en pausa por hoy», sin cifras para el cliente). **No hay ampliaciones automáticas:** nada cambia de plan, de SMTP, de topes ni genera gasto; subir un tope es un `UPDATE` de parámetro o un cambio en el proveedor que decide el propietario. Los parámetros son internos (no salen de la base) y las cifras del proyecto solo las ve la plataforma.

### 12.7 Pruebas (todo SIMULADO/LOCAL)
- `tests/auth_refuerzo_test.ts` (7 pruebas, Deno): ingreso pendiente y canje; abusos (código incorrecto/de otra persona/reutilizado/vencido, fuerza bruta, sin sesión, espera y límites); contrato con Auth (sin `amr`, sesión de otra cuenta, renovar no rejuvenece, ventana vencida); apagado por omisión, TOTP manda, plataforma/emisor/lector no usan el código; dispositivos (cookie, huella, robada/ajena/inventada/revocada, máximo 5, aislamiento por empresa); sesiones (otras sesiones, administrador, otra empresa, plataforma, rol, verificación vencida); límites M-Z4 (topes, alerta, bloqueo, estado, tick). Verifican además que ningún código, token ni identificador de dispositivo aparece en respuestas de error, registros ni auditoría.
- `tests/e2e_refuerzo.cjs` (Playwright, PC 1100 y móvil 390): pantalla «Confirma tu ingreso», código malo/bueno, cookie del dispositivo HttpOnly, «Mi cuenta → Seguridad» (nivel, dispositivos, sesiones, empresa), revocación inmediata, ingreso sin código desde el dispositivo reconocido, emisor sin código.
- `prueba-auth-correos.sql` (M-Z4) dentro de `bash tools/cadena-migraciones.sh todo` (aplica, revierte con huella estricta y reaplica; M-Z4 no cambia ninguna política existente).
- Se mantienen en verde las pruebas de cuentas y de acceso (`auth_cuentas_test.ts`, `auth_supabase_test.ts`, `e2e_auth_cuentas.cjs`, `e2e_auth_supabase.cjs`).

### 12.8 NO verificado (requiere `nexa-fel-test` con SMTP real)
1. Que el JWT REAL de Supabase traiga `amr` con `method: "otp"` y su instante tras `/verify` tipo `email`, y que lo **conserve** al renovar el token (la base y el servidor se apoyan en eso; si no se cumple, el servidor responde `502 refuerzo_no_disponible` y la regla debe quedar apagada).
2. Que `/auth/v1/otp` con `create_user:false` entregue un código de 6 dígitos con la plantilla del proyecto (hoy el plan Free con el correo integrado ni permite editar plantillas ni entrega a usuarios reales) y la vida real del código.
3. Que `/verify` devuelva una sesión nueva (así lo asume el servidor y lo documenta Supabase) y que revocar la sesión anterior con `/logout` sea suficiente.
4. Que el rol que ejecuta `api.sesiones_revocar` pueda borrar `auth.sessions` en el proyecto real.
5. Entregabilidad, tiempos y filtros de spam del SMTP elegido (Brevo no está contratado ni activado).

### 12.9 Decisiones abiertas
Vida del código (la de Auth, 1 h por omisión: conviene bajarla a 10 min en el panel de Auth cuando haya SMTP), etiqueta/mensaje del correo, si se avisa por correo a la persona de cada dispositivo nuevo (no implementado), y cuándo apagar la obligatoriedad de TOTP para administradores (solo tras validar §12.8).

## 12. Separación: INDISPENSABLE para las pruebas reales vs. mejoras para el lanzamiento comercial
**Indispensable ahora (nexa-fel-test, prueba real con Digifact TEST):** Supabase Auth estándar (contraseña) con **TOTP real donde el rol lo exige** (propietario/administrador/plataforma), sin mecanismos nuevos de autenticación; el refuerzo por correo, los dispositivos reconocidos y el SMTP propio quedan **APAGADOS** y sin tocar. El emisor con aal1 certifica (M-Z2 + activación) y completa el ciclo sin administrador (M-Z6); `operacion_resolver`/`operacion_desconocida` exigen aal2 real (M-Z5). Fase `totp-aal2` del flujo hospedado: con una persona de PRUEBA recorre TOTP real (QR + clave → código calculado desde la clave → aal2 en el JWT real → certificar en Digifact TEST sin correo → quitar el factor). La fase `cuenta` verifica que la cuenta real del propietario siga vinculada con rol propietario y elimina solo las inscripciones TOTP **sin verificar** (nunca un factor verificado ni la contraseña).
**Mejoras para el lanzamiento comercial (NO se ejecutan ahora):** verificación fina de `amr` y del refuerzo por código de correo (fase `amr`, preparada), dispositivos reconocidos y su pantalla de administración (M-Z3), SMTP/Brevo (fases `smtp`/`smtp-revertir`, preparadas y apagadas), límites y alertas de consumo del correo de autenticación (M-Z4), y el resto de las auditorías de la §9.
