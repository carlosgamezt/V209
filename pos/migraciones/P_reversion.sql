-- NEXA POS · reversión de P00–P02: NO borra datos. Renombra el esquema «pos» a «pos_respaldo_AAAAMMDDHHMI» (tablas, ventas, kardex y créditos quedan intactos),
-- retira el acceso de authenticated a ese respaldo y deja libre el nombre «pos» para volver a aplicar P00–P02. Antes: desactivar el módulo POS en CORE.
begin;
do $$ declare n text := 'pos_respaldo_' || to_char(now(), 'YYYYMMDDHH24MI'); begin
  if to_regnamespace('pos') is null then raise notice 'POS no está instalado'; return; end if;
  execute format('alter schema pos rename to %I', n);
  execute format('revoke all on schema %I from public, anon, authenticated', n);
  execute format('revoke all on all tables in schema %I from public, anon, authenticated', n);
  execute format('revoke all on all functions in schema %I from public, anon, authenticated', n);
  raise notice 'POS respaldado en el esquema %', n;
end $$;
commit;
