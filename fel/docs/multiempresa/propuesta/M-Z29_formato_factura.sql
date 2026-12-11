-- M-Z29 · Formato de factura POR EMPRESA (Carlos 11-dic-2026: «Ajustes › Formato de factura», prototipo aprobado con «autorizo todo»).
-- Cada empresa elige UNA vez el diseño de su representación impresa: estilo de carta (A–L, también en media carta), estilo de ticket (1–6), color, logotipo sí/no,
-- papel por defecto y el formato que se envía por WhatsApp/correo. Solo DISEÑO: el contenido fiscal sigue saliendo del XML certificado.
-- (1) Tabla public.empresa_formato_factura: una fila por empresa (sin fila = formato por defecto «H · Corporativa», ticket 1, azul, carta). RLS activa y sin privilegios directos para nadie de la Data API.
-- (2) api.formato_factura() SECURITY DEFINER de solo lectura: el formato de la empresa de la sesión (permiso empresa.ver o borradores.ver) y si la persona puede cambiarlo.
-- (3) api.formato_factura_guardar(datos) SECURITY DEFINER: exige empresa.logotipo (propietario y administrador: la imagen de la empresa), valida cada valor y audita «empresa.formato_factura».
-- Aditiva e idempotente. Reversión: drop de las dos funciones (la tabla se conserva: no estorba).
do $$ begin
  if to_regprocedure('public.fel__ctx()') is null or to_regprocedure('public.fel_tiene_permiso(uuid,text)') is null then raise exception 'M-Z29 requiere la identidad de sesión (fel__ctx, fel_tiene_permiso)'; end if;
end $$;
create table if not exists public.empresa_formato_factura (
  empresa_id      uuid primary key references public.empresas (id),
  carta           text not null default 'H' check (carta in ('A','B','C','D','E','F','G','H','I','J','K','L')),
  ticket          text not null default '1' check (ticket in ('1','2','3','4','5','6')),
  color           text not null default '#0071E3' check (color ~ '^#[0-9A-F]{6}$'),
  blanco_negro    boolean not null default false,
  sin_logo        boolean not null default false,
  papel           text not null default 'carta' check (papel in ('carta','mediacarta','ticket','ticket58')),
  envio           text not null default 'carta' check (envio in ('carta','ticket')),
  actualizado_por uuid not null,
  actualizado_en  timestamptz not null default now()
);
alter table public.empresa_formato_factura enable row level security;
revoke all on public.empresa_formato_factura from public, anon, authenticated;   -- solo las funciones de abajo la tocan

create or replace function api.formato_factura() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; r public.empresa_formato_factura;
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  if v_u is null or v_e is null or not (public.fel_tiene_permiso(v_e, 'empresa.ver') or public.fel_tiene_permiso(v_e, 'borradores.ver')) then return null; end if;
  select * into r from public.empresa_formato_factura where empresa_id = v_e;
  return jsonb_build_object('carta', coalesce(r.carta, 'H'), 'ticket', coalesce(r.ticket, '1'), 'color', coalesce(r.color, '#0071E3'), 'bn', coalesce(r.blanco_negro, false),
    'sinLogo', coalesce(r.sin_logo, false), 'papel', coalesce(r.papel, 'carta'), 'envio', coalesce(r.envio, 'carta'), 'guardado', r.empresa_id is not null,
    'actualizado_en', r.actualizado_en, 'puede_administrar', public.fel_tiene_permiso(v_e, 'empresa.logotipo'));
end $$;

create or replace function api.formato_factura_guardar(p_datos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; d jsonb := coalesce(p_datos, '{}'::jsonb);
  v_carta text := coalesce(d ->> 'carta', 'H'); v_ticket text := coalesce(d ->> 'ticket', '1'); v_color text := upper(coalesce(d ->> 'color', '#0071E3'));
  v_papel text := coalesce(d ->> 'papel', 'carta'); v_envio text := coalesce(d ->> 'envio', 'carta');
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  if v_u is null or v_e is null then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  if not public.fel_tiene_permiso(v_e, 'empresa.logotipo') then raise exception 'FEL_NO_AUTORIZADO: solo el propietario o el administrador cambian el formato de factura'; end if;
  if jsonb_typeof(d) <> 'object' then raise exception 'FEL_REGLA: formato no válido'; end if;
  if v_carta not in ('A','B','C','D','E','F','G','H','I','J','K','L') then raise exception 'FEL_REGLA: estilo de carta no válido'; end if;
  if v_ticket not in ('1','2','3','4','5','6') then raise exception 'FEL_REGLA: estilo de ticket no válido'; end if;
  if v_color !~ '^#[0-9A-F]{6}$' then raise exception 'FEL_REGLA: color no válido'; end if;
  if v_papel not in ('carta','mediacarta','ticket','ticket58') then raise exception 'FEL_REGLA: papel no válido'; end if;
  if v_envio not in ('carta','ticket') then raise exception 'FEL_REGLA: formato de envío no válido'; end if;
  insert into public.empresa_formato_factura as f (empresa_id, carta, ticket, color, blanco_negro, sin_logo, papel, envio, actualizado_por, actualizado_en)
  values (v_e, v_carta, v_ticket, v_color, coalesce((d ->> 'bn')::boolean, false), coalesce((d ->> 'sinLogo')::boolean, false), v_papel, v_envio, v_u, now())
  on conflict (empresa_id) do update set carta = excluded.carta, ticket = excluded.ticket, color = excluded.color, blanco_negro = excluded.blanco_negro, sin_logo = excluded.sin_logo,
    papel = excluded.papel, envio = excluded.envio, actualizado_por = excluded.actualizado_por, actualizado_en = excluded.actualizado_en;
  perform public.fel_auditar(v_e, v_u, 'empresa.formato_factura', 'empresa', v_e::text, jsonb_build_object('carta', v_carta, 'ticket', v_ticket, 'papel', v_papel, 'envio', v_envio));
  return api.formato_factura();
end $$;
revoke all on function api.formato_factura(), api.formato_factura_guardar(jsonb) from public, anon;
grant execute on function api.formato_factura(), api.formato_factura_guardar(jsonb) to authenticated;
