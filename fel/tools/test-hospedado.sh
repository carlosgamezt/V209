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
tiene() { grep -e "$1" >/dev/null; }; tienex() { grep -x -e "$1" >/dev/null; }   # sin «grep -q»: con pipefail, un lector que sale antes de tiempo rompería el emisor
# ---- Digifact TEST, página web y cuenta (todo APAGADO por defecto). Valores FALSOS; nunca se llama a Digifact, a Cloudflare ni a Supabase reales.
DG_EMISOR='{"nombre":"EMISOR DE PRUEBA","nombreComercial":"EP","afiliacionIva":"GEN","codigoEstablecimiento":"1","correo":"","direccion":{"direccion":"3a Calle #5 zona 1","codigoPostal":"01001","municipio":"GUATEMALA","departamento":"GUATEMALA","pais":"GT"},"frases":[{"tipo":1,"escenario":1}]}'
DG_PASS="PASS-FALSA-DIGIFACT-#9 con espacio"; DG_USER="USUARIO-FALSO-DG"; DG_NIT=5888492
DG_HUELLA=$(deno eval "import { huellaEmisor } from 'file://$PWD/proveedores/src/datos_emisor.ts'; const d = JSON.parse(Deno.args[0]); d.nit = '$DG_NIT'; console.log(await huellaEmisor(d));" "$DG_EMISOR" 2>/dev/null)
DGE="FEL_TEST_DIGIFACT=habilitado FEL_TEST_DIGIFACT_USERNAME=$DG_USER FEL_TEST_DIGIFACT_NIT=$DG_NIT FEL_TEST_DIGIFACT_HUELLA=$DG_HUELLA"
export FEL_TEST_DIGIFACT_PASSWORD="$DG_PASS" FEL_TEST_DIGIFACT_EMISOR="$DG_EMISOR"
chk "huella de prueba calculada" "[[ \"$DG_HUELLA\" =~ ^[0-9a-f]{16}\$ ]]"
chk "preflight con digifact=habilitado y los cinco secretos: forma válida" "env $DGE $H preflight --simulado | tiene 'los cinco secretos están'"
nega "preflight con digifact=habilitado sin secretos: reporta TODO lo que falta" "env -u FEL_TEST_DIGIFACT_PASSWORD -u FEL_TEST_DIGIFACT_EMISOR FEL_TEST_DIGIFACT=habilitado FEL_TEST_DIGIFACT_USERNAME=x FEL_TEST_DIGIFACT_NIT=1 FEL_TEST_DIGIFACT_HUELLA=0123456789abcdef $H preflight --simulado" "FALTAN.*FEL_TEST_DIGIFACT_PASSWORD.*FEL_TEST_DIGIFACT_EMISOR"
nega "preflight: una huella mal formada se rechaza" "env $DGE FEL_TEST_DIGIFACT_HUELLA=xyz $H preflight --simulado" "16 caracteres"
nega "preflight: un emisor que no es JSON se rechaza" "env $DGE FEL_TEST_DIGIFACT_EMISOR=no-es-json $H preflight --simulado" "no es un JSON"
nega "preflight: una referencia de autorización inválida se rechaza" "env $DGE FEL_TEST_DIGIFACT_REFERENCIA=cualquiera $H preflight --simulado" "CICLO-TEST o un GUID"
nega "preflight: correo por Digifact sin Digifact se rechaza" "env FEL_TEST_DIGIFACT_CORREO=habilitado $H preflight --simulado" "exige digifact=habilitado"
chk "preflight con Digifact APAGADO no carga ni exige secretos" "env -u FEL_TEST_DIGIFACT_PASSWORD -u FEL_TEST_DIGIFACT_EMISOR $H preflight --simulado | tiene 'Digifact TEST APAGADO'"
chk "preflight informa PRESENCIA (sin valores) cuando el flujo la comunica" "env -u FEL_TEST_DIGIFACT_PASSWORD -u FEL_TEST_DIGIFACT_EMISOR PRESENTE_FEL_TEST_DIGIFACT_USERNAME=true $H preflight --simulado | tiene 'para activarlo faltaría crear.*FEL_TEST_DIGIFACT_PASSWORD'"
T=$(mktemp -d)
chk "env-file de nexa-api con Digifact (todo o nada, comillas simples, emisor en base64)" "env $DGE FEL_TEST_DIGIFACT_CORREO=habilitado bash tools/hospedado-secretos.sh generar $T/a.env && grep -qx \"FEL_DIGIFACT_TEST='habilitado'\" $T/a.env && grep -qx \"FEL_DIGIFACT_TEST_EMPRESA='10000000-0000-0000-0000-00000000000a'\" $T/a.env && grep -qF \"DIGIFACT_TEST_PASSWORD='$DG_PASS'\" $T/a.env && grep -qx \"FEL_DIGIFACT_AUTORIZA_REFERENCIA='CICLO-TEST'\" $T/a.env && grep -qx \"FEL_DIGIFACT_CORREO='habilitado'\" $T/a.env && ! grep -qF 'EMISOR DE PRUEBA' $T/a.env && ! grep -q DIGIFACT $T/a.env.sys && ! grep -q FEL_SYS_ $T/a.env"
chk "anulación en TEST: solo con digifact_anulacion=test (valor exacto) y nunca en nexa-sys" "env $DGE FEL_TEST_DIGIFACT_ANULACION=test bash tools/hospedado-secretos.sh generar $T/an.env && grep -qx \"FEL_DIGIFACT_ANULACION='test'\" $T/an.env && ! grep -q ANULACION $T/an.env.sys && ! grep -q FEL_DIGIFACT_ANULACION $T/a.env"
nega "la anulación en TEST sin Digifact se niega al generar" "FEL_TEST_DIGIFACT_ANULACION=test bash tools/hospedado-secretos.sh generar $T/an2.env" "exige digifact=habilitado"
chk "correo por Digifact: SIN lista de destinatarios ni secreto por destinatario" "! grep -qE 'DESTINATARIOS|FEL_CORREO|RESEND' $T/a.env"
chk "con Digifact apagado el env-file no lleva nada de Digifact" "bash tools/hospedado-secretos.sh generar $T/b.env && ! grep -q DIGIFACT $T/b.env"
nega "el correo por Digifact sin Digifact se niega al generar" "FEL_TEST_DIGIFACT_CORREO=habilitado bash tools/hospedado-secretos.sh generar $T/c.env" "exige digifact=habilitado"
nega "un secreto con comilla simple se rechaza" "env $DGE FEL_TEST_DIGIFACT_USERNAME=\"o'malley\" bash tools/hospedado-secretos.sh generar $T/d.env" "comilla simple"
chk "ni los env-files ni la salida imprimen valores de Digifact" "! { env $DGE bash tools/hospedado-secretos.sh generar $T/e.env; bash tools/hospedado-secretos.sh nombres; } 2>&1 | grep -F -e \"$DG_PASS\" -e \"$DG_USER\""
chk "desplegar simulado CON Digifact (construye y verifica sin imprimir valores)" "env $DGE FEL_TEST_DIGIFACT_CORREO=habilitado $H desplegar --simulado 2>&1 | tee $T/desp.txt | tiene 'Digifact TEST incluido' && ! grep -qF \"$DG_PASS\" $T/desp.txt"
api_falsa() { curl -sS -H 'Authorization: Bearer x' -X "$1" "http://127.0.0.1:$APIP/v1/projects/$REF/secrets" ${2:+--data "$2"}; }
api_falsa POST '[{"name":"DIGIFACT_TEST_PASSWORD","value":"x"},{"name":"FEL_DIGIFACT_TEST","value":"x"},{"name":"FEL_PROXY_SECRETO","value":"x"}]' >/dev/null
chk "desplegar con Digifact APAGADO retira de la función sus secretos (y solo esos)" "$H desplegar --simulado | tiene 'secretos de Digifact retirados' && ! api_falsa GET | tiene DIGIFACT && api_falsa GET | tiene FEL_PROXY_SECRETO"
chk "fase digifact (simulada): reglas de la función + huella aprobada, sin Digifact real" "env $DGE $H digifact --simulado | tiene 'OMITIDO' && env $DGE $H digifact --simulado | tiene 'RESULTADO: configuración COMPLETA'"
nega "fase digifact: la huella equivocada NO habilita" "env $DGE FEL_TEST_DIGIFACT_HUELLA=0000000000000000 $H digifact --simulado" "no coincide\\|NO "
nega "fase digifact exige digifact=habilitado" "$H digifact --simulado" "exige digifact=habilitado"
# página web: Cloudflare falso y wrangler falso (solo registra los argumentos; los valores secretos llegan por entrada estándar y no se guardan)
CFE="FEL_TEST_CF_API_TOKEN=cf-token-falso FEL_TEST_CF_ACCOUNT_ID=$(printf 'b%.0s' $(seq 32)) CLOUDFLARE_API_BASE=http://127.0.0.1:$APIP WRANGLER_CMD=$T/wrangler"
printf '#!/usr/bin/env bash\necho "$*" >> %s/wr.txt; case "$*" in *secret*) cat >/dev/null;; esac\n' "$T" > "$T/wrangler"; chmod +x "$T/wrangler"
chk "pagina: proyecto de Pages de pruebas (nombre fijo) y su subdominio" "env $CFE bash tools/hospedado-pagina.sh proyecto --simulado | tienex 'HOST=nexa-fel-test-web.pages.dev'"
chk "pagina: el nombre del proyecto no se puede cambiar por entorno (siempre nexa-fel-test-web)" "env $CFE PAGES_PROYECTO=nexa-fel-demo bash tools/hospedado-pagina.sh proyecto --simulado | tienex 'HOST=nexa-fel-test-web.pages.dev'"
nega "pagina: sin secretos de Cloudflare se niega" "bash tools/hospedado-pagina.sh proyecto --simulado" "falta FEL_TEST_CF_API_TOKEN"
nega "pagina: una API de Cloudflare propia solo se admite con --simulado" "env $CFE FEL_HOSP_SIMULADO=0 FEL_TEST_URL_ADMIN=postgres://postgres.$REF:x@aws-0-us.pooler.supabase.com:5432/postgres bash tools/hospedado-pagina.sh proyecto" "CLOUDFLARE_API_BASE solo se admite"
chk "pagina: construye (sin credenciales ni Supabase en el navegador), fija los dos secretos de Pages y despliega" "env $CFE FEL_TEST_PAGES_HOST=nexa-fel-test-web.pages.dev bash tools/hospedado-pagina.sh publicar --simulado && grep -q 'pages secret put FUNCION_URL --project-name nexa-fel-test-web' $T/wr.txt && grep -q 'pages secret put PROXY_SECRETO --project-name nexa-fel-test-web' $T/wr.txt && grep -q 'pages deploy dist/hospedado/pagina --project-name nexa-fel-test-web' $T/wr.txt && ! grep -qE 'cf-token-falso|semilla' $T/wr.txt"
chk "pagina: el navegador no recibe credenciales (la página construida no nombra Supabase, Digifact ni claves)" "! grep -rEl 'supabase\.co|testnucgt|DIGIFACT_TEST|service_role' dist/hospedado/pagina --include=*.html --include=*.js --include=*.css --exclude=_worker.js"
chk "pagina: la CSP de la página no se amplió (solo mismo sitio)" "grep -q \"connect-src 'self';\" dist/hospedado/pagina/_headers && grep -q \"frame-ancestors 'none'\" dist/hospedado/pagina/_headers"
chk "pagina: retirar borra solo el proyecto de pruebas" "env $CFE bash tools/hospedado-pagina.sh retirar --simulado | tiene 'nexa-fel-test-web retirado'"
chk "fase pagina completa (proyecto → Auth con su URL → desplegar con sus nombres → publicar)" "env $CFE $H pagina --simulado | tiene 'página desplegada en https://nexa-fel-test-web.pages.dev'"
chk "la función recibe FEL_DEMO_HOSTS y FEL_AUTH_APP_URL de la página" "env $CFE FEL_TEST_HOSTS=nexa-fel-test-web.pages.dev FEL_TEST_APP_URL=https://nexa-fel-test-web.pages.dev bash tools/hospedado-secretos.sh generar $T/f.env && grep -qx 'FEL_DEMO_HOSTS=nexa-fel-test-web.pages.dev' $T/f.env && grep -qx 'FEL_AUTH_APP_URL=https://nexa-fel-test-web.pages.dev' $T/f.env"
# el flujo completo parte de una base NUEVA (las pruebas de SQL de «validar» no son repetibles sobre la misma base)
chk "base de ensayo reiniciada para el flujo completo" "\"$PGBIN/psql\" -h /tmp -p $PORT -U postgres -q -X -c 'drop database nexafeltest with (force)' -c 'create database nexafeltest' && \"$PGBIN/psql\" -h /tmp -p $PORT -U postgres -d nexafeltest -q -X -f tools/shim_supabase.sql >/dev/null"
psql "$FEL_TEST_URL_ADMIN" -q -X -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'duena@ejemplo.test') on conflict do nothing" >/dev/null 2>&1
chk "todo simulado con digifact, correo, página y cuenta (orden y exportaciones entre fases)" "env $CFE $DGE FEL_TEST_DIGIFACT_CORREO=habilitado FEL_TEST_PAGINA=si FEL_TEST_CUENTA_CORREO=duena@ejemplo.test $H todo --simulado > $T/todo.txt 2>&1; grep -q 'TODO OK (hasta sondas); página: https://nexa-fel-test-web.pages.dev' $T/todo.txt && [ \"\$(grep -n -E 'FASE: (migraciones|auth|desplegar|digifact|pagina|validar|sondas|cuenta)' $T/todo.txt | sed -E 's/.*FASE: ([a-z]+).*/\\1/' | tr '\\n' ' ')\" = 'migraciones auth desplegar digifact pagina validar sondas cuenta ' ] || { tail -15 $T/todo.txt; false; }"
# ---- política de autenticación por rol (M-Z2/M-Z3), personas de prueba, contrato amr y SMTP intercambiable. Todo local: PostgreSQL de prueba y API de gestión falsa (nunca Supabase, Digifact ni correo reales).
chk "politica: sin pedirla, la cadena remota OMITE M-Z2/M-Z3 (apagado por defecto)" "[ \"\$(psql \"$FEL_TEST_URL_ADMIN\" -At -c \"select to_regprocedure('public.fel__exigir_nivel(text)') is null\")\" = t ]"
nega "emisor-aal1 sin la política aplicada se niega" "$H emisor-aal1 --simulado" "excepción del emisor no está activa\\|exige\\|no existe"
chk "politica: aplica M-Z2 y M-Z3 y ACTIVA la excepción del emisor (ventana 10, dispositivos 90 días y 5)" "$H politica --simulado | tee $T/pol.txt | tiene 'excepción del EMISOR ACTIVA' && tiene 'dispositivos 90 días y máximo 5' < $T/pol.txt && tiene 'reforzada por correo APAGADA' < $T/pol.txt"
chk "politica: idempotente (segunda ejecución)" "$H politica --simulado | tiene 'excepción del EMISOR ACTIVA'"
$H emisor-aal1 --simulado > $T/em.txt 2>&1; true
chk "emisor-aal1 (simulado): el emisor con aal1 solo EMITE; usuarios, credenciales, canales, anulaciones, configuración y resolver los rechaza la base; el administrador aal1 no obtiene nada" "grep -q 'restantes' $T/em.txt && grep -q 'con aal1 la base rechaza las' $T/em.txt && grep -q 'aislamiento multiempresa' $T/em.txt || { grep -E 'MATRIZ|NO_EMISION_ACEPTADA| d=false' $T/em.txt | grep -v 'EMISION certificacion\|EMISION correo' | tail -5 | cut -c1-200; false; }"
$H medir --simulado > $T/med.txt 2>&1; true
chk "medir (simulado): prepara la persona de prueba y NO hace mediciones HTTP ni llama a Digifact" "grep -q 'sin mediciones HTTP' $T/med.txt"
FEL_TEST_CUENTA_CORREO=propietario@nexa-test.example $H tiempos-reales --simulado > $T/tr.txt 2>&1; true
chk "tiempos-reales (simulado): solo lectura de la auditoría, sin escribir ni llamar a Digifact" "grep -q 'TIEMPOS REALES leídos' $T/tr.txt"
FEL_TEST_CUENTA_CORREO=propietario@nexa-test.example $H catalogo-verificar --simulado > $T/cv.txt 2>&1; true
chk "catalogo-verificar (simulado): lee conceptos y miembros (solo conteos) y reporta el resultado" "grep -qE 'los 20 productos|FALLO el propietario ve' $T/cv.txt"
chk "emisor-aal1: ninguna función no emisora es aceptada por el nivel" "grep -q 'no_emision_aceptadas=0' $T/em.txt"
chk "emisor-aal1: las tres operaciones de emisión pasan el nivel" "[ \"\$(grep -c 'EMISION .*pasa el nivel' $T/em.txt)\" -ge 3 ]"
chk "totp-aal2 (simulado): persona de prueba propietaria sin TOTP y sin recorrido HTTP" "$H totp-aal2 --simulado | tiene 'persona de prueba propietaria lista'"
chk "amr (simulado): el contrato real solo se verifica contra Supabase" "$H amr --simulado | tiene 'simulado'"
chk "limites (simulado): nada se contrata ni se amplía solo" "$H limites --simulado | tiene 'límites de consumo'"
nega "smtp: sin los secretos se niega" "$H smtp --simulado" "falta FEL_TEST_SMTP_HOST"
SMTPE="FEL_TEST_SMTP_HOST=smtp-relay.brevo.com FEL_TEST_SMTP_PORT=587 FEL_TEST_SMTP_USER=usuario-falso FEL_TEST_SMTP_PASS=CLAVE-SMTP-FALSA-#9 FEL_TEST_SMTP_ADMIN_EMAIL=autenticacion@ejemplo.test FEL_TEST_SMTP_SENDER_NAME=NEXA"
chk "smtp: aplica SMTP propio con tope conservador de correos por hora y no imprime la clave" "env $SMTPE $H smtp --simulado 2>&1 | tee $T/smtp.txt | tiene 'tope de 20 correos/hora' && ! grep -qF 'CLAVE-SMTP-FALSA' $T/smtp.txt"
nega "smtp: un tope absurdo se rechaza" "env $SMTPE FEL_TEST_SMTP_LIMITE_HORA=5000 $H smtp --simulado" "≤ 100"
chk "smtp-revertir: vuelve al servicio integrado" "$H smtp-revertir --simulado | tiene 'servicio INTEGRADO'"
chk "politica-revertir: desactiva la excepción del emisor (los envoltorios vuelven a exigir aal2)" "$H politica-revertir --simulado | tiene 'DESACTIVADA'"
nega "emisor-aal1 tras revertir se niega" "$H emisor-aal1 --simulado" "excepción del emisor no está activa"
# cuenta: la persona la crea el propietario en Supabase Auth; aquí solo se vincula
nega "cuenta: sin correo se niega" "$H cuenta --simulado" "cuenta_correo"
nega "cuenta: si la cuenta de Auth no existe, lo dice" "FEL_TEST_CUENTA_CORREO=nadie@ejemplo.test $H cuenta --simulado" "no existe una cuenta de Auth"
chk "cuenta: vincula la cuenta de Auth como propietaria de la empresa simulada (idempotente)" "FEL_TEST_CUENTA_CORREO=Duena@Ejemplo.test $H cuenta --simulado && FEL_TEST_CUENTA_CORREO=duena@ejemplo.test $H cuenta --simulado && [ \"\$(psql \"$FEL_TEST_URL_ADMIN\" -At -X -c \"select rol from public.miembros where user_id = '00000000-0000-0000-0000-0000000000e1' and empresa_id = '10000000-0000-0000-0000-00000000000a'\")\" = propietario ]"
chk "retirar quita también los secretos de Digifact y la página" "api_falsa POST '[{\"name\":\"DIGIFACT_TEST_NIT\",\"value\":\"x\"}]' >/dev/null; env $CFE FEL_RETIRAR_CONFIRMO=RETIRAR-NEXA-FEL-TEST $H retirar --simulado | tee $T/ret.txt | tiene 'secretos de Digifact retirados' && grep -q 'nexa-fel-test-web retirado' $T/ret.txt"
rm -rf "$T"
nega "retirar exige confirmación" "$H retirar --simulado" "RETIRAR-NEXA-FEL-TEST"
chk "retirar con confirmación" "FEL_RETIRAR_CONFIRMO=RETIRAR-NEXA-FEL-TEST $H retirar --simulado"
# mutaciones del entorno
kill $API_PID 2>/dev/null; python3 tools/hospedado-api-falsa.py $APIP $REF --sin-asimetricas > /tmp/fel-api-falsa.$$ 2>&1 & API_PID=$!; for i in $(seq 1 30); do grep -q LISTO /tmp/fel-api-falsa.$$ && break; sleep 0.2; done
nega "W0: un proyecto con HS256 heredado FALLA" "$H w0 --simulado" "HS256"
chk "la configuración de secretos nunca imprime valores" "! { bash tools/hospedado-secretos.sh nombres; $H preflight --simulado; } 2>&1 | grep -F -e \"\$FEL_TEST_SEMILLA\" -e token-falso"
rm -f /tmp/fel-api-falsa.$$ /tmp/fel-hosp-out.$$
[ "$BAD" = 0 ] && { echo "HOSPEDADO (simulado) OK"; exit 0; } || { echo "HOSPEDADO (simulado) CON $BAD FALLO(S)"; exit 1; }
