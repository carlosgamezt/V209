-- NEXA Restaurantes R07 (11-dic-2026, Carlos: «De entrada que quede encendida, ya que debe de salir en la factura por las personas que piden factura»).
-- La propina va DENTRO de la factura por omisión, como línea «Servicio · Propina» (con IVA, criterio SAT: la propina cobrada por el negocio es parte de la base del IVA).
-- res.fel_contexto igual que en R03 salvo UNA cosa: si el restaurante no eligió (sin res.config.datos.propina_fel), la propina se incluye. Quien la apague (false) la deja fuera.
-- Una sola vez (al reemplazar la función anterior): los restaurantes que ya existen quedan con la propina en la factura. Misma firma y permisos (SECURITY INVOKER). Idempotente.
begin;
do $r07$ begin
  if position('propina_fel'')::boolean, false)' in pg_get_functiondef('res.fel_contexto(bigint)'::regprocedure)) > 0 then
    update res.config set datos = datos || '{"propina_fel": true}'::jsonb, actualizado_en = now() where coalesce(datos ->> 'propina_fel', '') <> 'true';
  end if;
end $r07$;
create or replace function res.fel_contexto(p_pago bigint) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare p record; v_lin jsonb; v_suma numeric; v_cfg jsonb; v_prop boolean; v_etq text; v_emp text;
begin
  select id, empresa_id, cuenta_id, consumo, propina, nit, nombre, fel_serie into p from res.pagos where id = p_pago;
  if p.id is null then raise exception 'MESA_NO_EXISTE: cobro no encontrado' using errcode = 'P0002'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', 'Bien', 'descripcion', left(nombre, 120), 'cantidad', cant::text, 'precioUnitario', (precio::numeric(12,2))::text, 'descuento', '0') order by nombre), '[]'::jsonb), coalesce(sum(precio * cant), 0)
    into v_lin, v_suma from (select nombre, precio, sum(cantidad) as cant from res.lineas where pago_id = p.id and estado <> 'anulado' group by nombre, precio) l;
  if jsonb_array_length(v_lin) = 0 or abs(v_suma - p.consumo) > 0.005 then
    v_lin := jsonb_build_array(jsonb_build_object('tipo', 'Bien', 'descripcion', 'Consumo de alimentos y bebidas', 'cantidad', '1', 'precioUnitario', (p.consumo::numeric(12,2))::text, 'descuento', '0'));
  end if;
  select datos into v_cfg from res.config where empresa_id = p.empresa_id;
  v_prop := coalesce((v_cfg ->> 'propina_fel')::boolean, true) and p.propina > 0;
  if v_prop then v_lin := v_lin || jsonb_build_array(jsonb_build_object('tipo', 'Servicio', 'descripcion', 'Propina', 'cantidad', '1', 'precioUnitario', (p.propina::numeric(12,2))::text, 'descuento', '0')); end if;
  select etiqueta into v_etq from res.cuentas where id = p.cuenta_id;
  return jsonb_build_object('empresa_id', p.empresa_id, 'pago_id', p.id, 'actor', auth.uid(), 'etiqueta', coalesce(v_etq, 'Cuenta'),
    'puede_certificar', res.puede(p.empresa_id, 'caja.cobrar'), 'puede_ver', res.puede(p.empresa_id, 'caja.cobrar') or res.puede(p.empresa_id, 'reportes.ver'),
    'consumo', p.consumo, 'propina', p.propina, 'total', p.consumo + case when v_prop then p.propina else 0 end, 'nit', p.nit, 'nombre', p.nombre, 'lineas', v_lin);
end $$;
revoke all on function res.fel_contexto(bigint) from public, anon;
grant execute on function res.fel_contexto(bigint) to authenticated;
select jsonb_build_object('propina_en_factura_por_omision', position('propina_fel'')::boolean, true)' in pg_get_functiondef('res.fel_contexto(bigint)'::regprocedure)) > 0,
  'restaurantes_con_propina', (select count(*) from res.config where datos ->> 'propina_fel' = 'true'),
  'restaurantes_sin_propina', (select count(*) from res.config where datos ->> 'propina_fel' = 'false'))::text;
commit;
