#!/usr/bin/env bash
# Prueba SQL LOCAL de las propuestas de CORREO en su orden de aplicación: M-X (destinatarios de prueba, proveedor por empresa, importar/historial, estado de entrega) → M-Z (logotipo por empresa) y la ampliación de M-V1
# (`fel_sys_doc_correo` con certificador), sobre la cadena completa (M-D … M-V, M-E) en un PostgreSQL temporal. No toca ningún proyecto de Supabase ni usa credenciales.
# Orden REAL de aplicación (ver docs/multiempresa/CORREO-LOGOTIPO-Y-PERSONALIZACION.md §9):  migraciones 1-30 + correo (docs/migracion-correo) → M-D → M-X → M-Z → M-A … M-U → M-V1 → M-V → M-E.
# Comprueba: aplicación de la cadena, idempotencia de M-X y M-Z, pruebas funcionales (destinatarios, logotipo, certificador), reversión de M-Z (se niega con logotipo; limpia deja M-X intacta), reaplicación y reversión de M-X.
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; DATA=${FEL_PGDATA:-/tmp/fel-cmz-pg-$$}; PORT=${FEL_PGPORT:-$((57000 + RANDOM % 900))}; SOCK=/tmp
as_pg() { if [ "$(id -u)" = 0 ]; then su pgtest -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
if [ "$(id -u)" = 0 ] && ! id pgtest >/dev/null 2>&1; then useradd -m pgtest; fi
as_pg "mkdir -p '$DATA' && '$PGBIN/initdb' -D '$DATA' -A trust -U postgres >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$DATA' -o '-p $PORT -k $SOCK -c listen_addresses=' -w -l '$DATA/log' start >/dev/null"
trap 'as_pg "'"$PGBIN"'/pg_ctl -D '"$DATA"' -m immediate stop >/dev/null" || true; rm -rf "$DATA"' EXIT
PSQL=("$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X)
SQL1() { "$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -X -At -c "$1"; }
D=${FEL_PROPUESTA:-docs/multiempresa/propuesta}
"${PSQL[@]}" -f tools/shim_supabase.sql
for f in supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f" >/dev/null; done
"${PSQL[@]}" -f docs/migracion-correo/20261121000100_fel_correo_envios.sql >/dev/null
CADENA="M-D_permisos M-X_correo_destinatarios_prueba M-X2_correo_consentimiento_test M-Z_logotipo_empresa M-A_emisor_fiscal M-B_digifact_config M-C_acceso_maestro M-F_establecimientos_usuario M-G_sesion_admin M-H_admin_establecimientos M-I_envoltorios_sesion M-J_plataforma_y_auditoria M-K_sistema_nexa_sys M-L_rls_sesion_viva M-M_identidad_auth M-N_esquema_api M-O_lecturas_api M-Q_agente_endurecimiento M-R_parametros_clases M-S_lecturas_documentos M-T_lecturas_restantes M-U_lecturas_paginadas M-V1_lecturas_de_sistema M-V_cierre_r3 M-E_rol_app"
for f in $CADENA; do "${PSQL[@]}" --single-transaction -f $D/$f.sql >/dev/null || { echo "FALLO: no se aplicó $f"; exit 1; }; done
echo "OK    cadena aplicada con M-X y M-Z entre M-D y M-A (una transacción cada archivo) y M-E al final"
"${PSQL[@]}" --single-transaction -f $D/M-X_correo_destinatarios_prueba.sql >/dev/null 2>&1 && echo "OK    M-X se puede reaplicar (idempotente)" || { echo "FALLO: M-X no es idempotente"; exit 1; }
"${PSQL[@]}" --single-transaction -f $D/M-X2_correo_consentimiento_test.sql >/dev/null 2>&1 && echo "OK    M-X2 se puede reaplicar (idempotente)" || { echo "FALLO: M-X2 no es idempotente"; exit 1; }
"${PSQL[@]}" --single-transaction -f $D/M-Z_logotipo_empresa.sql >/dev/null 2>&1 && echo "OK    M-Z se puede reaplicar (idempotente)" || { echo "FALLO: M-Z no es idempotente"; exit 1; }
"${PSQL[@]}" --single-transaction -f $D/M-V1_lecturas_de_sistema.sql >/dev/null 2>&1 && echo "OK    M-V1 ampliada se puede reaplicar (create or replace)" || { echo "FALLO: M-V1 no se reaplica"; exit 1; }
[ "$(SQL1 "select count(*) from pg_proc where proname = 'fel_sys_logotipo_meta'")" = 1 ] && [ "$(SQL1 "select count(*) from pg_proc where proname in ('fel_ses_logotipo_meta','fel_ses_logotipo_guardar','fel_ses_sys_logotipo_meta') and pronamespace = 'public'::regnamespace")" = 3 ] && [ "$(SQL1 "select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'logotipo_%'")" = 4 ] && echo "OK    M-I, M-K y M-N generaron los envoltorios de sesión, de sistema y api.logotipo_* (4)"
[ "$(SQL1 "select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('correo_destinatarios_importar','correo_destinatarios_historial')")" = 2 ] && echo "OK    M-N generó api.correo_destinatarios_importar y api.correo_destinatarios_historial"
"${PSQL[@]}" -f $D/prueba-correo-destinatarios.sql | grep -q "PRUEBAS DE CORREO DESTINATARIOS OK" && echo "OK    pruebas funcionales de M-X (destinatarios, importar, historial, proveedor, webhook, privilegios)" || { echo "FALLO: pruebas funcionales de M-X"; exit 1; }
"${PSQL[@]}" -f $D/prueba-correo-consentimiento.sql | grep -q "PRUEBAS DE CORREO CONSENTIMIENTO OK" && echo "OK    pruebas funcionales de M-X2 (consentimiento, vigencia, baja y reactivación, topes por día, aislamiento, auditoría, privilegios)" || { echo "FALLO: pruebas funcionales de M-X2"; exit 1; }
"${PSQL[@]}" -f $D/prueba-logotipo.sql | grep -q "PRUEBAS DE LOGOTIPO OK" && echo "OK    pruebas funcionales de M-Z (logotipo: permisos, validación, RLS, aislamiento, auditoría, privilegios incl. nexa_app y nexa_sys)" || { echo "FALLO: pruebas funcionales de M-Z"; exit 1; }
"${PSQL[@]}" -f $D/prueba-correo-certificador.sql | grep -q "PRUEBAS DE CERTIFICADOR EN EL CORREO OK" && echo "OK    fel_sys_doc_correo devuelve el certificador (M-V1 ampliada)" || { echo "FALLO: certificador"; exit 1; }
# un logotipo persistente para la reversión CON datos (las pruebas terminan con ROLLBACK)
"${PSQL[@]}" -c "insert into auth.users (id,email) values ('00000000-0000-0000-0000-0000000000f1','u@fel.test'); insert into public.perfiles (user_id, nombre) values ('00000000-0000-0000-0000-0000000000f1','Persona f1'); insert into public.empresas (id,nombre_comercial,razon_social,nit,regimen_id,estado) select '10000000-0000-0000-0000-0000000000f1','E','E S.A.','9999999-9',id,'habilitada' from public.regimenes_fiscales where codigo='general'; insert into public.miembros (empresa_id,user_id,rol) values ('10000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000f1','propietario');" >/dev/null
PNG=$(python3 - <<'PY'
import base64,struct,zlib
w=h=32; raw=b''.join(b'\x00'+bytes([(x*8+y)%256 for x in range(w)]) for y in range(h))
def ch(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
png=b'\x89PNG\r\n\x1a\n'+ch(b'IHDR',struct.pack('>IIBBBBB',w,h,8,0,0,0,0))+ch(b'IDAT',zlib.compress(raw))+ch(b'IEND',b'')
print(base64.b64encode(png).decode())
PY
)
"${PSQL[@]}" -c "select public.fel_op_logotipo_guardar('00000000-0000-0000-0000-0000000000f1','10000000-0000-0000-0000-0000000000f1','image/png',32,32,'$PNG')" >/dev/null && echo "OK    logotipo real (PNG 32×32 generado) guardado para la prueba de reversión"
if "${PSQL[@]}" -f $D/reversion-M-Z.sql >/dev/null 2>&1; then echo "FALLO: la reversión de M-Z no se negó con un logotipo guardado"; exit 1; else echo "OK    la reversión de M-Z se niega con un logotipo guardado"; fi
"${PSQL[@]}" -c "select public.fel_op_logotipo_quitar('00000000-0000-0000-0000-0000000000f1','10000000-0000-0000-0000-0000000000f1')" >/dev/null
"${PSQL[@]}" -f $D/reversion-M-Z.sql >/dev/null && echo "OK    reversión de M-Z en limpio"
[ "$(SQL1 "select count(*) from pg_tables where tablename = 'empresa_logotipo'")" = 0 ] && [ "$(SQL1 "select count(*) from pg_proc where proname like '%logotipo%'")" = 0 ] && [ "$(SQL1 "select count(*) from public.permisos_catalogo where codigo = 'empresa.logotipo'")" = 0 ] && [ "$(SQL1 "select count(*) from pg_proc where pronamespace = 'api'::regnamespace and proname like 'logotipo_%'")" = 0 ] && echo "OK    la reversión de M-Z no dejó nada (tabla, funciones, envoltorios, api.*, permiso)"
[ "$(SQL1 "select count(*) from pg_tables where tablename in ('correo_destinatarios_prueba','correo_config_empresa')")" = 2 ] && [ "$(SQL1 "select count(*) from pg_proc where proname = 'fel_sys_correo_contexto'")" = 1 ] && echo "OK    M-X quedó intacta tras revertir M-Z"
"${PSQL[@]}" --single-transaction -f $D/M-Z_logotipo_empresa.sql >/dev/null && echo "OK    M-Z se puede volver a aplicar tras revertir"
"${PSQL[@]}" -c "select public.fel_op_logotipo_quitar('00000000-0000-0000-0000-0000000000f1','10000000-0000-0000-0000-0000000000f1')" >/dev/null 2>&1 || true
# reversión de M-X2: se niega con un consentimiento guardado; en limpio devuelve a M-X sus funciones originales y retira lo agregado; se puede reaplicar
"${PSQL[@]}" -c "insert into public.correo_destinatarios_prueba (empresa_id, destinatario, agregado_por, consentimiento_en, consentimiento_por, vence_en, texto_version) values ('10000000-0000-0000-0000-0000000000f1','consiente@ejemplo.test','00000000-0000-0000-0000-0000000000f1', now(), '00000000-0000-0000-0000-0000000000f1', now() + interval '30 days', 'v1')" >/dev/null
if "${PSQL[@]}" -f $D/reversion-M-X2.sql >/dev/null 2>&1; then echo "FALLO: la reversión de M-X2 no se negó con un consentimiento guardado"; exit 1; else echo "OK    la reversión de M-X2 se niega con un consentimiento guardado"; fi
"${PSQL[@]}" -c "alter table public.correo_destinatarios_prueba disable trigger correo_dest_guardia; delete from public.correo_destinatarios_prueba where destinatario = 'consiente@ejemplo.test'; alter table public.correo_destinatarios_prueba enable trigger correo_dest_guardia;" >/dev/null
"${PSQL[@]}" -f $D/reversion-M-X2.sql >/dev/null && echo "OK    reversión de M-X2 en limpio"
[ "$(SQL1 "select count(*) from pg_proc where proname in ('fel_op_correo_consentir','fel_op_correo_destinatario_baja','fel_sys_correo_test_estado','fel_sys_correo_test_reservar','fel_sys_correo_test_cerrar','fel_ses_correo_consentir','fel_ses_sys_correo_test_estado')")" = 0 ] && [ "$(SQL1 "select count(*) from information_schema.columns where table_name = 'correo_destinatarios_prueba' and column_name in ('consentimiento_en','vence_en','baja_motivo')")" = 0 ] && [ "$(SQL1 "select count(*) from pg_tables where tablename = 'correo_test_solicitudes'")" = 0 ] && [ "$(SQL1 "select count(*) from pg_proc where proname = 'fel_op_correo_destinatarios_listar' and prosrc like '%vence_en%'")" = 0 ] && echo "OK    la reversión de M-X2 no dejó nada (M-X conserva su lista y su alta originales)"
"${PSQL[@]}" --single-transaction -f $D/M-X2_correo_consentimiento_test.sql >/dev/null && echo "OK    M-X2 se puede volver a aplicar tras revertir"
echo "CORREO M-X + M-Z (SQL) OK"
