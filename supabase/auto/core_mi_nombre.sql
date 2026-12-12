-- NEXA CORE C25 (12-dic-2026): cada persona pone su propio nombre (Carlos: «al entrar con sus usuarios les permita agregar su nombre, para que en la precuenta ya salga el nombre de quien los atendió»).
-- api.mi_nombre(p_nombre): actualiza SOLO core.perfiles.nombre de quien llama (core.ctx(): sesión viva y perfil activo). SECURITY DEFINER justificado: core.perfiles no tiene política de UPDATE para authenticated
-- y no se amplía RLS; la función solo toca la fila propia y una columna. Aditivo e idempotente; no toca políticas ni datos de otros. Reversión: drop function api.mi_nombre(text).
begin;
set local lock_timeout = '5s';
create or replace function api.mi_nombre(p_nombre text) returns text language plpgsql volatile security definer set search_path = '' as $$
declare c record; n text := btrim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g'));
begin
  select * into c from core.ctx();
  if char_length(n) < 2 or char_length(n) > 60 then raise exception 'CORE_NOMBRE_INVALIDO: escribe tu nombre (2 a 60 letras)' using errcode = '22023'; end if;
  if n ~ '[<>{}\\]' then raise exception 'CORE_NOMBRE_INVALIDO: el nombre no puede llevar símbolos' using errcode = '22023'; end if;
  update core.perfiles set nombre = n where user_id = c.o_user;
  return n;
end $$;
revoke all on function api.mi_nombre(text) from public, anon, authenticated;
grant execute on function api.mi_nombre(text) to authenticated;
select jsonb_build_object('paso', 'core_mi_nombre', 'funcion', to_regprocedure('api.mi_nombre(text)') is not null,
  'anon', has_function_privilege('anon', 'api.mi_nombre(text)', 'execute')) as core_mi_nombre;
commit;
