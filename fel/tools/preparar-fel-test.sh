#!/usr/bin/env bash
# NEXA FEL · prepara el entorno protegido «fel-test» de GitHub (lo ejecuta el PROPIETARIO en su equipo, con `gh auth login` hecho).
# Crea el entorno (revisor = tú, solo la rama fija) y carga los secretos pidiéndolos SIN eco; nunca imprime valores ni los guarda en disco.
# Qué NO hace: no crea el proyecto de Supabase, no toca otros entornos ni proyectos, no ejecuta ningún flujo.
set -euo pipefail
REPO="${REPO:-carlosgamezt/V209}"; ENTORNO=fel-test; RAMA=fel-finalizacion-20261129
command -v gh >/dev/null || { echo "Falta gh (https://cli.github.com) y 'gh auth login'"; exit 1; }
[ "$ENTORNO" = fel-test ] || exit 1
YO_ID="$(gh api user --jq .id)"; YO="$(gh api user --jq .login)"
echo "Repositorio: $REPO · revisor: $YO"
gh api -X PUT "repos/$REPO/environments/$ENTORNO" --input - >/dev/null <<J
{"reviewers":[{"type":"User","id":$YO_ID}],"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
J
gh api -X POST "repos/$REPO/environments/$ENTORNO/deployment-branch-policies" -f name="$RAMA" -f type=branch >/dev/null 2>&1 || true
echo "Entorno $ENTORNO listo (revisor obligatorio, solo la rama $RAMA)."
poner() { # nombre, valor por stdin
  gh secret set "$1" --env "$ENTORNO" --repo "$REPO" >/dev/null && echo "  ✓ $1 cargado"; }
pedir() { local n="$1" v; read -r -s -p "$n (no se muestra; Enter = omitir): " v; echo; [ -z "$v" ] && { echo "  - $n omitido"; return; }; printf '%s' "$v" | poner "$n"; }
echo "— Supabase nexa-fel-test —"
printf '%s' "${FEL_REF:-qqpquwxuercdgspgwink}" | poner FEL_TEST_REF   # Reference ID del proyecto nexa-fel-test ya creado (no es una credencial)
pedir FEL_TEST_URL_ADMIN; pedir FEL_TEST_ACCESS_TOKEN
if command -v openssl >/dev/null; then openssl rand -base64 48 | tr -d '\n' | poner FEL_TEST_SEMILLA; else pedir FEL_TEST_SEMILLA; fi
echo "— Digifact TEST (los mismos valores de demo-privada) —"
for n in FEL_TEST_DIGIFACT_USERNAME FEL_TEST_DIGIFACT_PASSWORD FEL_TEST_DIGIFACT_NIT FEL_TEST_DIGIFACT_EMISOR FEL_TEST_DIGIFACT_HUELLA; do pedir "$n"; done
echo "— Cloudflare Pages (token con SOLO «Cloudflare Pages: Edit») —"
pedir FEL_TEST_CF_API_TOKEN; pedir FEL_TEST_CF_ACCOUNT_ID
echo "Listo. Siguiente: Actions → «NEXA FEL · hospedado (nexa-fel-test)» → fase=preflight."
