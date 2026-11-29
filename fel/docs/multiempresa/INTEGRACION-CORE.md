# NEXA FEL como módulo remoto de NEXA CORE (código `fel`)

Estado: **preparado y probado SOLO en local y SIMULADO** (CORE simulado + pasarela real vendorizada + PGlite). Nada aplicado, nada desplegado, ninguna llamada a CORE ni a Supabase reales. **APAGADO por defecto** (`FEL_CORE=1` lo enciende): con él apagado no se carga código nuevo ni cambia nada de lo existente. El inicio de sesión independiente de FEL no se sustituye ni se debilita: convive.
Contrato de CORE (solo lectura): `V209/core/docs/PASE-DE-MODULO.md`. El SDK de módulo está vendorizado en `src/core_sdk.ts`; la pasarela, en `tests/core/pasarela_handler.ts` (copia idéntica; se vuelve a copiar si el contrato cambia).

## 1. Flujo
```
Navegador (sesión CORE) ─► CORE: api.pase_emitir(empresa, 'fel', SHA-256(verificador))  → pase P (60 s, un solo uso)
Navegador ─► FEL  POST /api/core/pase {pase:P, verificador:V}   (cabecera x-demo: 1, solo con FEL_CORE=1)
FEL (servidor) ─► pasarela core-modulos: pase_canjear firmado Ed25519 (fecha ±60 s, nonce, huella del cuerpo)
CORE ─► FEL: concesión + identidad mínima + empresa + PERMISOS REALES (o rechazo)
FEL: traduce permisos (tabla cerrada) → busca vínculo (core_vinculos) → abre sesión de FEL ligada a la concesión (cookie fel_sid, sin contraseña)
Cada petición: la sesión sirve solo si su concesión vale (caché de TTL; rutas sensibles: comprobación inmediata). Si CORE responde ok:false → se cierra la sesión.
```
- **Reutilizar el pase falla** (lo decide CORE: `pase_reutilizado`, y además revoca la concesión ya abierta). Verificador incorrecto, pase de otro módulo, sesión de CORE cerrada, pase vencido: rechazo sin sesión.
- **Fail-closed:** CORE caído o sin respuesta 200 al verificar → se niega (la sesión no se destruye: es transitorio). Un 401 de la pasarela al canjear se reporta como «CORE no disponible» (error de configuración de la clave), no como «pase malo».
- Cuentas nacidas de CORE: clave de cuenta `core_<12 hex>` (prefijo reservado), `sal/hash` aleatorios que nadie conoce → **no hay contraseña utilizable**. Una sesión `core_*` sin concesión registrada no sirve.
- La membresía de FEL (`miembros`) de una persona de CORE está **activa solo mientras tenga ≥1 sesión ligada vigente**; al cerrar la última se desactiva (corte también en la base).

## 2. Aprovisionamiento (trabajador, compatible con el `tick` de nexa-sys)
`tickCore({cliente, rpc, crearUsuario, ttlMs})` (`src/core_aprovisionar.ts`; no hay que tocar `sistema.ts`: se programa junto a `tickSistema`; `servidor.ts` ya lo programa con `FEL_CORE_APROV_MS`).
1. `aprov_tomar` → por cada pendiente: `activar`/`reanudar` → `fel_sys_core_aprovisionar`: empresa de FEL **con el mismo id que en CORE** (`core_empresas` guarda la referencia), régimen general, `emision_real_habilitada = false` (se **ignora** cualquier valor de CORE), cuenta de **bolsón SIMULADA** propia (`digifact`/`simulado`/`core:<id>`, con saldo y reglas iniciales como `fel_admin_bolson_cuenta_crear`), canal `mock` simulado y, si CORE da `config.admin_inicial` (uuid de la persona), su persona de FEL + vínculo + rol de administrador (membresía **inactiva** hasta su primer pase). `suspender`/`desactivar` → empresa `suspendida`, sesiones cerradas, membresías inactivas.
2. `aprov_completar` (ok o error con motivo seguro de ≤200 caracteres, sin secretos). Idempotente: repetir, perder la confirmación o aprovisionamientos duplicados no duplican empresa, bolsón, canal, persona ni vínculo; se audita (`core.empresa_aprovisionada`, `core.aprovisionamiento_repetido`, `core.bolson_creado`, `core.persona_vinculada`, `core.sesion_*`).
3. Verifica con CORE las sesiones ligadas más antiguas que el TTL (revocación sin tráfico) y limpia las huérfanas.
Si el NIT choca con otra empresa de FEL o es inválido, falla con motivo y no deja nada a medias (CORE reintenta hasta 5 veces).

## 3. Variables de entorno (solo nombres; los valores NUNCA se imprimen)
`FEL_CORE` (=1 enciende) · `FEL_CORE_URL` (pasarela; https salvo local) · `FEL_CORE_KID` · `FEL_CORE_CLAVE_PRIVADA` (**secreto**, Ed25519 pkcs8 base64url; solo en el servidor) · `FEL_CORE_MODULO` (por omisión `fel`) · `FEL_CORE_TTL_S` (0–300, por omisión 60) · `FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN` (=1 permite que la primera persona con `configuracion.gestionar` de una empresa sin vínculos se vincule sola; **apagado** por omisión) · `FEL_CORE_APROV_MS` (ciclo del trabajador, 30000).

## 4. Tabla de mapeo (lista cerrada: `MAPEO_PERMISOS` en `src/core_modulo.ts`)
| Permiso CORE (módulo `fel`) | Permisos FEL que concede |
|---|---|
| `documentos.ver` | empresa.ver, clientes.ver, conceptos.ver, borradores.ver, historial.ver, fiscal.ver, establecimientos.ver, canales.ver, artefactos.descargar |
| `documentos.emitir` | borradores.crear, borradores.editar, borradores.revisar, borradores.archivar, fiscal.certificar |
| `documentos.anular` | fiscal.anular |
| `clientes.gestionar` | clientes.ver, clientes.escribir |
| `conceptos.gestionar` | conceptos.ver, conceptos.escribir |
| `configuracion.gestionar` | empresa.editar, establecimientos.ver, establecimientos.gestionar, canales.ver, canales.configurar |

Permiso desconocido = **nada** (y sin ningún permiso traducido no hay sesión ni vínculo). **Nunca** se conceden por CORE: usuarios.*, conciliacion.aprobar, fiscal.conciliar, agentes.administrar, auditoria.ver, consumo.ver, facturacion.ver (también los excluye la base). Los permisos efectivos de FEL son **exactamente** los traducidos: se elige el rol de FEL más cercano (nunca «propietario») y la diferencia va en `permisos_extra`/`permisos_revocados`. Un administrador de CORE con los 6 permisos queda como rol `emisor` + extras (lo que manda son los permisos). Si los permisos de la concesión cambian, la sesión se cierra (se entra de nuevo con pase; nunca se amplían en silencio).

## 5. Revocación y latencia máxima
| Situación | Latencia máxima hasta perder el acceso en FEL |
|---|---|
| Ruta sensible (certificar, anular, usuarios, empresa, admin, tipos, configuración, canales; métodos que escriben) | **5 s** (`ANTIGUEDAD_SENSIBLE_MS`; solo se repite la consulta si la última comprobación es más vieja) |
| Cualquier otra petición con sesión abierta | **`FEL_CORE_TTL_S`** (60 s por omisión; 0 = en cada petición, mínimo 250 ms de caché contra ráfagas) |
| Sin tráfico (nadie navega) | TTL + `FEL_CORE_APROV_MS` (el trabajador verifica y cierra) |
| Módulo/empresa desactivado en CORE | concesiones revocadas al instante en CORE; FEL suspende la empresa al tomar el aprovisionamiento (≤ `FEL_CORE_APROV_MS`) y, antes, cada sesión cae en su verificación (≤ TTL; sensibles ≤ 5 s) |
| Persona desactivada / permiso quitado / sesión de CORE cerrada | CORE revoca la concesión de inmediato; FEL lo ve en la siguiente verificación (filas anteriores) |
| CORE inaccesible | se niega desde el siguiente vencimiento de caché (fail-closed) |
Sin consultas redundantes: ráfaga dentro del TTL = 0 consultas; vencido con N peticiones simultáneas = 1; el trabajador no re-verifica lo verificado hace menos del TTL.

## 6. Datos (propuesta, no activa)
`docs/multiempresa/propuesta/M-CORE_integracion_core.sql` (+ `M-CORE_reversion.sql`): tablas `core_empresas`, `core_vinculos`, `core_sesiones` (RLS activo, sin privilegios para nadie) y funciones `fel_core_*` (sesión: `nexa_app`/`service_role`) y `fel_sys_core_*` (sistema: `nexa_sys`/`service_role`). Aditiva; la reversión conserva empresas, personas, bolsón y auditoría y corta el acceso derivado de CORE. Probada solo en PGlite (aplicar, revertir, reaplicar, privilegios).

## 7. Riesgos residuales
- **Arquitectura C / Supabase Auth (W6):** este flujo abre la sesión de cookie propia de FEL (la que usa hoy la versión demostración y `AlmacenPg`). Si FEL hospedado usa Data API con **JWT de Supabase Auth** (`extras.auth`/`FEL_DATOS=dataapi`), una sesión de cookie no basta: habría que emitir una sesión de Auth para la persona vinculada. **No resuelto aquí.**
- Dentro del TTL una revocación aún no se ve en rutas no sensibles (latencia documentada; baja `FEL_CORE_TTL_S` si se necesita menos).
- Un servidor de FEL comprometido con su clave privada puede canjear pases **válidos** que le lleguen (cada pase exige además el verificador del navegador). Mitigación: `api.pla_modulo_clave_revocar` en CORE (efecto inmediato) y rotación de `kid`.
- La vinculación explícita persona↔persona la hace el aprovisionamiento (`admin_inicial`) o una herramienta de plataforma (`fel_core_vincular`); no existe todavía pantalla para vincular. La autovinculación del primer administrador está apagada.
- Las membresías de CORE no aparecen como «propietario»: FEL conserva su propia gobernanza de propietario/usuarios fuera de CORE.
- Con `FEL_CORE=1` el servidor local en memoria usa `AlmacenPg` (cuentas en la base) en vez del almacén en memoria.
- Un administrador de CORE no recibe `auditoria.ver`, `fiscal.conciliar` ni `usuarios.*` de FEL (decisión de mínimo privilegio; ampliar el mapeo es una decisión explícita).

## 8. Qué falta verificar en hospedado (`nexa-fel-test`)
1. Aplicar la propuesta M-CORE (procedimiento autorizado, con respaldo) y comprobar privilegios de `nexa_app`/`nexa_sys` reales (en local solo existen `service_role`/`anon`/`authenticated`).
2. Registrar en CORE la clave **pública** de FEL (`api.pla_modulo_clave_registrar('fel', kid, pública)`); la privada solo como secreto del servidor (`request_credential`/variables de la función; nunca en el repositorio).
3. Pasarela `core-modulos` real desplegada: reloj (±60 s), latencia, 429, y que el módulo `fel` exista y esté activo en CORE.
4. Alta de usuarios de Auth de FEL por la API de administración (`creadorAdminApi`) con el id determinista y correo `core-<hex>@fel.invalid`.
5. Decidir cómo se resuelve §7 (Supabase Auth) antes de usarlo en el flujo con JWT.
6. Prueba con CORE real (navegador real → `api.pase_emitir` → FEL) y medición de la latencia de revocación.

## 9. Activación por fases (cada una reversible)
0. Código desplegado con `FEL_CORE` ausente (no cambia nada). 1. Aplicar M-CORE en `nexa-fel-test` (aditiva; reversión lista). 2. `FEL_CORE=1` solo con aprovisionamiento (empresa de prueba en CORE, `admin_inicial`); nadie entra aún. 3. Pase para una persona administradora de prueba; TTL corto (10–15 s) y revisar auditoría `core.*`. 4. Lista cerrada de personas/empresas piloto; TTL 60 s. 5. Ampliar. Interruptor de apagado: quitar `FEL_CORE` y reiniciar **no basta por sí solo**: las sesiones `core_*` ya abiertas dejarían de verificarse y durarían hasta su vencimiento normal de FEL (30 min de inactividad / 12 h). Apagado completo = quitar `FEL_CORE` **y** cortar esas sesiones con la reversión `M-CORE_reversion.sql` (borra sus sesiones y desactiva sus membresías) o, sin revertir, `delete from public.demo_sesiones where usuario like 'core\_%'`. No hay contraseña con la que volver a entrar.

## 10. Archivos y pruebas
Nuevos: `src/core_sdk.ts`, `src/core_modulo.ts`, `src/core_aprovisionar.ts`, propuesta + reversión, `tests/core/{pasarela_handler,core_simulado,montaje}.ts`, `tests/core_{modulo,aprovisionar,servidor}_test.ts`. Modificados (mínimo): `src/api.ts` (opción `core` + 1 línea tras `rutasSesion`), `servidor.ts` (cableado bajo `FEL_CORE=1`), workflow `fel-tests.yml` (un paso). Comando: `deno test -A tests/core_modulo_test.ts tests/core_aprovisionar_test.ts tests/core_servidor_test.ts`.
