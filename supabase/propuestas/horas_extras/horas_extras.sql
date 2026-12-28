-- HORAS EXTRAS (propuesta, NO activa). Al autorizarse se mueve a supabase/auto/ para que «Publicar Supabase» la aplique.
-- Solo AGREGA objetos nuevos (no toca pa_docs, pa_profiles, pa_vac_col ni sus políticas). Se puede correr más de una vez.
-- Sirve para TODAS las regiones (nada fijo a una región). Solo horas: sin montos en quetzales.
-- Bonos y novedades van en un módulo aparte (no están aquí).
--
-- Tablas:
--   he_categorias  catálogo 1–8 (todas descuentan 0.5 h). Lo cambia solo el administrador.
--   he_revisores   usuarios con rol visualizador que revisan el consolidado (paso de Operaciones). Lo llena el administrador.
--   he_periodos    un registro por sucursal y mes con su estado: borrador → enviado → en_revision → aprobado (o devuelto).
--   he_dias        una fila por colaborador y día: tramos madrugada / almuerzo / nocturna, justificación y categorías.
--   he_consolidado un registro por región y mes: quién y cuándo revisó el supervisor y quién y cuándo revisó Operaciones.
--   he_dias_v      vista (security_invoker): cada día con su ausencia/permiso/vacaciones del mismo día (0 horas si es día completo).
--   he_resumen     vista (security_invoker) con reportadas, descontadas, autorizadas y factor por colaborador.
--   pa_suc_pref    prefijo del código temporal por sucursal (SJ → SJ1, SJ2…).
--   pa_mov         altas y bajas: la sucursal solicita, el supervisor valida (o registra directo); código temporal 2 meses.
--   he_almuerzo    horario de almuerzo de cada colaborador (una vez, editable); por omisión 13:00–13:30.
--   he_llenar_almuerzo(periodo): pone el almuerzo de cada colaborador activo de lunes a viernes (sin asuetos).
--   he_cambiar_almuerzo(col, desde, hasta): guarda el horario y lo aplica a los meses abiertos.
--
-- Seguridad en el servidor:
--   · RLS como pa_epp: la sucursal solo lo suyo; el supervisor su región (o la que tenga en «editar»); admin todo;
--     visualizador solo lee. Las firmas siguen en papel; aquí solo queda el registro de quién revisó y cuándo.
--   · Disparadores SECURITY INVOKER: horas calculadas en el servidor; quién y cuándo los pone el servidor;
--     la sucursal no toca categorías ni edita después de enviar; el supervisor solo cambia categorías.
--   · Borrar días: solo mientras el mes está en borrador o devuelto (lo enviado y aprobado no se borra).
-- Reversión: supabase/propuestas/horas_extras/reversion_horas_extras.sql (respalda antes de quitar).

-- ===== Catálogo de categorías =====
create table if not exists public.he_categorias (
  codigo      text primary key check (codigo ~ '^[1-9A-Q]$'),
  descripcion text not null,
  activo      boolean not null default true,
  updated_at  timestamptz not null default now()
);
insert into public.he_categorias (codigo, descripcion) values
  ('1','Ingreso tarde'),('2','No marcó salida'),('3','No marcó ingreso'),('4','Marcaje no coincide con reporte'),
  ('5','Reportaron asueto'),('6','Reportaron feriado'),('7','Faltó todo el día'),('8','Marcaje antes de hora de salida')
on conflict (codigo) do nothing;

-- ===== Revisores de Operaciones =====
create table if not exists public.he_revisores (
  user_id    text primary key,                       -- pa_profiles.user_id (rol visualizador)
  nombre     text,
  creado_por text,
  created_at timestamptz not null default now()
);
create or replace function public.he_es_revisor() returns boolean
language sql stable security invoker set search_path = public as $$
  select pa_role() = 'visualizador' and exists (select 1 from public.he_revisores r where r.user_id = pa_uid())
$$;

-- ===== Periodo por sucursal y mes =====
create table if not exists public.he_periodos (
  id           bigint generated always as identity primary key,
  region       text not null,
  branch       text not null,
  suc_cod      text,
  anio         int  not null check (anio between 2024 and 2100),
  mes          int  not null check (mes between 1 and 12),
  estado       text not null default 'borrador' check (estado in ('borrador','enviado','en_revision','devuelto','aprobado')),
  nota_super   text,
  creado_por   text,
  enviado_por  text, enviado_at  timestamptz,
  aprobado_por text, aprobado_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint he_periodos_uk unique (region, branch, anio, mes)
);
create index if not exists he_periodos_reg_idx on public.he_periodos (region, anio, mes);
create index if not exists he_periodos_upd_idx on public.he_periodos (updated_at);

-- ===== Días =====
create table if not exists public.he_dias (
  id           bigint generated always as identity primary key,
  periodo_id   bigint not null references public.he_periodos (id),
  region       text not null,
  branch       text not null,
  col_id       bigint references public.pa_vac_col (id),
  codigo       text not null,
  nombre       text not null,
  puesto       text,
  fecha        date not null,
  mad_desde time, mad_hasta time,
  alm_desde time, alm_hasta time,
  noc_desde time, noc_hasta time,
  h_mad        numeric(5,2) not null default 0,
  h_alm        numeric(5,2) not null default 0,
  h_noc        numeric(5,2) not null default 0,
  horas        numeric(5,2) not null default 0,
  programado   boolean not null default false,     -- diciembre 21–31: horas programadas, se ajustan en enero
  justificacion text,
  categorias   text[] not null default '{}',
  updated_por  text,
  updated_at   timestamptz not null default now(),
  constraint he_dias_uk unique (periodo_id, codigo, fecha),
  constraint he_dias_txt_chk check (length(trim(nombre)) between 2 and 120 and length(trim(codigo)) between 1 and 20
                                    and coalesce(length(justificacion), 0) <= 300)
);
create index if not exists he_dias_periodo_idx on public.he_dias (periodo_id);
create index if not exists he_dias_upd_idx on public.he_dias (updated_at);

-- ===== Consolidado por región y mes =====
create table if not exists public.he_consolidado (
  id          bigint generated always as identity primary key,
  region      text not null,
  anio        int  not null check (anio between 2024 and 2100),
  mes         int  not null check (mes between 1 and 12),
  sup_por     text, sup_at timestamptz,             -- revisó el supervisor
  ops_por     text, ops_at timestamptz,             -- revisó Operaciones
  updated_at  timestamptz not null default now(),
  constraint he_consolidado_uk unique (region, anio, mes)
);

-- ===== Guardias =====
create or replace function public.he_periodos_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role(); u text := pa_uid();
begin
  if tg_op = 'INSERT' then
    new.estado := 'borrador'; new.nota_super := null; new.creado_por := coalesce(u, new.creado_por);
    new.enviado_por := null; new.enviado_at := null; new.aprobado_por := null; new.aprobado_at := null;
    new.created_at := now(); new.updated_at := now();
    return new;
  end if;
  new.id := old.id; new.region := old.region; new.branch := old.branch; new.anio := old.anio; new.mes := old.mes;
  new.creado_por := old.creado_por; new.created_at := old.created_at; new.updated_at := now();
  new.enviado_por := old.enviado_por; new.enviado_at := old.enviado_at;
  new.aprobado_por := old.aprobado_por; new.aprobado_at := old.aprobado_at;
  if r is null then return new; end if;                -- rol de servicio / mantenimiento
  if new.estado = old.estado then
    if r not in ('admin','supervisor') then new.nota_super := old.nota_super; end if;
    return new;
  end if;
  if old.estado in ('borrador','devuelto') and new.estado = 'enviado' then
    new.enviado_por := u; new.enviado_at := now();
  elsif old.estado in ('enviado','en_revision') and new.estado = 'en_revision' and r in ('admin','supervisor') then
    null;
  elsif old.estado in ('enviado','en_revision') and new.estado = 'devuelto' and r in ('admin','supervisor') then
    if length(trim(coalesce(new.nota_super, ''))) < 3 then raise exception 'Devolver necesita una nota' using errcode = '22023'; end if;
  elsif old.estado in ('enviado','en_revision') and new.estado = 'aprobado' and r in ('admin','supervisor') then
    new.aprobado_por := u; new.aprobado_at := now(); new.nota_super := null;
  elsif old.estado = 'aprobado' and new.estado = 'en_revision' and r in ('admin','supervisor') then
    if exists (select 1 from public.he_consolidado c where c.region = old.region and c.anio = old.anio and c.mes = old.mes and c.sup_at is not null) then
      raise exception 'El consolidado ya fue revisado; no se reabre la sucursal' using errcode = '42501';
    end if;
    new.aprobado_por := null; new.aprobado_at := null;
  else
    raise exception 'Cambio de estado no permitido (% → %)', old.estado, new.estado using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists he_periodos_guard_t on public.he_periodos;
create trigger he_periodos_guard_t before insert or update on public.he_periodos for each row execute function public.he_periodos_guard();

create or replace function public.he_tramo(a time, b time) returns numeric
language plpgsql immutable set search_path = public as $$
begin
  if a is null and b is null then return 0; end if;
  if a is null or b is null then raise exception 'Cada tramo necesita desde y hasta' using errcode = '22023'; end if;
  if b = '00:00'::time then b := '24:00'::time; end if;      -- «hasta 24:00»
  if b <= a then raise exception 'Hasta debe ser mayor que desde (si cruza medianoche, siga el día siguiente desde 00:00)' using errcode = '22023'; end if;
  return round(extract(epoch from (b - a)) / 3600.0, 2);
end $$;

create or replace function public.he_dias_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role(); u text := pa_uid(); p record; c record;
begin
  select * into p from public.he_periodos where id = new.periodo_id;
  if not found then raise exception 'Periodo no encontrado' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and new.periodo_id <> old.periodo_id then raise exception 'No se cambia de periodo' using errcode = '42501'; end if;
  new.region := p.region; new.branch := p.branch; new.updated_por := coalesce(u, new.updated_por); new.updated_at := now();
  if new.fecha < make_date(p.anio, p.mes, 1) or new.fecha >= make_date(p.anio, p.mes, 1) + interval '1 month' then
    raise exception 'La fecha no es del mes del periodo' using errcode = '22023';
  end if;
  new.programado := (p.mes = 12 and extract(day from new.fecha) >= 21);
  if new.col_id is not null then
    select region, codigo, nombre, puesto, ingreso into c from public.pa_vac_col where id = new.col_id;
    if not found or c.region <> p.region then raise exception 'Colaborador de otra región' using errcode = '42501'; end if;
    new.codigo := c.codigo; new.nombre := c.nombre; new.puesto := coalesce(new.puesto, c.puesto);
    -- Solo se reporta desde la fecha de ingreso y hasta el último día laborado (baja validada).
    if tg_op = 'INSERT' or new.fecha is distinct from old.fecha or new.mad_desde is distinct from old.mad_desde
       or new.mad_hasta is distinct from old.mad_hasta or new.alm_desde is distinct from old.alm_desde or new.alm_hasta is distinct from old.alm_hasta
       or new.noc_desde is distinct from old.noc_desde or new.noc_hasta is distinct from old.noc_hasta then
      if c.ingreso is not null and new.fecha < c.ingreso then
        raise exception 'El colaborador ingresó el %; no se reportan horas antes', to_char(c.ingreso, 'DD/MM/YYYY') using errcode = '22023';
      end if;
      if exists (select 1 from public.pa_mov m where m.col_id = new.col_id and m.tipo = 'baja' and m.estado = 'val' and m.fecha < new.fecha) then
        raise exception 'El colaborador está de baja; no se reportan horas después de su último día' using errcode = '22023';
      end if;
    end if;
  end if;
  if r is not null and r <> 'admin' then
    if r = 'sucursal' then
      if p.estado not in ('borrador','devuelto') then raise exception 'El mes ya fue enviado; solo se edita si el supervisor lo devuelve' using errcode = '42501'; end if;
      new.categorias := case when tg_op = 'UPDATE' then old.categorias else '{}' end;
    elsif r = 'supervisor' then
      if tg_op = 'INSERT' then raise exception 'El supervisor no agrega días; solo marca categorías' using errcode = '42501'; end if;
      if p.estado not in ('enviado','en_revision') then raise exception 'Solo se marcan categorías en un mes enviado' using errcode = '42501'; end if;
      new.mad_desde := old.mad_desde; new.mad_hasta := old.mad_hasta; new.alm_desde := old.alm_desde; new.alm_hasta := old.alm_hasta;
      new.noc_desde := old.noc_desde; new.noc_hasta := old.noc_hasta; new.justificacion := old.justificacion;
      new.codigo := old.codigo; new.nombre := old.nombre; new.puesto := old.puesto; new.col_id := old.col_id; new.fecha := old.fecha;
    else
      raise exception 'Sin permiso' using errcode = '42501';
    end if;
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into new.categorias from unnest(new.categorias) x;
  if exists (select 1 from unnest(new.categorias) x where not exists (select 1 from public.he_categorias k where k.codigo = x and k.activo)) then
    raise exception 'Categoría no válida' using errcode = '22023';
  end if;
  new.h_mad := he_tramo(new.mad_desde, new.mad_hasta);
  new.h_alm := he_tramo(new.alm_desde, new.alm_hasta);
  new.h_noc := he_tramo(new.noc_desde, new.noc_hasta);
  new.horas := new.h_mad + new.h_alm + new.h_noc;
  return new;
end $$;
drop trigger if exists he_dias_guard_t on public.he_dias;
create trigger he_dias_guard_t before insert or update on public.he_dias for each row execute function public.he_dias_guard();

create or replace function public.he_consolidado_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role(); u text := pa_uid(); pend int;
begin
  if tg_op = 'INSERT' then new.sup_por := null; new.sup_at := null; new.ops_por := null; new.ops_at := null; new.updated_at := now(); return new; end if;
  new.id := old.id; new.region := old.region; new.anio := old.anio; new.mes := old.mes; new.updated_at := now();
  if r is null then return new; end if;
  -- paso del supervisor
  if new.sup_at is distinct from old.sup_at or new.sup_por is distinct from old.sup_por then
    if r not in ('admin','supervisor') then raise exception 'Solo el supervisor marca su revisión' using errcode = '42501'; end if;
    if old.ops_at is not null then raise exception 'Operaciones ya revisó' using errcode = '42501'; end if;
    if new.sup_at is not null then
      select count(*) into pend from public.he_periodos where region = old.region and anio = old.anio and mes = old.mes and estado <> 'aprobado';
      if pend > 0 then raise exception 'Faltan % sucursales por aprobar', pend using errcode = '42501'; end if;
      new.sup_por := u; new.sup_at := now();
    else new.sup_por := null; end if;
  else new.sup_por := old.sup_por; new.sup_at := old.sup_at; end if;
  -- paso de Operaciones
  if new.ops_at is distinct from old.ops_at or new.ops_por is distinct from old.ops_por then
    if not (r = 'admin' or he_es_revisor()) then raise exception 'Solo Operaciones marca esta revisión' using errcode = '42501'; end if;
    if new.ops_at is not null then
      if new.sup_at is null then raise exception 'Primero revisa el supervisor' using errcode = '42501'; end if;
      new.ops_por := u; new.ops_at := now();
    else new.ops_por := null; end if;
  else new.ops_por := old.ops_por; new.ops_at := old.ops_at; end if;
  return new;
end $$;
drop trigger if exists he_consolidado_guard_t on public.he_consolidado;
create trigger he_consolidado_guard_t before insert or update on public.he_consolidado for each row execute function public.he_consolidado_guard();

-- ===== Asuetos nacionales (sin almuerzo automático) =====
create or replace function public.he_pascua(y int) returns date
language plpgsql immutable set search_path = public as $$
declare a int := y % 19; b int := y / 100; c int := y % 100; d int := b / 4; e int := b % 4; f int := (b + 8) / 25;
        g int := (b - f + 1) / 3; h int := (19 * a + b - d - g + 15) % 30; i int := c / 4; k int := c % 4;
        l int := (32 + 2 * e + 2 * i - h - k) % 7; m int := (a + 11 * h + 22 * l) / 451;
begin
  return make_date(y, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
end $$;
create or replace function public.he_asueto(f date) returns text
language sql immutable set search_path = public as $$
  select case
    when to_char(f, 'MM-DD') = '01-01' then 'Año Nuevo'
    when f = he_pascua(extract(year from f)::int) - 3 then 'Jueves Santo'
    when f = he_pascua(extract(year from f)::int) - 2 then 'Viernes Santo'
    when to_char(f, 'MM-DD') = '05-01' then 'Día del Trabajo'
    when to_char(f, 'MM-DD') = '06-30' then 'Día del Ejército'
    when to_char(f, 'MM-DD') = '09-15' then 'Independencia'
    when to_char(f, 'MM-DD') = '10-20' then 'Revolución'
    when to_char(f, 'MM-DD') = '11-01' then 'Todos los Santos'
    when to_char(f, 'MM-DD') = '12-24' then '½ día Nochebuena'
    when to_char(f, 'MM-DD') = '12-25' then 'Navidad'
    when to_char(f, 'MM-DD') = '12-31' then '½ día Fin de año'
  end
$$;

-- ===== Asuetos generales y feriados por sucursal (siempre editables) =====
-- region/branch vacíos = ASUETO GENERAL (todas las sucursales); con region+branch = FERIADO de esa sucursal.
-- Se cargan los asuetos de ley de 2026 y 2027; el supervisor o el administrador los edita, agrega o desactiva (no se borran).
create table if not exists public.he_festivos (
  id          bigint generated always as identity primary key,
  fecha       date not null,
  nombre      text not null check (length(trim(nombre)) between 2 and 80),
  medio_dia   boolean not null default false,
  region      text,
  branch      text,
  activo      boolean not null default true,
  updated_por text,
  updated_at  timestamptz not null default now(),
  constraint he_festivos_alcance check ((region is null and branch is null) or (region is not null and branch is not null))
);
create unique index if not exists he_festivos_uq on public.he_festivos (fecha, coalesce(region, ''), coalesce(branch, ''));
create or replace function public.he_festivos_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role();
begin
  if r is not null and r <> 'admin' then
    if r <> 'supervisor' then raise exception 'Solo el supervisor edita asuetos y feriados' using errcode = '42501'; end if;
    if new.region is not null and not (new.region = pa_region() or pa_xmode(new.region) = 'editar') then
      raise exception 'Sucursal de otra región' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'UPDATE' then new.id := old.id; new.region := old.region; new.branch := old.branch; end if;
  new.updated_por := coalesce(pa_uid(), new.updated_por); new.updated_at := now();
  return new;
end $$;
drop trigger if exists he_festivos_guard_t on public.he_festivos;
create trigger he_festivos_guard_t before insert or update on public.he_festivos for each row execute function public.he_festivos_guard();
insert into public.he_festivos (fecha, nombre, medio_dia)
select f::date, he_asueto(f::date), to_char(f, 'MM-DD') in ('12-24','12-31')
  from generate_series('2026-01-01'::date, '2027-12-31'::date, interval '1 day') f
 where he_asueto(f::date) is not null
on conflict do nothing;
-- Nombre del asueto o feriado de ese día para esa sucursal (el feriado de la sucursal manda).
create or replace function public.he_festivo(f date, p_region text, p_branch text) returns text
language sql stable security invoker set search_path = public as $$
  select coalesce(
    (select 'Feriado: ' || x.nombre from public.he_festivos x where x.fecha = f and x.region = p_region and x.branch = p_branch and x.activo limit 1),
    (select x.nombre from public.he_festivos x where x.fecha = f and x.region is null and x.activo limit 1))
$$;

-- ===== Altas, bajas y código temporal (2 meses) =====
-- Prefijo de cada sucursal para el código temporal (San Juan = SJ → SJ1, SJ2…). Lo define el supervisor o el administrador.
create table if not exists public.pa_suc_pref (
  region      text not null,
  branch      text not null,
  prefijo     text not null check (prefijo ~ '^[A-Z]{1,4}$'),
  siguiente   int  not null default 1 check (siguiente >= 1),
  updated_por text,
  updated_at  timestamptz not null default now(),
  primary key (region, branch),
  constraint pa_suc_pref_uk unique (region, prefijo)
);
-- Movimientos de personal: una fila por alta o baja.
--   La sucursal SOLICITA (estado sol) y el supervisor VALIDA (val) o rechaza (rch, con motivo).
--   El supervisor o el administrador registran directo (queda val sin pedir autorización).
--   Al validar un alta se crea el colaborador en pa_vac_col con el código temporal (prefijo + correlativo).
--   El código temporal dura 2 meses desde el ingreso (vence = ingreso + 2 meses). Al escribir el código oficial
--   se cambia en pa_vac_col; como Horas extras, Vacaciones y Ausencias usan col_id, todo queda con el código nuevo.
--   Al validar una baja el colaborador queda inactivo; desde el día siguiente no se le llena almuerzo.
create table if not exists public.pa_mov (
  id             bigint generated always as identity primary key,
  tipo           text not null check (tipo in ('alta','baja')),
  estado         text not null default 'sol' check (estado in ('sol','val','rch')),
  region         text not null,
  branch         text not null,
  col_id         bigint references public.pa_vac_col (id),
  nombre         text not null,
  puesto         text,
  fecha          date not null,                    -- alta: fecha de ingreso · baja: último día laborado
  motivo         text check (motivo is null or motivo in ('Renuncia','Despido','Abandono de labores','No pasó periodo de prueba','Traslado','Reestructuración','Otro')),
  obs            text check (obs is null or length(obs) <= 300),
  cod_tmp        text,
  vence          date,
  cod_ofi        text,
  ofi_por        text, ofi_at timestamptz,
  motivo_rch     text check (motivo_rch is null or length(motivo_rch) <= 300),
  solicitado_por text,
  validado_por   text, validado_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint pa_mov_nom_chk check (length(trim(nombre)) between 3 and 120),
  constraint pa_mov_baja_chk check (tipo = 'alta' or (col_id is not null and motivo is not null))
);
create index if not exists pa_mov_reg_idx on public.pa_mov (region, branch, fecha);
create index if not exists pa_mov_col_idx on public.pa_mov (col_id);
create index if not exists pa_mov_upd_idx on public.pa_mov (updated_at);

create or replace function public.pa_suc_pref_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  new.prefijo := upper(trim(new.prefijo)); new.updated_por := coalesce(pa_uid(), new.updated_por); new.updated_at := now();
  if tg_op = 'UPDATE' then new.region := old.region; new.branch := old.branch; end if;
  return new;
end $$;
drop trigger if exists pa_suc_pref_guard_t on public.pa_suc_pref;
create trigger pa_suc_pref_guard_t before insert or update on public.pa_suc_pref for each row execute function public.pa_suc_pref_guard();

create or replace function public.pa_mov_aplicar(m public.pa_mov) returns public.pa_mov
language plpgsql security invoker set search_path = public as $$
declare pf record; nid bigint;
begin
  if m.tipo = 'alta' then
    select * into pf from public.pa_suc_pref where region = m.region and branch = m.branch for update;
    if not found then raise exception 'Falta el prefijo de la sucursal % para el código temporal', m.branch using errcode = '22023'; end if;
    m.cod_tmp := pf.prefijo || pf.siguiente;
    update public.pa_suc_pref set siguiente = siguiente + 1 where region = m.region and branch = m.branch;
    insert into public.pa_vac_col (region, branch, codigo, nombre, puesto, ingreso)
      values (m.region, m.branch, m.cod_tmp, m.nombre, m.puesto, m.fecha) returning id into nid;
    m.col_id := nid; m.vence := (m.fecha + interval '2 months')::date;
  else
    update public.pa_vac_col set activo = false where id = m.col_id;
    if not found then raise exception 'No se pudo dar de baja al colaborador' using errcode = '42501'; end if;
  end if;
  m.estado := 'val'; m.validado_por := pa_uid(); m.validado_at := now();
  return m;
end $$;

create or replace function public.pa_mov_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare r text := pa_role(); u text := pa_uid(); c record;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.solicitado_por := coalesce(u, new.solicitado_por); new.created_at := now();
    new.cod_tmp := null; new.vence := null; new.cod_ofi := null; new.ofi_por := null; new.ofi_at := null;
    new.validado_por := null; new.validado_at := null; new.motivo_rch := null;
    if new.tipo = 'baja' then
      select region, branch, nombre, puesto, activo into c from public.pa_vac_col where id = new.col_id;
      if not found then raise exception 'Colaborador no encontrado' using errcode = '42501'; end if;
      if not c.activo then raise exception 'El colaborador ya está de baja' using errcode = '22023'; end if;
      new.region := c.region; new.branch := c.branch; new.nombre := c.nombre; new.puesto := c.puesto;
    else
      new.col_id := null;
      if new.fecha < current_date - 90 then raise exception 'La fecha de ingreso es muy antigua' using errcode = '22023'; end if;
    end if;
    if r = 'sucursal' then new.estado := 'sol'; return new; end if;
    if r in ('admin','supervisor') then new.estado := 'sol'; return pa_mov_aplicar(new); end if;
    if r is null then return new; end if;
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  -- UPDATE: lo que nunca cambia
  new.id := old.id; new.tipo := old.tipo; new.region := old.region; new.branch := old.branch; new.col_id := old.col_id;
  new.solicitado_por := old.solicitado_por; new.created_at := old.created_at; new.cod_tmp := old.cod_tmp; new.vence := old.vence;
  new.validado_por := old.validado_por; new.validado_at := old.validado_at; new.ofi_por := old.ofi_por; new.ofi_at := old.ofi_at;
  if r is null then return new; end if;
  if r not in ('admin','supervisor') then raise exception 'Solo el supervisor valida' using errcode = '42501'; end if;
  if old.estado = 'rch' then raise exception 'La solicitud fue rechazada' using errcode = '42501'; end if;
  if old.estado = 'sol' then
    if new.estado = 'val' then
      new.cod_ofi := null; new.motivo_rch := null; return pa_mov_aplicar(new);
    elsif new.estado = 'rch' then
      if length(trim(coalesce(new.motivo_rch, ''))) < 3 then raise exception 'El rechazo necesita un motivo' using errcode = '22023'; end if;
      new.cod_ofi := null; return new;
    end if;
    new.cod_ofi := null; return new;                -- sigue pendiente (corrige nombre, puesto, fecha o motivo)
  end if;
  -- validada: solo se escribe el código oficial (una vez) en un alta
  new.estado := 'val'; new.nombre := old.nombre; new.puesto := old.puesto; new.fecha := old.fecha; new.motivo := old.motivo;
  new.obs := old.obs; new.motivo_rch := old.motivo_rch;
  if new.cod_ofi is distinct from old.cod_ofi then
    if old.tipo <> 'alta' or old.cod_ofi is not null then raise exception 'El código oficial ya fue asignado' using errcode = '42501'; end if;
    new.cod_ofi := trim(new.cod_ofi);
    if new.cod_ofi !~ '^[0-9A-Za-z-]{1,20}$' then raise exception 'Código oficial no válido' using errcode = '22023'; end if;
    update public.pa_vac_col set codigo = new.cod_ofi where id = old.col_id;
    if not found then raise exception 'No se pudo cambiar el código' using errcode = '42501'; end if;
    new.ofi_por := u; new.ofi_at := now();
  end if;
  return new;
end $$;
drop trigger if exists pa_mov_guard_t on public.pa_mov;
create trigger pa_mov_guard_t before insert or update on public.pa_mov for each row execute function public.pa_mov_guard();

-- Si después de llenar el mes se agrega un asueto o feriado, la pantalla de la sucursal llama esto al abrir el mes:
-- quita el almuerzo automático de esos días (solo si sigue igual al horario del colaborador; no toca lo escrito a mano).
create or replace function public.he_quitar_almuerzo_festivo(p_periodo bigint)
returns int language plpgsql security invoker set search_path = public as $$
declare n int;
begin
  update public.he_dias d set alm_desde = null, alm_hasta = null
    from public.he_periodos p
   where p.id = p_periodo and d.periodo_id = p.id and p.estado in ('borrador','devuelto')
     and d.alm_desde is not null and he_festivo(d.fecha, d.region, d.branch) is not null
     and (d.alm_desde, d.alm_hasta) = (select coalesce(h.desde, '13:00'), coalesce(h.hasta, '13:30')
                                         from (select 1) z left join public.he_almuerzo h on h.col_id = d.col_id);
  get diagnostics n = row_count;
  return n;
end $$;

-- ===== Horario de almuerzo de cada colaborador (se pone una vez, editable) =====
create table if not exists public.he_almuerzo (
  col_id      bigint primary key references public.pa_vac_col (id),
  region      text not null,
  branch      text not null,
  desde       time not null default '13:00',
  hasta       time not null default '13:30',
  updated_por text,
  updated_at  timestamptz not null default now(),
  constraint he_almuerzo_chk check (hasta > desde and hasta - desde <= interval '2 hours')
);
create or replace function public.he_almuerzo_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare c record;
begin
  select region, branch into c from public.pa_vac_col where id = new.col_id;
  if not found then raise exception 'Colaborador no encontrado' using errcode = '42501'; end if;
  new.region := c.region; new.branch := c.branch; new.updated_por := coalesce(pa_uid(), new.updated_por); new.updated_at := now();
  return new;
end $$;
drop trigger if exists he_almuerzo_guard_t on public.he_almuerzo;
create trigger he_almuerzo_guard_t before insert or update on public.he_almuerzo for each row execute function public.he_almuerzo_guard();
-- Cambia el horario y lo aplica a los meses abiertos (borrador/devuelto): solo a los días que tenían el horario anterior
-- (no toca días que la sucursal cambió a mano ni meses ya enviados).
create or replace function public.he_cambiar_almuerzo(p_col bigint, p_desde time, p_hasta time)
returns int language plpgsql security invoker set search_path = public as $$
declare od time := '13:00'; oh time := '13:30'; n int;
begin
  select desde, hasta into od, oh from public.he_almuerzo where col_id = p_col;
  if not found then od := '13:00'; oh := '13:30'; end if;
  insert into public.he_almuerzo (col_id, region, branch, desde, hasta) values (p_col, '-', '-', p_desde, p_hasta)
    on conflict (col_id) do update set desde = excluded.desde, hasta = excluded.hasta;
  update public.he_dias d set alm_desde = p_desde, alm_hasta = p_hasta
   where d.col_id = p_col and d.alm_desde = od and d.alm_hasta = oh
     and exists (select 1 from public.he_periodos p where p.id = d.periodo_id and p.estado in ('borrador','devuelto'));
  get diagnostics n = row_count;
  return n;
end $$;

-- ===== Almuerzo automático (lunes a viernes del mes, cada colaborador activo de la sucursal) =====
-- Una sola llamada al abrir el mes (o al agregar a alguien). No pisa lo que ya existe. Respeta RLS y el disparador:
-- solo funciona en borrador/devuelto y para la sucursal de quien llama. Desde el ingreso del colaborador.
create or replace function public.he_llenar_almuerzo(p_periodo bigint)
returns int language plpgsql security invoker set search_path = public as $$
declare p record; n int;
begin
  select * into p from public.he_periodos where id = p_periodo;
  if not found then raise exception 'Periodo no encontrado' using errcode = '42501'; end if;
  insert into public.he_dias (periodo_id, region, branch, col_id, codigo, nombre, puesto, fecha, alm_desde, alm_hasta)
  select p.id, p.region, p.branch, c.id, c.codigo, c.nombre, c.puesto, f::date, coalesce(h.desde, '13:00'), coalesce(h.hasta, '13:30')
  from public.pa_vac_col c
  left join public.he_almuerzo h on h.col_id = c.id
  cross join generate_series(make_date(p.anio, p.mes, 1), make_date(p.anio, p.mes, 1) + interval '1 month' - interval '1 day', interval '1 day') f
  where c.region = p.region and c.branch = p.branch
    and (c.activo or exists (select 1 from public.pa_mov m where m.col_id = c.id and m.tipo = 'baja' and m.estado = 'val'))
    and not exists (select 1 from public.pa_mov m where m.col_id = c.id and m.tipo = 'baja' and m.estado = 'val' and m.fecha < f::date)
    and extract(isodow from f) between 1 and 5
    and he_festivo(f::date, p.region, p.branch) is null
    and (c.ingreso is null or c.ingreso <= f::date)
  on conflict (periodo_id, codigo, fecha) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ===== Días con ausencia (Ausencias STG y Vacaciones STG) =====
-- Un día con ausencia o permiso de DÍA COMPLETO (reportado, autorizado o esperando motivo) o con vacaciones
-- programadas/confirmadas cuenta 0 horas y lleva la observación. Medio día u horas: solo la observación.
-- No se toca pa_aus ni pa_vac: se cruzan al leer.
create or replace view public.he_dias_v with (security_invoker = true) as
select d.*,
       a.k as aus_k, a.t as aus_t, he_festivo(d.fecha, d.region, d.branch) as festivo,
       case
         when fr.o is not null then fr.o
         when v.id is not null then 'Vacaciones'
         when a.id is not null then
           (case a.k when 'P' then 'Permiso' when 'OT' then 'Permiso' when 'IGSS' then 'Cita IGSS' when 'PAT' then 'Nacimiento de hijo'
                     when 'M' then 'Matrimonio' when 'NP' then 'No se ha presentado' when 'E' then 'Enfermedad' when 'SUS' then 'Suspensión IGSS'
                     when 'AI' then 'Ausencia injustificada' when 'R' then 'Retraso' when 'SR' then 'Suspensión RR. HH.' end)
           || case when a.t = 'm' then ' (medio día)' when a.t = 'h' then ' (' || coalesce(a.h, 'horas') || ')' else '' end
           || case when coalesce(nullif(trim(a.j), ''), nullif(trim(a.mot), '')) is not null
                   then ': ' || left(coalesce(nullif(trim(a.mot), ''), a.j), 120) else '' end
       end as aus_obs,
       (fr.o is not null or v.id is not null or (a.id is not null and a.t = 'd' and a.k <> 'R')) as ausente,
       case when fr.o is not null or v.id is not null or (a.id is not null and a.t = 'd' and a.k <> 'R') then 0 else d.horas end as horas_ef,
       case when fr.o is not null or v.id is not null or (a.id is not null and a.t = 'd' and a.k <> 'R') then 0 else d.h_mad end as h_mad_ef,
       case when fr.o is not null or v.id is not null or (a.id is not null and a.t = 'd' and a.k <> 'R') then 0 else d.h_alm end as h_alm_ef,
       case when fr.o is not null or v.id is not null or (a.id is not null and a.t = 'd' and a.k <> 'R') then 0 else d.h_noc end as h_noc_ef
from public.he_dias d
left join lateral (
  select x.* from public.pa_aus x
  where x.col_id = d.col_id and d.fecha between x.ini and x.fin and x.estado in ('rep','aut','cst')
  order by (x.t = 'd') desc, x.id desc limit 1
) a on true
left join lateral (
  select y.id from public.pa_vac y
  where y.col_id = d.col_id and y.estado in ('pro','con') and y.goce > 0 and d.fecha between y.ini and y.fin limit 1
) v on true
left join lateral (
  select case when ci.ingreso is not null and d.fecha < ci.ingreso then 'Antes del ingreso'
              when exists (select 1 from public.pa_mov m where m.col_id = d.col_id and m.tipo = 'baja' and m.estado = 'val' and m.fecha < d.fecha)
              then 'Dado de baja' end as o
  from public.pa_vac_col ci where ci.id = d.col_id
) fr on true;

-- ===== Resumen por colaborador (cálculo en PostgreSQL, ya sin los días ausentes) =====
create or replace view public.he_resumen with (security_invoker = true) as
select d.periodo_id, d.region, d.branch, p.anio, p.mes, p.estado, d.col_id,
       coalesce(max(c.codigo), max(d.codigo)) as codigo, coalesce(max(c.nombre), max(d.nombre)) as nombre, max(d.puesto) as puesto,
       sum(d.horas_ef) as h_reportadas, sum(d.h_mad_ef) as h_madrugada, sum(d.h_alm_ef) as h_almuerzo, sum(d.h_noc_ef) as h_nocturna,
       sum(cardinality(d.categorias)) as n_categorias,
       least(sum(cardinality(d.categorias)) * 0.5, sum(d.horas_ef)) as h_descontadas,
       sum(d.horas_ef) - least(sum(cardinality(d.categorias)) * 0.5, sum(d.horas_ef)) as h_autorizadas,
       case when sum(d.horas_ef) > 0 then round((sum(d.horas_ef) - least(sum(cardinality(d.categorias)) * 0.5, sum(d.horas_ef))) / sum(d.horas_ef), 4) else 1 end as factor,
       count(*) filter (where d.ausente) as dias_ausente,
       string_agg(to_char(d.fecha, 'DD') || ' ' || d.aus_obs, ' | ' order by d.fecha) filter (where d.aus_obs is not null) as ausencias,
       bool_or(d.programado) as tiene_programado
from public.he_dias_v d join public.he_periodos p on p.id = d.periodo_id
left join public.pa_vac_col c on c.id = d.col_id
group by d.periodo_id, d.region, d.branch, p.anio, p.mes, p.estado, d.col_id, case when d.col_id is null then d.codigo end;

-- ===== RLS =====
alter table public.he_categorias  enable row level security;
alter table public.he_revisores   enable row level security;
alter table public.he_periodos    enable row level security;
alter table public.he_dias        enable row level security;
alter table public.he_consolidado enable row level security;
alter table public.pa_suc_pref    enable row level security;
alter table public.pa_mov         enable row level security;
alter table public.he_almuerzo    enable row level security;
alter table public.he_festivos    enable row level security;
revoke all on public.pa_suc_pref, public.pa_mov, public.he_almuerzo, public.he_festivos from public, anon, authenticated;
revoke all on public.he_categorias, public.he_revisores, public.he_periodos, public.he_dias, public.he_consolidado, public.he_resumen, public.he_dias_v from public, anon, authenticated;

-- Supabase (cambio del 30-oct-2026): toda tabla nueva necesita GRANT explícito en el mismo SQL.
grant select, insert, update on public.he_categorias, public.he_revisores, public.he_periodos, public.he_consolidado to authenticated;
grant select, insert, update, delete on public.he_dias to authenticated;
grant select, insert, update on public.pa_suc_pref, public.pa_mov, public.he_almuerzo, public.he_festivos to authenticated;
grant all on public.pa_suc_pref, public.pa_mov, public.he_almuerzo, public.he_festivos to service_role;
grant execute on function public.he_festivo(date, text, text) to authenticated, service_role;
grant execute on function public.he_quitar_almuerzo_festivo(bigint) to authenticated, service_role;
revoke execute on function public.he_quitar_almuerzo_festivo(bigint) from public, anon;
grant execute on function public.he_cambiar_almuerzo(bigint, time, time) to authenticated, service_role;
revoke execute on function public.he_cambiar_almuerzo(bigint, time, time) from public, anon;
grant usage, select on sequence public.pa_mov_id_seq to authenticated, service_role;
grant select on public.he_resumen, public.he_dias_v to authenticated;
grant all on public.he_categorias, public.he_revisores, public.he_periodos, public.he_dias, public.he_consolidado to service_role;
grant select on public.he_resumen, public.he_dias_v to service_role;
grant usage, select on sequence public.he_periodos_id_seq, public.he_dias_id_seq, public.he_consolidado_id_seq to authenticated, service_role;
grant execute on function public.he_es_revisor(), public.he_tramo(time, time), public.he_pascua(int), public.he_asueto(date), public.he_llenar_almuerzo(bigint) to authenticated, service_role;
revoke execute on function public.he_llenar_almuerzo(bigint) from public, anon;

-- quién ve (mismo alcance que pa_epp)
create or replace function public.he_ve(p_region text, p_branch text) returns boolean
language sql stable security invoker set search_path = public as $$
  select pa_role() in ('admin','visualizador')
      or (pa_role() = 'supervisor' and (p_region = pa_region() or pa_xmode(p_region) is not null))
      or (pa_role() = 'sucursal' and p_region = pa_region() and p_branch = pa_branch())
$$;
create or replace function public.he_edita(p_region text, p_branch text) returns boolean
language sql stable security invoker set search_path = public as $$
  select pa_role() = 'admin'
      or (pa_role() = 'supervisor' and (p_region = pa_region() or pa_xmode(p_region) = 'editar'))
      or (pa_role() = 'sucursal' and p_region = pa_region() and p_branch = pa_branch())
$$;
grant execute on function public.he_ve(text, text), public.he_edita(text, text) to authenticated, service_role;

drop policy if exists he_cat_sel on public.he_categorias;
create policy he_cat_sel on public.he_categorias for select to authenticated using (pa_role() is not null);
drop policy if exists he_cat_ins on public.he_categorias;
create policy he_cat_ins on public.he_categorias for insert to authenticated with check (pa_role() = 'admin');
drop policy if exists he_cat_upd on public.he_categorias;
create policy he_cat_upd on public.he_categorias for update to authenticated using (pa_role() = 'admin') with check (pa_role() = 'admin');

drop policy if exists he_rev_sel on public.he_revisores;
create policy he_rev_sel on public.he_revisores for select to authenticated using (pa_role() = 'admin' or user_id = pa_uid());
drop policy if exists he_rev_ins on public.he_revisores;
create policy he_rev_ins on public.he_revisores for insert to authenticated with check (pa_role() = 'admin');
drop policy if exists he_rev_upd on public.he_revisores;
create policy he_rev_upd on public.he_revisores for update to authenticated using (pa_role() = 'admin') with check (pa_role() = 'admin');

drop policy if exists he_per_sel on public.he_periodos;
create policy he_per_sel on public.he_periodos for select to authenticated using (he_ve(region, branch));
drop policy if exists he_per_ins on public.he_periodos;
create policy he_per_ins on public.he_periodos for insert to authenticated with check (he_edita(region, branch));
drop policy if exists he_per_upd on public.he_periodos;
create policy he_per_upd on public.he_periodos for update to authenticated using (he_edita(region, branch)) with check (he_edita(region, branch));

drop policy if exists he_dia_sel on public.he_dias;
create policy he_dia_sel on public.he_dias for select to authenticated using (he_ve(region, branch));
drop policy if exists he_dia_ins on public.he_dias;
create policy he_dia_ins on public.he_dias for insert to authenticated with check (he_edita(region, branch));
drop policy if exists he_dia_upd on public.he_dias;
create policy he_dia_upd on public.he_dias for update to authenticated using (he_edita(region, branch)) with check (he_edita(region, branch));
drop policy if exists he_dia_del on public.he_dias;
create policy he_dia_del on public.he_dias for delete to authenticated using (
  he_edita(region, branch)
  and exists (select 1 from public.he_periodos p where p.id = periodo_id and p.estado in ('borrador','devuelto'))
);

drop policy if exists he_con_sel on public.he_consolidado;
create policy he_con_sel on public.he_consolidado for select to authenticated using (
  pa_role() in ('admin','visualizador') or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) is not null))
);
drop policy if exists he_con_ins on public.he_consolidado;
create policy he_con_ins on public.he_consolidado for insert to authenticated with check (
  pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar')) or he_es_revisor()
);
drop policy if exists he_con_upd on public.he_consolidado;
create policy he_con_upd on public.he_consolidado for update to authenticated
using (pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar')) or he_es_revisor())
with check (pa_role() = 'admin' or (pa_role() = 'supervisor' and (region = pa_region() or pa_xmode(region) = 'editar')) or he_es_revisor());
drop policy if exists pa_pref_sel on public.pa_suc_pref;
create policy pa_pref_sel on public.pa_suc_pref for select to authenticated using (he_ve(region, branch));
drop policy if exists pa_pref_ins on public.pa_suc_pref;
create policy pa_pref_ins on public.pa_suc_pref for insert to authenticated with check (pa_role() <> 'sucursal' and he_edita(region, branch));
drop policy if exists pa_pref_upd on public.pa_suc_pref;
create policy pa_pref_upd on public.pa_suc_pref for update to authenticated using (pa_role() <> 'sucursal' and he_edita(region, branch)) with check (pa_role() <> 'sucursal' and he_edita(region, branch));

drop policy if exists pa_mov_sel on public.pa_mov;
create policy pa_mov_sel on public.pa_mov for select to authenticated using (he_ve(region, branch));
drop policy if exists pa_mov_ins on public.pa_mov;
create policy pa_mov_ins on public.pa_mov for insert to authenticated with check (he_edita(region, branch));
drop policy if exists pa_mov_upd on public.pa_mov;
create policy pa_mov_upd on public.pa_mov for update to authenticated using (pa_role() <> 'sucursal' and he_edita(region, branch)) with check (pa_role() <> 'sucursal' and he_edita(region, branch));

drop policy if exists he_alm_sel on public.he_almuerzo;
create policy he_alm_sel on public.he_almuerzo for select to authenticated using (he_ve(region, branch));
drop policy if exists he_alm_ins on public.he_almuerzo;
create policy he_alm_ins on public.he_almuerzo for insert to authenticated with check (he_edita(region, branch));
drop policy if exists he_alm_upd on public.he_almuerzo;
create policy he_alm_upd on public.he_almuerzo for update to authenticated using (he_edita(region, branch)) with check (he_edita(region, branch));

drop policy if exists he_fes_sel on public.he_festivos;
create policy he_fes_sel on public.he_festivos for select to authenticated using (region is null or he_ve(region, branch));
drop policy if exists he_fes_ins on public.he_festivos;
create policy he_fes_ins on public.he_festivos for insert to authenticated with check (pa_role() in ('admin','supervisor') and (region is null or he_edita(region, branch)));
drop policy if exists he_fes_upd on public.he_festivos;
create policy he_fes_upd on public.he_festivos for update to authenticated using (pa_role() in ('admin','supervisor') and (region is null or he_edita(region, branch))) with check (pa_role() in ('admin','supervisor') and (region is null or he_edita(region, branch)));

-- (sin DELETE en movimientos, horarios, asuetos, prefijos, periodos, consolidado, categorías ni revisores: nada de eso se borra)
