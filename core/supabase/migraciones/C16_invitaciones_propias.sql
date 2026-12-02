-- NEXA CORE · C16 · invitaciones propias: la persona ve SOLO sus invitaciones pendientes (las dirigidas al correo de su cuenta) para aceptarlas desde NEXA o Hotel con api.invitacion_aceptar (C06, ya publicada).
-- Sin esto una empresa nueva no puede sumar a nadie: el panel crea la invitación, pero no había cómo aceptarla. Aditivo e idempotente; no toca tablas, políticas ni el esquema public.
-- SECURITY DEFINER justificado: core.invitaciones no es legible por authenticated (RLS sin políticas de lectura propia); la función filtra por el correo de auth.users del que llama y devuelve solo nombre de empresa, nombres de rol y vencimiento.
begin;
create or replace function api.mis_invitaciones() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; mail text;
begin
  select * into c from core.ctx();
  select lower(u.email) into mail from auth.users u where u.id = c.o_user;
  if mail is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'empresa', e.nombre_comercial, 'expira_en', i.expira_en,
      'roles', coalesce((select jsonb_agg(coalesce(r.nombre, x ->> 'codigo') || case when x ->> 'modulo' = 'core' then '' else ' de ' || coalesce(m.nombre, x ->> 'modulo') end)
                         from jsonb_array_elements(i.roles) x left join core.modulos m on m.codigo = x ->> 'modulo'
                         left join core.roles r on r.modulo = x ->> 'modulo' and r.codigo = x ->> 'codigo' and r.empresa_id is null), '[]'::jsonb))
      order by i.creado_en)
    from core.invitaciones i join core.empresas e on e.id = i.empresa_id
    where i.email = mail and i.estado = 'pendiente' and i.expira_en > now() and e.estado = 'activa'), '[]'::jsonb);
end $$;
revoke all on function api.mis_invitaciones() from public, anon, authenticated;
grant execute on function api.mis_invitaciones() to authenticated;
commit;
