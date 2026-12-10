-- Solo lectura: eventos recientes de consulta de NIT en Hotel y Restaurantes (sin datos personales: evento, resultado y hora).
select 'hotel' as app, evento, detalle, creado_en from hot.fel_bitacora where evento like '%nit%' and creado_en > now() - interval '3 days'
union all select 'restaurante', evento, detalle, creado_en from res.fel_bitacora
order by creado_en desc limit 15;
