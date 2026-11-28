-- NEXA CORE · comprobación previa 2 (solo lectura): ¿qué puede hacer realmente el rol de instalación?
select jsonb_pretty(jsonb_build_object(
 'set_role_anon', pg_has_role(current_user, 'anon', 'set'), 'set_role_authenticated', pg_has_role(current_user, 'authenticated', 'set'), 'set_role_service_role', pg_has_role(current_user, 'service_role', 'set'),
 'miembro_de_supabase_auth_admin', pg_has_role(current_user, 'supabase_auth_admin', 'member'), 'set_role_supabase_auth_admin', pg_has_role(current_user, 'supabase_auth_admin', 'set'),
 'miembro_de_authenticator', pg_has_role(current_user, 'authenticator', 'member'),
 'dueno_de_public', (select pg_get_userbyid(nspowner) from pg_namespace where nspname = 'public'),
 'dueno_de_pa_docs', (select pg_get_userbyid(relowner) from pg_class where oid = 'public.pa_docs'::regclass),
 'dueno_de_auth_sessions', (select pg_get_userbyid(relowner) from pg_class where oid = 'auth.sessions'::regclass),
 'privilegios_sobre_auth_users', (select coalesce(jsonb_agg(a.privilege_type), '[]'::jsonb) from pg_class c, aclexplode(c.relacl) a where c.oid = 'auth.users'::regclass and a.grantee = (select oid from pg_roles where rolname = current_user)),
 'privilegios_sobre_auth_sessions', (select coalesce(jsonb_agg(a.privilege_type), '[]'::jsonb) from pg_class c, aclexplode(c.relacl) a where c.oid = 'auth.sessions'::regclass and a.grantee = (select oid from pg_roles where rolname = current_user)),
 'roles_de_los_que_es_miembro', (select coalesce(jsonb_agg(r.rolname order by r.rolname), '[]'::jsonb) from pg_roles r where r.rolname <> current_user and pg_has_role(current_user, r.oid, 'member')),
 'supautils_reservados', current_setting('supautils.reserved_roles', true),
 'createrole_self_grant', current_setting('createrole_self_grant', true)
)) as core_preflight2;
