-- VACACIONES STG (v594) · dos tablas nuevas, reglas de acceso y protecciones.
-- Solo AGREGA objetos nuevos (no toca pa_docs, sus políticas ni ninguna tabla existente). Se puede correr más de una vez.
-- La app lee y escribe directo (sin función de servicio). Los datos del personal NO van en el repositorio: el supervisor
-- o el administrador los carga desde la app (pegando la hoja «DATOS PARA EDITAR»).
--   pa_vac_col : personal de cada sucursal (código, nombre, puesto, fecha de ingreso, si es comodín).
--   pa_vac     : una programación por colaborador y año (goce + cobro = 15 días hábiles, quién cubre).
-- Seguridad en el servidor:
--   · RLS: sucursal solo lo suyo (y ve el nombre de los comodines de su región); supervisor su región (o la que tenga en
--     «editar»); comodín su región (solo lee); admin todo; visualizador solo lee.
--   · Disparador (SECURITY INVOKER) de pa_vac: la sucursal solo PROPONE (estado prp, sin comodín) y solo mientras siga
--     propuesta; supervisor/admin programan (pro); solo el administrador confirma como RR. HH. (con). Si el supervisor
--     cambia algo de una confirmada vuelve a «programada». Bloquea choques de comodines: un comodín no cubre dos lugares a
--     la vez, no cubre mientras está de vacaciones y dos comodines de la misma región no salen de vacaciones a la vez.
--   · Sin DELETE para nadie (historial completo).
-- Reversión: supabase/propuestas/vacaciones/reversion_vacaciones.sql (respalda ambas tablas antes de quitarlas).

create table if not exists public.pa_vac_col (
  id          bigint generated always as identity primary key,
  region      text        not null,
  branch      text        not null,                -- nombre de la sucursal (igual que pa_profiles.branch)
  suc_cod     text,                                -- número de sucursal de la hoja («1 SAN JUAN…» → 1)
  codigo      text        not null,
  nombre      text        not null,
  puesto      text,
  ingreso     date,
  activo      boolean     not null default true,
  comodin     boolean     not null default false,
  creado_por  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint pa_vac_col_uk unique (region, codigo),
  constraint pa_vac_col_nom_chk check (length(trim(nombre)) between 2 and 120 and length(trim(codigo)) between 1 and 20)
);
create index if not exists pa_vac_col_upd_idx on public.pa_vac_col (updated_at);

create table if not exists public.pa_vac (
  id              bigint generated always as identity primary key,
  col_id          bigint      not null references public.pa_vac_col (id),
  region          text        not null,
  branch          text        not null,
  anio            int         not null check (anio between 2024 and 2100),
  estado          text        not null default 'pro' check (estado in ('prp','pro','con')),
  ini             date,
  fin             date,
  goce            int         not null default 15 check (goce between 0 and 15),
  cobro           int         not null default 0  check (cobro between 0 and 15),
  cubre           text,                            -- «Temporal», «No necesita», «Compañero · …» o «Comodín · …»
  cubre_com       bigint      references public.pa_vac_col (id),
  creado_por      text,
  actualizado_por text,
  confirmado_por  text,
  confirmado_at   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint pa_vac_uk unique (col_id, anio),
  constraint pa_vac_dias_chk check (goce + cobro = 15),
  constraint pa_vac_fechas_chk check ((goce = 0 and ini is null and fin is null) or (goce > 0 and ini is not null and fin >= ini and fin - ini <= 45))
);
create index if not exists pa_vac_upd_idx on public.pa_vac (updated_at);
create index if not exists pa_vac_com_idx on public.pa_vac (cubre_com) where cubre_com is not null;

-- personal: sella autor y fechas; la región no cambia (salvo administrador)
create or replace function public.pa_vac_col_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  new.nombre := trim(new.nombre); new.codigo := trim(new.codigo); new.updated_at := now();
  if tg_op = 'INSERT' then new.creado_por := coalesce(pa_uid(), new.creado_por); new.created_at := now(); return new; end if;
  new.id := old.id; new.creado_por := old.creado_por; new.created_at := old.created_at;
  if pa_role() is distinct from 'admin' and pa_role() is not null then new.region := old.region; end if;
  return new;
end $$;
drop trigger if exists pa_vac_col_guard_t on public.pa_vac_col;
create trigger pa_vac_col_guard_t before insert or update on public.pa_vac_col for each row execute function public.pa_vac_col_guard();

-- programación: flujo por rol + choques de comodines
create or replace function public.pa_vac_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role(); u text := pa_uid(); c record; k record; x record;
begin
  select id, region, branch, comodin, nombre into c from public.pa_vac_col where id = new.col_id;
  if c.id is null then raise exception 'Colaborador no encontrado' using errcode = '22023'; end if;
  new.region := c.region; new.branch := c.branch; new.updated_at := now(); new.actualizado_por := coalesce(u, new.actualizado_por);
  if new.goce = 0 then new.ini := null; new.fin := null; new.cubre := null; new.cubre_com := null; end if;
  if tg_op = 'INSERT' then
    new.creado_por := coalesce(u, new.creado_por); new.created_at := now(); new.confirmado_por := null; new.confirmado_at := null;
  else
    new.id := old.id; new.col_id := old.col_id; new.anio := old.anio; new.creado_por := old.creado_por; new.created_at := old.created_at;
    new.confirmado_por := old.confirmado_por; new.confirmado_at := old.confirmado_at;
  end if;
  if r is not null then
    if r = 'sucursal' then
      if tg_op = 'UPDATE' and old.estado <> 'prp' then raise exception 'El supervisor ya programó estas vacaciones' using errcode = '42501'; end if;
      new.estado := 'prp'; new.cubre_com := null;
      if new.cubre like 'Comodín%' then new.cubre := null; end if;
    elsif r in ('admin','supervisor') then
      if new.estado = 'con' and r <> 'admin' then
        if tg_op = 'UPDATE' and old.estado = 'con' then new.estado := 'pro'; else raise exception 'Solo RR. HH. (administrador) confirma' using errcode = '42501'; end if;
      end if;
      if new.estado = 'prp' then new.estado := 'pro'; end if;
      -- si cambia lo programado de una confirmada, vuelve a «programada»
      if tg_op = 'UPDATE' and old.estado = 'con' and new.estado = 'con' and r <> 'admin' then new.estado := 'pro'; end if;
      if tg_op = 'UPDATE' and old.estado = 'con' and new.estado = 'pro' then new.confirmado_por := null; new.confirmado_at := null; end if;
      if new.estado = 'con' and (tg_op = 'INSERT' or old.estado <> 'con') then new.confirmado_por := u; new.confirmado_at := now(); end if;
    else
      raise exception 'Sin permiso para programar vacaciones' using errcode = '42501';
    end if;
  end if;
  -- choques de comodines (el supervisor ve toda su región, así que la comprobación es completa para quien asigna comodines)
  if new.cubre_com is not null and new.goce > 0 then
    select id, region, comodin, nombre into k from public.pa_vac_col where id = new.cubre_com;
    if k.id is null or not k.comodin or k.region <> c.region then raise exception 'El comodín elegido no es de esta región' using errcode = '22023'; end if;
    new.cubre := 'Comodín · ' || k.nombre;
    select v.id, v.ini, v.fin, v.branch into x from public.pa_vac v where v.cubre_com = new.cubre_com and v.id is distinct from new.id and v.goce > 0
      and daterange(v.ini, v.fin, '[]') && daterange(new.ini, new.fin, '[]') limit 1;
    if x.id is not null then raise exception 'El comodín % ya cubre % del % al %', k.nombre, x.branch, x.ini, x.fin using errcode = '23P01'; end if;
    select v.id, v.ini, v.fin into x from public.pa_vac v where v.col_id = new.cubre_com and v.goce > 0 and daterange(v.ini, v.fin, '[]') && daterange(new.ini, new.fin, '[]') limit 1;
    if x.id is not null then raise exception 'El comodín % está de vacaciones del % al %', k.nombre, x.ini, x.fin using errcode = '23P01'; end if;
  elsif new.cubre like 'Comodín%' then
    new.cubre := null;                              -- un comodín solo se asigna por su id
  end if;
  if c.comodin and new.goce > 0 then
    select v.id, v.ini, v.fin, v.branch into x from public.pa_vac v where v.cubre_com = new.col_id and v.goce > 0 and daterange(v.ini, v.fin, '[]') && daterange(new.ini, new.fin, '[]') limit 1;
    if x.id is not null then raise exception 'El comodín % cubre % del % al %: cambie la fecha', c.nombre, x.branch, x.ini, x.fin using errcode = '23P01'; end if;
    select v.id, w.nombre into x from public.pa_vac v join public.pa_vac_col w on w.id = v.col_id
      where w.comodin and w.region = c.region and v.col_id <> new.col_id and v.goce > 0 and daterange(v.ini, v.fin, '[]') && daterange(new.ini, new.fin, '[]') limit 1;
    if x.id is not null then raise exception 'El comodín % ya está de vacaciones esas fechas: dos comodines no salen a la vez', x.nombre using errcode = '23P01'; end if;
  end if;
  return new;
end $$;
drop trigger if exists pa_vac_guard_t on public.pa_vac;
create trigger pa_vac_guard_t before insert or update on public.pa_vac for each row execute function public.pa_vac_guard();

alter table public.pa_vac_col enable row level security;
alter table public.pa_vac enable row level security;
revoke all on public.pa_vac_col from public, anon, authenticated;
revoke all on public.pa_vac from public, anon, authenticated;
grant select, insert, update on public.pa_vac_col to authenticated;
grant select, insert, update on public.pa_vac to authenticated;

drop policy if exists pa_vac_col_sel on public.pa_vac_col;
create policy pa_vac_col_sel on public.pa_vac_col for select to authenticated using (
  pa_role() in ('admin','visualizador')
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) is not null))
  or (pa_role() = 'comodin' and region = pa_region())
  or (pa_role() = 'sucursal' and region = pa_region() and (branch = pa_branch() or comodin))
);
drop policy if exists pa_vac_col_ins on public.pa_vac_col;
create policy pa_vac_col_ins on public.pa_vac_col for insert to authenticated with check (
  pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
);
drop policy if exists pa_vac_col_upd on public.pa_vac_col;
create policy pa_vac_col_upd on public.pa_vac_col for update to authenticated
using (pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar')))
with check (pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar')));

drop policy if exists pa_vac_sel on public.pa_vac;
create policy pa_vac_sel on public.pa_vac for select to authenticated using (
  pa_role() in ('admin','visualizador')
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) is not null))
  or (pa_role() = 'comodin' and region = pa_region())
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
drop policy if exists pa_vac_ins on public.pa_vac;
create policy pa_vac_ins on public.pa_vac for insert to authenticated with check (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
drop policy if exists pa_vac_upd on public.pa_vac;
create policy pa_vac_upd on public.pa_vac for update to authenticated
using (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
) with check (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
-- (sin políticas de DELETE: nada se borra)
