#!/usr/bin/env bash
# NEXA Restaurantes · R12 Inventario con PostgreSQL REAL (CORE + R00 + R05 + R12): permisos, catálogo con medidas, recetas,
# descuento automático al enviar, devolución al anular antes de preparar, compra con costo promedio, merma, conteo con nota, lecturas y aislamiento.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/resinv-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/restaurante_r00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R00"; }
Q -f supabase/auto/restaurante_r05_limpiar_opcional.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R05"; }
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "create table t.res_ids (clave text primary key, id text); grant select on t.res_ids to public"
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b3','cocina@t.co'),('00000000-0000-0000-0000-0000000000b4','enc@t.co'),('00000000-0000-0000-0000-0000000000b5','caja@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
# el manifiesto ANTERIOR (sin el permiso): R12 debe agregarlo por su cuenta, como en producción
MP=$(git show HEAD:restaurante/manifiesto.json 2>/dev/null | tr -d '\n' || tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/s.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; x text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('La Casa del Marisco','Marisco SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro','Otro SA','2000002-2','otro@t.co');
  foreach x in array array['dueno@t.co','otro@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante');
  perform t.como('dueno@t.co');
  perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"restaurante","codigo":"cajero"}]'::jsonb);
  perform api.invitacion_crear(e1,'cocina@t.co','[{"modulo":"restaurante","codigo":"cocina"}]'::jsonb); perform api.invitacion_crear(e1,'enc@t.co','[{"modulo":"restaurante","codigo":"encargado"}]'::jsonb);
  foreach x in array array['mesero@t.co','caja@t.co','cocina@t.co','enc@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform t.como('dueno@t.co');
  insert into res.mesas (empresa_id, codigo) values (e1,'M1');
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion) values (e1,'Motuleño','Desayunos',63,'cocina'), (e1,'Ceviche de camarón mediano','Ceviches',69,'cocina'), (e1,'Cerveza Gallo','Cervezas',25,'barra'), (e1,'Plato sin receta','Otros',10,'cocina');
  reset role; insert into t.res_ids values ('e1', e1), ('e2', e2);
end $$;
SQL
Q -f $D/s.sql >/dev/null 2>$D/err.txt || { grep ERROR -A3 $D/err.txt | head -5; fallo "datos de prueba"; }
F=supabase/auto/restaurante_r12_inventario.sql
O=$(Q -At -f $F 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R12"; }
echo "$O" | tail -1 | python3 -c "
import sys,json; j=json.loads(sys.stdin.read()); print(j)
assert j['permiso'] is True and j['roles_con_permiso']==2 and j['tablas_rls']==3 and j['anon']==0 and j['marisco_insumos']==34 and j['marisco_recetas']==13, j" || fallo "R12: resultado inesperado"
Q -At -f $F >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "R12 no es idempotente"; }
[ "$(Q -At -c "select count(*) from res.insumos")" = 34 ] && [ "$(Q -At -c "select count(*) from core.rol_permisos where permiso_codigo='inventario.gestionar'")" = 2 ] || fallo "repetir R12 duplicó"
[ "$(Q -At -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='res' and p.prosecdef and p.proname not in ('inv_mov','inv_por_linea') and p.proname like 'inv%'")" = 0 ] || fallo "R12: definer no previsto"
[ "$(Q -At -c "select string_agg(distinct (select n from (values (has_function_privilege('anon','res.inv_mov(uuid,text,jsonb,text,text)','execute'))) v(n))::text, ',')")" = "false" ] || fallo "anon ejecuta inv_mov"
ok "R12 carga, agrega el permiso a administrador y encargado, RLS en 3 tablas, sin anon, catálogo inicial de La Casa del Marisco (34 insumos, recetas de sus platos), idempotente"
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid := (select id::uuid from t.res_ids where clave='e1'); e2 uuid := (select id::uuid from t.res_ids where clave='e2');
  hue bigint; cam bigint; gal bigint; lim bigint; ceb bigint; mot bigint; cev bigint; cer bigint; sinr bigint; c1 bigint; l1 bigint; l2 bigint; l3 bigint; r jsonb; ok boolean; v numeric; begin
  select id into hue from res.insumos where empresa_id=e1 and nombre='Huevo'; select id into cam from res.insumos where empresa_id=e1 and nombre='Camarón mediano';
  select id into gal from res.insumos where empresa_id=e1 and nombre='Cerveza Gallo'; select id into lim from res.insumos where empresa_id=e1 and nombre='Limón'; select id into ceb from res.insumos where empresa_id=e1 and nombre='Cebolla';
  select id into mot from res.productos where empresa_id=e1 and nombre='Motuleño'; select id into cev from res.productos where empresa_id=e1 and nombre='Ceviche de camarón mediano'; select id into cer from res.productos where empresa_id=e1 and nombre='Cerveza Gallo'; select id into sinr from res.productos where empresa_id=e1 and nombre='Plato sin receta';
  -- medidas del catálogo
  if (select presentacion||'/'||factor::int from res.insumos where id=hue) <> 'cartón/30' or (select tamanos->>'mediana' from res.insumos where id=ceb) <> '0.5' then raise exception 'FALLO: medidas del catálogo'; end if;
  -- permisos: el mesero y el cajero no ven ni tocan el inventario de escritura; la existencia no se edita a mano
  perform t.como('mesero@t.co'); if (select count(*) from res.insumos) <> 0 then raise exception 'FALLO: el mesero no ve insumos'; end if;
  ok:=false; begin perform res.inv_mov(e1,'compra','[{"insumo":1,"cantidad":1,"costo":1}]','x','x'); exception when others then ok := sqlerrm like '%inventario%'; end; if not ok then raise exception 'FALLO: el mesero no registra compras'; end if;
  perform t.como('caja@t.co'); if (select count(*) from res.insumos) <> 34 then raise exception 'FALLO: el cajero (reportes) ve insumos'; end if;
  ok:=false; begin update res.insumos set minimo=1 where id=hue; get diagnostics v = row_count; ok := v = 0; exception when others then ok := true; end; if not ok then raise exception 'FALLO: el cajero no edita insumos'; end if;
  perform t.como('enc@t.co');
  ok:=false; begin update res.insumos set existencia=999 where id=hue; exception when others then ok := true; end; if not ok then raise exception 'FALLO: la existencia no se edita a mano'; end if;
  update res.insumos set minimo=50, costo=1.30 where id=hue;   -- el encargado sí edita mínimo y costo
  ok:=false; begin insert into res.insumos (empresa_id, nombre, unidad, existencia) values (e1,'Truco',  'lb', 50); exception when others then ok := true; end;
  if not ok and (select existencia from res.insumos where empresa_id=e1 and nombre='Truco') <> 0 then raise exception 'FALLO: un insumo nuevo empieza en 0'; end if;
  -- carga inicial por conteo y compra con costo promedio
  r := res.inv_mov(e1,'ajuste',jsonb_build_array(jsonb_build_object('insumo',hue,'contado',90),jsonb_build_object('insumo',cam,'contado',10),jsonb_build_object('insumo',gal,'contado',24),jsonb_build_object('insumo',lim,'contado',100)),'Carga inicial','Enc');
  if (r->>'movimientos')::int <> 4 then raise exception 'FALLO: carga inicial %', r; end if;
  r := res.inv_mov(e1,'compra',jsonb_build_array(jsonb_build_object('insumo',cam,'cantidad',10,'costo',52)),'Mariscos del Pacífico · F-1','Enc');
  if (select existencia from res.insumos where id=cam) <> 20 or (select costo from res.insumos where id=cam) <> 50 then raise exception 'FALLO: costo promedio (% / %)', (select existencia from res.insumos where id=cam), (select costo from res.insumos where id=cam); end if;
  -- conteo con diferencia > 5 %: nota obligatoria
  ok:=false; begin perform res.inv_mov(e1,'ajuste',jsonb_build_array(jsonb_build_object('insumo',lim,'contado',80)),'','Enc'); exception when others then ok := sqlerrm like '%nota%'; end; if not ok then raise exception 'FALLO: nota obligatoria'; end if;
  -- merma: cocina sí, con motivo
  perform t.como('cocina@t.co');
  ok:=false; begin perform res.inv_mov(e1,'merma',jsonb_build_array(jsonb_build_object('insumo',cam,'cantidad',1)),'','Coc'); exception when others then ok := sqlerrm like '%motivo%'; end; if not ok then raise exception 'FALLO: merma sin motivo'; end if;
  perform res.inv_mov(e1,'merma',jsonb_build_array(jsonb_build_object('insumo',cam,'cantidad',1)),'Se quemó','Coc');
  ok:=false; begin perform res.inv_mov(e1,'compra',jsonb_build_array(jsonb_build_object('insumo',cam,'cantidad',1,'costo',1)),'x','Coc'); exception when others then ok := true; end; if not ok then raise exception 'FALLO: cocina no compra'; end if;
  if (select existencia from res.insumos where id=cam) <> 19 then raise exception 'FALLO: merma'; end if;
  -- venta: el mesero envía y se descuenta solo
  perform t.como('mesero@t.co');
  c1 := res.abrir_cuenta(e1, null, 2, 'Luis');
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1,c1,mot,2) returning id into l1;
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1,c1,cev,1) returning id into l2;
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1,c1,cer,3) returning id into l3;
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1,c1,sinr,1);
  if (select existencia from res.insumos where id=hue) <> 90 then raise exception 'FALLO: sin enviar no se descuenta'; end if;
  perform res.enviar(c1);
  reset role;
  if (select existencia from res.insumos where id=hue) <> 86 then raise exception 'FALLO: huevos tras enviar %', (select existencia from res.insumos where id=hue); end if;
  if (select existencia from res.insumos where id=cam) <> 18.65 then raise exception 'FALLO: camarón tras enviar %', (select existencia from res.insumos where id=cam); end if;
  if (select existencia from res.insumos where id=gal) <> 21 then raise exception 'FALLO: cerveza tras enviar'; end if;
  if (select count(*) from res.inv_movimientos where linea_id=l1 and tipo='venta') <> 7 then raise exception 'FALLO: movimientos de venta del Motuleño'; end if;
  -- anular antes de preparar: regresa; anular ya preparando: no regresa
  perform t.como('dueno@t.co');
  update res.lineas set estado='anulado', motivo='Cliente cambió' where id=l3;
  reset role; if (select existencia from res.insumos where id=gal) <> 24 then raise exception 'FALLO: devolución al anular antes de preparar'; end if;
  perform t.como('cocina@t.co'); perform res.comanda_estado((select comanda_id from res.lineas where id=l2),'preparando');
  perform t.como('dueno@t.co'); update res.lineas set estado='anulado', motivo='Se fue' where id=l2;
  reset role; if (select existencia from res.insumos where id=cam) <> 18.65 then raise exception 'FALLO: preparando no regresa'; end if;
  -- el registro es permanente: nadie edita ni borra movimientos
  perform t.como('dueno@t.co');
  ok:=false; begin update res.inv_movimientos set cantidad=0 where linea_id=l1; exception when others then ok := true; end; if not ok then raise exception 'FALLO: movimientos editables'; end if;
  ok:=false; begin delete from res.inv_movimientos where linea_id=l1; exception when others then ok := true; end; if not ok then raise exception 'FALLO: movimientos borrables'; end if;
  -- lecturas
  r := res.inv_ranking(e1, now() - interval '1 day', now() + interval '1 minute');
  if (select (x->>'u')::int from jsonb_array_elements(r) x where (x->>'p')::bigint=mot) <> 2 or exists (select 1 from jsonb_array_elements(r) x where (x->>'p')::bigint in (cev,cer)) then raise exception 'FALLO: ranking %', r; end if;
  r := res.inv_consumo(e1, 7); if (r->'insumos'->>hue::text)::numeric <> 4 or (r->'insumos'->>gal::text) is distinct from '0.000' then raise exception 'FALLO: consumo %', r; end if;
  perform t.como('mesero@t.co'); ok:=false; begin perform res.inv_ranking(e1, now() - interval '1 day', now()); exception when others then ok := true; end; if not ok then raise exception 'FALLO: el mesero no ve el ranking'; end if;
  -- aislamiento: el otro restaurante no ve ni toca
  perform t.como('otro@t.co'); if (select count(*) from res.insumos where empresa_id=e1) <> 0 or (select count(*) from res.inv_movimientos where empresa_id=e1) <> 0 then raise exception 'FALLO: aislamiento lectura'; end if;
  ok:=false; begin perform res.inv_mov(e1,'merma',jsonb_build_array(jsonb_build_object('insumo',hue,'cantidad',1)),'xxx','x'); exception when others then ok := true; end; if not ok then raise exception 'FALLO: aislamiento escritura'; end if;
  ok:=false; begin perform res.inv_mov(e2,'compra',jsonb_build_array(jsonb_build_object('insumo',hue,'cantidad',1,'costo',1)),'xxx','x'); exception when others then ok := sqlerrm like '%no es de este restaurante%'; end; if not ok then raise exception 'FALLO: insumo ajeno'; end if;
  -- receta: no se cruza de empresa
  perform t.como('dueno@t.co'); ok:=false; begin insert into res.recetas (empresa_id, producto_id, insumo_id, cantidad) values (e2, mot, hue, 1); exception when others then ok := true; end; if not ok then raise exception 'FALLO: receta ajena'; end if;
  update res.recetas set cantidad=3 where producto_id=mot and insumo_id=hue; delete from res.recetas where producto_id=mot and insumo_id=lim;
end $$;
SQL
Q -f $D/t.sql >/dev/null 2>$D/err.txt || { grep -E "ERROR|FALLO" $D/err.txt | head -5; fallo "R12 en la base"; }
ok "R12: medidas (cartón de 30, cebolla mediana 0.5 lb); mesero sin acceso; existencia solo por movimientos; compra con costo promedio; conteo pide nota >5 %; merma de cocina con motivo; al enviar se descuenta la receta; anular antes de preparar devuelve y ya preparando no; registro permanente; ranking y consumo; aislamiento por empresa"
Q -f restaurante/migraciones/R12_reversion.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -3; fallo "reversión R12"; }
[ "$(Q -At -c "select count(*) from core.rol_permisos where permiso_codigo='inventario.gestionar'")" = 0 ] && [ "$(Q -At -c "select to_regclass('res.insumos') is null and to_regclass('res_respaldo_r12.insumos') is not null")" = t ] || fallo "reversión R12 incompleta"
[ "$(Q -At -c "select count(*) from res_respaldo_r12.inv_movimientos")" -gt 10 ] || fallo "la reversión debía conservar el registro"
Q -f $F >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "reinstalar R12"; }
ok "R12 reversión: retira tablas y funciones, conserva los datos en res_respaldo_r12 y se puede volver a instalar"
echo "NEXA RESTAURANTES INVENTARIO OK"
