-- Diagnóstico (solo lectura) de CORE_SESION_NO_VIVA en cuentas nuevas de CORE. No imprime correos ni tokens.
-- La cuenta revisada: la creada más recientemente que tiene membresía en CORE (sin escribir su usuario aquí).
with u as (select au.id, au.created_at, au.last_sign_in_at, au.email_confirmed_at from auth.users au where exists (select 1 from core.membresias m where m.user_id = au.id) order by au.created_at desc limit 1)
select jsonb_build_object(
  'cuenta_existe', (select count(*) from u),
  'confirmada', (select email_confirmed_at is not null from u),
  'ultimo_ingreso', (select last_sign_in_at from u),
  'perfil', (select jsonb_build_object('activo', p.activo, 'debe_cambiar', p.debe_cambiar) from core.perfiles p join u on u.id = p.user_id),
  'membresias', (select jsonb_agg(jsonb_build_object('estado', m.estado)) from core.membresias m join u on u.id = m.user_id),
  'roles', (select jsonb_agg(r.modulo || '.' || r.codigo) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id join u on u.id = mr.user_id),
  'sesiones', (select jsonb_agg(jsonb_build_object('creada', s.created_at, 'aal', s.aal, 'not_after', s.not_after, 'refrescada', s.refreshed_at) order by s.created_at desc) from auth.sessions s join u on u.id = s.user_id),
  'tokens_refresco', (select count(*) from auth.refresh_tokens t join u on u.id::text = t.user_id),
  'disparadores_auth', (select jsonb_agg(event_object_table || ':' || trigger_name) from information_schema.triggers where event_object_schema = 'auth'),
  'sesiones_ultima_hora_total', (select count(*) from auth.sessions where created_at > now() - interval '1 hour'),
  'ctx_def', (select left(pg_get_functiondef('core.ctx()'::regprocedure), 900))
) as diagnostico;
