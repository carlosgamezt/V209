-- NEXA CORE · identificadores de las dos empresas de PRUEBA (solo lectura; no son secretos).
select jsonb_build_object('empresa_a', (select id from core.empresas where nombre_comercial = 'PRUEBA-A (verificación)' limit 1), 'empresa_b', (select id from core.empresas where nombre_comercial = 'PRUEBA-B (verificación)' limit 1)) as ids_de_prueba;
