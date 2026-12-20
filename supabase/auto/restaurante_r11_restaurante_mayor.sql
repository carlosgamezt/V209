-- NEXA Restaurantes R11 (16-dic-2026, Carlos): «el restaurante La Casa del Marisco, el de ahorita, cámbiale el nombre a Restaurante Mayor
-- y duplícalo; el otro que mantenga La Casa del Marisco … el nuevo es prácticamente de 0» (los usuarios actuales se quedan en el actual).
--   1. La empresa actual «La Casa del Marisco» pasa a llamarse «Restaurante Mayor»: conserva su id, personal, cobros, facturas, turnos y envíos.
--      Se le quita el logo de La Casa del Marisco (el archivo sigue; se puede volver a poner en res.config.datos.logo).
--   2. Se crea una «La Casa del Marisco» NUEVA desde cero: mismos módulos activos y límites, el creador con sus mismos roles globales,
--      la misma configuración (con el logo), las mismas mesas y la misma carta (productos activos). Sin personal, cuentas, cobros, turnos ni facturas.
-- Solo agrega y renombra; idempotente (por nombre). Reversión: dar de baja la nueva desde el Panel CORE y renombrar «Restaurante Mayor».
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $r11$
declare f uuid; e uuid; dueno uuid; n int; r record; ids uuid[]; p int := 0; m int := 0; nueva boolean := false; renombrada boolean := false;
begin
  select count(*) into n from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo'
    where em.nombre_comercial = 'Restaurante Mayor' and em.estado <> 'baja';
  if n > 1 then raise notice 'R11: hay % «Restaurante Mayor», no se toca nada', n; return; end if;
  if n = 0 then
    select count(*) into n from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo'
      where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja';
    if n <> 1 then raise notice 'R11: «La Casa del Marisco» con restaurante activo no es única (%), no se toca nada', n; return; end if;
    select em.id into f from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo'
      where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja';
    update core.empresas set nombre_comercial = 'Restaurante Mayor' where id = f;
    update res.config set datos = datos - 'logo' where empresa_id = f and datos ->> 'logo' = 'logos/la-casa-del-marisco.png';
    perform core.auditar(f, 'empresa_renombrada', 'empresa', f::text, jsonb_build_object('nombre', 'La Casa del Marisco'), jsonb_build_object('nombre', 'Restaurante Mayor', 'paso', 'restaurante_r11'), 'plataforma');
    renombrada := true;
  end if;
  select em.id, em.creado_por into f, dueno from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo'
    where em.nombre_comercial = 'Restaurante Mayor' and em.estado <> 'baja';
  select count(*) into n from core.empresas where nombre_comercial = 'La Casa del Marisco' and estado <> 'baja';
  if n > 1 then raise notice 'R11: hay % «La Casa del Marisco», no se crea otra', n; return; end if;
  select id into e from core.empresas where nombre_comercial = 'La Casa del Marisco' and estado <> 'baja';
  if e is null then
    insert into core.empresas (nombre_comercial, creado_por) values ('La Casa del Marisco', dueno) returning id into e; nueva := true;
    perform core.auditar(e, 'empresa_creada', 'empresa', e::text, null, jsonb_build_object('nombre', 'La Casa del Marisco', 'copia_de', 'Restaurante Mayor', 'desde_cero', true, 'paso', 'restaurante_r11'), 'plataforma');
  end if;
  insert into core.empresa_modulos (empresa_id, modulo, estado, origen, config, activado_en)
  select e, mo.modulo, 'activo', 'manual', mo.config, now() from core.empresa_modulos mo where mo.empresa_id = f and mo.estado = 'activo'
  on conflict (empresa_id, modulo) do nothing;
  if to_regclass('core.empresa_limites') is not null then
    execute 'insert into core.empresa_limites (empresa_id, modulo, limites, motivo, definido_por) select $1, l.modulo, l.limites, ''Copia de Restaurante Mayor (R11)'', l.definido_por from core.empresa_limites l where l.empresa_id = $2 on conflict (empresa_id, modulo) do nothing' using e, f;
  end if;
  if dueno is not null then
    insert into core.membresias (empresa_id, user_id, invitado_por) values (e, dueno, dueno) on conflict (empresa_id, user_id) do nothing;
    for r in select distinct ro.modulo, ro.codigo from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id
             where mr.empresa_id = f and mr.user_id = dueno and ro.empresa_id is null and (ro.modulo = 'core' or core.modulo_vigente(e, ro.modulo)) loop
      ids := core.resolver_roles(e, jsonb_build_array(jsonb_build_object('modulo', r.modulo, 'codigo', r.codigo)));
      insert into core.membresia_roles (empresa_id, user_id, rol_id) select e, dueno, x from unnest(ids) x on conflict do nothing;
    end loop;
  end if;
  insert into res.config (empresa_id, datos) select e, c.datos from res.config c where c.empresa_id = f on conflict (empresa_id) do nothing;
  insert into res.config (empresa_id) values (e) on conflict (empresa_id) do nothing;
  update res.config set datos = datos || '{"logo":"logos/la-casa-del-marisco.png"}'::jsonb where empresa_id = e and datos ->> 'logo' is distinct from 'logos/la-casa-del-marisco.png';
  if not exists (select 1 from res.mesas where empresa_id = e) then
    insert into res.mesas (empresa_id, codigo, zona, sillas, redonda, orden)
    select e, me.codigo, me.zona, me.sillas, me.redonda, me.orden from res.mesas me where me.empresa_id = f and me.activa;
    get diagnostics m = row_count;
  end if;
  if not exists (select 1 from res.productos where empresa_id = e) then
    insert into res.productos (empresa_id, nombre, categoria, precio, estacion, modificadores, orden)
    select e, pr.nombre, pr.categoria, pr.precio, pr.estacion, pr.modificadores, pr.orden from res.productos pr where pr.empresa_id = f and pr.activo;
    get diagnostics p = row_count;
  end if;
  if exists (select 1 from res.fel_habilitadas where empresa_id = f) then
    insert into res.fel_habilitadas (empresa_id, nota) values (e, 'Demostración 16-dic-2026 (copia de Restaurante Mayor)') on conflict (empresa_id) do nothing;
  end if;
  raise notice 'R11: renombrada %, nueva %: % productos y % mesas', renombrada, nueva, p, m;
end $r11$;
select jsonb_build_object('paso', 'restaurante_r11_restaurante_mayor',
  'mayor', (select count(*) from core.empresas where nombre_comercial = 'Restaurante Mayor' and estado <> 'baja'),
  'marisco', (select count(*) from core.empresas where nombre_comercial = 'La Casa del Marisco' and estado <> 'baja'),
  'marisco_vigente', (select bool_and(core.modulo_vigente(id, 'restaurante')) from core.empresas where nombre_comercial = 'La Casa del Marisco' and estado <> 'baja'),
  'marisco_miembros', (select count(*) from core.membresias mb join core.empresas em on em.id = mb.empresa_id where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja'),
  'marisco_productos', (select count(*) from res.productos pr join core.empresas em on em.id = pr.empresa_id where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja'),
  'marisco_mesas', (select count(*) from res.mesas me join core.empresas em on em.id = me.empresa_id where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja'),
  'marisco_pagos', (select count(*) from res.pagos pg join core.empresas em on em.id = pg.empresa_id where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja'),
  'mayor_miembros', (select count(*) from core.membresias mb join core.empresas em on em.id = mb.empresa_id where em.nombre_comercial = 'Restaurante Mayor' and em.estado <> 'baja'),
  'mayor_pagos', (select count(*) from res.pagos pg join core.empresas em on em.id = pg.empresa_id where em.nombre_comercial = 'Restaurante Mayor' and em.estado <> 'baja')) as restaurante_r11;
commit;
