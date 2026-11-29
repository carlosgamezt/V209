#!/usr/bin/env bash
# W6 (cuentas) · pruebas SQL de M-Y (auditoría con JWT y registro de accesos) y M-Y2 (política de MFA por rol y aceptación de invitaciones por Auth), con sus reversiones, en un PostgreSQL TEMPORAL local (no toca ningún proyecto de Supabase).
# Mismo preparativo que tools/test-retiro-login-demo.sh. Se prueba ANTES y DESPUÉS de M-W (la auditoría no depende de las sesiones propias que M-W retira). Uso: bash tools/test-auth-cuentas.sh
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; DATA=${FEL_PGDATA:-/tmp/fel-cuentas-pg-$$}; PORT=${FEL_PGPORT:-$((57000 + RANDOM % 900))}; SOCK=/tmp
as_pg() { if [ "$(id -u)" = 0 ]; then su pgtest -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
if [ "$(id -u)" = 0 ] && ! id pgtest >/dev/null 2>&1; then useradd -m pgtest; fi
as_pg "mkdir -p '$DATA' && '$PGBIN/initdb' -D '$DATA' -A trust -U postgres >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$DATA' -o '-p $PORT -k $SOCK -c listen_addresses=127.0.0.1 -c max_connections=100' -w -l '$DATA/log' start >/dev/null"
trap 'as_pg "'"$PGBIN"'/pg_ctl -D '"$DATA"' -m immediate stop >/dev/null" || true; rm -rf "$DATA"' EXIT
D=${FEL_PROPUESTA:-docs/multiempresa/propuesta}; LOG=${TMPDIR:-/tmp}/fel_cuentas_$$
PSQL() { "$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d "$1" -v ON_ERROR_STOP=1 -q -X "${@:2}"; }
PSQL postgres -c "create database nexa_plantilla"
PSQL nexa_plantilla -f tools/shim_supabase.sql
for f in supabase/migrations/*.sql; do PSQL nexa_plantilla -f "$f" >/dev/null 2>&1; done
for f in M-D_permisos M-A_emisor_fiscal M-B_digifact_config M-C_acceso_maestro M-F_establecimientos_usuario M-G_sesion_admin M-H_admin_establecimientos M-I_envoltorios_sesion M-J_plataforma_y_auditoria M-K_sistema_nexa_sys M-L_rls_sesion_viva M-M_identidad_auth M-N_esquema_api M-O_lecturas_api M-Q_agente_endurecimiento M-R_parametros_clases M-S_lecturas_documentos M-T_lecturas_restantes M-U_lecturas_paginadas M-V1_lecturas_de_sistema M-V_cierre_r3 M-E_rol_app; do PSQL nexa_plantilla --single-transaction -f $D/$f.sql >/dev/null 2>&1 || { echo "FALLO: no se aplicó $f"; exit 1; }; done
PSQL nexa_plantilla -f $D/fixture-sesion.sql >/dev/null 2>&1 || { echo "FALLO: fixture de sesiones"; exit 1; }
PSQL nexa_plantilla --single-transaction -f $D/M-W0_persona_auth.sql >/dev/null 2>&1 || { echo "FALLO: M-W0"; exit 1; }
echo "OK    preparación: migraciones, propuestas M-D…M-V, M-E, fixture y M-W0"
ok() { grep -q "$2" "$1"; }
# 1) M-Y y M-Y2 son aditivas y se aplican en una sola transacción; M-Y2 exige M-W0 (api.mi_persona) y M-Y exige M-W0/M-M/M-N
PSQL postgres -c "create database nexa_sinw0 template template0" && PSQL nexa_sinw0 -f tools/shim_supabase.sql >/dev/null 2>&1
if PSQL nexa_sinw0 --single-transaction -f $D/M-Y_auditar_jwt.sql >"$LOG.sin" 2>&1; then echo "FALLO: M-Y se aplicó sin sus requisitos"; exit 1; fi
ok "$LOG.sin" "M-Y requiere" && echo "OK    M-Y se niega sin sus requisitos (M-L, M-M, M-N, M-W0)" || { echo "FALLO: guarda de requisitos de M-Y"; tail -3 "$LOG.sin"; exit 1; }
PSQL nexa_plantilla --single-transaction -f $D/M-Y_auditar_jwt.sql >/dev/null && PSQL nexa_plantilla --single-transaction -f $D/M-Y2_cuentas_auth.sql >/dev/null
PSQL nexa_plantilla --single-transaction -f $D/M-Y_auditar_jwt.sql >/dev/null && PSQL nexa_plantilla --single-transaction -f $D/M-Y2_cuentas_auth.sql >/dev/null && echo "OK    M-Y y M-Y2 son idempotentes (se aplican dos veces sin error)"
# 2) pruebas con M-W0, M-Y y M-Y2 (todavía con las sesiones propias vigentes)
PSQL nexa_plantilla -f $D/prueba-auditar-jwt.sql >"$LOG.y1" 2>&1 && ok "$LOG.y1" "AUDITORÍA CON JWT Y REGISTRO DE ACCESOS (M-Y) OK" && echo "OK    M-Y (antes de M-W): auditoría con JWT firmada por el sub, lista cerrada, registro de accesos filtrado, eventos anónimos solo para nexa_app, tope de inundación, exposición" || { echo "FALLO: prueba de M-Y"; tail -6 "$LOG.y1"; exit 1; }
PSQL nexa_plantilla -f $D/prueba-cuentas-auth.sql >"$LOG.z1" 2>&1 && ok "$LOG.z1" "CUENTAS CON SUPABASE AUTH (M-Y2) OK" && echo "OK    M-Y2 (antes de M-W): política de MFA por rol, mi_persona ampliada, invitaciones aceptadas con la identidad de Auth (reutilizada/revocada/vencida/sin confirmar, otra empresa, escalada de rol, establecimiento de la invitación)" || { echo "FALLO: prueba de M-Y2"; tail -6 "$LOG.z1"; exit 1; }
PSQL nexa_plantilla -f $D/prueba-persona-auth.sql 2>&1 | grep -q "PRUEBAS DE api.mi_persona OK" && echo "OK    api.mi_persona ampliada (M-Y2) conserva lo que probaba M-W0 (prueba-persona-auth.sql sigue en verde)" || { echo "FALLO: prueba-persona-auth tras M-Y2"; exit 1; }
# 3) tras M-W: las mismas pruebas siguen en verde (M-W retira fel_aud_acceso, fel_ses_* para nexa_app y las tablas de sesión propias)
PSQL postgres -c "create database nexa_w template nexa_plantilla"
PSQL nexa_w -v respaldo=confirmado --single-transaction -f $D/M-W_retiro_login_demo.sql >/dev/null
PSQL nexa_w -f $D/prueba-auditar-jwt.sql >"$LOG.y2" 2>&1 && ok "$LOG.y2" "(M-Y) OK" && echo "OK    M-Y TRAS M-W: la auditoría con JWT y el registro de accesos siguen funcionando (fel_aud_acceso retirada; esto la reemplaza)" || { echo "FALLO: prueba de M-Y tras M-W"; tail -6 "$LOG.y2"; exit 1; }
PSQL nexa_w -f $D/prueba-cuentas-auth.sql >"$LOG.z2" 2>&1 && ok "$LOG.z2" "(M-Y2) OK" && echo "OK    M-Y2 TRAS M-W: política de MFA e invitaciones siguen funcionando" || { echo "FALLO: prueba de M-Y2 tras M-W"; tail -6 "$LOG.z2"; exit 1; }
[ "$(PSQL nexa_w -At -c "select to_regprocedure('public.fel_aud_acceso(text,text,jsonb)') is null and to_regprocedure('public.fel_ses_auditar(text,text,text,text,jsonb,text)') is not null")" = t ] && [ "$(PSQL nexa_w -At -c "select not has_function_privilege('nexa_app', 'public.fel_ses_auditar(text,text,text,text,jsonb,text)', 'execute') and has_function_privilege('nexa_app', 'public.fel_acc_anonimo(text,jsonb)', 'execute')")" = t ] && echo "OK    tras M-W: nexa_app NO ejecuta fel_ses_auditar (fallaría cerrado) y SÍ el registro anónimo de accesos; fel_aud_acceso ya no existe" || { echo "FALLO: privilegios tras M-W"; exit 1; }
# 4) M-Y y M-Y2 conviven con el resto de pruebas SQL del esquema api
PSQL nexa_w -f $D/prueba-api-identidad.sql 2>&1 | grep -q "PRUEBAS DE IDENTIDAD DE AUTH Y ESQUEMA API OK" && echo "OK    tras M-W + M-Y + M-Y2: prueba de identidad de Auth y esquema api sigue en verde" || { echo "FALLO: identidad de Auth con M-Y/M-Y2"; exit 1; }
PSQL nexa_w -f $D/prueba-api-lecturas.sql 2>&1 | grep -q "PRUEBAS DE LECTURAS POR LA DATA API OK" && echo "OK    tras M-W + M-Y + M-Y2: lecturas por la Data API siguen en verde" || { echo "FALLO: lecturas con M-Y/M-Y2"; exit 1; }
# 5) reversiones: M-Y2 y M-Y se retiran sin tocar los datos; mi_persona vuelve a la de M-W0; las filas de auditoría escritas se conservan
PSQL postgres -c "create database nexa_rev template nexa_w"
PSQL nexa_rev -c "insert into public.auditoria (accion, entidad, origen) values ('acceso.login_ok', 'sesion', 'acceso')"
PSQL nexa_rev -f $D/reversion-M-Y2.sql >/dev/null && PSQL nexa_rev -f $D/reversion-M-Y.sql >/dev/null
[ "$(PSQL nexa_rev -At -c "select to_regprocedure('api.auditar(text,text,text,jsonb,text)') is null and to_regprocedure('api.registrar_acceso(text,jsonb)') is null and to_regprocedure('public.fel_acc_anonimo(text,jsonb)') is null and to_regprocedure('api.invitacion_aceptar(text)') is null and to_regprocedure('public.fel__rol_exige_mfa(text)') is null and to_regprocedure('api.mi_persona()') is not null")" = t ] \
 && [ "$(PSQL nexa_rev -At -c "select count(*) from public.auditoria where accion = 'acceso.login_ok'")" -ge 1 ] \
 && [ "$(PSQL nexa_rev -At -c "select (public.fel__aal2() is not null) and pg_get_functiondef('api.mi_persona'::regproc) !~ 'invitaciones_pendientes'")" = t ] \
 && echo "OK    reversión de M-Y2 y M-Y: funciones retiradas, api.mi_persona vuelve a la de M-W0, las filas de auditoría se conservan" || { echo "FALLO: reversión de M-Y2/M-Y"; exit 1; }
PSQL nexa_rev -f $D/prueba-persona-auth.sql 2>&1 | grep -q "PRUEBAS DE api.mi_persona OK" && echo "OK    tras revertir, la prueba de M-W0 sigue en verde" || { echo "FALLO: mi_persona tras revertir"; exit 1; }
# 6) la reversión de M-Y2 NO pierde en silencio el establecimiento anotado en una invitación PENDIENTE (se niega); con la invitación revocada, sí revierte
PSQL postgres -c "create database nexa_rev2 template nexa_w"
PSQL nexa_rev2 -c "insert into public.invitaciones (id, empresa_id, email, rol) values ('96000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', 'pend@fel.test', 'lector'); insert into public.invitaciones_establecimiento (invitacion_id, empresa_id, establecimiento_id) select '96000000-0000-0000-0000-000000000001', empresa_id, id from public.establecimientos where empresa_id = '10000000-0000-0000-0000-00000000000a' limit 1"
if PSQL nexa_rev2 -f $D/reversion-M-Y2.sql >"$LOG.r2" 2>&1; then echo "FALLO: la reversión de M-Y2 se aplicó con una invitación pendiente con establecimiento"; exit 1; fi
ok "$LOG.r2" "M-Y2 no se revierte" && PSQL nexa_rev2 -c "update public.invitaciones set estado = 'revocada' where id = '96000000-0000-0000-0000-000000000001'" && PSQL nexa_rev2 -f $D/reversion-M-Y2.sql >/dev/null && [ "$(PSQL nexa_rev2 -At -c "select to_regclass('public.invitaciones_establecimiento') is null and to_regprocedure('api.invitacion_registrar_est(text,text,text[],uuid)') is null")" = t ] \
 && echo "OK    la reversión de M-Y2 se niega con una invitación pendiente con establecimiento anotado y, revocada esta, revierte" || { echo "FALLO: guarda de reversión de M-Y2"; tail -3 "$LOG.r2"; exit 1; }
rm -f "$LOG".*
echo "CUENTAS CON SUPABASE AUTH (SQL) OK"
