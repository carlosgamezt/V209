-- NEXA Restaurantes R05 (11-dic-2026, Carlos: «la opción de por limpiar dejémosla con un botón de activar para que cada restaurante decida si lo necesita»).
-- res.cobrar igual que en R00 salvo UNA línea: al cerrar la cuenta la mesa queda «Por limpiar» solo si el restaurante activó la opción (res.config.datos.limpiar = true);
-- si no, queda libre al instante. Por omisión: apagada. Misma firma, mismos permisos (SECURITY INVOKER). Idempotente.
begin;
create or replace function res.cobrar(p_cuenta bigint, p_lineas bigint[], p_consumo numeric, p_propina numeric, p_metodo text, p_detalle jsonb, p_nit text, p_nombre text, p_cajero text) returns jsonb language plpgsql set search_path = '' as $$
declare c record; t bigint; s numeric; v numeric; pid bigint; ef numeric;
begin
  select * into c from res.cuentas where id = p_cuenta for update;
  if c is null or c.estado = 'cerrada' then raise exception 'MESA_CERRADA: la cuenta ya está cobrada' using errcode = '22023'; end if;
  if exists (select 1 from res.lineas where cuenta_id = p_cuenta and estado = 'nuevo') then raise exception 'MESA_POR_ENVIAR: hay productos sin enviar en esta cuenta' using errcode = '22023'; end if;
  select id into t from res.turnos where empresa_id = c.empresa_id and cerrado_en is null;
  if t is null then raise exception 'MESA_TURNO: abre el turno de caja antes de cobrar' using errcode = '22023'; end if;
  s := res.saldo(p_cuenta);
  if coalesce(array_length(p_lineas, 1), 0) > 0 then
    select coalesce(sum(precio * cantidad), 0) into v from res.lineas where cuenta_id = p_cuenta and id = any (p_lineas) and estado in ('enviado', 'listo', 'servido') and pago_id is null;
    if (select count(*) from res.lineas where cuenta_id = p_cuenta and id = any (p_lineas) and estado in ('enviado', 'listo', 'servido') and pago_id is null) <> (select count(distinct x) from unnest(p_lineas) x) then
      raise exception 'MESA_DATOS: alguna línea ya está pagada o no es de esta cuenta' using errcode = '22023'; end if;
  else v := round(coalesce(p_consumo, 0), 2);
  end if;
  v := least(v, s);
  if v <= 0 then raise exception 'MESA_DATOS: no hay nada por cobrar' using errcode = '22023'; end if;
  if coalesce(p_propina, 0) < 0 or coalesce(p_propina, 0) > v * 0.5 then raise exception 'MESA_PROPINA: la propina no es válida' using errcode = '22023'; end if;
  if p_metodo = 'efectivo' and (p_detalle ->> 'recibido') is not null and (p_detalle ->> 'recibido')::numeric < v + coalesce(p_propina, 0) then raise exception 'MESA_PAGO: el efectivo recibido no alcanza' using errcode = '22023'; end if;
  if p_metodo = 'mixto' then
    ef := coalesce((p_detalle ->> 'efectivo')::numeric, 0) + coalesce((p_detalle ->> 'tarjeta')::numeric, 0) + coalesce((p_detalle ->> 'transferencia')::numeric, 0);
    if abs(ef - (v + coalesce(p_propina, 0))) > 0.009 then raise exception 'MESA_PAGO: las partes del pago mixto no suman el total' using errcode = '22023'; end if;
  end if;
  insert into res.pagos (empresa_id, cuenta_id, turno_id, consumo, propina, total, metodo, detalle, nit, nombre, creado_por_nombre)
    values (c.empresa_id, p_cuenta, t, v, round(coalesce(p_propina, 0), 2), v + round(coalesce(p_propina, 0), 2), p_metodo, coalesce(p_detalle, '{}'::jsonb), upper(coalesce(nullif(btrim(p_nit), ''), 'CF')), nullif(btrim(p_nombre), ''), left(p_cajero, 60)) returning id into pid;
  if coalesce(array_length(p_lineas, 1), 0) > 0 then update res.lineas set pago_id = pid where cuenta_id = p_cuenta and id = any (p_lineas); end if;
  s := res.saldo(p_cuenta);
  if s <= 0.004 then
    update res.lineas set pago_id = pid where cuenta_id = p_cuenta and pago_id is null and estado in ('enviado', 'listo', 'servido');
    update res.cuentas set estado = 'cerrada' where id = p_cuenta;
    if c.mesa_id is not null then update res.mesas set estado = case when coalesce((select (cf.datos ->> 'limpiar')::boolean from res.config cf where cf.empresa_id = c.empresa_id), false) then 'limpiar' else 'libre' end, cuenta_id = null where id = c.mesa_id and cuenta_id = p_cuenta; end if;
  end if;
  return jsonb_build_object('pago', pid, 'consumo', v, 'propina', round(coalesce(p_propina, 0), 2), 'saldo', greatest(s, 0), 'cerrada', s <= 0.004);
end $$;
do $v$ begin
  if (select prosecdef from pg_proc where oid = 'res.cobrar(bigint, bigint[], numeric, numeric, text, jsonb, text, text, text)'::regprocedure) then raise exception 'DESHECHO: res.cobrar no debe ser DEFINER'; end if;
end $v$;
select jsonb_build_object('paso', 'restaurante_r05_limpiar_opcional', 'ok', true) as restaurante_r05;
commit;
