-- NEXA HOTEL · H24 (auditoría por casos: fecha del hotel en su zona, llegada tardía sin cobrar noches perdidas, consumos con la fecha del hotel, no se cancela a quien está en casa). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; reemplaza 3 funciones (SECURITY INVOKER) y agrega hot.hoy; no cambia datos, tablas ni políticas. No toca public ni FEL. Pedido de Carlos 2026-12-15.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H24_reversion.sql (conserva los datos).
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
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
insert into _g select 'hospedaje', (select coalesce(sum(total_hospedaje), 0)::text from hot.reservas);
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regclass('hot.politicas') is null or to_regclass('hot.consumos') is null or not exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'movimientos' and column_name = 'boleta') then raise exception 'Detenido: falta Hotel H05 o H08'; end if;
end $g$;
-- ====== H24_auditoria_casos ======
-- NEXA HOTEL · H24 · auditoría por casos (Carlos, 15-dic-2026).
-- 1) hot.hoy(hotel): la fecha de HOY en la zona del hotel (hot.politicas.zona, por omisión America/Guatemala). El servidor corre en UTC: desde las 18:00 de Guatemala
--    current_date ya era «mañana» (rechazaba el check-in de una estadía de 1 noche, dejaba hacer el de mañana y fechaba los consumos al día siguiente).
-- 2) hot.hacer_checkin usa hot.hoy y, si el huésped llega tarde, las noches que no durmió se anulan y no se cobran (precio proporcional; queda en la bitácora).
-- 3) hot.validar_consumo fecha el consumo con hot.hoy del hotel.
-- 4) hot.validar_reserva: a quien ya está en casa no se le cancela ni se marca no show (se cierra con check-out).
-- 5) hot.validar_movimiento: además de la devolución de una cancelada, se devuelve el sobrante de una estadía (si se va antes y se cobra solo lo usado).
-- Aditiva e idempotente; no cambia datos ni políticas. Funciones SECURITY INVOKER (respetan RLS). Reversión: hotel/migraciones/H24_reversion.sql.
create or replace function hot.hoy(p_hotel bigint) returns date language sql stable security invoker set search_path = '' as $$
  select (now() at time zone coalesce((select p.zona from hot.politicas p where p.hotel_id = p_hotel), 'America/Guatemala'))::date
$$;
revoke all on function hot.hoy(bigint) from public, anon;
grant execute on function hot.hoy(bigint) to authenticated;

create or replace function hot.hacer_checkin(p_reserva bigint, p_habitacion bigint default null) returns void language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas; nueva bigint; est text; hoy date; n_tot int; n_perd int;
begin
  select * into r from hot.reservas where id = p_reserva for update;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  if not core_rls.puede(r.empresa_id, 'hotel', 'checkin.operar') then raise exception 'HOTEL_SIN_PERMISO: el check-in requiere checkin.operar' using errcode = '42501'; end if;
  hoy := hot.hoy(r.hotel_id);
  if r.estado not in ('tentativa', 'confirmada') then raise exception 'HOTEL_ESTADO: la reserva está %', r.estado using errcode = '23514'; end if;
  if r.primera_noche > hoy then raise exception 'HOTEL_FECHA: la llegada es el %; no se puede hacer el check-in antes', to_char(r.primera_noche, 'DD/MM/YYYY') using errcode = '23514'; end if;
  if r.ultima_noche < hoy then raise exception 'HOTEL_FECHA: la reserva ya terminó; márcala como no presentada' using errcode = '23514'; end if;
  nueva := coalesce(p_habitacion, r.habitacion_id);
  select estado into est from hot.habitaciones where id = nueva and empresa_id = r.empresa_id;
  if est is distinct from 'disponible' then raise exception 'HOTEL_HABITACION_NO_LISTA: la habitación no está lista (%); asigna otra', coalesce(est, 'no existe') using errcode = '23514'; end if;
  -- llegada tardía (decisión de Carlos 15-dic-2026): recepción confirma la llegada; las noches que no durmió se anulan y no se cobran (precio proporcional)
  n_perd := greatest(hoy - r.primera_noche, 0); n_tot := r.ultima_noche - r.primera_noche + 1;
  if n_perd > 0 and core_rls.puede(r.empresa_id, 'hotel', 'reservas.gestionar') then
    update hot.reservas set primera_noche = hoy, total_hospedaje = round(r.total_hospedaje * (n_tot - n_perd) / n_tot, 2) where id = p_reserva;
  end if;
  update hot.reservas set habitacion_id = nueva, estado = 'en_casa', checkin_en = now() where id = p_reserva;
  update hot.habitaciones set estado = 'ocupada' where id = nueva;
  insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (r.empresa_id, r.id, 'checkin', jsonb_build_object('habitacion', nueva, 'asignada', r.habitacion_id) || case when n_perd > 0 and core_rls.puede(r.empresa_id, 'hotel', 'reservas.gestionar') then jsonb_build_object('noches_anuladas', n_perd, 'llegada_reservada', r.primera_noche, 'total_antes', r.total_hospedaje) else '{}'::jsonb end);
end $$;

create or replace function hot.validar_consumo() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.creado_por := auth.uid(); new.anulado := false; new.motivo_anulacion := null;
    if new.fecha is null or new.fecha = current_date then new.fecha := hot.hoy((select r.hotel_id from hot.reservas r where r.id = new.reserva_id and r.empresa_id = new.empresa_id)); end if;
    if not exists (select 1 from hot.reservas r where r.id = new.reserva_id and r.empresa_id = new.empresa_id and r.estado = 'en_casa') then
      raise exception 'HOTEL_ESTADIA: solo se cargan consumos a una estadía en casa' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.anulado then raise exception 'HOTEL_HISTORIAL: un consumo anulado no se modifica' using errcode = '23514'; end if;
  if new.concepto is distinct from old.concepto or new.monto is distinct from old.monto or new.fecha is distinct from old.fecha or new.reserva_id is distinct from old.reserva_id or new.creado_por is distinct from old.creado_por then
    raise exception 'HOTEL_HISTORIAL: un consumo no se edita; se anula con motivo y se carga de nuevo' using errcode = '23514';
  end if;
  if new.anulado and length(btrim(coalesce(new.motivo_anulacion, ''))) = 0 then raise exception 'HOTEL_MOTIVO: anular un consumo requiere motivo' using errcode = '23514'; end if;
  return new;
end $$;

create or replace function hot.validar_reserva() returns trigger language plpgsql set search_path = '' as $$
declare h record; cap int;
begin
  if tg_op = 'INSERT' then new.codigo := coalesce(nullif(btrim(new.codigo), ''), 'R-' || lpad(new.id::text, 5, '0')); new.creado_por := auth.uid(); end if;
  if tg_op = 'INSERT' or new.habitacion_id is distinct from old.habitacion_id or new.adultos is distinct from old.adultos or new.ninos is distinct from old.ninos then
    select hb.hotel_id, hb.activo, coalesce(t.capacidad, hb.capacidad) as cap into h from hot.habitaciones hb left join hot.tipos_habitacion t on t.id = hb.tipo_id where hb.id = new.habitacion_id and hb.empresa_id = new.empresa_id;
    if h.hotel_id is distinct from new.hotel_id then raise exception 'HOTEL_JERARQUIA: la habitación no pertenece al hotel de la reserva' using errcode = '23514'; end if;
    if not h.activo then raise exception 'HOTEL_HABITACION_INACTIVA: la habitación está dada de baja' using errcode = '23514'; end if;
    if new.adultos + new.ninos > h.cap then raise exception 'HOTEL_CAPACIDAD: la habitación admite hasta % personas', h.cap using errcode = '23514'; end if;
  end if;
  if new.estado in ('cancelada', 'no_show') and (tg_op = 'INSERT' or old.estado is distinct from new.estado) and length(btrim(coalesce(new.motivo, ''))) = 0 then
    raise exception 'HOTEL_MOTIVO: cancelar o marcar no presentada requiere motivo' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then
    if old.estado = 'en_casa' and new.estado in ('tentativa', 'confirmada', 'cancelada', 'no_show') then
      raise exception 'HOTEL_ESTADO: el huésped ya está en casa; se cierra con check-out' using errcode = '23514';
    end if;
    if old.estado in ('salida', 'cancelada', 'no_show') and (new.estado is distinct from old.estado or new.primera_noche is distinct from old.primera_noche or new.ultima_noche is distinct from old.ultima_noche or new.habitacion_id is distinct from old.habitacion_id or new.huesped_id is distinct from old.huesped_id or new.total_hospedaje is distinct from old.total_hospedaje) then
      raise exception 'HOTEL_HISTORIAL: una reserva cerrada o cancelada no se modifica' using errcode = '23514';
    end if;
    if new.hotel_id is distinct from old.hotel_id or new.codigo is distinct from old.codigo or new.creado_por is distinct from old.creado_por then raise exception 'HOTEL_INMUTABLE: hotel, código y autor no cambian' using errcode = '23514'; end if;
    -- recepción con check-in, sin gestionar reservas: solo estado (en_casa/salida) y traslado de habitación
    if not core_rls.puede(old.empresa_id, 'hotel', 'reservas.gestionar') and (new.primera_noche is distinct from old.primera_noche or new.ultima_noche is distinct from old.ultima_noche or new.huesped_id is distinct from old.huesped_id or new.adultos is distinct from old.adultos or new.ninos is distinct from old.ninos or new.total_hospedaje is distinct from old.total_hospedaje or new.descuento is distinct from old.descuento or new.estado not in ('en_casa', 'salida', old.estado)) then
      raise exception 'HOTEL_SIN_PERMISO: solo quien gestiona reservas cambia fechas, huésped, personas o importes' using errcode = '42501';
    end if;
  end if;
  if new.estado in ('en_casa', 'salida') and (tg_op = 'INSERT' or old.estado is distinct from new.estado) and not core_rls.puede(new.empresa_id, 'hotel', 'checkin.operar') then
    raise exception 'HOTEL_SIN_PERMISO: check-in y check-out requieren checkin.operar' using errcode = '42501';
  end if;
  return new;
end $$;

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
  -- H24: también se devuelve el SOBRANTE de una estadía (pagó más de lo usado, p. ej. si se va antes y se cobra solo lo usado); nunca más de lo que sobra
  if new.tipo = 'devolucion' and not ((r.estado in ('cancelada', 'no_show') and new.monto <= cu.pagado) or (r.estado in ('en_casa', 'salida') and new.monto <= cu.pagado - cu.cargos)) then raise exception 'HOTEL_MONTO: la devolución es de una reserva cancelada (hasta lo pagado) o del sobrante de una estadía (%)', greatest(cu.pagado - cu.cargos, 0) using errcode = '23514'; end if;
  return new;
end $$;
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
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if (select valor from _g where clave = 'hospedaje') is distinct from (select coalesce(sum(total_hospedaje), 0)::text from hot.reservas) then raise exception 'DESHECHO: cambió el total de hospedaje'; end if;
  if to_regprocedure('hot.hoy(bigint)') is null or not has_function_privilege('authenticated', 'hot.hoy(bigint)', 'execute') then raise exception 'DESHECHO: falta hot.hoy'; end if;
  if (select prosecdef from pg_proc where oid = 'hot.hoy(bigint)'::regprocedure) or (select prosecdef from pg_proc where oid = 'hot.hacer_checkin(bigint,bigint)'::regprocedure) then raise exception 'DESHECHO: hot.hoy y hot.hacer_checkin deben ser SECURITY INVOKER'; end if;
  if hot.hoy(-1) is distinct from (now() at time zone 'America/Guatemala')::date then raise exception 'DESHECHO: hot.hoy no da la fecha de Guatemala por omisión'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and has_function_privilege('anon', p.oid, 'execute');
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h24_auditoria_casos',
  'hoy_hotel', (select hot.hoy(-1)),
  'reservas', (select count(*) from hot.reservas),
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
)) as core_verificar_fase0 from m) z)) as hotel_h24_auditoria_casos;
