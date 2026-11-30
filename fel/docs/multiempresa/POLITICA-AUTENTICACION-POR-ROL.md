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
