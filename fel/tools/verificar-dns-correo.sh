#!/usr/bin/env bash
# Verificación de SOLO LECTURA de los registros DNS que necesita un dominio remitente de correo (SPF, DKIM, DMARC y el retorno de rebotes). NO envía nada, NO modifica nada y NO se ejecuta contra ningún dominio por defecto:
# sin argumentos solo imprime la ayuda. Usa `dig` (o `nslookup` si no hay dig). Requiere red hacia el DNS público, por eso nunca forma parte de las pruebas automáticas.
#   tools/verificar-dns-correo.sh <dominio-de-envio> [selector-dkim=resend] [subdominio-retorno=send]
# Ejemplo (el propietario, con su dominio real):   tools/verificar-dns-correo.sh facturas.tu-dominio.com
# Los VALORES exactos los muestra Resend en Domains → <tu dominio> (no se inventan aquí); este script solo comprueba que existan y que tengan la forma esperada.
# Salida: una línea OK / FALTA / AVISO por registro; código de salida 0 solo si no hay FALTA.
set -u
if [ $# -lt 1 ] || [ "$1" = "-h" ] || [ "$1" = "--ayuda" ]; then sed -n 2,9p "$0"; exit 2; fi
D="$1"; SEL="${2:-resend}"; RET="${3:-send}"
[[ "$D" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,24}$ ]] || { echo "dominio no válido: $D"; exit 2; }
[[ "$SEL" =~ ^[A-Za-z0-9_-]{1,63}$ && "$RET" =~ ^[A-Za-z0-9_-]{1,63}$ ]] || { echo "selector o subdominio no válido"; exit 2; }
consulta() {   # consulta <tipo> <nombre>: imprime los valores (una línea cada uno) o nada
  if command -v dig >/dev/null 2>&1; then dig +short +time=5 +tries=2 "$1" "$2" 2>/dev/null | sed 's/^"//; s/"$//; s/" "//g'
  elif command -v nslookup >/dev/null 2>&1; then nslookup -type="$1" -timeout=5 "$2" 2>/dev/null | sed -n 's/.*text = //p; s/.*mail exchanger = //p' | sed 's/^"//; s/"$//; s/" "//g'
  else echo "ERROR: ni dig ni nslookup disponibles" >&2; return 1; fi
}
FALTAS=0
ok() { echo "OK     $1"; }; falta() { echo "FALTA  $1"; FALTAS=$((FALTAS + 1)); }; aviso() { echo "AVISO  $1"; }
# 1) SPF: debe existir UN solo registro v=spf1 en el dominio de retorno (Resend lo publica en el subdominio de retorno) y terminar en ~all o -all
for N in "$RET.$D" "$D"; do
  S=$(consulta TXT "$N" | grep -i '^v=spf1' || true); N1=$(printf '%s\n' "$S" | grep -c . || true)
  if [ "$N1" -eq 1 ]; then ok "SPF en $N: $(printf '%s' "$S" | cut -c1-120)"; printf '%s' "$S" | grep -Eqi '[~-]all$' || aviso "el SPF de $N no termina en ~all ni -all"; elif [ "$N1" -gt 1 ]; then falta "SPF en $N: hay $N1 registros v=spf1 (debe haber uno solo)"; fi
done
[ -n "$(consulta TXT "$RET.$D" | grep -i '^v=spf1' || true)" ] || [ -n "$(consulta TXT "$D" | grep -i '^v=spf1' || true)" ] || falta "SPF: ni $RET.$D ni $D tienen registro TXT v=spf1"
# 2) DKIM: TXT (o CNAME) en <selector>._domainkey.<dominio> con k=rsa; p=...
K=$(consulta TXT "$SEL._domainkey.$D"); C=$(consulta CNAME "$SEL._domainkey.$D")
if printf '%s' "$K" | grep -Eqi 'p=[A-Za-z0-9+/]{20,}'; then ok "DKIM $SEL._domainkey.$D: clave pública presente"; elif [ -n "$C" ]; then ok "DKIM $SEL._domainkey.$D: CNAME → $C"; else falta "DKIM: no hay TXT/CNAME en $SEL._domainkey.$D"; fi
# 3) MX de retorno (rebotes): en el subdominio de retorno
M=$(consulta MX "$RET.$D"); if [ -n "$M" ]; then ok "MX de retorno en $RET.$D: $(printf '%s' "$M" | head -1)"; else falta "MX de retorno: $RET.$D no tiene MX (Resend lo indica en su panel)"; fi
# 4) DMARC: TXT en _dmarc.<dominio> con v=DMARC1; recomendado empezar con p=none y un correo propio para los reportes (rua)
R=$(consulta TXT "_dmarc.$D" | grep -i '^v=DMARC1' || true)
if [ -n "$R" ]; then ok "DMARC: $(printf '%s' "$R" | cut -c1-120)"; printf '%s' "$R" | grep -qi 'rua=mailto:' || aviso "DMARC sin rua=mailto: (no recibirás reportes)"; else R2=$(consulta TXT "_dmarc.${D#*.}" | grep -i '^v=DMARC1' || true); if [ -n "$R2" ]; then aviso "DMARC solo en el dominio superior (_dmarc.${D#*.}): hereda para el subdominio"; else falta "DMARC: no hay TXT v=DMARC1 en _dmarc.$D"; fi; fi
echo; if [ "$FALTAS" -eq 0 ]; then echo "RESULTADO: sin faltas (esto NO prueba que Resend lo haya verificado: pulsa Verify en su panel)."; exit 0; else echo "RESULTADO: $FALTAS registro(s) faltan. Crea los que indica Resend en tu proveedor de DNS y espera la propagación."; exit 1; fi
