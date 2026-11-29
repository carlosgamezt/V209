#!/usr/bin/env bash
# W6 · pruebas SQL de `api.mi_persona` (M-W0) y del retiro del inicio de sesión propio (M-W) con su reversión, en un PostgreSQL TEMPORAL local (no toca ningún proyecto de Supabase).
# Mismo preparativo que tools/test-rol-app.sh: migraciones 1-30 + propuestas M-D…M-V + M-E + fixture de sesiones. Uso: bash tools/test-retiro-login-demo.sh
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; DATA=${FEL_PGDATA:-/tmp/fel-retiro-pg-$$}; PORT=${FEL_PGPORT:-$((56000 + RANDOM % 900))}; SOCK=/tmp
as_pg() { if [ "$(id -u)" = 0 ]; then su pgtest -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
if [ "$(id -u)" = 0 ] && ! id pgtest >/dev/null 2>&1; then useradd -m pgtest; fi
as_pg "mkdir -p '$DATA' && '$PGBIN/initdb' -D '$DATA' -A trust -U postgres >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$DATA' -o '-p $PORT -k $SOCK -c listen_addresses=127.0.0.1 -c max_connections=100' -w -l '$DATA/log' start >/dev/null"
trap 'as_pg "'"$PGBIN"'/pg_ctl -D '"$DATA"' -m immediate stop >/dev/null" || true; rm -rf "$DATA"' EXIT
D=${FEL_PROPUESTA:-docs/multiempresa/propuesta}
PSQL() { "$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d "$1" -v ON_ERROR_STOP=1 -q -X "${@:2}"; }
PSQL postgres -c "create database nexa_plantilla"
PSQL nexa_plantilla -f tools/shim_supabase.sql
for f in supabase/migrations/*.sql; do PSQL nexa_plantilla -f "$f" >/dev/null 2>&1; done
for f in M-D_permisos M-A_emisor_fiscal M-B_digifact_config M-C_acceso_maestro M-F_establecimientos_usuario M-G_sesion_admin M-H_admin_establecimientos M-I_envoltorios_sesion M-J_plataforma_y_auditoria M-K_sistema_nexa_sys M-L_rls_sesion_viva M-M_identidad_auth M-N_esquema_api M-O_lecturas_api M-Q_agente_endurecimiento M-R_parametros_clases M-S_lecturas_documentos M-T_lecturas_restantes M-U_lecturas_paginadas M-V1_lecturas_de_sistema M-V_cierre_r3 M-E_rol_app; do PSQL nexa_plantilla --single-transaction -f $D/$f.sql >/dev/null || { echo "FALLO: no se aplicó $f"; exit 1; }; done
PSQL nexa_plantilla -f $D/fixture-sesion.sql >/dev/null 2>&1 || { echo "FALLO: fixture de sesiones"; exit 1; }
echo "OK    preparación: migraciones, propuestas M-D…M-V, M-E y fixture"
# 1) M-W0 (aditiva) y su prueba
PSQL nexa_plantilla --single-transaction -f $D/M-W0_persona_auth.sql >/dev/null
PSQL nexa_plantilla -f $D/prueba-persona-auth.sql 2>&1 | tee /tmp/w6_persona.log | grep -q "PRUEBAS DE api.mi_persona OK" && echo "OK    api.mi_persona (M-W0): persona, empresa por membresía, rol, MFA inscrito/aal2, plataforma, varias empresas, sesión revocada, exposición" || { echo "FALLO: api.mi_persona"; tail -8 /tmp/w6_persona.log; exit 1; }
# 2) M-W exige la confirmación de respaldo
PSQL postgres -c "create database nexa_w template nexa_plantilla"
if PSQL nexa_w --single-transaction -f $D/M-W_retiro_login_demo.sql >/tmp/w6_sin_respaldo.log 2>&1; then echo "FALLO: M-W se aplicó sin confirmar el respaldo"; exit 1; fi
grep -q "falta -v respaldo=confirmado" /tmp/w6_sin_respaldo.log && [ "$(PSQL nexa_w -At -c "select to_regclass('public.demo_sesiones') is not null")" = t ] && echo "OK    M-W se niega sin -v respaldo=confirmado y no cambia nada" || { echo "FALLO: guarda de respaldo de M-W"; tail -3 /tmp/w6_sin_respaldo.log; exit 1; }
# 3) M-W aplicada: pruebas de catálogo y de comportamiento + las pruebas de la capa api que deben seguir verdes
PSQL nexa_w -v respaldo=confirmado --single-transaction -f $D/M-W_retiro_login_demo.sql >/dev/null
PSQL nexa_w -f $D/prueba-retiro-login-demo.sql 2>&1 | tee /tmp/w6_retiro.log | grep -q "PRUEBAS DEL RETIRO DE LA SESIÓN PROPIA (M-W) OK" && echo "OK    M-W: tablas y envoltorios retirados, nexa_app sin privilegios de sesión, token propio rechazado, Supabase Auth intacto" || { echo "FALLO: prueba del retiro (M-W)"; tail -8 /tmp/w6_retiro.log; exit 1; }
PSQL nexa_w -f $D/prueba-api-identidad.sql 2>&1 | tee /tmp/w6_api_id.log | grep -q "PRUEBAS DE IDENTIDAD DE AUTH Y ESQUEMA API OK" && echo "OK    tras M-W: prueba de identidad de Auth y esquema api (W1/W2) sigue en verde" || { echo "FALLO: identidad de Auth tras M-W"; tail -8 /tmp/w6_api_id.log; exit 1; }
PSQL nexa_w -f $D/prueba-api-lecturas.sql 2>&1 | tee /tmp/w6_api_lec.log | grep -q "PRUEBAS DE LECTURAS POR LA DATA API OK" && echo "OK    tras M-W: lecturas por la Data API (W4) siguen en verde" || { echo "FALLO: lecturas tras M-W"; tail -8 /tmp/w6_api_lec.log; exit 1; }
# 4) R1 en la base: la sonda fabricaba una sesión escribiendo en demo_sesiones; ya no hay tabla donde hacerlo
SAL=$(PSQL nexa_w -At -c "do \$\$ begin insert into public.demo_sesiones (token_hash, usuario, creada_en, ultima_en) values (repeat('a',64), 'propa', now(), now()); end \$\$" 2>&1 || true)
grep -q "does not exist\|no existe" <<< "$SAL" && echo "OK    R1 cerrada en la base: no hay tabla donde fabricar sesiones" || { echo "FALLO: sigue existiendo donde fabricar sesiones"; exit 1; }
# 5) reversión de M-W en otra copia: vuelven las tablas (vacías) y las funciones exactas; con una sesión propia nueva el token vuelve a funcionar; el respaldo desaparece
PSQL postgres -c "create database nexa_rev template nexa_w"
PSQL nexa_rev -f $D/reversion-M-W.sql >/dev/null 2>/tmp/w6_rev.log || { echo "FALLO: reversión de M-W"; tail -5 /tmp/w6_rev.log; exit 1; }
PSQL nexa_rev -c "insert into public.demo_credenciales (usuario, user_id, nombre, empresa_id, sal, hash) values ('propa', '00000000-0000-0000-0000-0000000000c1', 'Propa', '10000000-0000-0000-0000-00000000000a', repeat('a',32), repeat('b',64)); insert into public.demo_sesiones (token_hash, usuario, creada_en, ultima_en) values (encode(sha256(convert_to('tok-reversion-0123456789', 'UTF8')), 'hex'), 'propa', now(), now());"
[ "$(PSQL nexa_rev -At -c "select o_empresa from public.fel__sesion_empresa('tok-reversion-0123456789')")" = "10000000-0000-0000-0000-00000000000a" ] \
 && [ "$(PSQL nexa_rev -At -c "select to_regclass('public.zz_respaldo_m_w') is null and to_regprocedure('public.fel__sesion(text)') is not null and to_regprocedure('public.fel_aud_acceso(text,text,jsonb)') is not null and (select count(*) from pg_proc where proname like 'fel\_ses\_sys\_%') > 0")" = t ] \
 && [ "$(PSQL nexa_rev -At -c "select count(*) from pg_proc where pronamespace='public'::regnamespace and pg_get_functiondef(oid) ~ 'demo_credenciales' and proname='fel_adm_asignaciones_listar'")" = 1 ] \
 && echo "OK    reversión de M-W: tablas vacías, fel__sesion, envoltorios fel_ses_sys_*/fel_pla_sys_*, fel_aud_acceso y panel restaurados exactos; el token propio vuelve a funcionar; sin respaldo residual" || { echo "FALLO: estado tras revertir M-W"; exit 1; }
PSQL nexa_rev -f $D/prueba-persona-auth.sql 2>&1 | grep -q "PRUEBAS DE api.mi_persona OK" && echo "OK    tras revertir M-W, api.mi_persona (M-W0) sigue funcionando" || { echo "FALLO: mi_persona tras revertir M-W"; exit 1; }
# 6) reversión de M-W0
PSQL postgres -c "create database nexa_rev0 template nexa_plantilla"; PSQL nexa_rev0 -f $D/reversion-M-W0.sql >/dev/null
[ "$(PSQL nexa_rev0 -At -c "select to_regprocedure('api.mi_persona()') is null")" = t ] && echo "OK    reversión de M-W0: api.mi_persona retirada" || { echo "FALLO: reversión de M-W0"; exit 1; }
echo "RETIRO DE LA SESIÓN PROPIA (SQL) OK"
