#!/usr/bin/env bash
# NEXA CORE C24 · crear empresa desde la app + grupos de empresas del mismo dueño: solo el maestro, app activa al crear, grupos, auditoría, idempotencia y reversión. Nunca toca producción.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/c24-$$; PORT=$((59750 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f restaurante/migraciones/R00_base.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "no carga R00"; }
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -At -f supabase/auto/core_creador_empresas.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga C23"; }
C24=supabase/auto/core_grupos_empresas.sql
Q -At -f $C24 > $D/o.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga C24"; }
grep -q '"funciones": 3' $D/o.txt && grep -q '"grupos_rls": true' $D/o.txt && grep -q '"grupos_authenticated": false' $D/o.txt && grep -q '"anon_ejecuta": false' $D/o.txt && grep -q '"authenticated_ejecuta": true' $D/o.txt \
  && ok "C24 carga: 3 funciones definer con search_path, core.grupos con RLS y sin permisos, sin anon" || { cat $D/o.txt; fallo "resumen C24"; }
Q -At -f $C24 >/dev/null 2>$D/err.txt && ok "C24 es idempotente" || { head -3 $D/err.txt; fallo "idempotencia"; }
U="('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','mesero@t.co')"
Q -c "insert into auth.users (id, email) values $U; insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < restaurante/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no registra el manifiesto"; }
cat > $D/t.sql <<'SQL'
\set ON_ERROR_STOP 1
do $$ declare e1 uuid; e2 uuid; e3 uuid; e4 uuid; g uuid; inv uuid; r jsonb; l jsonb; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Los Fratelli','Fratelli SA','1000001-1','dueno@t.co'); perform api.pla_modulo_activar_manual(e1,'restaurante');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co' and empresa_id=e1; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  -- quién puede
  perform t.ok(t.falla('select api.creador_empresa_nueva(''restaurante'',''Pirata'')', 'CORE_PLATAFORMA_REQUERIDA'), 'el dueño de un restaurante NO puede crear empresas desde la app');
  perform t.ok(t.falla(format('select api.creador_grupo_guardar(null,''Mío'',array[%L]::uuid[])', e1), 'CORE_PLATAFORMA_REQUERIDA'), 'ni unir empresas');
  reset role; set local role anon; perform t.ok(t.falla('select api.creador_empresa_nueva(''restaurante'',''Pirata'')', 'permission denied'), 'sin sesión (anon) no se puede ejecutar');
  reset role; set local role authenticated; perform t.ok(t.falla('select count(*) from core.grupos', 'permission denied'), 'la tabla de grupos no se puede leer directo'); reset role;
  -- crear desde la app
  perform t.como('plat@t.co','aal2');
  r := api.creador_empresa_nueva('restaurante', '  Fratelli Zona 10 ', ' 2000002-2 ', null, null, 'Grupo Fratelli'); e2 := (r->>'id')::uuid;
  perform t.ok(r->>'vigente' = 'true' and r->>'rol' = 'restaurante.administrador' and r->>'nombre' = 'Fratelli Zona 10' and r->>'nit' = '2000002-2', 'crea la empresa con Restaurantes ACTIVO y el creador como Administrador: ' || r::text);
  g := (r->>'grupo_id')::uuid; perform t.ok(g is not null, 'y crea el grupo «Grupo Fratelli» en el mismo paso');
  perform t.ok(res.puede(e2, 'carta.editar') or res.puede(e2, 'caja.cobrar'), 'ya puede trabajar en la nueva (RLS normal del módulo)');
  r := api.creador_empresa_nueva('restaurante', 'Fratelli Antigua', 'cf', null, g, null); e3 := (r->>'id')::uuid;
  perform t.ok((r->>'grupo_id')::uuid = g and r->'nit' = 'null'::jsonb, 'otra en el mismo grupo; NIT «CF» queda vacío');
  perform t.ok(t.falla('select api.creador_empresa_nueva(''restaurante'',''Copia'',''2000002-2'')', 'CORE_NIT_DUPLICADO: ese NIT ya es de Fratelli Zona 10'), 'NIT repetido: rechazado y dice de quién es');
  perform t.ok(t.falla('select api.creador_empresa_nueva(''restaurante'',''X'')', 'CORE_NOMBRE_INVALIDO') and t.falla('select api.creador_empresa_nueva(''restaurante'',''Bien'',''12/34'')', 'CORE_NIT_INVALIDO'), 'nombre muy corto o NIT con símbolos: rechazado');
  perform t.ok(t.falla('select api.creador_empresa_nueva(''core'',''Algo'')', 'CORE_MODULO_INEXISTENTE') and t.falla('select api.creador_empresa_nueva(''restaurante'',''Algo'',null,null,''00000000-0000-0000-0000-000000000009'')', 'CORE_GRUPO_INEXISTENTE'), 'módulo o grupo inválido: rechazado');
  l := api.creador_empresas('restaurante');
  perform t.ok(jsonb_array_length(l) = 3 and (select count(*) from jsonb_array_elements(l) x where x->>'grupo' = 'Grupo Fratelli') = 2, 'el listado trae las 3 y el nombre del grupo en las 2 unidas');
  perform t.ok((select (x->>'mio')::boolean from jsonb_array_elements(l) x where x->>'id' = e2::text), 'la nueva aparece como «Tu acceso»');
  -- unir / separar
  r := api.creador_grupo_guardar(g, 'Fratelli', array[e1, e2, e3]);
  perform t.ok((r->>'empresas')::int = 3, 'unir Los Fratelli al grupo y renombrarlo (resultado ' || r::text || ')');
  reset role; perform t.ok((select nombre from core.grupos where id = g) = 'Fratelli' and (select count(*) from core.empresas where grupo_id = g) = 3, 'el grupo queda con 3 empresas y nombre nuevo');
  perform t.ok((select count(*) from core.auditoria where accion = 'empresa_grupo_cambiado' and empresa_id = e1) = 1 and (select count(*) from core.auditoria where accion = 'empresa_creada' and empresa_id = e2 and origen = 'plataforma') = 1, 'cada cambio queda en la bitácora de su empresa');
  perform t.como('plat@t.co','aal2');
  r := api.creador_grupo_guardar(g, null, array[e1, e2]); reset role;
  perform t.ok((select grupo_id from core.empresas where id = e3) is null and (select count(*) from core.empresas where grupo_id = g) = 2, 'quitar una empresa del grupo la deja «sin grupo»');
  perform t.ok((select nombre_comercial from core.empresas where id = e3) = 'Fratelli Antigua' and exists (select 1 from core.empresa_modulos where empresa_id = e3 and modulo = 'restaurante' and estado = 'activo'), 'la empresa que sale sigue igual (datos y app intactos)');
  perform t.como('plat@t.co','aal2');
  perform t.ok(t.falla(format('select api.creador_grupo_guardar(null,''Solo'',array[%L]::uuid[])', e1), 'CORE_GRUPO_MINIMO'), 'un grupo nuevo necesita al menos 2 empresas');
  r := api.creador_grupo_guardar(g, null, '{}'::uuid[]); reset role;
  perform t.ok(r->'grupo_id' = 'null'::jsonb and not exists (select 1 from core.grupos where id = g) and (select count(*) from core.empresas where id in (e1, e2, e3)) = 3, 'deshacer el grupo lo borra; las 3 empresas siguen');
  perform t.como('plat@t.co','aal2'); r := api.creador_grupo_guardar(null, 'Grupo Sur', array[e2, e3]);
  perform t.ok((r->>'empresas')::int = 2, 'unir 2 empresas en un grupo nuevo');
  -- dueño en varias empresas: solo ve las suyas (mi_contexto), nada de las otras
  perform t.como('dueno@t.co'); l := api.mi_contexto();
  perform t.ok(jsonb_array_length(l->'empresas') = 1, 'el dueño de Los Fratelli no ve las otras empresas del grupo hasta que se le da acceso');
end $$;
SQL
Q -f $D/t.sql > $D/raw.txt 2>&1 || true; grep -oE "(OK|FALLO) .*" $D/raw.txt | sed 's/ *$//' | tee $D/r.txt
grep -q '^FALLO' $D/r.txt && { grep -iE "error|exception" $D/raw.txt | head -5; fallo "hay comprobaciones fallidas"; }
[ "$(grep -c '^OK' $D/r.txt)" -ge 21 ] || { grep -iE "error" $D/raw.txt | head -5; fallo "faltan comprobaciones"; }
Q -At -f $M/reversion_C24.sql > $D/rv.txt && grep -q '"quedan": 0' $D/rv.txt && grep -q '"creador_empresas_c23": true' $D/rv.txt && ok "reversión C24: quita las 2 funciones y devuelve creador_empresas a C23 ($(tr -d '\n' < $D/rv.txt | cut -c1-90))" || { cat $D/rv.txt; fallo "reversión"; }
Q -At -c "select count(*) from core.grupos" | grep -qx 1 && ok "tras la reversión los grupos guardados se conservan" || fallo "datos tras reversión"
Q -At -f $C24 >/dev/null && ok "C24 se vuelve a aplicar después de la reversión"
echo "TODO OK"
