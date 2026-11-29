#!/usr/bin/env bash
# DESPACHADOR de las fases hospedadas de NEXA FEL contra el proyecto de pruebas `nexa-fel-test` (lo invoca .github/workflows/fel-hospedado.yml; también se puede probar con --simulado, sin red).
#   bash tools/hospedado.sh <fase> [--simulado]      fase = preflight | w0 | migraciones | auth | desplegar | validar | sondas | rendimiento | retirar | todo
# Cada fase se detiene en el primer fallo y no imprime secretos. Reutiliza ensayo-1e.sh, cadena-migraciones.sh (modo remoto), supabase-hospedado.sh NO (es de nexa-demo y se niega con otro proyecto: aquí se usa la CLI con el ref fijo).
# `todo` = preflight → w0 → migraciones → auth → desplegar → validar → sondas (rendimiento y retirar son fases aparte).
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
FASE=${1:-}; shift || true
ejecutar() { echo; echo "######## FASE: $1"; case "$1" in
  preflight) bash tools/hospedado-preflight.sh "$@";;
  w0) bash tools/hospedado-preflight.sh "$@" >/dev/null && bash tools/hospedado-w0.sh "$@";;
  migraciones) guardas_destino
    FEL_TEST_REFS_PROHIBIDOS="${FEL_TEST_REFS_PROHIBIDOS:-}" bash tools/cadena-migraciones.sh remoto || return 1
    if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'fixture'")" = 0 ] && [ "$(psql_admin -At -c "select to_regclass('public.demo_credenciales') is not null")" = t ]; then
      psql_admin -f docs/multiempresa/propuesta/fixture-sesion.sql >/dev/null && psql_admin -c "insert into public.zz_cadena_registro (id) values ('fixture')" >/dev/null && ok "datos SIMULADOS cargados (dos empresas, establecimientos 2 y 67, personas de prueba)"; fi;;
  auth) guardas_destino; bash tools/hospedado-auth.sh aplicar "$@";;
  desplegar) guardas_destino; (cd demo-facturacion && deno run -A nube/construir_hospedado.ts) || return 1
    T=$(mktemp -d); trap 'rm -rf "$T"' RETURN; bash tools/hospedado-secretos.sh generar "$T/api.env" "$@" || return 1
    grep -q '^FEL_SYS_' "$T/api.env" && { echo "FALLO nexa-api con FEL_SYS_*"; return 1; }
    if simulado; then ok "(simulado) construcción y env-files verificados; no se llama a la CLI de Supabase"; return 0; fi
    command -v supabase >/dev/null || fallo "falta la CLI de Supabase (acción .github/actions/supabase-cli)"; export SUPABASE_ACCESS_TOKEN="$FEL_TEST_ACCESS_TOKEN"
    # los secretos son POR PROYECTO: se fijan los de ambas funciones juntos (nexa-api no los usa: su código no los nombra, lo vigila la guarda estática y el control de construcción)
    cat "$T/api.env" "$T/api.env.sys" | sort -u -t= -k1,1 > "$T/todo.env"; chmod 600 "$T/todo.env"
    supabase secrets set --env-file "$T/todo.env" --remote="$FEL_TEST_REF" --yes >/dev/null || fallo "no se fijaron los secretos"; ok "secretos fijados (solo nombres: $(cut -d= -f1 "$T/todo.env" | tr '\n' ' '))"
    for f in nexa-sys nexa-api; do supabase functions deploy "$f" --remote="$FEL_TEST_REF" --yes --no-verify-jwt --workdir dist/hospedado >/dev/null || fallo "no se desplegó $f"; ok "función $f desplegada"; done;;
  validar) guardas_destino; ENSAYO_CONFIRMO=nexa-fel-test ENSAYO_REF="$FEL_TEST_REF" ENSAYO_URL_ADMIN="$FEL_TEST_URL_ADMIN" ENSAYO_URL_APP="$(url_de_rol nexa_app 6543 nexa_app)" ENSAYO_CLAVE_NEXA_APP="$(derivar nexa_app)" \
      ENSAYO_URL_SYS="$(url_de_rol nexa_sys 6543 nexa_sys)" ENSAYO_CLAVE_NEXA_SYS="$(derivar nexa_sys)" FEL_DEMO_PROYECTO_REF="$REF_NEXA_DEMO" FEL_R2_ESPERADO="${FEL_R2_ESPERADO:-abierto}" bash tools/ensayo-1e.sh probar || return 1
    if ! simulado; then
      PUB="https://$FEL_TEST_REF.supabase.co"; code=$(printf 'header = "x-nexa-sys-secreto: %s"\n' "$(derivar tick)" | curl -sS -K - -o /tmp/tick.$$ -w '%{http_code}' --max-time 60 -X POST "$PUB/functions/v1/nexa-sys/tick" 2>/dev/null) || code=000
      if [ "$code" = 200 ] && python3 -c 'import sys,json; j=json.load(open(sys.argv[1])); assert all(isinstance(v,(int,dict)) or k=="salud" for k,v in j.items())' /tmp/tick.$$ 2>/dev/null; then ok "nexa-sys /tick responde 200 solo con conteos y salud"; else echo "FALLO nexa-sys /tick (HTTP $code)"; rm -f /tmp/tick.$$; return 1; fi; rm -f /tmp/tick.$$
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$PUB/functions/v1/nexa-sys/otra" 2>/dev/null) || code=000; [ "$code" = 404 ] && ok "nexa-sys: una ruta ajena responde 404" || { echo "FALLO nexa-sys ruta ajena (HTTP $code)"; return 1; }
      echo "PENDIENTE inicio de sesión real con TOTP, factura y certificación en TEST → los hace el propietario o una prueba con cuentas de prueba (ver procedimiento fase 5)"
    fi;;
  sondas) bash tools/hospedado-sondas.sh todo "$@";;
  rendimiento) guardas_destino
    if [ -n "${FEL_TEST_URL_PAGINA:-}" ] && [ -n "${FEL_TEST_CLAVES:-}" ] && ! simulado; then FEL_DEMO_URL="$FEL_TEST_URL_PAGINA" FEL_DEMO_CLAVES="$FEL_TEST_CLAVES" deno run -A demo-facturacion/nube/medir_rendimiento.ts
    else echo "PENDIENTE rendimiento: las herramientas de medición (nube/medir_*.ts/.cjs) inician sesión con el modo de demostración (cookie propia); con FEL_AUTH=supabase hay que adaptarlas al inicio de sesión con TOTP o medir con la configuración A (sin Auth). Ver COMPARACION-RENDIMIENTO-55.md y el procedimiento fase 5."; fi;;
  retirar) guardas_destino; [ "${FEL_RETIRAR_CONFIRMO:-}" = "RETIRAR-NEXA-FEL-TEST" ] || fallo "retirar exige FEL_RETIRAR_CONFIRMO=RETIRAR-NEXA-FEL-TEST"
    psql_admin -c "alter role nexa_app nologin" -c "alter role nexa_sys nologin" >/dev/null 2>&1 && ok "roles nexa_app y nexa_sys sin inicio de sesión"
    psql_admin -c "drop table if exists public.zz_cadena_registro" >/dev/null && ok "registro de la cadena retirado"
    if simulado; then ok "(simulado) no se llama a la CLI"; else command -v supabase >/dev/null && { export SUPABASE_ACCESS_TOKEN="$FEL_TEST_ACCESS_TOKEN"; for f in nexa-api nexa-sys; do supabase functions delete "$f" --remote="$FEL_TEST_REF" --yes >/dev/null 2>&1 && ok "función $f retirada" || aviso "no se retiró $f (¿ya no existía?)"; done; }; fi
    echo "Los datos y el proyecto: pausar o eliminar desde el panel de Supabase (no hay datos reales). Antes, si se quiere conservar evidencia: respaldo lógico (tools/respaldo-nexa-demo.sh no aplica: ver procedimiento fase 10).";;
  todo) for f in preflight w0 migraciones auth desplegar validar sondas; do ejecutar "$f" "$@" || { echo "TODO SE DETIENE en la fase $f"; return 1; }; done; echo "TODO OK (hasta sondas)";;
  *) echo "fase desconocida: $1"; return 2;;
esac; }
[ -n "$FASE" ] || { sed -n 2,5p "$0"; exit 2; }
ejecutar "$FASE" "$@"
