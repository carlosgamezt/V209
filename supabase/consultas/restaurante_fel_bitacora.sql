-- Solo lectura: últimos eventos de la factura de pruebas de Restaurantes (sin datos personales: evento, detalle técnico y hora).
select evento, detalle, creado_en from res.fel_bitacora order by id desc limit 15;
