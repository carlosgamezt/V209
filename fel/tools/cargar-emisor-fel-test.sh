#!/usr/bin/env bash
# NEXA FEL · carga FEL_TEST_DIGIFACT_EMISOR y FEL_TEST_DIGIFACT_HUELLA en el entorno «fel-test» a partir del resultado de una ejecución
# de «datos-emisor» (digifact-test.yml, SOLO LECTURA). Lo ejecuta el PROPIETARIO con `gh auth login`. Uso: bash cargar-emisor-fel-test.sh <id-de-ejecución>
# No imprime los datos ni la huella: solo confirma qué se cargó. El NIT del registro sale enmascarado por GitHub y es irrelevante: el sistema lo toma de FEL_TEST_DIGIFACT_NIT.
set -euo pipefail
REPO="${REPO:-carlosgamezt/V209}"; RUN="${1:?Falta el id de la ejecución de datos-emisor}"; ENTORNO=fel-test
[[ "$RUN" =~ ^[0-9]+$ ]] || { echo "El id debe ser numérico"; exit 1; }
JOB="$(gh api "repos/$REPO/actions/runs/$RUN/jobs" --jq '.jobs[0].id')"
SAL="$(gh api "repos/$REPO/actions/jobs/$JOB/logs" | python3 -c '
import sys,re,json
t=[re.sub(r"^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z ","",l.rstrip("\n")) for l in sys.stdin]
m=re.search(r"\{\s*\"prueba\": \"datos-emisor\".*?\n\}","\n".join(t),re.S)
if not m: sys.exit("No encontré la salida de datos-emisor en esa ejecución")
d=json.loads(m.group(0))
if not d.get("ok") or d.get("discrepanciasConLoEsperado"): sys.exit("La ejecución no terminó ok o trae discrepancias: no se carga nada")
e=d["emisorValidado"]; e.pop("nit",None); h=d["huellaEmisor"]
if not re.fullmatch(r"[0-9a-f]{16}",h) or not (e.get("nombre") and isinstance(e.get("direccion"),dict) and isinstance(e.get("frases"),list)): sys.exit("Datos incompletos: no se carga nada")
print(json.dumps(e,separators=(",",":"),ensure_ascii=False)); print(h)')"
printf '%s' "$(printf '%s\n' "$SAL" | sed -n 1p)" | gh secret set FEL_TEST_DIGIFACT_EMISOR --env "$ENTORNO" --repo "$REPO" >/dev/null
printf '%s' "$(printf '%s\n' "$SAL" | sed -n 2p)" | gh secret set FEL_TEST_DIGIFACT_HUELLA --env "$ENTORNO" --repo "$REPO" >/dev/null
echo "✓ FEL_TEST_DIGIFACT_EMISOR y FEL_TEST_DIGIFACT_HUELLA cargados en $ENTORNO (valores no mostrados)."
