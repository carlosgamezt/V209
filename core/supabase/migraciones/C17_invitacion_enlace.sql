-- NEXA CORE · C17 · invitación con ENLACE ÚNICO: el creador invita a un correo personal; se genera un enlace de un solo uso (vence según invitacion_dias, 7 por omisión)
-- que la persona abre y acepta con SU cuenta, aunque su correo de acceso sea otro (p. ej. @planes.sistegua.com). Aditivo e idempotente.
-- Seguridad: el enlace lleva un secreto aleatorio de 256 bits; en la base solo se guarda su huella SHA-256 (columna nueva, nula para las invitaciones anteriores).
-- Un solo uso (estado pendiente → aceptada), vence, solo empresas activas, queda auditado quién aceptó. Las funciones son SECURITY DEFINER porque core.* no es legible por authenticated
-- (mismo patrón que api.invitacion_aceptar, C06); cada una exige sesión viva (core.ctx) y la de creación exige plataforma maestro con aal2.
begin;
alter table core.invitaciones add column if not exists token_hash text;
create unique index if not exists invitaciones_token_uq on core.invitaciones (token_hash) where token_hash is not null;

create or replace function api.pla_invitar_enlace(p_empresa uuid, p_email text, p_roles jsonb default '[]'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; iid uuid; tok text; vence timestamptz;
begin
  u := core.exigir_plataforma(true);
  if not exists (select 1 from core.empresas where id = p_empresa and estado = 'activa') then raise exception 'CORE_EMPRESA_INACTIVA' using errcode = '22023'; end if;
  perform core.resolver_roles(p_empresa, p_roles);
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  vence := now() + make_interval(days => core.param('invitacion_dias')::int);
  insert into core.invitaciones (empresa_id, email, roles, invitado_por, expira_en, token_hash)
  values (p_empresa, lower(btrim(p_email)), coalesce(p_roles, '[]'::jsonb), u, vence, encode(sha256(convert_to(tok, 'UTF8')), 'hex')) returning id into iid;
  perform core.auditar(p_empresa, 'invitacion_creada', 'invitacion', iid::text, null, jsonb_build_object('roles', p_roles, 'enlace', true), 'plataforma');
  return jsonb_build_object('id', iid, 'token', tok, 'expira_en', vence);
end $$;

create or replace function core.invitacion_de_enlace(p_token text) returns core.invitaciones language sql stable security definer set search_path = '' as $$
  select i.* from core.invitaciones i join core.empresas e on e.id = i.empresa_id
  where p_token ~ '^[0-9a-f]{64}$' and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and e.estado = 'activa' limit 1
$$;

create or replace function api.invitacion_por_enlace(p_token text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; inv core.invitaciones%rowtype;
begin
  select * into c from core.ctx();
  inv := core.invitacion_de_enlace(p_token);
  if inv.id is null then return jsonb_build_object('estado', 'no_valida'); end if;
  if inv.estado <> 'pendiente' then return jsonb_build_object('estado', 'usada'); end if;
  if inv.expira_en <= now() then return jsonb_build_object('estado', 'vencida'); end if;
  return jsonb_build_object('estado', 'pendiente', 'id', inv.id, 'expira_en', inv.expira_en,
    'empresa', (select nombre_comercial from core.empresas where id = inv.empresa_id),
    'ya_es_miembro', exists (select 1 from core.membresias m where m.empresa_id = inv.empresa_id and m.user_id = c.o_user and m.estado = 'activa'),
    'roles', coalesce((select jsonb_agg(coalesce(r.nombre, x ->> 'codigo') || case when x ->> 'modulo' = 'core' then '' else ' de ' || coalesce(m.nombre, x ->> 'modulo') end)
                       from jsonb_array_elements(inv.roles) x left join core.modulos m on m.codigo = x ->> 'modulo'
                       left join core.roles r on r.modulo = x ->> 'modulo' and r.codigo = x ->> 'codigo' and r.empresa_id is null), '[]'::jsonb));
end $$;

create or replace function api.invitacion_aceptar_enlace(p_token text) returns uuid language plpgsql security definer set search_path = '' as $$
declare c record; inv core.invitaciones%rowtype; ids uuid[]; x uuid;
begin
  select * into c from core.ctx();
  inv := core.invitacion_de_enlace(p_token);
  if inv.id is null then raise exception 'CORE_INVITACION_NO_VALIDA' using errcode = '22023'; end if;
  select * into inv from core.invitaciones where id = inv.id and estado = 'pendiente' for update;
  if not found then raise exception 'CORE_INVITACION_USADA' using errcode = '22023'; end if;
  if inv.expira_en <= now() then update core.invitaciones set estado = 'vencida' where id = inv.id; raise exception 'CORE_INVITACION_VENCIDA' using errcode = '22023'; end if;
  insert into core.membresias (empresa_id, user_id, invitado_por) values (inv.empresa_id, c.o_user, inv.invitado_por)
  on conflict (empresa_id, user_id) do update set estado = 'activa', actualizado_en = now();
  ids := core.resolver_roles(inv.empresa_id, inv.roles);
  foreach x in array ids loop insert into core.membresia_roles (empresa_id, user_id, rol_id) values (inv.empresa_id, c.o_user, x) on conflict do nothing; end loop;
  update core.invitaciones set estado = 'aceptada', user_id = c.o_user, aceptada_en = now() where id = inv.id;
  perform core.auditar(inv.empresa_id, 'invitacion_aceptada', 'invitacion', inv.id::text, null, jsonb_build_object('user_id', c.o_user, 'enlace', true, 'correo_invitado', inv.email));
  perform core.evento('miembro_agregado', inv.empresa_id, null, jsonb_build_object('user_id', c.o_user));
  return inv.empresa_id;
end $$;

revoke all on function api.pla_invitar_enlace(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function api.invitacion_por_enlace(text) from public, anon, authenticated;
revoke all on function api.invitacion_aceptar_enlace(text) from public, anon, authenticated;
revoke all on function core.invitacion_de_enlace(text) from public, anon, authenticated;
grant execute on function api.pla_invitar_enlace(uuid, text, jsonb) to authenticated;
grant execute on function api.invitacion_por_enlace(text) to authenticated;
grant execute on function api.invitacion_aceptar_enlace(text) to authenticated;
commit;
