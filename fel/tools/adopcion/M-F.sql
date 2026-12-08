-- Adopción de M-F (solo lectura): ¿quedó M-F COMPLETO en el destino aunque no se registró? (en CORE, 8-dic-2026, M-F se aplicó y la API de gestión devolvió 429 antes del registro)
-- Imprime una sola fila: t si están TODOS sus objetos, incluso los del final del archivo (política restrictiva y permisos); f en cualquier otro caso.
select (
      to_regclass('public.usuario_establecimientos') is not null
  and exists (select 1 from public.permisos_catalogo where codigo = 'establecimientos.multiples')
  and exists (select 1 from public.rol_permisos where rol = 'administrador' and permiso = 'establecimientos.asignar')
  and exists (select 1 from public.plataforma_parametros where clave = 'establecimiento_por_usuario')
  and exists (select 1 from pg_trigger where tgname = 'miembros_multiples' and tgrelid = 'public.miembros'::regclass)
  and exists (select 1 from pg_trigger where tgname = 'documentos_alcance' and tgrelid = 'public.documentos'::regclass)
  and exists (select 1 from pg_trigger where tgname = 'usuario_est_unica' and tgrelid = 'public.usuario_establecimientos'::regclass)
  and exists (select 1 from pg_policy where polname = 'documentos_alcance_leer' and polrelid = 'public.documentos'::regclass)
  and to_regprocedure('public.fel_op_documento_establecimiento(uuid, uuid, uuid, uuid)') is not null
  and has_function_privilege('authenticated', 'public.fel_en_alcance(uuid, uuid, uuid)', 'execute')
  and has_function_privilege('service_role', 'public.fel_op_borrador_trasladar(uuid, uuid, uuid, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.fel_alcance(uuid, uuid)', 'execute')
)::text;
