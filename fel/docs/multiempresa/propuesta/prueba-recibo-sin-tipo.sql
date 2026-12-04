-- Prueba de M-Z20 (transacción que se deshace): un RECI se revisa sin tipo de recibo; con tipo, solo valores válidos; los demás tipos siguen sin llevarlo.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; e2 uuid; cli uuid; d uuid; begin
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2';
  insert into public.empresa_tipos_documento (empresa_id, tipo_dte, habilitado, base_habilitacion) values (a, 'RECI', true, 'Base de prueba (no es una resolución real)')
    on conflict (empresa_id, tipo_dte) do update set habilitado = true, base_habilitacion = excluded.base_habilitacion;
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8400016-1', 'Colegio Prueba') returning id into cli;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista, tipo_dte)
    values (a, 9301, cli, e2, 10, 10, 10, 'borrador', 'ninguno', current_date, 'RECI') returning id into d;
  update public.documentos set estado_preparacion = 'revisado' where id = d;
  assert (select estado_preparacion from public.documentos where id = d) = 'revisado', 'un recibo SIN tipo se revisa';
  create temp table t_d as select d as id; grant select on t_d to public;
end $$;
select pg_temp.espera($q$insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista, tipo_dte, tipo_recibo)
  select empresa_id, 9302, cliente_id, establecimiento_id, 10, 10, 10, 'borrador', 'ninguno', current_date, 'RECI', 'Guarderia' from public.documentos where id = (select id from t_d)$q$, 'check|restric|viola');
select pg_temp.espera($q$insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista, tipo_dte, tipo_recibo)
  select empresa_id, 9303, cliente_id, establecimiento_id, 10, 10, 10, 'borrador', 'ninguno', current_date, 'FACT', 'Colegio' from public.documentos where id = (select id from t_d)$q$, 'check|restric|viola|tipo de recibo');
rollback;
select 'PRUEBAS DE M-Z20 OK' as resultado;
