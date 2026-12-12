-- Solo lectura: columnas de las tablas de NEXA FEL que lee Herrería (sin datos).
select table_name, string_agg(column_name || ':' || data_type, ', ' order by ordinal_position) as columnas
from information_schema.columns
where table_schema = 'fel' and table_name in ('documentos', 'documento_lineas', 'empresas', 'clientes')
group by table_name;
