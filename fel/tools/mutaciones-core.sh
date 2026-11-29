#!/usr/bin/env bash
# MUTACIONES de la integración con NEXA CORE (v2): introduce a propósito un defecto en el código o en la propuesta SQL y comprueba que la prueba que lo debe cazar FALLA. Cada defecto se restaura siempre (copia de seguridad + trap).
# Todo local: PGlite y Deno; no toca ningún proyecto de Supabase. Uso: bash tools/mutaciones-core.sh [filtro]    (el filtro es un fragmento del identificador, p. ej. «M3» o «T2»)
set -uo pipefail
cd "$(dirname "$0")/../demo-facturacion"
SQL=../docs/multiempresa/propuesta/M-CORE_integracion_core.sql; MOD=src/core_modulo.ts; APR=src/core_aprovisionar.ts
T1="tests/core_modulo_test.ts"; T2="tests/core_aprovisionar_test.ts"
TMP=$(mktemp -d /tmp/fel-mut-XXXXXX); cp "$SQL" "$TMP/sql"; cp "$MOD" "$TMP/mod"; cp "$APR" "$TMP/apr"
restaurar() { cp "$TMP/sql" "$SQL"; cp "$TMP/mod" "$MOD"; cp "$TMP/apr" "$APR"; }
trap 'restaurar; rm -rf "$TMP"' EXIT
FILTRO=${1:-}; detectadas=0; total=0; escapadas=()
# mutar <id> <descripción> <archivo> <texto exacto> <reemplazo> <pruebas...>
mutar() {
  local id=$1 desc=$2 archivo=$3 viejo=$4 nuevo=$5; shift 5
  [ -n "$FILTRO" ] && [[ "$id" != *"$FILTRO"* ]] && return 0
  total=$((total + 1)); restaurar
  OLD="$viejo" NEW="$nuevo" ARCH="$archivo" python3 - <<'EOF' || { echo "ERROR  $id: el texto a mutar no existe (la mutación quedó obsoleta)"; escapadas+=("$id (obsoleta)"); return 0; }
import os, sys
p = os.environ["ARCH"]; s = open(p, encoding="utf-8").read(); v = os.environ["OLD"]
if s.count(v) != 1: sys.exit(1)
open(p, "w", encoding="utf-8").write(s.replace(v, os.environ["NEW"], 1))
EOF
  if deno test -A --fail-fast "$@" > "$TMP/salida" 2>&1; then echo "ESCAPÓ     $id · $desc"; escapadas+=("$id"); else
    detectadas=$((detectadas + 1)); echo "DETECTADA  $id · $desc  ←  $(grep -E 'FAILED|error: ' "$TMP/salida" | head -1 | sed -E 's/\x1b\[[0-9;]*m//g' | cut -c1-120)"; fi
  restaurar
}
# ---------------- SQL (propuesta M-CORE): cada mutación debe romper una prueba de la base vista a través de FEL
mutar M1 "fel__sesion_viva ya no exige el arrendamiento vigente (la sesión de CORE no muere sola)" "$SQL" "and c.estado = 'activa' and c.vence_en > now()
                        and exists (select 1 from public.core_vinculos v2" "and c.estado = 'activa'
                        and exists (select 1 from public.core_vinculos v2" $T1
mutar M2 "fel__sesion_viva acepta cualquier sesión de Auth de una cuenta de CORE (sin concesión confirmada)" "$SQL" "or exists (select 1 from public.fel_core_sesiones c
                      where c.auth_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and c.fel_user_id = auth.uid()" "or true or exists (select 1 from public.fel_core_sesiones c
                      where c.auth_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and c.fel_user_id = auth.uid()" $T1
mutar M3 "la base deja de limitar los permisos a su lista permitida (gobierno por mapeo manipulado)" "$SQL" "where c.codigo = any (coalesce(p_permisos, '{}')) and c.codigo = any (public.fel__core_permisos_permitidos())" "where c.codigo = any (coalesce(p_permisos, '{}'))" $T1
mutar M4 "confirmar no borra la contraseña efímera (queda una contraseña en reposo)" "$SQL" "  update auth.users set encrypted_password = '' where id = v_s.fel_user_id;
  update public.fel_core_sesiones set estado = 'activa'" "  update public.fel_core_sesiones set estado = 'activa'" $T1
mutar M5 "el servidor puede prolongar la sesión sin techo (sin confirmación de sistema)" "$SQL" "v_vence := least(now() + make_interval(secs => v_lease), v_s.sistema_hasta);" "v_vence := now() + make_interval(secs => v_lease);" $T1
mutar M6 "una renovación con permisos distintos no cierra la sesión (se amplía en silencio)" "$SQL" "if coalesce(array_length(v_nuevos, 1), 0) = 0 or v_nuevos is distinct from v_s.permisos then" "if coalesce(array_length(v_nuevos, 1), 0) = 0 then" $T1
mutar M7 "abrir ya no exige la cuenta sintética de CORE (podría ponerle contraseña a una cuenta real)" "$SQL" "if v_correo is distinct from 'core-' || substr(replace(v_v.fel_user_id::text, '-', ''), 1, 12) || '@fel.invalid' then raise exception 'FEL_NO_AUTORIZADO: la cuenta vinculada no es una cuenta de CORE'; end if;" "" $T1
mutar M8 "vincular acepta una persona de FEL ya existente (puerta de CORE a una cuenta con contraseña)" "$SQL" "if v_correo is distinct from 'core-' || substr(replace(p_fel_user::text, '-', ''), 1, 12) || '@fel.invalid' then raise exception 'FEL_NO_AUTORIZADO: la cuenta de FEL no es una cuenta sintética de CORE'; end if;" "" $T1
mutar M9 "aprobar un vínculo ya no exige aal2 (dar acceso sin verificación en dos pasos)" "$SQL" "if p_decision in ('aprobar', 'reactivar') then perform public.fel__exigir_aal2(); end if;" "" $T1
mutar M10 "el apagado no cierra las sesiones abiertas" "$SQL" "  for r in select ref from public.fel_core_sesiones where estado <> 'cerrada' order by creada_en loop perform public.fel__core_cerrar(r.ref, 'apagado'); n := n + 1; end loop;
  begin delete from auth.sessions where user_id in" "  begin delete from auth.sessions where user_id in (select fel_user_id from public.core_vinculos where false); get diagnostics v_au = row_count; exception when others then v_au := -1; end;
  begin delete from auth.sessions where user_id in" $T1
mutar M11 "cerrar la última sesión no desactiva la membresía" "$SQL" "if v_quedan = 0 then update public.miembros set activo = false where empresa_id = v_emp and user_id = v_s.fel_user_id and activo; end if;" "" $T1
mutar M12 "la autovinculación del primer administrador deja de ser atómica (acepta una segunda persona)" "$SQL" "if p_solo_primero and exists (select 1 from public.core_vinculos where core_empresa_id = p_core_empresa) then raise exception 'FEL_NO_AUTORIZADO: la empresa ya tiene personas vinculadas'; end if;" "" $T1 $T2
# ---------------- TypeScript (servidor de usuarios y trabajador)
mutar T1 "el mapeo concede usuarios.gestionar por «documentos.ver» (escalada por mapeo)" "$MOD" '"documentos.ver": ["empresa.ver",' '"documentos.ver": ["usuarios.gestionar", "empresa.ver",' $T1
mutar T2 "la guardia deja de verificar la concesión con CORE (la revocación no corta)" "$MOD" "async function guardia(req: Request, url: URL): Promise<Response | null> {
    const sid = await sidDe(req); if (!sid) return null;" "async function guardia(req: Request, url: URL): Promise<Response | null> {
    return null; const sid = await sidDe(req); if (!sid) return null;" $T1
mutar T3 "el pase no exige la cabecera de la aplicación (anti-CSRF)" "$MOD" 'if (req.headers.get("x-demo") !== "1") return json({ codigo: "no_autorizado", mensaje: "Falta la cabecera de la aplicación" }, 403);' "" $T1
mutar T4 "el pase acepta cualquier origen" "$MOD" 'if (new URL(origen).host.toLowerCase() !== hostDe(req)) return json({ codigo: "no_autorizado", mensaje: "Petición no permitida." }, 403);' "" $T1
mutar T5 "una respuesta ok:false de CORE se trata como acceso concedido" "$MOD" 'if (c?.ok !== true) return await rechazar(' 'if (false) return await rechazar(' $T1
mutar T6 "si Auth falla, la apertura NO se anula (queda la contraseña efímera)" "$MOD" 'if (!g.ok) { await anular();' 'if (!g.ok) {' $T1
mutar T7 "las rutas sensibles no fuerzan la verificación inmediata" "$MOD" "export const ANTIGUEDAD_SENSIBLE_MS = 5000;" "export const ANTIGUEDAD_SENSIBLE_MS = 1000000000;" $T1
mutar T8 "el trabajador autovincula siempre (sin configuración expresa)" "$APR" "p_autovincular: o.autovincular === true" "p_autovincular: true" $T1
mutar T9 "fail-open: si CORE no responde 200 se da por buena la concesión" "$MOD" "if (r.status !== 200) { aviso(\`core: la pasarela respondió \${r.status} al verificar la concesión\`); return \"no_disponible\"; }" "if (r.status !== 200) { return \"ok\"; }" $T1
mutar T10 "el servidor entrega permisos al renovar sin pasar por la traducción cerrada" "$MOD" 'p_permisos: traducirPermisos(r.json.permisos), p_lease_s: leaseS })' 'p_permisos: r.json.permisos, p_lease_s: leaseS })' $T1
echo; echo "MUTACIONES: $detectadas de $total detectadas"; [ ${#escapadas[@]} -eq 0 ] || { echo "ESCAPARON: ${escapadas[*]}"; exit 1; }
