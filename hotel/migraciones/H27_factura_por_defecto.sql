-- NEXA HOTEL · H27 · factura y WhatsApp en toda empresa (Carlos 2026-12-29: «Siempre agrega factura al crear las empresas», «Y también el envío por WhatsApp»).
-- hot.fel_habilitadas: empresas que pueden usar la factura de PRUEBAS (Digifact TEST), igual que POS y Pisos; sin acceso para personas. Al activar Hotel, la empresa nueva queda en la lista
-- (hot.provisionar_empresa) y aquí se agregan las que ya tienen Hotel activo. Nunca producción: la factura real se da de alta por empresa en NEXA FEL.
-- WhatsApp no necesita lista: usa el número del servidor y en Hotel ya sale encendido si el huésped tiene teléfono. Aditiva e idempotente. Reversión: H27_reversion.sql.
create table if not exists hot.fel_habilitadas (empresa_id uuid primary key, nota text, creado_en timestamptz not null default now());
alter table hot.fel_habilitadas enable row level security;
revoke all on hot.fel_habilitadas from public, anon, authenticated;
create or replace function hot.provisionar_empresa(p_empresa uuid) returns void language sql as $$
  insert into hot.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing;
  insert into hot.fel_habilitadas (empresa_id, nota) values (p_empresa, 'Al activar NEXA Hotel (factura de PRUEBAS)') on conflict (empresa_id) do nothing; $$;
revoke all on function hot.provisionar_empresa(uuid) from public, anon, authenticated;
insert into hot.fel_habilitadas (empresa_id, nota)
select mo.empresa_id, 'Empresa con NEXA Hotel activo (factura de PRUEBAS)' from core.empresa_modulos mo where mo.modulo = 'hotel' and mo.estado = 'activo'
on conflict (empresa_id) do nothing;
