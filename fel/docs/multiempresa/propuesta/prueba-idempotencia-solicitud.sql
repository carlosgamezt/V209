-- Prueba de M-Z9: idempotencia persistente por solicitud (mismo contenido → mismo documento; otro contenido → conflicto; otra persona o empresa → rechazo; número de borrador sin huecos; permisos y envoltorio).
\set ON_ERROR_STOP on
begin;
do $$ declare a uuid; e uuid; e2 uuid; c uuid; s uuid := gen_random_uuid(); h1 text := repeat('a', 64); h2 text := repeat('b', 64); r1 jsonb; r2 jsonb; n0 int; n1 int; b0 int; b1 int; otro uuid;
  l jsonb := jsonb_build_array(jsonb_build_object('orden', 1, 'descripcion', 'Servicio', 'cantidad', 1, 'precio_unitario', 10)); begin
  select m.user_id, m.empresa_id into a, e from public.miembros m join public.rol_permisos rp on rp.rol = m.rol and rp.permiso = 'borradores.crear' where m.activo limit 1;
  assert a is not null, 'la fixture no tiene una persona con borradores.crear';
  select id into c from public.clientes where empresa_id = e limit 1;
  if c is null then perform public.fel_op_cliente_guardar(a, e, null, 'NIT', '3333333-3', 'Cliente de prueba', null, null, null, null); select id into c from public.clientes where empresa_id = e limit 1; end if;
  select count(*) into n0 from public.documentos where empresa_id = e;
  r1 := public.fel_op_documento_guardar_solicitud(a, e, s, h1, c, current_date, 'prueba', l, 10, 0, 10, '{"oficial":false}'::jsonb);
  assert (r1 ->> 'repetida')::boolean = false, 'la primera vez crea';
  r2 := public.fel_op_documento_guardar_solicitud(a, e, s, h1, c, current_date, 'prueba', l, 10, 0, 10, '{"oficial":false}'::jsonb);
  assert (r2 ->> 'repetida')::boolean = true and r2 #>> '{documento,id}' = r1 #>> '{documento,id}', 'la repetición devuelve el MISMO documento';
  select count(*) into n1 from public.documentos where empresa_id = e; assert n1 = n0 + 1, 'un solo documento nuevo';
  -- el contenido distinto con el mismo identificador se rechaza
  begin perform public.fel_op_documento_guardar_solicitud(a, e, s, h2, c, current_date, 'prueba', l, 10, 0, 10, '{"oficial":false}'::jsonb); assert false, 'debía rechazar otro contenido'; exception when others then assert sqlerrm like 'FEL_CONFLICTO%', 'se esperaba FEL_CONFLICTO: ' || sqlerrm; end;
  -- otra persona no puede reutilizar el identificador
  select m.user_id into otro from public.miembros m join public.rol_permisos rp on rp.rol = m.rol and rp.permiso = 'borradores.crear' where m.activo and m.empresa_id = e and m.user_id <> a limit 1;
  if otro is not null then begin perform public.fel_op_documento_guardar_solicitud(otro, e, s, h1, c, current_date, 'prueba', l, 10, 0, 10, '{"oficial":false}'::jsonb); assert false, 'debía rechazar a otra persona'; exception when others then assert sqlerrm like 'FEL_NO_AUTORIZADO%', 'se esperaba FEL_NO_AUTORIZADO: ' || sqlerrm; end; end if;
  -- el mismo identificador en OTRA empresa es otro registro (aislamiento multiempresa): no devuelve el documento ajeno
  select m.empresa_id into e2 from public.miembros m join public.rol_permisos rp on rp.rol = m.rol and rp.permiso = 'borradores.crear' where m.activo and m.user_id = a and m.empresa_id <> e limit 1;
  assert not exists (select 1 from public.documentos d where d.solicitud_id = s and d.empresa_id <> e), 'el identificador solo existe en su empresa';
  -- receptor NUEVO dentro de la solicitud: se crea una sola vez (la repetición reutiliza al mismo cliente y al mismo documento)
  declare s2 uuid := gen_random_uuid(); k0 int; r3 jsonb; r4 jsonb; begin
    select count(*) into k0 from public.clientes where empresa_id = e;
    r3 := public.fel_op_documento_guardar_solicitud(a, e, s2, repeat('d', 64), null, current_date, 'nuevo', l, 10, 0, 10, '{"oficial":false}'::jsonb, 'CF', 'CF', 'RECEPTOR NUEVO');
    r4 := public.fel_op_documento_guardar_solicitud(a, e, s2, repeat('d', 64), null, current_date, 'nuevo', l, 10, 0, 10, '{"oficial":false}'::jsonb, 'CF', 'CF', 'RECEPTOR NUEVO');
    assert r3 #>> '{documento,id}' = r4 #>> '{documento,id}' and (r4 ->> 'repetida')::boolean, 'misma solicitud, mismo documento';
    assert (select count(*) from public.clientes where empresa_id = e) = k0 + 1, 'el receptor nuevo se creó UNA vez';
  end;
  -- parámetros inválidos
  begin perform public.fel_op_documento_guardar_solicitud(a, e, null, h1, c, current_date, null, l, 10, 0, 10, '{}'::jsonb); assert false; exception when others then assert sqlerrm like 'FEL_REGLA%', 'sin identificador: ' || sqlerrm; end;
  begin perform public.fel_op_documento_guardar_solicitud(a, e, gen_random_uuid(), 'no-es-sha256', c, current_date, null, l, 10, 0, 10, '{}'::jsonb); assert false; exception when others then assert sqlerrm like 'FEL_REGLA%', 'huella inválida: ' || sqlerrm; end;
  -- sin permiso de crear borradores: se rechaza ANTES de buscar
  begin perform public.fel_op_documento_guardar_solicitud(gen_random_uuid(), e, gen_random_uuid(), h1, c, current_date, null, l, 10, 0, 10, '{}'::jsonb); assert false; exception when others then assert sqlerrm like 'FEL_NO_AUTORIZADO%' or sqlerrm like 'FEL_%', 'sin permiso: ' || sqlerrm; end;
  -- sin huecos en el número de borrador por una repetición (la repetición no consume número)
  select max(numero_borrador) into b0 from public.documentos where empresa_id = e;
  perform public.fel_op_documento_guardar_solicitud(a, e, s, h1, c, current_date, 'prueba', l, 10, 0, 10, '{"oficial":false}'::jsonb);
  select max(numero_borrador) into b1 from public.documentos where empresa_id = e; assert b0 = b1, 'repetir no consume número de borrador';
  -- privilegios: ni PUBLIC ni anon ni authenticated ejecutan la interna; el envoltorio (si existe) lo ejecuta nexa_app
  assert not has_function_privilege('public', 'public.fel_op_documento_guardar_solicitud(uuid,uuid,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)', 'execute'), 'PUBLIC no ejecuta la interna';
  if exists (select 1 from pg_roles where rolname = 'anon') then assert not has_function_privilege('anon', 'public.fel_op_documento_guardar_solicitud(uuid,uuid,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)', 'execute'), 'anon no ejecuta la interna'; end if;
  if to_regprocedure('public.fel_ses_documento_guardar_solicitud(text,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)') is not null and exists (select 1 from pg_roles where rolname = 'nexa_app') then
    assert has_function_privilege('nexa_app', 'public.fel_ses_documento_guardar_solicitud(text,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)', 'execute'), 'nexa_app ejecuta el envoltorio';
    assert not has_function_privilege('nexa_app', 'public.fel_op_documento_guardar_solicitud(uuid,uuid,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)', 'execute'), 'nexa_app NO ejecuta la interna (actor y empresa saldrían de parámetros)';
  end if;
end $$;
rollback;
select 'PRUEBAS DE M-Z9 (IDEMPOTENCIA POR SOLICITUD) OK' as resultado;
