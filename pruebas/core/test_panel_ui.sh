#!/usr/bin/env bash
# El PANEL MAESTRO (nexa/core.html) en navegador real, PC y celular, contra el simulador local de Supabase sobre PostgreSQL real con CORE C00…C15.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/core-ui-$$; PORT=$((59450 + RANDOM % 150)); M=core/supabase/migraciones; PR=supabase/propuestas/core
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
cleanup() { [ -n "${FP:-}" ] && kill $FP 2>/dev/null || true; su pgtest -s /bin/bash -c "'$PGBIN'/pg_ctl -D '$D' -m immediate stop >/dev/null" || true; rm -rf "$D"; }; trap cleanup EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa_core"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa_core -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1
Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones C20_limites_modulos C21_control_facturacion; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
# C20: el módulo fel registrado (como en producción) para probar el editor de límites
Q -c "select core.registrar_manifiesto(\$j\$$(tr -d '\n' < core/manifiestos/fel.json)\$j\$::jsonb)" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto de fel"; }
gen() { head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20; }
export A_PASS=$(gen) B_PASS=$(gen) ADM_PASS=$(gen) C_PASS=$(gen)
sed "s/__PASS_A__/$A_PASS/; s/__PASS_B__/$B_PASS/; s/__PASS_ADM__/$ADM_PASS/; s/__PASS_C__/$C_PASS/" $PR/validacion_cuentas.sql | Q -At >/dev/null; Q -At -f $PR/validacion_datos.sql >/dev/null
Q -c "grant usage on schema auth to anon, authenticated" >/dev/null
# v578 · C22: si el cliente tiene la verificación en dos pasos en pausa, el servidor también (como core_mfa_pausa.sql en producción)
if grep -q "const MFA_OBLIGATORIA=false" nexa/core.html; then Q -c "update core.parametros set valor = 0 where clave = 'plataforma_mfa_obligatoria'" >/dev/null; fi
export PGSOCK=/tmp PGPORT=$PORT PGUSER=postgres PGDB=nexa_core
mkfifo $D/in; ( deno run -A pruebas/core/servidor_falso_main.ts < $D/in > $D/falso.txt 2>&1 ) & FP=$!; exec 9> $D/in
for i in $(seq 1 60); do grep -q "^URL=" $D/falso.txt 2>/dev/null && break; sleep 0.5; done
export FALSO_URL=$(grep "^URL=" $D/falso.txt | head -1 | cut -d= -f2); [ -n "$FALSO_URL" ] || { cat $D/falso.txt; fallo "no arrancó el simulador"; }
ok "simulador de Supabase sobre PostgreSQL real con CORE C00…C15 y datos de prueba"
timeout 400 node pruebas/core/panel_ui_test.cjs > $D/ui.txt 2>&1 && R=0 || R=$?
grep -E "^(OK|FALLO|ERROR)" $D/ui.txt || true
[ $R = 0 ] && grep -q "PANEL UI OK" $D/ui.txt && ok "panel maestro: $(grep -c '^OK' $D/ui.txt) comprobaciones en navegador (PC y celular)" || { tail -12 $D/ui.txt; fallo "panel maestro"; }
echo "PANEL UI LOCAL OK"
