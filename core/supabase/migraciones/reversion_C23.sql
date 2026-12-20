-- Reversión de C23 (el creador elige empresa al entrar a cada app): borra las 2 funciones. Las membresías que el creador obtuvo con «creador_entrar» NO se borran aquí
-- (son accesos legítimos y están en core.auditoria con accion = 'creador_entro'); si se desea quitarlas, se hace desde el Panel CORE (Usuarios de la empresa).
begin;
set local lock_timeout = '5s';
drop function if exists api.creador_entrar(uuid, text);
drop function if exists api.creador_empresas(text);
select jsonb_build_object('reversion_c23', 'ok', 'quedan', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname in ('creador_empresas', 'creador_entrar')));
commit;
