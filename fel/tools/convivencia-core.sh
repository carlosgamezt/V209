#!/bin/bash
# Uso: FEL_CORE_TMP=/tmp/felcore bash tools/cadena-core.sh validar && CORE_RAIZ=../v209-main FEL_CORE_TMP=/tmp/felcore bash tools/convivencia-core.sh
# CORE + FEL (transformada a fel/fel_api) en la MISMA base: CORE carga y pasa sus pruebas; luego FEL completa; luego CORE vuelve a pasar todo y su verificación de superficie.
set -uo pipefail
PGBIN=${FEL_PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/conv-pg-$$; PORT=$((58500 + RANDOM % 300)); C=${CORE_RAIZ:?CORE_RAIZ = carpeta de un checkout de V209 main con core/}; F=${FEL_CORE_TMP:?FEL_CORE_TMP = carpeta donde tools/cadena-core.sh dejó FEL transformada}/fel
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "$PGBIN/pg_ctl -D $D -m immediate stop" >/dev/null 2>&1; rm -rf $D
su pgtest -s /bin/bash -c "mkdir -p $D && $PGBIN/initdb -D $D -A trust -U postgres >/dev/null && $PGBIN/pg_ctl -D $D -o '-p $PORT -k /tmp -c listen_addresses=' -w -l $D/log start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'$PGBIN'/pg_ctl -D '$D' -m immediate stop" >/dev/null 2>&1' EXIT
$PGBIN/psql -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa_core"
Q() { $PGBIN/psql -h /tmp -p $PORT -U postgres -d nexa_core -v ON_ERROR_STOP=1 -q -X "$@"; }
MIGS=$(grep -o 'MIGS="[^"]*"' $C/pruebas/core/test_core.sh | cut -d'"' -f2)
pruebas_core() { local n=0; for p in prueba_core prueba_modulos prueba_pase prueba_operaciones prueba_panel prueba_limites prueba_facturacion; do Q -At -f $C/pruebas/core/$p.sql >/tmp/conv-o.txt 2>/tmp/conv-e.txt || { grep -E -A3 "ERROR" /tmp/conv-e.txt | head -6; echo "FALLO CORE $p ($1)"; return 1; }; n=$((n + $(grep -c 'NOTICE:  OK' /tmp/conv-e.txt))); done; echo "OK    pruebas de CORE $1: $n comprobaciones"; }
cd $C && Q -f pruebas/core/shim_supabase.sql >/dev/null && for m in $MIGS; do Q -f core/supabase/migraciones/$m.sql >/dev/null 2>/tmp/conv-e.txt || { head -3 /tmp/conv-e.txt; echo "FALLO CORE $m"; exit 1; }; done; echo "OK    CORE cargado (${MIGS// /, })"
: # las pruebas de CORE dejan datos: se corren una sola vez, con FEL ya cargada
V0=$(Q -At -f supabase/consultas/core_verificar_fase0.sql); echo "$V0" | grep -q '"ok": true' && echo "OK    verificación de superficie de CORE antes de FEL" || { echo "$V0" | head -c 600; echo; echo "AVISO verificación de superficie ya falla antes de FEL"; }
cd $F && $PGBIN/psql -h /tmp -p $PORT -U postgres -d nexa_core -q -X -f tools/shim_supabase.sql >/dev/null 2>/tmp/conv-shim.txt; grep ERROR /tmp/conv-shim.txt | sed "s/^/AVISO shim FEL (se conserva el de CORE): /"
n=0; while IFS='|' read -r t ord id arch req opc flags rest; do [ "$t" = P ] || continue
  extra=""; [[ "$flags" == *respaldo* ]] && extra="-v respaldo=confirmado"
  for f in $arch; do [ -f "$f" ] || { [ "$opc" = 1 ] && continue; echo "FALTA $f"; exit 1; }; Q --single-transaction $extra -f "$f" >/dev/null 2>/tmp/conv-e.txt || { grep -E "ERROR|DETAIL" /tmp/conv-e.txt | head -4; echo "FALLO FEL paso $ord $id ($f)"; exit 1; }; done; n=$((n+1)); done < tools/cadena-migraciones.lista
echo "OK    FEL completa aplicada en fel/fel_api junto a CORE ($n pasos)"
Q -At -c "select string_agg(nspname, ', ' order by nspname) from pg_namespace where nspname !~ '^(pg_|information_schema)'"
Q -At -c "select count(*) || ' objetos de FEL en public' from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname !~ '^(pa_|supervision_|nexa_cron|zz_orig)'"
cd $C && pruebas_core "después de FEL" || exit 1
V=$(Q -At -f supabase/consultas/core_verificar_fase0.sql); echo "$V" | grep -q '"ok": true' && echo "OK    verificación de superficie de CORE después de FEL" || { echo "$V" | head -c 1500; echo; echo "FALLO verificación de superficie de CORE después de FEL"; }
