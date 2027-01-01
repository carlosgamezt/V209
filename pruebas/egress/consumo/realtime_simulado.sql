-- Réplica mínima de lo que Supabase trae para «Broadcast desde la base» (solo para pruebas locales).
create schema if not exists realtime;
create table if not exists realtime.messages (id bigserial primary key, topic text not null, extension text not null default 'broadcast', payload jsonb, event text, private boolean default true, inserted_at timestamptz not null default now());
alter table realtime.messages enable row level security;
grant usage on schema realtime to authenticated, anon; grant select on realtime.messages to authenticated;
create or replace function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql security definer set search_path = '' as $$
  insert into realtime.messages (topic, payload, event, private) values (topic, payload, event, private) $$;
grant execute on function realtime.topic() to authenticated;
