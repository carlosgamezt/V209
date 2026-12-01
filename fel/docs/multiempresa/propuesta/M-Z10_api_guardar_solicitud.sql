-- M-Z10 · CORRECCIÓN de M-Z9 (migración aditiva; M-Z9 NO se modifica): la Data API solo publica el esquema `api`, y M-N generó sus funciones UNA vez con lo que existía entonces. M-Z9 creó la función y su envoltorio de sesión
-- (`public.fel_ses_documento_guardar_solicitud`) pero NO su publicación en `api`: la API caía en silencio al guardado sin idempotencia persistente. Aquí se crea `api.documento_guardar_solicitud` con EXACTAMENTE el patrón de M-N:
-- identidad de la sesión por el JWT (p_sesion := null → `fel__sesion_empresa` lee los claims verificados), sin parámetros de actor ni de empresa, privilegio solo para `authenticated`, nada para PUBLIC ni anon.
-- No es una función sensible de nivel (crear un borrador no exige aal2, igual que `api.documento_guardar`). Reversión: reversion-M-Z10.sql (conserva M-Z9 y todos los identificadores registrados).
do $$ begin
  if to_regnamespace('api') is null then raise exception 'M-Z10 requiere el esquema api (M-N)'; end if;
  if to_regprocedure('public.fel_ses_documento_guardar_solicitud(text,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)') is null then raise exception 'M-Z10 requiere M-Z9 (envoltorio de sesión)'; end if;
end $$;
create or replace function api.documento_guardar_solicitud(p_solicitud uuid, p_huella text, p_cliente uuid, p_fecha date, p_observaciones text, p_lineas jsonb,
  p_subtotal numeric, p_descuento_total numeric, p_base numeric, p_calculo jsonb, p_cliente_tipo text default null, p_cliente_numero text default null, p_cliente_nombre text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return public.fel_ses_documento_guardar_solicitud(p_sesion := null::text, p_solicitud := p_solicitud, p_huella := p_huella, p_cliente := p_cliente, p_fecha := p_fecha, p_observaciones := p_observaciones,
    p_lineas := p_lineas, p_subtotal := p_subtotal, p_descuento_total := p_descuento_total, p_base := p_base, p_calculo := p_calculo, p_cliente_tipo := p_cliente_tipo, p_cliente_numero := p_cliente_numero, p_cliente_nombre := p_cliente_nombre);
end $$;
revoke all on function api.documento_guardar_solicitud(uuid, text, uuid, date, text, jsonb, numeric, numeric, numeric, jsonb, text, text, text) from public, anon;
grant execute on function api.documento_guardar_solicitud(uuid, text, uuid, date, text, jsonb, numeric, numeric, numeric, jsonb, text, text, text) to authenticated;
