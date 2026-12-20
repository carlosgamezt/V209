#!/usr/bin/env bash
# NEXA Restaurantes · R03 + función restaurante-fel de punta a punta con PostgreSQL REAL (CORE + R00 + R03) y Digifact TEST / WhatsApp SIMULADOS:
# factura de pruebas de un cobro, consulta de NIT, PDF, envío por WhatsApp, permisos por rol y aislamiento por empresa. Nunca llama a Digifact ni a Meta.
set -euo pipefail
cd "$(dirname "$0")/../.."
DENO=${DENO:-$(command -v deno || echo /tmp/denoi/node_modules/.bin/deno)}
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/resfel-$$; PORT=$((59850 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/restaurante_r00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R00"; }
Q -f supabase/auto/restaurante_r03_fel_pruebas.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "R03 no carga sin Los Fratelli"; }
Q -f supabase/auto/restaurante_r05_limpiar_opcional.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R05"; }
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "create table t.res_ids (clave text primary key, id text); grant select on t.res_ids to public"
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b5','caja@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/s.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; x text; m1 bigint; pp bigint; pl bigint; c1 bigint; c2 bigint; c3 bigint; p4 bigint; r jsonb; p1 bigint; p2 bigint; p3 bigint; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Los Fratelli','Fratelli SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro','Otro SA','2000002-2','otro@t.co');
  foreach x in array array['dueno@t.co','otro@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante');
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"restaurante","codigo":"cajero"}]'::jsonb);
  foreach x in array array['mesero@t.co','caja@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform t.como('dueno@t.co');
  insert into res.mesas (empresa_id, codigo) values (e1,'M1') returning id into m1;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Pizza de pepperoni','Pizzas',85,'cocina') returning id into pp;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Limonada','Bebidas',15,'barra') returning id into pl;
  perform t.como('mesero@t.co');
  c1 := res.abrir_cuenta(e1, m1, 2, 'Luis');
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c1, pp, 1), (e1, c1, pp, 1), (e1, c1, pl, 3);
  perform res.enviar(c1);
  c2 := res.abrir_cuenta(e1, null, 1, 'Luis');
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c2, pp, 1), (e1, c2, pl, 1);
  perform res.enviar(c2);
  c3 := res.abrir_cuenta(e1, null, 1, 'Luis'); insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c3, pl, 2); perform res.enviar(c3);
  perform t.como('caja@t.co');
  insert into res.turnos (empresa_id, fondo, abierto_por_nombre) values (e1, 500, 'Ana');
  r := res.cobrar(c1, null, 215, 0, 'efectivo', '{}', 'CF', null, 'Ana'); p1 := (r->>'pago')::bigint;
  r := res.cobrar(c2, null, 50, 5, 'tarjeta', '{}', 'CF', null, 'Ana'); p2 := (r->>'pago')::bigint;
  r := res.cobrar(c2, null, 50, 0, 'efectivo', '{}', 'CF', null, 'Ana'); p3 := (r->>'pago')::bigint;
  r := res.cobrar(c3, null, 30, 0, 'efectivo', '{}', 'CF', null, 'Ana'); p4 := (r->>'pago')::bigint;
  reset role; insert into t.res_ids values ('e1', e1), ('e2', e2), ('p1', p1), ('p2', p2), ('p3', p3), ('p4', p4);
end $$;
SQL
Q -f $D/s.sql >/dev/null 2>$D/err.txt || { grep ERROR -A3 $D/err.txt | head -5; fallo "datos de prueba"; }
OUT=$(Q -At -f supabase/auto/restaurante_r03_fel_pruebas.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "R03 con Los Fratelli"; }
echo "$OUT" | grep -q '"empresas_habilitadas": 1' || fallo "R03 no habilitó a Los Fratelli: $OUT"
Q -At -f supabase/auto/restaurante_r03_fel_pruebas.sql >/dev/null 2>$D/err.txt || fallo "R03 no es idempotente"
[ "$(Q -At -c 'select count(*) from res.fel_habilitadas')" = 1 ] || fallo "R03 duplicó la empresa habilitada"
[ "$(Q -At -c "select estado from res.mesas where codigo = 'M1'")" = libre ] || fallo "R05: con «Por limpiar» apagado la mesa debía quedar libre"; ok "R05: «Por limpiar» apagado por omisión, la mesa queda libre al cobrar"
ok "R03 carga sin y con Los Fratelli, es idempotente y solo habilita esa empresa ($OUT)"
Q -c "update res.config set datos = datos || '{\"propina_fel\": false}'::jsonb where empresa_id = (select empresa_id from res.config limit 1)" >/dev/null
O7=$(Q -At -f supabase/auto/restaurante_r07_propina_en_factura.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R07"; }
echo "$O7" | grep -q '"propina_en_factura_por_omision": true' && [ "$(Q -At -c "select count(*) from res.config where datos ->> 'propina_fel' = 'false'")" = 0 ] || fallo "R07: la propina debía quedar en la factura: $O7"
Q -c "update res.config set datos = datos || '{\"propina_fel\": false}'::jsonb where empresa_id = (select empresa_id from res.config limit 1)" >/dev/null
Q -At -f supabase/auto/restaurante_r07_propina_en_factura.sql >/dev/null 2>$D/err.txt || fallo "R07 no es idempotente"
[ "$(Q -At -c "select count(*) from res.config where datos ->> 'propina_fel' = 'false'")" = 1 ] || fallo "R07 repetido no debe pisar a quien la apagó después"
Q -c "update res.config set datos = datos - 'propina_fel'" >/dev/null
ok "R07: propina en la factura por omisión; los restaurantes existentes quedan encendidos una sola vez ($O7)"
O8=$(Q -At -f supabase/auto/restaurante_r08_historial_anulacion_cierre.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R08"; }
echo "$O8" | grep -q '"cobros_con_recibo": 4' || fallo "R08: los 4 cobros debían quedar con recibo: $O8"
[ "$(Q -At -c "select string_agg(recibo::text, ',' order by creado_en, id) from res.pagos")" = "1,2,3,4" ] || fallo "R08: correlativo por fecha"
Q -At -f supabase/auto/restaurante_r08_historial_anulacion_cierre.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "R08 no es idempotente"; }
ok "R08 carga, numera los cobros existentes (R-1…R-4) y es idempotente ($O8)"
Q -c "delete from core.rol_permisos rp using core.roles r where rp.rol_id = r.id and r.empresa_id is null and r.modulo = 'restaurante' and r.codigo = 'cajero' and rp.permiso_codigo = 'comanda.anular'" >/dev/null
Q -c "do \$\$ begin perform t.como('caja@t.co'); if res.puede((select id::uuid from t.res_ids where clave = 'e1'), 'comanda.anular') then raise exception 'x'; end if; end \$\$" >/dev/null 2>&1 || fallo "R09: sin el permiso, el cajero no debía anular"
O9=$(Q -At -f supabase/auto/restaurante_r09_cajero_anula.sql 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R09"; }
echo "$O9" | grep -q '"cajero_anula": true' || fallo "R09: $O9"
Q -At -f supabase/auto/restaurante_r09_cajero_anula.sql >/dev/null 2>$D/err.txt || fallo "R09 no es idempotente"
[ "$(Q -At -c "select count(*) from core.rol_permisos rp join core.roles r on r.id = rp.rol_id where r.empresa_id is null and r.modulo = 'restaurante' and r.codigo = 'cajero' and rp.permiso_codigo = 'comanda.anular'")" = "1" ] || fallo "R09 duplicó el permiso"
ok "R09: el rol Cajero recibe comanda.anular, idempotente ($O9)"
Q -At -f supabase/auto/restaurante_r10_historial_nit_factura.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R10"; }
Q -At -f supabase/auto/restaurante_r10_historial_nit_factura.sql >/dev/null 2>$D/err.txt || fallo "R10 no es idempotente"
ok "R10 carga y es idempotente"
cd pruebas/restaurante && RES_FEL_PG="postgres://postgres@127.0.0.1:$PORT/r" "$DENO" test -A restaurante_fel_test.ts
cd ../..
# --- R08 en la base: recibo al cobrar, anular cobro (permiso, motivo, una vez), cobro inmutable, cierre con arqueo, historial y tablero ---
cat > $D/r8.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid := (select id::uuid from t.res_ids where clave = 'e1'); m bigint; pl bigint; c5 bigint; r jsonb; p5 bigint; ok boolean; tu bigint; h jsonb; esp numeric; begin
  perform t.como('mesero@t.co'); select id into pl from res.productos where nombre = 'Limonada';
  c5 := res.abrir_cuenta(e1, null, 1, 'Luis'); insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c5, pl, 2); perform res.enviar(c5);
  perform t.como('caja@t.co'); r := res.cobrar(c5, null, 30, 3, 'efectivo', '{}', 'CF', null, 'Ana'); p5 := (r->>'pago')::bigint;
  if (select recibo from res.pagos where id = p5) <> 5 then raise exception 'FALLO: el cobro nuevo debía ser R-5'; end if;
  perform t.como('mesero@t.co'); ok := false; begin perform res.anular_cobro(p5, 'Cliente se fue'); exception when others then ok := true; end; if not ok then raise exception 'FALLO: el mesero no anula cobros'; end if;
  perform t.como('caja@t.co');
  ok := false; begin update res.pagos set fel_serie = 'ABCD1234', fel_numero = '12345678' where id = (select id::bigint from t.res_ids where clave = 'p4') ; exception when others then ok := sqlerrm like '%ya tiene su factura%'; end;
  if not ok then raise exception 'FALLO: una factura vigente no se reemplaza'; end if;
  perform t.como('caja@t.co'); -- R09: el cajero sí anula
  ok := false; begin perform res.anular_cobro(p5, 'x'); exception when others then ok := sqlerrm like '%motivo%'; end; if not ok then raise exception 'FALLO: motivo obligatorio'; end if;
  r := res.anular_cobro(p5, 'Cliente se fue sin consumir'); if (r->>'devolucion')::numeric <> 33 then raise exception 'FALLO: devolución %', r; end if;
  ok := false; begin perform res.anular_cobro(p5, 'Otra vez'); exception when others then ok := sqlerrm like '%ya está anulado%'; end; if not ok then raise exception 'FALLO: un cobro se anula una vez'; end if;
  ok := false; begin perform res.anular_cobro((select id::bigint from t.res_ids where clave = 'p3'), 'Pendiente'); exception when others then ok := sqlerrm like '%pendiente de confirmar%'; end;
  if not ok then raise exception 'FALLO: con factura incierta no se anula el cobro'; end if;
  -- historial y tablero
  perform t.como('caja@t.co'); h := res.historial(e1, now() - interval '1 day', now() + interval '1 minute');
  if jsonb_array_length(h) <> 5 or (h -> 0 ->> 'recibo')::int <> 5 or not (h -> 0 ->> 'anulado')::boolean then raise exception 'FALLO: historial %', h -> 0; end if;
  if (select count(*) from jsonb_array_elements(h) x where jsonb_array_length(coalesce(x -> 'anuladas', '[]')) > 0) <> 2 then raise exception 'FALLO: historial debía listar 2 facturas anuladas'; end if;
  h := res.tablero(e1, now() - interval '1 day', now() + interval '1 minute', 'hora');
  if (h -> 'actual' ->> 'cobros')::int <> 3 or (h -> 'devoluciones' ->> 'n')::int <> 2 then raise exception 'FALLO: tablero %', h; end if;   -- P2 y P5 anulados no cuentan
  perform t.como('mesero@t.co'); ok := false; begin perform res.tablero(e1, now() - interval '1 day', now(), 'dia'); exception when others then ok := sqlerrm like '%reportes%'; end; if not ok then raise exception 'FALLO: el mesero no ve el tablero'; end if;
  -- cierre: esperado = fondo 500 + efectivo (215 + 50 + 30 + 33) − devoluciones en efectivo (33) − salidas (45) = 750
  perform t.como('caja@t.co'); select id into tu from res.turnos where empresa_id = e1 and cerrado_en is null;
  ok := false; begin perform res.turno_cierre(tu, '{"conteo":{"200":3,"100":1},"salidas":[{"concepto":"Hielo","monto":45}]}'); exception when others then ok := sqlerrm like '%nota%'; end; if not ok then raise exception 'FALLO: con diferencia la nota es obligatoria'; end if;
  ok := false; begin perform res.turno_cierre(tu, '{"conteo":{"3":1}}'); exception when others then ok := sqlerrm like '%denominación%'; end; if not ok then raise exception 'FALLO: denominación inválida'; end if;
  r := res.turno_cierre(tu, '{"conteo":{"200":3,"100":1,"50":1},"salidas":[{"concepto":"Hielo","monto":45}],"voucher":5,"cerrado_por_nombre":"Ana"}');
  if (r->>'esperado')::numeric <> 750 or (r->>'diferencia')::numeric <> 0 or (r->'cierre'->'conteo'->>'200')::int <> 3 then raise exception 'FALLO: cierre %', r; end if;
  if (select cierre ->> 'nota' from res.turnos where id = tu) is not null then raise exception 'FALLO: sin diferencia la nota es opcional'; end if;
end $$;
SQL
Q -f $D/r8.sql >/dev/null 2>$D/err.txt || { grep -E "ERROR|FALLO" $D/err.txt | head -5; fallo "R08 en la base"; }
ok "R08 en la base: R-5 al cobrar; anular cobro: el mesero no, el cajero sí (R09), con motivo, una vez y con devolución; factura vigente no se reemplaza; historial, tablero y cierre (750 esperado, nota obligatoria si difiere)"
# --- R10: el Historial muestra NIT y nombre de la factura vigente, no los del cobro ---
cat > $D/r10.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid := (select id::uuid from t.res_ids where clave = 'e1'); h jsonb; n int; pid bigint; begin
  select d.pago_id into pid from res.fel_documentos d join res.pagos p on p.id = d.pago_id where p.empresa_id = e1 and d.estado_fiscal = 'certificado' order by d.creado_en desc limit 1;
  if pid is null then raise exception 'FALLO: R10 necesita un cobro con factura certificada'; end if;
  set local session_replication_role = replica;   -- solo la prueba: el documento certificado es inmutable; simula una factura a NIT de un cobro hecho como CF
  update res.fel_documentos set receptor = '{"id":"4389174","nombre":"EMPRESA DE PRUEBA S.A.","tipoId":"NIT"}' where pago_id = pid and estado_fiscal = 'certificado';
  update res.pagos set nit = 'CF', nombre = null where id = pid;
  set local session_replication_role = origin;
  perform t.como('caja@t.co'); h := res.historial(e1, now() - interval '1 day', now() + interval '1 minute');
  select count(*) into n from jsonb_array_elements(h) x where (x->>'id')::bigint = pid and x->>'nit' = '4389174' and x->>'nombre' = 'EMPRESA DE PRUEBA S.A.';
  if n <> 1 then raise exception 'FALLO: R10 historial no tomó el NIT de la factura %', (select x from jsonb_array_elements(h) x where (x->>'id')::bigint = pid); end if;
  select count(*) into n from jsonb_array_elements(h) x join res.pagos p on p.id = (x->>'id')::bigint
    where not exists (select 1 from res.fel_documentos d where d.pago_id = p.id and d.estado_fiscal = 'certificado') and x->>'nit' is distinct from p.nit;
  if n <> 0 then raise exception 'FALLO: R10 sin factura debía quedar el NIT del cobro'; end if;
end $$;
SQL
Q -f $D/r10.sql >/dev/null 2>$D/err.txt || { grep -E "ERROR|FALLO" $D/err.txt | head -5; fallo "R10 en la base"; }
ok "R10: el Historial muestra NIT y nombre de la factura certificada; sin factura, los del cobro"
echo "NEXA RESTAURANTES FEL + R08 OK"
