-- M-W · W6 (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización; solo en `nexa-fel-test` hasta decidir). Requiere M-G…M-N y M-W0. CIERRA R1 en la base.
-- Retira el inicio de sesión PROPIO de la demostración: la única identidad que queda es la de Supabase Auth (JWT verificado por PostgREST + sesión viva en `auth.sessions` + MFA real).
--   1) tablas `demo_sesiones`, `demo_credenciales` (contraseñas PBKDF2 y semillas TOTP propias) y `demo_intentos`: se ELIMINAN. Los datos de personas (auth.users, perfiles, miembros) NO se tocan.
--   2) `fel__sesion(text)` se elimina y `fel__sesion_empresa/maestro(p_token)` dejan de aceptar token: con token → «sesión no válida»; sin token → Supabase Auth (M-M). Los envoltorios `fel_ses_*`, `fel_adm_*` y `fel_pla_*` SIGUEN existiendo
--      porque `api.*` los llama con `p_sesion := null` (son el cuerpo de la capa `api`), pero ya no aceptan ningún token y `nexa_app` pierde su EXECUTE: la aplicación no puede volver a identificarse por ahí.
--   3) los envoltorios de sistema con token `fel_ses_sys_*` y `fel_pla_sys_*` se ELIMINAN (los pasos fiscales los ejecuta `nexa-sys` por delegación con el JWT: W5). `fel_aud_acceso` (resolvía a la persona por `demo_credenciales`) se elimina:
--      el registro de accesos queda en el log de auditoría de Supabase Auth (ver W6-LOGIN-SUPABASE-AUTH.md, «pendientes»).
--   4) `fel_adm_asignaciones_listar` se reescribe SIN `demo_credenciales` (la etiqueta «usuario» pasa a ser la parte local del correo).
--   5) `nexa_app` queda sin privilegios sobre cualquier tabla de sesión/credencial (no existen) y sin EXECUTE sobre toda función que reciba o resuelva un token de sesión.
-- RESPALDO PREVIO OBLIGATORIO (regla de datos): copia lógica (tools/respaldo-nexa-demo.sh) y ejecutar con `psql -v respaldo=confirmado -f M-W_retiro_login_demo.sql`. Las definiciones de las funciones que se retiran o cambian se guardan en
-- `public.zz_respaldo_m_w` (sin privilegios para nadie salvo el dueño) para que `reversion-M-W.sql` las restaure EXACTAS; los datos de contraseñas y sesiones NO se conservan (por diseño): la reversión vuelve las tablas vacías.
\if :{?respaldo}
\else
  do $$ begin raise exception 'M-W: falta -v respaldo=confirmado (haz primero la copia lógica previa)'; end $$;
\endif
do $$ begin
  if to_regprocedure('public.fel__ctx()') is null or to_regprocedure('public.fel__sesion_viva()') is null then raise exception 'M-W requiere M-L y M-M (identidad de Supabase Auth)'; end if;
  if to_regprocedure('api.mi_persona()') is null then raise exception 'M-W requiere M-W0 (api.mi_persona)'; end if;
  if to_regclass('public.demo_sesiones') is null then raise exception 'M-W ya aplicada (no existe demo_sesiones)'; end if;
end $$;

-- 0) respaldo de definiciones (funciones que se retiran o se reescriben) — se borra con la reversión
create table public.zz_respaldo_m_w (orden serial primary key, firma text not null, definicion text not null);
alter table public.zz_respaldo_m_w enable row level security;
revoke all on public.zz_respaldo_m_w from public, anon, authenticated;
insert into public.zz_respaldo_m_w (firma, definicion)
select p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
   and (p.proname in ('fel__sesion', 'fel__sesion_empresa', 'fel__sesion_maestro', 'fel_aud_acceso', 'fel_adm_asignaciones_listar') or p.proname like 'fel\_ses\_sys\_%' or p.proname like 'fel\_pla\_sys\_%')
 order by p.proname;

-- 1) la puerta de identidad: sin token propio
create or replace function public.fel__sesion_empresa(p_token text, out o_user uuid, out o_empresa uuid, out o_mfa boolean, out o_hash text) language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is not null then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;   -- W6: el token propio ya no existe; ningún valor lo reemplaza
  select c.o_user, c.o_empresa, c.o_aal2, 'auth:' || c.o_sesion into o_user, o_empresa, o_mfa, o_hash from public.fel__ctx() c;
end $$;
create or replace function public.fel__sesion_maestro(p_token text, out o_user uuid) language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is not null then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  o_user := auth.uid();
  if o_user is null then raise exception 'FEL_NO_AUTORIZADO: sin identidad'; end if;
  if not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  if not exists (select 1 from public.perfiles pf where pf.user_id = o_user and pf.activo) or not public.fel_es_plataforma(o_user) or exists (select 1 from public.miembros m where m.user_id = o_user and m.activo) then raise exception 'FEL_NO_AUTORIZADO: solo el administrador de la plataforma'; end if;
  if coalesce(public.fel__parametro('plataforma_mfa_obligatoria'), 0) = 1 and not public.fel__aal2() then raise exception 'FEL_NO_AUTORIZADO: la plataforma exige verificación en dos pasos'; end if;
end $$;
drop function if exists public.fel__sesion(text);

-- 2) funciones que dependían de las tablas o aceptaban token de sistema
do $$ declare r record; v_def text; begin
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fel\_ses\_sys\_%' or p.proname like 'fel\_pla\_sys\_%' or p.proname = 'fel_aud_acceso') loop
    execute format('drop function %s', r.f);
  end loop;
  select pg_get_functiondef(p.oid) into v_def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fel_adm_asignaciones_listar';
  if v_def is not null then
    v_def := replace(v_def, ' left join public.demo_credenciales dc on dc.user_id = m.user_id', '');
    v_def := replace(v_def, 'dc.usuario', 'split_part(au.email, ''@'', 1)');
    if v_def like '%demo_credenciales%' or v_def like '%dc.%' then raise exception 'M-W: fel_adm_asignaciones_listar cambió y no se pudo reescribir sin demo_credenciales'; end if;
    execute v_def;
  end if;
end $$;

-- 3) privilegios de nexa_app: ninguna función que reciba o resuelva un token de sesión
do $$ declare r record; begin
  if not exists (select 1 from pg_roles where rolname = 'nexa_app') then return; end if;
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
            and (p.proname like 'fel\_ses\_%' or p.proname like 'fel\_pla\_%' or p.proname like 'fel\_adm\_%' or p.proname in ('fel__sesion_empresa', 'fel__sesion_maestro')) loop
    execute format('revoke execute on function %s from nexa_app', r.f);
  end loop;
end $$;

-- 4) las tablas de sesión y credenciales propias
drop table public.demo_sesiones, public.demo_credenciales, public.demo_intentos;
do $$ declare r record; begin   -- por si alguna tabla futura conservara privilegios para la aplicación sobre sesiones o credenciales: se revoca todo en tablas con esos nombres
  if not exists (select 1 from pg_roles where rolname = 'nexa_app') then return; end if;
  for r in select c.oid::regclass as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') and (c.relname ~ '(sesion|credencial|intentos)' and c.relname <> 'zz_respaldo_m_w') loop
    execute format('revoke all on %s from nexa_app', r.t);
  end loop;
end $$;
