-- SOLICITUDES DE EPP (v590) · tabla nueva, reglas de acceso y protecciones.
-- Solo AGREGA objetos nuevos (no toca pa_docs, sus políticas ni ninguna tabla existente). Se puede correr más de una vez.
-- La app lee y escribe directo (sin función de servicio). Seguridad en el servidor:
--   · RLS: la sucursal solo ve y toca lo suyo; el supervisor su región (o la que tenga en «editar»); admin todo; visualizador solo lee.
--   · Disparador (SECURITY INVOKER): fija quién y cuándo con datos del servidor, impide cambiar sucursal/región/autor,
--     y solo deja pasar los cambios de estado permitidos por rol:
--       por (por aprobar) → apr (por enviar) | rch (rechazada)   : supervisor o admin
--       apr → env (en camino) | rch                              : supervisor o admin
--       env → rec (recibida)                                     : la sucursal, supervisor o admin
--       rec y rch son finales. Las líneas solo se editan mientras está «por aprobar».
--   · Sin DELETE para nadie: nada se borra (historial completo).
-- Reversión: supabase/propuestas/epp/reversion_epp.sql (respalda la tabla antes de quitarla).

create table if not exists public.pa_epp (
  id             bigint generated always as identity primary key,
  region         text        not null,
  branch         text        not null,                 -- nombre de la sucursal (igual que pa_profiles.branch)
  suc_cod        text,                                 -- código de sucursal (p. ej. 151)
  estado         text        not null default 'por' check (estado in ('por','apr','env','rec','rch')),
  lineas         jsonb       not null,                 -- [{c,n,p,pr,t,q}] = una fila del formato 7 SOL.EPP por EPP
  creado_por     text,
  creado_nombre  text,
  atiende        text,
  motivo         text,
  aprobado_por   text, aprobado_at  timestamptz,
  enviado_por    text, enviado_at   timestamptz,
  recibido_por   text, recibido_at  timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint pa_epp_lineas_chk check (jsonb_typeof(lineas) = 'array' and jsonb_array_length(lineas) between 1 and 200)
);
create index if not exists pa_epp_upd_idx on public.pa_epp (updated_at);
create index if not exists pa_epp_suc_idx on public.pa_epp (region, branch, estado);

create or replace function public.pa_epp_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role(); u text := pa_uid(); l jsonb;
begin
  -- validación de cada línea
  for l in select * from jsonb_array_elements(new.lineas) loop
    if jsonb_typeof(l) <> 'object' or coalesce(l->>'pr','') = '' or coalesce(l->>'c','') = ''
       or jsonb_typeof(l->'q') <> 'number' or (l->>'q')::numeric not between 1 and 99 then
      raise exception 'Línea de EPP no válida' using errcode = '22023';
    end if;
  end loop;
  if tg_op = 'INSERT' then
    new.estado := 'por'; new.creado_por := coalesce(u, new.creado_por); new.created_at := now(); new.updated_at := now();
    new.atiende := null; new.motivo := null;
    new.aprobado_por := null; new.aprobado_at := null; new.enviado_por := null; new.enviado_at := null; new.recibido_por := null; new.recibido_at := null;
    return new;
  end if;
  -- UPDATE: lo que nunca cambia
  new.id := old.id; new.region := old.region; new.branch := old.branch; new.creado_por := old.creado_por;
  new.creado_nombre := old.creado_nombre; new.created_at := old.created_at; new.updated_at := now();
  new.aprobado_por := old.aprobado_por; new.aprobado_at := old.aprobado_at; new.enviado_por := old.enviado_por;
  new.enviado_at := old.enviado_at; new.recibido_por := old.recibido_por; new.recibido_at := old.recibido_at;
  if r is null then return new; end if;                 -- rol de servicio / mantenimiento: sin reglas de flujo
  if old.estado in ('rec','rch') then raise exception 'La solicitud ya está cerrada' using errcode = '42501'; end if;
  if new.estado = old.estado then
    if old.estado <> 'por' and (new.lineas is distinct from old.lineas or new.suc_cod is distinct from old.suc_cod) then
      raise exception 'Solo se cambia el equipo mientras está por aprobar' using errcode = '42501';
    end if;
    new.motivo := old.motivo;
    if r not in ('admin','supervisor') then new.atiende := old.atiende; end if;
    return new;
  end if;
  if new.lineas is distinct from old.lineas then raise exception 'No se cambia el equipo al cambiar el estado' using errcode = '42501'; end if;
  if old.estado = 'por' and new.estado = 'apr' and r in ('admin','supervisor') then
    new.aprobado_por := u; new.aprobado_at := now(); new.motivo := null;
  elsif old.estado in ('por','apr') and new.estado = 'rch' and r in ('admin','supervisor') then
    if length(trim(coalesce(new.motivo,''))) < 3 then raise exception 'El rechazo necesita un motivo' using errcode = '22023'; end if;
  elsif old.estado = 'apr' and new.estado = 'env' and r in ('admin','supervisor') then
    new.enviado_por := u; new.enviado_at := now(); new.motivo := old.motivo;
  elsif old.estado = 'env' and new.estado = 'rec' and r in ('admin','supervisor','sucursal') then
    new.recibido_por := u; new.recibido_at := now(); new.motivo := old.motivo;
  else
    raise exception 'Cambio de estado no permitido (% → %)', old.estado, new.estado using errcode = '42501';
  end if;
  if r not in ('admin','supervisor') then new.atiende := old.atiende; end if;
  return new;
end $$;
drop trigger if exists pa_epp_guard_t on public.pa_epp;
create trigger pa_epp_guard_t before insert or update on public.pa_epp for each row execute function public.pa_epp_guard();

alter table public.pa_epp enable row level security;
revoke all on public.pa_epp from public, anon, authenticated;
grant select, insert, update on public.pa_epp to authenticated;

drop policy if exists pa_epp_sel on public.pa_epp;
create policy pa_epp_sel on public.pa_epp for select to authenticated using (
  pa_role() in ('admin','visualizador')
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) is not null))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
drop policy if exists pa_epp_ins on public.pa_epp;
create policy pa_epp_ins on public.pa_epp for insert to authenticated with check (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
drop policy if exists pa_epp_upd on public.pa_epp;
create policy pa_epp_upd on public.pa_epp for update to authenticated
using (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
) with check (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
-- (sin política de DELETE: nadie borra solicitudes)
