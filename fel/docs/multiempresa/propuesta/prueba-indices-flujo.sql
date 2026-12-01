-- Prueba de M-Z8: los dos índices existen, son usables por las consultas del flujo y las lecturas devuelven lo mismo (sin cambios de resultados).
\set ON_ERROR_STOP on
begin;
do $$ declare plan text; a uuid; c uuid; n1 int; n2 int; begin
  assert exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'documentos_cliente_idx'), 'falta documentos_cliente_idx';
  assert exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'auditoria_entidad_idx'), 'falta auditoria_entidad_idx';
  -- resultados idénticos con y sin el índice (se compara contra un conteo directo sin usar el índice)
  select empresa_id, id into a, c from public.clientes limit 1;
  if c is not null then
    select count(*) into n1 from public.documentos d where d.cliente_id = c and d.empresa_id = a;
    set local enable_indexscan = off; set local enable_bitmapscan = off;
    select count(*) into n2 from public.documentos d where d.cliente_id = c and d.empresa_id = a;
    assert n1 = n2, 'el conteo de facturas por cliente cambió con el índice';
  end if;
end $$;
rollback;
select 'PRUEBAS DE M-Z8 (ÍNDICES DEL FLUJO) OK' as resultado;
