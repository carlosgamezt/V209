-- I1 · Integridad de planes por rol (propuesta, NO activa: está en supabase/propuestas/).
-- Problema comprobado: la política real pa_upd deja que un usuario Sucursal actualice la fila completa de los planes de su
-- sucursal; aprobación, eficacia, revisor y «Completado» viajan dentro de esa fila. Desde la app no hay botones para eso,
-- pero por API se podría. Esta regla revisa cada UPDATE de un plan en el servidor.
--   modo 'registro' (por omisión): no bloquea nada, solo anota en pa_integridad lo que habría rechazado.
--   modo 'obligar': rechaza el cambio (error 42501) y sella revisor y hora de aprobación con datos del servidor.
--   modo 'apagado': no hace nada (interruptor).
-- Aditiva e idempotente: no modifica políticas RLS, ni datos existentes, ni permisos de pa_docs.
-- SECURITY DEFINER justificado solo en el disparador: debe escribir en la bitácora, que ningún usuario puede leer ni escribir.

create table if not exists public.pa_integridad_cfg (id int primary key default 1 check (id = 1), modo text not null default 'registro' check (modo in ('registro','obligar','apagado')), cambiado timestamptz not null default now());
insert into public.pa_integridad_cfg (id) values (1) on conflict (id) do nothing;
create table if not exists public.pa_integridad (id bigint generated always as identity primary key, creado timestamptz not null default now(), modo text, usuario text, rol text, plan_id text, motivos text[]);
alter table public.pa_integridad_cfg enable row level security;
alter table public.pa_integridad enable row level security;
revoke all on public.pa_integridad_cfg, public.pa_integridad from public, anon, authenticated;

create or replace function public.pa_integridad_motivos(o jsonb, n jsonb, rol text) returns text[]
language plpgsql immutable set search_path = '' as $$
declare m text[] := '{}'; k text; i int; oa jsonb; na jsonb;
begin
  if rol is distinct from 'sucursal' then return m; end if;
  foreach k in array array['id','region','branch','type','visit','deadline','by','byId'] loop
    if (o -> k) is distinct from (n -> k) then m := m || ('cambia ' || k); end if;
  end loop;
  if (n ->> 'status') = 'Completado' and (o ->> 'status') is distinct from 'Completado' then m := m || 'marca el plan como Completado'::text; end if;
  if jsonb_array_length(coalesce(o -> 'acts', '[]')) <> jsonb_array_length(coalesce(n -> 'acts', '[]')) then
    return m || 'agrega o quita actividades'::text;
  end if;
  for i in 0 .. jsonb_array_length(coalesce(n -> 'acts', '[]')) - 1 loop
    oa := o -> 'acts' -> i; na := n -> 'acts' -> i;
    if (oa -> 'text') is distinct from (na -> 'text') or (oa -> 'deadline') is distinct from (na -> 'deadline') then m := m || ('actividad ' || i + 1 || ': cambia texto o fecha'); end if;
    if (na ->> 'st') is distinct from (oa ->> 'st') and (na ->> 'st') is distinct from 'Enviada' then m := m || ('actividad ' || i + 1 || ': estado ' || coalesce(na ->> 'st', 'vacío')); end if;
    if (na -> 'eff') is not null and (na -> 'eff') is distinct from (oa -> 'eff') then m := m || ('actividad ' || i + 1 || ': pone eficacia'); end if;
    if (na -> 'rv') is not null and (na -> 'rv') is distinct from (oa -> 'rv') then m := m || ('actividad ' || i + 1 || ': cambia revisor'); end if;
    if (na -> 'effLog') is distinct from (oa -> 'effLog') then m := m || ('actividad ' || i + 1 || ': cambia historial de eficacia'); end if;
  end loop;
  return m;
end $$;

create or replace function public.pa_integridad_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_modo text; v_rol text; m text[]; i int; ms bigint;
begin
  if new.col <> 'plans' then return new; end if;
  select modo into v_modo from public.pa_integridad_cfg where id = 1;
  if v_modo is null or v_modo = 'apagado' then return new; end if;
  v_rol := public.pa_role();
  if v_rol is null then return new; end if;           -- rol de servicio / tareas programadas / migraciones
  m := public.pa_integridad_motivos(old.data, new.data, v_rol);
  if cardinality(m) > 0 then
    insert into public.pa_integridad (modo, usuario, rol, plan_id, motivos) values (v_modo, public.pa_uid(), v_rol, new.id, m);
    if v_modo = 'obligar' then
      raise exception 'Cambio no permitido para el rol %: %', v_rol, array_to_string(m, '; ') using errcode = '42501';
    end if;
  end if;
  -- revisor y hora puestos por el servidor (solo al obligar; en registro se anota si no coinciden)
  if v_rol <> 'sucursal' then
    ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
    for i in 0 .. jsonb_array_length(coalesce(new.data -> 'acts', '[]')) - 1 loop
      if (new.data -> 'acts' -> i -> 'rv') is not null and (new.data -> 'acts' -> i -> 'rv') is distinct from (old.data -> 'acts' -> i -> 'rv') then
        if v_modo = 'obligar' then
          new.data := jsonb_set(new.data, array['acts', i::text, 'rv', 'id'], to_jsonb(public.pa_uid()));
          new.data := jsonb_set(new.data, array['acts', i::text, 'rv', 't'], to_jsonb(ms));
        elsif (new.data -> 'acts' -> i -> 'rv' ->> 'id') is distinct from public.pa_uid() then
          insert into public.pa_integridad (modo, usuario, rol, plan_id, motivos) values (v_modo, public.pa_uid(), v_rol, new.id, array['actividad ' || i + 1 || ': revisor escrito por el navegador distinto del usuario']);
        end if;
      end if;
    end loop;
  end if;
  return new;
end $$;
revoke all on function public.pa_integridad_trg() from public, anon, authenticated;
revoke all on function public.pa_integridad_motivos(jsonb, jsonb, text) from public, anon;

drop trigger if exists pa_integridad_planes on public.pa_docs;
create trigger pa_integridad_planes before update on public.pa_docs for each row when (new.col = 'plans') execute function public.pa_integridad_trg();

-- Cambiar de modo (solo desde el flujo con rol de servicio): update public.pa_integridad_cfg set modo = 'obligar', cambiado = now();
-- Ver lo anotado: select creado, usuario, rol, plan_id, motivos from public.pa_integridad order by id desc limit 100;
