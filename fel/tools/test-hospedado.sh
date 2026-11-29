#!/usr/bin/env bash
# Prueba LOCAL (sin red, sin proyectos reales) de las fases hospedadas: PostgreSQL temporal con el shim de Supabase + API de gestión FALSA en 127.0.0.1. Comprueba que cada fase funciona con --simulado y que las guardas se niegan donde deben.
#   bash tools/test-hospedado.sh
set -uo pipefail
cd "$(dirname "$0")/.."
PGBIN=${FEL_PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; DATA=/tmp/fel-hosp-pg-$$; PORT=$((58000 + RANDOM % 900)); APIP=$((59000 + RANDOM % 900)); REF=abcdefghij0123456789
as_pg() { if [ "$(id -u)" = 0 ]; then su pgtest -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
if [ "$(id -u)" = 0 ] && ! id pgtest >/dev/null 2>&1; then useradd -m pgtest; fi
as_pg "mkdir -p '$DATA' && '$PGBIN/initdb' -D '$DATA' -A trust -U postgres >/dev/null" && as_pg "'$PGBIN/pg_ctl' -D '$DATA' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1 -c fsync=off' -w -l '$DATA/log' start >/dev/null"
API_PID=""; limpiar() { [ -z "$API_PID" ] || kill "$API_PID" 2>/dev/null; as_pg "'$PGBIN/pg_ctl' -D '$DATA' -m immediate stop >/dev/null" || true; rm -rf "$DATA"; }; [ "${FEL_TEST_MANTENER:-0}" = 1 ] && trap 'echo "MANTENIDO puerto $PORT ($DATA)"' EXIT || trap limpiar EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -q -X -c "create database nexafeltest" && "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexafeltest -q -X -f tools/shim_supabase.sql >/dev/null || { echo "FALLO shim"; exit 1; }
python3 tools/hospedado-api-falsa.py $APIP $REF > /tmp/fel-api-falsa.$$ 2>&1 & API_PID=$!; for i in $(seq 1 30); do grep -q LISTO /tmp/fel-api-falsa.$$ && break; sleep 0.2; done
export FEL_HOSP_SIMULADO=1 FEL_TEST_REF=$REF FEL_TEST_URL_ADMIN="postgres://postgres@127.0.0.1:$PORT/nexafeltest" FEL_TEST_ACCESS_TOKEN=token-falso FEL_TEST_SEMILLA="semilla-de-prueba-0123456789-abcdefghijklmnop" FEL_TEST_CONFIRMO=nexa-fel-test \
       FEL_API_GESTION="http://127.0.0.1:$APIP" FEL_TEST_PROYECTO_URL="http://127.0.0.1:$APIP" FEL_TEST_APP_URL="https://app.ejemplo.test" FEL_HOSP_PUERTO_LOCAL=$PORT FEL_DEMO_PROYECTO_REF=
BAD=0; chk() { if eval "$2" >/tmp/fel-hosp-out.$$ 2>&1; then echo "OK    $1"; else echo "FALLO $1"; tail -5 /tmp/fel-hosp-out.$$; BAD=$((BAD + 1)); fi; }
nega() { if eval "$2" >/tmp/fel-hosp-out.$$ 2>&1; then echo "FALLO $1 (debía negarse)"; BAD=$((BAD + 1)); else grep -q "$3" /tmp/fel-hosp-out.$$ && echo "OK    $1" || { echo "FALLO $1 (se negó por otra causa)"; tail -3 /tmp/fel-hosp-out.$$; BAD=$((BAD + 1)); }; fi; }
H="bash tools/hospedado.sh"
chk "preflight simulado" "$H preflight --simulado"
nega "preflight: sin semilla reporta lo que falta" "env -u FEL_TEST_SEMILLA $H preflight --simulado" "FALTAN.*FEL_TEST_SEMILLA"
nega "preflight: el ref de nexa-demo se niega" "FEL_TEST_REF=sbmchmknfercbtziwrge $H preflight --simulado" "ES el de nexa-demo"
nega "preflight: un ref prohibido (producción/CORE) se niega" "FEL_TEST_REFS_PROHIBIDOS=$REF,otro $H preflight --simulado" "proyecto prohibido"
nega "preflight: sin confirmación" "env -u FEL_TEST_CONFIRMO $H preflight --simulado" "FEL_TEST_CONFIRMO"
nega "una cadena local sin --simulado se niega" "env -u FEL_HOSP_SIMULADO bash tools/hospedado-preflight.sh" "cadena local sin --simulado"
nega "la cadena de administración con otro usuario se niega (modo hospedado)" "FEL_TEST_URL_ADMIN='postgres://postgres.otroproyecto0000000:x@aws-0-us.pooler.supabase.com:5432/postgres' FEL_HOSP_SIMULADO=0 bash tools/hospedado-preflight.sh" "usuario de FEL_TEST_URL_ADMIN"
nega "la API de gestión solo admite su host (modo hospedado)" "FEL_HOSP_SIMULADO=0 FEL_TEST_URL_ADMIN=postgres://postgres.$REF:x@aws-0-us.pooler.supabase.com:5432/postgres FEL_API_GESTION=http://evil.example bash -c 'source tools/hospedado-comun.sh; api GET /v1/projects/$REF'" "solo puede ser https://api.supabase.com"
nega "la API rechaza rutas de otro proyecto" "bash -c 'source tools/hospedado-comun.sh; api GET /v1/projects/otroproyecto0000000'" "fuera del proyecto fijo"
chk "W0 simulado (JWKS asimétrico, Data API solo api, auth.sessions, roles)" "$H w0 --simulado"
chk "auth: aplicar y verificar" "$H auth --simulado"
chk "migraciones: la cadena vigente en modo remoto (PostgreSQL local)" "$H migraciones --simulado"
chk "migraciones: segunda ejecución idempotente (todo ya registrado)" "$H migraciones --simulado | grep -c 'ya aplicado' | grep -qv '^0$'"
chk "desplegar simulado: construye, genera env-files sin FEL_SYS_ en nexa-api" "$H desplegar --simulado"
chk "validar: pruebas como nexa_app y nexa_sys (incluye mig32 y plazo)" "$H validar --simulado"
chk "sondas R1/R2/R3" "$H sondas --simulado"
nega "retirar exige confirmación" "$H retirar --simulado" "RETIRAR-NEXA-FEL-TEST"
chk "retirar con confirmación" "FEL_RETIRAR_CONFIRMO=RETIRAR-NEXA-FEL-TEST $H retirar --simulado"
# mutaciones del entorno
kill $API_PID 2>/dev/null; python3 tools/hospedado-api-falsa.py $APIP $REF --sin-asimetricas > /tmp/fel-api-falsa.$$ 2>&1 & API_PID=$!; for i in $(seq 1 30); do grep -q LISTO /tmp/fel-api-falsa.$$ && break; sleep 0.2; done
nega "W0: un proyecto con HS256 heredado FALLA" "$H w0 --simulado" "HS256"
chk "la configuración de secretos nunca imprime valores" "! { bash tools/hospedado-secretos.sh nombres; $H preflight --simulado; } 2>&1 | grep -F -e \"\$FEL_TEST_SEMILLA\" -e token-falso"
rm -f /tmp/fel-api-falsa.$$ /tmp/fel-hosp-out.$$
[ "$BAD" = 0 ] && { echo "HOSPEDADO (simulado) OK"; exit 0; } || { echo "HOSPEDADO (simulado) CON $BAD FALLO(S)"; exit 1; }
