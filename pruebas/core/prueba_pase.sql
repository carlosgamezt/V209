\set ON_ERROR_STOP 1
\set QUIET 1
\set SHOW_CONTEXT always
-- Se ejecuta tras prueba_modulos.sql: E3 tiene hotel (local) y fel (remoto, activo); m1 es propietario con rol FEL administrador; m2 solo tiene hotel; m3 es de otra empresa.
create function t.sha(p text) returns text language sql immutable as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create function t.hashq(p text) returns text language sql security definer set search_path = '' as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
grant execute on function t.sha(text), t.hashq(text) to public;
create table t.guarda (clave text primary key, valor text); grant all on t.guarda to public;

-- ===== P1. emisión: solo con acceso real al módulo, desafío PKCE, módulo remoto =====
do $$ declare e3 uuid := t.id('e3'); p jsonb; tok text; begin
  perform t.como('m1@t.co');
  perform t.ok(t.falla(format('select api.pase_emitir(%L, ''fel'', ''corto'')', e3), 'CORE_DESAFIO_INVALIDO'), 'pase: sin desafío válido (PKCE) no se emite');
  perform t.ok(t.falla(format('select api.pase_emitir(%L, ''hotel'', %L)', e3, t.sha('v')), 'CORE_MODULO_LOCAL'), 'pase: los módulos locales no usan pase (usan la identidad de CORE)');
  perform t.ok(t.falla(format('select api.pase_emitir(%L, ''inexistente'', %L)', e3, t.sha('v')), 'CORE_MODULO_NO_DISPONIBLE'), 'pase: módulo inexistente');
  perform t.como('m2@t.co');
  perform t.ok(t.falla(format('select api.pase_emitir(%L, ''fel'', %L)', e3, t.sha('v')), 'CORE_SIN_ACCESO_AL_MODULO'), 'pase: persona de la empresa sin rol en FEL no obtiene pase');
  perform t.como('m3@t.co');
  perform t.ok(t.falla(format('select api.pase_emitir(%L, ''fel'', %L)', e3, t.sha('v')), 'CORE_SIN_ACCESO_AL_MODULO'), 'pase: persona de otra empresa no obtiene pase (suplantación de empresa)');
  perform t.como(null, 'aal1', null, 'anon');
  perform t.ok(t.falla(format('select api.pase_emitir(%L, ''fel'', %L)', e3, t.sha('v')), 'permission denied'), 'pase: anon no puede emitir');
  perform t.como('m1@t.co');
  p := api.pase_emitir(e3, 'fel', t.sha('verificador-1')); tok := p ->> 'pase';
  perform t.ok(length(tok) = 64 and tok ~ '^[0-9a-f]+$', 'pase: token aleatorio de 256 bits');
  perform t.ok(t.q(format('select count(*) from core.pases where hash = %L', t.hashq(tok))) = '1' and t.q(format('select count(*) from core.pases where hash = %L or desafio = %L', tok, tok)) = '0', 'pase: en la base solo se guarda su hash SHA-256, nunca el pase');
  perform t.ok((p ->> 'expira_en')::timestamptz <= now() + interval '61 seconds', 'pase: vida de 60 segundos');
  insert into t.guarda values ('pase_ok', tok);
  perform t.como('m1@t.co');
  insert into t.guarda values ('pase_otro_modulo', api.pase_emitir(e3, 'fel', t.sha('v-om')) ->> 'pase'), ('pase_verif', api.pase_emitir(e3, 'fel', t.sha('verificador-2')) ->> 'pase'),
         ('pase_vencido', api.pase_emitir(e3, 'fel', t.sha('v-ven')) ->> 'pase'), ('pase_cambio', api.pase_emitir(e3, 'fel', t.sha('v-cam')) ->> 'pase'), ('pase_sesion', api.pase_emitir(e3, 'fel', t.sha('v-ses')) ->> 'pase');
end $$;

-- ===== P2. canje: un solo uso, módulo y verificador correctos; permisos reales del servidor =====
do $$ declare e3 uuid := t.id('e3'); r jsonb; tok text; cid uuid; begin
  perform t.como('m1@t.co');
  perform t.ok(t.falla('select core_sys.pase_canjear(''fel'', ''x'', ''y'')', 'permission denied'), 'canje: una persona (authenticated) no puede canjear pases; solo el servidor del módulo');
  perform t.como('m1@t.co', 'aal1', 'pos', 'core_worker');
  r := core_sys.pase_canjear('pos', (select valor from t.guarda where clave = 'pase_otro_modulo'), 'v-om');
  perform t.ok((r ->> 'ok')::boolean = false and r ->> 'motivo' = 'pase_invalido', 'canje: otro módulo (POS) presenta el pase de FEL → rechazado sin revelar detalles');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  r := core_sys.pase_canjear('fel', (select valor from t.guarda where clave = 'pase_otro_modulo'), 'v-om');
  perform t.ok((r ->> 'ok')::boolean = false, 'canje: el pase presentado por un módulo ajeno queda quemado (no sirve ni para el módulo correcto)');
  perform t.ok(t.falla('select core_sys.pase_canjear(''pos'', ''aaaaaaaa'', ''x'')', 'CORE_MODULO_NO_AUTENTICADO'), 'canje: el módulo se identifica por la reclamación del servidor');
  r := core_sys.pase_canjear('fel', (select valor from t.guarda where clave = 'pase_verif'), 'verificador-equivocado');
  perform t.ok(r ->> 'motivo' = 'verificador_incorrecto', 'canje: quien tiene el pase pero no el verificador del navegador, no entra');
  r := core_sys.pase_canjear('fel', (select valor from t.guarda where clave = 'pase_verif'), 'verificador-2');
  perform t.ok((r ->> 'ok')::boolean = false, 'canje: tras un verificador incorrecto el pase queda quemado');
  r := core_sys.pase_canjear('fel', 'inventado-' || repeat('0', 54), 'x');
  perform t.ok(r ->> 'motivo' = 'pase_invalido', 'canje: pase inventado');
  reset role; update core.pases set expira_en = now() - interval '1 second' where hash = t.hashq((select valor from t.guarda where clave = 'pase_vencido'));
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  r := core_sys.pase_canjear('fel', (select valor from t.guarda where clave = 'pase_vencido'), 'v-ven');
  perform t.ok(r ->> 'motivo' = 'pase_vencido', 'canje: pase vencido');
  -- cambio de permisos entre la emisión y el canje
  perform t.como('m1@t.co'); perform api.miembro_permiso(e3, '00000000-0000-0000-0000-0000000000f1', 'fel', 'documentos.anular', 'revocar');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  r := core_sys.pase_canjear('fel', (select valor from t.guarda where clave = 'pase_cambio'), 'v-cam');
  perform t.ok((r ->> 'ok')::boolean = false and r ->> 'motivo' in ('permisos_cambiaron', 'pase_invalido'), 'canje: si cambian los permisos entre emisión y canje, el pase pendiente se anula');
  -- canje correcto (el pase de P1 se emitió antes del cambio: también debe anularse); emitimos uno nuevo
  perform t.como('m1@t.co'); insert into t.guarda values ('pase_bueno', api.pase_emitir(e3, 'fel', t.sha('v-bueno')) ->> 'pase');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  r := core_sys.pase_canjear('fel', (select valor from t.guarda where clave = 'pase_bueno'), 'v-bueno'); cid := (r ->> 'concesion')::uuid;
  perform t.ok((r ->> 'ok')::boolean and r -> 'permisos' ? 'documentos.emitir' and not (r -> 'permisos' ? 'documentos.anular'), 'canje: entrega los permisos REALES del servidor (sin el permiso revocado)');
  perform t.ok(r -> 'usuario' ->> 'email' = 'm1@t.co' and r -> 'empresa' ->> 'nit' = '3333333-3' and r::text not like '%password%' and r::text not like '%token%', 'canje: entrega identidad y empresa mínimas, sin credenciales');
  insert into t.guarda values ('concesion', cid::text);
  r := core_sys.pase_canjear('fel', (select valor from t.guarda where clave = 'pase_bueno'), 'v-bueno');
  perform t.ok(r ->> 'motivo' = 'pase_reutilizado', 'canje: reutilizar un pase se detecta');
  r := core_sys.concesion_verificar('fel', cid);
  perform t.ok((r ->> 'ok')::boolean = false, 'reutilización: se revocan las concesiones derivadas del pase');
  reset role;
  perform t.ok((select count(*) from core.auditoria where accion in ('pase_emitido', 'pase_canjeado', 'pase_reutilizado', 'pase_de_otro_modulo', 'pase_verificador_incorrecto')) >= 5, 'auditoría: emisión, canje, reutilización, módulo ajeno y verificador incorrecto quedan registrados');
  perform t.ok((select count(*) from core.eventos where tipo = 'pase_reutilizado') = 1, 'evento: pase_reutilizado disponible para seguridad');
end $$;

-- ===== P3. concesión: verificación, renovación, vida máxima y revocación por cambios =====
create function t.nuevo_pase(p_user text, p_ver text) returns uuid language plpgsql as $$
declare tok text; r jsonb;
begin
  perform t.como(p_user); tok := api.pase_emitir(t.id('e3'), 'fel', t.sha(p_ver)) ->> 'pase';
  perform t.como(p_user, 'aal1', 'fel', 'core_worker'); r := core_sys.pase_canjear('fel', tok, p_ver);
  if not (r ->> 'ok')::boolean then raise exception 'canje falló: %', r; end if; return (r ->> 'concesion')::uuid;
end $$;
grant execute on function t.nuevo_pase(text, text) to public;
do $$ declare e3 uuid := t.id('e3'); c uuid; r jsonb; antes timestamptz; begin
  perform t.como('admin@t.co', 'aal2'); perform api.pla_parametro_definir('pase_max_por_minuto', 1000);
  c := t.nuevo_pase('m1@t.co', 'p3-a');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  r := core_sys.concesion_verificar('fel', c); perform t.ok((r ->> 'ok')::boolean and r -> 'permisos' ? 'documentos.ver', 'concesión: se verifica contra el servidor de CORE');
  perform t.como('m1@t.co', 'aal1', 'pos', 'core_worker');
  perform t.ok((core_sys.concesion_verificar('pos', c) ->> 'ok')::boolean = false, 'concesión: otro módulo no puede usar la concesión de FEL');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  reset role; update core.concesiones set expira_en = now() + interval '1 minute' where id = c; perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); antes := (core_sys.concesion_verificar('fel', c) ->> 'expira_en')::timestamptz;
  r := core_sys.concesion_verificar('fel', c, true); perform t.ok((r ->> 'ok')::boolean and (r ->> 'expira_en')::timestamptz > antes, 'concesión: se renueva revalidando todo');
  reset role; update core.concesiones set vence_max_en = now() - interval '1 second' where id = c; perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  perform t.ok(core_sys.concesion_verificar('fel', c, true) ->> 'motivo' = 'vida_maxima', 'concesión: no se renueva más allá de la vida máxima (8 h)');
  reset role; update core.concesiones set estado = 'activa', vence_max_en = now() + interval '8 hours', expira_en = now() - interval '1 second' where id = c; perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'motivo' = 'concesion_vencida', 'concesión: vence a los 10 minutos si no se renueva');
  perform t.ok(core_sys.concesion_verificar('fel', gen_random_uuid()) ->> 'motivo' = 'concesion_invalida', 'concesión inexistente');

  -- revocación al cambiar un permiso
  c := t.nuevo_pase('m1@t.co', 'p3-b'); perform t.como('m1@t.co'); perform api.miembro_permiso(e3, '00000000-0000-0000-0000-0000000000f1', 'fel', 'documentos.emitir', 'revocar');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'ok' = 'false', 'revocación: cambiar un permiso corta la concesión de inmediato');
  perform t.como('m1@t.co'); perform api.miembro_permiso(e3, '00000000-0000-0000-0000-0000000000f1', 'fel', 'documentos.emitir', 'conceder');
  -- cambio de roles
  c := t.nuevo_pase('m1@t.co', 'p3-c'); perform t.como('m1@t.co');
  perform api.miembro_roles_asignar(e3, '00000000-0000-0000-0000-0000000000f1', '[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"},{"modulo":"fel","codigo":"administrador"}]'::jsonb);
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'ok' = 'false', 'revocación: cambiar los roles corta la concesión');
  -- suspensión de la persona (la crea m1 en una segunda concesión de m2: damos rol FEL lector a m2)
  perform t.como('m1@t.co'); perform api.miembro_roles_asignar(e3, '00000000-0000-0000-0000-0000000000f2', '[{"modulo":"hotel","codigo":"recepcion"},{"modulo":"fel","codigo":"lector"}]'::jsonb);
  c := t.nuevo_pase('m2@t.co', 'p3-d'); perform t.como('m1@t.co'); perform api.miembro_estado(e3, '00000000-0000-0000-0000-0000000000f2', 'suspendida');
  perform t.como('m2@t.co', 'aal1', 'fel', 'core_worker'); perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'ok' = 'false', 'revocación: suspender a la persona corta sus accesos a módulos');
  perform t.como('m1@t.co'); perform api.miembro_estado(e3, '00000000-0000-0000-0000-0000000000f2', 'activa');
  -- sesión terminada
  c := t.nuevo_pase('m2@t.co', 'p3-e'); reset role; delete from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000f2';
  perform t.como('m2@t.co', 'aal1', 'fel', 'core_worker'); perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'motivo' = 'sesion_terminada', 'revocación: al cerrar la sesión en CORE se cierra el acceso al módulo');
  -- pase emitido y sesión cerrada antes del canje
  perform t.como('m2@t.co'); declare tk text; begin tk := api.pase_emitir(e3, 'fel', t.sha('p3-f')) ->> 'pase';
    reset role; delete from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000f2'; perform t.como('m2@t.co', 'aal1', 'fel', 'core_worker');
    perform t.ok(core_sys.pase_canjear('fel', tk, 'p3-f') ->> 'motivo' = 'sesion_terminada', 'canje: con la sesión cerrada antes del canje no se concede nada'); end;
  -- desactivar el módulo
  c := t.nuevo_pase('m1@t.co', 'p3-g'); perform t.como('m1@t.co'); perform api.modulo_desactivar(e3, 'fel');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'ok' = 'false', 'revocación: desactivar el módulo corta las concesiones');
  perform t.como('m1@t.co'); perform t.ok(t.falla(format('select api.pase_emitir(%L, ''fel'', %L)', e3, t.sha('p3-h')), 'CORE_SIN_ACCESO_AL_MODULO'), 'módulo desactivado: no se emiten pases');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_modulo_activar_manual(e3, 'fel');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); declare x jsonb; begin for x in select * from jsonb_array_elements(core_sys.aprov_tomar('fel', 20)) loop if x -> 'empresa' ->> 'id' = e3::text then perform core_sys.aprov_completar('fel', (x ->> 'id')::uuid, true); end if; end loop; end;
  -- empresa suspendida
  c := t.nuevo_pase('m1@t.co', 'p3-i'); perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_estado(e3, 'suspendida', 'prueba');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'ok' = 'false', 'revocación: suspender la empresa corta todas las concesiones');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_estado(e3, 'activa');
  -- salida voluntaria
  c := t.nuevo_pase('m1@t.co', 'p3-j'); perform t.como('m1@t.co'); perform t.ok(api.salir_de_modulos(e3) >= 1, 'la persona cierra sus accesos a módulos');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); perform t.ok(core_sys.concesion_verificar('fel', c) ->> 'ok' = 'false', 'salida: la concesión deja de valer');
  reset role; perform t.ok((select count(*) from core.eventos where tipo = 'acceso_revocado') >= 5, 'evento acceso_revocado emitido hacia los módulos');
end $$;

-- ===== P4. nonces (repetición), límite de pases, claves de módulo y configuración protegida de FEL =====
do $$ declare e3 uuid := t.id('e3'); n text := 'nonce-' || repeat('a', 20); begin
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker');
  perform t.ok(core_sys.nonce_usar('fel', 'clave-1', n, now()), 'nonce: primera vez, aceptado');
  perform t.ok(not core_sys.nonce_usar('fel', 'clave-1', n, now()), 'nonce: repetición (replay) rechazada');
  perform t.ok(not core_sys.nonce_usar('fel', 'clave-1', 'nonce-' || repeat('b', 20), now() - interval '5 minutes'), 'nonce: petición con fecha fuera de la ventana (±60 s) rechazada');
  perform t.ok(not core_sys.nonce_usar('fel', 'clave-1', 'corto', now()), 'nonce: demasiado corto rechazado');
  perform t.como('m1@t.co'); perform t.ok(t.falla('select core_sys.nonce_usar(''fel'', ''clave-1'', ''aaaaaaaaaaaaaaaaaaaa'', now())', 'permission denied'), 'nonce: no accesible para personas');
  -- límite de pases por minuto
  perform t.como('admin@t.co', 'aal2'); perform api.pla_parametro_definir('pase_max_por_minuto', 2);
  perform t.como('m1@t.co'); reset role; update core.pases set emitido_en = now() - interval '1 hour' where emitido_en > now() - interval '1 minute'; perform t.como('m1@t.co');
  perform api.pase_emitir(e3, 'fel', t.sha('l1')); perform api.pase_emitir(e3, 'fel', t.sha('l2'));
  perform t.ok(t.falla(format('select api.pase_emitir(%L, ''fel'', %L)', e3, t.sha('l3')), 'CORE_DEMASIADOS_PASES'), 'límite: demasiados pases por minuto se frenan');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_parametro_definir('pase_max_por_minuto', 10);
  -- claves públicas de los módulos remotos
  perform t.como('m1@t.co'); perform t.ok(t.falla('select api.pla_modulo_clave_registrar(''fel'', ''clave-1'', ''AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'')', 'CORE_PLATAFORMA_REQUERIDA'), 'claves: solo la plataforma registra claves de módulos');
  perform t.como('admin@t.co', 'aal2');
  perform t.ok(t.falla('select api.pla_modulo_clave_registrar(''fel'', ''clave-1'', ''mal formato'')', 'check'), 'claves: formato inválido se rechaza');
  perform t.ok(t.falla('select api.pla_modulo_clave_registrar(''hotel'', ''clave-1'', ''AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'')', 'CORE_MODULO_NO_REMOTO'), 'claves: los módulos locales no tienen clave (no la necesitan)');
  perform api.pla_modulo_clave_registrar('fel', 'clave-1', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'); perform api.pla_modulo_clave_revocar('fel', 'clave-1');
  perform t.ok(t.q('select estado from core.modulo_claves where modulo = ''fel'' and kid = ''clave-1''') = 'revocada', 'claves: se pueden revocar');
  -- FEL: emisión real protegida
  perform t.como('m1@t.co'); perform t.ok(t.falla(format('select api.config_escribir(%L, ''fel'', ''emision_real_habilitada'', ''true''::jsonb)', e3), 'CORE_PLATAFORMA_REQUERIDA'), 'FEL: la empresa NO puede habilitar la emisión fiscal real (solo plataforma maestro)');
  perform t.ok(api.config_leer(e3, 'fel', 'emision_real_habilitada') = 'false'::jsonb, 'FEL: emisión real deshabilitada por defecto');
  perform t.como('admin@t.co', 'aal1'); perform t.ok(t.falla(format('select api.config_escribir(%L, ''fel'', ''emision_real_habilitada'', ''true''::jsonb)', e3), 'CORE_MFA_REQUERIDA'), 'FEL: ni la plataforma sin verificación en dos pasos');
  perform t.como('m1@t.co'); perform api.config_escribir(e3, 'fel', 'ambiente', '"pruebas"'::jsonb); perform t.ok(true, 'FEL: el resto de la configuración sí la maneja la empresa');
end $$;
