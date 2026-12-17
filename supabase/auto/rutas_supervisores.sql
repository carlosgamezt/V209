-- RUTAS Y GASTOS DE SUPERVISORES (v683) · una tabla nueva, sus reglas de acceso y un disparador.
-- Solo AGREGA objetos nuevos (no toca pa_docs, pa_profiles, sus políticas ni ninguna tabla existente). Se puede correr más de una vez.
-- La app lee y escribe directo (sin función de servicio):
--   pa_rutas : una fila por supervisor y mes («2026-12»): lugares con sus días pintados (filas jsonb),
--              monto de acreditación solicitado por semana (montos jsonb, llave = primer día de la semana) y el total.
--   Consumo bajo: una lectura al abrir la pantalla y una escritura al tocar «Guardar».
-- Seguridad en el servidor:
--   · RLS: cada supervisor (y el administrador que también supervisa una región) ve y guarda SOLO lo suyo
--     (user_id = pa_uid()). Nadie ve las proyecciones de otro. Ningún otro rol ve nada. Sin DELETE para nadie.
--   · Disparador (SECURITY INVOKER): el autor, la región, el nombre y el total los pone el servidor; el mes y el autor
--     no cambian al actualizar; valida tamaños, días (1–31), tipos de día y montos (números de 0 a 1,000,000).
-- Reversión: supabase/propuestas/rutas/reversion_rutas.sql (respalda la tabla antes de quitarla).

create table if not exists public.pa_rutas (
  id          bigint generated always as identity primary key,
  user_id     text        not null,
  user_name   text,
  region      text check (region is null or length(region) <= 20),
  mes         text        not null,
  filas       jsonb       not null default '[]'::jsonb,
  montos      jsonb       not null default '{}'::jsonb,
  total       numeric(12,2) not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint pa_rutas_uk unique (user_id, mes),
  constraint pa_rutas_mes_chk check (mes ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  constraint pa_rutas_tam_chk check (jsonb_typeof(filas) = 'array' and jsonb_array_length(filas) <= 120
    and jsonb_typeof(montos) = 'object' and octet_length(filas::text) <= 80000 and octet_length(montos::text) <= 2000)
);
create index if not exists pa_rutas_mes_idx on public.pa_rutas (mes);

create or replace function public.pa_rutas_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare u text := pa_uid(); f jsonb; k text; v jsonb; t numeric := 0;
begin
  if u is not null then
    if tg_op = 'INSERT' then
      new.user_id := u; new.region := coalesce(nullif(pa_region(), ''), new.region);
      new.user_name := coalesce((select d.data->>'name' from public.pa_docs d where d.col = 'users' and d.id = u), new.user_name);
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.id := old.id; new.user_id := old.user_id; new.mes := old.mes; new.created_at := old.created_at;
    new.region := coalesce(old.region, new.region); new.user_name := coalesce(old.user_name, new.user_name);
  else
    new.created_at := now();
  end if;
  -- lugares: [{"l":"Nebaj","d":{"3":"act","4":"vac"},"obs":"…"}]
  for f in select value from jsonb_array_elements(new.filas) loop
    if jsonb_typeof(f) <> 'object' or jsonb_typeof(f->'l') <> 'string' or length(trim(f->>'l')) not between 1 and 80
       or (f ? 'obs' and jsonb_typeof(f->'obs') <> 'string') or length(coalesce(f->>'obs','')) > 200
       or (f ? 'd' and jsonb_typeof(f->'d') <> 'object') then
      raise exception 'Fila de lugar no válida' using errcode = '22023';
    end if;
    for k, v in select key, value from jsonb_each(coalesce(f->'d', '{}'::jsonb)) loop
      if k !~ '^([1-9]|[12][0-9]|3[01])$' or v not in ('"act"','"vac"','"asu"','"res"','"liq"','"pre"') then
        raise exception 'Día o tipo de día no válido (%: %)', k, v using errcode = '22023';
      end if;
    end loop;
  end loop;
  -- montos por semana: {"1": 2000, "8": 2500}
  for k, v in select key, value from jsonb_each(new.montos) loop
    if k !~ '^([1-9]|[12][0-9]|3[01])$' or jsonb_typeof(v) <> 'number' or (v::text)::numeric not between 0 and 1000000 then
      raise exception 'Monto no válido (semana %)', k using errcode = '22023';
    end if;
    t := t + (v::text)::numeric;
  end loop;
  new.total := t;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists pa_rutas_guard_t on public.pa_rutas;
create trigger pa_rutas_guard_t before insert or update on public.pa_rutas for each row execute function public.pa_rutas_guard();

alter table public.pa_rutas enable row level security;
revoke all on public.pa_rutas from public, anon, authenticated;
grant select, insert, update on public.pa_rutas to authenticated;

drop policy if exists pa_rutas_sel on public.pa_rutas;
create policy pa_rutas_sel on public.pa_rutas for select to authenticated using (
  pa_role() in ('supervisor','admin') and user_id = pa_uid()
);
drop policy if exists pa_rutas_ins on public.pa_rutas;
create policy pa_rutas_ins on public.pa_rutas for insert to authenticated with check (
  pa_role() in ('supervisor','admin') and user_id = pa_uid()
);
drop policy if exists pa_rutas_upd on public.pa_rutas;
create policy pa_rutas_upd on public.pa_rutas for update to authenticated
using (pa_role() in ('supervisor','admin') and user_id = pa_uid())
with check (pa_role() in ('supervisor','admin') and user_id = pa_uid());
-- (sin políticas de DELETE: nada se borra)
