\set ON_ERROR_STOP 1
\set QUIET 1
-- C22 · facturación por empresa desde el panel del creador: recibos siempre, factura (módulo fel) por interruptor, PRUEBAS o REAL.
-- Usa el estado de prueba_core.sql (personas, módulo fel registrado) y crea dos empresas propias: e3 (con NIT y razón social) y e4 (sin NIT).
do $$ declare r jsonb; n0 bigint; a0 bigint; e3 uuid; e4 uuid; begin
  perform t.como('admin@t.co', 'aal2');
  e3 := api.pla_empresa_crear('Hotel Tres', 'Tres, S.A.', '9090909-1', 'c@t.co'); e4 := api.pla_empresa_crear('Colegio Cuatro', null, null, 'd@t.co');
  reset role; insert into t.ids values ('fac3', e3), ('fac4', e4);
  -- 1. autorización
  perform t.como('m1@t.co'); perform t.ok(t.falla('select api.pla_facturacion()', 'CORE_PLATAFORMA_REQUERIDA'), 'una persona normal no ve la facturación de las empresas');
  perform t.como('c@t.co', 'aal2'); perform t.ok(t.falla(format('select api.pla_facturacion_definir(%L, true, true)', t.id('fac3')), 'CORE_PLATAFORMA_REQUERIDA'), 'el propietario de la empresa no se enciende la factura real');
  perform t.como('soporte@t.co', 'aal2'); perform t.ok(jsonb_typeof(api.pla_facturacion()) = 'array', 'soporte ve la facturación');
  perform t.ok(t.falla(format('select api.pla_facturacion_definir(%L, true, false)', t.id('fac3')), 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no la cambia');
  perform t.como('admin@t.co', 'aal1'); perform t.ok(t.falla(format('select api.pla_facturacion_definir(%L, true, false)', t.id('fac3')), 'CORE_MFA_REQUERIDA'), 'el creador sin segundo factor no la cambia');
  -- 2. por defecto: recibos sí, factura no
  perform t.como('admin@t.co', 'aal2'); r := api.pla_facturacion(t.id('fac3')) -> 0;
  perform t.ok((r ->> 'recibos')::boolean and not (r ->> 'activa')::boolean and not (r ->> 'real')::boolean and r -> 'fel_estado' = 'null'::jsonb, 'empresa nueva: recibos incluidos, factura apagada');
  perform t.ok((r -> 'requisitos' ->> 'nit')::boolean and (r -> 'requisitos' ->> 'razon_social')::boolean, 'requisitos de e3 completos');
  -- 3. encender en PRUEBAS: módulo solicitado, configuración, eventos y auditoría
  reset role; select coalesce(max(id), 0) into n0 from core.eventos; select coalesce(max(id), 0) into a0 from core.auditoria;
  perform t.como('admin@t.co', 'aal2'); r := api.pla_facturacion_definir(t.id('fac3'), true, false);
  perform t.ok((r ->> 'activa')::boolean and not (r ->> 'real')::boolean, 'factura encendida en pruebas');
  reset role;
  perform t.ok(t.q(format('select estado from core.empresa_modulos where empresa_id = %L and modulo = ''fel''', t.id('fac3'))) in ('solicitado', 'activo', 'aprovisionando'), 'el módulo fel queda solicitado para la empresa');
  perform t.ok(t.q(format('select valor::text from core.configuracion where empresa_id = %L and modulo = ''fel'' and clave = ''ambiente''', t.id('fac3'))) = '"pruebas"', 'ambiente = pruebas');
  perform t.ok(t.q(format('select count(*) from core.eventos where id > %s and tipo = ''config_cambiada'' and empresa_id = %L and modulo = ''fel''', n0, t.id('fac3'))) = '2', 'FEL recibe el aviso de la configuración');
  perform t.ok(t.q(format('select count(*) from core.auditoria where id > %s and accion = ''facturacion_definida'' and empresa_id = %L', a0, t.id('fac3'))) = '1', 'queda auditado');
  -- 4. REAL: exige NIT y razón social
  perform t.como('admin@t.co', 'aal2'); perform api.pla_facturacion_definir(t.id('fac4'), true, false);
  perform t.ok(t.falla(format('select api.pla_facturacion_definir(%L, true, true)', t.id('fac4')), 'CORE_FACTURACION_REQUISITOS'), 'sin NIT no se factura en real');
  perform t.ok(not ((api.pla_facturacion(t.id('fac4')) -> 0 ->> 'real')::boolean), 'e4 sigue en pruebas');
  r := api.pla_facturacion_definir(t.id('fac3'), true, true);
  perform t.ok((r ->> 'real')::boolean, 'e3 pasa a real');
  reset role; perform t.ok(t.q(format('select valor::text from core.configuracion where empresa_id = %L and modulo = ''fel'' and clave = ''emision_real_habilitada''', t.id('fac3'))) = 'true', 'emision_real_habilitada = true');
  -- 5. referencia del control (sin límites): una cantidad opcional que no bloquea
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_limites_definir(t.id('fac3'), 'fel', '{"certificaciones_mes": 150}'::jsonb, 'Referencia del control');
  r := api.pla_facturacion(t.id('fac3')) -> 0;
  perform t.ok((r ->> 'referencia')::int = 150 and not (r ->> 'bloquear')::boolean, 'referencia 150, sin bloqueo');
  perform t.ok(jsonb_array_length(jsonb_path_query_array(api.pla_facturacion(), '$[*] ? (@.activa == true)')) >= 2, 'el control lista las empresas con factura encendida');
  -- 6. apagar: vuelve a solo recibos y nunca queda en real
  r := api.pla_facturacion_definir(t.id('fac3'), false, true);
  perform t.ok(not (r ->> 'activa')::boolean and not (r ->> 'real')::boolean and (r ->> 'recibos')::boolean, 'apagada: solo recibos y real en falso');
  -- 7. superficie
  reset role;
  perform t.ok(not has_function_privilege('anon', 'api.pla_facturacion_definir(uuid,boolean,boolean)', 'execute') and not has_function_privilege('anon', 'api.pla_facturacion(uuid)', 'execute'), 'anon no ejecuta la API de facturación');
end $$;
select 'PRUEBAS DE FACTURACION OK';
