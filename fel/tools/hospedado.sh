#!/usr/bin/env bash
# DESPACHADOR de las fases hospedadas de NEXA FEL contra el proyecto de pruebas `nexa-fel-test` (lo invoca .github/workflows/fel-hospedado.yml; también se puede probar con --simulado, sin red).
#   bash tools/hospedado.sh <fase> [--simulado]      fase = preflight | w0 | migraciones | auth | desplegar | digifact | pagina | cuenta | validar | sondas | rendimiento | retirar | todo
# Cada fase se detiene en el primer fallo y no imprime secretos. Reutiliza ensayo-1e.sh, cadena-migraciones.sh (modo remoto), supabase-hospedado.sh NO (es de nexa-demo y se niega con otro proyecto: aquí se usa la CLI con el ref fijo).
# `todo` = preflight → w0 → migraciones → [proyecto de la página] → auth → desplegar → [digifact] → [publicar la página] → validar → sondas → [cuenta]  (lo entre corchetes solo si se pidió: digifact, con_pagina, cuenta_correo; rendimiento y retirar son fases aparte).
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh

FASE=${1:-}; shift || true
# La política de autenticación (M-Z2/M-Z3) solo se aplica en la cadena remota si la ejecución lo pide (politica=habilitado)
[ "${FEL_TEST_POLITICA:-}" = habilitado ] && export FEL_CADENA_REMOTO_POLITICA=1   # (la fase «politica» lo exporta por sí misma)
# Secretos de Digifact de la función: si la ejecución NO los pide, se RETIRAN de la función (apagado = apagado de verdad, también tras un despliegue anterior con Digifact). Por la API de gestión; solo los nombres que existan.
retirar_secretos_digifact() {
  local existentes borrar
  existentes=$(api GET "/v1/projects/$FEL_TEST_REF/secrets" | python3 -c 'import sys,json; print("\n".join(s["name"] for s in json.load(sys.stdin)))') || return 1
  borrar=$(python3 - "$existentes" "${DIGIFACT_NOMBRES_FUNCION[@]}" <<'PY'
import sys, json
ex = set(sys.argv[1].split()); print(json.dumps([n for n in sys.argv[2:] if n in ex]))
PY
)
  if [ "$borrar" = "[]" ]; then ok "la función no tiene secretos de Digifact"; else api DELETE "/v1/projects/$FEL_TEST_REF/secrets" "$borrar" >/dev/null && ok "secretos de Digifact retirados de la función ($(python3 -c 'import sys,json; print(len(json.loads(sys.argv[1])))' "$borrar") nombres)"; fi
}
# Igual para WhatsApp: sin whatsapp=habilitado se RETIRAN sus secretos (apagado de verdad aunque un despliegue anterior lo encendiera).
retirar_secretos_whatsapp() {
  local existentes borrar
  existentes=$(api GET "/v1/projects/$FEL_TEST_REF/secrets" | python3 -c 'import sys,json; print("\n".join(s["name"] for s in json.load(sys.stdin)))') || return 1
  borrar=$(python3 -c 'import sys,json; ex=set(sys.argv[1].split()); print(json.dumps([n for n in sys.argv[2:] if n in ex]))' "$existentes" "${WHATSAPP_NOMBRES_FUNCION[@]}")
  if [ "$borrar" = "[]" ]; then ok "la función no tiene secretos de WhatsApp"; else api DELETE "/v1/projects/$FEL_TEST_REF/secrets" "$borrar" >/dev/null && ok "secretos de WhatsApp retirados ($(python3 -c 'import sys,json; print(len(json.loads(sys.argv[1])))' "$borrar") nombres)"; fi
}
# La página decide el nombre público de la función: se crea/reutiliza el proyecto de Pages ANTES de desplegar la función (FEL_DEMO_HOSTS y FEL_AUTH_APP_URL salen de su subdominio) y de configurar Auth (site_url).
pagina_proyecto() {
  local salida h; salida=$(bash tools/hospedado-pagina.sh proyecto "$@") || { echo "$salida" | grep -v '^HOST='; return 1; }
  echo "$salida" | grep -v '^HOST='; h=$(echo "$salida" | sed -n 's/^HOST=//p' | tail -1); [[ "$h" =~ ^[a-z0-9-]+\.pages\.dev$ ]] || fallo "no se obtuvo el subdominio de la página"
  export FEL_TEST_PAGES_HOST="$h" FEL_TEST_APP_URL="https://$h"; case ",${FEL_TEST_HOSTS:-}," in *",$h,"*) ;; *) export FEL_TEST_HOSTS="$h${FEL_TEST_HOSTS:+,$FEL_TEST_HOSTS}";; esac
  ok "dirección de la página: https://$h (la función y Auth se configuran con ella)"
}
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
    if simulado; then ok "(simulado) construcción y env-files verificados; no se llama a la CLI de Supabase"; digifact_pedido || retirar_secretos_digifact || return 1; whatsapp_pedido || retirar_secretos_whatsapp || return 1; return 0; fi
    command -v supabase >/dev/null || fallo "falta la CLI de Supabase (acción .github/actions/supabase-cli)"; export SUPABASE_ACCESS_TOKEN="$FEL_TEST_ACCESS_TOKEN"
    digifact_pedido || retirar_secretos_digifact || return 1
    whatsapp_pedido || retirar_secretos_whatsapp || return 1
    # los secretos son POR PROYECTO: se fijan los de ambas funciones juntos (nexa-api no los usa: su código no los nombra, lo vigila la guarda estática y el control de construcción)
    cat "$T/api.env" "$T/api.env.sys" | LC_ALL=C sort -u -t '=' -k1,1 > "$T/todo.env"; chmod 600 "$T/todo.env"
    supabase secrets set --env-file "$T/todo.env" --remote="$FEL_TEST_REF" --yes >/dev/null || fallo "no se fijaron los secretos"; ok "secretos fijados (solo nombres: $(cut -d= -f1 "$T/todo.env" | tr '\n' ' '))"
    for f in nexa-sys nexa-api; do supabase functions deploy "$f" --remote="$FEL_TEST_REF" --yes --no-verify-jwt --workdir dist/hospedado >/dev/null || fallo "no se desplegó $f"; ok "función $f desplegada"; done;;
  digifact) guardas_destino; if pagina_pedida && [ -z "${FEL_TEST_HOSTS:-}" ]; then pagina_proyecto "$@" || return 1; fi; digifact_pedido || fallo "la fase digifact exige digifact=habilitado (con apagado no se cargan los secretos)"
    p=$(digifact_problemas); [ -z "$p" ] || { printf 'FALLO %s\n' "$p"; return 1; }
    # 1) EN SECO y contra Digifact TEST (solo lectura: un inicio de sesión; el ambiente lo fija el cliente y bloquea producción): mismas reglas que aplicará la función; solo SI/NO, nunca valores
    ( export FEL_DIGIFACT_TEST=habilitado FEL_DIGIFACT_TEST_EMPRESA="$(digifact_empresa)" DIGIFACT_TEST_USERNAME="$FEL_TEST_DIGIFACT_USERNAME" DIGIFACT_TEST_PASSWORD="$FEL_TEST_DIGIFACT_PASSWORD" DIGIFACT_TEST_NIT="$FEL_TEST_DIGIFACT_NIT" \
        FEL_DIGIFACT_TEST_EMISOR="$FEL_TEST_DIGIFACT_EMISOR" FEL_DIGIFACT_TEST_HUELLA="$FEL_TEST_DIGIFACT_HUELLA" FEL_DIGIFACT_AUTORIZA_REFERENCIA="$(digifact_referencia)" FEL_VERIF_EMPRESA_ESPERADA="$(digifact_empresa)"; simulado && export FEL_VERIF_SIN_RED=1
      cd demo-facturacion && deno run --allow-env --allow-net=testnucgt.digifact.com nube/verificar_digifact.ts ) || return 1
    # 2) la función hospedada arranca con esa configuración y está cerrada para quien no pase por el intermediario (sin iniciar sesión; no emite nada)
    if simulado; then ok "(simulado) sin llamadas a la función ni a Digifact"; else
      PUB="https://$FEL_TEST_REF.supabase.co"; H1=${FEL_TEST_HOSTS%%,*}; [ -n "$H1" ] || fallo "sin FEL_TEST_HOSTS ni página: la función no sabe qué nombre público atender"
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 60 "$PUB/functions/v1/nexa-api/api/sesion") || code=000; [ "$code" = 403 ] && ok "nexa-api sin el secreto del intermediario responde 403" || { echo "FALLO nexa-api sin secreto (HTTP $code)"; return 1; }
      for _n in 1 2 3; do ARR=$(mktemp); code=$(printf 'header = "x-nexa-proxy: %s"\nheader = "x-nexa-host: %s"\nheader = "x-nexa-ip: 203.0.113.1"\nheader = "x-demo: 1"\nheader = "x-nexa-diag: 1"\n' "${FEL_TEST_PROXY_SECRETO:-$(derivar proxy)}" "$H1" | curl -sS -K - -D "$ARR.h" -o "$ARR" -w '%{http_code}' --max-time 60 "$PUB/functions/v1/nexa-api/api/sesion") || code=000; [ "$code" = 200 ] && break; sleep 6; done   # hasta 3 intentos: el primero tras desplegar puede ser un arranque en frío
      [ "$code" = 200 ] && ok "nexa-api arranca con la configuración (con el secreto del intermediario responde 200)" || { echo "FALLO nexa-api con el secreto del intermediario (HTTP $code): ¿desplegada? ¿FEL_DEMO_HOSTS incluye $H1?"; python3 - "$ARR" <<'PY'
import sys,re
c=open(sys.argv[1],"rb").read(400).decode("utf-8","replace"); h=open(sys.argv[1]+".h","rb").read().decode("utf-8","replace")
c=re.sub(r"(postgres(?:ql)?://\S+|eyJ[\w.-]+|sb_[\w-]+)","<oculto>",c)
print("DIAGNÓSTICO cuerpo (%d bytes): %s" % (len(c), c.replace("\n"," ")[:300]))
for l in h.splitlines():
    if re.match(r"(?i)(HTTP/|content-type|server|x-sb-|sb-|x-deno|x-served-by|x-error|retry-after)",l): print("DIAGNÓSTICO cabecera:", re.sub(r"(?i)(set-cookie|authorization).*","",l)[:160])
PY
return 1; }
    fi
    echo "PENDIENTE (lo hace una persona): iniciar sesión con TOTP, crear una factura de PRUEBA, escribir el correo, confirmar el consentimiento TEST y certificar; comprobar el buzón (Digifact no confirma la entrega: «solicitado» no es «entregado»).";;
  pagina) guardas_destino; pagina_pedida || export FEL_TEST_PAGINA=si
    pagina_proyecto "$@" || return 1; ejecutar auth "$@" || return 1; ejecutar desplegar "$@" || return 1; bash tools/hospedado-pagina.sh publicar "$@";;
  cuenta) guardas_destino; c=${FEL_TEST_CUENTA_CORREO:-}; [[ "$c" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || fallo "indica el correo de la cuenta (entrada cuenta_correo)"
    # la persona entra por Supabase Auth: la cuenta (correo y contraseña) la crea el propietario en el panel (Authentication → Users → Add user → Create new user, «Auto Confirm User»); aquí SOLO se vincula, por SQL de administración, a la empresa SIMULADA «Empresa A» como propietaria
    n=$(echo "select count(*) from auth.users where lower(email) = lower(:'c')" | psql_admin -At -v c="$c"); [ "$n" = 1 ] || { echo "FALLO no existe una cuenta de Auth con ese correo (créala en Supabase → Authentication → Users y repite esta fase)"; return 1; }
    psql_admin -v c="$c" -v e="$EMPRESA_FIXTURE_A" >/dev/null <<'SQL' || return 1
insert into public.perfiles (user_id, activo) select id, true from auth.users where lower(email) = lower(:'c') on conflict (user_id) do update set activo = true;
insert into public.miembros (empresa_id, user_id, rol) select :'e'::uuid, id, 'propietario' from auth.users where lower(email) = lower(:'c') on conflict (empresa_id, user_id) do update set rol = 'propietario', activo = true, actualizado_en = now();
SQL
    # verificación y limpieza (sin tocar la contraseña): rol/empresa de la cuenta y factores TOTP; los NO verificados (inscripciones rotas) se eliminan para que parta limpia; un factor verificado se conserva
    psql_admin -At -v c="$c" 2>&1 <<'SQL' | sed 's/^/   /'
select 'CUENTA rol=' || m.rol || ' · empresa=' || e.nombre_comercial || ' · membresía activa=' || m.activo || ' · perfil activo=' || p.activo
  from auth.users u join public.miembros m on m.user_id = u.id join public.empresas e on e.id = m.empresa_id join public.perfiles p on p.user_id = u.id where lower(u.email) = lower(:'c');
select 'FACTORES antes: verificados=' || count(*) filter (where f.status::text = 'verified') || ' · sin verificar=' || count(*) filter (where f.status::text = 'unverified') from auth.mfa_factors f join auth.users u on u.id = f.user_id where lower(u.email) = lower(:'c');
with b as (delete from auth.mfa_factors f using auth.users u where u.id = f.user_id and lower(u.email) = lower(:'c') and f.status::text = 'unverified' returning 1) select 'FACTORES sin verificar eliminados=' || count(*) from b;
SQL
    # catálogo de PRUEBA: 20 conceptos ficticios en la Empresa A (códigos de barras de prueba; idempotente, no toca otras empresas; retiro: docs/multiempresa/propuesta/retiro-catalogo-prueba.sql)
    psql_admin -f docs/multiempresa/propuesta/fixture-catalogo-prueba.sql >/dev/null || { echo "FALLO no se pudo cargar el catálogo de prueba"; return 1; }; ok "catálogo de PRUEBA: 20 conceptos ficticios en la Empresa A (idempotente)"
    ok "la cuenta quedó vinculada como propietaria de la empresa de pruebas (primer ingreso: pide inscribir TOTP)";;
  validar) guardas_destino; ENSAYO_CONFIRMO=nexa-fel-test ENSAYO_REF="$FEL_TEST_REF" ENSAYO_URL_ADMIN="$FEL_TEST_URL_ADMIN" ENSAYO_URL_APP="$(url_de_rol nexa_app 6543 nexa_app)" ENSAYO_CLAVE_NEXA_APP="$(derivar nexa_app)" \
      ENSAYO_URL_SYS="$(url_de_rol nexa_sys 6543 nexa_sys)" ENSAYO_CLAVE_NEXA_SYS="$(derivar nexa_sys)" FEL_DEMO_PROYECTO_REF="$REF_NEXA_DEMO" FEL_R2_ESPERADO="${FEL_R2_ESPERADO:-abierto}" bash tools/ensayo-1e.sh probar || return 1
    if ! simulado; then
      PUB="https://$FEL_TEST_REF.supabase.co"; for _n in 1 2 3 4; do code=$(printf 'header = "x-nexa-sys-secreto: %s"\n' "$(derivar tick)" | curl -sS -K - -o /tmp/tick.$$ -w '%{http_code}' --max-time 60 -X POST "$PUB/functions/v1/nexa-sys/tick" 2>/dev/null) || code=000; [ "$code" = 200 ] && break; sleep 8; done   # reintenta: tras desplegar, el primer arranque en frío puede responder 503
      if [ "$code" = 200 ] && python3 -c 'import sys,json; j=json.load(open(sys.argv[1])); assert all(isinstance(v,(int,dict)) or k=="salud" for k,v in j.items())' /tmp/tick.$$ 2>/dev/null; then ok "nexa-sys /tick responde 200 solo con conteos y salud"; else echo "FALLO nexa-sys /tick (HTTP $code)"; rm -f /tmp/tick.$$; return 1; fi; rm -f /tmp/tick.$$
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$PUB/functions/v1/nexa-sys/otra" 2>/dev/null) || code=000; [ "$code" = 404 ] && ok "nexa-sys: una ruta ajena responde 404" || { echo "FALLO nexa-sys ruta ajena (HTTP $code)"; return 1; }
      echo "PENDIENTE inicio de sesión real con TOTP, factura y certificación en TEST → los hace el propietario o una prueba con cuentas de prueba (ver procedimiento fase 5)"
    fi;;
  sondas) bash tools/hospedado-sondas.sh todo "$@";;
  whatsapp) guardas_destino; bash tools/hospedado-whatsapp.sh "$@";;   # número REAL de la Cloud API: estado, registro con PIN, suscripción de la app y plantillas (sin imprimir el token)
  politica) guardas_destino; FEL_TEST_POLITICA=habilitado bash tools/hospedado-autenticacion.sh politica;;
  politica-revertir) guardas_destino; FEL_TEST_POLITICA=revertir bash tools/hospedado-autenticacion.sh politica;;
  smtp) guardas_destino; FEL_TEST_SMTP=habilitado bash tools/hospedado-autenticacion.sh smtp;;
  smtp-revertir) guardas_destino; FEL_TEST_SMTP=revertir bash tools/hospedado-autenticacion.sh smtp;;
  emisor-aal1|totp-aal2|medir|receptor-comparar|tiempos-reales|conciliacion|notas|tope|conciliar-dte|seguridad-canal|idempotencia|arranque|catalogo-verificar|amr|limites) guardas_destino; bash tools/hospedado-autenticacion.sh "$1";;
  rendimiento) guardas_destino
    if [ -n "${FEL_TEST_URL_PAGINA:-}" ] && [ -n "${FEL_TEST_CLAVES:-}" ] && ! simulado; then FEL_DEMO_URL="$FEL_TEST_URL_PAGINA" FEL_DEMO_CLAVES="$FEL_TEST_CLAVES" deno run -A demo-facturacion/nube/medir_rendimiento.ts
    else echo "PENDIENTE rendimiento: las herramientas de medición (nube/medir_*.ts/.cjs) inician sesión con el modo de demostración (cookie propia); con FEL_AUTH=supabase hay que adaptarlas al inicio de sesión con TOTP o medir con la configuración A (sin Auth). Ver COMPARACION-RENDIMIENTO-55.md y el procedimiento fase 5."; fi;;
  retirar) guardas_destino; [ "${FEL_RETIRAR_CONFIRMO:-}" = "RETIRAR-NEXA-FEL-TEST" ] || fallo "retirar exige FEL_RETIRAR_CONFIRMO=RETIRAR-NEXA-FEL-TEST"
    psql_admin -c "alter role nexa_app nologin" -c "alter role nexa_sys nologin" >/dev/null 2>&1 && ok "roles nexa_app y nexa_sys sin inicio de sesión"
    psql_admin -c "drop table if exists public.zz_cadena_registro" >/dev/null && ok "registro de la cadena retirado"
    if simulado; then ok "(simulado) no se llama a la CLI"; else command -v supabase >/dev/null && { export SUPABASE_ACCESS_TOKEN="$FEL_TEST_ACCESS_TOKEN"; for f in nexa-api nexa-sys; do supabase functions delete "$f" --remote="$FEL_TEST_REF" --yes >/dev/null 2>&1 && ok "función $f retirada" || aviso "no se retiró $f (¿ya no existía?)"; done; }; fi
    if simulado; then retirar_secretos_digifact || return 1; else retirar_secretos_digifact || aviso "no se retiraron los secretos de Digifact"; fi
    if [ -n "${FEL_TEST_CF_API_TOKEN:-}" ] && [ -n "${FEL_TEST_CF_ACCOUNT_ID:-}" ]; then bash tools/hospedado-pagina.sh retirar "$@" || aviso "no se retiró la página de pruebas"; else aviso "sin secretos de Cloudflare: la página de pruebas (si existe) se borra desde el panel de Cloudflare Pages (proyecto $PAGES_PROYECTO_TEST)"; fi
    echo "Los datos y el proyecto: pausar o eliminar desde el panel de Supabase (no hay datos reales). Antes, si se quiere conservar evidencia: respaldo lógico (tools/respaldo-nexa-demo.sh no aplica: ver procedimiento fase 10).";;
  todo) pagina_pedida && export FEL_TEST_PAGINA=si
    ejecutar preflight "$@" && ejecutar w0 "$@" && ejecutar migraciones "$@" || { echo "TODO SE DETIENE antes de desplegar"; return 1; }
    if pagina_pedida; then pagina_proyecto "$@" || { echo "TODO SE DETIENE en la fase pagina (proyecto)"; return 1; }; fi
    for f in auth desplegar; do ejecutar "$f" "$@" || { echo "TODO SE DETIENE en la fase $f"; return 1; }; done
    if digifact_pedido; then ejecutar digifact "$@" || { echo "TODO SE DETIENE en la fase digifact"; return 1; }; fi
    if pagina_pedida; then echo; echo "######## FASE: pagina (publicar)"; bash tools/hospedado-pagina.sh publicar "$@" || { echo "TODO SE DETIENE en la fase pagina"; return 1; }; fi
    for f in validar sondas; do ejecutar "$f" "$@" || { echo "TODO SE DETIENE en la fase $f"; return 1; }; done
    if [ -n "${FEL_TEST_CUENTA_CORREO:-}" ]; then ejecutar cuenta "$@" || aviso "la cuenta no se vinculó (créala en Supabase → Authentication → Users y ejecuta la fase «cuenta»)"; fi
    echo "TODO OK (hasta sondas)${FEL_TEST_PAGES_HOST:+; página: https://$FEL_TEST_PAGES_HOST}";;
  *) echo "fase desconocida: $1"; return 2;;
esac; }
[ -n "$FASE" ] || { sed -n 2,5p "$0"; exit 2; }
ejecutar "$FASE" "$@"
