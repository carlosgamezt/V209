-- M-Z20 · RECIBO SIN EL «TIPO» DE DIGIFACT (Carlos, 4-dic-2026): el recibo ya no exige su tipo (Universidad, Colegio o Inmobiliaria, adenda de Digifact); NEXA llevará sus propios campos.
-- Único cambio: se redefine public.fel_documento_tipo_guard() igual que en la migración 30 SIN la línea que exigía tipo_recibo al revisar un RECI. Si se indica, la restricción de la tabla sigue limitando sus valores.
-- Misma firma, mismo SECURITY INVOKER y mismo search_path; no toca datos, permisos ni RLS. Reversión estricta: reversion-M-Z20.sql (vuelve al texto exacto de la migración 30).
do $$ begin if to_regprocedure('public.fel_documento_tipo_guard()') is null then raise exception 'M-Z20 requiere la migración 30 (tipos de documento)'; end if; end $$;
create or replace function public.fel_documento_tipo_guard() returns trigger language plpgsql set search_path = '' as $$
declare t public.fel_tipos_dte; o public.documentos; v_motivo text; v_total numeric; v_acreditado numeric; v_origen_total numeric; v_cambia boolean; v_revision boolean;
begin
  select * into t from public.fel_tipos_dte where codigo = new.tipo_dte;
  v_cambia := tg_op = 'INSERT' or new.tipo_dte is distinct from old.tipo_dte or new.documento_origen_id is distinct from old.documento_origen_id
              or new.referencia_origen is distinct from old.referencia_origen or new.motivo_ajuste is distinct from old.motivo_ajuste or new.tipo_recibo is distinct from old.tipo_recibo;
  v_revision := new.estado_preparacion = 'revisado' and (tg_op = 'INSERT' or old.estado_preparacion <> 'revisado');
  if tg_op = 'UPDATE' and v_cambia and not (old.estado_preparacion = 'borrador' and old.estado_fiscal = 'ninguno') then
    raise exception 'FEL_REGLA: el tipo de documento, su referencia y su motivo solo se cambian en un borrador sin estado fiscal';
  end if;
  -- ¿la empresa puede usar el tipo? (al crear, al cambiarlo y al revisar: si la habilitación se retiró, un borrador no se puede revisar)
  if v_cambia or v_revision then
    v_motivo := public.fel__tipo_no_habilitado(new.empresa_id, new.tipo_dte);
    if v_motivo is not null then raise exception 'FEL_REGLA: %', v_motivo; end if;
  end if;
  if t.requiere_origen then
    if new.documento_origen_id is null then raise exception 'FEL_REGLA: % exige el documento certificado al que hace referencia', t.nombre; end if;
    if v_cambia or v_revision then
      perform pg_advisory_xact_lock(hashtextextended('fel_origen:' || new.documento_origen_id::text, 0));
      select * into o from public.documentos where id = new.documento_origen_id and empresa_id = new.empresa_id;
      if not found then raise exception 'FEL_REGLA: el documento de origen no existe en esta empresa'; end if;
      if o.tipo_dte <> all (t.origenes_permitidos) then raise exception 'FEL_REGLA: % solo puede hacer referencia a un documento de tipo %', t.nombre, array_to_string(t.origenes_permitidos, ' o '); end if;
      if o.estado_fiscal <> 'certificado' then raise exception 'FEL_REGLA: el documento de origen debe estar certificado (estado actual: %)', o.estado_fiscal; end if;
      if o.serie is null or o.numero_fiscal is null or o.autorizacion_sat is null then raise exception 'FEL_REGLA: el documento de origen no tiene serie, número y autorización'; end if;
      if new.cliente_id is distinct from o.cliente_id then raise exception 'FEL_REGLA: la nota debe dirigirse al mismo receptor del documento de origen'; end if;
      -- La referencia fiscal se COPIA del documento certificado: lo que venga de fuera se descarta.
      new.referencia_origen := jsonb_build_object('documento_id', o.id, 'tipo', o.tipo_dte, 'autorizacion', o.autorizacion_sat, 'serie', o.serie, 'numero', o.numero_fiscal,
        'fecha_emision', to_char(o.certificacion_verificada_en at time zone 'America/Guatemala', 'YYYY-MM-DD'), 'total', coalesce(o.total, o.base_imponible)::text,
        'receptor_id', coalesce(public.fel__receptor_id(o.empresa_id, o.cliente_id), 'CF'));
    end if;
    if v_revision then
      if new.motivo_ajuste is null or length(btrim(new.motivo_ajuste)) not between 3 and 50 then raise exception 'FEL_REGLA: indica el motivo del ajuste (3 a 50 caracteres)'; end if;
      select * into o from public.documentos where id = new.documento_origen_id and empresa_id = new.empresa_id;
      v_total := coalesce(new.total, new.base_imponible);
      if v_total is null or v_total <= 0 then raise exception 'FEL_REGLA: la nota debe tener un importe mayor que cero'; end if;
      -- duplicado: otra nota ACTIVA idéntica (mismo origen, tipo, importe y motivo)
      if exists (select 1 from public.documentos d where d.empresa_id = new.empresa_id and d.documento_origen_id = new.documento_origen_id and d.tipo_dte = new.tipo_dte and d.id <> new.id
                   and d.estado_preparacion = 'revisado' and d.estado_fiscal not in ('rechazado','anulado') and coalesce(d.total, d.base_imponible) = v_total and lower(btrim(d.motivo_ajuste)) = lower(btrim(new.motivo_ajuste))) then
        raise exception 'FEL_REGLA: ya existe una % activa idéntica sobre ese documento (mismo importe y motivo): posible duplicado', t.nombre;
      end if;
      if new.tipo_dte = 'NCRE' then
        v_origen_total := coalesce(o.total, o.base_imponible);
        select coalesce(sum(coalesce(d.total, d.base_imponible)), 0) into v_acreditado from public.documentos d
         where d.empresa_id = new.empresa_id and d.documento_origen_id = new.documento_origen_id and d.tipo_dte = 'NCRE' and d.id <> new.id
           and d.estado_preparacion = 'revisado' and d.estado_fiscal not in ('rechazado','anulado');
        if v_origen_total is not null and v_acreditado + v_total > v_origen_total then
          raise exception 'FEL_REGLA: las notas de crédito sobre el documento de origen (% ya acreditados + %) superarían su total (%)', v_acreditado, v_total, v_origen_total;
        end if;
      end if;
    end if;
  else
    if new.documento_origen_id is not null or new.referencia_origen is not null or new.motivo_ajuste is not null then raise exception 'FEL_REGLA: % no hace referencia a otro documento', t.nombre; end if;
  end if;
  if t.codigo = 'RECI' then
    if v_revision then
      -- un recibo no sustituye a una factura: no se admite si ya hay una factura activa al mismo receptor por el mismo total y fecha
      if exists (select 1 from public.documentos d where d.empresa_id = new.empresa_id and d.tipo_dte = 'FACT' and d.cliente_id is not distinct from new.cliente_id and d.id <> new.id
                   and coalesce(d.total, d.base_imponible) is not distinct from coalesce(new.total, new.base_imponible) and d.fecha_emision_prevista is not distinct from new.fecha_emision_prevista
                   and d.estado_preparacion = 'revisado' and d.estado_fiscal not in ('rechazado','anulado')) then
        raise exception 'FEL_REGLA: ya existe una factura activa a este receptor por el mismo importe y fecha: un recibo no sustituye a una factura';
      end if;
    end if;
  elsif new.tipo_recibo is not null then raise exception 'FEL_REGLA: solo el recibo lleva tipo de recibo';
  end if;
  return new;
end $$;
