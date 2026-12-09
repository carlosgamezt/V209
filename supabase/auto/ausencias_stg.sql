-- AUSENCIAS STG (v602) · tres tablas nuevas, reglas de acceso y protecciones.
-- Solo AGREGA objetos nuevos (no toca pa_docs, pa_vac ni ninguna tabla existente). Se puede correr más de una vez.
-- La app lee y escribe directo (sin función de servicio). El personal sale de pa_vac_col (Vacaciones STG).
--   pa_aus      : una fila por reporte o solicitud (no por día): colaborador, clave, desde/hasta, tiempo, justificación, estado.
--   pa_aus_foto : foto reducida de la constancia (una por reporte), se descarga solo al abrirla.
--   pa_aus_cfg  : a quién le llega el correo, por región (Para, CC y correo de cada sucursal).
-- Claves (hoja «AUSENCIAS»): P Permiso autorizado, OT Otros, IGSS Cita IGSS, PAT Nacimiento de hijo, M Matrimonio,
--   NP No se ha presentado, E Enfermedad, SUS Suspensión IGSS, AI Ausencia injustificada, R Retraso, SR Suspensión RR. HH.
--   (V Vacaciones no se guarda aquí: sale de pa_vac).
-- Estados: rep reportada · sol por autorizar · aut autorizada · rch rechazada · cst esperando motivo («No se ha presentado»).
-- Seguridad en el servidor:
--   · RLS: sucursal solo su sucursal; supervisor su región (o la que tenga en «editar»); admin todo; visualizador solo lee
--     (RR. HH. solo consulta el consolidado). Comodín, inventarios y demás: nada.
--   · Disparador (SECURITY INVOKER): la sucursal reporta o solicita (sin SR ni P); «Otros» y «Matrimonio» siempre van a
--     autorizar; solo el supervisor/admin autoriza o rechaza (rechazo con motivo) y corrige (con motivo); un «Otros»
--     autorizado queda como P. «No se ha presentado» queda esperando motivo y solo pasa a E/IGSS/SUS/P/AI con motivo
--     (E, IGSS y SUS con foto de la constancia). Cada cambio queda en el historial (quién, cuándo, de qué a qué, motivo).
--   · Sin DELETE para nadie (historial completo).
-- Reversión: supabase/propuestas/ausencias/reversion_ausencias.sql (respalda las tres tablas antes de quitarlas).

create table if not exists public.pa_aus (
  id              bigint generated always as identity primary key,
  col_id          bigint      not null references public.pa_vac_col (id),
  region          text        not null,
  branch          text        not null,
  codigo          text,
  nombre          text,
  k               text        not null check (k in ('P','OT','IGSS','PAT','M','NP','E','SUS','AI','R','SR')),
  ini             date        not null,
  fin             date        not null,
  t               text        not null default 'd' check (t in ('d','m','h')),
  h               text        check (h is null or length(h) <= 80),
  sab             boolean     not null default false,
  j               text        check (j is null or length(j) <= 600),
  estado          text        not null default 'rep' check (estado in ('rep','sol','aut','rch','cst')),
  mot             text        check (mot is null or length(mot) <= 400),
  foto            boolean     not null default false,
  hist            jsonb       not null default '[]'::jsonb,
  mail_at         timestamptz,
  creado_por      text,
  creado_rol      text,
  actualizado_por text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint pa_aus_fechas_chk check (fin >= ini and fin - ini <= 120 and ini >= date '2024-01-01')
);
create index if not exists pa_aus_upd_idx on public.pa_aus (updated_at);
create index if not exists pa_aus_fechas_idx on public.pa_aus (region, ini, fin);
create index if not exists pa_aus_pend_idx on public.pa_aus (estado) where estado in ('sol','cst');

create table if not exists public.pa_aus_foto (
  aus_id      bigint      primary key references public.pa_aus (id),
  data        text        not null,
  creado_por  text,
  created_at  timestamptz not null default now(),
  constraint pa_aus_foto_chk check (data like 'data:image/jpeg;base64,%' and length(data) <= 700000)
);

create table if not exists public.pa_aus_cfg (
  region          text        primary key,
  para            text        check (para is null or length(para) <= 400),
  cc              text        check (cc is null or length(cc) <= 400),
  suc             jsonb       not null default '{}'::jsonb,
  actualizado_por text,
  updated_at      timestamptz not null default now()
);

-- reportes: flujo por rol + historial
create or replace function public.pa_aus_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role(); u text := pa_uid(); c record; ev text := null; cambio boolean;
begin
  select id, region, branch, codigo, nombre into c from public.pa_vac_col where id = new.col_id;
  if c.id is null then raise exception 'Colaborador no encontrado' using errcode = '22023'; end if;
  new.region := c.region; new.branch := c.branch; new.codigo := c.codigo; new.nombre := c.nombre;
  new.updated_at := now(); new.actualizado_por := coalesce(u, new.actualizado_por);
  new.j := nullif(trim(coalesce(new.j, '')), ''); new.mot := nullif(trim(coalesce(new.mot, '')), '');
  if new.t <> 'h' then new.h := null; end if;
  -- sábado de 8 a 12 (o medio día en sábado) = día completo; el cliente marca sab solo si las horas cubren 8 a 12
  new.sab := new.ini = new.fin and extract(dow from new.ini) = 6 and (new.t = 'm' or (new.t = 'h' and coalesce(new.sab, false)));

  if tg_op = 'INSERT' then
    new.creado_por := coalesce(u, new.creado_por); new.creado_rol := r; new.created_at := now();
    new.hist := '[]'::jsonb; new.foto := false; new.mail_at := null;
    if r is not null then
      if r = 'sucursal' then
        if new.k in ('P','SR') then raise exception 'Ese tipo lo registra solo el supervisor' using errcode = '42501'; end if;
        if new.k in ('OT','M') or (new.estado = 'sol' and new.k in ('IGSS','PAT')) then new.estado := 'sol';
        elsif new.k = 'NP' then new.estado := 'cst';
        else new.estado := 'rep'; end if;
      elsif r in ('admin','supervisor') then
        if new.k = 'NP' then new.estado := 'cst';
        elsif new.estado = 'sol' or new.k in ('OT','M') then new.estado := 'aut';   -- lo pide el mismo que autoriza
        else new.estado := 'rep'; end if;
      else
        raise exception 'Sin permiso para reportar ausencias' using errcode = '42501';
      end if;
    end if;
    if new.k = 'OT' and new.j is null then raise exception 'Escribe el motivo del permiso' using errcode = '22023'; end if;
    if new.estado = 'aut' and new.k = 'OT' then new.k := 'P'; end if;
    new.mot := null;
    return new;
  end if;

  -- UPDATE
  new.id := old.id; new.col_id := old.col_id; new.creado_por := old.creado_por; new.creado_rol := old.creado_rol;
  new.created_at := old.created_at; new.hist := old.hist;
  new.region := old.region; new.branch := old.branch;
  if new.foto and not old.foto and not exists (select 1 from public.pa_aus_foto f where f.aus_id = old.id) then new.foto := false; end if;
  if r is null then return new; end if;                 -- servicio / migraciones
  if r not in ('admin','supervisor','sucursal') then raise exception 'Sin permiso' using errcode = '42501'; end if;

  if old.estado = 'cst' and new.estado <> 'cst' then
    -- «No se ha presentado»: ya dio su motivo (E, IGSS, SUS, P u Otros → P) o no lo dio (AI)
    if new.k = 'OT' then new.k := 'P'; end if;
    if new.k not in ('E','IGSS','SUS','P','AI') then raise exception 'Elige el motivo final: Enfermedad, Cita IGSS, Suspensión IGSS, Permiso u Otros, o Ausencia injustificada' using errcode = '22023'; end if;
    if new.k <> 'AI' and new.j is null then raise exception 'Escribe el motivo que dio' using errcode = '22023'; end if;
    if new.k in ('E','IGSS','SUS') and not exists (select 1 from public.pa_aus_foto f where f.aus_id = old.id) then
      raise exception 'Agrega la foto de la constancia' using errcode = '22023'; end if;
    if r = 'sucursal' then new.ini := old.ini; new.fin := old.fin; new.t := old.t; new.h := old.h; new.sab := old.sab; end if;
    new.estado := 'rep'; new.mot := null; ev := case when new.k = 'AI' then 'sin_motivo' else 'motivo' end;
  elsif r = 'sucursal' then
    -- la sucursal solo anota que abrió el correo y adjunta la foto de su propio reporte
    new.k := old.k; new.ini := old.ini; new.fin := old.fin; new.t := old.t; new.h := old.h; new.sab := old.sab;
    new.j := old.j; new.estado := old.estado; new.mot := old.mot;
    if new.foto is distinct from old.foto and new.foto then ev := 'foto'; end if;
  elsif old.estado = 'sol' and new.estado in ('aut','rch') then
    if new.estado = 'rch' and new.mot is null then raise exception 'Escribe el motivo del rechazo' using errcode = '22023'; end if;
    if new.estado = 'aut' then new.mot := null; if new.k = 'OT' then new.k := 'P'; end if; end if;
    new.ini := old.ini; new.fin := old.fin; new.t := old.t; new.h := old.h; new.sab := old.sab; new.j := old.j;
    if new.estado = 'aut' then new.k := case when old.k = 'OT' then 'P' else old.k end; else new.k := old.k; end if;
    ev := case new.estado when 'aut' then 'autorizada' else 'rechazada' end;
  else
    -- corrección del supervisor (tipo, fechas o tiempo) con motivo obligatorio
    if new.estado is distinct from old.estado and not (old.estado = 'rch' and new.estado = 'rep') then new.estado := old.estado; end if;
    if new.k = 'NP' and old.k <> 'NP' then raise exception '«No se ha presentado» solo se usa al reportar' using errcode = '22023'; end if;
    if new.k = 'OT' then new.k := 'P'; end if;
    cambio := new.k is distinct from old.k or new.ini is distinct from old.ini or new.fin is distinct from old.fin
              or new.t is distinct from old.t or new.h is distinct from old.h;
    if cambio then
      if new.mot is null then raise exception 'Escribe el motivo de la corrección' using errcode = '22023'; end if;
      if old.estado in ('sol','rch') then new.estado := 'aut'; end if;
      ev := 'correccion';
    else
      new.mot := old.mot;
      if new.j is distinct from old.j then ev := 'justificacion'; end if;
    end if;
  end if;

  if ev is not null and ev <> 'foto' then
    new.hist := old.hist || jsonb_build_array(jsonb_build_object(
      'at', now(), 'por', u, 'rol', r, 'ev', ev,
      'de', old.k, 'dt', old.t, 'dd', old.ini, 'dh', old.fin, 'de_estado', old.estado,
      'a', new.k, 'at2', new.t, 'ad', new.ini, 'ah', new.fin, 'a_estado', new.estado,
      'mot', coalesce(new.mot, case when ev in ('motivo','sin_motivo') then new.j end)));
  end if;
  return new;
end $$;
drop trigger if exists pa_aus_guard_t on public.pa_aus;
create trigger pa_aus_guard_t before insert or update on public.pa_aus for each row execute function public.pa_aus_guard();

create or replace function public.pa_aus_foto_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  new.creado_por := coalesce(pa_uid(), new.creado_por); new.created_at := now();
  if tg_op = 'UPDATE' then new.aus_id := old.aus_id; end if;
  return new;
end $$;
drop trigger if exists pa_aus_foto_guard_t on public.pa_aus_foto;
create trigger pa_aus_foto_guard_t before insert or update on public.pa_aus_foto for each row execute function public.pa_aus_foto_guard();

create or replace function public.pa_aus_cfg_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  new.updated_at := now(); new.actualizado_por := coalesce(pa_uid(), new.actualizado_por);
  if tg_op = 'UPDATE' then new.region := old.region; end if;
  if jsonb_typeof(new.suc) <> 'object' then new.suc := '{}'::jsonb; end if;
  return new;
end $$;
drop trigger if exists pa_aus_cfg_guard_t on public.pa_aus_cfg;
create trigger pa_aus_cfg_guard_t before insert or update on public.pa_aus_cfg for each row execute function public.pa_aus_cfg_guard();

alter table public.pa_aus enable row level security;
alter table public.pa_aus_foto enable row level security;
alter table public.pa_aus_cfg enable row level security;
revoke all on public.pa_aus from public, anon, authenticated;
revoke all on public.pa_aus_foto from public, anon, authenticated;
revoke all on public.pa_aus_cfg from public, anon, authenticated;
grant select, insert, update on public.pa_aus to authenticated;
grant select, insert, update on public.pa_aus_foto to authenticated;
grant select, insert, update on public.pa_aus_cfg to authenticated;

drop policy if exists pa_aus_sel on public.pa_aus;
create policy pa_aus_sel on public.pa_aus for select to authenticated using (
  pa_role() in ('admin','visualizador')
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) is not null))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
drop policy if exists pa_aus_ins on public.pa_aus;
create policy pa_aus_ins on public.pa_aus for insert to authenticated with check (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);
drop policy if exists pa_aus_upd on public.pa_aus;
create policy pa_aus_upd on public.pa_aus for update to authenticated
using (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
) with check (
  pa_role() = 'admin'
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
  or (pa_role() = 'sucursal' and region = pa_region() and branch = pa_branch())
);

-- la foto sigue al reporte: quien puede ver/escribir el reporte (por las reglas de pa_aus) puede ver/escribir su foto
drop policy if exists pa_aus_foto_sel on public.pa_aus_foto;
create policy pa_aus_foto_sel on public.pa_aus_foto for select to authenticated using (
  exists (select 1 from public.pa_aus a where a.id = aus_id)
);
drop policy if exists pa_aus_foto_ins on public.pa_aus_foto;
create policy pa_aus_foto_ins on public.pa_aus_foto for insert to authenticated with check (
  pa_role() in ('admin','supervisor','sucursal') and exists (select 1 from public.pa_aus a where a.id = aus_id)
);
drop policy if exists pa_aus_foto_upd on public.pa_aus_foto;
create policy pa_aus_foto_upd on public.pa_aus_foto for update to authenticated
using (pa_role() in ('admin','supervisor','sucursal') and exists (select 1 from public.pa_aus a where a.id = aus_id))
with check (pa_role() in ('admin','supervisor','sucursal') and exists (select 1 from public.pa_aus a where a.id = aus_id));

drop policy if exists pa_aus_cfg_sel on public.pa_aus_cfg;
create policy pa_aus_cfg_sel on public.pa_aus_cfg for select to authenticated using (
  pa_role() in ('admin','visualizador')
  or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) is not null))
  or (pa_role() = 'sucursal' and region = pa_region())
);
drop policy if exists pa_aus_cfg_ins on public.pa_aus_cfg;
create policy pa_aus_cfg_ins on public.pa_aus_cfg for insert to authenticated with check (
  pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar'))
);
drop policy if exists pa_aus_cfg_upd on public.pa_aus_cfg;
create policy pa_aus_cfg_upd on public.pa_aus_cfg for update to authenticated
using (pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar')))
with check (pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar')));
-- (sin políticas de DELETE: nada se borra)
