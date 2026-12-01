#!/usr/bin/env bash
# EXPLAIN y tiempos de las lecturas más frecuentes del flujo de facturación con VOLUMEN, en un PostgreSQL temporal local (sin red, sin proyectos). Uso: bash tools/explain-flujo.sh [documentos=30000] [clientes=8000] [conceptos=8000] [con_indices=0|1]
# con_indices=1 crea además los índices candidatos de la migración M-Z8 para comparar. Solo informa tiempos (ms) y planes; no modifica nada fuera de la base temporal.
set -euo pipefail
cd "$(dirname "$0")/.."
ND=${1:-30000}; NC=${2:-8000}; NK=${3:-8000}; IDX=${4:-0}; PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; DATA=/tmp/fel-explain-pg-$$; PORT=$((59400 + RANDOM % 400)); SOCK=/tmp; D=docs/multiempresa/propuesta
as_pg() { if [ "$(id -u)" = 0 ]; then su pgtest -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
id pgtest >/dev/null 2>&1 || useradd -m pgtest
as_pg "mkdir -p '$DATA' && '$PGBIN/initdb' -D '$DATA' -A trust -U postgres >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$DATA' -o '-p $PORT -k $SOCK -c listen_addresses= -c max_connections=50' -w -l '$DATA/log' start >/dev/null"
trap 'as_pg "'"$PGBIN"'/pg_ctl -D '"$DATA"' -m immediate stop >/dev/null" || true; rm -f /tmp/explain_*_$$.sql' EXIT
P() { "$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X "$@"; }
"$PGBIN/psql" -h "$SOCK" -p "$PORT" -U postgres -d postgres -q -X -c "create database nexa"; P -f tools/shim_supabase.sql
for f in supabase/migrations/*.sql; do P -f "$f" >/dev/null 2>&1; done
for f in M-D_permisos M-A_emisor_fiscal M-B_digifact_config M-C_acceso_maestro M-F_establecimientos_usuario M-G_sesion_admin M-H_admin_establecimientos M-I_envoltorios_sesion M-J_plataforma_y_auditoria M-K_sistema_nexa_sys M-L_rls_sesion_viva M-M_identidad_auth M-N_esquema_api M-O_lecturas_api M-Q_agente_endurecimiento M-R_parametros_clases M-S_lecturas_documentos M-T_lecturas_restantes M-U_lecturas_paginadas M-V1_lecturas_de_sistema M-V_cierre_r3 M-E_rol_app; do P -f $D/$f.sql >/dev/null 2>&1 || { echo "FALLO al aplicar $f"; exit 1; }; done

P -f $D/fixture-sesion.sql >/dev/null 2>&1; A=10000000-0000-0000-0000-00000000000a
P -c "update public.plataforma_parametros set valor = 0 where clave = 'establecimiento_por_usuario'"
P -f $D/fixture-catalogo-prueba.sql >/dev/null 2>&1 || true
P -c "set session_replication_role = replica;
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) select '$A', 'NIT', (5000000 + g) || '-1', 'Cliente de volumen ' || g from generate_series(1, $NC) g;
  insert into public.conceptos (empresa_id, codigo, descripcion, tipo, unidad_medida, precio_unitario) select '$A', '2' || lpad(g::text, 12, '0'), 'Concepto de volumen ' || g, case when g % 5 = 0 then 'servicio' else 'bien' end, 'UND', 10 + (g % 90) from generate_series(1, $NK) g on conflict do nothing;
  insert into public.auditoria (empresa_id, accion, entidad, entidad_id, datos) select '$A', 'digifact_test.' || (array['envio_iniciado','certificada','aplicada_al_documento','artefactos_guardados'])[1 + g % 4], 'documento', (g % 20000)::text, '{}' from generate_series(1, 300000) g;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, estado_preparacion, estado_fiscal) select '$A', 100000 + g, (select id from public.clientes where empresa_id = '$A' order by numero_identificacion offset (g % $NC) limit 1), 'borrador', 'ninguno' from generate_series(1, $ND) g" >/dev/null
if [ "$IDX" = 1 ]; then P -f $D/M-Z8_indices_flujo.sql >/dev/null; echo "(con los índices de M-Z8)"; else echo "(sin índices nuevos)"; fi
P -c "analyze" >/dev/null
UA=00000000-0000-0000-0000-0000000000c1
P -c "insert into auth.sessions (id, user_id, aal) values ('9a000000-0000-0000-0000-0000000000c1', '$UA', 'aal2') on conflict do nothing" >/dev/null 2>&1 || true
echo "documentos=$ND clientes=$NC conceptos=$NK"
t() { # nombre, expresión SQL (mide una ejecución como la persona autenticada; el 1.º «r» calienta la caché)
  local n="$1" e="$2"; P 2>&1 <<S | grep -o "ms [0-9.]*" | sed "s/^/  $n: /"
begin; select set_config('request.jwt.claims', '{"sub":"$UA","role":"authenticated","session_id":"9a000000-0000-0000-0000-0000000000c1","aal":"aal2"}', true); set local role authenticated;
do \$\$ declare t0 timestamptz := clock_timestamp(); v text; begin v := ($e)::text; raise notice 'ms %', round(extract(epoch from clock_timestamp() - t0) * 1000, 1); end \$\$;
rollback;
S
}
tp() { # como administrador (las funciones fel_sys_* las ejecuta nexa_sys con la misma consulta)
  local n="$1" e="$2"; P 2>&1 <<S | grep -o "ms [0-9.]*" | sed "s/^/  $n: /"
do \$\$ declare t0 timestamptz := clock_timestamp(); v text; begin v := ($e)::text; raise notice 'ms %', round(extract(epoch from clock_timestamp() - t0) * 1000, 1); end \$\$;
S
}
for r in 1 2; do
t "clientes_pagina q=nombre" "api.clientes_pagina('{\"q\":\"volumen 12\",\"tam\":25}')"
t "clientes_pagina por NIT" "api.clientes_pagina('{\"q\":\"5004500-1\",\"tam\":25}')"
t "clientes_pagina sin filtro" "api.clientes_pagina('{\"tam\":25}')"
t "conceptos_pagina q=nombre" "api.conceptos_pagina('{\"q\":\"volumen 77\",\"tam\":25}')"
t "conceptos_pagina código de barras" "api.conceptos_pagina('{\"q\":\"2000000004500\",\"tam\":5}')"
t "documentos_listar p1" "api.documentos_listar('{\"pagina\":1,\"tam\":25}')"
tp "auditoría: contar acciones de un documento (envío posterior)" "public.fel_sys_auditoria_contar('$A'::uuid, 'digifact_test.certificada', 'documento', '777')"
tp "auditoría: última acción de un documento" "public.fel_sys_auditoria_ultima('$A'::uuid, 'digifact_test.certificada', 'documento', '777')"
echo "--"
done
echo "== EXPLAIN (ANALYZE) de la consulta de clientes por nombre y del conteo de facturas por cliente"
P -c "set role postgres; explain (analyze, buffers, timing off, summary off) select c.id, (select count(*)::int from public.documentos d where d.cliente_id = c.id and d.empresa_id = c.empresa_id) as facturas from public.clientes c where c.empresa_id = '$A' and lower(c.numero_identificacion || ' ' || c.nombre) like '%volumen 12%' order by c.nombre limit 25" | head -24
echo "EXPLAIN-FLUJO OK"
