#!/usr/bin/env bash
# NEXA · Herrería (R01 + R02): supabase/auto/herreria_r01.sql EXACTAMENTE como se publicará, como el rol «postgres» de Supabase sin superusuario, sobre la réplica de NEXA con CORE como en producción. Nunca toca producción.
# (políticas RLS reales de Planes de Acción) con CORE tal como está en producción (fase 0, admin maestro, panel maestro, privilegios mínimos, sin exposición automática).
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/her-auto-$$; PORT=$((60100 + RANDOM % 250)); R=pruebas/egress/rls_real; A=supabase/auto
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U pgboot >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
P() { "$PGBIN/psql" -h /tmp -p $PORT -U pgboot -v ON_ERROR_STOP=1 -q -X "$@"; }            # superusuario de arranque (solo prepara la réplica)
S() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -X "$@"; }          # «postgres» de Supabase: sin superusuario
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
P -d postgres -c "create role postgres login createrole; create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role authenticator nologin noinherit; create role supabase_auth_admin nologin; grant anon, authenticated, service_role to postgres with set true, inherit true"
P -d postgres -c "create database nexa owner postgres"
Q() { P -d nexa "$@"; }
sed 's/^create role anon nologin; create role authenticated nologin;$//' $R/01_esquema_y_ayudantes.sql | Q >/dev/null; Q -f $R/02_politicas_reales_pa_docs.sql >/dev/null; Q -f $R/03_datos.sql >/dev/null 2>&1; Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1
Q >/dev/null <<'SQL'
create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
insert into auth.users (id, email) select auth_id, user_id || '@planes.sistegua.test' from public.pa_profiles on conflict do nothing;
do $$ declare r record; begin
  for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S') loop execute format('alter table %s owner to postgres', r.t); end loop;
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' loop execute format('alter function %s owner to postgres', r.f); end loop;
end $$;
alter schema public owner to postgres; alter table auth.users owner to supabase_auth_admin; alter table auth.sessions owner to supabase_auth_admin; alter table auth.mfa_factors owner to supabase_auth_admin; alter schema auth owner to supabase_auth_admin;
grant all on auth.users, auth.sessions, auth.mfa_factors to postgres; grant usage on schema auth to postgres, anon, authenticated; grant usage on type auth.aal_level to postgres;
grant all on all tables in schema public to anon, authenticated, service_role; grant all on all sequences in schema public to anon, authenticated, service_role; grant execute on all functions in schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role; alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role; alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
SQL
# funciones de NEXA con permisos restringidos a propósito (como nexa_push_pendientes: solo service_role; nexa_foto_acceso: solo authenticated) y una ejecutable por todos
Q -c "create function public.zz_solo_servicio() returns int language sql as 'select 1'; revoke all on function public.zz_solo_servicio() from public, anon, authenticated; grant execute on function public.zz_solo_servicio() to service_role; create function public.zz_solo_auth() returns int language sql as 'select 2'; revoke all on function public.zz_solo_auth() from public, anon, service_role; grant execute on function public.zz_solo_auth() to authenticated; alter function public.zz_solo_servicio() owner to postgres; alter function public.zz_solo_auth() owner to postgres" >/dev/null
P -d postgres -c "grant create on database nexa to postgres" >/dev/null
ok "réplica de NEXA (políticas reales, 11 perfiles) con el rol «postgres» sin superusuario y los permisos por defecto de Supabase"
for f in core_fase0; do S -d nexa -f $A/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se instala $f"; }; done
AID=$(Q -At -c "select auth_id from public.pa_profiles where user_id = 'admin'")
Q -c "alter table public.pa_profiles add column login text; update public.pa_profiles set login = 'carlosgamez' where user_id = 'admin'" >/dev/null
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$AID/g" $A/core_admin_maestro.sql | S -d nexa -At >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "admin maestro"; }
for f in core_panel_maestro core_privilegios_minimos core_sin_exposicion_automatica; do S -d nexa -At -f $A/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se instala $f"; }; done
ok "CORE como en producción: fase 0, administrador maestro, panel maestro, privilegios mínimos y sin exposición automática"
# los demás SQL de CORE ya publicados (orden de llegada a main), para probar sobre el estado real
for f in core_roles_por_empresa core_invitaciones_propias core_invitacion_enlace core_accesos_con_clave core_limites_modulos core_control_facturacion; do S -d nexa -At -f $A/$f.sql >/dev/null 2>$D/err.txt || echo "aviso: $f no se instaló en la réplica ($(head -1 $D/err.txt | cut -c1-120))"; done
G=$A/herreria_r01.sql
S -d nexa -At -f $G >$D/g.txt 2>$D/err.txt || { head -8 $D/err.txt; fallo "no se instala herreria_r01"; }
grep -q '"funciones": 11' $D/g.txt && ok "herreria_r01 se instala (11 funciones, verificación de seguridad de CORE ok, public sin cambios)" || { cat $D/g.txt; fallo "resumen de herreria_r01"; }
S -d nexa -At -f $G >/dev/null 2>$D/err.txt && ok "herreria_r01: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia"; }
# personas: creador (admin), Damián (dueño), ayudante y otro usuario sin acceso
mapfile -t U < <(Q -At -c "select auth_id from public.pa_profiles where user_id <> 'admin' order by user_id limit 3")
DAM=${U[0]}; AYU=${U[1]}; OTRO=${U[2]}
Q -c "update auth.users set email = 'damian@planes.sistegua.com' where id = '$DAM'; update auth.users set email = 'ayudante@planes.sistegua.com' where id = '$AYU'" >/dev/null
como() { echo "begin; set local role authenticated; set local request.jwt.claim.sub = '$1'; $2; commit;"; }
J() { Q -At -c "$(como "$1" "$2")"; }
X() { Q -At -c "$(como "$1" "$2")" >/dev/null 2>$D/err.txt; }
X $DAM "select api.her_estado()" && fallo "sin acceso pudo leer" || { grep -q HER_SIN_ACCESO $D/err.txt && ok "Damián sin acceso todavía: HER_SIN_ACCESO"; }
X $DAM "select api.her_acceso_dar('damian', 'dueno')" && fallo "un no creador dio acceso" || ok "solo el creador da accesos"
J $AID "select api.her_acceso_dar('damian', 'dueno')" | grep -q t && ok "el creador da acceso a Damián (dueño) por usuario" || fallo "dar acceso"
J $AID "select api.her_acceso_dar('ayudante@planes.sistegua.com', 'ayudante')" | grep -q t && ok "el creador da acceso al ayudante por correo" || fallo "dar acceso ayudante"
X $AID "select api.her_acceso_dar('nadie', 'dueno')" && fallo "aceptó usuario inexistente" || { grep -q HER_USUARIO_NO_EXISTE $D/err.txt && ok "usuario inexistente: HER_USUARIO_NO_EXISTE"; }
[ "$(J $AID "select jsonb_array_length(api.her_accesos())")" = 2 ] && ok "el creador ve los 2 accesos" || fallo "lista de accesos"
[ "$(J $DAM "select api.her_estado()->>'rol'")" = dueno ] && ok "Damián entra como dueño" || fallo "rol dueño"
P1=$(J $DAM "select api.her_producto_guardar('{\"t\":\"B\",\"n\":\"Estante metálico 5 niveles\",\"al\":1.8,\"an\":0.9,\"fo\":0.4,\"ni\":5,\"col\":\"Negro\",\"p\":450}')")
P2=$(J $DAM "select api.her_producto_guardar('{\"t\":\"S\",\"n\":\"Entrega a domicilio\",\"p\":75}')")
[ -n "$P1" ] && [ -n "$P2" ] && ok "Damián crea un estante y un servicio" || fallo "productos"
[ "$(J $AYU "select api.her_existencia_sumar($P1, 3)")" = 3 ] && ok "el ayudante suma 3 estantes hechos («＋ Fabriqué»)" || fallo "existencia"
X $AYU "select api.her_producto_guardar('{\"t\":\"B\",\"n\":\"x\",\"p\":1}')" && fallo "el ayudante creó producto" || ok "el ayudante no cambia el catálogo"
[ "$(J $AYU "select api.her_estado()->'productos'->0 ? 'p'")" = f ] && ok "el ayudante no ve precios de productos" || fallo "precio visible al ayudante"
K=$(J $DAM "select api.her_cliente_guardar('{\"n\":\"Farmacia San Rafael\",\"tel\":\"5590 1122\",\"nit\":\"1122334-5\"}')") && ok "Damián crea un cliente con NIT" || fallo "cliente"
X $DAM "select api.her_cliente_guardar('{\"n\":\"x\",\"nit\":\"ABC\"}')" && fallo "aceptó NIT inválido" || ok "rechaza NIT inválido"
PE=$(J $DAM "select api.her_pedido_guardar('{\"cli\":$K,\"desc\":\"8 estantes\",\"it\":[{\"t\":\"B\",\"n\":\"Estante metálico 5 niveles\",\"c\":8,\"p\":1000,\"total\":1},{\"t\":\"S\",\"n\":\"Entrega a domicilio\",\"c\":1,\"p\":75}]}')")
[ "$(Q -At -c "select total||'/'||numero from her.pedidos where id = $PE")" = "8075.00/1" ] && ok "cotización P-0001: el total lo calcula el servidor (Q8,075.00)" || fallo "total pedido"
X $DAM "select api.her_pedido_guardar('{\"desc\":\"x\",\"it\":[{\"t\":\"B\",\"n\":\"x\",\"c\":-1,\"p\":5}]}')" && fallo "aceptó cantidad negativa" || ok "rechaza cantidades negativas"
[ "$(J $AYU "select jsonb_array_length(api.her_estado()->'pedidos')")" = 0 ] && ok "el ayudante no ve cotizaciones" || fallo "ayudante ve cotización"
X $DAM "select api.her_cobrar($PE, 100, 'Efectivo')" && fallo "cobró sin aprobar" || ok "no se cobra una cotización sin aprobarla"
[ "$(J $DAM "select api.her_cobrar($PE, 4000, 'Transferencia', true, '2026-12-15')->>'recibo'")" = 1 ] && ok "anticipo Q4,000 con recibo R-0001 y el pedido pasa a Aprobado" || fallo "anticipo"
[ "$(Q -At -c "select estado from her.pedidos where id = $PE")" = apr ] || fallo "estado apr"
X $DAM "select api.her_cobrar($PE, 5000, 'Efectivo')" && fallo "cobró más que el saldo" || ok "no cobra más que el saldo"
X $AYU "select api.her_pedido_estado($PE, 'fab')" && fallo "ayudante pasó a fabricación" || ok "el ayudante no aprueba ni manda a fabricar"
J $DAM "select api.her_pedido_estado($PE, 'fab')" >/dev/null && J $AYU "select api.her_pedido_estado($PE, 'lis')" >/dev/null && J $AYU "select api.her_pedido_estado($PE, 'ent')" >/dev/null && ok "Damián manda a fabricar; el ayudante marca listo y entregado" || fallo "estados"
[ "$(J $AYU "select (api.her_estado()->'pedidos'->0->'it'->0) ? 'p'")" = f ] && ok "el ayudante ve el pedido sin precios" || fallo "ayudante ve precios"
[ "$(J $AYU "select jsonb_array_length(api.her_estado()->'cobros')")" = 0 ] && ok "el ayudante no ve cobros" || fallo "ayudante ve cobros"
X $DAM "select api.her_fel('pedido', $PE, '11223345', 'FARMACIA', 'CDF0A574', '1211190200')" && fallo "facturó con saldo pendiente" || ok "no se anota factura con saldo pendiente"
J $DAM "select api.her_cobrar($PE, 4075, 'Efectivo')" >/dev/null && ok "saldo cobrado (R-0002)"
J $DAM "select api.her_fel('pedido', $PE, '1122334-5', 'FARMACIA SAN RAFAEL')" | grep -q t && ok "marcado como enviado a NEXA FEL" || fallo "fel pendiente"
J $DAM "select api.her_fel('pedido', $PE, '1122334-5', 'FARMACIA SAN RAFAEL', 'cdf0a574', '1211190200')" | grep -q t && ok "factura anotada (serie y número)" || fallo "anotar factura"
X $DAM "select api.her_fel('pedido', $PE, 'CF', '', 'CDF0A574', '1211190201')" && fallo "anotó dos facturas" || ok "una sola factura por pedido"
X $DAM "select api.her_venta('[{\"t\":\"B\",\"n\":\"Estante\",\"c\":5,\"p\":450,\"pid\":$P1}]', 'Efectivo', 'fel')" && fallo "vendió sin existencia" || { grep -q HER_SIN_EXISTENCIA $D/err.txt && ok "venta rápida sin existencia suficiente: no se hace nada"; }
V=$(J $DAM "select api.her_venta('[{\"t\":\"B\",\"n\":\"Estante metálico 5 niveles\",\"c\":2,\"p\":450,\"pid\":$P1},{\"t\":\"S\",\"n\":\"Entrega a domicilio\",\"c\":1,\"p\":75}]', 'Efectivo', 'fel')->>'id'")
[ "$(Q -At -c "select existencia from her.productos where id = $P1")" = 1 ] && ok "venta rápida descuenta 2 de la existencia (quedan 1)" || fallo "descuento existencia"
J $DAM "select api.her_fel('venta', $V, 'CF', 'CONSUMIDOR FINAL', 'CDF0A574', '1211190202')" | grep -q t && ok "factura de la venta anotada" || fallo "factura venta"
R3=$(J $DAM "select api.her_venta('[{\"t\":\"B\",\"n\":\"Estante\",\"c\":1,\"p\":450,\"pid\":$P1}]', 'Tarjeta', 'recibo')->>'recibo'"); [ "$R3" = 3 ] && ok "venta con recibo R-0003" || fallo "venta recibo ($R3)"
[ "$(Q -At -c "select sum(monto) from her.cobros")" = "9500.00" ] && ok "la caja suma todos los cobros (Q9,500.00)" || fallo "caja"
N=$(J $DAM "select jsonb_array_length(api.her_estado(now() - interval '1 hour')->'pedidos')"); [ "$N" = 1 ] && ok "lectura incremental" || fallo "incremental"
X $OTRO "select api.her_estado()" && fallo "otro usuario leyó" || ok "otro usuario de Nexa no tiene acceso"
X $DAM "select count(*) from her.pedidos" && fallo "lee tablas directo" || ok "nadie lee las tablas directo (esquema no expuesto)"
Q -At -c "begin; set local role anon; select api.her_estado(); commit;" >/dev/null 2>&1 && fallo "anon usa herrería" || ok "anon no puede usar las funciones"
J $AID "select api.her_acceso_dar('ayudante', 'ayudante', false)" >/dev/null; X $AYU "select api.her_estado()" && fallo "acceso desactivado sigue entrando" || ok "acceso desactivado: ya no entra"
[ "$(J $AID "select api.her_estado()->>'creador'")" = true ] && ok "el creador entra aunque no sea miembro" || fallo "creador"
# ---------- R02: historial de facturas leído de NEXA FEL (esquema fel simulado con las columnas reales de CORE) ----------
P -d nexa >/dev/null <<'SQL'
create schema fel;
create table fel.empresas (id uuid primary key default gen_random_uuid(), nombre_comercial text, nit text unique);
create table fel.documentos (id uuid primary key default gen_random_uuid(), empresa_id uuid not null references fel.empresas, tipo_dte text not null default 'FPEQ', estado_preparacion text not null default 'borrador',
  estado_fiscal text not null default 'ninguno', cliente_snapshot jsonb, total numeric, serie text, numero_fiscal text, autorizacion_sat text, certificacion_verificada_en timestamptz,
  anulado_en timestamptz, anulacion_motivo text, documento_origen_id uuid, creado_en timestamptz not null default now());
create table fel.documento_lineas (id uuid primary key default gen_random_uuid(), documento_id uuid not null, empresa_id uuid not null, orden int not null, descripcion text not null, cantidad numeric not null, precio_unitario numeric not null);
alter table fel.empresas enable row level security; alter table fel.documentos enable row level security; alter table fel.documento_lineas enable row level security;
alter schema fel owner to postgres; alter table fel.empresas owner to postgres; alter table fel.documentos owner to postgres; alter table fel.documento_lineas owner to postgres;
insert into fel.empresas (id, nombre_comercial, nit) values ('00000000-0000-4000-8000-000000000001', 'HERRERÍA LA BENDICION', '000117461059'), ('00000000-0000-4000-8000-000000000002', 'OTRA', '1234567');
insert into fel.documentos (id, empresa_id, estado_preparacion, estado_fiscal, total, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en) values
  ('00000000-0000-4000-9000-000000000001', '00000000-0000-4000-8000-000000000001', 'revisado', 'certificado', 1, 'CDF0A574', '1211190196', 'CDF0A574-4832-4E3C-A1B2-000000000001', '2026-12-08 22:42:00+00'),
  ('00000000-0000-4000-9000-000000000002', '00000000-0000-4000-8000-000000000001', 'revisado', 'certificado', 8075, 'CDF0A574', '1211190200', 'CDF0A574-4832-4E3C-A1B2-000000000002', '2026-12-10 16:00:00+00'),
  ('00000000-0000-4000-9000-000000000003', '00000000-0000-4000-8000-000000000001', 'revisado', 'anulado', 75, 'CDF0A574', '1211190300', 'CDF0A574-4832-4E3C-A1B2-000000000003', '2026-12-10 17:00:00+00'),
  ('00000000-0000-4000-9000-000000000004', '00000000-0000-4000-8000-000000000001', 'borrador', 'ninguno', 50, null, null, null, null),
  ('00000000-0000-4000-9000-000000000005', '00000000-0000-4000-8000-000000000002', 'revisado', 'certificado', 9, 'AAAA0000', '1', 'AAAA0000-0000-4000-8000-000000000009', '2026-12-10 18:00:00+00');
update fel.documentos set cliente_snapshot = '{"numero_identificacion":"1122334-5","nombre":"FARMACIA SAN RAFAEL"}', anulado_en = null where numero_fiscal = '1211190200';
update fel.documentos set anulado_en = '2026-12-10 18:30:00+00', anulacion_motivo = 'Error en el precio' where numero_fiscal = '1211190300';
insert into fel.documento_lineas (documento_id, empresa_id, orden, descripcion, cantidad, precio_unitario) values
  ('00000000-0000-4000-9000-000000000001', '00000000-0000-4000-8000-000000000001', 1, 'ESTANTE METÁLICO', 1, 1),
  ('00000000-0000-4000-9000-000000000002', '00000000-0000-4000-8000-000000000001', 1, 'Estante metálico 5 niveles', 8, 1000),
  ('00000000-0000-4000-9000-000000000002', '00000000-0000-4000-8000-000000000001', 2, 'Entrega a domicilio', 1, 75);
SQL
G2=$A/herreria_r02.sql
S -d nexa -At -f $G2 >$D/g2.txt 2>$D/err.txt || { head -8 $D/err.txt; fallo "no se instala herreria_r02"; }
grep -q '"funciones": 12' $D/g2.txt && grep -q '"empresa_fel_encontrada": 1' $D/g2.txt && grep -q '"documentos_certificados": 3' $D/g2.txt && ok "herreria_r02 se instala (12 funciones; enlaza la empresa de FEL por NIT aunque tenga ceros; 3 documentos certificados)" || { cat $D/g2.txt; fallo "resumen de herreria_r02"; }
S -d nexa -At -f $G2 >/dev/null 2>$D/err.txt && ok "herreria_r02: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia r02"; }
F=$(J $DAM "select api.her_facturas()")
[ "$(jq -r '.enlazada' <<<"$F")" = true ] && [ "$(jq '.facturas|length' <<<"$F")" = 3 ] && ok "Damián ve el historial de NEXA FEL: 3 documentos (sin borradores ni los de otra empresa)" || { echo "$F" | head -c 600; fallo "historial"; }
[ "$(jq -r '.facturas[-1].numero + "/" + .facturas[-1].nombre + "/" + .facturas[-1].nit + "/" + (.facturas[-1].lineas|length|tostring)' <<<"$F")" = "1211190196/CONSUMIDOR FINAL/CF/1" ] && ok "incluye la primera factura real emitida directo en NEXA FEL (CF, con su línea)" || { jq -c '.facturas[-1]' <<<"$F"; fallo "primera factura"; }
[ "$(jq -r '[.facturas[]|select(.numero=="1211190200")][0].pedido' <<<"$F")" = 1 ] && ok "la factura anotada en el pedido P-0001 queda enlazada al pedido" || fallo "enlace pedido"
[ "$(jq -r '[.facturas[]|select(.numero=="1211190300")][0] | .estado + "/" + .anulada + "/" + .motivo' <<<"$F")" = "anulado/2026-12-10/Error en el precio" ] && ok "la anulada sale como anulada, con fecha y motivo" || fallo "anulada"
[ "$(jq -r '.facturas[0].numero' <<<"$F")" = 1211190300 ] && ok "orden: la más reciente primero" || fallo "orden"
X $AYU "select api.her_facturas()" && fallo "el ayudante vio facturas" || ok "el ayudante no ve facturas (sin dinero)"
J $AID "select api.her_acceso_dar('ayudante', 'ayudante', true)" >/dev/null; X $AYU "select api.her_facturas()" && fallo "el ayudante activo vio facturas" || { grep -q HER_SOLO_DUENO $D/err.txt && ok "ayudante activo: HER_SOLO_DUENO"; }
X $OTRO "select api.her_facturas()" && fallo "otro usuario vio facturas" || ok "otro usuario de Nexa no ve facturas"
Q -At -c "begin; set local role anon; select api.her_facturas(); commit;" >/dev/null 2>&1 && fallo "anon lee facturas" || ok "anon no puede leer facturas"
[ "$(J $AID "select jsonb_array_length(api.her_facturas()->'facturas')")" = 3 ] && ok "el creador también ve el historial" || fallo "creador facturas"
Q -c "update her.negocios set fel_nit = null" >/dev/null; [ "$(J $DAM "select api.her_facturas()->>'motivo'")" = sin_nit ] && ok "sin NIT enlazado: lo dice (no inventa)" || fallo "sin nit"
S -d nexa -At -f $G2 >/dev/null 2>&1; [ "$(Q -At -c "select fel_nit from her.negocios")" = 117461059 ] && ok "reinstalar R02 vuelve a enlazar el NIT" || fallo "re-enlace"
S -d nexa -At -f herreria/R02_reversion.sql >/dev/null && X $DAM "select api.her_facturas()" && fallo "reversión r02" || ok "reversión de R02: quita la función, conserva los datos"
S -d nexa -At -f $G2 >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "reinstalar r02"; }
S -d nexa -At -f herreria/R01_reversion.sql >/dev/null && [ "$(Q -At -c "select count(*) from her.pedidos")" = 1 ] && ok "reversión: retira las funciones y conserva los datos" || fallo "reversión"
S -d nexa -At -f $G >/dev/null 2>$D/err.txt && ok "reinstalar después de la reversión" || { head -4 $D/err.txt; fallo "reinstalar"; }
echo "TODO OK"
