#!/usr/bin/env bash
# C4 (avisos en vivo por Broadcast) sobre réplicas locales: Restaurantes (CORE + R00) y Planes (políticas reales de pa_docs).
# Comprueba, para CADA persona y CADA fila, que los canales a los que puede unirse le avisan exactamente de lo que su regla de lectura ya le deja ver
# (Restaurantes) y de todo lo que puede ver, sin datos dentro del aviso (Planes); idempotencia y reversión.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/eg-c4-$$; PORT=$((58800 + RANDOM % 150)); M=core/supabase/migraciones; C=supabase/propuestas/consumo; S=pruebas/egress/consumo/realtime_simulado.sql
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r" -c "create database p"
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
# ---------- Restaurantes ----------
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/restaurante_r00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R00"; }
Q -f supabase/auto/restaurante_r05_limpiar_opcional.sql >/dev/null 2>&1
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -f $S >/dev/null
Q -f supabase/auto/consumo_c4a_broadcast_restaurantes.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -5; fallo "C4a no carga"; }
Q -f supabase/auto/consumo_c4a_broadcast_restaurantes.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -5; fallo "C4a no es idempotente"; }; ok "C4a carga y es idempotente"
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co'),('00000000-0000-0000-0000-0000000000b3','cocina@t.co'),('00000000-0000-0000-0000-0000000000b4','barra@t.co'),('00000000-0000-0000-0000-0000000000b5','caja@t.co'),('00000000-0000-0000-0000-0000000000b6','otro@t.co'),('00000000-0000-0000-0000-0000000000b7','lector@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
Q > $D/res.txt 2>&1 <<'SQL' || { grep -v NOTICE $D/res.txt | head -8; fallo "escenario de Restaurantes"; }
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; inv uuid; m1 bigint; pc bigint; pb bigint; pa bigint; c1 bigint; c2 bigint; kc bigint; kb bigint; l1 bigint; n bigint; x text; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('El Portal','Portal SA','1000001-1','dueno@t.co'); e2 := api.pla_empresa_crear('Otro','Otro SA','2000002-2','otro@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email='otro@t.co'; perform t.como('otro@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'restaurante'); perform api.pla_modulo_activar_manual(e2,'restaurante');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'mesero@t.co','[{"modulo":"restaurante","codigo":"mesero"}]'::jsonb); perform api.invitacion_crear(e1,'cocina@t.co','[{"modulo":"restaurante","codigo":"cocina"}]'::jsonb);
  perform api.invitacion_crear(e1,'barra@t.co','[{"modulo":"restaurante","codigo":"bartender"}]'::jsonb); perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"restaurante","codigo":"cajero"}]'::jsonb);
  perform api.invitacion_crear(e1,'lector@t.co','[{"modulo":"restaurante","codigo":"lector"}]'::jsonb);
  foreach x in array array['mesero@t.co','cocina@t.co','barra@t.co','caja@t.co','lector@t.co'] loop reset role; select id into inv from core.invitaciones where email=x; perform t.como(x); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('otro@t.co'); perform api.miembro_roles_asignar(e2,'00000000-0000-0000-0000-0000000000b6','[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]'::jsonb);
  insert into res.mesas (empresa_id, codigo) values (e2,'X1'); insert into res.productos (empresa_id, nombre, precio, estacion) values (e2,'Café',10,'barra');
  perform t.como('dueno@t.co');
  insert into res.mesas (empresa_id, codigo, zona, sillas) values (e1,'M1','Salón',4) returning id into m1; insert into res.mesas (empresa_id, codigo) values (e1,'T1');
  insert into res.productos (empresa_id, nombre, precio, estacion) values (e1,'Churrasco',95,'cocina') returning id into pc;
  insert into res.productos (empresa_id, nombre, precio, estacion) values (e1,'Limonada',18,'barra') returning id into pb;
  insert into res.productos (empresa_id, nombre, precio, estacion) values (e1,'Agua',10,null) returning id into pa;
  perform t.como('mesero@t.co'); c1 := res.abrir_cuenta(e1, m1, 3, 'Luis'); c2 := res.abrir_cuenta(e1, null, 1, 'Luis', 'Para llevar');
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c1, pc, 2) returning id into l1;
  insert into res.lineas (empresa_id, cuenta_id, producto_id, cantidad) values (e1, c1, pb, 3), (e1, c1, pa, 1), (e1, c2, pc, 1);
  perform res.enviar(c1);
  insert into res.lineas (empresa_id, cuenta_id, producto_id) values (e1, c1, pb) returning id into n;   -- queda «nuevo»: cocina/barra no la ven
  insert into res.lineas (empresa_id, cuenta_id, producto_id) values (e1, c1, pa) returning id into n; delete from res.lineas where id = n;
  select id into kc from res.comandas where cuenta_id = c1 and estacion = 'cocina'; select id into kb from res.comandas where cuenta_id = c1 and estacion = 'barra';
  perform t.como('cocina@t.co'); perform res.comanda_estado(kc, 'lista'); update res.productos set agotado = true where id = pc;
  perform t.como('barra@t.co'); perform res.comanda_estado(kb, 'preparando');
end $$;
SQL
ok "escenario real: carta, mesas, cuentas, comandas a cocina y barra, plato sin enviar, plato borrado, agotado, otro restaurante"
Q -At > $D/inv.txt 2>&1 <<'SQL' || { cat $D/inv.txt | head; fallo "comprobación por persona"; }
create temp table todo as
  select 'productos' tb, id, empresa_id, null::text est, null::text edo from res.productos union all select 'mesas', id, empresa_id, null, null from res.mesas
  union all select 'cuentas', id, empresa_id, null, null from res.cuentas union all select 'lineas', id, empresa_id, estacion, estado from res.lineas
  union all select 'comandas', id, empresa_id, estacion, estado from res.comandas;
grant select on todo to authenticated;
create temp table dif (persona text, tb text, id bigint, ve boolean, avisa boolean); grant insert on dif to authenticated;
create temp table men (persona text, topico text, puede boolean, lee bigint); grant insert on men to authenticated;
create temp table tops as select topic, count(*) n from realtime.messages group by topic; grant select on tops to authenticated;
do $$ declare u text; v boolean; a boolean; r record; tp text; n bigint; begin
  foreach u in array array['dueno@t.co','mesero@t.co','cocina@t.co','barra@t.co','caja@t.co','lector@t.co','otro@t.co'] loop
    perform t.como(u);
    for r in select * from todo loop
      execute format('select exists (select 1 from res.%I where id = %s)', r.tb, r.id) into v;
      select coalesce(bool_or(res.rt_puede(x)), false) into a from unnest(res.rt_topicos(r.tb, r.empresa_id, r.est, r.edo)) x;
      insert into dif values (u, r.tb, r.id, v, a);
    end loop;
    for tp in select topic from tops loop
      perform set_config('realtime.topic', tp, true);
      select count(*) into n from realtime.messages where topic = tp;
      insert into men values (u, tp, res.rt_puede(tp), n);
    end loop;
    perform set_config('realtime.topic', '', true);
  end loop;
end $$;
reset role;
select 'filas=' || count(*) || ' distintas=' || count(*) filter (where ve <> avisa) || ' ven=' || count(*) filter (where ve) from dif;
select 'DIF ' || persona || ' ' || tb || ' ' || id || ' ve=' || ve || ' avisa=' || avisa from dif where ve <> avisa limit 10;
select 'canal: ' || count(*) || ' combinaciones; mal=' || count(*) filter (where (puede and lee <> (select n from tops where topic = topico)) or (not puede and lee > 0)) from men;
select 'borrado_solo_id=' || bool_and(payload -> 'r' = jsonb_build_object('id', (payload -> 'r' ->> 'id')::bigint)) from realtime.messages where payload ->> 'e' = 'DELETE';
select 'mensajes=' || count(*) || ' topicos=' || count(distinct topic) from realtime.messages;
SQL
grep -q "distintas=0" $D/inv.txt || { cat $D/inv.txt; fallo "Restaurantes: algún aviso no coincide con lo que la persona puede leer"; }
ok "Restaurantes: $(grep -o 'filas=[0-9]*' $D/inv.txt | cut -d= -f2) casos persona×fila ($(grep -o 'ven=[0-9]*' $D/inv.txt | cut -d= -f2) visibles), el aviso llega exactamente a quien la regla deja leer la fila (7 personas, 2 restaurantes)"
grep -q "mal=0" $D/inv.txt || { cat $D/inv.txt; fallo "Restaurantes: la regla del canal deja leer mensajes a quien no debe"; }
ok "Restaurantes: regla del canal sobre realtime.messages ($(grep -o 'canal: [0-9]* combinaciones' $D/inv.txt | grep -o '[0-9]*') combinaciones persona×canal, $(grep -o 'topicos=[0-9]*' $D/inv.txt | cut -d= -f2) canales)"
grep -q "borrado_solo_id=t" $D/inv.txt && ok "al borrar, el aviso lleva solo el id" || { cat $D/inv.txt; fallo "un borrado lleva más que el id"; }
sed "s/when 'barra' then res.puede(e, 'barra.operar')/when 'barra' then res.puede(e, 'barra.operar') or res.puede(e, 'cocina.operar')/" supabase/auto/consumo_c4a_broadcast_restaurantes.sql > $D/mala.sql
grep -q "or res.puede(e, 'cocina.operar')$" $D/mala.sql || fallo "no se pudo preparar el sabotaje"
Q -f $D/mala.sql >/dev/null 2>&1
Q -At -f /dev/stdin > $D/inv2.txt 2>&1 <<'SQL2' || true
create temp table todas as select id, empresa_id, estacion, estado from res.comandas; grant select on todas to authenticated;
do $$ declare a boolean; v boolean; k int := 0; r record; begin
  perform t.como('cocina@t.co');
  for r in select * from todas loop
    select coalesce(bool_or(res.rt_puede(x)), false) into a from unnest(res.rt_topicos('comandas', r.empresa_id, r.estacion, r.estado)) x;
    select exists (select 1 from res.comandas where id = r.id) into v; if a <> v then k := k + 1; end if;
  end loop; raise notice 'SABOTAJE_DIF=%', k; end $$;
SQL2
grep -q "SABOTAJE_DIF=[1-9]" $D/inv2.txt && ok "si la regla de un canal se abre de más (cocina recibiría las comandas de barra), la comprobación lo detecta" || { cat $D/inv2.txt; fallo "el sabotaje no se detectó"; }
Q -f $C/C4_reversion.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "reversión en Restaurantes"; }
[ "$(Q -At -c "select count(*) from pg_trigger where tgname = 'rt_avisar'")" = 0 ] && [ "$(Q -At -c "select count(*) from pg_policies where schemaname = 'realtime'")" = 0 ] && [ -z "$(Q -At -c "select to_regprocedure('res.rt_puede(text)')")" ] && ok "reversión en Restaurantes: sin disparadores, reglas ni funciones" || fallo "reversión incompleta en Restaurantes"
# ---------- Planes de Acción ----------
P() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d p -v ON_ERROR_STOP=1 -q -X "$@"; }
R=pruebas/egress/rls_real
sed '/^create role anon nologin; create role authenticated nologin;$/d' $R/01_esquema_y_ayudantes.sql | P; P -f $R/02_politicas_reales_pa_docs.sql; P -f $R/03_datos.sql >/dev/null 2>&1
P -f $S >/dev/null
P -f supabase/auto/consumo_c4b_broadcast_planes.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -5; fallo "C4b no carga"; }
P -f supabase/auto/consumo_c4b_broadcast_planes.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -5; fallo "C4b no es idempotente"; }; ok "C4b carga y es idempotente"
P -At > $D/pa.txt 2>&1 <<'SQL' || { head $D/pa.txt; fallo "comprobación de Planes"; }
-- cambios reales: actualizar cada plan y aviso (sin cambiar nada) genera los avisos
update public.pa_docs set updated_at = updated_at;
create temp table todo as select col, id, data from public.pa_docs; grant select on todo to authenticated;
create temp table dif (perfil uuid, rol text, col text, id text, ve boolean, avisa boolean); grant insert on dif to authenticated;
do $$ declare p record; r record; v boolean; a boolean; begin
  for p in select auth_id, role from public.pa_profiles where auth_id is not null loop
    perform set_config('request.jwt.claim.sub', p.auth_id::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', p.auth_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    for r in select * from todo loop
      select exists (select 1 from public.pa_docs d where d.col = r.col and d.id = r.id) into v;
      select coalesce(bool_or(public.pa_rt_puede(x)), false) into a from unnest(public.pa_rt_topicos(r.col, r.data)) x;
      insert into dif values (p.auth_id, p.role, r.col, r.id, v, a);
    end loop;
    execute 'reset role';
  end loop;
end $$;
select 'casos=' || count(*) || ' perfiles=' || count(distinct perfil) || ' ve_sin_aviso=' || count(*) filter (where ve and not avisa) || ' aviso_sin_ver=' || count(*) filter (where avisa and not ve) from dif;
select 'FALTA ' || rol || ' ' || col || ' ' || id from dif where ve and not avisa limit 10;
select 'sin_datos=' || bool_and(not (payload -> 'r' ? 'data')) || ' mensajes=' || count(*) from realtime.messages;
SQL
grep -q "ve_sin_aviso=0 " $D/pa.txt || { cat $D/pa.txt; fallo "Planes: alguien no recibiría el aviso de algo que sí puede ver"; }
ok "Planes: $(grep -o 'casos=[0-9]*' $D/pa.txt | cut -d= -f2) casos perfil×documento con $(grep -o 'perfiles=[0-9]*' $D/pa.txt | cut -d= -f2) perfiles: todo lo que cada uno puede ver le avisa ($(grep -o 'aviso_sin_ver=[0-9]*' $D/pa.txt | cut -d= -f2) avisos de documentos que no ve, sin datos)"
grep -q "sin_datos=t" $D/pa.txt && ok "los avisos de Planes no llevan el contenido del documento" || { cat $D/pa.txt; fallo "un aviso de Planes lleva datos"; }
P -f $C/C4_reversion.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "reversión en Planes"; }
[ "$(P -At -c "select count(*) from pg_trigger where tgname = 'rt_avisar'")" = 0 ] && [ "$(P -At -c "select count(*) from pg_policies where schemaname = 'realtime'")" = 0 ] && ok "reversión en Planes completa" || fallo "reversión incompleta en Planes"
echo "PRUEBAS C4 OK"
