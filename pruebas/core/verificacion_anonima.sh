#!/usr/bin/env bash
# NEXA CORE · verificación HTTP REAL sin credenciales: solo la clave «publishable» (pública, ya incluida en nexa/config.js). No imprime la clave.
# Comprueba que el esquema api está expuesto SIN dar nada a un anónimo, que los esquemas internos NO están expuestos y que un JWT inválido se rechaza.
set -uo pipefail
cd "$(dirname "$0")/../.."
URL=$(grep -oE "url: *'https://[a-z0-9]+\.supabase\.co" nexa/config.js | sed "s/.*'//"); KEY=$(grep -oE "key: *'[^']+'" nexa/config.js | sed "s/key: *'//; s/'$//")
[ -n "$URL" ] && [ -n "$KEY" ] || { echo "No se pudo leer nexa/config.js"; exit 2; }
n=0; f=0; ok() { n=$((n+1)); if [ "$1" = 1 ]; then echo "OK    $2"; else f=$((f+1)); echo "FALLO $2"; fi; }
H=(-H "apikey: $KEY" -H "Authorization: Bearer $KEY")
req() { curl -sS -m 25 -o /tmp/va_body -w '%{http_code}' "$@" 2>/dev/null || echo 000; }
# El esquema api está expuesto si PostgREST lo encuentra y responde «permiso denegado» (401/403, código 42501); si no estuviera expuesto respondería 406 (PGRST106).
c=$(req -X POST "${H[@]}" -H "Content-Profile: api" -H "Content-Type: application/json" -d '{}' "$URL/rest/v1/rpc/mi_contexto"); { [ "$c" = 401 ] || [ "$c" = 403 ]; } && grep -q "42501" /tmp/va_body && ok 1 "esquema api EXPUESTO: PostgREST lo encuentra y le niega la ejecución a un anónimo (HTTP $c, código 42501)" || ok 0 "esquema api: HTTP $c (¿no expuesto?)"
for s in core core_sys core_rls; do c=$(req "${H[@]}" -H "Accept-Profile: $s" "$URL/rest/v1/empresas?limit=1"); [ "$c" = 406 ] && grep -q "PGRST106" /tmp/va_body && ok 1 "esquema $s NO expuesto (HTTP 406, PGRST106)" || ok 0 "esquema $s respondió HTTP $c"; done
c=$(req "${H[@]}" -H "Accept-Profile: api" "$URL/rest/v1/empresas?limit=1"); { [ "$c" = 404 ] || [ "$c" = 401 ] || [ "$c" = 403 ]; } && ok 1 "api no expone tablas (HTTP $c)" || ok 0 "api/empresas respondió HTTP $c"
Z=00000000-0000-0000-0000-000000000000
for par in 'mi_contexto:{}' 'pla_empresas_listar:{}' "permisos:{\"p_empresa\":\"$Z\",\"p_modulo\":\"core\"}" "verificar_acceso:{\"p_empresa\":\"$Z\",\"p_modulo\":\"core\",\"p_permiso\":\"empresa.ver\"}" "pase_emitir:{\"p_empresa\":\"$Z\",\"p_modulo\":\"fel\",\"p_desafio\":\"$(printf 'a%.0s' $(seq 1 64))\"}" "empresa_registrar:{\"p_nombre\":\"X\"}" "invitacion_aceptar:{\"p_id\":\"$Z\"}"; do fn=${par%%:*}; body=${par#*:}; c=$(req -X POST "${H[@]}" -H "Content-Profile: api" -H "Content-Type: application/json" -d "$body" "$URL/rest/v1/rpc/$fn"); { [ "$c" = 401 ] || [ "$c" = 403 ]; } && grep -q "42501" /tmp/va_body && ok 1 "anónimo: api.$fn denegado (HTTP $c, 42501)" || ok 0 "api.$fn respondió HTTP $c a un anónimo"; done
for pair in "core_sys:aprov_tomar" "core:ctx" "core_rls:empresas_con"; do s=${pair%%:*}; fn=${pair##*:}; c=$(req -X POST "${H[@]}" -H "Content-Profile: $s" -H "Content-Type: application/json" -d '{}' "$URL/rest/v1/rpc/$fn"); { [ "$c" = 406 ] || [ "$c" = 404 ]; } && ok 1 "anónimo: $s.$fn inaccesible (HTTP $c)" || ok 0 "$s.$fn respondió HTTP $c"; done
c=$(req -X POST -H "apikey: $KEY" -H "Authorization: Bearer ${KEY%?}X" -H "Content-Profile: api" -H "Content-Type: application/json" -d '{}' "$URL/rest/v1/rpc/mi_contexto"); [ "$c" = 401 ] && ok 1 "JWT alterado: rechazado (HTTP 401)" || ok 0 "JWT alterado: HTTP $c"
c=$(req -X POST -H "apikey: $KEY" -H "Authorization: Bearer eyJhbGciOiJub25lIn0.eyJyb2xlIjoic2VydmljZV9yb2xlIn0." -H "Content-Profile: api" -H "Content-Type: application/json" -d '{}' "$URL/rest/v1/rpc/mi_contexto"); [ "$c" = 401 ] && ok 1 "JWT sin firma que dice ser service_role: rechazado (HTTP 401)" || ok 0 "JWT sin firma: HTTP $c"
c=$(req "${H[@]}" "$URL/rest/v1/pa_docs?select=id&limit=1"); [ "$(tr -d ' \n' </tmp/va_body)" = "[]" ] || [ "$c" = 401 ] || [ "$c" = 403 ] && ok 1 "NEXA sin cambios para un anónimo: pa_docs no devuelve filas (HTTP $c)" || ok 0 "pa_docs devolvió datos a un anónimo"
echo; [ $f = 0 ] && echo "VERIFICACION ANONIMA OK ($n comprobaciones)" || echo "VERIFICACION ANONIMA: $f FALLOS de $n"; exit $((f>0))
