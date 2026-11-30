#!/usr/bin/env bash
# W0 · verificaciones de plataforma de SOLO LECTURA (lista W0 de SECUENCIA-Y-LISTAS-NEXA-FEL-TEST.md §C) que se pueden hacer por API/SQL. Lo que no se puede aquí se marca PENDIENTE y lo cubre la fase «validar» (inicio de sesión real).
# Uso: bash tools/hospedado-w0.sh [--simulado]. Salida: OK / FALLO / PENDIENTE por comprobación; sale 1 si hay algún FALLO. No imprime valores de secretos.
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh; guardas_destino
MAL=0; bien() { ok "$1"; }; mal() { echo "FALLO $1"; MAL=$((MAL + 1)); }; pend() { echo "PENDIENTE $1"; }
PROY="${FEL_TEST_PROYECTO_URL:-https://$FEL_TEST_REF.supabase.co}"
if simulado; then es_local "$PROY" || fallo "con --simulado FEL_TEST_PROYECTO_URL debe ser local"; else [ "$PROY" = "https://$FEL_TEST_REF.supabase.co" ] || fallo "URL del proyecto distinta de la fija"; fi
# 1) llaves de firma asimétricas publicadas (JWKS público, GET sin credenciales)
J=$(curl -sS --max-time 30 "$PROY/auth/v1/.well-known/jwks.json" 2>/dev/null) || J=""
r=$(python3 -c 'import sys,json
try: k=json.loads(sys.stdin.read()).get("keys",[])
except Exception: k=[]
print("asim" if k and all(x.get("alg") in ("ES256","RS256") for x in k) else ("hs" if any(x.get("kty")=="oct" or x.get("alg")=="HS256" for x in k) else "vacio"))' <<< "$J")
case "$r" in asim) bien "W0·1 JWKS con llaves asimétricas (ES256/RS256) publicadas";; hs) mal "W0·1 el proyecto aún firma con HS256 heredado: migrar a llaves asimétricas (panel Auth → JWT Signing Keys) antes de seguir";; *) mal "W0·1 JWKS vacío o ilegible";; esac
# 2) configuración de Auth legible por API (vida del token, MFA, alta pública)
if C=$(api GET "/v1/projects/$FEL_TEST_REF/config/auth" 2>/dev/null); then
  python3 -c 'import sys,json; c=json.load(sys.stdin); print("jwt_exp=%s mfa_enroll=%s mfa_verify=%s signup_cerrado=%s rotacion=%s" % (c.get("jwt_exp"),c.get("mfa_totp_enroll_enabled"),c.get("mfa_totp_verify_enabled"),c.get("disable_signup"),c.get("refresh_token_rotation_enabled")))' <<< "$C" | sed 's/^/INFO  W0·2 /'; bien "W0·2 configuración de Auth legible (se ajusta en la fase «auth»)"
else mal "W0·2 no se pudo leer la configuración de Auth"; fi
# 3) Data API: esquemas expuestos. En un proyecto NUEVO la Data API trae «public, graphql_public» y el esquema api aún no existe: eso es PENDIENTE (la fase «auth» lo fija a «api» DESPUÉS de las migraciones y lo verifica). Con api ya creado, exponer otra cosa es FALLO.
if P=$(api GET "/v1/projects/$FEL_TEST_REF/postgrest" 2>/dev/null); then
  if python3 -c 'import sys,json; s=[x.strip() for x in (json.load(sys.stdin).get("db_schema") or "").split(",") if x.strip()]; sys.exit(0 if s==["api"] else 1)' <<< "$P"; then bien "W0·8 Data API expone SOLO el esquema api"
  elif [ "$(psql_admin -At -c "select count(*) from pg_namespace where nspname='api'" 2>/dev/null | tail -1)" = 0 ]; then pend "W0·8 la Data API aún expone el esquema por omisión y api no existe todavía → la fase «auth» la fija a «api» después de las migraciones y lo verifica"
  else mal "W0·8 la Data API expone otros esquemas y api ya existe (debe ser solo api: se corrige con la fase «auth» o en el panel API → Exposed schemas)"; fi
else mal "W0·8 no se pudo leer la configuración de la Data API"; fi
# 4) SQL de solo lectura como el administrador del proyecto
# 4-pre) salud por servicio según la API de gestión (solo nombres y estados)
if ! simulado; then api GET "/v1/projects/$FEL_TEST_REF/health?services=auth&services=db&services=pooler&services=rest&services=realtime&services=storage" 2>&1 | python3 -c 'import sys,json
try:
  for x in json.load(sys.stdin): print("INFO  salud", x.get("name"), x.get("status"), (x.get("error") or "")[:120] if isinstance(x.get("error"),str) else "")
except Exception as e: print("INFO  salud: no legible")' ; fi
# 4a) estado del proyecto: si está en pausa se reactiva (es el propio proyecto de pruebas, plan Free: no genera costos) y se espera a que quede sano
est=$(api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("status",""))' 2>/dev/null); echo "INFO  estado del proyecto nexa-fel-test: ${est:-desconocido}"
case "$est" in INACTIVE|PAUSED) if simulado; then :; else (api POST "/v1/projects/$FEL_TEST_REF/restore" "{}" >/dev/null) 2>&1 | head -2; echo "INFO  reactivación solicitada"; fi;; esac
if [ "$est" != ACTIVE_HEALTHY ] && ! simulado; then for _i in $(seq 1 30); do sleep 10; est=$(api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("status",""))' 2>/dev/null); [ "$est" = ACTIVE_HEALTHY ] && break; done; echo "INFO  estado tras esperar: ${est:-desconocido}"; fi
if ! simulado && ! psql_admin -At -c "select 1" >/dev/null 2>&1; then   # el proyecto figura sano pero la base no acepta conexiones: se reinicia UNA vez (solo este proyecto; Free, sin costo) y se espera
  echo "INFO  la base no acepta conexiones: se solicita el reinicio del proyecto nexa-fel-test"; (api POST "/v1/projects/$FEL_TEST_REF/restart" "{}" >/dev/null) 2>&1 | head -2
  for _i in $(seq 1 36); do sleep 10; psql_admin -At -c "select 1" >/dev/null 2>&1 && { echo "INFO  la base acepta conexiones de nuevo (tras $((_i * 10)) s)"; break; }; done
fi
if ! sal=$(psql_admin -At -c "select 1" 2>&1); then echo "INFO  conexión SQL del administrador: $(printf '%s' "$sal" | grep -v -iE 'password|postgres://' | head -2 | cut -c1-240)"; fi
Q() { psql_admin -At -c "begin transaction read only" -c "$1" -c "rollback" 2>&1 | grep -v -e '^BEGIN$' -e '^ROLLBACK$'; }
[ "$(Q "select count(*) from information_schema.columns where table_schema='auth' and table_name='sessions' and column_name in ('id','user_id','aal')")" = 3 ] && bien "W0·4 auth.sessions legible con id, user_id y aal" || mal "W0·4 auth.sessions no es legible o le faltan columnas"
[ "$(Q "select count(*) from information_schema.columns where table_schema='auth' and table_name='mfa_factors' and column_name in ('factor_type','status')")" = 2 ] && bien "W0·6 auth.mfa_factors con factor_type y status (TOTP)" || mal "W0·6 auth.mfa_factors incompleta"
[ "$(Q "select rolcreaterole from pg_roles where rolname = current_user")" = t ] && bien "W0·7 el administrador del proyecto puede crear roles (nexa_app/nexa_sys)" || mal "W0·7 el administrador no puede crear roles"
[ "$(Q "select count(*) from pg_extension where extname in ('pgcrypto')")" -ge 1 ] 2>/dev/null && bien "W0·pgcrypto disponible" || aviso "pgcrypto no instalada (se crea en extensions si hace falta)"
[ "$(Q "select (select count(*) from pg_proc where proname in ('gen_random_uuid','sha256')) >= 2")" = t ] && bien "W0·funciones gen_random_uuid y sha256 presentes" || mal "W0·faltan gen_random_uuid o sha256"
Q "select 'INFO  W0·7 versión: ' || split_part(version(), ' on ', 1)" || true
# 5) lo que solo se comprueba con el sistema en marcha
pend "W0·3 auth.jwt() con sub, role, aal y session_id → fase «validar» (inicio de sesión y TOTP reales)"
pend "W0·5 cerrar sesión elimina la fila de auth.sessions → fase «validar»"
pend "W0·9 cabecera de origen que garantiza la plataforma (cf-connecting-ip / x-forwarded-for) → fase «sondas» (nexa-sys desplegada)"
pend "W0·10 ruta real que ve la función (con o sin /functions/v1/<nombre>) → fase «sondas»"
pend "W0·8 latencia p50/p95 de RPC vs pooler → fase «rendimiento»"
[ "$MAL" = 0 ] && { echo "W0 OK (verificaciones automáticas)"; exit 0; } || { echo "W0 CON $MAL FALLO(S)"; exit 1; }
