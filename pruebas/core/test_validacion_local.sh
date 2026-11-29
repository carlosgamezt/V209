#!/usr/bin/env bash
# La VALIDACIÓN REAL (validacion_real.ts) y sus plantillas SQL de cuentas, datos y retiro, ejecutadas aquí contra un simulador de Supabase sobre PostgreSQL real con CORE C00…C14 y la pasarela real.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/core-val-$$; PORT=$((59100 + RANDOM % 150)); M=core/supabase/migraciones; PR=supabase/propuestas/core
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa_core"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa_core -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1
Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb); create table public.pa_docs (col text, id text, data jsonb, primary key (col, id)); alter table public.pa_docs enable row level security; grant select on public.pa_docs to authenticated" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -c "grant usage on schema auth to anon, authenticated" >/dev/null
gen() { head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20; }
export A_PASS=$(gen) B_PASS=$(gen) ADM_PASS=$(gen) C_PASS=$(gen)
sed "s/__PASS_A__/$A_PASS/; s/__PASS_B__/$B_PASS/; s/__PASS_ADM__/$ADM_PASS/; s/__PASS_C__/$C_PASS/" $PR/validacion_cuentas.sql | Q -At >$D/c.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "plantilla de cuentas"; }
grep -q '"cuentas_de_prueba": 4' $D/c.txt && ok "plantilla de cuentas: 4 cuentas de prueba con su perfil de CORE (disparador)"
if sed "s/__PASS_A__/x/; s/__PASS_B__/x/; s/__PASS_ADM__/x/; s/__PASS_C__/x/" $PR/validacion_cuentas.sql | Q -At >/dev/null 2>&1; then fallo "debía negarse a duplicar cuentas"; fi; ok "la plantilla de cuentas se niega a duplicarlas"
Q -At -f $PR/validacion_datos.sql >$D/d.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "plantilla de datos"; }; grep -q '"empresas_de_prueba": 2' $D/d.txt && ok "plantilla de datos: 2 empresas de prueba y 1 administrador de plataforma de prueba"
export PGSOCK=/tmp PGPORT=$PORT PGUSER=postgres PGDB=nexa_core
timeout 280 deno run -A pruebas/core/validacion_local_test.ts >$D/val.txt 2>&1 && VAL=0 || VAL=$?
{ grep -E "^OK" $D/val.txt | wc -l; } | xargs -I{} echo "      ({} comprobaciones OK en la validación)"; { grep -E "^(FALLO|   ↳)" $D/val.txt | head -24 || true; }
grep -q "^VALIDACION REAL OK" $D/val.txt && ok "validacion_real.ts completa contra el simulador (autenticación, JWT, sesiones, MFA, aislamiento, roles, módulos, pase, auditoría)" || { tail -15 $D/val.txt; fallo "la validación real falla"; }
! grep -E "$A_PASS|$B_PASS|$ADM_PASS|$C_PASS" $D/val.txt >/dev/null && ok "la salida de la validación no contiene ninguna contraseña" || fallo "una contraseña aparece en la salida"
! grep -E "eyJ[A-Za-z0-9_-]{20,}\." $D/val.txt >/dev/null && ok "la salida de la validación no contiene ningún JWT" || fallo "un JWT aparece en la salida"
Q -At -f $PR/validacion_retirar.sql >$D/r.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "plantilla de retiro"; }
grep -q '"cuentas_restantes": 0' $D/r.txt && grep -q '"empresas_restantes": 0' $D/r.txt && grep -q '"modulo_prueba_restante": 0' $D/r.txt && grep -q '"admins_de_prueba_restantes": 0' $D/r.txt && grep -q '"claves_restantes": 0' $D/r.txt && grep -q '"perfiles_restantes": 0' $D/r.txt && ok "retiro: no queda ninguna cuenta, empresa, módulo, clave, perfil ni administrador de prueba" || { cat $D/r.txt; fallo "el retiro dejó residuos"; }
Q -At -f $PR/validacion_retirar.sql >/dev/null 2>&1 && ok "el retiro es idempotente (se puede repetir)" || fallo "idempotencia del retiro"
[ "$(Q -At -c "select count(*) from core.empresas")" = 0 ] && [ "$(Q -At -c "select string_agg(codigo, ',' order by codigo) from core.modulos")" = "core" ] && ok "CORE queda exactamente como antes de la validación (0 empresas; solo el módulo core); solo permanece la auditoría inmutable" || fallo "residuos en CORE"
echo "VALIDACION LOCAL OK"
