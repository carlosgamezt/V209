-- NEXA CORE · C09 · PASE DE MÓDULO: acceso transparente a módulos de OTROS proyectos (p. ej. FEL) sin contraseñas compartidas ni permisos enviados por el navegador.
-- Flujo: la persona (sesión viva de CORE) pide un pase con api.pase_emitir (de un solo uso, ≤ 60 s, ligado a persona+empresa+módulo+sesión y a un desafío PKCE del navegador) → el SERVIDOR del módulo lo canjea por una concesión
-- con core_sys.pase_canjear (a través de la pasarela firmada core-modulos) → CORE valida todo de nuevo y entrega los permisos REALES. La concesión es corta, renovable con revalidación y se revoca sola al cambiar permisos, estado, suscripción o sesión.
begin;
insert into core.parametros (clave, valor, descripcion) values
  ('pase_vida_segundos', 60, 'Vida de un pase de módulo (un solo uso)'),
  ('pase_max_por_minuto', 10, 'Máximo de pases que una persona puede pedir por minuto'),
  ('concesion_vida_minutos', 10, 'Vida de una concesión de módulo antes de renovarla (se revalida todo)'),
  ('concesion_max_horas', 8, 'Vida máxima de una concesión aunque se renueve'),
  ('nonce_ventana_segundos', 60, 'Tolerancia de reloj de las peticiones firmadas de los módulos')
on conflict (clave) do nothing;

create table if not exists core.modulo_claves (
  id uuid primary key default gen_random_uuid(), modulo text not null references core.modulos (codigo) on delete cascade, kid text not null check (kid ~ '^[a-zA-Z0-9_.-]{3,40}$'),
  clave_publica text not null check (clave_publica ~ '^[A-Za-z0-9_-]{43}$'),   -- Ed25519 (32 bytes) en base64url; la clave PRIVADA solo la tiene el servidor del módulo
  estado text not null default 'activa' check (estado in ('activa', 'revocada')), creada_en timestamptz not null default now(), vence_en timestamptz,
  unique (modulo, kid)
);
create table if not exists core.pases (
  id uuid primary key default gen_random_uuid(), hash text not null unique,   -- SHA-256 del pase: el pase en claro nunca se guarda
  user_id uuid not null, empresa_id uuid not null, modulo text not null, sesion_id uuid not null, desafio text not null, version_permisos text not null,
  estado text not null default 'emitido' check (estado in ('emitido', 'canjeado', 'reutilizado', 'revocado', 'vencido')),
  emitido_en timestamptz not null default now(), expira_en timestamptz not null, canjeado_en timestamptz
);
create index if not exists pases_user_idx on core.pases (user_id, emitido_en desc);
create table if not exists core.concesiones (
  id uuid primary key default gen_random_uuid(), pase_id uuid references core.pases (id), user_id uuid not null, empresa_id uuid not null, modulo text not null, sesion_id uuid not null,
  version_permisos text not null, creada_en timestamptz not null default now(), expira_en timestamptz not null, vence_max_en timestamptz not null,
  estado text not null default 'activa' check (estado in ('activa', 'revocada', 'vencida')), revocada_en timestamptz, motivo text
);
create index if not exists concesiones_activas_idx on core.concesiones (empresa_id, modulo, user_id) where estado = 'activa';
create table if not exists core.nonces (modulo text not null, kid text not null, nonce text not null, ts timestamptz not null default now(), primary key (modulo, kid, nonce));
alter table core.modulo_claves enable row level security;
alter table core.pases enable row level security;
alter table core.concesiones enable row level security;
alter table core.nonces enable row level security;

create or replace function core.hash_hex(p text) returns text language sql immutable security definer set search_path = '' as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create or replace function core.version_permisos(p_empresa uuid, p_user uuid, p_modulo text) returns text language sql stable security definer set search_path = '' as $$
  select core.hash_hex(coalesce(array_to_string(core.permisos_de(p_empresa, p_user, p_modulo), ','), '') || '|' || core.modulo_vigente(p_empresa, p_modulo)::text)
$$;
create or replace function core.sesion_viva_de(p_sesion uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.sessions s where s.id = p_sesion and s.user_id = p_user and (s.not_after is null or s.not_after > now()))
$$;
-- Revoca concesiones y pases pendientes (de una persona, de un módulo o de toda la empresa) y avisa a los módulos.
create or replace function core.revocar_concesiones(p_empresa uuid, p_user uuid, p_modulo text, p_motivo text) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  with c as (update core.concesiones set estado = 'revocada', revocada_en = now(), motivo = p_motivo
              where estado = 'activa' and empresa_id = p_empresa and (p_user is null or user_id = p_user) and (p_modulo is null or modulo = p_modulo) returning 1)
  select count(*) into n from c;
  update core.pases set estado = 'revocado' where estado = 'emitido' and empresa_id = p_empresa and (p_user is null or user_id = p_user) and (p_modulo is null or modulo = p_modulo);
  if n > 0 then
    perform core.auditar(p_empresa, 'accesos_revocados', 'concesion', coalesce(p_user::text, 'todas'), null, jsonb_build_object('motivo', p_motivo, 'modulo', p_modulo, 'cantidad', n));
    perform core.evento('acceso_revocado', p_empresa, p_modulo, jsonb_build_object('user_id', p_user, 'motivo', p_motivo));
  end if;
  return n;
end $$;

create or replace function api.pase_emitir(p_empresa uuid, p_modulo text, p_desafio text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; tok text; vida int := core.param('pase_vida_segundos')::int; m core.modulos%rowtype; perms text[];
begin
  select * into c from core.ctx();
  if p_desafio is null or p_desafio !~ '^[0-9a-f]{64}$' then raise exception 'CORE_DESAFIO_INVALIDO' using errcode = '22023'; end if;
  select * into m from core.modulos where codigo = p_modulo and estado <> 'retirado';
  if not found then raise exception 'CORE_MODULO_NO_DISPONIBLE' using errcode = '22023'; end if;
  if m.hospedaje <> 'remoto' then raise exception 'CORE_MODULO_LOCAL: este módulo usa la identidad de CORE directamente' using errcode = '22023'; end if;
  perms := core.permisos_de(p_empresa, c.o_user, p_modulo);   -- vacío si no es miembro activo, la empresa está inactiva o el módulo no está vigente: no se distingue
  if coalesce(array_length(perms, 1), 0) = 0 then raise exception 'CORE_SIN_ACCESO_AL_MODULO' using errcode = '42501'; end if;
  if (select count(*) from core.pases where user_id = c.o_user and emitido_en > now() - interval '1 minute') >= core.param('pase_max_por_minuto')::int then raise exception 'CORE_DEMASIADOS_PASES' using errcode = '54000'; end if;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into core.pases (hash, user_id, empresa_id, modulo, sesion_id, desafio, version_permisos, expira_en)
  values (core.hash_hex(tok), c.o_user, p_empresa, p_modulo, c.o_sesion, p_desafio, core.version_permisos(p_empresa, c.o_user, p_modulo), now() + make_interval(secs => vida));
  perform core.auditar(p_empresa, 'pase_emitido', 'pase', null, null, jsonb_build_object('modulo', p_modulo));
  return jsonb_build_object('pase', tok, 'expira_en', now() + make_interval(secs => vida), 'modulo', p_modulo);
end $$;

-- La persona cierra sus accesos a módulos (al salir de CORE o de un módulo).
create or replace function api.salir_de_modulos(p_empresa uuid default null, p_modulo text default null) returns int language plpgsql security definer set search_path = '' as $$
declare c record; n int := 0; e uuid;
begin
  select * into c from core.ctx();
  for e in select m.empresa_id from core.membresias m where m.user_id = c.o_user and (p_empresa is null or m.empresa_id = p_empresa) loop
    n := n + core.revocar_concesiones(e, c.o_user, p_modulo, 'salida_voluntaria');
  end loop;
  return n;
end $$;

create or replace function api.pla_modulo_clave_registrar(p_modulo text, p_kid text, p_clave_publica text, p_vence timestamptz default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  if not exists (select 1 from core.modulos where codigo = p_modulo and hospedaje = 'remoto') then raise exception 'CORE_MODULO_NO_REMOTO' using errcode = '22023'; end if;
  insert into core.modulo_claves (modulo, kid, clave_publica, vence_en) values (p_modulo, p_kid, p_clave_publica, p_vence);
  perform core.auditar(null, 'modulo_clave_registrada', 'modulo_clave', p_modulo || ':' || p_kid, null, jsonb_build_object('vence', p_vence));
end $$;
create or replace function api.pla_modulo_clave_revocar(p_modulo text, p_kid text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  update core.modulo_claves set estado = 'revocada' where modulo = p_modulo and kid = p_kid;
  if not found then raise exception 'CORE_CLAVE_INEXISTENTE' using errcode = '22023'; end if;
  perform core.auditar(null, 'modulo_clave_revocada', 'modulo_clave', p_modulo || ':' || p_kid, null, null);
end $$;

-- ====== servidor del módulo (core_sys; solo a través de la pasarela firmada) ======
-- Clave pública vigente del módulo (la pasarela la usa para verificar la firma ANTES de cualquier otra operación; no es secreta).
create or replace function core_sys.clave_obtener(p_modulo text, p_kid text) returns text language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  return (select c.clave_publica from core.modulo_claves c where c.modulo = p_modulo and c.kid = p_kid and c.estado = 'activa' and (c.vence_en is null or c.vence_en > now()));
end $$;

create or replace function core_sys.nonce_usar(p_modulo text, p_kid text, p_nonce text, p_ts timestamptz) returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform core.exigir_modulo(p_modulo);
  if p_nonce is null or length(p_nonce) < 16 or length(p_nonce) > 80 or abs(extract(epoch from (now() - p_ts))) > core.param('nonce_ventana_segundos') then return false; end if;
  delete from core.nonces where ctid in (select ctid from core.nonces where ts < now() - interval '10 minutes' limit 100);
  insert into core.nonces (modulo, kid, nonce) values (p_modulo, p_kid, p_nonce) on conflict do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function core_sys.pase_canjear(p_modulo text, p_pase text, p_verificador text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p core.pases%rowtype; perms text[]; cid uuid; al jsonb; us jsonb; em jsonb;
  vida int := core.param('concesion_vida_minutos')::int; maxh int := core.param('concesion_max_horas')::int;
begin
  perform core.exigir_modulo(p_modulo);
  select * into p from core.pases where hash = core.hash_hex(coalesce(p_pase, '')) for update;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'pase_invalido'); end if;
  if p.modulo <> p_modulo then   -- suplantación: otro módulo presenta un pase ajeno; se quema el pase y no se revela el motivo
    update core.pases set estado = 'revocado' where id = p.id;
    perform core.auditar(p.empresa_id, 'pase_de_otro_modulo', 'pase', p.id::text, null, jsonb_build_object('presentado_por', p_modulo, 'emitido_para', p.modulo), 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'pase_invalido');
  end if;
  if p.estado in ('canjeado', 'reutilizado') then   -- reutilización: se asume compromiso; se revocan los accesos derivados
    update core.pases set estado = 'reutilizado' where id = p.id;
    perform core.revocar_concesiones(p.empresa_id, p.user_id, p.modulo, 'pase_reutilizado');
    perform core.auditar(p.empresa_id, 'pase_reutilizado', 'pase', p.id::text, null, null, 'modulo:' || p_modulo);
    perform core.evento('pase_reutilizado', p.empresa_id, p.modulo, jsonb_build_object('user_id', p.user_id));
    return jsonb_build_object('ok', false, 'motivo', 'pase_reutilizado');
  end if;
  if p.estado <> 'emitido' then return jsonb_build_object('ok', false, 'motivo', 'pase_invalido'); end if;
  if p.expira_en <= now() then update core.pases set estado = 'vencido' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'pase_vencido'); end if;
  if core.hash_hex(coalesce(p_verificador, '')) <> p.desafio then   -- quien tiene el pase pero no el verificador del navegador: se quema el pase
    update core.pases set estado = 'revocado' where id = p.id;
    perform core.auditar(p.empresa_id, 'pase_verificador_incorrecto', 'pase', p.id::text, null, null, 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'verificador_incorrecto');
  end if;
  if not core.sesion_viva_de(p.sesion_id, p.user_id) then update core.pases set estado = 'revocado' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'sesion_terminada'); end if;
  perms := core.permisos_de(p.empresa_id, p.user_id, p.modulo);
  if coalesce(array_length(perms, 1), 0) = 0 then update core.pases set estado = 'revocado' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'sin_acceso'); end if;
  if core.version_permisos(p.empresa_id, p.user_id, p.modulo) <> p.version_permisos then update core.pases set estado = 'revocado' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'permisos_cambiaron'); end if;
  update core.pases set estado = 'canjeado', canjeado_en = now() where id = p.id;
  insert into core.concesiones (pase_id, user_id, empresa_id, modulo, sesion_id, version_permisos, expira_en, vence_max_en)
  values (p.id, p.user_id, p.empresa_id, p.modulo, p.sesion_id, p.version_permisos, now() + make_interval(mins => vida), now() + make_interval(hours => maxh)) returning id into cid;
  perform core.auditar(p.empresa_id, 'pase_canjeado', 'concesion', cid::text, null, jsonb_build_object('modulo', p.modulo), 'modulo:' || p_modulo);
  select m.alcance -> p.modulo into al from core.membresias m where m.empresa_id = p.empresa_id and m.user_id = p.user_id;
  select jsonb_build_object('id', pf.user_id, 'nombre', pf.nombre, 'email', u.email) into us from core.perfiles pf join auth.users u on u.id = pf.user_id where pf.user_id = p.user_id;
  select jsonb_build_object('id', e.id, 'nombre_comercial', e.nombre_comercial, 'razon_social', e.razon_social, 'nit', e.nit, 'pais', e.pais, 'moneda', e.moneda, 'zona_horaria', e.zona_horaria) into em from core.empresas e where e.id = p.empresa_id;
  return jsonb_build_object('ok', true, 'concesion', cid, 'modulo', p.modulo, 'usuario', us, 'empresa', em, 'permisos', to_jsonb(perms), 'alcance', coalesce(al, '{}'::jsonb),
    'expira_en', now() + make_interval(mins => vida), 'version_permisos', p.version_permisos);
end $$;

-- Revalida una concesión (y la renueva si p_renovar). Cualquier cambio de permisos, estado, suscripción o sesión la invalida.
create or replace function core_sys.concesion_verificar(p_modulo text, p_concesion uuid, p_renovar boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c core.concesiones%rowtype; perms text[]; nueva timestamptz; vida int := core.param('concesion_vida_minutos')::int;
begin
  perform core.exigir_modulo(p_modulo);
  select * into c from core.concesiones where id = p_concesion and modulo = p_modulo for update;
  if not found or c.estado <> 'activa' then return jsonb_build_object('ok', false, 'motivo', 'concesion_invalida'); end if;
  if c.expira_en <= now() then update core.concesiones set estado = 'vencida' where id = c.id; return jsonb_build_object('ok', false, 'motivo', 'concesion_vencida'); end if;
  if not core.sesion_viva_de(c.sesion_id, c.user_id) then
    update core.concesiones set estado = 'revocada', revocada_en = now(), motivo = 'sesion_terminada' where id = c.id;
    perform core.auditar(c.empresa_id, 'acceso_revocado', 'concesion', c.id::text, null, jsonb_build_object('motivo', 'sesion_terminada'), 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'sesion_terminada');
  end if;
  perms := core.permisos_de(c.empresa_id, c.user_id, c.modulo);
  if coalesce(array_length(perms, 1), 0) = 0 or core.version_permisos(c.empresa_id, c.user_id, c.modulo) <> c.version_permisos then
    update core.concesiones set estado = 'revocada', revocada_en = now(), motivo = 'permisos_o_estado_cambiaron' where id = c.id;
    perform core.auditar(c.empresa_id, 'acceso_revocado', 'concesion', c.id::text, null, jsonb_build_object('motivo', 'permisos_o_estado_cambiaron'), 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'permisos_cambiaron');
  end if;
  if p_renovar then
    if c.vence_max_en <= now() then update core.concesiones set estado = 'vencida' where id = c.id; return jsonb_build_object('ok', false, 'motivo', 'vida_maxima'); end if;
    nueva := least(now() + make_interval(mins => vida), c.vence_max_en);
    update core.concesiones set expira_en = nueva where id = c.id;
    perform core.auditar(c.empresa_id, 'concesion_renovada', 'concesion', c.id::text, null, null, 'modulo:' || p_modulo);
    return jsonb_build_object('ok', true, 'permisos', to_jsonb(perms), 'expira_en', nueva);
  end if;
  return jsonb_build_object('ok', true, 'permisos', to_jsonb(perms), 'expira_en', c.expira_en);
end $$;
commit;
