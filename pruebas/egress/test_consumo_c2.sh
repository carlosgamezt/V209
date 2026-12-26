#!/usr/bin/env bash
# C2 (R1 automático) sobre la réplica con las políticas reales: se aplica con todas sus comprobaciones; si se «rompe» un permiso, se deshace sola.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/eg-c2-$$; PORT=$((58600 + RANDOM % 200)); R=pruebas/egress/rls_real; C=supabase/propuestas/consumo
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f $R/01_esquema_y_ayudantes.sql; Q -f $R/02_politicas_reales_pa_docs.sql; Q -f $R/03_datos.sql >/dev/null 2>&1
pol() { Q -At -c "select md5(string_agg(policyname || coalesce(qual,'') || coalesce(with_check,''), '|' order by policyname)) from pg_policies where tablename = 'pa_docs'"; }
p0=$(pol)
# 1) Sabotaje: una versión de C2 que además abre la lectura de planes a todos debe deshacerse sola
sed "s/^-- Cambio R1 .*$/create policy zz_abierta on public.pa_docs for select to authenticated using (true);/" supabase/auto/consumo_c2_politicas_una_vez.sql > /tmp/c2_mala_$$.sql
if Q -f /tmp/c2_mala_$$.sql >/tmp/c2_out_$$ 2>&1; then echo "FALLO la versión saboteada no se deshizo"; exit 1; fi
grep -q "C2 DESHECHA" /tmp/c2_out_$$ && [ "$(pol)" = "$p0" ] && echo "OK    si un permiso cambia, C2 se deshace sola y las políticas quedan intactas"; rm -f /tmp/c2_mala_$$.sql /tmp/c2_out_$$
# 2) La de verdad
out=$(Q -f supabase/auto/consumo_c2_politicas_una_vez.sql 2>&1); echo "$out" | grep -o "C2 OK.*" | sed 's/^/OK    /'
[ "$(pol)" != "$p0" ] && echo "OK    políticas cambiadas (rol calculado una vez por consulta)"
[ "$(Q -At -c "select count(*) from public.pa_docs where id = 'zz_c2_prueba'")" = 0 ] && echo "OK    no quedó ninguna fila de prueba"
o2=$(Q -f supabase/auto/consumo_c2_politicas_una_vez.sql 2>&1 || true); echo "$o2" | grep -q "C2 OK" && echo "OK    idempotente: segunda aplicación también comprobada" || { echo "$o2" | grep -E "ERROR" ; echo "FALLO segunda aplicación"; }
Q -f supabase/propuestas/egress/R1_reversion.sql >/dev/null 2>&1; [ "$(pol)" = "$p0" ] && echo "OK    reversión: las políticas vuelven exactamente al texto original"
echo "PRUEBAS C2 OK"
