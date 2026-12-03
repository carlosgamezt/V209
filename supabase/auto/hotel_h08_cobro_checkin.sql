-- NEXA HOTEL · H08 (cobro en el check-in: Efectivo, Tarjeta, Transferencia, Depósito bancario y pago mixto; boleta, fecha del pago y verificación). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega columnas a hot.movimientos (los recibos existentes no cambian), amplía los métodos y agrega hot.registrar_cobro y hot.checkin_con_cobro (SECURITY INVOKER). No crea ni cambia políticas RLS; no toca public ni FEL.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H08_reversion.sql (respalda y conserva los datos).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q);
insert into _g select 'politicas_hot', (select md5(string_agg(tablename || ':' || policyname || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'hot');
insert into _g select 'movimientos', (select count(*)::text || ':' || coalesce(sum(monto), 0)::text from hot.movimientos);
do $g$ begin
  if to_regclass('hot.movimientos') is null or to_regprocedure('hot.cuenta(bigint)') is null or to_regprocedure('hot.hacer_checkin(bigint,bigint)') is null then raise exception 'Detenido: falta Hotel H03/H04'; end if;
end $g$;
-- ====== H08_cobro_checkin ======
-- NEXA HOTEL · H08 · cobro en el check-in: Efectivo, Tarjeta, Transferencia, Depósito bancario y pago mixto (varias líneas de un mismo cobro).
-- Transferencias y depósitos exigen número de boleta y fecha del pago, y registran si ya se verificó en el banco (quién y cuándo).
-- Aditiva e idempotente sobre H04/H05: agrega columnas a hot.movimientos (los recibos anteriores quedan igual), amplía los métodos y agrega
-- hot.registrar_cobro y hot.checkin_con_cobro (SECURITY INVOKER: todo pasa por las políticas RLS y permisos existentes; no se crean ni cambian políticas).
-- Verificar un pago después del cobro usa la política de actualización existente (caja.anular). La factura FEL NO vive aquí (hilo FEL, H09: hot.fel_documentos).
-- Sin pagos reales: son registros internos. Reversión: hotel/migraciones/H08_reversion.sql (respalda y conserva los datos).

alter table hot.movimientos
  add column if not exists boleta text check (boleta is null or length(boleta) between 1 and 40),
  add column if not exists fecha_pago date,
  add column if not exists verificado boolean,
  add column if not exists verificado_por uuid,
  add column if not exists verificado_en timestamptz,
  add column if not exists cobro_grupo uuid;
comment on column hot.movimientos.boleta is 'Número de boleta o de transferencia (obligatorio en Transferencia y Depósito bancario; autorización opcional en Tarjeta)';
comment on column hot.movimientos.verificado is 'null = el método no requiere verificación; false = pendiente de verificar en el banco; true = verificado';
comment on column hot.movimientos.cobro_grupo is 'Líneas de un mismo cobro (pago mixto)';
create index if not exists movimientos_por_verificar_idx on hot.movimientos (hotel_id) where verificado = false and not anulado;
create index if not exists movimientos_grupo_idx on hot.movimientos (cobro_grupo) where cobro_grupo is not null;
do $$ begin
  alter table hot.movimientos drop constraint if exists movimientos_metodo_check;
  alter table hot.movimientos add constraint movimientos_metodo_check check (metodo in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito bancario', 'Depósito'));
  alter table hot.eventos drop constraint if exists eventos_tipo_check;
  alter table hot.eventos add constraint eventos_tipo_check check (tipo in ('checkin', 'checkout', 'traslado', 'consumo', 'consumo_anulado', 'caja_abierta', 'caja_cerrada', 'movimiento', 'movimiento_anulado', 'pago_verificado'));
end $$;

-- movimientos (reemplaza la versión de H04): mismas reglas + boleta, fecha y verificación; un pago verificado no se desmarca
create or replace function hot.validar_movimiento() returns trigger language plpgsql set search_path = '' as $$
declare r hot.reservas; cu record; abierta bigint;
begin
  if tg_op = 'UPDATE' then
    if old.anulado then raise exception 'HOTEL_HISTORIAL: un recibo anulado no se modifica' using errcode = '23514'; end if;
    if new.monto is distinct from old.monto or new.tipo is distinct from old.tipo or new.metodo is distinct from old.metodo or new.reserva_id is distinct from old.reserva_id or new.caja_id is distinct from old.caja_id or new.recibo is distinct from old.recibo or new.creado_por is distinct from old.creado_por
       or new.boleta is distinct from old.boleta or new.fecha_pago is distinct from old.fecha_pago or new.cobro_grupo is distinct from old.cobro_grupo then
      raise exception 'HOTEL_HISTORIAL: un recibo no se edita; se anula con motivo' using errcode = '23514';
    end if;
    if new.verificado is distinct from old.verificado then
      if old.verificado is null then raise exception 'HOTEL_VERIFICAR: este método de pago no requiere verificación' using errcode = '23514'; end if;
      if old.verificado then raise exception 'HOTEL_VERIFICAR: un pago verificado no se desmarca; si hubo un error, anula el recibo' using errcode = '23514'; end if;
      if new.anulado then raise exception 'HOTEL_VERIFICAR: no se verifica y anula a la vez' using errcode = '23514'; end if;
      if not core_rls.puede(old.empresa_id, 'hotel', 'caja.anular') then raise exception 'HOTEL_SIN_PERMISO: verificar pagos requiere caja.anular' using errcode = '42501'; end if;
      new.verificado_por := auth.uid(); new.verificado_en := now();
      return new;
    end if;
    new.verificado_por := old.verificado_por; new.verificado_en := old.verificado_en;
    if not core_rls.puede(old.empresa_id, 'hotel', 'caja.anular') then raise exception 'HOTEL_SIN_PERMISO: anular recibos requiere caja.anular' using errcode = '42501'; end if;
    if new.anulado and length(btrim(coalesce(new.motivo_anulacion, ''))) = 0 then raise exception 'HOTEL_MOTIVO: anular un recibo requiere motivo' using errcode = '23514'; end if;
    if old.caja_id is not null and exists (select 1 from hot.cajas where id = old.caja_id and cerrada_en is not null) then raise exception 'HOTEL_CAJA_CERRADA: el turno de ese recibo ya se cerró; no se puede anular' using errcode = '23514'; end if;
    return new;
  end if;
  if not core_rls.puede(new.empresa_id, 'hotel', 'caja.cobrar') then raise exception 'HOTEL_SIN_PERMISO: registrar cobros requiere caja.cobrar' using errcode = '42501'; end if;
  new.creado_por := auth.uid(); new.anulado := false; new.motivo_anulacion := null; new.recibo := 'REC-' || lpad(new.id::text, 6, '0');
  select id into abierta from hot.cajas where hotel_id = new.hotel_id and empresa_id = new.empresa_id and cerrada_en is null;
  if new.tipo = 'aplica_deposito' then new.metodo := 'Depósito'; new.caja_id := abierta;
  else
    if abierta is null then raise exception 'HOTEL_CAJA_CERRADA: abre la caja del hotel para registrar el movimiento' using errcode = '23514'; end if;
    new.caja_id := abierta;
    if new.metodo = 'Depósito' then raise exception 'HOTEL_METODO: método no válido' using errcode = '23514'; end if;
  end if;
  -- boleta, fecha del pago y verificación
  new.boleta := nullif(btrim(coalesce(new.boleta, '')), '');
  if new.metodo in ('Transferencia', 'Depósito bancario') and new.tipo not in ('devolucion', 'devolucion_deposito') then
    if new.boleta is null then raise exception 'HOTEL_BOLETA: escribe el número de boleta o de transferencia' using errcode = '23514'; end if;
    if new.fecha_pago is null then raise exception 'HOTEL_FECHA_PAGO: indica la fecha en que se hizo el pago' using errcode = '23514'; end if;
    if new.fecha_pago > current_date then raise exception 'HOTEL_FECHA_PAGO: la fecha del pago no puede ser futura' using errcode = '23514'; end if;
    if new.fecha_pago < current_date - 366 then raise exception 'HOTEL_FECHA_PAGO: la fecha del pago tiene más de un año' using errcode = '23514'; end if;
    new.verificado := coalesce(new.verificado, false);
  else
    if new.metodo <> 'Tarjeta' or new.tipo in ('devolucion', 'devolucion_deposito') then new.boleta := null; end if;
    new.fecha_pago := null; new.verificado := null;
  end if;
  if new.verificado then new.verificado_por := auth.uid(); new.verificado_en := now(); else new.verificado_por := null; new.verificado_en := null; end if;
  if new.reserva_id is null then raise exception 'HOTEL_RESERVA: el movimiento debe ser de una reserva' using errcode = '23514'; end if;
  select * into r from hot.reservas where id = new.reserva_id and empresa_id = new.empresa_id;
  if r.id is null or r.hotel_id <> new.hotel_id then raise exception 'HOTEL_JERARQUIA: la reserva no es de este hotel' using errcode = '23514'; end if;
  if new.cobro_grupo is not null and exists (select 1 from hot.movimientos m where m.cobro_grupo = new.cobro_grupo and m.reserva_id <> new.reserva_id) then raise exception 'HOTEL_COBRO: las líneas de un cobro son de la misma reserva' using errcode = '23514'; end if;
  select * into cu from hot.cuenta(r.id);
  if new.tipo = 'anticipo' and r.estado not in ('tentativa', 'confirmada') then raise exception 'HOTEL_ESTADO: el anticipo es para reservas que aún no llegan' using errcode = '23514'; end if;
  if new.tipo in ('pago', 'deposito', 'aplica_deposito', 'devolucion_deposito') and r.estado <> 'en_casa' then raise exception 'HOTEL_ESTADO: pagos y depósitos son de estadías en casa' using errcode = '23514'; end if;
  if new.tipo in ('anticipo', 'pago') and new.monto > cu.saldo then raise exception 'HOTEL_MONTO: el monto supera el saldo (%)', cu.saldo using errcode = '23514'; end if;
  if new.tipo = 'aplica_deposito' and (new.monto > cu.deposito_disponible or new.monto > cu.saldo) then raise exception 'HOTEL_MONTO: solo se aplica hasta el depósito disponible y el saldo' using errcode = '23514'; end if;
  if new.tipo = 'devolucion_deposito' and new.monto > cu.deposito_disponible then raise exception 'HOTEL_MONTO: solo se devuelve el depósito disponible (%)', cu.deposito_disponible using errcode = '23514'; end if;
  if new.tipo = 'devolucion' and (r.estado not in ('cancelada', 'no_show') or new.monto > cu.pagado) then raise exception 'HOTEL_MONTO: la devolución es de una reserva cancelada y hasta lo pagado' using errcode = '23514'; end if;
  return new;
end $$;

-- bitácora (reemplaza la versión de H04): agrega boleta y verificación
create or replace function hot.evento_caja() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'cajas' then
    if tg_op = 'INSERT' then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_abierta', jsonb_build_object('caja', new.id, 'hotel', new.hotel_id, 'fondo', new.fondo));
    elsif new.cerrada_en is not null and old.cerrada_en is null then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_cerrada', jsonb_build_object('caja', new.id, 'esperado', new.esperado, 'contado', new.contado, 'diferencia', new.diferencia)); end if;
  elsif tg_op = 'INSERT' then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento', jsonb_strip_nulls(jsonb_build_object('recibo', new.recibo, 'tipo', new.tipo, 'metodo', new.metodo, 'monto', new.monto, 'boleta', new.boleta, 'fecha_pago', new.fecha_pago, 'verificado', new.verificado, 'grupo', new.cobro_grupo)));
  elsif new.anulado and not old.anulado then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento_anulado', jsonb_build_object('recibo', new.recibo, 'monto', new.monto, 'motivo', new.motivo_anulacion));
  elsif new.verificado and not coalesce(old.verificado, false) then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'pago_verificado', jsonb_build_object('recibo', new.recibo, 'boleta', new.boleta, 'monto', new.monto)); end if;
  return null;
end $$;

-- un cobro de una o varias líneas (pago mixto) en una sola transacción; el depósito de garantía opcional va aparte del cobro.
-- p_lineas: [{"metodo","monto","boleta","fecha_pago","verificado"}]; p_deposito: {"metodo","monto","boleta","fecha_pago","verificado"} o null.
create or replace function hot.registrar_cobro(p_reserva bigint, p_lineas jsonb default '[]'::jsonb, p_deposito jsonb default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas; l jsonb; g uuid; recs jsonb := '[]'::jsonb; rec text; n int;
begin
  select * into r from hot.reservas where id = p_reserva;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  p_lineas := coalesce(p_lineas, '[]'::jsonb);
  if jsonb_typeof(p_lineas) <> 'array' or (p_deposito is not null and jsonb_typeof(p_deposito) not in ('object', 'null')) then raise exception 'HOTEL_COBRO: formato de cobro no válido' using errcode = '22023'; end if;
  if jsonb_typeof(p_deposito) = 'null' then p_deposito := null; end if;
  n := jsonb_array_length(p_lineas);
  if n > 8 then raise exception 'HOTEL_COBRO: un cobro admite hasta 8 formas de pago' using errcode = '23514'; end if;
  if n > 0 then g := gen_random_uuid(); end if;
  for l in select value from jsonb_array_elements(p_lineas) loop
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, metodo, monto, boleta, fecha_pago, verificado, cobro_grupo)
      values (r.empresa_id, r.hotel_id, r.id, case when r.estado = 'en_casa' then 'pago' else 'anticipo' end, coalesce(l ->> 'metodo', 'Efectivo'), (l ->> 'monto')::numeric,
              l ->> 'boleta', nullif(l ->> 'fecha_pago', '')::date, coalesce((l ->> 'verificado')::boolean, false), g)
      returning recibo into rec;
    recs := recs || to_jsonb(rec);
  end loop;
  if p_deposito is not null and coalesce((p_deposito ->> 'monto')::numeric, 0) > 0 then
    insert into hot.movimientos (empresa_id, hotel_id, reserva_id, tipo, metodo, monto, boleta, fecha_pago, verificado)
      values (r.empresa_id, r.hotel_id, r.id, 'deposito', coalesce(p_deposito ->> 'metodo', 'Efectivo'), (p_deposito ->> 'monto')::numeric,
              p_deposito ->> 'boleta', nullif(p_deposito ->> 'fecha_pago', '')::date, coalesce((p_deposito ->> 'verificado')::boolean, false))
      returning recibo into rec;
    recs := recs || to_jsonb(rec);
  end if;
  return jsonb_build_object('grupo', g, 'recibos', recs, 'saldo', (select saldo from hot.cuenta(r.id)));
end $$;

-- check-in con cobro: si el cobro falla (caja cerrada, boleta faltante, monto mayor al saldo, sin caja.cobrar) no queda hecho el check-in
create or replace function hot.checkin_con_cobro(p_reserva bigint, p_habitacion bigint default null, p_lineas jsonb default '[]'::jsonb, p_deposito jsonb default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
begin
  perform hot.hacer_checkin(p_reserva, p_habitacion);
  return hot.registrar_cobro(p_reserva, p_lineas, p_deposito);
end $$;

revoke all on function hot.registrar_cobro(bigint, jsonb, jsonb), hot.checkin_con_cobro(bigint, bigint, jsonb, jsonb) from public, anon;
grant execute on function hot.registrar_cobro(bigint, jsonb, jsonb), hot.checkin_con_cobro(bigint, bigint, jsonb, jsonb) to authenticated;
grant update (verificado) on hot.movimientos to authenticated;
create temp table _core_v on commit drop as
with
 esq as (select nspname, oid from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls')),
 fn as (select p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig from pg_proc p join esq n on n.oid = p.pronamespace where p.prokind = 'f'),
 rel as (select c.oid, c.relname, n.nspname, c.relkind, c.relrowsecurity, c.relacl from pg_class c join esq n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'S', 'f', 'p')),
 anon_o as (select oid from pg_roles where rolname = 'anon'), auth_o as (select oid from pg_roles where rolname = 'authenticated'),
 m as (select
   (select count(*) from esq) as esquemas,
   (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p') and not relrowsecurity) as malos_tablas_sin_rls,
   (select count(*) from rel r, lateral aclexplode(r.relacl) a where a.grantee in (0, (select oid from anon_o), (select oid from auth_o))) as malos_tablas_con_permisos_para_anon_authenticated_o_publico,
   (select count(*) from rel where nspname = 'api') as malos_objetos_de_datos_en_api,
   (select count(*) from fn where not prosecdef or proconfig is null or not exists (select 1 from unnest(proconfig) c where c like 'search_path=%')) as malos_funciones_sin_definer_o_search_path,
   (select count(*) from fn where has_function_privilege('anon', oid, 'execute')) as malos_funciones_ejecutables_por_anon_o_publico,
   (select count(*) from fn where nspname in ('core', 'core_sys') and has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_internas_ejecutables_por_authenticated,
   (select count(*) from fn where nspname in ('api', 'core_rls') and not has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_api_no_ejecutables_por_authenticated,
   (select count(*) from fn where nspname <> 'core_sys' and has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_ejecutables_por_modulos_fuera_de_core_sys,
   (select count(*) from fn where nspname = 'core_sys' and not has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_core_sys_no_ejecutables_por_modulos,
   (select count(*) from esq where has_schema_privilege('anon', nspname, 'usage')) as malos_esquemas_con_uso_para_anon_o_publico,
   (select count(*) from esq where nspname in ('core', 'core_sys') and has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_internos_con_uso_para_authenticated,
   (select count(*) from esq where nspname in ('api', 'core_rls') and not has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_api_sin_uso_para_authenticated,
   (select count(*) from esq where nspname <> 'core_sys' and has_schema_privilege('core_worker', nspname, 'usage')) as malos_esquemas_con_uso_para_modulos,
   exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) as trigger_de_perfiles
 )
select jsonb_pretty(jsonb_build_object(
  'ok', (m.esquemas = 4 and m.trigger_de_perfiles and m.malos_tablas_sin_rls + m.malos_tablas_con_permisos_para_anon_authenticated_o_publico + m.malos_objetos_de_datos_en_api + m.malos_funciones_sin_definer_o_search_path + m.malos_funciones_ejecutables_por_anon_o_publico
          + m.malos_funciones_internas_ejecutables_por_authenticated + m.malos_funciones_api_no_ejecutables_por_authenticated + m.malos_funciones_ejecutables_por_modulos_fuera_de_core_sys + m.malos_funciones_core_sys_no_ejecutables_por_modulos
          + m.malos_esquemas_con_uso_para_anon_o_publico + m.malos_esquemas_internos_con_uso_para_authenticated + m.malos_esquemas_api_sin_uso_para_authenticated + m.malos_esquemas_con_uso_para_modulos = 0),
  'comprobaciones', to_jsonb(m),
  'funciones_por_esquema', (select jsonb_object_agg(nspname, n) from (select nspname, count(*) n from fn group by nspname) x),
  'tablas_core', (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p')),
  'huella_estructura_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q),
  'estado_de_datos_de_core', jsonb_build_object('empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias), 'empresa_modulos', (select count(*) from core.empresa_modulos), 'plataforma_admins', (select count(*) from core.plataforma_admins), 'integraciones', (select count(*) from core.integraciones), 'perfiles', (select count(*) from core.perfiles), 'modulos_en_catalogo', (select jsonb_agg(codigo order by codigo) from core.modulos))
)) as core_verificar_fase0 from m;
do $v$ begin
  if (select core_verificar_fase0::jsonb ->> 'ok' from _core_v) is distinct from 'true' then raise exception 'DESHECHO: la verificación de seguridad de CORE falló'; end if;
end $v$;
do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'politicas_hot') is distinct from (select md5(string_agg(tablename || ':' || policyname || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'hot') then raise exception 'DESHECHO: cambiaron políticas RLS de hot'; end if;
  if (select valor from _g where clave = 'movimientos') is distinct from (select count(*)::text || ':' || coalesce(sum(monto), 0)::text from hot.movimientos) then raise exception 'DESHECHO: cambiaron los recibos existentes'; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname not in ('huespedes_nombres', 'importar_hotel', 'es_creador');
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if not has_function_privilege('authenticated', 'hot.checkin_con_cobro(bigint,bigint,jsonb,jsonb)', 'execute') or not has_function_privilege('authenticated', 'hot.registrar_cobro(bigint,jsonb,jsonb)', 'execute') then raise exception 'DESHECHO: authenticated no puede ejecutar las funciones de cobro'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h08_cobro_checkin', 'funciones', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.proname in ('registrar_cobro', 'checkin_con_cobro')),
  'columnas', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'movimientos' and column_name in ('boleta', 'fecha_pago', 'verificado', 'verificado_por', 'verificado_en', 'cobro_grupo')),
  'recibos', (select count(*) from hot.movimientos),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (with
 esq as (select nspname, oid from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls')),
 fn as (select p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig from pg_proc p join esq n on n.oid = p.pronamespace where p.prokind = 'f'),
 rel as (select c.oid, c.relname, n.nspname, c.relkind, c.relrowsecurity, c.relacl from pg_class c join esq n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'S', 'f', 'p')),
 anon_o as (select oid from pg_roles where rolname = 'anon'), auth_o as (select oid from pg_roles where rolname = 'authenticated'),
 m as (select
   (select count(*) from esq) as esquemas,
   (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p') and not relrowsecurity) as malos_tablas_sin_rls,
   (select count(*) from rel r, lateral aclexplode(r.relacl) a where a.grantee in (0, (select oid from anon_o), (select oid from auth_o))) as malos_tablas_con_permisos_para_anon_authenticated_o_publico,
   (select count(*) from rel where nspname = 'api') as malos_objetos_de_datos_en_api,
   (select count(*) from fn where not prosecdef or proconfig is null or not exists (select 1 from unnest(proconfig) c where c like 'search_path=%')) as malos_funciones_sin_definer_o_search_path,
   (select count(*) from fn where has_function_privilege('anon', oid, 'execute')) as malos_funciones_ejecutables_por_anon_o_publico,
   (select count(*) from fn where nspname in ('core', 'core_sys') and has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_internas_ejecutables_por_authenticated,
   (select count(*) from fn where nspname in ('api', 'core_rls') and not has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_api_no_ejecutables_por_authenticated,
   (select count(*) from fn where nspname <> 'core_sys' and has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_ejecutables_por_modulos_fuera_de_core_sys,
   (select count(*) from fn where nspname = 'core_sys' and not has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_core_sys_no_ejecutables_por_modulos,
   (select count(*) from esq where has_schema_privilege('anon', nspname, 'usage')) as malos_esquemas_con_uso_para_anon_o_publico,
   (select count(*) from esq where nspname in ('core', 'core_sys') and has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_internos_con_uso_para_authenticated,
   (select count(*) from esq where nspname in ('api', 'core_rls') and not has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_api_sin_uso_para_authenticated,
   (select count(*) from esq where nspname <> 'core_sys' and has_schema_privilege('core_worker', nspname, 'usage')) as malos_esquemas_con_uso_para_modulos,
   exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) as trigger_de_perfiles
 )
select jsonb_pretty(jsonb_build_object(
  'ok', (m.esquemas = 4 and m.trigger_de_perfiles and m.malos_tablas_sin_rls + m.malos_tablas_con_permisos_para_anon_authenticated_o_publico + m.malos_objetos_de_datos_en_api + m.malos_funciones_sin_definer_o_search_path + m.malos_funciones_ejecutables_por_anon_o_publico
          + m.malos_funciones_internas_ejecutables_por_authenticated + m.malos_funciones_api_no_ejecutables_por_authenticated + m.malos_funciones_ejecutables_por_modulos_fuera_de_core_sys + m.malos_funciones_core_sys_no_ejecutables_por_modulos
          + m.malos_esquemas_con_uso_para_anon_o_publico + m.malos_esquemas_internos_con_uso_para_authenticated + m.malos_esquemas_api_sin_uso_para_authenticated + m.malos_esquemas_con_uso_para_modulos = 0),
  'comprobaciones', to_jsonb(m),
  'funciones_por_esquema', (select jsonb_object_agg(nspname, n) from (select nspname, count(*) n from fn group by nspname) x),
  'tablas_core', (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p')),
  'huella_estructura_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q),
  'estado_de_datos_de_core', jsonb_build_object('empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias), 'empresa_modulos', (select count(*) from core.empresa_modulos), 'plataforma_admins', (select count(*) from core.plataforma_admins), 'integraciones', (select count(*) from core.integraciones), 'perfiles', (select count(*) from core.perfiles), 'modulos_en_catalogo', (select jsonb_agg(codigo order by codigo) from core.modulos))
)) as core_verificar_fase0 from m) z)) as hotel_h08_cobro_checkin;
