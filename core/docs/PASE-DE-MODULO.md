# NEXA CORE · Pase de módulo (contrato de integración)
Estado: implementado y probado **localmente** (PostgreSQL real + pasarela HTTP real + módulo simulado). Sin publicar. El candidato estable de FEL **no se modifica**: este documento es el contrato que FEL (u otro módulo remoto) implementará.

## 1. Dos formas de integrar un módulo (`core.modulos.hospedaje`)
| | **local** (mismo proyecto que CORE, p. ej. Hotel, POS, Colegios) | **remoto** (otro proyecto, p. ej. FEL) |
|---|---|---|
| Identidad | La misma sesión de Supabase Auth; sin pase | Pase de módulo → concesión temporal |
| Permisos | `core_rls.empresas_con('modulo','permiso')` / `core_rls.puede(...)` dentro de las políticas RLS del módulo | `core_sys.*` por la pasarela firmada |
| Activación | Inmediata: CORE ejecuta `esquema.provisionar_empresa(uuid)` (idempotente) | Cola: el módulo toma con `aprov_tomar` y confirma con `aprov_completar` |
| Plantilla | `core/plantilla-modulo/` | `core/sdk/` + este contrato |

## 2. Flujo del pase (módulos remotos)
```
Navegador (sesión CORE)                 CORE (PostgreSQL)                    Servidor del módulo            Pasarela core-modulos
1 crearDesafio(): verificador V (secreto, aleatorio) y desafío D = SHA-256(V)
2 api.pase_emitir(empresa, módulo, D) ─► valida sesión viva + permisos reales; guarda SOLO hash(pase)
                                         vida 60 s, un solo uso, ligado a persona+empresa+módulo+sesión+D
3 recibe pase P ───────────────────────────────────────────────────────────► (HTTPS) P y V
4                                                                            canjearPase(P, V) ─ firma Ed25519 ─► verifica firma, fecha, nonce
5                                         core_sys.pase_canjear: ¿módulo correcto? ¿V cuadra con D? ¿sesión viva?
                                          ¿permisos iguales a los de la emisión? ► marca el pase usado
6                                         ◄── concesión (10 min, renovable hasta 8 h) + permisos REALES + empresa + usuario mínimo
7                                                                            crea su sesión local ligada a la concesión
8                                                                            cada TTL: verificarConcesion(id, renovar) ─► CORE revalida todo
```
El usuario cambia de módulo repitiendo 1–3 con su sesión de CORE: **sin contraseña nueva**.

## 3. Requisitos obligatorios y dónde se cumplen (todo con prueba)
| Requisito | Mecanismo | Prueba |
|---|---|---|
| Generado y validado solo en el servidor | `api.pase_emitir` / `core_sys.pase_canjear` (DEFINER); el navegador nunca fabrica nada | `prueba_pase.sql` P1–P2 |
| Corta duración, un solo uso | 60 s; estado `emitido→canjeado`; reutilizar = `pase_reutilizado` + revocación de lo derivado | P2; mutación `pase_reutilizable` |
| Ligado a persona, empresa, módulo, sesión | columnas del pase; el canje verifica módulo y sesión viva | P2; `pase_de_otro_modulo`, `pase_sin_sesion` |
| Anti-robo (suplantación) | desafío PKCE: sin el verificador del navegador el pase no sirve y se quema | P2; `pase_sin_verificador` |
| Anti-repetición de peticiones | nonce único + ventana de ±60 s, firma sobre todo el cuerpo | `gateway_test.ts`; mutaciones `gw_sin_nonce`, `gw_sin_fecha`, `gw_firma_sin_cuerpo`, `nonce_repetible` |
| Empresa con módulo activo y permisos reales | `core.permisos_de` + `core.modulo_vigente` en emisión, canje y cada renovación | P1–P3; `pase_sin_acceso` |
| Revocación al cambiar permisos/estado/suscripción | `core.revocar_concesiones` en roles, permisos, estado de persona/empresa, suscripción, desactivación; `version_permisos` como segunda defensa | P3; `gateway_e2e_test.ts` |
| Auditoría | `pase_emitido`, `pase_canjeado`, `pase_reutilizado`, `pase_de_otro_modulo`, `pase_verificador_incorrecto`, `acceso_revocado`, `concesion_renovada` (auditoría inmutable) + eventos `acceso_revocado`, `pase_reutilizado` | P2–P3 |
| Sin contraseñas compartidas ni secretos en el navegador | El módulo guarda solo su **clave privada Ed25519**; CORE guarda la pública (`core.modulo_claves`); el navegador solo ve P y V | E2E; `gw_*` |
| No confiar en permisos del cliente | los permisos vienen únicamente de la respuesta de CORE | `modulo_simulado.ts`, E2E |
| Límite de abuso | máx. 10 pases/persona/minuto (parámetro) | P4; `pase_sin_limite` |

## 4. Pasarela `core-modulos` (Edge Function, `verify_jwt=false`)
POST con cabeceras `x-core-modulo`, `x-core-kid`, `x-core-ts` (epoch s), `x-core-nonce`, `x-core-firma` = Ed25519 sobre `v1\n{modulo}\n{kid}\n{ts}\n{nonce}\n{sha256hex(cuerpo)}`. Acciones (lista cerrada): `pase_canjear`, `concesion_verificar`, `verificar_acceso`, `empresa_contexto`, `aprov_tomar`, `aprov_completar`, `eventos_leer`, `eventos_confirmar`. Respuestas: 401 genérico ante cualquier fallo de autenticación, 400 acción/parámetros, 500 sin detalles. Secreto del despliegue: `CORE_DB_URL` (rol con `SET ROLE core_worker`); **no se despliega sin autorización**.

## 5. Qué debe hacer FEL (cuando se autorice; sin tocar el candidato estable)
1. Generar su par Ed25519 (`generarClavesModulo`) y entregar a CORE solo la **pública** (`api.pla_modulo_clave_registrar('fel', kid, pública)`); rotar con un `kid` nuevo y revocar el anterior.
2. Un endpoint propio que reciba `{pase, verificador}` del navegador y llame `canjearPase`; crear su sesión local con la concesión; revalidar con `verificarConcesion(id, true)` cada ≤ 5 min; destruir la sesión si CORE responde `ok:false`.
3. Aplicar **solo** los `permisos` devueltos por CORE; el módulo traduce sus acciones a esos permisos (`documentos.*`, `clientes.gestionar`, …, ver `manifiestos/fel.json`).
4. Aprovisionamiento: `aprovisionamientosTomar` → crear el **«bolsón»** de la empresa (recurso `recursos:["bolson"]`) con la configuración recibida → `aprovisionamientoCompletar`. La configuración inicial trae `emision_real_habilitada:false` y `ambiente:"pruebas"`; **`emision_real_habilitada` solo puede cambiarla la plataforma maestro** (`config_solo_plataforma`, probado: la empresa no puede). Aprovisionar el bolsón no emite documentos fiscales ni genera costos.
5. Eventos: `eventosLeer` / `eventosConfirmar` (cambios de miembros, estado, suscripción).

## 6. Límites conocidos (honestos)
- Probado con un módulo **simulado** y PostgreSQL local; falta la prueba con la plataforma real de Supabase (JWT/Auth reales y Edge Functions desplegadas).
- La concesión se revalida contra CORE cada TTL del módulo: es el equilibrio consumo ↔ rapidez de revocación (con TTL 0 la revocación es inmediata, con costo de una consulta por petición).
- Un módulo comprometido con su clave privada puede canjear pases **válidos** que le lleguen; la mitigación es revocar su clave (`api.pla_modulo_clave_revocar`, efecto inmediato) y que cada pase exige además el verificador del navegador.
