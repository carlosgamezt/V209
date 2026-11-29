#!/usr/bin/env bash
# Prueba SQL LOCAL de la propuesta M-X (destinatarios de prueba del correo, configuración por empresa y estado de entrega) en un PostgreSQL temporal: no toca ningún proyecto de Supabase.
# Cadena: shim + migraciones + correo (envios_correo) + propuesta multiempresa con M-X entre M-D y M-I + prueba funcional + reversión (se niega con datos; funciona limpia) + reaplicación.
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; DATA=${FEL_PGDATA:-/tmp/fel-cdp-pg-$$}; PORT=${FEL_PGPORT:-$((56000 + RANDOM % 900))}; SOCK=/tmp
as_pg() { if [ "$(id -u)" = 0 ]; then su pgtest -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
if [ "$(id -u)" = 0 ] && ! id pgtest >/dev/null 2>&1; then useradd -m pgtest; fi
as_pg "mkdir -p '$DATA' && '$PGBIN/initdb' -D '$DATA' -A trust -U postgres >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$DATA' -o '-p $PORT -k $SOCK -c listen_addresses=' -w -l '$DATA/log' start >/dev/null"
trap 'as_pg "'"$PGBIN"'/pg_ctl -D '"$DATA"' -m immediate stop >/dev/null" || true' EXIT
PSQL=("$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X)
D=${FEL_PROPUESTA:-docs/multiempresa/propuesta}
"${PSQL[@]}" -f tools/shim_supabase.sql
for f in supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f" >/dev/null; done
"${PSQL[@]}" -f docs/migracion-correo/20261121000100_fel_correo_envios.sql >/dev/null
CADENA="M-D_permisos M-X_correo_destinatarios_prueba M-A_emisor_fiscal M-B_digifact_config M-C_acceso_maestro M-F_establecimientos_usuario M-G_sesion_admin M-H_admin_establecimientos M-I_envoltorios_sesion M-J_plataforma_y_auditoria M-K_sistema_nexa_sys M-L_rls_sesion_viva M-M_identidad_auth M-N_esquema_api M-O_lecturas_api M-Q_agente_endurecimiento M-R_parametros_clases M-S_lecturas_documentos M-T_lecturas_restantes M-U_lecturas_paginadas M-V1_lecturas_de_sistema M-V_cierre_r3"
aplicar() { for f in $CADENA; do "${PSQL[@]}" --single-transaction -f $D/$f.sql >/dev/null || { echo "FALLO: no se aplicó $f"; exit 1; }; done; }
aplicar; echo "OK    cadena aplicada con M-X entre M-D y M-I (una transacción cada archivo)"
"${PSQL[@]}" --single-transaction -f $D/M-X_correo_destinatarios_prueba.sql >/dev/null && echo "OK    M-X se puede reaplicar (idempotente)"
"${PSQL[@]}" -f $D/prueba-correo-destinatarios.sql | grep -q "PRUEBAS DE CORREO DESTINATARIOS OK" && echo "OK    pruebas funcionales (PRUEBAS DE CORREO DESTINATARIOS OK)" || { echo "FALLO: pruebas funcionales de M-X"; exit 1; }
# la prueba termina con ROLLBACK; para la reversión CON datos se siembra una fila persistente
"${PSQL[@]}" -c "insert into auth.users (id,email) values ('00000000-0000-0000-0000-0000000000f1','u@fel.test'); insert into public.empresas (id,nombre_comercial,razon_social,nit,regimen_id,estado) select '10000000-0000-0000-0000-0000000000f1','E','E S.A.','9999999-9',id,'habilitada' from public.regimenes_fiscales where codigo='general'; insert into public.correo_destinatarios_prueba (empresa_id, destinatario, agregado_por) values ('10000000-0000-0000-0000-0000000000f1','x@ejemplo.test','00000000-0000-0000-0000-0000000000f1');" >/dev/null
if "${PSQL[@]}" -f $D/reversion-M-X.sql >/dev/null 2>&1; then echo "FALLO: la reversión no se negó con datos"; exit 1; else echo "OK    la reversión se niega con destinatarios guardados"; fi
"${PSQL[@]}" -c "update public.correo_destinatarios_prueba set activo=false, baja_por=agregado_por, baja_en=now();" >/dev/null
if "${PSQL[@]}" -f $D/reversion-M-X.sql >/dev/null 2>&1; then echo "FALLO: la reversión no se negó con filas dadas de baja (el rastro no se pierde en silencio)"; exit 1; else echo "OK    la reversión también se niega con filas de baja (el rastro no se pierde en silencio)"; fi
"${PSQL[@]}" -c "alter table public.correo_destinatarios_prueba disable trigger correo_dest_guardia; delete from public.correo_destinatarios_prueba;" >/dev/null
"${PSQL[@]}" -f $D/reversion-M-X.sql >/dev/null && echo "OK    reversión en limpio"
[ "$("$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -X -At -c "select count(*) from pg_tables where tablename in ('correo_destinatarios_prueba','correo_config_empresa')")" = 0 ] \
 && [ "$("$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -X -At -c "select count(*) from public.permisos_catalogo where codigo in ('correos.destinatarios_prueba','correos.configurar')")" = 0 ] \
 && [ "$("$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -X -At -c "select count(*) from pg_proc where proname like 'fel_%correo_dest%' or proname like 'correo_dest%' or proname = 'fel_sys_correo_contexto'")" = 0 ] && echo "OK    la reversión dejó el esquema como antes (envios_correo y su guardia intactos)"
[ "$("$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -X -At -c "select count(*) from pg_constraint where conname='envios_correo_estado_check' and pg_get_constraintdef(oid) not like '%rebotado%'")" = 1 ] && [ "$("$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -X -At -c "select count(*) from pg_proc where proname='fel_envios_correo_guardia' and prosrc not like '%rebotado%'")" = 1 ] && echo "OK    tras revertir, envios_correo recupera su restricción y su guardia originales"
"${PSQL[@]}" --single-transaction -f $D/M-X_correo_destinatarios_prueba.sql >/dev/null && echo "OK    M-X se puede volver a aplicar tras revertir (el resto de la cadena no se repite: M-D no es idempotente)"
echo "CORREO DESTINATARIOS (SQL) OK"
