-- NEXA Hotel · H06 · alta de un hotel completo por el CREADOR de NEXA (administrador maestro de la plataforma, con segundo factor) desde la plantilla de Excel.
-- Crea en una sola operación: hotel, política, módulos, tipos, habitaciones, tarifas y temporadas de una empresa con Hotel activo. Si algo no cuadra, no queda nada.
-- Con p_guardar = false solo PRUEBA (valida todo contra las reglas reales y deshace): así el panel muestra el resumen antes de guardar.
-- SECURITY DEFINER justificado: el creador no es miembro de la empresa del cliente (RLS de hot no le da acceso, a propósito). La función exige plataforma maestro + aal2 (core.exigir_plataforma(true)),
-- módulo Hotel vigente, solo INSERTA estructura (no lee ni toca huéspedes, reservas ni caja), no sobrescribe un hotel existente y queda auditada. Aditivo e idempotente.
begin;
create or replace function hot.importar_hotel(p_empresa uuid, p_datos jsonb, p_guardar boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; h jsonb; nm text; hid bigint; x jsonb; i int; k text; v numeric; mid bigint; tid bigint; donde text := 'hoja Hotel';
  mods jsonb := '{}'::jsonb; tips jsonb := '{}'::jsonb; r jsonb; nt int := 0;
begin
  u := core.exigir_plataforma(true);
  if p_empresa is null or not core.modulo_vigente(p_empresa, 'hotel') then raise exception 'HOTEL_IMPORTAR: la empresa no tiene el módulo Hotel activo' using errcode = '22023'; end if;
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then raise exception 'HOTEL_IMPORTAR: el archivo no tiene el formato de la plantilla' using errcode = '22023'; end if;
  foreach k in array array['modulos', 'tipos', 'habitaciones', 'tarifas', 'temporadas'] loop
    if p_datos ? k and jsonb_typeof(p_datos -> k) <> 'array' then raise exception 'HOTEL_IMPORTAR: la hoja % no tiene el formato de la plantilla', k using errcode = '22023'; end if;
  end loop;
  if jsonb_array_length(coalesce(p_datos -> 'modulos', '[]')) > 200 or jsonb_array_length(coalesce(p_datos -> 'tipos', '[]')) > 200 or jsonb_array_length(coalesce(p_datos -> 'habitaciones', '[]')) > 5000
     or jsonb_array_length(coalesce(p_datos -> 'tarifas', '[]')) > 200 or jsonb_array_length(coalesce(p_datos -> 'temporadas', '[]')) > 500 then
    raise exception 'HOTEL_IMPORTAR: demasiadas filas (máximo 200 módulos, 200 tipos, 5000 habitaciones y 500 temporadas)' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_datos -> 'habitaciones', '[]')) = 0 then raise exception 'HOTEL_IMPORTAR: la hoja Habitaciones está vacía' using errcode = '22023'; end if;
  h := coalesce(p_datos -> 'hotel', '{}'::jsonb); nm := btrim(coalesce(h ->> 'nombre', ''));
  if nm = '' then raise exception 'HOTEL_IMPORTAR: falta el nombre del hotel (hoja Hotel)' using errcode = '22023'; end if;
  if exists (select 1 from hot.hoteles where empresa_id = p_empresa and lower(btrim(nombre)) = lower(nm)) then
    raise exception 'HOTEL_IMPORTAR: ya existe el hotel «%» en esta empresa; la importación no mezcla ni sobrescribe', nm using errcode = '22023';
  end if;
  begin
    insert into hot.hoteles (empresa_id, nombre, direccion) values (p_empresa, nm, nullif(btrim(coalesce(h ->> 'direccion', '')), '')) returning id into hid;
    insert into hot.politicas (empresa_id, hotel_id, hora_checkin, hora_checkout, iva, turismo, anticipo_pct, finde_pct, larga_noches, larga_pct, cancel_horas, texto_cancelacion, zona)
    values (p_empresa, hid, coalesce(nullif(h ->> 'checkin', '')::time, '15:00'), coalesce(nullif(h ->> 'checkout', '')::time, '12:00'),
      coalesce(nullif(h ->> 'iva', '')::numeric, 12), coalesce(nullif(h ->> 'turismo', '')::numeric, 10), coalesce(nullif(h ->> 'anticipo', '')::numeric, 30),
      coalesce(nullif(h ->> 'finde', '')::numeric, 0), coalesce(nullif(h ->> 'larga_noches', '')::int, 7), coalesce(nullif(h ->> 'larga_pct', '')::numeric, 0),
      coalesce(nullif(h ->> 'cancel_horas', '')::int, 48), nullif(btrim(coalesce(h ->> 'texto_cancelacion', '')), ''), coalesce(nullif(btrim(coalesce(h ->> 'zona', '')), ''), 'America/Guatemala'));
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'modulos', '[]')) - 1 loop
      x := p_datos -> 'modulos' -> i; donde := format('hoja Módulos, fila %s', i + 2);
      if mods ? lower(btrim(coalesce(x ->> 'nombre', ''))) then raise exception 'módulo repetido «%»', x ->> 'nombre'; end if;
      insert into hot.modulos (empresa_id, hotel_id, nombre, niveles, orden) values (p_empresa, hid, btrim(x ->> 'nombre'), coalesce(nullif(x ->> 'niveles', '')::int, 1), i) returning id into mid;
      mods := mods || jsonb_build_object(lower(btrim(x ->> 'nombre')), mid);
    end loop;
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'tipos', '[]')) - 1 loop
      x := p_datos -> 'tipos' -> i; donde := format('hoja Tipos, fila %s', i + 2);
      if tips ? lower(btrim(coalesce(x ->> 'codigo', ''))) then raise exception 'código de tipo repetido «%»', x ->> 'codigo'; end if;
      insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base)
      values (p_empresa, hid, lower(btrim(x ->> 'codigo')), btrim(x ->> 'nombre'), coalesce(nullif(x ->> 'capacidad', '')::int, 2), coalesce(nullif(x ->> 'precio', '')::numeric, 0)) returning id into tid;
      tips := tips || jsonb_build_object(lower(btrim(x ->> 'codigo')), jsonb_build_object('id', tid, 'cap', coalesce(nullif(x ->> 'capacidad', '')::int, 2)));
    end loop;
    for i in 0 .. jsonb_array_length(p_datos -> 'habitaciones') - 1 loop
      x := p_datos -> 'habitaciones' -> i; donde := format('hoja Habitaciones, fila %s', i + 2);
      if not mods ? lower(btrim(coalesce(x ->> 'modulo', ''))) then raise exception 'el módulo «%» no está en la hoja Módulos', coalesce(x ->> 'modulo', ''); end if;
      if not tips ? lower(btrim(coalesce(x ->> 'tipo', ''))) then raise exception 'el tipo «%» no está en la hoja Tipos', coalesce(x ->> 'tipo', ''); end if;
      insert into hot.habitaciones (empresa_id, hotel_id, modulo_id, nivel, tipo_id, tipo, capacidad, codigo, notas)
      values (p_empresa, hid, (mods ->> lower(btrim(x ->> 'modulo')))::bigint, coalesce(nullif(x ->> 'nivel', '')::int, 1), (tips -> lower(btrim(x ->> 'tipo')) ->> 'id')::bigint,
        lower(btrim(x ->> 'tipo')), (tips -> lower(btrim(x ->> 'tipo')) ->> 'cap')::int, btrim(x ->> 'codigo'), nullif(btrim(coalesce(x ->> 'notas', '')), ''));
    end loop;
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'tarifas', '[]')) - 1 loop
      x := p_datos -> 'tarifas' -> i; donde := format('hoja Tarifas, fila %s', i + 2);
      if not tips ? lower(btrim(coalesce(x ->> 'tipo', ''))) then raise exception 'el tipo «%» no está en la hoja Tipos', coalesce(x ->> 'tipo', ''); end if;
      foreach k in array array['baja', 'alta', 'feriado'] loop
        v := nullif(x ->> k, '')::numeric;
        if v is not null then
          insert into hot.tarifas (empresa_id, hotel_id, tipo_id, temporada, precio) values (p_empresa, hid, (tips -> lower(btrim(x ->> 'tipo')) ->> 'id')::bigint, k, v); nt := nt + 1;
        end if;
      end loop;
    end loop;
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'temporadas', '[]')) - 1 loop
      x := p_datos -> 'temporadas' -> i; donde := format('hoja Temporadas, fila %s', i + 2);
      insert into hot.temporadas (empresa_id, hotel_id, nombre, tipo, desde, hasta) values (p_empresa, hid, btrim(x ->> 'nombre'), lower(btrim(x ->> 'tipo')), (x ->> 'desde')::date, (x ->> 'hasta')::date);
    end loop;
    r := jsonb_build_object('hotel', nm, 'modulos', (select count(*) from hot.modulos where hotel_id = hid), 'tipos', (select count(*) from hot.tipos_habitacion where hotel_id = hid),
      'habitaciones', (select count(*) from hot.habitaciones where hotel_id = hid), 'tarifas', nt, 'temporadas', (select count(*) from hot.temporadas where hotel_id = hid));
    if not p_guardar then raise exception 'HOTEL_IMPORTAR_PRUEBA'; end if;
  exception when others then
    if sqlerrm = 'HOTEL_IMPORTAR_PRUEBA' then return r || jsonb_build_object('ok', true, 'guardado', false); end if;
    raise exception 'HOTEL_IMPORTAR: % (%)', case
      when sqlstate = '23505' then 'código o nombre repetido'
      when sqlstate = '23P01' then 'temporadas que se traslapan'
      when sqlstate in ('22P02', '22007', '22008', '22003') then 'valor no válido: ' || sqlerrm
      when sqlstate = '23514' and sqlerrm !~ '^HOTEL_' then 'valor fuera de rango'
      else regexp_replace(sqlerrm, '^HOTEL_[A-Z_]+: ', '') end, donde using errcode = '22023';
  end;
  perform core.auditar(p_empresa, 'hotel_importado', 'hotel', hid::text, null, r, 'plataforma');
  return r || jsonb_build_object('ok', true, 'guardado', true, 'hotel_id', hid);
end $$;
revoke all on function hot.importar_hotel(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function hot.importar_hotel(uuid, jsonb, boolean) to authenticated;
commit;
