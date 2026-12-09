-- M-Z28 · «Marcar como revisada» (Carlos 9-dic-2026: «que se quite con un botón de revisado pero que siempre se guarde el registro por cualquier cosa en el futuro»).
-- (1) Tabla public.revisiones_dudosas: SOLO INSERTAR (un disparador impide cambiarla o borrarla), una fila por operación: quién, cuándo y una nota opcional. RLS activa y sin privilegios directos para nadie de la Data API.
-- (2) api.documento_revisado(documento, nota) SECURITY DEFINER (mismo patrón que api.dispositivo_revocar: escribe una tabla cerrada y lee digifact_operaciones, a la que las personas no tienen acceso). La empresa y la persona
--     salen de la sesión (fel__ctx); exige el permiso fiscal.certificar y que la factura esté marcada para la persona (fel__revisar_digifact: empresa, permiso borradores.ver y alcance de establecimiento). Solo se revisa una
--     certificación CONFIRMADA por conciliación; una «desconocida» no se marca: primero se consulta a Digifact. Idempotente. Audita «fiscal.dudosa_revisada».
-- (3) api.documento_revision(documento) SECURITY DEFINER de solo lectura: la revisión de la factura (quién, cuándo, nota) para la empresa de la sesión, con el permiso borradores.ver.
-- (4) fel__revisar_digifact deja de marcar las operaciones revisadas. Nada se borra. Reversión: reversion-M-Z28.sql (la tabla se conserva con sus filas: es historia).
do $$ begin
  if to_regprocedure('public.fel__revisar_digifact(uuid[])') is null then raise exception 'M-Z28 requiere M-Z27'; end if;
end $$;
create table if not exists public.revisiones_dudosas (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references public.empresas (id),
  documento_id uuid not null,
  operacion_id uuid not null,
  revisada_por uuid not null,
  revisada_en  timestamptz not null default now(),
  nota         text check (nota is null or length(nota) <= 300),
  foreign key (documento_id, empresa_id) references public.documentos (id, empresa_id),
  foreign key (operacion_id, empresa_id) references public.digifact_operaciones (id, empresa_id),
  unique (empresa_id, operacion_id)
);
alter table public.revisiones_dudosas enable row level security;
revoke all on public.revisiones_dudosas from public, anon, authenticated;   -- solo las funciones de abajo la tocan
drop trigger if exists revisiones_dudosas_solo_insertar on public.revisiones_dudosas;
create trigger revisiones_dudosas_solo_insertar before update or delete on public.revisiones_dudosas for each row execute function public.fel_solo_insertar();
create or replace function public.fel__revisar_digifact(p_ids uuid[]) returns table (documento_id uuid) language sql stable security definer set search_path = '' as $$
  select distinct g.documento_id
    from public.digifact_operaciones g join public.documentos d on d.id = g.documento_id and d.empresa_id = g.empresa_id
   where (g.estado = 'desconocida' or (g.estado = 'certificada' and coalesce((g.resultado ->> 'conciliada')::boolean, false)
          and not exists (select 1 from public.revisiones_dudosas r where r.operacion_id = g.id and r.empresa_id = g.empresa_id)))   -- M-Z28: «Marcar como revisada» quita la marca; el registro se queda
     and g.documento_id = any (coalesce(p_ids, '{}'::uuid[]))
     and g.empresa_id = public.fel__empresa_actual()
     and g.empresa_id in (select public.fel__empresas_con_permiso('borradores.ver'))
     and ((select not public.fel__establecimiento_por_usuario()) or g.empresa_id in (select public.fel__empresas_alcance_total()) or d.establecimiento_id in (select public.fel__establecimientos_en_alcance()))
$$;
create or replace function api.documento_revisado(p_documento uuid, p_nota text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; v_op uuid; r public.revisiones_dudosas; v_nota text := nullif(left(btrim(coalesce(p_nota, '')), 300), '');
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  if v_u is null or v_e is null then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  if not public.fel_tiene_permiso(v_e, 'fiscal.certificar') then raise exception 'FEL_NO_AUTORIZADO: no tienes permiso para marcar facturas como revisadas'; end if;
  select r2.* into r from public.revisiones_dudosas r2 join public.digifact_operaciones g on g.id = r2.operacion_id and g.empresa_id = r2.empresa_id
   where r2.empresa_id = v_e and r2.documento_id = p_documento limit 1;
  if found then return jsonb_build_object('revisada_en', r.revisada_en, 'revisada_por', r.revisada_por, 'nota', r.nota, 'nueva', false); end if;   -- idempotente
  if not exists (select 1 from public.fel__revisar_digifact(array[p_documento])) then raise exception 'FEL_REGLA: esta factura no está marcada para revisar'; end if;
  select g.id into v_op from public.digifact_operaciones g
   where g.empresa_id = v_e and g.documento_id = p_documento and g.estado = 'certificada' and coalesce((g.resultado ->> 'conciliada')::boolean, false) limit 1;
  if v_op is null then raise exception 'FEL_REGLA: la factura sigue sin confirmar: primero consulta a Digifact'; end if;
  insert into public.revisiones_dudosas (empresa_id, documento_id, operacion_id, revisada_por, nota) values (v_e, p_documento, v_op, v_u, v_nota)
    on conflict (empresa_id, operacion_id) do nothing returning * into r;
  if r.id is null then select * into r from public.revisiones_dudosas where empresa_id = v_e and operacion_id = v_op; end if;
  perform public.fel_auditar(v_e, v_u, 'fiscal.dudosa_revisada', 'documento', p_documento::text, jsonb_build_object('operacion', v_op, 'con_nota', v_nota is not null));
  return jsonb_build_object('revisada_en', r.revisada_en, 'revisada_por', r.revisada_por, 'nota', r.nota, 'nueva', true);
end $$;
create or replace function api.documento_revision(p_documento uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; r public.revisiones_dudosas; v_nombre text;
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  if v_u is null or v_e is null or not public.fel_tiene_permiso(v_e, 'borradores.ver') then return null; end if;
  select * into r from public.revisiones_dudosas where empresa_id = v_e and documento_id = p_documento order by revisada_en limit 1;
  if not found then return null; end if;
  select coalesce(nullif(btrim(pf.nombre), ''), split_part(u.email, '@', 1)) into v_nombre from auth.users u left join public.perfiles pf on pf.user_id = u.id where u.id = r.revisada_por;
  return jsonb_build_object('revisada_en', r.revisada_en, 'revisada_por_nombre', v_nombre, 'nota', r.nota);
end $$;
revoke all on function api.documento_revisado(uuid, text), api.documento_revision(uuid) from public, anon;
grant execute on function api.documento_revisado(uuid, text), api.documento_revision(uuid) to authenticated;
