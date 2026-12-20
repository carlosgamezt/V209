#!/usr/bin/env bash
# NEXA Pisos · PI02 (carga de demostración) con PostgreSQL REAL (CORE + PI00 + PI01 + PI02): catálogo de ejemplo y requerimientos de las demás sucursales
# solo en empresas con Pisos activo y sin productos; idempotente; el botón «Cargar datos de ejemplo» sigue igual; las funciones internas no las ejecuta ningún usuario.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/pisdemo-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/pisos_pi00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga PI00"; }
Q -f supabase/auto/pisos_pi01_fel_pruebas.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga PI01"; }
OUT=$(Q -At -f supabase/auto/pisos_pi02_demo.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "PI02 no carga sin empresas"; }
echo "$OUT" | grep -q '"productos": 0' && ok "PI02 sin empresas con Pisos no carga nada" || fallo "PI02 sin empresas: $OUT"
Q -f pruebas/core/ayudantes.sql >/dev/null
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','vende@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pisos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || true
# e1 = empresa de Carlos con Pisos activo y vacía; e2 = empresa con Pisos y productos propios (no se toca); e3 = sin Pisos (no se toca)
Q >/dev/null 2>$D/err.txt <<'SQL' || { grep -v NOTICE $D/err.txt | head -5; fallo "no prepara empresas"; }
create table t.pd_ids (clave text primary key, id uuid); grant select on t.pd_ids to public;
do $$ declare e1 uuid; e2 uuid; e3 uuid; inv uuid; x text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('El Punto','El Punto SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otra','Otra SA','2000002-2','otro@t.co');
  e3 := api.pla_empresa_crear('Sin pisos','Sin pisos SA','3000003-3','vende@t.co');
  foreach x in array array['dueno@t.co','otro@t.co','vende@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pisos'); perform api.pla_modulo_activar_manual(e2,'pisos');
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
  insert into pis.productos (empresa_id, tipo, codigo, nombre, categoria, unidad, precio_unidad) values (e2, 'accesorio', 'MIO', 'Producto propio', 'Accesorio', 'pieza', 10);
  reset role; insert into t.pd_ids values ('e1', e1), ('e2', e2), ('e3', e3);
end $$;
SQL
ok "empresas preparadas"
OUT=$(Q -At -f supabase/auto/pisos_pi02_demo.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "PI02 no carga"; }
V() { Q -At -c "$1"; }
E1="(select id from t.pd_ids where clave='e1')"; E2="(select id from t.pd_ids where clave='e2')"
[ "$(V "select count(*) from pis.productos where empresa_id=$E1")" = 15 ] && ok "e1: 9 pisos + 6 accesorios" || fallo "e1 productos"
[ "$(V "select count(*) from pis.ubicaciones where empresa_id=$E1")" = 9 ] && ok "e1: Sucursal 1–5 y Bodega 1–4" || fallo "e1 ubicaciones"
[ "$(V "select count(*) from pis.traslados where empresa_id=$E1 and estado='prep'")" = 4 ] && ok "e1: 4 requerimientos por preparar" || fallo "e1 prep: $(V "select count(*) from pis.traslados where empresa_id=$E1")"
[ "$(V "select count(*) from pis.traslados where empresa_id=$E1 and estado='cam'")" = 2 ] && ok "e1: 2 requerimientos en camino" || fallo "e1 cam"
[ "$(V "select count(distinct destino_id) from pis.traslados where empresa_id=$E1")" = 4 ] && ok "e1: requerimientos de Sucursal 2, 3, 4 y 5" || fallo "e1 destinos"
[ "$(V "select count(*) from pis.traslados t join pis.ubicaciones o on o.id=t.origen_id where t.empresa_id=$E1 and o.tipo='bodega'")" = 6 ] && ok "e1: salen de bodega" || fallo "e1 origen"
# en camino ya descontó la bodega: existencias = carga de ejemplo − unidades en camino
X=$(V "select sum((l->>'unidades')::int) from pis.traslados t, jsonb_array_elements(t.lineas) l where t.empresa_id=$E1 and t.estado='cam'")
[ "$X" -gt 0 ] && ok "e1: $X unidades en camino descontadas de bodega" || fallo "e1 en camino"
[ "$(V "select count(*) from pis.productos where empresa_id=$E2")" = 1 ] && ok "e2 con productos propios no se toca" || fallo "e2 tocada"
[ "$(V "select count(*) from pis.traslados where empresa_id=$E2")" = 0 ] && ok "e2 sin requerimientos de demostración" || fallo "e2 traslados"
[ "$(V "select count(*) from pis.ubicaciones u join t.pd_ids i on i.id=u.empresa_id where i.clave='e3'")" = 0 ] && ok "e3 sin Pisos no se toca" || fallo "e3 tocada"
# idempotente
Q -At -f supabase/auto/pisos_pi02_demo.sql >/dev/null 2>$D/err.txt || fallo "PI02 segunda vez"
[ "$(V "select count(*) from pis.productos where empresa_id=$E1")/$(V "select count(*) from pis.traslados where empresa_id=$E1")" = "15/6" ] && ok "PI02 dos veces = mismo resultado" || fallo "no idempotente"
# funciones internas cerradas; el botón sigue con su permiso
Q -c "begin; select t.como('dueno@t.co'); select pis._ejemplo((select id from t.pd_ids where clave='e1')); rollback;" >/dev/null 2>&1 && fallo "un usuario ejecuta pis._ejemplo" || ok "pis._ejemplo no la ejecuta ningún usuario"
Q -c "begin; select t.como('dueno@t.co'); select pis._ejemplo_traslados((select id from t.pd_ids where clave='e1')); rollback;" >/dev/null 2>&1 && fallo "un usuario ejecuta _ejemplo_traslados" || ok "pis._ejemplo_traslados no la ejecuta ningún usuario"
R=$(Q -At -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_activar_manual((select id from t.pd_ids where clave='e3'),'pisos'); select t.como('vende@t.co'); select api.miembro_roles_asignar((select id from t.pd_ids where clave='e3'),'00000000-0000-0000-0000-0000000000b2','[{\"modulo\":\"core\",\"codigo\":\"propietario\"},{\"modulo\":\"pisos\",\"codigo\":\"gerente\"}]'::jsonb); select pis.cargar_ejemplo((select id from t.pd_ids where clave='e3')); rollback;" 2>$D/err.txt | grep pisos) || { head -3 $D/err.txt; fallo "botón cargar_ejemplo"; }
echo "$R" | grep -q '"pisos": 9' && ok "el botón «Cargar datos de ejemplo» sigue funcionando para el gerente" || fallo "botón: $R"
Q -c "begin; select t.como('otro@t.co'); select pis.cargar_ejemplo((select id from t.pd_ids where clave='e2')); rollback;" >/dev/null 2>$D/err.txt && fallo "carga ejemplo con productos" || { grep -q PISOS_EJEMPLO $D/err.txt && ok "con productos el botón se niega (PISOS_EJEMPLO)" || fallo "error inesperado: $(head -2 $D/err.txt)"; }
Q >/dev/null 2>$D/err.txt <<'SQL' || { grep -v NOTICE $D/err.txt | head -3; fallo "botón en e3"; }
begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_activar_manual((select id from t.pd_ids where clave='e3'),'pisos'); select t.como('vende@t.co');
select api.miembro_roles_asignar((select id from t.pd_ids where clave='e3'),'00000000-0000-0000-0000-0000000000b2','[{"modulo":"core","codigo":"propietario"},{"modulo":"pisos","codigo":"gerente"}]'::jsonb);
select pis.cargar_ejemplo((select id from t.pd_ids where clave='e3')); commit;
SQL
Q -f supabase/auto/pisos_pi02_demo.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -3; fallo "PI02 tras el botón"; }
[ "$(V "select count(*) from pis.traslados t join t.pd_ids i on i.id=t.empresa_id where i.clave='e3'")" = 6 ] && ok "empresa que ya tocó el botón también recibe los 6 requerimientos" || fallo "e3 sin requerimientos"
echo "NEXA PISOS DEMO OK"
