-- Reversión de C21: quita la clave fel.bloquear_al_llegar del catálogo y de los planes/excepciones que la usen (FEL vuelve a «solo control», que es lo mismo que su ausencia) y restituye la descripción de C20.
-- Respaldo previo de lo que se quita en core.respaldo_c21 (solo si había algo que quitar). No toca las cantidades (certificaciones_mes).
begin;
do $$ begin
  if exists (select 1 from core.plan_modulos where limites ? 'bloquear_al_llegar') or exists (select 1 from core.empresa_limites where limites ? 'bloquear_al_llegar') then
    create table if not exists core.respaldo_c21 (origen text, clave text, valor jsonb, respaldado_en timestamptz not null default now());
    alter table core.respaldo_c21 enable row level security; revoke all on core.respaldo_c21 from public, anon, authenticated;
    insert into core.respaldo_c21 (origen, clave, valor) select 'plan', plan_codigo || '|' || modulo, limites -> 'bloquear_al_llegar' from core.plan_modulos where limites ? 'bloquear_al_llegar'
      union all select 'empresa', empresa_id::text || '|' || modulo, limites -> 'bloquear_al_llegar' from core.empresa_limites where limites ? 'bloquear_al_llegar';
  end if;
end $$;
update core.plan_modulos set limites = limites - 'bloquear_al_llegar' where limites ? 'bloquear_al_llegar';
update core.empresa_limites set limites = limites - 'bloquear_al_llegar' where limites ? 'bloquear_al_llegar';
delete from core.limites_catalogo where modulo = 'fel' and clave = 'bloquear_al_llegar';
update core.limites_catalogo set descripcion = 'Documentos certificados al mes, de cualquier tipo de la SAT (factura, factura cambiaria, pequeño contribuyente, recibo, notas…); mes calendario en hora de Guatemala. Rechazos y anulaciones no cuentan.' where modulo = 'fel' and clave = 'certificaciones_mes';
commit;
