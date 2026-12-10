-- NEXA CORE · C21 · CONTROL DE FACTURACIÓN (decisión de Carlos, 4-dic-2026): la cantidad de documentos al mes de NEXA FEL sirve para LLEVAR EL CONTROL, no para bloquear.
-- Solo datos del catálogo de límites (C20): (1) nueva clave fel.bloquear_al_llegar (0 = solo control, 1 = bloquea al llegar; ausente = solo control);
-- (2) la descripción de fel.certificaciones_mes dice ahora que las anulaciones también cuentan. No crea tablas ni funciones, no toca permisos, RLS, el esquema public ni las excepciones ya definidas.
-- Aditiva e idempotente (se puede volver a ejecutar). Reversión: reversion_C21.sql.
begin;
insert into core.limites_catalogo (modulo, clave, descripcion, periodo, maximo)
values ('fel', 'certificaciones_mes', 'Documentos al mes para llevar el control: cada documento certificado de cualquier tipo de la SAT (factura, factura cambiaria, pequeño contribuyente, recibo, notas…) y cada anulación; mes calendario en hora de Guatemala. Los rechazos no cuentan.', 'mes', 100000000),
       ('fel', 'bloquear_al_llegar', 'Bloquear al llegar a la cantidad: 1 = FEL deja de certificar al llegar; 0 o vacío = solo control (FEL no bloquea ni avisa).', 'mes', 1)
on conflict (modulo, clave) do update set descripcion = excluded.descripcion, periodo = excluded.periodo, maximo = excluded.maximo;
commit;
