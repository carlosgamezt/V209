-- NEXA POS · P02 · avisos de cobro e inventario para la campana de Nexa.
-- Recordatorios por crédito abierto según pos.config.recordatorios: a los 15 días de la venta (d15), 3 y 2 días antes de vencer (a3, a2), el día que vence (d0)
-- y, vencido, cada N días hasta que se pague (vencido_cada). Inventario: productos en o bajo el mínimo, un aviso por día y tienda.
-- Se calculan en PostgreSQL al consultar (sin tareas programadas ni tablas de cola); cada aviso tiene una clave fija para marcarlo leído por persona.
-- El envío al celular (notificación push) se conectará después con la función de recordatorios de Nexa usando esta misma función.
begin;
create table if not exists pos.avisos_leidos (user_id uuid not null default auth.uid(), clave text not null check (length(clave) <= 120), empresa_id uuid not null, leido_en timestamptz not null default now(), primary key (user_id, clave));
alter table pos.avisos_leidos enable row level security;
drop policy if exists leidos_sel on pos.avisos_leidos; drop policy if exists leidos_ins on pos.avisos_leidos;
create policy leidos_sel on pos.avisos_leidos for select to authenticated using (user_id = (select auth.uid()));
create policy leidos_ins on pos.avisos_leidos for insert to authenticated with check (user_id = (select auth.uid()) and (core_rls.puede(empresa_id, 'pos', 'credito.ver') or core_rls.puede(empresa_id, 'pos', 'catalogo.ver')));
revoke all on pos.avisos_leidos from public, anon, authenticated; grant select, insert on pos.avisos_leidos to authenticated;

-- fechas de recordatorio de un crédito (todas, pasadas y futuras hasta el vencimiento + 120 días)
create or replace function pos.agenda_credito(p_fecha date, p_vence date, p_cfg jsonb) returns table (tipo text, fecha date, texto text) language sql immutable set search_path = '' as $$
  select * from (
    select 'd15', p_fecha + 15, 'Seguimiento a los 15 días de la venta' where coalesce((p_cfg ->> 'd15')::boolean, true) and p_vence - p_fecha > 15
    union all select 'a3', p_vence - 3, 'Faltan 3 días para el vencimiento' where coalesce((p_cfg ->> 'a3')::boolean, true) and p_vence - p_fecha > 3
    union all select 'a2', p_vence - 2, 'Faltan 2 días para el vencimiento' where coalesce((p_cfg ->> 'a2')::boolean, true) and p_vence - p_fecha > 2
    union all select 'd0', p_vence, 'Vence hoy' where coalesce((p_cfg ->> 'd0')::boolean, true)
    union all select 'v' || g, p_vence + g, 'Vencido hace ' || g || ' días' from generate_series(greatest(coalesce((p_cfg ->> 'vencido_cada')::int, 0), 1), 120, greatest(coalesce((p_cfg ->> 'vencido_cada')::int, 0), 1)) g where coalesce((p_cfg ->> 'vencido_cada')::int, 0) > 0
  ) x order by 2
$$;

-- avisos vigentes de una empresa para la persona conectada (solo lo que sus permisos le dejan ver): por crédito, el recordatorio más reciente de los últimos p_dias días
create or replace function pos.avisos(p_empresa uuid, p_dias int default 10) returns table (clave text, tipo text, fecha date, titulo text, detalle text, ref bigint, leido boolean)
language sql stable security invoker set search_path = '' as $$
  with cfg as (select coalesce(datos -> 'recordatorios', '{}'::jsonb) r from pos.config where empresa_id = p_empresa),
  cr as (select s.id, s.numero, s.saldo, s.fecha, s.vence, c.nombre from pos.creditos_saldo s join pos.clientes c on c.id = s.cliente_id where s.empresa_id = p_empresa and s.estado = 'abierto' and s.saldo > 0),
  a as (
    select 'cr:' || cr.id || ':' || g.tipo as clave, 'cobro'::text as tipo, g.fecha, cr.nombre || ' · Q' || to_char(cr.saldo, 'FM999G999G990D00') as titulo, g.texto || ' · ' || cr.numero || ' (vence ' || to_char(cr.vence, 'DD/MM/YYYY') || ')' as detalle, cr.id as ref
    from cr, lateral (select * from pos.agenda_credito(cr.fecha, cr.vence, (select r from cfg)) g0 where g0.fecha between pos.hoy() - greatest(p_dias, 0) and pos.hoy() order by g0.fecha desc limit 1) g
    union all
    select 'inv:' || t.id || ':' || i.producto_id || ':' || pos.hoy(), 'inventario', pos.hoy(), 'Pedir ' || i.nombre, 'Quedan ' || trim_scale(i.existencia)::text || ', mínimo ' || trim_scale(i.minimo)::text || ' · sugerido ' || trim_scale(i.sugerido)::text || ' · ' || t.nombre, i.producto_id
    from pos.tiendas t, lateral pos.inventario_estado(t.id) i where t.empresa_id = p_empresa and t.activo and i.estado = 'pedir' and core_rls.puede(p_empresa, 'pos', 'catalogo.ver'))
  select a.clave, a.tipo, a.fecha, a.titulo, a.detalle, a.ref, exists (select 1 from pos.avisos_leidos l where l.user_id = auth.uid() and l.clave = a.clave) from a order by a.fecha desc, a.tipo, a.titulo
$$;
revoke all on function pos.agenda_credito(date, date, jsonb), pos.avisos(uuid, int) from public, anon;
grant execute on function pos.agenda_credito(date, date, jsonb), pos.avisos(uuid, int) to authenticated;
commit;
