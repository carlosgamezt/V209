#!/usr/bin/env bash
# Monitoreo diario: lanza consumo_diario.sql con el flujo de solo lectura desde la rama indicada,
# espera el resultado y genera el informe comparando con la fotografía anterior.
# Uso: pruebas/egress/consumo/correr.sh [rama] [carpeta_salida]   (requiere gh con acceso a Actions)
set -euo pipefail
REPO=carlosgamezt/V209
RAMA=${1:-claude/project-thread-125byg}
OUT=${2:-$(mktemp -d)}
WF=consulta-supabase.yml
mkdir -p "$OUT"
if [ -z "${SOLO_INFORME:-}" ]; then
antes=$(gh api "repos/$REPO/actions/workflows/$WF/runs?branch=$RAMA&per_page=1" --jq '.workflow_runs[0].id // 0')
gh api -X POST "repos/$REPO/actions/workflows/$WF/dispatches" -f ref="$RAMA" -f 'inputs[archivo]=consumo_diario.sql'
for i in $(seq 1 60); do
  sleep 6
  r=$(gh api "repos/$REPO/actions/workflows/$WF/runs?branch=$RAMA&per_page=1" --jq '.workflow_runs[0]|"\(.id) \(.status) \(.conclusion)"')
  set -- $r; [ "$1" != "$antes" ] && [ "$2" = completed ] && break
done
[ "${3:-}" = success ] || { echo "La corrida $1 terminó: ${3:-sin terminar}"; exit 1; }
sleep 20  # los registros tardan unos segundos en estar disponibles
fi  # SOLO_INFORME=1 omite lanzar la consulta y solo compara las corridas existentes
# Fotografías: las dos corridas exitosas más recientes de esta rama que contengan "consumo".
n=0
for id in $(gh api "repos/$REPO/actions/workflows/$WF/runs?branch=$RAMA&per_page=30" --jq '.workflow_runs[] | select(.conclusion == "success") | .id'); do
  d="$OUT/$id"; mkdir -p "$d"
  gh api "repos/$REPO/actions/runs/$id/logs" > "$d/l.zip" 2>/dev/null || continue
  unzip -o -q "$d/l.zip" -d "$d" || continue
  grep -h -A1 'RESULTADO:' "$d"/*.txt 2>/dev/null | tail -1 | sed 's/^[^ ]* //' > "$d/r.json"
  grep -q '"consumo"' "$d/r.json" || continue
  n=$((n+1)); [ $n = 1 ] && actual="$d/r.json" || { anterior="$d/r.json"; break; }
done
[ -n "${anterior:-}" ] || { echo "Solo hay una fotografía; el informe comparativo sale desde la siguiente corrida."; exit 0; }
python3 -I "$(dirname "$0")/informe_consumo.py" "$anterior" "$actual" | tee "$OUT/informe.md"
