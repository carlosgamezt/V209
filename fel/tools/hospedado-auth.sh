#!/usr/bin/env bash
# Configuración de Supabase Auth por la API de gestión (PATCH /v1/projects/<ref>/config/auth) y verificación. Solo el proyecto fijo. Modos: leer | aplicar | verificar [--simulado]
#   aplicar  : fija lo que la API permite (MFA TOTP, alta pública cerrada, rotación de refresh tokens, contraseña segura, reautenticación, vida del token, URLs permitidas) y NO toca SMTP ni correo.
#   verificar: relee y compara; imprime OK/FALLO por ajuste; sale 1 si algún FALLO.
# Lo que NO es posible por API (manual, ver PROCEDIMIENTO-HOSPEDADO-CONSOLIDADO.md fase 3): plantillas de correo con el enlace de recuperación/invitación y SMTP propio (hoy no hay correo), y la rotación de llaves de firma si el proyecto aún usa HS256 heredado.
# URL de la aplicación (FEL_TEST_APP_URL, https; sin ella no se tocan site_url ni uri_allow_list).
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
MODO=${1:-verificar}; guardas_destino
APP="${FEL_TEST_APP_URL:-}"
[ -z "$APP" ] || [[ "$APP" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?(/[^[:space:]]*)?$ ]] || { simulado && es_local "$APP" || fallo "FEL_TEST_APP_URL debe ser https"; }
cuerpo_deseado() { python3 - "$APP" <<'PY'
import json, sys
app = sys.argv[1]
d = {"mfa_totp_enroll_enabled": True, "mfa_totp_verify_enabled": True, "disable_signup": True, "refresh_token_rotation_enabled": True, "security_refresh_token_reuse_interval": 10,
     "password_min_length": 12, "password_required_characters": "abcdefghijklmnopqrstuvwxyz:ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789", "security_update_password_require_reauthentication": True, "jwt_exp": 3600, "mailer_autoconfirm": False,
     "external_google_enabled": False}
# Plantillas de correo de Auth: el enlace lleva a la APLICACIÓN con el token de un solo uso en el FRAGMENTO (#/recuperar?token_hash=…), que es lo que lee la pantalla «Nueva contraseña» (main.js → seguridad.js). Con la plantilla por omisión el enlace pasa por Supabase y regresa al inicio de sesión sin formulario.
d["mailer_subjects_recovery"] = "Restablece tu contraseña de NEXA FEL"
d["mailer_templates_recovery_content"] = '<h2>Restablecer contraseña</h2><p>Para elegir una nueva contraseña de NEXA FEL abre este enlace (de un solo uso):</p><p><a href="{{ .RedirectTo }}#/recuperar?token_hash={{ .TokenHash }}&type=recovery">Restablecer contraseña</a></p><p>Si no lo pediste, ignora este correo.</p>'
d["mailer_subjects_invite"] = "Invitación a NEXA FEL"
d["mailer_templates_invite_content"] = '<h2>Invitación a NEXA FEL</h2><p>Abre este enlace (de un solo uso) para crear tu contraseña y entrar:</p><p><a href="{{ .RedirectTo }}#/invitacion?token_hash={{ .TokenHash }}&type=invite">Aceptar invitación</a></p>'
if app: d["site_url"] = app; d["uri_allow_list"] = app.rstrip("/") + "/**"
print(json.dumps(d))
PY
}
case "$MODO" in
  leer) api GET "/v1/projects/$FEL_TEST_REF/config/auth" | python3 -c 'import sys,json; c=json.load(sys.stdin); [print(k,"=",c.get(k)) for k in ("jwt_exp","mfa_totp_enroll_enabled","mfa_totp_verify_enabled","disable_signup","refresh_token_rotation_enabled","security_refresh_token_reuse_interval","password_min_length","security_update_password_require_reauthentication","external_email_enabled")]';;
  aplicar) if (api PATCH "/v1/projects/$FEL_TEST_REF/config/auth" "$(cuerpo_deseado)" >/dev/null); then ok "configuración de Auth enviada (sin SMTP ni plantillas)"
    else aviso "el PATCH completo fue rechazado: se reintenta ajuste por ajuste para saber cuál (solo nombres y códigos, sin valores)"
      while IFS= read -r campo; do if (api PATCH "/v1/projects/$FEL_TEST_REF/config/auth" "$(cuerpo_deseado | python3 -c 'import sys,json; d=json.load(sys.stdin); print(json.dumps({sys.argv[1]: d[sys.argv[1]]}))' "$campo")" >/dev/null) 2>/tmp/fel-auth-campo.err; then ok "ajuste $campo aplicado"; else aviso "ajuste $campo RECHAZADO: $(sed 's/^FALLO: //' /tmp/fel-auth-campo.err | head -1)"; fi; done < <(cuerpo_deseado | python3 -c 'import sys,json; print("\n".join(json.load(sys.stdin)))'); rm -f /tmp/fel-auth-campo.err
    fi
    # Data API: SOLO el esquema api (lo exige W0·8). Solo si las migraciones ya lo crearon (PostgREST se rompe si se le pide un esquema inexistente); se conserva max_rows y se verifica.
    if [ "$(psql_admin -At -c "select count(*) from pg_namespace where nspname='api'" 2>/dev/null | tail -1)" -ge 1 ] 2>/dev/null; then
      es_api() { api GET "/v1/projects/$FEL_TEST_REF/postgrest" | python3 -c 'import sys,json; s=[x.strip() for x in (json.load(sys.stdin).get("db_schema") or "").split(",") if x.strip()]; sys.exit(0 if s==["api"] else 1)'; }
      if es_api; then ok "Data API: ya expone SOLO el esquema api (sin cambios)"
      else
        mr=$(api GET "/v1/projects/$FEL_TEST_REF/postgrest" | python3 -c 'import sys,json; print(int(json.load(sys.stdin).get("max_rows") or 1000))')
        for _i in 1 2 3; do (api PATCH "/v1/projects/$FEL_TEST_REF/postgrest" "{\"db_schema\":\"api\",\"db_extra_search_path\":\"\",\"max_rows\":$mr}" >/dev/null) 2>/dev/null; sleep 5; es_api && break; done   # la API de gestión a veces tarda más de lo previsto y responde 500 aunque aplique el cambio: se reintenta y se verifica
        es_api && ok "Data API: expone SOLO el esquema api" || fallo "la Data API no quedó con solo el esquema api"
      fi
    else aviso "Data API: el esquema api aún no existe (¿migraciones sin aplicar?); no se tocó"; fi
    "$0" verificar ${FEL_HOSP_SIMULADO:+--simulado};;
  verificar) api GET "/v1/projects/$FEL_TEST_REF/config/auth" > "${TMPDIR:-/tmp}/fel-auth-$$.json" || exit 1
    python3 - "${TMPDIR:-/tmp}/fel-auth-$$.json" "$(cuerpo_deseado)" <<'PY'; rc=$?; rm -f "${TMPDIR:-/tmp}/fel-auth-$$.json"; exit $rc
import json, sys
c = json.load(open(sys.argv[1])); d = json.loads(sys.argv[2]); mal = 0
for k, v in d.items():
    if k == "password_min_length": bien = (c.get(k) or 0) >= v
    elif k == "password_required_characters": bien = all(g in (c.get(k) or "") for g in v.split(":"))
    elif k == "security_refresh_token_reuse_interval": bien = 10 <= (c.get(k) if c.get(k) is not None else -1) <= 30
    elif k == "jwt_exp": bien = 900 <= (c.get(k) or 0) <= 3600
    else: bien = c.get(k) == v
    print(("OK    " if bien else "FALLO ") + k); mal += 0 if bien else 1
print("AUTH " + ("OK" if not mal else f"CON {mal} DIFERENCIAS"))
sys.exit(1 if mal else 0)
PY
    ;;
  *) fallo "modo desconocido: $MODO";;
esac
