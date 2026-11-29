-- NEXA CORE · C14 · PRIVILEGIOS MÍNIMOS del esquema public (NEXA) y fin de la «exposición automática» de objetos nuevos.
-- Aplica el mínimo privilegio SIN tocar RLS, políticas, datos ni lo que la app usa: a authenticated se le retiran solo TRUNCATE/REFERENCES/TRIGGER/MAINTAIN (la Data API no los usa); a anon se le retira todo sobre tablas
-- (todas las políticas de NEXA son para authenticated); las funciones ejecutables por anon/público pasan a authenticated y service_role. Cada lote guarda en core.respaldo_privilegios lo que había, para REVERTIR exactamente.
-- Las funciones de aplicar/revertir no son ejecutables por nadie salvo el propietario (se invocan desde el archivo de instalación, que verifica con las personas reales y se deshace si algo cambia).
begin;
create table if not exists core.respaldo_privilegios (
  id bigint generated always as identity primary key, lote text not null, tipo text not null check (tipo in ('tabla', 'funcion', 'funcion_agregada', 'default_acl')),
  objeto text not null, grantee text not null, privilegio text not null, guardado_en timestamptz not null default now()
);
create index if not exists respaldo_privilegios_lote_idx on core.respaldo_privilegios (lote);
alter table core.respaldo_privilegios enable row level security;

create or replace function core.privilegios_minimos_aplicar(p_lote text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; nt int := 0; nf int := 0; anon_o oid := (select oid from pg_roles where rolname = 'anon'); auth_o oid := (select oid from pg_roles where rolname = 'authenticated');
begin
  if exists (select 1 from core.respaldo_privilegios where lote = p_lote) then return jsonb_build_object('lote', p_lote, 'ya_aplicado', true); end if;   -- idempotente
  for r in select c.oid::regclass::text as objeto, (select rolname from pg_roles where oid = a.grantee) as rol, a.privilege_type as priv
           from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral aclexplode(c.relacl) a
           where n.nspname = 'public' and c.relkind in ('r', 'p') and (a.grantee = anon_o or (a.grantee = auth_o and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'))) loop
    insert into core.respaldo_privilegios (lote, tipo, objeto, grantee, privilegio) values (p_lote, 'tabla', r.objeto, r.rol, r.priv);
    execute format('revoke %s on table %s from %I', r.priv, r.objeto, r.rol); nt := nt + 1;
  end loop;
  for r in select p.oid::regprocedure::text as sig, (p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) as por_publico,
                  exists (select 1 from aclexplode(coalesce(p.proacl, '{}'::aclitem[])) a where a.grantee = anon_o and a.privilege_type = 'EXECUTE') as por_anon,
                  exists (select 1 from aclexplode(coalesce(p.proacl, '{}'::aclitem[])) a where a.grantee = auth_o and a.privilege_type = 'EXECUTE') as ya_auth,
                  exists (select 1 from aclexplode(coalesce(p.proacl, '{}'::aclitem[])) a where a.grantee = (select oid from pg_roles where rolname = 'service_role') and a.privilege_type = 'EXECUTE') as ya_serv
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute') loop
    if r.por_publico then insert into core.respaldo_privilegios (lote, tipo, objeto, grantee, privilegio) values (p_lote, 'funcion', r.sig, 'PUBLIC', 'EXECUTE'); end if;
    if r.por_anon then insert into core.respaldo_privilegios (lote, tipo, objeto, grantee, privilegio) values (p_lote, 'funcion', r.sig, 'anon', 'EXECUTE'); end if;
    if not r.ya_auth then insert into core.respaldo_privilegios (lote, tipo, objeto, grantee, privilegio) values (p_lote, 'funcion_agregada', r.sig, 'authenticated', 'EXECUTE'); end if;
    if not r.ya_serv then insert into core.respaldo_privilegios (lote, tipo, objeto, grantee, privilegio) values (p_lote, 'funcion_agregada', r.sig, 'service_role', 'EXECUTE'); end if;
    execute format('revoke execute on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig); nf := nf + 1;
  end loop;
  perform core.auditar(null, 'privilegios_minimos_aplicados', 'privilegios', p_lote, null, jsonb_build_object('permisos_de_tabla_retirados', nt, 'funciones_ajustadas', nf), 'sql');
  return jsonb_build_object('lote', p_lote, 'permisos_de_tabla_retirados', nt, 'funciones_ajustadas', nf);
end $$;

create or replace function core.privilegios_minimos_revertir(p_lote text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if not exists (select 1 from core.respaldo_privilegios where lote = p_lote and tipo in ('tabla', 'funcion', 'funcion_agregada')) then raise exception 'CORE_LOTE_INEXISTENTE: %', p_lote using errcode = '22023'; end if;
  for r in select * from core.respaldo_privilegios where lote = p_lote and tipo = 'funcion_agregada' loop execute format('revoke execute on function %s from %I', r.objeto, r.grantee); end loop;
  for r in select * from core.respaldo_privilegios where lote = p_lote and tipo = 'funcion' loop
    execute format('grant execute on function %s to %s', r.objeto, case when r.grantee = 'PUBLIC' then 'public' else quote_ident(r.grantee) end); n := n + 1;
  end loop;
  for r in select * from core.respaldo_privilegios where lote = p_lote and tipo = 'tabla' loop execute format('grant %s on table %s to %I', r.privilegio, r.objeto, r.grantee); n := n + 1; end loop;
  delete from core.respaldo_privilegios where lote = p_lote and tipo in ('tabla', 'funcion', 'funcion_agregada');
  perform core.auditar(null, 'privilegios_minimos_revertidos', 'privilegios', p_lote, null, jsonb_build_object('permisos_restaurados', n), 'sql');
  return jsonb_build_object('lote', p_lote, 'permisos_restaurados', n);
end $$;

-- «Automatically expose new tables»: los objetos NUEVOS que cree el rol postgres en public dejan de recibir permisos automáticos para anon, authenticated y service_role (los existentes no cambian).
create or replace function core.exposicion_automatica_desactivar(p_lote text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if exists (select 1 from core.respaldo_privilegios where lote = p_lote) then return jsonb_build_object('lote', p_lote, 'ya_aplicado', true); end if;   -- idempotente
  for r in select d.defaclobjtype::text as tipo, (select rolname from pg_roles where oid = a.grantee) as rol, a.privilege_type as priv
           from pg_default_acl d, lateral aclexplode(d.defaclacl) a
           where d.defaclrole = (select oid from pg_roles where rolname = 'postgres') and d.defaclnamespace = (select oid from pg_namespace where nspname = 'public')
             and a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated', 'service_role')) loop
    insert into core.respaldo_privilegios (lote, tipo, objeto, grantee, privilegio) values (p_lote, 'default_acl', r.tipo, r.rol, r.priv); n := n + 1;
  end loop;
  alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
  alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
  alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
  perform core.auditar(null, 'exposicion_automatica_desactivada', 'privilegios', p_lote, null, jsonb_build_object('entradas_guardadas', n), 'sql');
  return jsonb_build_object('lote', p_lote, 'entradas_guardadas', n);
end $$;

create or replace function core.exposicion_automatica_revertir(p_lote text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if not exists (select 1 from core.respaldo_privilegios where lote = p_lote and tipo = 'default_acl') then raise exception 'CORE_LOTE_INEXISTENTE: %', p_lote using errcode = '22023'; end if;
  for r in select * from core.respaldo_privilegios where lote = p_lote and tipo = 'default_acl' loop
    execute format('alter default privileges for role postgres in schema public grant %s on %s to %I', r.privilegio, case r.objeto when 'r' then 'tables' when 'f' then 'functions' when 'S' then 'sequences' end, r.grantee); n := n + 1;
  end loop;
  delete from core.respaldo_privilegios where lote = p_lote and tipo = 'default_acl';
  perform core.auditar(null, 'exposicion_automatica_restaurada', 'privilegios', p_lote, null, jsonb_build_object('entradas', n), 'sql');
  return jsonb_build_object('lote', p_lote, 'entradas', n);
end $$;

-- privilegios mínimos (los mismos que C11) para lo nuevo
do $p$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'api', 'core_sys', 'core_rls') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('api', 'core_rls') loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'core_worker') then
    for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core_sys' loop
      execute format('grant execute on function %s to core_worker', f.sig);
    end loop;
  end if;
end $p$;
revoke all on all tables in schema core from public, anon, authenticated;
commit;
