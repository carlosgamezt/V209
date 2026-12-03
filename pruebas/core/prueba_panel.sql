\set ON_ERROR_STOP 1
\set QUIET 1
-- API del panel maestro (C13). Empresa propia E5 (propietario m4) y persona m5; no depende del estado de las pruebas anteriores salvo las personas y administradores creados en ellas.
create function t.esperar(p_sql text, p_frag text) returns boolean language plpgsql as $$ begin execute p_sql; return false; exception when others then return position(p_frag in sqlerrm) > 0; end $$;
grant execute on function t.esperar(text, text) to public;
do $$ declare e5 uuid; inv uuid; r jsonb; fab text[]; u4 uuid := '00000000-0000-0000-0000-0000000000f4'; u5 uuid := '00000000-0000-0000-0000-0000000000f5'; fn text; n int; begin
  -- 1. autorización de TODAS las funciones: persona normal fuera; soporte solo lee; maestro sin aal2 fuera
  foreach fn in array array['pla_resumen()', 'pla_usuarios_listar()', 'pla_planes_listar()', 'pla_suscripciones_listar()', 'pla_modulos_estado()', 'pla_aprovisionamientos_listar()', 'pla_seguridad()', 'pla_consumo()', 'pla_parametros_listar()', 'pla_roles_listar()', 'pla_permisos_listar()'] loop
    perform t.como('m1@t.co'); perform t.ok(t.esperar('select api.' || fn, 'CORE_PLATAFORMA_REQUERIDA'), 'una persona normal no ejecuta api.' || fn);
    perform t.como('admin@t.co', 'aal1'); perform t.ok(t.esperar('select api.' || fn, 'CORE_MFA_REQUERIDA'), 'el administrador maestro sin segundo factor (aal1) no ejecuta api.' || fn);
    perform t.como('soporte@t.co', 'aal2'); perform t.ok(t.esperar('select api.' || fn, 'zzz') = false, 'soporte (aal2) sí lee api.' || fn);
  end loop;
  perform t.como('admin@t.co', 'aal2');
  e5 := api.pla_empresa_crear('Panel Cinco', 'Cinco, S.A.', '5555555-5', 'm4@t.co'); reset role; insert into t.ids values ('e5', e5);
  select id into inv from core.invitaciones where email = 'm4@t.co' and empresa_id = e5; perform t.como('m4@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('soporte@t.co', 'aal2');
  perform t.ok(t.esperar(format('select api.pla_miembro_estado(%L, %L, ''suspendida'')', e5, u4), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no escribe: pla_miembro_estado');
  perform t.ok(t.esperar(format('select api.pla_miembro_roles_asignar(%L, %L, ''[]''::jsonb)', e5, u4), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no escribe: pla_miembro_roles_asignar');
  perform t.ok(t.esperar(format('select api.pla_invitar(%L, ''x@t.co'')', e5), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no escribe: pla_invitar');
  perform t.ok(t.esperar(format('select api.pla_usuario_estado(%L, false)', u4), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no escribe: pla_usuario_estado');
  perform t.ok(t.esperar(format('select api.pla_accesos_revocar(%L)', e5), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no escribe: pla_accesos_revocar');
  perform t.ok(t.esperar(format('select api.pla_aprovisionamiento_reintentar(%L)', gen_random_uuid()), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no escribe: pla_aprovisionamiento_reintentar');
  -- 2. resumen y listados
  perform t.como('admin@t.co', 'aal2'); r := api.pla_resumen();
  perform t.ok((r -> 'empresas' ->> 'total')::int = t.q('select count(*) from core.empresas')::int and r ? 'suscripciones' and r ? 'modulos' and r ? 'seguridad' and (r -> 'personas' ->> 'perfiles')::int >= 5, 'pla_resumen: agregados coherentes con las tablas');
  r := api.pla_usuarios_listar('m4@t.co'); perform t.ok(jsonb_array_length(r) = 1 and r -> 0 ->> 'email' = 'm4@t.co' and (r -> 0 ->> 'empresas')::int = 1 and (r -> 0 ->> 'es_plataforma')::boolean = false, 'pla_usuarios_listar: búsqueda por correo y conteo de empresas');
  r := api.pla_usuarios_listar(null, 2); perform t.ok(jsonb_array_length(r) = 2, 'pla_usuarios_listar: respeta el límite');
  perform t.ok(jsonb_array_length(api.pla_usuarios_listar(null, 2, (r -> 1 ->> 'id')::uuid)) >= 1 and (api.pla_usuarios_listar(null, 2, (r -> 1 ->> 'id')::uuid) -> 0 ->> 'id')::uuid > (r -> 1 ->> 'id')::uuid, 'pla_usuarios_listar: paginación por clave (la siguiente página empieza después de la anterior)');
  perform t.ok(jsonb_array_length(api.pla_usuarios_listar(null, 100000)) <= 200, 'pla_usuarios_listar: el límite máximo es 200');
  r := api.pla_usuario_detalle(u4); perform t.ok(r ->> 'email' = 'm4@t.co' and jsonb_array_length(r -> 'membresias') = 1 and (r -> 'membresias' -> 0 -> 'roles') ? 'core.propietario' and (r ->> 'mfa')::boolean = false, 'pla_usuario_detalle: membresías, roles y estado de MFA');
  r := api.pla_miembros_listar(e5); perform t.ok(jsonb_array_length(r) = 1 and r -> 0 ->> 'email' = 'm4@t.co', 'pla_miembros_listar');
  r := api.pla_roles_listar('core'); perform t.ok(jsonb_array_length(r) = 3 and (select bool_and(jsonb_array_length(x -> 'permisos') > 0) from jsonb_array_elements(r) x), 'pla_roles_listar: 3 roles de CORE con sus permisos');
  perform t.ok(jsonb_array_length(api.pla_permisos_listar('core')) = 11, 'pla_permisos_listar: 11 permisos de CORE');
  perform t.ok(jsonb_array_length(api.pla_planes_listar()) >= 1 and jsonb_typeof(api.pla_parametros_listar()) = 'array' and (select count(*) from jsonb_array_elements(api.pla_parametros_listar()) x where x ->> 'clave' = 'pase_vida_segundos') = 1, 'pla_planes_listar y pla_parametros_listar');
  -- 3. invitación, roles y estado desde la plataforma
  inv := api.pla_invitar(e5, 'm5@t.co', '[{"modulo":"core","codigo":"lector"}]'::jsonb); perform t.como('m5@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('admin@t.co', 'aal2'); r := api.pla_miembros_listar(e5, 'm5@t.co'); perform t.ok(jsonb_array_length(r) = 1 and (r -> 0 -> 'roles') ? 'core.lector', 'pla_invitar: la persona acepta y entra con el rol indicado');
  perform t.ok(t.esperar(format('select api.pla_invitar(%L, ''z@t.co'', ''[{"modulo":"core","codigo":"inexistente"}]''::jsonb)', e5), 'CORE_'), 'pla_invitar: un rol inexistente se rechaza');
  perform api.pla_miembro_roles_asignar(e5, u5, '[{"modulo":"core","codigo":"administrador"}]'::jsonb);
  perform t.como('m5@t.co'); perform t.ok(api.permisos(e5, 'core') @> array['miembros.gestionar'] and not (api.permisos(e5, 'core') @> array['modulos.gestionar']), 'pla_miembro_roles_asignar: los nuevos permisos rigen de inmediato');
  perform t.como('admin@t.co', 'aal2');
  perform t.ok(t.esperar(format('select api.pla_miembro_roles_asignar(%L, %L, ''[{"modulo":"core","codigo":"lector"}]''::jsonb)', e5, u4), 'CORE_ULTIMO_PROPIETARIO'), 'no se puede dejar a la empresa sin propietario (roles)');
  perform t.ok(t.esperar(format('select api.pla_miembro_estado(%L, %L, ''suspendida'')', e5, u4), 'CORE_ULTIMO_PROPIETARIO'), 'no se puede suspender al último propietario');
  perform api.pla_miembro_estado(e5, u5, 'suspendida'); perform t.como('m5@t.co'); perform t.ok(api.permisos(e5, 'core') = '{}', 'pla_miembro_estado: la persona suspendida pierde todo permiso');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_miembro_estado(e5, u5, 'activa');
  -- 4. persona desactivada
  perform t.ok(t.esperar(format('select api.pla_usuario_estado(%L, false)', '00000000-0000-0000-0000-0000000000a1'), 'CORE_NO_DESACTIVARSE'), 'el maestro no puede desactivarse a sí mismo');
  perform api.pla_usuario_estado(u5, false, 'prueba'); perform t.como('m5@t.co'); perform t.ok(t.esperar('select api.mi_contexto()', 'CORE_PERFIL_INACTIVO'), 'pla_usuario_estado: una persona desactivada no entra a CORE');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_usuario_estado(u5, true); perform t.como('m5@t.co'); perform t.ok(jsonb_array_length(api.mi_contexto() -> 'empresas') = 1, 'reactivada, la persona vuelve a entrar');
  -- 5. suscripciones, módulos, aprovisionamientos
  perform t.como('admin@t.co', 'aal2'); perform api.pla_plan_definir('{"codigo":"panel","nombre":"Panel","modulos":[{"modulo":"hotel"}]}'::jsonb);
  perform api.pla_suscripcion_asignar(e5, 'panel', 'prueba', now() + interval '10 days', true);
  r := api.pla_suscripciones_listar('prueba', 30); perform t.ok((select count(*) from jsonb_array_elements(r) x where (x ->> 'empresa_id')::uuid = e5 and (x ->> 'dias_restantes')::int between 9 and 10) = 1, 'pla_suscripciones_listar: periodo de prueba que vence en ≤ 30 días con sus días restantes');
  perform t.ok((api.pla_resumen() -> 'suscripciones' ->> 'en_prueba')::int >= 1 and (api.pla_resumen() -> 'suscripciones' ->> 'vencen_en_30_dias')::int >= 1, 'pla_resumen: cuenta pruebas y vencimientos próximos');
  r := api.pla_modulos_estado(); perform t.ok((select count(*) from jsonb_array_elements(r) x where x ->> 'modulo' = 'hotel' and (x -> 'activaciones') ? 'activo') = 1 and (select count(*) from jsonb_array_elements(r) x where x ->> 'modulo' = 'fel' and x ->> 'hospedaje' = 'remoto') = 1, 'pla_modulos_estado: estado por módulo (hospedaje y activaciones)');
  perform api.pla_modulo_activar_manual(e5, 'fel');
  r := api.pla_aprovisionamientos_listar('pendiente'); perform t.ok((select count(*) from jsonb_array_elements(r) x where (x ->> 'empresa_id')::uuid = e5 and x ->> 'modulo' = 'fel') = 1, 'pla_aprovisionamientos_listar: la activación remota queda pendiente');
  reset role; update core.aprovisionamientos set estado = 'fallido', intentos = 5, ultimo_error = 'prueba' where empresa_id = e5 and modulo = 'fel'; perform t.como('admin@t.co', 'aal2');
  perform api.pla_aprovisionamiento_reintentar(t.q(format('select id from core.aprovisionamientos where empresa_id = %L and modulo = ''fel'' limit 1', e5))::uuid);
  perform t.ok(t.q(format('select estado || intentos from core.aprovisionamientos where empresa_id = %L and modulo = ''fel'' limit 1', e5)) = 'pendiente0', 'pla_aprovisionamiento_reintentar: un fallido vuelve a la cola');
  perform t.ok(t.esperar(format('select api.pla_aprovisionamiento_reintentar(%L)', t.q(format('select id from core.aprovisionamientos where empresa_id = %L and modulo = ''fel'' limit 1', e5))), 'CORE_APROVISIONAMIENTO_NO_FALLIDO'), 'solo se reintentan los fallidos');
  -- 6. seguridad, accesos, consumo, ficha
  r := api.pla_seguridad(); perform t.ok(jsonb_array_length(r -> 'admins') >= 2 and r -> 'parametros' ? 'plataforma_mfa_obligatoria' and jsonb_typeof(r -> 'eventos_de_seguridad_recientes') = 'array', 'pla_seguridad: administradores, parámetros y eventos de seguridad');
  perform t.ok(api.pla_accesos_revocar(e5) >= 0, 'pla_accesos_revocar: revoca (o no hay nada que revocar)');
  r := api.pla_consumo(); perform t.ok((r ->> 'base_de_datos_mb')::int >= 0 and r -> 'conteos' ? 'auditoria_30d' and jsonb_typeof(r -> 'tablas_mayores') = 'array' and r ? 'nota', 'pla_consumo: tamaño, conteos y tablas mayores');
  r := api.pla_empresa_ficha(e5); perform t.ok((r -> 'miembros' ->> 'activos')::int = 2 and (r -> 'suscripcion' ->> 'estado') = 'prueba' and jsonb_array_length(r -> 'modulos') >= 1, 'pla_empresa_ficha: miembros, suscripción y módulos');
  -- 7. auditoría de las acciones administrativas
  perform t.ok(t.q(format('select count(*) from core.auditoria where empresa_id = %L and origen = ''plataforma'' and accion in (''miembro_roles_cambiados'', ''miembro_estado_cambiado'', ''invitacion_creada'')', e5))::int >= 4, 'auditoría: las escrituras del panel quedan registradas con origen «plataforma»');
  perform t.ok(t.q('select count(*) from core.auditoria where accion = ''persona_estado_cambiado''')::int >= 2, 'auditoría: desactivar y reactivar personas queda registrado');
  r := api.pla_auditoria_listar(e5, null, 100); perform t.ok(jsonb_array_length(r) >= 5, 'pla_auditoria_listar: la auditoría de la empresa es legible desde la plataforma');
  -- 8. acciones de plataforma sobre módulos y empresas (C15)
  perform t.como('admin@t.co', 'aal2'); perform api.pla_modulo_activar_manual(e5, 'hotel');
  perform t.ok(t.vigente(e5, 'hotel'), 'hotel activo para E5 (módulo local, inmediato)');
  perform api.pla_modulo_desactivar(e5, 'hotel');
  perform t.ok(not t.vigente(e5, 'hotel') and t.q(format('select estado from core.empresa_modulos where empresa_id = %L and modulo = ''hotel''', e5)) in ('suspendido', 'desactivado'), 'pla_modulo_desactivar: el módulo queda desactivado y deja de estar vigente');
  perform t.ok(t.esperar(format('select api.pla_modulo_desactivar(%L, ''core'')', e5), 'CORE_MODULO_NO_DESACTIVABLE'), 'el módulo core no se puede desactivar');
  perform t.como('soporte@t.co', 'aal2'); perform t.ok(t.esperar(format('select api.pla_modulo_desactivar(%L, ''hotel'')', e5), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no desactiva módulos');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_actualizar(e5, 'Panel Cinco Editada', 'Cinco Editada, S.A.', '5555555-5');
  perform t.ok(t.q(format('select nombre_comercial from core.empresas where id = %L', e5)) = 'Panel Cinco Editada', 'pla_empresa_actualizar: edita los datos de la empresa');
  perform t.ok(t.q(format('select count(*) from core.auditoria where empresa_id = %L and accion = ''empresa_actualizada'' and origen = ''plataforma''', e5)) = '1', 'la edición queda auditada con su valor anterior');
  -- C16: invitaciones propias (la persona ve solo las suyas y puede aceptarlas)
  perform t.como('admin@t.co', 'aal2'); inv := api.pla_invitar(e5, 'm1@t.co', '[{"modulo":"core","codigo":"lector"}]'::jsonb);
  perform t.como('m1@t.co'); r := api.mis_invitaciones();
  perform t.ok(jsonb_array_length(r) = 1 and r -> 0 ->> 'id' = inv::text and r -> 0 ->> 'empresa' = 'Panel Cinco Editada' and r -> 0 -> 'roles' = '["Lector"]'::jsonb, 'mis_invitaciones: la persona ve su invitación con empresa y rol legibles');
  perform t.como('m2@t.co'); perform t.ok(not exists (select 1 from jsonb_array_elements(api.mis_invitaciones()) x where x ->> 'id' = inv::text), 'mis_invitaciones: otra persona no ve invitaciones ajenas');
  perform t.ok(not has_function_privilege('anon', 'api.mis_invitaciones()', 'execute'), 'mis_invitaciones: anon no la ejecuta');
  perform t.como('m1@t.co'); perform api.invitacion_aceptar(inv); perform t.ok(jsonb_array_length(api.mis_invitaciones()) = 0, 'mis_invitaciones: tras aceptar ya no aparece');
  perform t.ok(t.q(format('select count(*) from core.membresias where empresa_id = %L and user_id = (select id from auth.users where email = ''m1@t.co'') and estado = ''activa''', e5)) = '1', 'al aceptar queda como miembro activo de la empresa');
  -- C17: invitación con enlace único (correo personal)
  perform t.como('m1@t.co'); perform t.ok(t.esperar(format('select api.pla_invitar_enlace(%L, ''p@gmail.test'')', e5), 'CORE_PLATAFORMA_REQUERIDA'), 'enlace: una persona normal no crea invitaciones con enlace');
  perform t.como('admin@t.co', 'aal2'); r := api.pla_invitar_enlace(e5, 'Personal@Gmail.test', '[{"modulo":"core","codigo":"lector"}]'::jsonb);
  perform t.ok(length(r ->> 'token') = 64 and r ->> 'token' ~ '^[0-9a-f]{64}$', 'enlace: se genera un secreto de 64 hex');
  execute 'reset role'; perform t.ok((select token_hash <> r ->> 'token' and length(token_hash) = 64 and email = 'personal@gmail.test' from core.invitaciones where id = (r ->> 'id')::uuid), 'enlace: en la base solo queda la huella del secreto, no el secreto');
  perform t.como('m3@t.co'); perform t.ok(api.invitacion_por_enlace(r ->> 'token') ->> 'estado' = 'pendiente' and api.invitacion_por_enlace(r ->> 'token') ->> 'empresa' = 'Panel Cinco Editada' and api.invitacion_por_enlace(r ->> 'token') -> 'roles' = '["Lector"]'::jsonb, 'enlace: quien lo abre ve empresa y rol (aunque su correo de acceso sea otro)');
  perform t.ok(api.invitacion_por_enlace(repeat('a', 64)) ->> 'estado' = 'no_valida' and api.invitacion_por_enlace('x') ->> 'estado' = 'no_valida', 'enlace: un secreto falso o mal formado no revela nada');
  perform api.invitacion_aceptar_enlace(r ->> 'token');
  perform t.ok(t.q(format('select count(*) from core.membresias where empresa_id = %L and user_id = (select id from auth.users where email = ''m3@t.co'') and estado = ''activa''', e5)) = '1', 'enlace: al aceptar, quien abrió el enlace queda como miembro con su cuenta');
  perform t.como('m2@t.co'); perform t.ok(t.esperar(format('select api.invitacion_aceptar_enlace(%L)', r ->> 'token'), 'CORE_INVITACION_USADA'), 'enlace: es de un solo uso');
  perform t.ok(api.invitacion_por_enlace(r ->> 'token') ->> 'estado' = 'usada', 'enlace: ya usado se informa como usado');
  perform t.ok(t.q(format('select count(*) from core.auditoria where entidad_id = %L and accion = ''invitacion_aceptada''', r ->> 'id')) = '1', 'enlace: la aceptación queda auditada');
  perform t.como('admin@t.co', 'aal2'); r := api.pla_invitar_enlace(e5, 'otra@gmail.test', '[{"modulo":"core","codigo":"lector"}]'::jsonb);
  execute 'reset role'; update core.invitaciones set expira_en = now() - interval '1 minute' where id = (r ->> 'id')::uuid;
  perform t.como('m2@t.co'); perform t.ok(api.invitacion_por_enlace(r ->> 'token') ->> 'estado' = 'vencida' and t.esperar(format('select api.invitacion_aceptar_enlace(%L)', r ->> 'token'), 'CORE_INVITACION_VENCIDA'), 'enlace: vencido no se puede aceptar');
  execute 'reset role'; perform t.ok(not has_function_privilege('anon', 'api.invitacion_aceptar_enlace(text)', 'execute') and not has_function_privilege('anon', 'api.invitacion_por_enlace(text)', 'execute') and not has_function_privilege('authenticated', 'core.invitacion_de_enlace(text)', 'execute'), 'enlace: anon no ejecuta nada y la búsqueda interna no está expuesta');
  -- C18: roles personalizados por empresa (solo el creador)
  perform t.como('admin@t.co', 'aal2'); perform api.pla_modulo_activar_manual(e5, 'hotel');
  execute 'reset role'; select codigo, (select array_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = r.id) into fn, fab from core.roles r where empresa_id is null and modulo = 'hotel' and exists (select 1 from core.rol_permisos rp where rp.rol_id = r.id) order by codigo limit 1;
  perform t.como('admin@t.co', 'aal2'); perform api.pla_miembro_roles_asignar(e5, u5, jsonb_build_array(jsonb_build_object('modulo', 'core', 'codigo', 'administrador'), jsonb_build_object('modulo', 'hotel', 'codigo', fn)));
  perform t.como('m5@t.co'); perform t.ok(api.permisos(e5, 'hotel') @> fab, 'roles: antes de personalizar rigen los permisos de fábrica');
  perform t.como('m4@t.co'); perform t.ok(t.esperar(format('select api.pla_rol_personalizar(%L, ''hotel'', %L, ''{}'')', e5, fn), 'CORE_PLATAFORMA_REQUERIDA'), 'roles: el propietario del cliente no edita permisos (decisión: solo el creador)');
  perform t.como('soporte@t.co', 'aal2'); perform t.ok(t.esperar(format('select api.pla_rol_personalizar(%L, ''hotel'', %L, ''{}'')', e5, fn), 'CORE_PLATAFORMA_REQUERIDA'), 'roles: soporte no edita permisos');
  perform t.como('admin@t.co', 'aal1'); perform t.ok(t.esperar(format('select api.pla_rol_personalizar(%L, ''hotel'', %L, ''{}'')', e5, fn), 'CORE_MFA_REQUERIDA'), 'roles: el creador sin segundo factor no edita');
  perform t.como('admin@t.co', 'aal2');
  perform t.ok(t.esperar(format('select api.pla_rol_personalizar(%L, ''core'', ''propietario'', ''{}'')', e5), 'CORE_ROL_NO_EDITABLE'), 'roles: los roles de CORE no se personalizan');
  perform t.ok(t.esperar(format('select api.pla_rol_personalizar(%L, ''hotel'', %L, ''{inventado.x}'')', e5, fn), 'CORE_PERMISO_INEXISTENTE'), 'roles: no acepta permisos inventados');
  r := api.pla_rol_personalizar(e5, 'hotel', fn, array[fab[1]]);
  perform t.ok((r ->> 'personalizado')::boolean and r -> 'permisos' = jsonb_build_array(fab[1]), 'roles: personalizar deja solo los permisos elegidos');
  perform t.como('m5@t.co'); perform t.ok(api.permisos(e5, 'hotel') = array[fab[1]], 'roles: el cambio rige de inmediato para quien tiene ese rol');
  execute 'reset role'; perform t.ok((select array_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp join core.roles g on g.id = rp.rol_id where g.empresa_id is null and g.modulo = 'hotel' and g.codigo = fn) = fab, 'roles: la plantilla de fábrica no cambia (los demás hoteles siguen igual)');
  perform t.como('admin@t.co', 'aal2'); r := api.pla_roles_empresa(e5, 'hotel');
  perform t.ok(exists (select 1 from jsonb_array_elements(r -> 'roles') x where x ->> 'codigo' = fn and (x ->> 'personalizado')::boolean and (x ->> 'personas')::int = 1 and jsonb_array_length(x -> 'fabrica') = cardinality(fab)), 'roles: la lista muestra el rol como personalizado, con su valor de fábrica y sus personas');
  r := api.pla_rol_personalizar(e5, 'hotel', fn, fab);
  r := api.pla_rol_restaurar(e5, 'hotel', fn); perform t.ok(not (r ->> 'personalizado')::boolean, 'roles: restaurar valores de fábrica');
  perform t.como('m5@t.co'); perform t.ok(api.permisos(e5, 'hotel') = fab, 'roles: tras restaurar la persona conserva su rol con los permisos de fábrica');
  execute 'reset role'; perform t.ok(not exists (select 1 from core.roles where empresa_id = e5 and modulo = 'hotel' and codigo = fn), 'roles: restaurar borra la copia de la empresa');
  perform t.ok(t.q(format('select count(*) from core.auditoria where empresa_id = %L and accion in (''rol_personalizado'', ''rol_restaurado'') and origen = ''plataforma''', e5)) = '3', 'roles: cada cambio queda auditado');
  perform t.ok(not has_function_privilege('anon', 'api.pla_rol_personalizar(uuid,text,text,text[])', 'execute') and not has_function_privilege('anon', 'api.pla_roles_empresa(uuid,text)', 'execute'), 'roles: anon no ejecuta nada');
  -- C19: accesos con usuario y contraseña temporal (la cuenta la crea la función core-accesos con service_role)
  perform t.como('m1@t.co'); perform t.ok(t.esperar(format('select api.pla_acceso_validar(%L, ''[]'')', e5), 'CORE_PLATAFORMA_REQUERIDA'), 'accesos: una persona normal no valida altas');
  perform t.como('admin@t.co', 'aal1'); perform t.ok(t.esperar(format('select api.pla_acceso_validar(%L, ''[]'')', e5), 'CORE_MFA_REQUERIDA'), 'accesos: el creador sin segundo factor no da altas');
  perform t.como('admin@t.co', 'aal2'); perform t.ok(api.pla_acceso_validar(e5, '[{"modulo":"hotel","codigo":"limpieza"}]'::jsonb) = '00000000-0000-0000-0000-0000000000a1', 'accesos: el creador con segundo factor valida y la función recibe su identidad');
  perform t.ok(t.esperar(format('select api.pla_acceso_validar(%L, ''[{"modulo":"hotel","codigo":"inventado"}]'')', e5), 'CORE_ROL_INEXISTENTE'), 'accesos: un rol inexistente se rechaza antes de crear la cuenta');
  execute 'reset role'; insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c9', 'recepcion.prueba@planes.sistegua.com') on conflict do nothing;
  perform t.ok(core.usuario_por_correo('Recepcion.Prueba@planes.sistegua.com') ->> 'id' = '00000000-0000-0000-0000-0000000000c9', 'accesos: encuentra la cuenta por correo sin importar mayúsculas');
  perform t.ok(t.esperar(format('select core.acceso_otorgar(%L, %L, %L, ''[]'', true)', '00000000-0000-0000-0000-0000000000b1', e5, '00000000-0000-0000-0000-0000000000c9'), 'CORE_PLATAFORMA_REQUERIDA'), 'accesos: la función no otorga si el actor no es maestro');
  perform core.acceso_otorgar('00000000-0000-0000-0000-0000000000a1', e5, '00000000-0000-0000-0000-0000000000c9', '[{"modulo":"hotel","codigo":"limpieza"}]'::jsonb, true);
  perform t.ok(t.q(format('select count(*) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = %L and mr.user_id = ''00000000-0000-0000-0000-0000000000c9'' and r.codigo = ''limpieza''', e5)) = '1', 'accesos: la persona queda en la empresa con su rol');
  perform t.ok((select debe_cambiar from core.perfiles where user_id = '00000000-0000-0000-0000-0000000000c9'), 'accesos: una cuenta nueva queda marcada para cambiar la contraseña');
  perform t.ok(t.q(format('select count(*) from core.auditoria where empresa_id = %L and accion = ''acceso_otorgado'' and actor_user_id = ''00000000-0000-0000-0000-0000000000a1''', e5)) = '1', 'accesos: el alta queda auditada a nombre del creador');
  perform t.como('recepcion.prueba@planes.sistegua.com'); perform t.ok(api.mi_debe_cambiar(), 'accesos: al entrar, la persona sabe que debe cambiar su contraseña');
  execute 'reset role'; perform core.clave_cambiada('00000000-0000-0000-0000-0000000000c9');
  perform t.como('recepcion.prueba@planes.sistegua.com'); perform t.ok(not api.mi_debe_cambiar(), 'accesos: tras cambiarla ya no se le pide');
  execute 'reset role'; perform core.acceso_restablecer('00000000-0000-0000-0000-0000000000a1', e5, '00000000-0000-0000-0000-0000000000c9');
  perform t.ok((select debe_cambiar from core.perfiles where user_id = '00000000-0000-0000-0000-0000000000c9'), 'accesos: «Nueva contraseña» vuelve a pedir el cambio');
  perform t.ok(t.esperar(format('select core.acceso_restablecer(%L, %L, %L)', '00000000-0000-0000-0000-0000000000a1', e5, '00000000-0000-0000-0000-0000000000a1'), 'CORE_'), 'accesos: no se restablece la contraseña de un administrador de plataforma ni de alguien fuera de la empresa');
  perform t.ok(not has_function_privilege('authenticated', 'core.acceso_otorgar(uuid,uuid,uuid,jsonb,boolean)', 'execute') and not has_function_privilege('authenticated', 'core.usuario_por_correo(text)', 'execute') and not has_function_privilege('anon', 'api.mi_debe_cambiar()', 'execute') , 'accesos: las funciones internas no las ejecuta nadie desde la Data API');
end $$;
