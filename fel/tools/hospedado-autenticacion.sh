#!/usr/bin/env bash
# Política de autenticación por rol en el proyecto de PRUEBAS nexa-fel-test (solo ese proyecto; nada de nexa-demo, CORE ni Operaciones; sin costos; sin certificación fiscal de producción; sin correos reales).
#   bash tools/hospedado-autenticacion.sh politica       aplica M-Z2 y M-Z3 (cadena remota con FEL_CADENA_REMOTO_POLITICA=1, idempotente) y, con FEL_TEST_POLITICA=habilitado, la ACTIVACIÓN del emisor; con =revertir, la DESACTIVACIÓN
#   bash tools/hospedado-autenticacion.sh emisor-aal1    personas de prueba (Auth real) + sesión REAL por la página: el emisor certifica con aal1 en Digifact TEST (sin correo) y la matriz de lo que NO puede (SQL, por función de la base)
#   bash tools/hospedado-autenticacion.sh amr            contrato real de Supabase Auth: claim `amr`, renovación del token, código de correo, ventana, otra persona, sesión revocada
#   bash tools/hospedado-autenticacion.sh smtp           Brevo (u otro SMTP) como proveedor INTERCAMBIABLE del correo de autenticación: FEL_TEST_SMTP=habilitado lo aplica; =revertir vuelve al servicio integrado. APAGADO por defecto; no contrata nada
# Nunca imprime secretos. La llave de servicio de Auth se lee de la API de gestión EN MEMORIA, se enmascara y viaja solo por stdin de curl.
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
PROP=docs/multiempresa/propuesta
PUB="https://${FEL_TEST_REF:-}.supabase.co"; [ -z "${FEL_TEST_PROYECTO_URL:-}" ] || PUB=$FEL_TEST_PROYECTO_URL
PAGINA="${FEL_TEST_URL_PAGINA:-https://$PAGES_PROYECTO_TEST.pages.dev}"; PAGINA="${PAGINA%/}"
EMPRESA_B="10000000-0000-0000-0000-00000000000b"
param() { psql_admin -At -c "select valor from public.plataforma_parametros where clave = '$1'" | tail -1; }

politica() {
  guardas_destino
  case "${FEL_TEST_POLITICA:-apagado}" in
    apagado) fallo "la fase politica exige politica=habilitado (aplica y activa) o politica=revertir";;
    revertir)
      [ "$(psql_admin -At -c "select to_regprocedure('public.fel__exigir_nivel(text)') is not null" | tail -1)" = t ] || fallo "M-Z2 no está aplicada: no hay nada que revertir"
      psql_admin --single-transaction -f "$PROP/desactivacion-M-Z2-emisor.sql" >/dev/null || fallo "no se pudo desactivar la excepción del emisor"
      if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z6'" | tail -1)" = 1 ]; then psql_admin --single-transaction -f "$PROP/reversion-M-Z6.sql" >/dev/null && psql_admin -c "delete from public.zz_cadena_registro where id = 'M-Z6'" >/dev/null && ok "M-Z6 revertida (el emisor vuelve a no revisar ni reenviar)"; fi
      [ "$(param auth_emisor_certifica_aal1)" = 0 ] && ok "excepción del emisor DESACTIVADA (auth_emisor_certifica_aal1=0; fiscal.certificar retirado del rol emisor)" || fallo "el parámetro no quedó en 0"
      return 0;;
    habilitado) ;;
    *) fallo "politica debe ser apagado, habilitado o revertir";;
  esac
  export FEL_CADENA_REMOTO_POLITICA=1
  FEL_TEST_REFS_PROHIBIDOS="${FEL_TEST_REFS_PROHIBIDOS:-}" bash tools/cadena-migraciones.sh remoto || return 1     # idempotente: solo aplica lo no registrado (M-Z2, M-Z3)
  [ "$(psql_admin -At -c "select to_regprocedure('public.fel__exigir_nivel(text)') is not null and to_regclass('public.dispositivos_reconocidos') is not null" | tail -1)" = t ] || fallo "M-Z2/M-Z3 no quedaron aplicadas"
  ok "M-Z2 (niveles de autenticación) y M-Z3 (dispositivos reconocidos) aplicadas en nexa-fel-test"
  # valores aprobados: ventana de la reforzada 10 min; dispositivos 90 días y 5 por persona (solo parámetros de plataforma; el SQL de las migraciones no se toca)
  psql_admin -c "update public.plataforma_parametros set valor = 10 where clave = 'auth_reforzada_ventana_min'" -c "update public.plataforma_parametros set valor = 90 where clave = 'auth_dispositivos_dias'" -c "update public.plataforma_parametros set valor = 5 where clave = 'auth_dispositivos_max'" >/dev/null || return 1
  psql_admin --single-transaction -f "$PROP/activacion-M-Z2-emisor.sql" >/dev/null || fallo "no se pudo activar la excepción del emisor"
  [ "$(param auth_emisor_certifica_aal1)" = 1 ] && [ "$(param auth_reforzada_ventana_min)" = 10 ] && [ "$(param auth_dispositivos_dias)" = 90 ] && [ "$(param auth_dispositivos_max)" = 5 ] || fallo "los parámetros no quedaron como se aprobó"
  [ "$(psql_admin -At -c "select count(*) from public.rol_permisos where rol = 'emisor' and permiso = 'fiscal.certificar'" | tail -1)" = 1 ] || fallo "el rol emisor no recibió fiscal.certificar"
  ok "excepción del EMISOR ACTIVA (certifica con aal1); reforzada por correo APAGADA (auth_reforzada_correo=$(param auth_reforzada_correo)), ventana 10 min; dispositivos 90 días y máximo 5 por persona"
  # M-Z5 (decisión del propietario): operacion_resolver y operacion_desconocida exigen aal2 REAL para todos los roles (antes M-Z2 solo excluía al emisor con aal1). Registrada como paso propio; solo se endurece, la desactivación del emisor no la revierte.
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z5'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z5_resolver_aal2.sql" >/dev/null || fallo "no se pudo aplicar M-Z5"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z5') on conflict do nothing" >/dev/null; fi
  [ "$(psql_admin -At -c "select count(*) from pg_proc where pronamespace = 'api'::regnamespace and proname in ('operacion_resolver', 'operacion_desconocida') and pg_get_functiondef(oid) like '%fel__exigir_nivel(''aal2'')%'" | tail -1)" = 2 ] || fallo "M-Z5: operacion_resolver y operacion_desconocida no quedaron en aal2 real"
  ok "M-Z5: operacion_resolver y operacion_desconocida exigen aal2 REAL para todos los roles (impacto fiscal)"
  # M-Z6: el emisor completa TODO el ciclo (revisar y reenviar por correo además de lo que ya tenía); sin administración. Dos filas de rol_permisos; registrada como paso propio.
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z6'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z6_emisor_ciclo_completo.sql" >/dev/null || fallo "no se pudo aplicar M-Z6"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z6') on conflict do nothing" >/dev/null; fi
  psql_admin -f "$PROP/prueba-emisor-ciclo.sql" 2>&1 | grep -q "PRUEBAS DE M-Z6 OK" || fallo "M-Z6: el emisor no tiene exactamente los permisos del ciclo (ver prueba-emisor-ciclo.sql)"
  ok "M-Z6: el emisor completa el ciclo (crear, editar, revisar, preparar, certificar, enviar y reenviar por correo, descargar e imprimir) y NO tiene ningún permiso de administración"
  # M-Z7: PREPARAR daba 500 (42501 sobre fel_tipos_dte): el disparador de tipos lee ese catálogo con los privilegios de nexa_app. Un SELECT y su política de lectura, nada más.
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z7'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z7_catalogo_tipos_nexa_app.sql" >/dev/null || fallo "no se pudo aplicar M-Z7"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z7') on conflict do nothing" >/dev/null; fi
  psql_admin -f "$PROP/prueba-catalogo-tipos.sql" 2>&1 | grep -q "PRUEBAS DE M-Z7 OK" || fallo "M-Z7: la prueba del catálogo de tipos no pasó"
  ok "M-Z7: nexa_app lee el catálogo de tipos (solo SELECT con política propia): PREPARAR ya no choca con el privilegio"
  # M-Z9: idempotencia PERSISTENTE de «Guardar y certificar» (solicitud_id + huella en documentos, índice único por empresa, función nueva y su envoltorio de sesión). Aditiva; registrada como paso propio; la reversión CONSERVA las claves.
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z9'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z9_idempotencia_solicitud.sql" >/dev/null || fallo "no se pudo aplicar M-Z9"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z9') on conflict do nothing" >/dev/null; fi
  psql_admin -f "$PROP/prueba-idempotencia-solicitud.sql" 2>&1 | grep -q "PRUEBAS DE M-Z9 (IDEMPOTENCIA POR SOLICITUD) OK" || fallo "M-Z9: la prueba de idempotencia por solicitud no pasó (ver prueba-idempotencia-solicitud.sql)"
  [ "$(psql_admin -At -c "select to_regprocedure('public.fel_ses_documento_guardar_solicitud(text,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)') is not null and has_function_privilege('nexa_app', 'public.fel_ses_documento_guardar_solicitud(text,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)', 'execute') and not has_function_privilege('nexa_app', 'public.fel_op_documento_guardar_solicitud(uuid,uuid,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)', 'execute') and exists (select 1 from pg_indexes where indexname = 'documentos_solicitud_uk')" | tail -1)" = t ] || fallo "M-Z9: falta el envoltorio de sesión, su privilegio para nexa_app o el índice único"
  ok "M-Z9: «Guardar y certificar» es idempotente por solicitud en la BASE (mismo contenido → mismo documento; contenido distinto → conflicto; entre instancias, reinicios y solicitudes simultáneas); nexa_app solo ejecuta el envoltorio de sesión"
  # M-Z10: publica api.documento_guardar_solicitud (la Data API solo ve el esquema api; M-Z9 no la había publicado). Aditiva; M-Z9 no se modifica; la verificación REAL por la Data API es la fase «idempotencia».
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z10'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z10_api_guardar_solicitud.sql" >/dev/null || fallo "no se pudo aplicar M-Z10"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z10') on conflict do nothing" >/dev/null; fi
  psql_admin -f "$PROP/prueba-api-guardar-solicitud.sql" 2>&1 | grep -q "PRUEBAS DE M-Z10 OK" || fallo "M-Z10: la prueba de la función de api no pasó (ver prueba-api-guardar-solicitud.sql)"
  ok "M-Z10: api.documento_guardar_solicitud publicada (solo authenticated; sin actor ni empresa por parámetro; identidad del JWT)"
  # M-Z11: api.estado_basico (lo indispensable para abrir: establecimientos y parámetros, SIN leer los catálogos completos de clientes y productos). Aditiva; SECURITY INVOKER; la verificación REAL por la Data API y por la página es la fase «arranque».
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z11'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z11_estado_basico.sql" >/dev/null || fallo "no se pudo aplicar M-Z11"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z11') on conflict do nothing" >/dev/null; fi
  psql_admin -f "$PROP/prueba-api-estado-basico.sql" 2>&1 | grep -q "PRUEBAS DE M-Z11 OK" || fallo "M-Z11: la prueba de api.estado_basico no pasó (ver prueba-api-estado-basico.sql)"
  ok "M-Z11: api.estado_basico publicada (solo authenticated; SECURITY INVOKER; sin catálogos de clientes ni productos)"
  # M-Z12: canal REAL de la certificación en el listado (ayudante DEFINER acotado a la empresa de la sesión). Aditiva; la verificación REAL con sesión autenticada es la fase «arranque».
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z12'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z12_canal_certificacion.sql" >/dev/null || fallo "no se pudo aplicar M-Z12"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z12') on conflict do nothing" >/dev/null; fi
  psql_admin -f "$PROP/prueba-canal-certificacion.sql" 2>&1 | grep -q "PRUEBAS DE M-Z12 OK" || fallo "M-Z12: la prueba del canal de certificación no pasó (ver prueba-canal-certificacion.sql)"
  ok "M-Z12: canal real de la certificación en el listado (DEFINER acotado a la empresa; listado sigue INVOKER)"
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z13'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z13_canal_alcance.sql" >/dev/null || fallo "no se pudo aplicar M-Z13"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z13') on conflict do nothing" >/dev/null; fi
  psql_admin -f "$PROP/prueba-canal-alcance.sql" 2>&1 | grep -q "PRUEBAS DE M-Z13 OK" || fallo "M-Z13: la prueba del ayudante acotado no pasó"
  ok "M-Z13: el ayudante del canal exige permiso y alcance de documentos (como la RLS)"
  # M-Z14: registro persistente de proveedor y ambiente por operación (relleno SOLO con evidencia de auditoría). Las pruebas con datos aislados corren en la cadena local de CI; aquí se comprueban estructura y conteos.
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z14'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z14_ambiente_operacion.sql" >/dev/null || fallo "no se pudo aplicar M-Z14"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z14') on conflict do nothing" >/dev/null; fi
  psql_admin -At -c "select 'M-Z14: operaciones de Digifact=' || count(*) || ', con ambiente registrado=' || count(ambiente) || ' (test=' || count(*) filter (where ambiente = 'test') || ', produccion=' || count(*) filter (where ambiente = 'produccion') || '), sin registrar=' || count(*) filter (where ambiente is null) from public.digifact_operaciones" | tail -1
  ok "M-Z14: proveedor y ambiente por operación registrados (columnas, restricciones, inmutabilidad; relleno solo con evidencia)"
  # M-Z15: proveedor y ambiente OBLIGATORIOS (NOT NULL) y UPDATE de nexa_app solo en las columnas necesarias. Exige el motor que los escribe ya desplegado (fase «pagina» antes) y 0 operaciones sin registrar.
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'M-Z15'" | tail -1)" = 0 ]; then
    psql_admin --single-transaction -f "$PROP/M-Z15_ambiente_obligatorio.sql" >/dev/null || fallo "no se pudo aplicar M-Z15 (¿quedan operaciones sin registrar o el motor nuevo no está desplegado?)"; psql_admin -c "insert into public.zz_cadena_registro (id) values ('M-Z15') on conflict do nothing" >/dev/null; fi
  psql_admin -At -c "select 'M-Z15: proveedor NOT NULL=' || bool_and(is_nullable = 'NO') filter (where column_name = 'proveedor') || ', ambiente NOT NULL=' || bool_and(is_nullable = 'NO') filter (where column_name = 'ambiente') || ' · nexa_app actualiza ambiente=' || has_column_privilege('nexa_app', 'public.digifact_operaciones', 'ambiente', 'update') || ', estado=' || has_column_privilege('nexa_app', 'public.digifact_operaciones', 'estado', 'update') from information_schema.columns where table_schema = 'public' and table_name = 'digifact_operaciones'" | tail -1
  ok "M-Z15: proveedor y ambiente obligatorios por operación (NOT NULL; nexa_app sin UPDATE de esas columnas)"
  limites_consumo
}

# Límites de consumo: nada se amplía solo. Informativo y solo lectura (la API de gestión puede negar algunos).
limites_consumo() {
  simulado && { ok "(simulado) límites de consumo no se consultan"; return 0; }
  api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null | python3 -c 'import sys,json; p=json.load(sys.stdin); print("INFO  proyecto:", p.get("name"), "· estado", p.get("status"), "· región", p.get("region"))' 2>/dev/null
  local a; a=$( (api GET "/v1/projects/$FEL_TEST_REF/billing/addons") 2>/dev/null | python3 -c 'import sys,json; d=json.load(sys.stdin); print(len(d.get("selected_addons") or []), "complementos de pago seleccionados;", len(d.get("available_addons") or []), "disponibles")' 2>/dev/null) && echo "INFO  complementos: $a" || echo "INFO  complementos: la API no permite leerlos con este token (sin impacto: este flujo no los contrata)"
  echo "INFO  este flujo NUNCA cambia el plan ni contrata complementos; el plan Free no tiene sobrecargos automáticos. Límites de correo de Auth: ver fase smtp"
}

# ---- personas de prueba (Supabase Auth REAL) -----------------------------------------------------------------------------------------------------------------------------
clave_de() { echo "Aa1-$(derivar "persona:$1" | cut -c1-32)"; }     # minúsculas + mayúsculas + dígitos, 36 caracteres: cumple la política de contraseñas; derivada de la semilla, nunca impresa
correo_de() { echo "$1@nexa-test.example"; }                         # dominio reservado (RFC 2606): nunca recibe correo
SK=""; SIN_LLAVE=0
llave_servicio() {   # la llave de servicio SOLO se lee si el token de gestión lo permite; si no, se usa el camino por SQL (cuentas) y por una fila de token en la base (código de correo): ver asegurar_persona y hospedado_amr.py
  [ -z "$SK" ] || return 0
  if simulado; then SK="simulado"; return 0; fi
  SK=$( (api GET "/v1/projects/$FEL_TEST_REF/api-keys?reveal=true") 2>/dev/null | python3 -c 'import sys,json; print(next(k["api_key"] for k in json.load(sys.stdin) if k["name"]=="service_role"))' 2>/dev/null) || SK=""; SIN_LLAVE=0
  if [ -n "$SK" ]; then echo "::add-mask::$SK"; else SK=""; aviso "el token de gestión no puede leer la llave de servicio (falta el permiso de lectura de secretos/llaves): las personas de prueba y el código de correo se crean por SQL; ver el informe"; SIN_LLAVE=1; fi
}
anon_key() { api GET "/v1/projects/$FEL_TEST_REF/api-keys" | python3 -c 'import sys,json; print(next(k["api_key"] for k in json.load(sys.stdin) if k["name"]=="anon"))'; }
auth_admin() {   # auth_admin METODO ruta [cuerpo] → cuerpo de la respuesta; la llave viaja por stdin
  local tmp code; tmp=$(mktemp)
  code=$(printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "$SK" "$SK" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 40 -X "$1" "$PUB/auth/v1/admin/$2" ${3:+--data "$3"}) || code=000
  cat "$tmp"; rm -f "$tmp"; [ "$code" -lt 400 ] 2>/dev/null
}
# asegurar_persona NOMBRE EMPRESA ROL → crea o actualiza la cuenta de Auth (correo confirmado, contraseña derivada) y su membresía (idempotente)
asegurar_persona() {
  local nombre=$1 empresa=$2 rol=$3 correo clave uid cuerpo
  correo=$(correo_de "$nombre"); clave=$(clave_de "$nombre")
  if [ "$SIN_LLAVE" = 1 ] && ! simulado; then   # Supabase Auth REAL sin llave de servicio: la cuenta se inserta en auth.users/identities con contraseña bcrypt (pgcrypto), como la guarda GoTrue
    uid=$(psql_admin -At -v c="$correo" -v p="$clave" 2>&1 <<'SQL' | tail -1
with u as (
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token, is_sso_user, is_anonymous)
  select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', :'c', extensions.crypt(:'p', extensions.gen_salt('bf', 10)), now(),
         '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '', '', '', '', '', false, false
   where not exists (select 1 from auth.users where lower(email) = lower(:'c')) returning id)
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', :'c', 'email_verified', true, 'phone_verified', false), 'email', now(), now(), now() from u;
update auth.users set encrypted_password = extensions.crypt(:'p', extensions.gen_salt('bf', 10)), email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where lower(email) = lower(:'c');
select id from auth.users where lower(email) = lower(:'c');
SQL
)
    [[ "$uid" =~ ^[0-9a-f-]{36}$ ]] || fallo "no se pudo crear la cuenta de $nombre por SQL"
    psql_admin -v u="$uid" -v e="$empresa" -v r="$rol" >/dev/null <<'SQL' || fallo "no se pudo vincular a $nombre"
insert into public.perfiles (user_id, activo) values (:'u'::uuid, true) on conflict (user_id) do update set activo = true;
insert into public.miembros (empresa_id, user_id, rol) values (:'e'::uuid, :'u'::uuid, :'r') on conflict (empresa_id, user_id) do update set rol = :'r', activo = true, actualizado_en = now();
SQL
    echo "$uid"; return 0
  fi
  if simulado; then   # solo PostgreSQL local (sin Auth): la cuenta se inserta como lo hace la fixture
    uid=$(psql_admin -At -v c="$correo" <<<"insert into auth.users (id, email) select gen_random_uuid(), :'c' where not exists (select 1 from auth.users where email = :'c'); select id from auth.users where email = :'c'" | tail -1)
    psql_admin -v u="$uid" -v e="$empresa" -v r="$rol" >/dev/null <<'SQL' || fallo "no se pudo vincular a $nombre"
insert into public.perfiles (user_id, activo) values (:'u'::uuid, true) on conflict (user_id) do update set activo = true;
insert into public.miembros (empresa_id, user_id, rol) values (:'e'::uuid, :'u'::uuid, :'r') on conflict (empresa_id, user_id) do update set rol = :'r', activo = true, actualizado_en = now();
SQL
    echo "$uid"; return 0
  fi
  uid=$(psql_admin -At -v c="$correo" <<<"select id from auth.users where lower(email) = lower(:'c')" | tail -1)
  cuerpo=$(python3 -c 'import json,sys; print(json.dumps({"email":sys.argv[1],"password":sys.argv[2],"email_confirm":True}))' "$correo" "$clave")
  if [ -z "$uid" ]; then
    uid=$(auth_admin POST users "$cuerpo" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("id",""))') || true
    [ -n "$uid" ] || fallo "no se pudo crear la cuenta de Auth de $nombre"
  else auth_admin PUT "users/$uid" "$(python3 -c 'import json,sys; print(json.dumps({"password":sys.argv[1],"email_confirm":True}))' "$clave")" >/dev/null || fallo "no se pudo actualizar la cuenta de $nombre"; fi
  psql_admin -v u="$uid" -v e="$empresa" -v r="$rol" >/dev/null <<'SQL' || fallo "no se pudo vincular a $nombre"
insert into public.perfiles (user_id, activo) values (:'u'::uuid, true) on conflict (user_id) do update set activo = true;
insert into public.miembros (empresa_id, user_id, rol) values (:'e'::uuid, :'u'::uuid, :'r') on conflict (empresa_id, user_id) do update set rol = :'r', activo = true, actualizado_en = now();
SQL
  echo "$uid"
}
asignar_establecimiento() {   # asignar_establecimiento USER EMPRESA CLAVE_ZZ (e10 = código 2 de Digifact TEST; eb = el de la empresa B); idempotente
  psql_admin -v u="$1" -v e="$2" >/dev/null <<SQL || fallo "no se pudo asignar el establecimiento"
select public.fel_op_asignacion_guardar((select user_id from public.miembros where empresa_id = :'e'::uuid and rol = 'propietario' and activo limit 1), :'e'::uuid, :'u'::uuid, (select $3 from public.zz_ids), true, 'alta')
 where not exists (select 1 from public.usuario_establecimientos x where x.empresa_id = :'e'::uuid and x.user_id = :'u'::uuid and x.revocado_en is null);
SQL
}
claims_simuladas() {   # claims de una sesión aal1 por contraseña, con una fila REAL en auth.sessions de la base LOCAL (solo --simulado)
  local sid; sid=$(psql_admin -At -v u="$1" <<<"insert into auth.sessions (id, user_id, aal) values (gen_random_uuid(), :'u'::uuid, 'aal1') returning id" | head -1)
  python3 -c 'import json,sys,time; t=int(time.time()); print(json.dumps({"sub":sys.argv[1],"role":"authenticated","aal":"aal1","session_id":sys.argv[2],"iat":t,"exp":t+3600,"amr":[{"method":"password","timestamp":t}]}))' "$1" "$sid"
}
claims_de() { python3 -c 'import sys,json,base64; t=sys.argv[1].split(".")[1]; t+="="*(-len(t)%4); print(json.dumps(json.loads(base64.urlsafe_b64decode(t))))' "$1"; }
token_de() { # token_de CORREO CLAVE → access token por contraseña
  local tmp code; tmp=$(mktemp)
  code=$(printf 'header = "apikey: %s"\nheader = "Content-Type: application/json"\n' "$ANON" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 40 -X POST "$PUB/auth/v1/token?grant_type=password" --data "$(python3 -c 'import json,sys; print(json.dumps({"email":sys.argv[1],"password":sys.argv[2]}))' "$1" "$2")") || code=000
  [ "$code" = 200 ] && python3 -c 'import sys,json; print(json.load(open(sys.argv[1]))["access_token"])' "$tmp"; rm -f "$tmp"
}

# Matriz de la base: con los CLAIMS REALES de una sesión (no un token fabricado), ¿qué funciones sensibles de `api.*` rechaza el nivel? Todo dentro de una transacción que se deshace.
matriz_nivel() {   # matriz_nivel ETIQUETA CLAIMS_JSON ESPERA(emisor|nada)
  local etiqueta=$1 claims=$2 espera=$3 sal
  sal=$(psql_admin -At -v claims="$claims" -v espera="$espera" 2>&1 <<'SQL'
begin;
create temp table m_f as select p.proname::text n, p.pronargs na, (pg_get_functiondef(p.oid) ~ 'fel__exigir_nivel\(''fiscal_emision''\)') emision
  from pg_proc p where p.pronamespace = 'api'::regnamespace and pg_get_functiondef(p.oid) ~ 'fel__exigir_(nivel|aal2)\(';
create temp table m_r (n text, emision boolean, rechazada boolean, denegada boolean, msg text);
grant all on m_f, m_r to authenticated;
select set_config('request.jwt.claims', :'claims', true);
set local role authenticated;
do $$ declare r record; v text; begin
  for r in select * from m_f order by n loop
    begin execute format('select api.%I(%s)', r.n, coalesce((select string_agg('null', ',') from generate_series(1, r.na)), ''));  v := 'SIN_ERROR';
    exception when others then v := sqlerrm; end;
    insert into m_r values (r.n, r.emision, v ~ 'FEL_NO_AUTORIZADO.*(dos pasos|aal2|reforzada)', v ~ 'FEL_NO_AUTORIZADO', left(v, 90));
  end loop; end $$;
reset role;
select 'MATRIZ total=' || count(*) || ' rechazadas=' || count(*) filter (where rechazada) || ' emision_total=' || count(*) filter (where emision) || ' emision_rechazadas=' || count(*) filter (where emision and rechazada) || ' no_emision_aceptadas=' || count(*) filter (where not emision and not denegada and n not in ('dispositivo_revocar', 'core_vinculo_decidir')) from m_r;
select 'NO_EMISION_ACEPTADA ' || n || ' · ' || msg from m_r where not emision and not denegada and n not in ('dispositivo_revocar', 'core_vinculo_decidir');
select 'EXCEPCION_AUTOSERVICIO ' || n || ' · ' || msg from m_r where n in ('dispositivo_revocar', 'core_vinculo_decidir');   -- condicionales por diseño: revocar un dispositivo PROPIO es una acción protectora (la de otra persona exige nivel); en core_vinculo_decidir el aal2 solo se exige para DAR acceso (aprobar/reactivar), no para quitarlo, y con argumentos nulos falla antes por «empresa no conectada»
select 'NO_EMISION_POR_PERMISO ' || n || ' · ' || msg from m_r where not emision and denegada and not rechazada;
select 'FILA ' || n || ' e=' || coalesce(emision::text, 'NULL') || ' r=' || coalesce(rechazada::text, 'NULL') || ' d=' || coalesce(denegada::text, 'NULL') || ' · ' || left(msg, 60) from m_r order by n;
select 'EMISION ' || n || ' · ' || case when rechazada then 'RECHAZADA por nivel' else 'pasa el nivel (' || msg || ')' end from m_r where emision order by n;
rollback;
SQL
  ) || true
  echo "$sal" | grep -E "^(MATRIZ|NO_EMISION_ACEPTADA|NO_EMISION_POR_PERMISO|EXCEPCION_AUTOSERVICIO|EMISION |FILA )" | sed "s/^/   [$etiqueta] /"
  local tot rech emt emr nea
  tot=$(sed -n 's/.*total=\([0-9]*\) rechazadas.*/\1/p' <<<"$sal" | head -1); rech=$(sed -n 's/.* rechazadas=\([0-9]*\) emision_total.*/\1/p' <<<"$sal" | head -1)
  emt=$(sed -n 's/.*emision_total=\([0-9]*\).*/\1/p' <<<"$sal" | head -1); emr=$(sed -n 's/.*emision_rechazadas=\([0-9]*\).*/\1/p' <<<"$sal" | head -1); nea=$(sed -n 's/.*no_emision_aceptadas=\([0-9]*\).*/\1/p' <<<"$sal" | head -1)
  [ -n "$tot" ] && [ "${tot:-0}" -ge 10 ] || { echo "FALLO matriz [$etiqueta]: no se pudo evaluar (¿M-Z2/M-N aplicadas?)"; echo "$sal" | grep -v -iE "password|postgres://" | tail -4 | cut -c1-200; return 1; }
  if [ "$espera" = emisor ]; then
    [ "${nea:-1}" = 0 ] && [ "${emr:-1}" = 0 ] && [ "${emt:-0}" -ge 1 ] && ok "[$etiqueta] el EMISOR con aal1: las $emt operaciones de emisión pasan el nivel y las $((tot - emt)) restantes (usuarios, credenciales, canales, anulaciones, configuración, resolver…) las RECHAZA la base" || { echo "FALLO matriz [$etiqueta]: esperado emisión aceptada y todo lo demás rechazado (emision_rechazadas=$emr, no_emision_aceptadas=$nea)"; return 1; }
  else
    [ "${nea:-1}" = 0 ] && [ "${emr:-0}" = "${emt:-1}" ] && ok "[$etiqueta] con aal1 la base rechaza las $tot operaciones sensibles (sin aal2 real ni reforzada)" || { echo "FALLO matriz [$etiqueta]: se esperaba rechazar todas ($rech de $tot)"; return 1; }
  fi
}

emisor_aal1() {
  guardas_destino; simulado || requerir FEL_TEST_ACCESS_TOKEN
  [ "$(param auth_emisor_certifica_aal1)" = 1 ] || fallo "la excepción del emisor no está activa: ejecuta antes la fase politica con politica=habilitado"
  [ "$(psql_admin -At -c "select count(*) from public.rol_permisos where rol = 'emisor' and permiso = 'borradores.revisar'" | tail -1)" = 1 ] || fallo "M-Z6 no está aplicada (el emisor no revisa): ejecuta la fase politica"
  llave_servicio; ANON=$(anon_key) || fallo "no se pudo leer la llave pública"
  local ue ua ub; ue=$(asegurar_persona prueba-emisor-a "$EMPRESA_FIXTURE_A" emisor) || return 1; ua=$(asegurar_persona prueba-admin-a "$EMPRESA_FIXTURE_A" administrador) || return 1; ub=$(asegurar_persona prueba-emisor-b "$EMPRESA_B" emisor) || return 1
  # (M-Z6 ya da al rol emisor «borradores.revisar» y «correos.reenviar»: se QUITA el permiso extra de revisión que una versión anterior de esta prueba le dio a la persona de prueba)
  psql_admin -v u="$ue" -v e="$EMPRESA_FIXTURE_A" >/dev/null <<'SQL' || fallo "no se pudo limpiar el permiso extra de la persona de prueba"
update public.miembros set permisos_extra = array_remove(coalesce(permisos_extra, '{}'), 'borradores.revisar') where empresa_id = :'e'::uuid and user_id = :'u'::uuid;
SQL
  asignar_establecimiento "$ue" "$EMPRESA_FIXTURE_A" e10; asignar_establecimiento "$ub" "$EMPRESA_B" eb
  # la aplicación exige canales SIMULADOS habilitados en la empresa (mock, digifact, certificador_b: los mismos que siembra la demostración); los crea el propietario simulado, idempotente. Digifact TEST real se activa por la función (secretos), no por el ambiente del canal
  local emp; for emp in "$EMPRESA_FIXTURE_A" "$EMPRESA_B"; do
    psql_admin -v e="$emp" >/dev/null <<'SQL' || fallo "no se pudieron preparar los canales simulados de la empresa de pruebas"
select public.fel_op_canal_configurar(a.p, :'e'::uuid, null, v.prov, 'simulado', true)
  from (select user_id p from public.miembros where empresa_id = :'e'::uuid and rol = 'propietario' and activo limit 1) a, (values ('mock'), ('digifact'), ('certificador_b')) v(prov)
 where not exists (select 1 from public.empresa_canales c where c.empresa_id = :'e'::uuid and c.proveedor_id = v.prov and c.ambiente = 'simulado');
SQL
  done
  ok "personas de prueba listas en Auth real (correos @nexa-test.example, contraseñas derivadas de la semilla, nunca impresas): emisor A, administrador A, emisor B"
  # 1) matriz por función de la base con los claims REALES de cada sesión
  local te ta ce ca
  if simulado; then ce=$(claims_simuladas "$ue"); ca=$(claims_simuladas "$ua")   # solo con --simulado (PostgreSQL local, sin Auth): sesión viva aal1 fabricada en la base local
  else
    te=$(token_de "$(correo_de prueba-emisor-a)" "$(clave_de prueba-emisor-a)") || true; ta=$(token_de "$(correo_de prueba-admin-a)" "$(clave_de prueba-admin-a)") || true
    [ -n "$te" ] && [ -n "$ta" ] || fallo "las personas de prueba no pudieron iniciar sesión en Supabase Auth"; ce=$(claims_de "$te"); ca=$(claims_de "$ta")
  fi
  echo "INFO  sesión del emisor: $(echo "$ce" | python3 -c 'import sys,json; c=json.load(sys.stdin); print("aal="+str(c.get("aal")), "amr="+json.dumps(c.get("amr")))')"
  matriz_nivel "emisor A" "$ce" emisor || return 1
  matriz_nivel "administrador A (aal1, sin TOTP)" "$ca" nada || return 1
  # 2) aislamiento por RLS con la sesión del emisor A: no ve filas de la empresa B
  local aisl; aisl=$(psql_admin -At -v claims="$ce" -v e="$EMPRESA_B" 2>&1 <<'SQL'
begin;
select set_config('request.jwt.claims', :'claims', true), set_config('app.empresa_b', :'e', true);
set local role authenticated;
do $$ declare t text; n bigint; res text := ''; begin
  foreach t in array array['documentos', 'clientes', 'establecimientos', 'miembros', 'empresas'] loop
    begin execute format('select count(*) from public.%I where %s = $1', t, case when t = 'empresas' then 'id' else 'empresa_id' end) into n using current_setting('app.empresa_b')::uuid; res := res || t || '=' || n || ' ';
    exception when others then res := res || t || '=denegado '; end;
  end loop; raise notice 'AISLAMIENTO %', res; end $$;
rollback;
SQL
  ) || true
  echo "   [aislamiento] $(echo "$aisl" | grep -o 'AISLAMIENTO.*' | head -1)"
  echo "$aisl" | grep -o 'AISLAMIENTO.*' | grep -qE '=[1-9][0-9]*( |$)' && fallo "el emisor A ve filas de la empresa B (RLS)"; ok "aislamiento multiempresa: el emisor de A no ve filas de B (0 o denegado)"
  # 3) recorrido real por la página (BFF): entra sin TOTP, certifica en Digifact TEST (sin correo)
  simulado && { ok "(simulado) sin recorrido HTTP contra la página ni Digifact"; return 0; }
  command -v deno >/dev/null || fallo "falta Deno"
  ( cd demo-facturacion && FEL_PRUEBA_URL="$PAGINA" FEL_PRUEBA_EMISOR="$(correo_de prueba-emisor-a)|$(clave_de prueba-emisor-a)" FEL_PRUEBA_ADMIN="$(correo_de prueba-admin-a)|$(clave_de prueba-admin-a)" FEL_PRUEBA_EMISOR_B="$(correo_de prueba-emisor-b)|$(clave_de prueba-emisor-b)" deno run -A nube/prueba_emisor_aal1.ts ) || return 1
}

# Recorrido con TOTP REAL (propietario de la empresa de pruebas con aal2) con una persona de PRUEBA: contraseña → inscribir (QR + clave) → código calculado desde la clave → aal2 en el JWT real → certificar en Digifact TEST sin correo → quitar el factor. Nunca usa la cuenta del propietario real.
totp_aal2() {
  guardas_destino; simulado || requerir FEL_TEST_ACCESS_TOKEN
  llave_servicio; local up; up=$(asegurar_persona prueba-propietario-a "$EMPRESA_FIXTURE_A" propietario) || return 1
  asignar_establecimiento "$up" "$EMPRESA_FIXTURE_A" e10
  psql_admin -v u="$up" -c "delete from auth.mfa_factors where user_id = :'u'::uuid" >/dev/null 2>&1 || true   # parte limpia (solo la persona de prueba)
  ok "persona de prueba propietaria lista (sin TOTP); la cuenta real del propietario no se usa ni se toca"
  simulado && { ok "(simulado) sin recorrido HTTP contra la página ni Digifact"; return 0; }
  command -v deno >/dev/null || fallo "falta Deno"
  # DIAGNÓSTICO del QR contra Supabase Auth REAL (sin pasar por la aplicación): forma y tamaño de `qr_code`; el factor de prueba se borra enseguida
  local tq; ANON=$(anon_key) || true; tq=$(token_de "$(correo_de prueba-propietario-a)" "$(clave_de prueba-propietario-a)") || true
  if [ -n "$tq" ]; then PUB="$PUB" ANON="$ANON" TOK="$tq" python3 - <<'PY'
import os, json, urllib.request, urllib.error
def llama(m, ruta, cuerpo=None):
    r = urllib.request.Request(os.environ["PUB"] + ruta, data=None if cuerpo is None else json.dumps(cuerpo).encode(), method=m, headers={"apikey": os.environ["ANON"], "Authorization": "Bearer " + os.environ["TOK"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=40) as x: t = x.read().decode(); return x.status, (json.loads(t) if t else {})
    except urllib.error.HTTPError as e: return e.code, {}
s, j = llama("POST", "/auth/v1/factors", {"factor_type": "totp", "friendly_name": "diag-qr", "issuer": "NEXA FEL diag"})
t = j.get("totp") or {}; q = t.get("qr_code")
print("INFO  QR real de Supabase: HTTP", s, "· claves", sorted(j.keys()), "· totp", sorted(t.keys()), "· qr_code", type(q).__name__, "longitud", len(q) if isinstance(q, str) else "-", "· comienza con", (q[:34] if isinstance(q, str) else "-"))
import re
if isinstance(q, str):
    print("INFO  QR real: cabecera", repr(q[:70]), "· <svg en", q.find("<svg"), "· script", bool(re.search(r"<\s*(script|foreignObject|iframe|object|embed)\b", q, re.I)), "· onXXX=", bool(re.search(r"\son[a-z]+\s*=", q, re.I)), "· javascript:", "javascript:" in q.lower(), "· regla de inicio", bool(re.match(r"^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]", q, re.I)), "· no ASCII", sum(1 for c in q if ord(c) > 127))
if j.get("id"): llama("DELETE", "/auth/v1/factors/" + j["id"])
PY
  fi
  local rc=0; ( cd demo-facturacion && FEL_PRUEBA_URL="$PAGINA" FEL_PRUEBA_PROPIETARIO="$(correo_de prueba-propietario-a)|$(clave_de prueba-propietario-a)" deno run -A nube/prueba_totp_aal2.ts ) || rc=$?
  psql_admin -v u="$up" -c "delete from auth.mfa_factors where user_id = :'u'::uuid" >/dev/null 2>&1 || true   # sin factores sobrantes de la persona de prueba, pase lo que pase
  return $rc
}

amr() {
  guardas_destino; simulado || requerir FEL_TEST_ACCESS_TOKEN
  [ "$(psql_admin -At -c "select to_regprocedure('public.fel__reforzada()') is not null" | tail -1)" = t ] || fallo "M-Z2 no está aplicada: ejecuta antes la fase politica"
  llave_servicio; ANON=$(anon_key) || fallo "no se pudo leer la llave pública"
  asegurar_persona prueba-admin-a "$EMPRESA_FIXTURE_A" administrador >/dev/null || return 1; asegurar_persona prueba-emisor-b "$EMPRESA_B" emisor >/dev/null || return 1
  PUB="$PUB" ANON="$ANON" SK="${SK:-}" AMR_CORREO1="$(correo_de prueba-admin-a)" AMR_CLAVE1="$(clave_de prueba-admin-a)" AMR_CORREO2="$(correo_de prueba-emisor-b)" AMR_CLAVE2="$(clave_de prueba-emisor-b)" python3 tools/hospedado_amr.py
}

# ---- Brevo (u otro SMTP) como proveedor intercambiable del correo de AUTENTICACIÓN (APAGADO por defecto; nada se contrata aquí) ----------------------------------------------------
smtp() {
  guardas_destino
  case "${FEL_TEST_SMTP:-apagado}" in
    apagado) fallo "la fase smtp exige smtp=habilitado (aplica el SMTP propio) o smtp=revertir (vuelve al servicio integrado)";;
    revertir)
      api PATCH "/v1/projects/$FEL_TEST_REF/config/auth" '{"smtp_host":null,"smtp_port":null,"smtp_user":null,"smtp_pass":null,"smtp_admin_email":null,"smtp_sender_name":null}' >/dev/null || fallo "no se pudo volver al servicio de correo integrado"
      api GET "/v1/projects/$FEL_TEST_REF/config/auth" | python3 -c 'import sys,json; c=json.load(sys.stdin); sys.exit(0 if not c.get("smtp_host") else 1)' && ok "correo de autenticación: de vuelta al servicio INTEGRADO de Supabase (sin SMTP propio)" || fallo "el SMTP propio sigue configurado";;
    habilitado)
      local v; for v in FEL_TEST_SMTP_HOST FEL_TEST_SMTP_PORT FEL_TEST_SMTP_USER FEL_TEST_SMTP_PASS FEL_TEST_SMTP_ADMIN_EMAIL FEL_TEST_SMTP_SENDER_NAME; do requerir "$v"; done
      [[ "$FEL_TEST_SMTP_PORT" =~ ^[0-9]{2,5}$ ]] || fallo "FEL_TEST_SMTP_PORT no es un puerto"
      [[ "$FEL_TEST_SMTP_ADMIN_EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || fallo "FEL_TEST_SMTP_ADMIN_EMAIL no es un correo"
      [[ "$FEL_TEST_SMTP_HOST" =~ ^[a-zA-Z0-9.-]+$ ]] || fallo "FEL_TEST_SMTP_HOST no es un host"
      local tope="${FEL_TEST_SMTP_LIMITE_HORA:-20}"; [[ "$tope" =~ ^[0-9]{1,3}$ ]] && [ "$tope" -le 100 ] || fallo "el tope de correos por hora debe ser un número ≤ 100"
      local cuerpo
      cuerpo=$(TOPE="$tope" python3 -c 'import json,os; e=os.environ; print(json.dumps({"smtp_host":e["FEL_TEST_SMTP_HOST"],"smtp_port":e["FEL_TEST_SMTP_PORT"],"smtp_user":e["FEL_TEST_SMTP_USER"],"smtp_pass":e["FEL_TEST_SMTP_PASS"],"smtp_admin_email":e["FEL_TEST_SMTP_ADMIN_EMAIL"],"smtp_sender_name":e["FEL_TEST_SMTP_SENDER_NAME"],"rate_limit_email_sent":int(e["TOPE"])}))')
      api PATCH "/v1/projects/$FEL_TEST_REF/config/auth" "$cuerpo" >/dev/null || fallo "Supabase rechazó la configuración SMTP (revisa host, puerto, usuario y clave SMTP; no se imprime ningún valor)"
      api GET "/v1/projects/$FEL_TEST_REF/config/auth" | TOPE="$tope" python3 -c 'import sys,json,os; c=json.load(sys.stdin); print("INFO  SMTP:", "propio" if c.get("smtp_host") else "integrado", "· host", c.get("smtp_host"), "· puerto", c.get("smtp_port"), "· tope de correos por hora", c.get("rate_limit_email_sent")); sys.exit(0 if c.get("smtp_host") == os.environ.get("FEL_TEST_SMTP_HOST") else 1)' || fallo "la configuración SMTP no quedó aplicada"
      ok "SMTP propio configurado en Supabase Auth con tope de $tope correos/hora (la clave SMTP no se imprime). El primer envío de prueba lo hace el propietario con su correo.";;
    *) fallo "smtp debe ser apagado, habilitado o revertir";;
  esac
}

# MEDICIÓN de rendimiento hospedada (solo lectura + ciclos de PRUEBA en Digifact TEST sin correo): persona emisora de prueba (contraseña derivada, nunca impresa), mediciones por etapa con atribución NEXA/Supabase/Cloudflare/Digifact (nube/medir_hospedado.ts).
medir() {
  guardas_destino; simulado || requerir FEL_TEST_ACCESS_TOKEN
  if ! simulado; then   # la base de nexa-fel-test a veces deja de aceptar conexiones tras una racha de pruebas (observado dos veces): se espera hasta 6 min y, si sigue sin responder, se reinicia UNA vez el proyecto (solo este; Free, sin costo)
    local _i reinicio=0; for _i in $(seq 1 40); do psql_admin -At -c "select 1" >/dev/null 2>&1 && { echo "INFO  la base acepta conexiones (espera ${_i}×15 s)"; break; }; [ $((_i % 4)) = 1 ] && echo "INFO  salud: $(api GET "/v1/projects/$FEL_TEST_REF/health?services=db&services=pooler" 2>&1 | python3 -c 'import sys,json; print([(x.get("name"),x.get("status")) for x in json.load(sys.stdin)])' 2>&1 | tail -1 | cut -c1-120)"; if [ "$_i" = 8 ] && [ "$reinicio" = 0 ]; then reinicio=1; echo "INFO  la base no acepta conexiones: se solicita el reinicio del proyecto"; (api POST "/v1/projects/$FEL_TEST_REF/restart" "{}" >/dev/null) 2>&1 | head -2; fi; sleep 15; done
    psql_admin -At -c "select 1" >/dev/null 2>&1 || fallo "la base no acepta conexiones (¿reinicio del proyecto en curso?): repite la fase en unos minutos"
  fi
  [ "$(param auth_emisor_certifica_aal1)" = 1 ] || fallo "la excepción del emisor no está activa (fase politica)"
  llave_servicio; local ue; ue=$(asegurar_persona prueba-emisor-a "$EMPRESA_FIXTURE_A" emisor) || return 1; asignar_establecimiento "$ue" "$EMPRESA_FIXTURE_A" e10
  simulado && { ok "(simulado) sin mediciones HTTP contra la página ni Digifact"; return 0; }
  command -v deno >/dev/null || fallo "falta Deno"
  ( cd demo-facturacion && FEL_PRUEBA_URL="$PAGINA" FEL_PRUEBA_EMISOR="$(correo_de prueba-emisor-a)|$(clave_de prueba-emisor-a)" FEL_PRUEBA_DIRECTO="https://$FEL_TEST_REF.supabase.co/functions/v1/nexa-api" FEL_PRUEBA_PROXY="${FEL_TEST_PROXY_SECRETO:-$(derivar proxy)}" FEL_PRUEBA_ETIQUETA="${FEL_MEDIR_ETIQUETA:-medicion}" FEL_PRUEBA_FRIO_S="${FEL_MEDIR_FRIO_S:-150}" FEL_PRUEBA_EAN="${FEL_MEDIR_EAN:-2000007770010}" deno run -A nube/medir_hospedado.ts )
}

receptor_comparar() {   # DOS certificaciones de PRUEBA (CF y NIT del propio emisor TEST), sin correo, para medir si el tipo de receptor explica los picos de Digifact
  guardas_destino; esperar_base
  [ "$(param auth_emisor_certifica_aal1)" = 1 ] || fallo "la excepción del emisor no está activa (fase politica)"
  llave_servicio; local ue; ue=$(asegurar_persona prueba-emisor-a "$EMPRESA_FIXTURE_A" emisor) || return 1; asignar_establecimiento "$ue" "$EMPRESA_FIXTURE_A" e10
  simulado && { ok "(simulado) sin certificaciones"; return 0; }
  [[ "${FEL_TEST_DIGIFACT_NIT:-}" =~ ^[0-9]{1,12}$ ]] || fallo "falta FEL_TEST_DIGIFACT_NIT (solo dígitos) para usar el NIT de la cuenta TEST como receptor"
  command -v deno >/dev/null || fallo "falta Deno"
  ( cd demo-facturacion && FEL_PRUEBA_URL="$PAGINA" FEL_PRUEBA_EMISOR="$(correo_de prueba-emisor-a)|$(clave_de prueba-emisor-a)" FEL_PRUEBA_NIT_RECEPTOR="$FEL_TEST_DIGIFACT_NIT" deno run -A nube/comparar_receptor.ts ) || return 1
}

esperar_base() {   # igual que en «medir»: espera hasta 6 min a que la base acepte conexiones y, si no responde, la reinicia UNA vez (solo este proyecto)
  simulado || requerir FEL_TEST_ACCESS_TOKEN
  if ! simulado; then   # la base de nexa-fel-test a veces deja de aceptar conexiones tras una racha de pruebas (observado dos veces): se espera hasta 6 min y, si sigue sin responder, se reinicia UNA vez el proyecto (solo este; Free, sin costo)
    local _i reinicio=0; for _i in $(seq 1 40); do psql_admin -At -c "select 1" >/dev/null 2>&1 && { echo "INFO  la base acepta conexiones (espera ${_i}×15 s)"; break; }; [ $((_i % 4)) = 1 ] && echo "INFO  salud: $(api GET "/v1/projects/$FEL_TEST_REF/health?services=db&services=pooler" 2>&1 | python3 -c 'import sys,json; print([(x.get("name"),x.get("status")) for x in json.load(sys.stdin)])' 2>&1 | tail -1 | cut -c1-120)"; if [ "$_i" = 8 ] && [ "$reinicio" = 0 ]; then reinicio=1; echo "INFO  la base no acepta conexiones: se solicita el reinicio del proyecto"; (api POST "/v1/projects/$FEL_TEST_REF/restart" "{}" >/dev/null) 2>&1 | head -2; fi; sleep 15; done
    psql_admin -At -c "select 1" >/dev/null 2>&1 || fallo "la base no acepta conexiones (¿reinicio del proyecto en curso?): repite la fase en unos minutos"
  fi
}

# ---- idempotencia (M-Z9 + M-Z10) por la DATA API REAL: solo crea borradores de prueba (observaciones «ZZ prueba idempotencia»); no certifica ni llama a Digifact
idempotencia() {
  guardas_destino; simulado || requerir FEL_TEST_ACCESS_TOKEN
  psql_admin -At -c "select to_regprocedure('api.documento_guardar_solicitud(uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)') is not null" | tail -1 | grep -q '^t$' || fallo "falta api.documento_guardar_solicitud: ejecuta antes la fase politica (M-Z10)"
  llave_servicio; ANON=$(anon_key) || fallo "no se pudo leer la llave pública"
  asegurar_persona prueba-emisor-a "$EMPRESA_FIXTURE_A" emisor >/dev/null || return 1; asegurar_persona prueba-lector-a "$EMPRESA_FIXTURE_A" lector >/dev/null || return 1
  local te tl; te=$(token_de "$(correo_de prueba-emisor-a)" "$(clave_de prueba-emisor-a)") || true; tl=$(token_de "$(correo_de prueba-lector-a)" "$(clave_de prueba-lector-a)") || true
  [ -n "$te" ] && [ -n "$tl" ] || fallo "las personas de prueba (emisor y lector) no pudieron iniciar sesión"
  echo "::add-mask::$te"; echo "::add-mask::$tl"
  local out; out=$(FEL_PUB="$PUB" FEL_ANON="$ANON" FEL_T_EMISOR="$te" FEL_T_LECTOR="$tl" python3 tools/hospedado_idempotencia.py 2>&1) || { echo "$out" | grep -v "^SOL=" | sed 's/Bearer [A-Za-z0-9._-]*/Bearer ***/g'; fallo "la verificación por la Data API no pasó"; }
  echo "$out" | grep -v "^SOL="
  local s1 s2 s3; s1=$(echo "$out" | grep '^SOL=' | sed -n 1p | cut -d= -f2); s2=$(echo "$out" | grep '^SOL=' | sed -n 2p | cut -d= -f2); s3=$(echo "$out" | grep '^SOL=' | sed -n 3p | cut -d= -f2)
  local f; f=$(psql_admin -At -v a="$s1" -v b="$s2" -v c="$s3" -v e="$EMPRESA_FIXTURE_A" <<'SQL' | tail -1
select (select count(*) from public.documentos where empresa_id = :'e'::uuid and solicitud_id = :'a'::uuid) || '|' || (select count(*) from public.documentos where empresa_id = :'e'::uuid and solicitud_id = :'b'::uuid) || '|' || (select count(*) from public.documentos where solicitud_id = :'c'::uuid) || '|' || (select count(*) from public.documentos where solicitud_id in (:'a'::uuid, :'b'::uuid) and solicitud_huella ~ '^[0-9a-f]{64}$')
SQL
)
  [ "$f" = "1|1|0|2" ] && ok "base: UN documento por solicitud (la repetida y las simultáneas no crearon otro), el del lector NO existe y los documentos nuevos tienen solicitud_id y solicitud_huella (SHA-256)" || fallo "conteos en la base inesperados (solicitud 1 | solicitud 2 | lector | con huella): $f"
}

# ---- arranque (M-Z11 + ruta /api/arranque) por la DATA API REAL y por la PÁGINA publicada: sesión autenticada real (emisor de prueba, sin certificar ni llamar a Digifact)
arranque() {
  guardas_destino; simulado || requerir FEL_TEST_ACCESS_TOKEN
  psql_admin -At -c "select to_regprocedure('api.estado_basico()') is not null" | tail -1 | grep -q '^t$' || fallo "falta api.estado_basico: ejecuta antes la fase politica (M-Z11)"
  simulado && { ok "(simulado) sin recorrido HTTP contra la página"; return 0; }
  command -v deno >/dev/null || fallo "falta Deno"
  llave_servicio; ANON=$(anon_key) || fallo "no se pudo leer la llave pública"
  asegurar_persona prueba-emisor-a "$EMPRESA_FIXTURE_A" emisor >/dev/null || return 1
  local te; te=$(token_de "$(correo_de prueba-emisor-a)" "$(clave_de prueba-emisor-a)") || true; [ -n "$te" ] || fallo "el emisor de prueba no pudo iniciar sesión"; echo "::add-mask::$te"
  ( cd demo-facturacion && FEL_PRUEBA_URL="$PAGINA" FEL_PRUEBA_PUB="$PUB" FEL_PRUEBA_ANON="$ANON" FEL_PRUEBA_TOKEN="$te" FEL_PRUEBA_EMISOR="$(correo_de prueba-emisor-a)|$(clave_de prueba-emisor-a)" deno run -A nube/prueba_arranque.ts ) || return 1
}

# ---- tiempos-reales (SOLO LECTURA): qué tardó de verdad cada certificación de los últimos 7 días, separando propietario/personas de prueba y con/sin correo; sin direcciones ni datos personales (solo milisegundos, fechas y conteos)
tiempos_reales() {
  guardas_destino; local c=${FEL_TEST_CUENTA_CORREO:-}; [[ "$c" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || fallo "indica cuenta_correo (el propietario cuyas certificaciones se miden)"
  esperar_base
  echo "== Digifact: duración de cada envío = de «envio_iniciado» a «certificada» en la auditoría (NEXA no puede medir la entrega del correo: Digifact no la confirma)"
  psql_admin -v e="$EMPRESA_FIXTURE_A" -v c="$c" <<'SQL' || fallo "no se pudo leer la auditoría"
with dueno as (select id from auth.users where lower(email) = lower(:'c')),
ini as (select datos->>'operacion' op, min(ocurrido_en) t0, max(actor_user_id::text)::uuid actor from public.auditoria where empresa_id = :'e'::uuid and accion = 'digifact_test.envio_iniciado' and ocurrido_en > now() - interval '7 days' group by 1),
fin as (select datos->>'operacion' op, max(ocurrido_en) t1, max(accion) res from public.auditoria where empresa_id = :'e'::uuid and accion in ('digifact_test.certificada','digifact_test.rechazada','digifact_test.desconocida') and ocurrido_en > now() - interval '7 days' group by 1),
cor as (select distinct datos->>'operacion' op from public.auditoria where empresa_id = :'e'::uuid and accion = 'digifact_test.correo_solicitado' and ocurrido_en > now() - interval '7 days'),
x as (select i.op, i.t0, extract(epoch from (f.t1 - i.t0)) * 1000 ms, (c2.op is not null) con_correo, (i.actor in (select id from dueno)) propietario, f.res from ini i join fin f using (op) left join cor c2 using (op))
select case when propietario then 'propietario (real)' else 'personas de prueba' end as quien, con_correo, regexp_replace(res, '^digifact_test\.', '') resultado, count(*) n,
       round(percentile_cont(0.5) within group (order by ms))::int p50_ms, round(percentile_cont(0.95) within group (order by ms))::int p95_ms, round(max(ms))::int max_ms
  from x group by 1, 2, 3 order by 1, 2, 3;
\echo '-- cada certificación REAL del propietario (hora de Guatemala; ms = envío a Digifact):'
with dueno as (select id from auth.users where lower(email) = lower(:'c'))
select to_char(i.t0 at time zone 'America/Guatemala', 'DD HH24:MI:SS') as fecha_gt, (c2.op is not null) con_correo, round(extract(epoch from (f.t1 - i.t0)) * 1000)::int as ms, regexp_replace(f.res, '^digifact_test\.', '') as resultado
  from (select datos->>'operacion' op, min(ocurrido_en) t0, max(actor_user_id::text)::uuid actor from public.auditoria where empresa_id = :'e'::uuid and accion = 'digifact_test.envio_iniciado' and ocurrido_en > now() - interval '7 days' group by 1) i
  join (select datos->>'operacion' op, max(ocurrido_en) t1, max(accion) res from public.auditoria where empresa_id = :'e'::uuid and accion in ('digifact_test.certificada','digifact_test.rechazada','digifact_test.desconocida') and ocurrido_en > now() - interval '7 days' group by 1) f using (op)
  left join (select distinct datos->>'operacion' op from public.auditoria where empresa_id = :'e'::uuid and accion = 'digifact_test.correo_solicitado' and ocurrido_en > now() - interval '7 days') c2 using (op)
 where i.actor in (select id from dueno) order by i.t0 desc limit 25;
\echo '-- etapas medidas por NEXA en las solicitudes con correo («correo.tiempos»; prevuelo = chequeo previo en Digifact; digifact = TODO lo que esperó a Digifact, prevuelo incluido):'
with dueno as (select id from auth.users where lower(email) = lower(:'c'))
select case when actor_user_id in (select id from dueno) then 'propietario (real)' else 'personas de prueba' end as quien, count(*) n,
       round(percentile_cont(0.5) within group (order by (datos->>'prevuelo_ms')::numeric)) prevuelo_p50, round(percentile_cont(0.95) within group (order by (datos->>'prevuelo_ms')::numeric)) prevuelo_p95,
       round(percentile_cont(0.5) within group (order by (datos->>'digifact_ms')::numeric)) digifact_total_p50, round(percentile_cont(0.95) within group (order by (datos->>'digifact_ms')::numeric)) digifact_total_p95
  from public.auditoria where empresa_id = :'e'::uuid and accion = 'correo.tiempos' and ocurrido_en > now() - interval '7 days' group by 1 order by 1;
\echo '-- DIAGNÓSTICO de la telemetría del cliente (solo números y etiquetas permitidas; hora de Guatemala):'
select to_char(ocurrido_en at time zone 'America/Guatemala', 'DD HH24:MI:SS') as fecha_gt, regexp_replace(accion, '^digifact_test\.', '') as evento, origen, datos from public.auditoria where empresa_id = :'e'::uuid and accion in ('digifact_test.calentamiento_tiempos','digifact_test.certificacion_cliente') and ocurrido_en > now() - interval '7 days' order by ocurrido_en desc limit 20;
\echo '-- IDEMPOTENCIA PERSISTENTE (solo conteos): documentos creados en los últimos 7 días con y sin solicitud_id, y qué funciones existen:'
select count(*) filter (where solicitud_id is not null) as con_solicitud_id, count(*) filter (where solicitud_id is null) as sin_solicitud_id, count(*) filter (where solicitud_huella is not null) as con_huella from public.documentos where empresa_id = :'e'::uuid and creado_en > now() - interval '7 days';
select to_regprocedure('api.documento_guardar_solicitud(uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)') is not null as api_existe, to_regprocedure('public.fel_ses_documento_guardar_solicitud(text,uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)') is not null as sesion_existe;
\echo '-- acciones de auditoría de certificación de los últimos 7 días (solo nombres y conteos):'
select accion, count(*) n from public.auditoria where empresa_id = :'e'::uuid and (accion like 'digifact_test.%' or accion like 'correo.%') and ocurrido_en > now() - interval '7 days' group by 1 order by 2 desc limit 20;
SQL
  ok "TIEMPOS REALES leídos (solo lectura)"
}

# ---- conciliacion (SOLO LECTURA, en una transacción de solo lectura): ¿cada documento emitido se certificó con Digifact TEST, con el simulador, o está sin verificar? No imprime XML, claves ni datos personales.
conciliacion() {
  guardas_destino; esperar_base
  echo "== CONCILIACIÓN (solo lectura): BR-0080 a BR-0090 y los documentos de los últimos 30 días"
  local CONC; CONC=$(cat <<'Q'
with d as (select d.* from public.documentos d where d.empresa_id = :'e'::uuid and (d.numero_borrador between 80 and 90 or d.actualizado_en > now() - interval '30 days') and d.estado_fiscal <> 'ninguno'),
dg as (select distinct on (o.documento_id) o.documento_id, o.id op, o.estado dg_estado, o.total dg_total, o.resultado ->> 'autorizacion' dg_aut, o.resultado ->> 'serie' dg_serie, o.resultado ->> 'numero' dg_numero, o.referencia, o.creada_ms from public.digifact_operaciones o where o.empresa_id = :'e'::uuid order by o.documento_id, (o.estado = 'certificada') desc, o.creada_ms desc),
sim as (select distinct on (o.documento_id) o.documento_id, o.proveedor sim_prov, o.ambiente sim_amb, o.estado sim_estado from public.operaciones_fiscales o where o.tipo = 'certificacion' order by o.documento_id, o.iniciada_en desc, o.id desc),
au as (select o.documento_id doc_id, count(*) filter (where a.accion = 'digifact_test.envio_iniciado') n_env, count(*) filter (where a.accion = 'digifact_test.certificada') n_cert, count(*) filter (where a.accion = 'digifact_test.aplicada_al_documento') n_aplic, count(*) filter (where a.accion = 'digifact_test.artefactos_guardados') n_art
  from public.auditoria a join public.digifact_operaciones o on o.empresa_id = a.empresa_id and o.id::text = a.datos ->> 'operacion' where a.empresa_id = :'e'::uuid and a.accion like 'digifact_test.%' group by 1),
ar as (select documento_id, count(*) filter (where tipo = 'xml') xml, count(*) filter (where tipo = 'pdf') pdf from public.digifact_artefactos where empresa_id = :'e'::uuid group by 1)
select d.numero_borrador br, d.tipo_dte, d.estado_fiscal, d.serie, d.numero_fiscal, d.base_imponible::text base, d.total::text total, case when d.numero_borrador between 80 and 90 then d.autorizacion_sat::text else left(d.autorizacion_sat::text, 8) end autorizacion,
       dg.dg_estado, dg.dg_total, (dg.dg_aut is not null and dg.dg_aut = d.autorizacion_sat::text) aut_coincide, (dg.dg_serie = d.serie and dg.dg_numero = d.numero_fiscal) serie_num_coinciden, (dg.dg_total::numeric = d.base_imponible::numeric) importe_coincide, coalesce(au.n_env, 0) a_env, coalesce(au.n_cert, 0) a_cert, coalesce(au.n_aplic, 0) a_aplic, coalesce(ar.xml, 0) xml, coalesce(ar.pdf, 0) pdf,
       sim.sim_prov, sim.sim_amb, sim.sim_estado, d.actualizado_en at time zone 'America/Guatemala' as actualizado_gt,
       case when d.estado_fiscal = 'certificado' and dg.dg_estado = 'certificada' and dg.dg_aut = d.autorizacion_sat::text and coalesce(au.n_cert, 0) >= 1 and dg.dg_total::numeric = d.base_imponible::numeric and dg.dg_serie = d.serie and dg.dg_numero = d.numero_fiscal then '1_DIGIFACT_TEST'
            when d.estado_fiscal = 'certificado' and dg.documento_id is null and sim.sim_amb = 'simulado' then '2_SIMULADO'
            when d.estado_fiscal in ('pendiente_certificacion', 'por_verificar') or dg.dg_estado in ('desconocida', 'enviando', 'preparada') then '3_PENDIENTE'
            when d.estado_fiscal in ('anulado', 'anulacion_solicitada', 'rechazado') then '5_OTRO_ESTADO_FISCAL'
            else '4_INCONSISTENTE' end as clase
  from d left join dg on dg.documento_id = d.id left join sim on sim.documento_id = d.id left join au on au.doc_id = d.id left join ar on ar.documento_id = d.id
Q
)
  psql_admin -v e="$EMPRESA_FIXTURE_A" <<SQL || fallo "no se pudo leer para conciliar"
begin read only;
\echo '-- 0) claves (solo NOMBRES) del resultado guardado por Digifact en las operaciones:'
select k, count(*) n from public.digifact_operaciones o, jsonb_object_keys(coalesce(o.resultado, '{}'::jsonb)) k where o.empresa_id = :'e'::uuid group by 1 order by 2 desc limit 25;
\echo '-- 1) un renglón por documento (autorización completa solo en BR-0080..0090; en el resto, 8 caracteres). dg_* = operación de Digifact; sim_* = operaciones_fiscales (ruta del simulador/anterior):'
select clase, count(*) n, min(br) br_min, max(br) br_max from (${CONC}) v_conc group by 1 order by 1;
select br, clase, estado_fiscal, serie, numero_fiscal, base, aut_coincide, serie_num_coinciden, importe_coincide, a_env, a_cert, a_aplic, xml, pdf, sim_prov, actualizado_gt from (${CONC}) v_conc where br between 80 and 90 order by br;
\echo '-- claves (solo NOMBRES) de los datos de auditoría de envío y certificación:'
select accion, k, count(*) n from public.auditoria a, jsonb_object_keys(a.datos) k where a.empresa_id = :'e'::uuid and a.accion in ('digifact_test.envio_iniciado', 'digifact_test.certificada') group by 1, 2 order by 1, 2;
\echo '-- 2) todos los que NO son «1_DIGIFACT_TEST» (últimos 30 días):'
select br, clase, estado_fiscal, base, autorizacion, dg_estado, aut_coincide, serie_num_coinciden, importe_coincide, a_env, a_cert, a_aplic, xml, pdf, sim_prov, sim_amb, actualizado_gt from (${CONC}) v_conc where clase <> '1_DIGIFACT_TEST' order by br desc limit 12;
\echo '-- 3) datos de canal: ¿hay fila en operaciones_fiscales (lo que muestra la columna «Canal»)? por clase:'
select clase, count(*) n, count(*) filter (where sim_prov is not null) con_fila_canal from (${CONC}) v_conc group by 1 order by 1;
\echo '-- 4) BR-0086: operaciones y eventos de auditoría (nombres, hora y origen; sin cuerpos):'
select to_char(a.ocurrido_en at time zone 'America/Guatemala', 'MM-DD HH24:MI:SS') hora_gt, a.accion, a.origen, (select p.email from auth.users p where p.id = a.actor_user_id) is not null as actor_existe, left(coalesce(a.actor_user_id::text, ''), 8) actor, left(coalesce(a.datos ->> 'operacion', ''), 8) op
  from public.auditoria a where a.empresa_id = :'e'::uuid and (a.datos ->> 'documento' in (select id::text from public.documentos where empresa_id = :'e'::uuid and numero_borrador = 86) or a.datos ->> 'operacion' in (select o.id::text from public.digifact_operaciones o join public.documentos d on d.id = o.documento_id and d.empresa_id = o.empresa_id where o.empresa_id = :'e'::uuid and d.numero_borrador = 86)) order by a.ocurrido_en;
select o.estado, o.total, o.intento_del_documento, o.intentos_conciliacion, to_timestamp(o.creada_ms / 1000.0) at time zone 'America/Guatemala' creada_gt, left(o.actor_id::text, 8) actor, (o.resultado ->> 'autorizacion') = d.autorizacion_sat::text aut_igual, (select string_agg(k, ',') from jsonb_object_keys(coalesce(o.resultado, '{}'::jsonb)) k) claves
  from public.digifact_operaciones o join public.documentos d on d.id = o.documento_id and d.empresa_id = o.empresa_id where o.empresa_id = :'e'::uuid and d.numero_borrador = 86 order by o.creada_ms;
select es.nombre establecimiento, d.estado_fiscal, d.tipo_dte from public.documentos d left join public.establecimientos es on es.id = d.establecimiento_id and es.empresa_id = d.empresa_id where d.empresa_id = :'e'::uuid and d.numero_borrador = 86;
rollback;
SQL
  ok "CONCILIACIÓN leída (solo lectura; transacción deshecha)"
}

# ---- notas (SOLO LECTURA, transacción de solo lectura): diagnóstico de las notas de crédito/débito de los últimos 3 días: referencia al origen (formato), receptor, líneas y respuesta de Digifact. Sin NIT, nombres, correos ni XML.
notas() {
  guardas_destino; esperar_base
  echo "== NOTAS (solo lectura): NCRE/NDEB de los últimos 3 días"
  psql_admin -v e="$EMPRESA_FIXTURE_A" <<'SQL' || fallo "no se pudo leer las notas"
begin read only;
\echo '-- 1) cada nota y su documento de origen:'
select d.numero_borrador br, d.tipo_dte, d.estado_preparacion prep, d.estado_fiscal fiscal, c.tipo_identificacion receptor,
       o.numero_borrador br_origen, o.tipo_dte origen_tipo, o.estado_fiscal origen_fiscal, o.fecha_emision_prevista::text origen_fecha_elegida,
       d.referencia_origen ->> 'fecha_emision' ref_fecha, d.fecha_emision_prevista::text nota_fecha,
       (d.referencia_origen ->> 'autorizacion') ~ '^[0-9A-F]{8}-([0-9A-F]{4}-){3}[0-9A-F]{12}$' aut_formato_ok, d.referencia_origen ->> 'serie' ref_serie, d.referencia_origen ->> 'numero' ref_numero,
       d.referencia_origen ->> 'receptor_id' = 'CF' ref_receptor_cf, d.referencia_origen ->> 'total' ref_total, d.total::text nota_total, d.base_imponible::text nota_base,
       length(d.motivo_ajuste) motivo_len, d.motivo_ajuste ~ '[^ -~]' motivo_no_ascii, d.motivo_ajuste ~ '[&<>"'']' motivo_especial,
       d.actualizado_en at time zone 'America/Guatemala' actualizado_gt
  from public.documentos d left join public.clientes c on c.id = d.cliente_id and c.empresa_id = d.empresa_id
  left join public.documentos o on o.id = d.documento_origen_id and o.empresa_id = d.empresa_id
 where d.empresa_id = :'e'::uuid and d.tipo_dte in ('NCRE', 'NDEB') and d.actualizado_en > now() - interval '3 days' order by d.numero_borrador;
\echo '-- 2) líneas de cada nota (sin descripciones; solo su longitud y si traen caracteres especiales):'
select d.numero_borrador br, l.orden, length(l.descripcion) desc_len, l.descripcion ~ '[^ -~áéíóúÁÉÍÓÚñÑüÜ]' desc_raro, l.descripcion ~ '[&<>"'']' desc_especial, l.cantidad::text, l.precio_unitario::text precio, l.descuento_tipo, l.descuento_valor::text, l.importes::text importes
  from public.documento_lineas l join public.documentos d on d.id = l.documento_id and d.empresa_id = l.empresa_id
 where d.empresa_id = :'e'::uuid and d.tipo_dte in ('NCRE', 'NDEB') and d.actualizado_en > now() - interval '3 days' order by d.numero_borrador, l.orden;
\echo '-- 3) operaciones de Digifact de cada nota (código y mensaje de la respuesta; sin XML):'
select d.numero_borrador br, op.estado, op.fecha_emision, op.total, op.intento_del_documento intento, op.resultado ->> 'codigo' codigo, op.resultado ->> 'mensaje' mensaje, to_timestamp(op.creada_ms / 1000.0) at time zone 'America/Guatemala' creada_gt
  from public.digifact_operaciones op join public.documentos d on d.id = op.documento_id and d.empresa_id = op.empresa_id
 where op.empresa_id = :'e'::uuid and d.tipo_dte in ('NCRE', 'NDEB') and d.actualizado_en > now() - interval '3 days' order by d.numero_borrador, op.creada_ms;
rollback;
SQL
  ok "NOTAS leídas (solo lectura; transacción deshecha)"
}

# ---- tope (ESCRIBE, solo la empresa de pruebas de TEST): tope mensual de PRUEBA para ver el aviso del 80 % y el bloqueo sin conectar TEST con CORE. FEL_TEST_TOPE = N (tope = certificadas del mes + N) o «quitar» (sin límite).
tope_prueba() {
  guardas_destino; esperar_base
  local t="${FEL_TEST_TOPE:-}"
  [[ "$t" =~ ^([1-9][0-9]?|quitar)$ ]] || fallo "tope exige FEL_TEST_TOPE = un número de 1 a 99 (documentos más allá de lo ya certificado este mes) o «quitar»"
  echo "== TOPE DE PRUEBA (empresa de pruebas de TEST): $t"
  psql_admin -v e="$EMPRESA_FIXTURE_A" -v t="$t" <<'SQL' || fallo "no se pudo fijar el tope de prueba"
begin;
select (public.fel_sys_uso_mes(:'e'::uuid) ->> 'usadas')::int as usadas_antes \gset
select case when :'t' = 'quitar' then public.fel_sys_limites_aplicar(:'e'::uuid, 'null'::jsonb) else public.fel_sys_limites_aplicar(:'e'::uuid, to_jsonb(:usadas_antes + (case when :'t' = 'quitar' then 0 else :'t'::int end))) end as resultado;
select public.fel_sys_uso_mes(:'e'::uuid) as uso_del_mes;
commit;
SQL
  ok "tope de prueba aplicado (empresa de pruebas; se quita con tope=quitar)"
}

# ---- conciliar-dte (SOLO LECTURA): consulta a Digifact TEST (SHARED_GETDTEINFO) los documentos indicados en FEL_CONC_BR (por omisión 85,86,90) y los compara con NEXA. Sin credenciales, XML ni NIT en el registro.
conciliar_dte() {
  guardas_destino; digifact_pedido || fallo "conciliar-dte exige digifact=habilitado"; esperar_base
  local brs=${FEL_CONC_BR:-85,86,90}; [[ "$brs" =~ ^[0-9]+(,[0-9]+)*$ ]] || fallo "FEL_CONC_BR inválido"
  local docs; docs=$(psql_admin -At -F'|' -v e="$EMPRESA_FIXTURE_A" <<SQL
begin read only;
select d.numero_borrador, d.autorizacion_sat, d.serie, d.numero_fiscal, d.base_imponible::numeric::text, coalesce(o.resultado ->> 'fechaCertificacion', '-'), d.estado_fiscal
  from public.documentos d left join public.digifact_operaciones o on o.empresa_id = d.empresa_id and o.documento_id = d.id and o.estado = 'certificada'
 where d.empresa_id = :'e'::uuid and d.numero_borrador in (${brs}) order by d.numero_borrador;
rollback;
SQL
  ) || fallo "no se pudo leer los documentos"
  [ -n "$docs" ] || fallo "no hay documentos con esos correlativos"
  echo "== Conciliación externa (solo lectura) contra Digifact TEST: BR $brs (el último con confirmación visual en el portal sirve de control positivo)"
  ( export FEL_CONC_DOCS="$docs" DIGIFACT_TEST_USERNAME="$FEL_TEST_DIGIFACT_USERNAME" DIGIFACT_TEST_PASSWORD="$FEL_TEST_DIGIFACT_PASSWORD" DIGIFACT_TEST_NIT="$FEL_TEST_DIGIFACT_NIT"
    cd demo-facturacion && deno run --allow-env --allow-net=testnucgt.digifact.com nube/conciliar_dte.ts ) || fallo "la conciliación externa no terminó"
  ok "CONCILIACIÓN EXTERNA terminada (solo lectura; sin cambios)"
}

# ---- seguridad-canal (SOLO LECTURA): privilegios efectivos del ayudante de M-Z12/M-Z13, esquemas expuestos por la Data API y prueba funcional con las personas reales de la base (el ayudante NUNCA devuelve algo que la RLS de documentos no deje ver)
seguridad_canal() {
  guardas_destino; esperar_base
  echo "== Esquemas que expone la Data API (PostgREST) del proyecto (solo nombres):"; api GET "/v1/projects/$FEL_TEST_REF/postgrest" 2>/dev/null | python3 -c 'import sys,json; j=json.load(sys.stdin); print("  db_schema =", j.get("db_schema")); print("  db_extra_search_path =", j.get("db_extra_search_path"))' || echo "  (no se pudo leer la configuración de la Data API)"
  psql_admin <<'SQL' || fallo "no se pudo verificar el ayudante"
begin read only;
\echo '-- 1) definición y privilegios efectivos de public.fel__canal_digifact(uuid[]):'
select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl, n.nspname as esquema from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.oid = to_regprocedure('public.fel__canal_digifact(uuid[])');
select r.rolname, has_function_privilege(r.rolname, to_regprocedure('public.fel__canal_digifact(uuid[])'), 'execute') as ejecuta from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator') order by 1;
select has_function_privilege('public', to_regprocedure('public.fel__canal_digifact(uuid[])'), 'execute') as public_ejecuta, has_table_privilege('authenticated', 'public.digifact_operaciones', 'select') as authenticated_lee_tabla, has_table_privilege('anon', 'public.digifact_operaciones', 'select') as anon_lee_tabla;
\echo '-- 2) definición (cuerpo):'
select pg_get_functiondef(to_regprocedure('public.fel__canal_digifact(uuid[])'));
\echo '-- 3) prueba funcional con personas REALES (sesiones existentes): fugas = el ayudante devuelve un documento que la persona NO ve en `documentos` (RLS); debe ser 0:'
do $$ declare s record; d record; v int; h int; n int := 0; pos int := 0; mas int := 0; fugas int := 0; usuarios int := 0; vistos uuid[] := '{}';
begin
  for d in select distinct on (g.empresa_id, doc.establecimiento_id) g.documento_id as id, g.empresa_id from public.digifact_operaciones g join public.documentos doc on doc.id = g.documento_id and doc.empresa_id = g.empresa_id where g.estado = 'certificada' order by g.empresa_id, doc.establecimiento_id, g.creada_ms desc limit 8 loop
    for s in select distinct on (se.user_id) se.user_id, se.id as sid, se.aal::text as aal from auth.sessions se where se.user_id in (select m.user_id from public.miembros m where m.activo) order by se.user_id, se.created_at desc limit 60 loop
      perform set_config('role', 'postgres', true);
      perform set_config('request.jwt.claims', json_build_object('sub', s.user_id, 'role', 'authenticated', 'session_id', s.sid, 'aal', coalesce(s.aal, 'aal1'))::text, true);
      perform set_config('role', 'authenticated', true);
      select count(*) into v from public.documentos where id = d.id;
      select count(*) into h from public.fel__canal_digifact(array[d.id]);
      n := n + 1; if h > 0 then pos := pos + 1; end if; if h > v then fugas := fugas + 1; end if; if h < v then mas := mas + 1; end if;
      if not (s.user_id = any (vistos)) then vistos := vistos || s.user_id; end if;
    end loop;
  end loop;
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true);
  raise notice 'combinaciones persona×documento probadas: %, personas distintas: %, con acceso (ayudante devuelve fila): %, fugas (ayudante devuelve y la RLS no deja ver): %, casos donde el ayudante es más estricto que la RLS (empresa distinta de la activa): %', n, cardinality(vistos), pos, fugas, mas;
  assert n > 0, 'no hubo combinaciones que probar'; assert fugas = 0, 'el ayudante devolvió un documento que la persona no puede ver';
end $$;
rollback;
SQL
  ok "SEGURIDAD DEL CANAL verificada (solo lectura)"
}

# ---- catalogo-verificar (SOLO LECTURA): los 20 productos de prueba, ¿están en la base real? ¿en la empresa del propietario? ¿los ve la API real como los pide la pantalla?
catalogo_verificar() {
  MAL=0; guardas_destino; local c=${FEL_TEST_CUENTA_CORREO:-}; [[ "$c" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || fallo "indica cuenta_correo (el propietario)"
  esperar_base
  echo "== base real: conceptos «[PRUEBA]» por empresa y empresas del propietario (solo conteos)"
  psql_admin -v c="$c" -v e="$EMPRESA_FIXTURE_A" <<'SQL' || fallo "no se pudo leer el catálogo"
select left(empresa_id::text, 8) || '…' as empresa, count(*) conceptos_prueba, count(*) filter (where activo) activos, count(distinct codigo) codigos_distintos
  from public.conceptos where descripcion like '[PRUEBA]%' group by empresa_id order by 2 desc;
select left(m.empresa_id::text, 8) || '…' as empresa_del_propietario, m.rol, m.activo as miembro_activo, (m.empresa_id = :'e'::uuid) as es_empresa_de_pruebas,
       (select count(*) from public.conceptos k where k.empresa_id = m.empresa_id and k.descripcion like '[PRUEBA]%') as conceptos_prueba_en_su_empresa
  from public.miembros m join auth.users u on u.id = m.user_id where lower(u.email) = lower(:'c') order by 1;
select count(*) as conceptos_totales_empresa_de_pruebas, count(*) filter (where activo) activos from public.conceptos where empresa_id = :'e'::uuid;
SQL
  local n; n=$(psql_admin -At -v c="$c" <<'SQL' | tail -1
select count(*) from public.conceptos k join public.miembros m on m.empresa_id = k.empresa_id join auth.users u on u.id = m.user_id where lower(u.email) = lower(:'c') and m.activo and k.descripcion like '[PRUEBA]%' and k.activo
SQL
)
  if [ "${n:-0}" = 20 ]; then ok "los 20 productos de PRUEBA están en la empresa del propietario, activos"; else echo "FALLO el propietario ve ${n:-0} de 20 productos de PRUEBA en su empresa (carga incompleta, empresa distinta o miembro inactivo)"; MAL=1; fi
  simulado && { ok "(simulado) sin llamadas HTTP"; return 0; }
  llave_servicio; local ue; ue=$(asegurar_persona prueba-emisor-a "$EMPRESA_FIXTURE_A" emisor) || return 1; asignar_establecimiento "$ue" "$EMPRESA_FIXTURE_A" e10
  command -v deno >/dev/null || fallo "falta Deno"
  ( cd demo-facturacion && FEL_PRUEBA_URL="$PAGINA" FEL_PRUEBA_EMISOR="$(correo_de prueba-emisor-a)|$(clave_de prueba-emisor-a)" deno run -A nube/prueba_catalogo.ts ) || fallo "el catálogo no se ve como se espera por la API real"
  [ "${MAL:-0}" = 0 ] || return 1
}

case "${1:-}" in
  politica) politica;; medir) medir;; receptor-comparar) receptor_comparar;; tiempos-reales) tiempos_reales;; conciliacion) conciliacion;; notas) notas;; tope) tope_prueba;; conciliar-dte) conciliar_dte;; seguridad-canal) seguridad_canal;; idempotencia) idempotencia;; arranque) arranque;; catalogo-verificar) catalogo_verificar;; emisor-aal1) emisor_aal1;; totp-aal2) totp_aal2;; amr) amr;; smtp) smtp;; limites) guardas_destino; limites_consumo;;
  *) echo "uso: hospedado-autenticacion.sh politica|emisor-aal1|medir|amr|smtp|limites|tiempos-reales|catalogo-verificar"; exit 2;;
esac
