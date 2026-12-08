-- ALTA DE UNA EMPRESA REAL en NEXA FEL dentro de CORE y ENCENDIDO de su emisión real (Carlos, 8-dic-2026: «autorizo todo»; primera empresa: Damián, pequeño contribuyente).
-- Lo ejecuta tools/produccion-core.sh empresa (rol postgres por la API de gestión, UNA transacción). Idempotente: cada paso mira el estado antes de actuar; repetirlo no duplica nada.
-- Toda acción va con las funciones de administración de FEL (cada una AUDITADA) a nombre del administrador maestro de CORE (core.plataforma_admins: debe haber exactamente uno activo).
-- Variables (psql -v): nit, razon, comercial, regimen, est_codigo, est_nombre, est_direccion, tipo, base. Sin datos personales: solo lo que va impreso en la factura.
select set_config('fel_alta.nit', :'nit', true), set_config('fel_alta.razon', :'razon', true), set_config('fel_alta.comercial', :'comercial', true), set_config('fel_alta.regimen', :'regimen', true),
       set_config('fel_alta.est_codigo', :'est_codigo', true), set_config('fel_alta.est_nombre', :'est_nombre', true), set_config('fel_alta.est_direccion', :'est_direccion', true),
       set_config('fel_alta.tipo', :'tipo', true), set_config('fel_alta.base', :'base', true);
do $$
declare
  v_nit text := current_setting('fel_alta.nit'); v_tipo text := current_setting('fel_alta.tipo');
  v_actor uuid; v_mail text; v_n int; v_reg fel.regimenes_fiscales; v_emp fel.empresas; v_est uuid; v_t fel.fel_tipos_dte; v_familia text;
begin
  if v_nit !~ '^[0-9]{4,12}[0-9K]?$' then raise exception 'ALTA: NIT no válido'; end if;
  -- (1) el administrador maestro: el ÚNICO maestro activo de CORE (el mismo que ve el panel); en FEL se registra con fel_bootstrap_primer_maestro (exige correo confirmado y TOTP verificado)
  select count(*) into v_n from core.plataforma_admins where activo and nivel = 'maestro';
  if v_n <> 1 then raise exception 'ALTA: se esperaba exactamente un administrador maestro activo en CORE (hay %)', v_n; end if;
  select a.user_id, lower(u.email) into v_actor, v_mail from core.plataforma_admins a join auth.users u on u.id = a.user_id where a.activo and a.nivel = 'maestro';
  if not exists (select 1 from fel.plataforma_admins where user_id = v_actor) then
    if exists (select 1 from fel.plataforma_admins) then raise exception 'ALTA: FEL ya tiene otro administrador maestro: agregar este con el procedimiento de maestro adicional'; end if;
    perform fel.fel_bootstrap_primer_maestro(v_mail);
    raise notice 'ALTA: administrador maestro de CORE registrado como maestro de FEL';
  end if;
  -- (2) régimen fiscal: la última versión del código pedido. La semilla (v1) no trae reglas completas ni vigencia y no se puede verificar: se crea una versión con reglas completas
  --     (pequeño contribuyente: la FPEQ no desglosa impuestos; el motor fiscal no las usa para calcular, quedan como registro) y se VERIFICA (decisión de la plataforma, auditada)
  select * into v_reg from fel.regimenes_fiscales where codigo = current_setting('fel_alta.regimen') and estado <> 'obsoleto' order by version desc limit 1;
  if not found then raise exception 'ALTA: no existe el régimen %', current_setting('fel_alta.regimen'); end if;
  if v_reg.estado = 'sin_verificar' and jsonb_typeof(v_reg.reglas -> 'impuestos') is distinct from 'array' then
    if v_reg.codigo <> 'pequeno_contribuyente' then raise exception 'ALTA: el régimen % no tiene reglas completas: definirlas antes', v_reg.codigo; end if;
    perform fel.fel_admin_regimen_crear_version(v_actor, v_reg.codigo, v_reg.nombre,
      '{"esquema":1,"impuestos":[],"precios_incluyen_impuesto":true,"redondeo":{"modo":"mitad_arriba","decimales":2},"documento":"FPEQ","frases":[{"tipo":3,"escenario":1}],"nota":"La factura del pequeño contribuyente no desglosa IVA (no genera derecho a crédito fiscal); el impuesto sobre sus ingresos lo liquida el contribuyente."}'::jsonb,
      'Ley del IVA de Guatemala (Decreto 27-92), régimen de pequeño contribuyente (arts. 45 al 50, reformados por el Decreto 4-2012); frase SAT tipo 3 escenario 1', current_date);
    select * into v_reg from fel.regimenes_fiscales where codigo = v_reg.codigo order by version desc limit 1;
  end if;
  if v_reg.estado = 'sin_verificar' then
    perform fel.fel_admin_regimen_verificar(v_actor, v_reg.id, 'Constancia RTU de la SAT del primer cliente de este régimen (8-dic-2026)', 'Primera empresa real de este régimen en producción (autorizado por Carlos, 8-dic-2026)');
  end if;
  -- (3) la empresa (una por NIT)
  select * into v_emp from fel.empresas where nit = upper(v_nit);
  if not found then
    perform fel.fel_admin_empresa_crear(v_actor, current_setting('fel_alta.comercial'), current_setting('fel_alta.razon'), v_nit, v_reg.id);
    select * into v_emp from fel.empresas where nit = upper(v_nit);
  elsif v_emp.regimen_id is distinct from v_reg.id then raise exception 'ALTA: la empresa ya existe con otro régimen: revisar a mano';
  end if;
  if v_emp.estado <> 'habilitada' then perform fel.fel_admin_empresa_estado(v_actor, v_emp.id, 'habilitada', 'Alta de empresa real en producción (Carlos, 8-dic-2026)'); end if;
  -- (4) el maestro es PROPIETARIO de la empresa (la opera desde su usuario hasta que el cliente tenga el suyo)
  insert into fel.perfiles (user_id, activo) values (v_actor, true) on conflict (user_id) do nothing;
  insert into fel.miembros (empresa_id, user_id, rol) values (v_emp.id, v_actor, 'propietario')
    on conflict (empresa_id, user_id) do update set rol = 'propietario', activo = true, actualizado_en = now() where fel.miembros.rol <> 'propietario' or not fel.miembros.activo;
  -- (5) el establecimiento del RTU
  select id into v_est from fel.establecimientos where empresa_id = v_emp.id and codigo_sat = current_setting('fel_alta.est_codigo');
  if v_est is null then
    perform fel.fel_op_establecimiento_guardar(v_actor, v_emp.id, null, current_setting('fel_alta.est_codigo'), current_setting('fel_alta.est_nombre'), current_setting('fel_alta.est_direccion'), 'activo');
  end if;
  -- (6) tipo de documento: el pedido, habilitado y predeterminado; los demás tipos de su misma familia (factura) quedan apagados (un pequeño contribuyente no emite FACT)
  select * into v_t from fel.fel_tipos_dte where codigo = v_tipo;
  if not found or not v_t.certificacion_habilitada then raise exception 'ALTA: el tipo % no está habilitado para certificar en producción', v_tipo; end if;
  perform fel.fel_op_tipos_empresa_guardar(v_actor, v_emp.id, v_tipo, true, nullif(current_setting('fel_alta.base'), ''), true);
  for v_t in select * from fel.fel_tipos_dte t where t.codigo <> v_tipo and t.familia = (select familia from fel.fel_tipos_dte where codigo = v_tipo)
                and exists (select 1 from fel.empresa_tipos_documento e where e.empresa_id = v_emp.id and e.tipo_dte = t.codigo and e.habilitado) loop
    perform fel.fel_op_tipos_empresa_guardar(v_actor, v_emp.id, v_t.codigo, false, null, false);
  end loop;
  -- (7) interruptor de plataforma y emisión real de ESTA empresa (fel_admin_emision exige empresa habilitada, régimen verificado y la autorización de la plataforma)
  update fel.plataforma_config set valor = true where clave = 'emision_real_disponible' and valor is distinct from true;
  select * into v_emp from fel.empresas where id = v_emp.id;
  if not v_emp.emision_real_habilitada then
    perform fel.fel_admin_emision(v_actor, v_emp.id, true, 'Emisión real autorizada por Carlos (8-dic-2026): primera factura de prueba controlada');
  end if;
  -- (8) el maestro de CORE es maestro de FEL SOLO durante esta transacción: en el día a día entra como PROPIETARIO y opera la empresa (la interfaz de FEL muestra a un
  --     administrador de la plataforma solo las vistas de plataforma, sin empresa). La administración de la plataforma de FEL queda en este flujo protegido y auditado.
  delete from fel.plataforma_admins where user_id = v_actor;
  perform fel.fel_auditar(null, v_actor, 'plataforma.maestro_solo_en_alta', 'plataforma', v_actor::text, jsonb_build_object('motivo', 'el maestro de CORE opera las empresas como propietario; la plataforma de FEL se administra desde el flujo protegido'), 'sql');
end $$;
