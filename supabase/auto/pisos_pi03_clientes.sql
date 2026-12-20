-- NEXA Pisos PI03 (10-dic-2026, pedido de Carlos: «deja que guarde los datos del cliente al momento de enviar la factura»):
-- pis.clientes = NIT, nombre y teléfono de cada cliente de la empresa. Se guarda solo al cobrar o cotizar con NIT (o DPI) y al enviar la factura por WhatsApp;
-- la próxima vez, al escribir el NIT, el nombre y el teléfono aparecen sin consultar a SAT (ahorra consultas de Digifact).
--   · Se escribe solo dentro de las operaciones de Pisos (pis.vender → disparador; pis.cliente_tel); nunca directo desde la Data API (pis.solo_por_funcion).
--   · Lo ven quienes venden, cobran o ven reportes de esa empresa (RLS). No se borra (historia).
-- Aditiva e idempotente. Carga los clientes de las ventas ya hechas. No toca Restaurantes, Hotel, Planes de Acción ni NEXA FEL.
begin;
set local lock_timeout = '5s';
do $g$ begin
  if to_regclass('pis.ventas') is null or to_regprocedure('pis.solo_por_funcion()') is null then raise exception 'Detenido: PI03 requiere NEXA Pisos PI00'; end if;
end $g$;

create table if not exists pis.clientes (
  id bigint generated always as identity primary key, empresa_id uuid not null,
  nit text not null check (length(nit) between 1 and 20 and nit <> 'CF'), nombre text not null check (length(nombre) between 1 and 120),
  tel text not null default '' check (length(tel) <= 20), compras int not null default 0 check (compras >= 0), ultima date,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, nit));
create index if not exists clientes_sync on pis.clientes (empresa_id, actualizado_en desc);
drop trigger if exists solo_por_funcion on pis.clientes; create trigger solo_por_funcion before insert or update or delete on pis.clientes for each row execute function pis.solo_por_funcion();

alter table pis.clientes enable row level security;
drop policy if exists clientes_sel on pis.clientes; drop policy if exists clientes_ins on pis.clientes; drop policy if exists clientes_upd on pis.clientes;
create policy clientes_sel on pis.clientes for select to authenticated using (empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]));
create policy clientes_ins on pis.clientes for insert to authenticated with check (pis.puede(empresa_id, 'venta.vender'));
create policy clientes_upd on pis.clientes for update to authenticated using (empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('caja.cobrar'))::uuid[])) with check (pis.puede(empresa_id, 'venta.vender') or pis.puede(empresa_id, 'caja.cobrar'));
revoke all on pis.clientes from public, anon, authenticated;
grant select on pis.clientes to authenticated;
grant insert (empresa_id, nit, nombre, tel, compras, ultima), update (nombre, tel, compras, ultima) on pis.clientes to authenticated;

-- al guardar una venta o cotización con NIT/DPI: crea o actualiza el cliente (nombre real, teléfono si vino, compras y última fecha)
create or replace function pis.cliente_guardar() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.cliente_nit is null or new.cliente_nit in ('', 'CF') then return new; end if;
  insert into pis.clientes as c (empresa_id, nit, nombre, tel, compras, ultima)
  values (new.empresa_id, new.cliente_nit, left(new.cliente_nombre, 120), coalesce(new.cliente_tel, ''), case when new.tipo = 'venta' then 1 else 0 end, new.fecha)
  on conflict (empresa_id, nit) do update set
    nombre = case when excluded.nombre <> '' and excluded.nombre <> 'Consumidor final' then excluded.nombre else c.nombre end,
    tel = case when excluded.tel <> '' then excluded.tel else c.tel end,
    compras = c.compras + excluded.compras, ultima = greatest(coalesce(c.ultima, excluded.ultima), excluded.ultima);
  return new;
end $$;
drop trigger if exists cliente_guardar on pis.ventas; create trigger cliente_guardar after insert on pis.ventas for each row execute function pis.cliente_guardar();

-- al enviar la factura por WhatsApp a otro número: se guarda ese teléfono en el cliente de la venta
create or replace function pis.cliente_tel(p_venta bigint, p_tel text) returns void language plpgsql set search_path = '' as $$
declare v record; t text := left(regexp_replace(coalesce(p_tel, ''), '[^0-9+ ]', '', 'g'), 20); begin
  perform set_config('pis.op', '1', true);
  select empresa_id, cliente_nit into v from pis.ventas where id = p_venta;
  if v.empresa_id is null then raise exception 'PISOS_VENTA: no encontrada' using errcode = 'P0002'; end if;
  if not pis.puede(v.empresa_id, 'caja.cobrar') then raise exception 'PISOS_PERMISO: tu rol no cobra' using errcode = '42501'; end if;
  if v.cliente_nit in ('', 'CF') or length(regexp_replace(t, '\D', '', 'g')) < 8 then return; end if;
  update pis.clientes set tel = t where empresa_id = v.empresa_id and nit = v.cliente_nit;
end $$;
revoke all on function pis.cliente_guardar(), pis.cliente_tel(bigint, text) from public, anon;
revoke all on function pis.cliente_guardar() from authenticated;
grant execute on function pis.cliente_tel(bigint, text) to authenticated;

-- clientes de las ventas ya hechas (el nombre y teléfono más recientes)
do $b$ begin
  perform set_config('pis.op', '1', true);
  insert into pis.clientes (empresa_id, nit, nombre, tel, compras, ultima)
  select distinct on (empresa_id, cliente_nit) empresa_id, cliente_nit, left(cliente_nombre, 120), coalesce(cliente_tel, ''),
         count(*) filter (where tipo = 'venta') over (partition by empresa_id, cliente_nit), max(fecha) over (partition by empresa_id, cliente_nit)
    from pis.ventas where cliente_nit not in ('', 'CF') order by empresa_id, cliente_nit, creado_en desc
  on conflict (empresa_id, nit) do nothing;
end $b$;

do $v$ begin
  if not (select relrowsecurity from pg_class where oid = 'pis.clientes'::regclass) then raise exception 'DESHECHO: pis.clientes sin RLS'; end if;
  if has_table_privilege('anon', 'pis.clientes', 'select') then raise exception 'DESHECHO: anon ve clientes'; end if;
  if has_function_privilege('authenticated', 'pis.cliente_guardar()', 'execute') then raise exception 'DESHECHO: cliente_guardar ejecutable'; end if;
end $v$;
commit;

select jsonb_build_object('paso', 'pisos_pi03_clientes', 'clientes', (select count(*) from pis.clientes)) as pisos_pi03;
