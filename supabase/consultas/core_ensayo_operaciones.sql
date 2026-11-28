-- NEXA CORE · ENSAYO de integración de Operaciones (solo lectura: solo lee public.pa_profiles y el catálogo; no escribe nada). Solo conteos agregados: sin nombres, correos ni identificadores de personas.
select jsonb_pretty(jsonb_build_object(
 'ensayo', core.integrar_operaciones(false),
 'alcance_por_rol_en_nexa', (select coalesce(jsonb_object_agg(rol, d), '{}'::jsonb) from (
    select coalesce(role, '(vacío)') as rol, jsonb_build_object('total', count(*), 'con_region', count(*) filter (where coalesce(region, '') <> ''), 'con_sucursal', count(*) filter (where coalesce(branch, '') <> ''), 'con_sucursales_asignadas', count(*) filter (where assigned is not null and assigned::text not in ('null', '[]'))) as d
    from public.pa_profiles group by role) x),
 'personas_por_region', (select coalesce(jsonb_object_agg(coalesce(nullif(region, ''), '(sin región)'), n), '{}'::jsonb) from (select region, count(*) n from public.pa_profiles group by region) z),
 'permisos_por_rol_en_core', (select coalesce(jsonb_object_agg(codigo, n), '{}'::jsonb) from (select r.codigo, count(rp.rol_id) n from core.roles r left join core.rol_permisos rp on rp.rol_id = r.id where r.modulo = 'operaciones' and r.empresa_id is null group by r.codigo) y),
 'roles_propios_definidos_en_nexa', (select coalesce(jsonb_object_agg(k, jsonb_build_object('etiqueta', v -> 'label', 'vistas', v -> 'perm' -> 'views', 'alcance', v -> 'perm' -> 'scope')), '{}'::jsonb)
    from public.pa_docs d, jsonb_each(coalesce(d.data -> 'roles', '{}'::jsonb)) as e(k, v) where d.col = 'meta' and d.id = 'cfg' and coalesce((v ->> 'custom')::boolean, false)),
 'empresas_o_membresias_existentes_en_core', jsonb_build_object('empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias), 'integraciones', (select count(*) from core.integraciones))
)) as core_ensayo_operaciones;
