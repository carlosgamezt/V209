-- SOLO PARA LA CADENA DE PRUEBAS (base efímera; NUNCA se ejecuta en un proyecto real). Las reversiones de M-Z9 y M-Z14 CONSERVAN a propósito las columnas con datos registrados
-- (claves de idempotencia por solicitud y proveedor/ambiente de cada operación), por lo que la huella estructural no puede volver sola al estado anterior a esos pasos. Este paso de limpieza, solo en la base
-- de prueba y justo después de esas dos reversiones, retira esos objetos conservados para poder verificar, con la huella ESTRICTA, que las reversiones de las migraciones anteriores dejan la estructura anterior.
drop index if exists public.documentos_solicitud_uk;
alter table public.documentos drop column if exists solicitud_huella, drop column if exists solicitud_id;
alter table public.digifact_operaciones drop column if exists proveedor, drop column if exists ambiente;
