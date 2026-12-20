-- Reversión de C22 (pausa de la verificación en dos pasos): vuelve a exigir aal2 en las operaciones de plataforma.
begin;
set local lock_timeout = '5s';
do $p$ declare antes numeric; begin
  select valor into antes from core.parametros where clave = 'plataforma_mfa_obligatoria';
  if antes is distinct from 1 then
    update core.parametros set valor = 1, actualizado_en = now(), descripcion = 'Las operaciones de plataforma exigen sesión aal2 (verificación en dos pasos)' where clave = 'plataforma_mfa_obligatoria';
    perform core.auditar(null, 'parametro_definido', 'parametro', 'plataforma_mfa_obligatoria', to_jsonb(antes), to_jsonb(1));
  end if;
end $p$;
create or replace function core.exigir_maestro_aal2() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid; c record;
begin
  u := core.exigir_plataforma(true);
  select * into c from core.ctx();
  if not c.o_aal2 then raise exception 'CORE_MFA_REQUERIDA' using errcode = '42501'; end if;
  return u;
end $$;
commit;
