\set ON_ERROR_STOP 1
\set QUIET 1
-- C20 · límites de uso por plan y excepción por empresa. Usa el estado de prueba_core.sql: e1 pasa a un plan propio «limites» (solo fel) y al final vuelve a «completo»; e2 sigue en «completo» (fel + pos), módulo fel registrado.
do $$ declare r jsonb; v jsonb; n0 bigint; n1 bigint; a0 bigint; begin
  perform t.como('admin@t.co', 'aal2');
  perform api.pla_plan_definir('{"codigo":"limites","nombre":"Límites","periodo":"mensual","modulos":[{"modulo":"fel"}]}'::jsonb);
  perform api.pla_suscripcion_asignar(t.id('e1'), 'limites', 'activa', null, false);
  -- 1. autorización: persona normal fuera; soporte solo lee; maestro sin aal2 no escribe
  perform t.como('m1@t.co'); perform t.ok(t.falla('select api.pla_limites_resumen()', 'CORE_PLATAFORMA_REQUERIDA'), 'una persona normal no lee los límites');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": 1}''::jsonb)', 'CORE_PLATAFORMA_REQUERIDA'), 'una persona normal no define límites');
  perform t.como('b1@t.co'); perform t.ok(t.falla(format('select api.pla_empresa_limites_definir(%L, ''fel'', ''{"certificaciones_mes": 999999}''::jsonb, ''me subo el tope'')', t.id('e1')), 'CORE_PLATAFORMA_REQUERIDA'), 'el propietario de una empresa no se sube su propio límite');
  perform t.como('soporte@t.co', 'aal2'); perform t.ok(jsonb_typeof(api.pla_limites_resumen() -> 'catalogo') = 'array', 'soporte lee el resumen de límites');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": 1}''::jsonb)', 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no escribe límites');
  perform t.como('admin@t.co', 'aal1'); perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": 1}''::jsonb)', 'CORE_MFA_REQUERIDA'), 'el maestro sin segundo factor no escribe límites');
  -- 2. validación estricta contra el catálogo
  perform t.como('admin@t.co', 'aal2');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"facturas": 10}''::jsonb)', 'CORE_LIMITE_DESCONOCIDO'), 'una clave fuera del catálogo se rechaza');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": 10.5}''::jsonb)', 'CORE_LIMITES_INVALIDOS'), 'decimales: se rechazan');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": -1}''::jsonb)', 'CORE_LIMITES_INVALIDOS'), 'negativos: se rechazan');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": "100"}''::jsonb)', 'CORE_LIMITES_INVALIDOS'), 'texto: se rechaza');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": 100000001}''::jsonb)', 'CORE_LIMITES_INVALIDOS'), 'por encima del máximo del catálogo: se rechaza');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''fel'', ''{"certificaciones_mes": null}''::jsonb)', 'CORE_LIMITES_INVALIDOS'), 'en el plan no se admite null (se deja la clave fuera)');
  perform t.ok(t.falla('select api.pla_plan_limites_definir(''limites'', ''pos'', ''{}''::jsonb)', 'CORE_PLAN_SIN_MODULO'), 'un plan que no incluye el módulo no recibe límites');
  -- 3. plan: definir, evento a las empresas del plan, auditoría con antes y después
  reset role; select coalesce(max(id), 0) into n0 from core.eventos; select coalesce(max(id), 0) into a0 from core.auditoria;
  perform t.como('admin@t.co', 'aal2'); perform api.pla_plan_limites_definir('limites', 'fel', '{"certificaciones_mes": 100}'::jsonb);
  reset role;
  perform t.ok(t.q('select limites::text from core.plan_modulos where plan_codigo = ''limites'' and modulo = ''fel''') = '{"certificaciones_mes": 100}', 'el plan guarda el límite');
  perform t.ok(t.q(format('select count(*) from core.eventos where id > %s and tipo = ''limites_cambiados'' and empresa_id = %L and modulo = ''fel'' and (payload -> ''limites'' ->> ''certificaciones_mes'')::int = 100', n0, t.id('e1'))) = '1', 'la empresa del plan recibe el evento limites_cambiados con el valor nuevo');
  perform t.ok(t.q(format('select count(*) from core.eventos where id > %s and tipo = ''limites_cambiados'' and empresa_id = %L', n0, t.id('e2'))) = '0', 'una empresa de otro plan no recibe el evento');
  perform t.ok(t.q(format('select count(*) from core.auditoria where id > %s and accion = ''plan_limites_definidos'' and despues -> ''limites'' ->> ''certificaciones_mes'' = ''100''', a0)) = '1', 'el cambio del plan queda auditado');
  -- 4. el módulo lo recibe en su contexto
  perform t.como('b1@t.co', 'aal1', 'fel', 'core_worker'); v := core_sys.empresa_contexto('fel', t.id('e1'));
  perform t.ok((v -> 'limites' ->> 'certificaciones_mes')::int = 100 and v ? 'empresa' and v ? 'configuracion', 'empresa_contexto devuelve los límites vigentes sin quitar los campos anteriores');
  perform t.ok(core_sys.empresa_contexto('fel', t.id('e2')) -> 'limites' = '{}'::jsonb, 'una empresa sin límite definido recibe un objeto vacío (sin límite)');
  -- 5. guardar el plan desde el panel SIN mandar límites ya no los borra; mandarlos los reemplaza
  perform t.como('admin@t.co', 'aal2');
  perform api.pla_plan_definir('{"codigo":"limites","nombre":"Límites","periodo":"mensual","modulos":[{"modulo":"fel"}]}'::jsonb); reset role;
  perform t.ok(t.q('select limites ->> ''certificaciones_mes'' from core.plan_modulos where plan_codigo = ''limites'' and modulo = ''fel''') = '100', 'guardar el plan sin límites conserva los del módulo');
  perform t.como('admin@t.co', 'aal2');
  perform t.ok(t.falla('select api.pla_plan_definir(''{"codigo":"limites","nombre":"Límites","modulos":[{"modulo":"fel","limites":{"certificaciones_mes":-5}}]}''::jsonb)', 'CORE_LIMITES_INVALIDOS'), 'pla_plan_definir valida los límites que se le mandan');
  -- 6. excepción por empresa: motivo obligatorio, gana sobre el plan, null = sin límite, {} la quita
  perform t.ok(t.falla(format('select api.pla_empresa_limites_definir(%L, ''fel'', ''{"certificaciones_mes": 500}''::jsonb)', t.id('e1')), 'CORE_MOTIVO_REQUERIDO'), 'la excepción sin motivo se rechaza');
  perform t.ok(t.falla(format('select api.pla_empresa_limites_definir(%L, ''fel'', ''{"certificaciones_mes": 500}''::jsonb, ''ok'')', t.id('e1')), 'CORE_MOTIVO_REQUERIDO'), 'un motivo de menos de 5 caracteres se rechaza');
  reset role; select coalesce(max(id), 0) into n1 from core.eventos; select coalesce(max(id), 0) into a0 from core.auditoria;
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_limites_definir(t.id('e1'), 'fel', '{"certificaciones_mes": 500}'::jsonb, 'Temporada alta de diciembre');
  r := api.pla_empresa_limites(t.id('e1'));
  perform t.ok((r -> 0 -> 'vigentes' ->> 'certificaciones_mes')::int = 500 and (r -> 0 -> 'plan' ->> 'certificaciones_mes')::int = 100 and r -> 0 -> 'excepcion' ->> 'motivo' = 'Temporada alta de diciembre', 'la excepción gana sobre el plan y el panel ve ambos');
  reset role;
  perform t.ok(t.q(format('select count(*) from core.eventos where id > %s and tipo = ''limites_cambiados'' and empresa_id = %L and (payload -> ''limites'' ->> ''certificaciones_mes'')::int = 500', n1, t.id('e1'))) = '1', 'la excepción avisa al módulo con el valor vigente');
  perform t.ok(t.q(format('select count(*) from core.auditoria where id > %s and accion = ''empresa_limites_definidos'' and empresa_id = %L and despues ->> ''motivo'' = ''Temporada alta de diciembre''', a0, t.id('e1'))) = '1', 'la excepción queda auditada con su motivo');
  -- un cambio del plan no avisa a una empresa cuya excepción ya cubre ese límite
  select coalesce(max(id), 0) into n1 from core.eventos;
  perform t.como('admin@t.co', 'aal2'); perform api.pla_plan_limites_definir('limites', 'fel', '{"certificaciones_mes": 120}'::jsonb); reset role;
  perform t.ok(t.q(format('select count(*) from core.eventos where id > %s and empresa_id = %L', n1, t.id('e1'))) = '0', 'cambiar el plan no avisa a una empresa con excepción que lo cubre (su límite no cambió)');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_limites_definir(t.id('e1'), 'fel', '{"certificaciones_mes": null}'::jsonb, 'Cliente corporativo sin tope');
  perform t.como('b1@t.co', 'aal1', 'fel', 'core_worker'); v := core_sys.empresa_contexto('fel', t.id('e1'));
  perform t.ok(v -> 'limites' ? 'certificaciones_mes' and jsonb_typeof(v -> 'limites' -> 'certificaciones_mes') = 'null', 'null en la excepción = sin límite explícito (el módulo lo distingue de «no definido»)');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_limites_definir(t.id('e1'), 'fel', '{}'::jsonb);
  perform t.como('b1@t.co', 'aal1', 'fel', 'core_worker');
  perform t.ok((core_sys.empresa_contexto('fel', t.id('e1')) -> 'limites' ->> 'certificaciones_mes')::int = 120, 'quitar la excepción vuelve al límite del plan');
  -- 7. aislamiento y superficie
  perform t.como('b1@t.co', 'aal1', 'operaciones', 'core_worker');
  perform t.ok(t.falla(format('select core_sys.empresa_contexto(''fel'', %L)', t.id('e1')), 'CORE_MODULO_NO_AUTENTICADO'), 'otro módulo no lee los límites de FEL');
  reset role;
  perform t.ok(not has_table_privilege('authenticated', 'core.empresa_limites', 'select') and not has_table_privilege('authenticated', 'core.limites_catalogo', 'select') and not has_table_privilege('anon', 'core.empresa_limites', 'select'), 'las tablas de límites no son legibles por authenticated ni anon');
  perform t.ok(not has_function_privilege('anon', 'api.pla_empresa_limites_definir(uuid,text,jsonb,text)', 'execute') and not has_function_privilege('authenticated', 'core.limites_vigentes(uuid,text)', 'execute'), 'anon no ejecuta la API de límites y las funciones internas no son de authenticated');
  perform t.ok(t.q('select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = ''core'' and c.relname in (''empresa_limites'', ''limites_catalogo'') and c.relrowsecurity') = '2', 'RLS activa en las tablas nuevas');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_suscripcion_asignar(t.id('e1'), 'completo', 'activa', null, false); reset role;
end $$;
select 'PRUEBAS DE LIMITES OK';
