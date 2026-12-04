#!/usr/bin/env bash
# NEXA POS · pruebas de la pantalla nexa/pos.html: (1) modo real contra un PostgreSQL efímero con CORE + P00–P02 (RLS y funciones reales, mediante un puente local);
# (2) modo demostración en PC y celular. Nunca toca producción. Uso: bash pruebas/pos/test_pos_interfaz.sh [carpeta-capturas]
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/posui-$$; PORT=$((59550 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database p"
export PGOPTIONS="-c client_min_messages=warning"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d p -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones; do Q -f $M/$f.sql >/dev/null; done
for h in P00_catalogo_inventario P01_ventas_credito P02_avisos; do Q -f pos/migraciones/$h.sql >/dev/null; done
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','dueno@t.co'),('00000000-0000-0000-0000-0000000000b2','caja@t.co'),('00000000-0000-0000-0000-0000000000b3','bodega@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
MP=$(tr -d '\n' < pos/manifiesto.json)
Q -c "begin; select t.como('plat@t.co','aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null
Q >/dev/null <<'SQL'
do $$ declare e1 uuid; inv uuid; c text; td bigint; cat bigint; prv bigint; a bigint; b bigint; g bigint; begin
  perform t.como('plat@t.co','aal2'); e1 := api.pla_empresa_crear('Tienda Uno','Uno SA','1000001-1','dueno@t.co');
  reset role; select id into inv from core.invitaciones where email='dueno@t.co'; perform t.como('dueno@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('plat@t.co','aal2'); perform api.pla_modulo_activar_manual(e1,'pos');
  perform t.como('dueno@t.co'); perform api.miembro_roles_asignar(e1,'00000000-0000-0000-0000-0000000000b1','[{"modulo":"core","codigo":"propietario"},{"modulo":"pos","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e1,'caja@t.co','[{"modulo":"pos","codigo":"cajero"}]'::jsonb); perform api.invitacion_crear(e1,'bodega@t.co','[{"modulo":"pos","codigo":"bodega"}]'::jsonb);
  foreach c in array array['caja@t.co','bodega@t.co'] loop reset role; select id into inv from core.invitaciones where email=c; perform t.como(c); perform api.invitacion_aceptar(inv); end loop;
  perform t.como('dueno@t.co'); select id into td from pos.tiendas where empresa_id = e1;
  insert into pos.categorias (empresa_id, nombre) values (e1,'Abarrotes') returning id into cat; insert into pos.proveedores (empresa_id, nombre, dias_entrega) values (e1,'Distribuidora La Fe',3) returning id into prv;
  insert into pos.productos (empresa_id, codigo, nombre, unidad, categoria_id, proveedor_id, costo, precio) values (e1,'750100001','Arroz 1 lb','libra',cat,prv,4.90,6.50) returning id into a;
  insert into pos.productos (empresa_id, codigo, nombre, categoria_id, proveedor_id, costo, precio) values (e1,'750100004','Aceite 750 ml',cat,prv,15.80,19.50) returning id into b;
  insert into pos.productos (empresa_id, codigo, nombre, categoria_id, costo, precio, minimo_manual, maximo_manual) values (e1,'750200002','Gaseosa 2.5 L',cat,13.50,18,10,40) returning id into g;
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, referencia) values (e1,td,a,'inicial',50,4.9,'Conteo'),(e1,td,b,'inicial',12,15.8,'Conteo'),(e1,td,g,'inicial',12,13.5,'Conteo');
  insert into pos.clientes (empresa_id, nit, nombre, telefono, limite_credito, plazo_dias) values (e1,'4589632-1','Tienda Doña Marta','55551234',150,30);
end $$;
SQL
PSQL="$PGBIN/psql" PGPORT=$PORT PGDB=p node pruebas/pos/interfaz/pos_real_y_demo.cjs "${1:-}"
