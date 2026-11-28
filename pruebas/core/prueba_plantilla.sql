\set ON_ERROR_STOP 1
\set QUIET 1
-- La plantilla de módulo local, instanciada como «demo» (esquema dem): activación, aprovisionamiento idempotente, RLS por permiso y aislamiento entre módulos y empresas.
do $$ declare e3 uuid := t.id('e3'); e4 uuid := t.id('e4'); n int; begin
  perform t.como('admin@t.co', 'aal2');
  perform api.pla_modulo_activar_manual(e3, 'demo'); perform api.pla_modulo_activar_manual(e4, 'demo');
  perform t.ok(t.vigente(e3, 'demo') and t.vigente(e4, 'demo'), 'plantilla: el módulo local queda activo al instante');
  perform t.ok(t.q('select count(*) from dem.config') = '2', 'plantilla: aprovisionó la configuración de cada empresa');
  perform api.pla_modulo_activar_manual(e3, 'demo'); perform t.ok(t.q('select count(*) from dem.config') = '2', 'plantilla: aprovisionar de nuevo no duplica (idempotente)');
  perform t.como('m1@t.co');
  perform api.miembro_roles_asignar(e3, '00000000-0000-0000-0000-0000000000f1', '[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"},{"modulo":"fel","codigo":"administrador"},{"modulo":"demo","codigo":"administrador"}]'::jsonb);
  perform api.miembro_roles_asignar(e3, '00000000-0000-0000-0000-0000000000f2', '[{"modulo":"hotel","codigo":"recepcion"},{"modulo":"fel","codigo":"lector"},{"modulo":"demo","codigo":"lector"}]'::jsonb);
  insert into dem.registros (empresa_id, nombre) values (e3, 'uno'); perform t.ok(true, 'plantilla: administrador escribe en su empresa');
  perform t.ok(t.falla(format('insert into dem.registros (empresa_id, nombre) values (%L, ''x'')', e4), 'row-level security'), 'plantilla: no escribe en otra empresa');
  perform t.ok(t.falla('update dem.registros set nombre = ''z'', empresa_id = ''' || e4 || ''' ', 'permission denied'), 'plantilla: no puede mover registros a otra empresa (columna protegida)');
  perform t.como('m2@t.co');
  perform t.ok((select count(*) from dem.registros) = 1, 'plantilla: lector ve los registros de su empresa');
  perform t.ok(t.falla(format('insert into dem.registros (empresa_id, nombre) values (%L, ''x'')', e3), 'row-level security'), 'plantilla: lector no escribe');
  with u as (update dem.registros set nombre = 'cambiado' returning 1) select count(*) into n from u; perform t.ok(n = 0, 'plantilla: lector no actualiza (0 filas)');
  perform t.como('m3@t.co'); perform t.ok((select count(*) from dem.registros) = 0 and (select count(*) from dem.config) = 0, 'plantilla: otra empresa no ve nada');
  perform t.como(null, 'aal1', null, 'anon'); perform t.ok(t.falla('select * from dem.registros', 'permission denied'), 'plantilla: anon sin acceso');
  -- aislamiento entre módulos: quien solo tiene permisos de hotel no ve datos de demo y viceversa
  perform t.como('m1@t.co'); perform api.miembro_roles_asignar(e3, '00000000-0000-0000-0000-0000000000f2', '[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb);
  perform t.como('m2@t.co'); perform t.ok((select count(*) from dem.registros) = 0 and (select count(*) from hot.habitaciones) = 1, 'aislamiento entre módulos: los permisos de un módulo no abren los datos de otro');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_modulo_activar_manual(e3, 'demo');
  perform t.como('m1@t.co'); perform api.modulo_desactivar(e3, 'demo'); perform t.ok((select count(*) from dem.registros) = 0, 'plantilla: al desactivar el módulo se cierra el acceso a sus datos (los datos se conservan)');
  reset role; perform t.ok((select count(*) from dem.registros) = 1, 'y los datos siguen intactos');
end $$;
