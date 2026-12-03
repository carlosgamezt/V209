-- Solo lectura: nombres de parámetros que indiquen la región de la base (sin valores sensibles: solo los que contienen «region» o «zone» en el nombre)
select name, setting from pg_settings where name ilike '%region%' or name ilike '%zone%' or name ilike '%cluster_name%'
union all select 'zona_horaria_servidor', current_setting('TimeZone');
