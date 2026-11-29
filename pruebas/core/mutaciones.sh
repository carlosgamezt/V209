#!/usr/bin/env bash
# Pruebas de MUTACIÓN de CORE: se rompe a propósito una garantía de seguridad en una copia de las migraciones y la suite DEBE fallar. Si una mutación sobrevive, las pruebas no protegen esa garantía.
set -uo pipefail
cd "$(dirname "$0")/../.."
SRC=core/supabase/migraciones; fallos=0; total=0
mut() { # nombre archivo patrón_python reemplazo_python
  total=$((total+1))
  local T=/tmp/core-mut-$$-$1; rm -rf $T; mkdir -p $T; cp $SRC/*.sql $T/
  python3 - "$T/$2" "$3" "$4" <<'PY' || { echo "FALLO la mutación «$1» no se pudo aplicar"; fallos=$((fallos+1)); return; }
import sys; p, a, b = sys.argv[1:4]; s = open(p).read()
assert a in s, 'patrón no encontrado'; open(p, 'w').write(s.replace(a, b, 1))
PY
  if MIGDIR=$T pruebas/core/test_core.sh >/tmp/mut_out_$$.txt 2>&1; then echo "FALLO sobrevivió la mutación: $1"; fallos=$((fallos+1));
  elif grep -qE "FALLO pruebas (de comportamiento de CORE|de módulos|del pase|de Operaciones)" /tmp/mut_out_$$.txt && ! grep -q "FALLO no carga" /tmp/mut_out_$$.txt; then echo "OK    mutación detectada por las pruebas de comportamiento: $1";
  else echo "FALLO la mutación «$1» rompió la carga, no una garantía (revisar)"; fallos=$((fallos+1)); fi
  rm -rf $T
}
mutd() { # mutación del manejador de la pasarela: la prueba unitaria DEBE fallar
  total=$((total+1)); local T=/tmp/core-mutd-$$-$1; rm -rf $T; mkdir -p $T/supabase/functions $T/core/sdk $T/pruebas/core
  cp -r supabase/functions/core-modulos $T/supabase/functions/; cp core/sdk/*.ts $T/core/sdk/; cp pruebas/core/gateway_test.ts $T/pruebas/core/
  python3 - "$T/supabase/functions/core-modulos/handler.ts" "$2" "$3" <<'PY' || { echo "FALLO la mutación «$1» no se pudo aplicar"; fallos=$((fallos+1)); return; }
import sys; p, a, b = sys.argv[1:4]; s = open(p).read()
assert a in s, 'patrón no encontrado'; open(p, 'w').write(s.replace(a, b, 1))
PY
  if (cd $T && deno run -A pruebas/core/gateway_test.ts >/tmp/mutd_out_$$.txt 2>&1); then echo "FALLO sobrevivió la mutación de la pasarela: $1"; fallos=$((fallos+1)); else echo "OK    mutación detectada por las pruebas de la pasarela: $1"; fi
  rm -rf $T
}
mut membresia_suspendida C05_funciones_internas.sql "where m.empresa_id = p_empresa and m.user_id = p_user and m.estado = 'activa' and e.estado = 'activa'" "where m.empresa_id = p_empresa and m.user_id = p_user and e.estado = 'activa'"
mut permiso_ignorado C05_funciones_internas.sql "if not (p_codigo = any (core.permisos_de(p_empresa, c.o_user, p_modulo))) then" "if false then"
mut sesion_no_viva C05_funciones_internas.sql "if not found then raise exception 'CORE_SESION_NO_VIVA' using errcode = '28000'; end if;" ""
mut anon_ejecuta C12_integracion_exclusiones.sql "revoke all on all tables in schema core from public, anon, authenticated;" "grant execute on function api.mi_contexto() to anon; revoke all on all tables in schema core from public, anon, authenticated;"
mut auditoria_modificable C04_eventos_aprovisionamiento_auditoria.sql "create trigger auditoria_sin_cambios before update or delete on core.auditoria for each row execute function core.auditoria_inmutable();" ""
mut eventos_de_otras_empresas C06_api.sql "and exists (select 1 from core.empresa_modulos em where em.empresa_id = ev.empresa_id and em.modulo = p_modulo)))" "))"
mut modulo_sin_verificar C06_api.sql "(claims ->> 'modulo') is distinct from p_modulo or " ""
mut mfa_plataforma C05_funciones_internas.sql "and not c.o_aal2 then raise exception 'CORE_MFA_REQUERIDA'" "and false then raise exception 'CORE_MFA_REQUERIDA'"
mut ultimo_propietario C06_api.sql "if p_estado = 'suspendida' and core.es_propietario(p_empresa, p_user) and core.otros_propietarios(p_empresa, p_user) = 0 then" "if false then"
mut invitacion_ajena C06_api.sql "if mail is distinct from inv.email then" "if false then"
mut plan_no_incluye C06_api.sql "if p_origen = 'plan' and not exists (select 1 from core.suscripciones s" "if false and not exists (select 1 from core.suscripciones s"
mut pase_reutilizable C09_pase_de_modulo.sql "if p.estado in ('canjeado', 'reutilizado') then" "if false then"
mut pase_de_otro_modulo C09_pase_de_modulo.sql "if p.modulo <> p_modulo then" "if false then"
mut pase_sin_verificador C09_pase_de_modulo.sql "if core.hash_hex(coalesce(p_verificador, '')) <> p.desafio then" "if false then"
mut pase_sin_sesion C09_pase_de_modulo.sql "if not core.sesion_viva_de(p.sesion_id, p.user_id) then update core.pases" "if false then update core.pases"
mut pase_sin_acceso C09_pase_de_modulo.sql "if coalesce(array_length(perms, 1), 0) = 0 then raise exception 'CORE_SIN_ACCESO_AL_MODULO'" "if false then raise exception 'CORE_SIN_ACCESO_AL_MODULO'"
mut pase_sin_limite C09_pase_de_modulo.sql ">= core.param('pase_max_por_minuto')::int then" ">= 1000000 then"
mut nonce_repetible C09_pase_de_modulo.sql "return n = 1;" "return true;"
mut rls_sin_sesion C08_acceso_local_rls.sql "select case when not core_rls.sesion_viva() then '{}'::uuid[]" "select case when false then '{}'::uuid[]"
mut emision_real_libre C06_api.sql "if protegida then u := core.exigir_plataforma(true);" "if false then u := core.exigir_plataforma(true);"
mut ensayo_escribe C12_integracion_exclusiones.sql "if not p_aplicar then return rs; end if;" ""
mut exclusion_ignorada C12_integracion_exclusiones.sql "if core.operaciones_excluido(r.rol, r.user_id) then exc := exc + 1; continue; end if;" ""
mutd gw_sin_limite "if (estado.fallos.length >= MAX_FALLOS) return" "if (false) return"
mutd gw_sin_cache_negativa "if ((estado.desconocidas.get(clk) ?? 0) > ahora) {" "if (false) {"
mutd gw_sin_firma "if (!clave || !(await firmaValida(clave, firma, await cadenaAFirmar(modulo, kid, ts, nonce, e.cuerpo)))) return RECHAZO;" "if (!clave) return RECHAZO;"
mutd gw_sin_nonce "if (!(await tx.nonceUsar(kid, nonce, tsN))) return RECHAZO;" ""
mutd gw_sin_fecha "if (Math.abs(ahoraMs() / 1000 - tsN) > VENTANA_SEGUNDOS) return RECHAZO;" ""
mutd gw_firma_sin_cuerpo "await cadenaAFirmar(modulo, kid, ts, nonce, e.cuerpo)" "await cadenaAFirmar(modulo, kid, ts, nonce, '')"
mutd gw_lista_abierta "const def = ACCIONES[accion];" "const def = ACCIONES[accion] ?? { fn: accion, args: () => [] };"
mutd gw_detalle_error "catch { return { status: 500, json: { error: \"error_interno\" } }; }" "catch (err) { return { status: 500, json: { error: String(err) } }; }"
[ $fallos = 0 ] && echo "MUTACIONES OK ($total de $total detectadas)" || { echo "MUTACIONES CON FALLOS: $fallos"; exit 1; }
