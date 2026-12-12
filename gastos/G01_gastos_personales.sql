-- ====== G01_gastos_personales ======
-- Gastos personales del creador (6-dic-2026, pedido de Carlos: «solo para mí», dentro de NEXA).
-- Esquema propio «gastos» NO expuesto en la Data API (sin uso para anon ni authenticated); la pantalla usa solo 3 funciones en api.
-- Cada persona ve y cambia solo SUS movimientos (user_id = auth.uid()) y solo si es administrador de plataforma activo (el creador).
-- Aditivo e idempotente; no toca public, CORE, Hotel ni FEL. Borrar = marcar borrado (no se pierde información).
create schema if not exists gastos;
revoke all on schema gastos from public, anon, authenticated;
create table if not exists gastos.movimientos (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  fecha date not null,
  concepto text not null check (length(btrim(concepto)) between 1 and 120),
  monto numeric(12, 2) not null check (monto > 0 and monto < 10000000),
  division text not null check (division in ('mitad', 'ella', 'pago')),
  categoria text not null default 'otro' check (categoria ~ '^[a-z]{1,20}$'),
  borrado boolean not null default false,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index if not exists movimientos_usuario_idx on gastos.movimientos (user_id, actualizado_en);
alter table gastos.movimientos enable row level security;
revoke all on all tables in schema gastos from public, anon, authenticated;
revoke all on all sequences in schema gastos from public, anon, authenticated;

create or replace function gastos.exigir_creador() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from core.plataforma_admins a where a.user_id = u and a.activo) then
    raise exception 'GASTOS_SOLO_CREADOR' using errcode = '42501';
  end if;
  return u;
end $$;
revoke all on function gastos.exigir_creador() from public, anon, authenticated;

-- Lista incremental: con p_desde devuelve solo lo cambiado después (incluye borrados para quitarlos del teléfono).
create or replace function api.gastos_listar(p_desde timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gastos.exigir_creador();
begin
  return jsonb_build_object('ahora', now(), 'movimientos', coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'fecha', m.fecha, 'concepto', m.concepto, 'monto', m.monto, 'division', m.division, 'categoria', m.categoria, 'borrado', m.borrado, 'actualizado_en', m.actualizado_en) order by m.fecha, m.id)
    from gastos.movimientos m where m.user_id = u and (p_desde is null and not m.borrado or p_desde is not null and m.actualizado_en > p_desde)), '[]'::jsonb));
end $$;

create or replace function api.gastos_guardar(p_id bigint, p_fecha date, p_concepto text, p_monto numeric, p_division text, p_categoria text default 'otro') returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gastos.exigir_creador(); r gastos.movimientos;
begin
  if p_id is null then
    insert into gastos.movimientos (user_id, fecha, concepto, monto, division, categoria) values (u, p_fecha, btrim(p_concepto), round(p_monto, 2), p_division, coalesce(p_categoria, 'otro')) returning * into r;
  else
    update gastos.movimientos set fecha = p_fecha, concepto = btrim(p_concepto), monto = round(p_monto, 2), division = p_division, categoria = coalesce(p_categoria, 'otro'), actualizado_en = now()
      where id = p_id and user_id = u and not borrado returning * into r;
    if r.id is null then raise exception 'GASTOS_NO_EXISTE' using errcode = 'P0002'; end if;
  end if;
  return jsonb_build_object('id', r.id, 'fecha', r.fecha, 'concepto', r.concepto, 'monto', r.monto, 'division', r.division, 'categoria', r.categoria, 'borrado', r.borrado, 'actualizado_en', r.actualizado_en);
end $$;

create or replace function api.gastos_borrar(p_id bigint) returns boolean language plpgsql security definer set search_path = '' as $$
declare u uuid := gastos.exigir_creador();
begin
  update gastos.movimientos set borrado = true, actualizado_en = now() where id = p_id and user_id = u and not borrado;
  return found;
end $$;

revoke all on function api.gastos_listar(timestamptz), api.gastos_guardar(bigint, date, text, numeric, text, text), api.gastos_borrar(bigint) from public, anon;
grant execute on function api.gastos_listar(timestamptz), api.gastos_guardar(bigint, date, text, numeric, text, text), api.gastos_borrar(bigint) to authenticated;
