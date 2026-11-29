#!/usr/bin/env python3
"""Garantías estáticas de la publicación privada (se ejecutan en el CI): ninguna ejecución automática puede publicar y los secretos de la demostración no se filtran a otros trabajos."""
import glob, os, re, sys, yaml
R = ".github/workflows/publicar-nube.yml"; DF = ".github/workflows/digifact-test.yml"; MG = ".github/workflows/migraciones-nube.yml"; fallos = []
def mal(m): fallos.append(m); print("FALLO", m)
def ok(m): print("OK   ", m)
def verificar_flujo(ruta, etiqueta, palabra, entrada, push_de_registro=False, pasos_con_secretos=1):
    """Las MISMAS garantías para todo flujo que recibe secretos DEMO_: solo manual, un trabajo, entorno protegido, rama fija, secretos aislados en un solo paso y confirmación explícita."""
    w = yaml.safe_load(open(ruta, encoding="utf-8").read()); disparo = w.get(True, w.get("on"))   # PyYAML lee «on» como True
    jobs = w["jobs"]
    if not push_de_registro:
        if set(disparo) == {"workflow_dispatch"}: ok(f"[{etiqueta}] solo se activa a mano (workflow_dispatch): sin push, pull_request, schedule, workflow_run ni repository_dispatch")
        else: mal(f"[{etiqueta}] disparadores no permitidos: {sorted(set(disparo) - {'workflow_dispatch'})}")
    else:
        # un «push» limitado a ESTE archivo solo sirve para registrar el flujo; el trabajo debe omitirse si el evento no es manual (así ese camino jamás recibe secretos ni pide aprobación)
        j0 = next(iter(jobs.values()))
        if set(disparo) == {"workflow_dispatch", "push"} and disparo["push"].get("paths") == [ruta] and not disparo["push"].get("branches") and "github.event_name == 'workflow_dispatch'" in str(j0.get("if", "")): ok(f"[{etiqueta}] solo se ejecuta a mano; el único «push» permitido es sobre este archivo y el trabajo se omite si el evento no es manual (solo registra el flujo)")
        else: mal(f"[{etiqueta}] disparadores no permitidos o el trabajo no se omite fuera del lanzamiento manual: {sorted(set(disparo))}")
    if len(jobs) == 1: ok(f"[{etiqueta}] un único trabajo")
    else: mal(f"[{etiqueta}] debe haber un único trabajo")
    j = next(iter(jobs.values()))
    if j.get("environment") == "demo-privada": ok(f"[{etiqueta}] el trabajo usa el entorno protegido «demo-privada» (aprobación obligatoria)")
    else: mal(f"[{etiqueta}] el trabajo debe usar environment: demo-privada")
    if "refs/heads/fel-proveedores-diseno" in str(j.get("if", "")): ok(f"[{etiqueta}] solo corre desde la rama fel-proveedores-diseno")
    else: mal(f"[{etiqueta}] falta la restricción de rama")
    texto = open(ruta, encoding="utf-8").read()
    nombres = re.findall(r"secrets\.([A-Za-z0-9_]+)", texto)
    if nombres and all(n.startswith("DEMO_") for n in nombres): ok(f"[{etiqueta}] los {len(set(nombres))} secretos usados tienen prefijo DEMO_ (no se mezclan con los del proyecto principal)")
    else: mal(f"[{etiqueta}] secretos sin prefijo DEMO_: {[n for n in nombres if not n.startswith('DEMO_')]}")
    # los secretos solo en el paso final (no en acciones de terceros ni a nivel de trabajo)
    if "secrets." in str(j.get("env", "")): mal(f"[{etiqueta}] hay secretos a nivel de trabajo")
    con_secretos = [s.get("name") or s.get("uses") for s in j["steps"] if "secrets." in str(s.get("env", "")) or "secrets." in str(s.get("with", ""))]
    if len(con_secretos) == pasos_con_secretos and all("uses" not in next(s for s in j["steps"] if (s.get("name") or s.get("uses")) == c) for c in con_secretos): ok(f"[{etiqueta}] los secretos se inyectan solo en {pasos_con_secretos} paso(s) propio(s) (run), nunca en acciones de terceros")
    else: mal(f"[{etiqueta}] secretos en pasos no permitidos: {con_secretos}")
    if palabra in texto and entrada in texto: ok(f"[{etiqueta}] la operación crítica exige escribir {palabra}")
    else: mal(f"[{etiqueta}] falta la confirmación explícita")
    return texto
verificar_flujo(R, "publicar-nube", "PUBLICAR", "inputs.confirmar")
txt_df = verificar_flujo(DF, "digifact-test", "CERTIFICAR-TEST", "inputs.confirmar", push_de_registro=True)
if "testnucgt.digifact.com" in txt_df and "nucgt.digifact.com/gt.com.apinuc" not in txt_df and "--allow-net=testnucgt.digifact.com" in txt_df: ok("[digifact-test] solo puede salir a testnucgt.digifact.com (producción de Digifact no está permitida)")
else: mal("[digifact-test] debe limitar la red a testnucgt.digifact.com")
if "Digifact" in txt_df and "echo ${{ secrets" not in txt_df and "::add-mask" not in txt_df: ok("[digifact-test] ningún paso imprime secretos")
else: mal("[digifact-test] un paso podría imprimir secretos")
# ---- consulta privada de NIT (sin datos personales en el registro): el paso que los imprimía se retiró y el nuevo exige confirmación explícita
import yaml as _y2
_wf = _y2.safe_load(open(DF, encoding="utf-8")); _op = _wf[True]["workflow_dispatch"]["inputs"]["paso"]["options"]
if "consultar-nit" not in _op and "consultar-nit-privado" in _op and "credenciales-presentes" in _op: ok("[digifact-test] «consultar-nit» (imprimía NIT y nombre) se retiró; existen «credenciales-presentes» y «consultar-nit-privado»")
else: mal("[digifact-test] debe retirarse «consultar-nit» y existir «consultar-nit-privado» y «credenciales-presentes»")
if "inputs.paso == 'consultar-nit-privado' && inputs.confirmar != 'CONSULTAR-NIT-TEST'" in txt_df: ok("[digifact-test] «consultar-nit-privado» exige escribir CONSULTAR-NIT-TEST")
else: mal("[digifact-test] «consultar-nit-privado» debe exigir CONSULTAR-NIT-TEST")
if "consultar-cui-privado" in _op and "inputs.paso == 'consultar-cui-privado' && inputs.confirmar != 'CONSULTAR-CUI-TEST'" in txt_df: ok("[digifact-test] «consultar-cui-privado» exige escribir CONSULTAR-CUI-TEST")
else: mal("[digifact-test] «consultar-cui-privado» debe existir y exigir CONSULTAR-CUI-TEST")
if "anular-test" in _op and "inputs.paso == 'anular-test' && inputs.confirmar != 'ANULAR-TEST'" in txt_df and "DIGIFACT_MOTIVO" in txt_df: ok("[digifact-test] «anular-test» exige escribir ANULAR-TEST (más autorización y motivo) y no recibe más secretos que los demás pasos")
else: mal("[digifact-test] «anular-test» debe existir y exigir ANULAR-TEST")
_inp = _wf[True]["workflow_dispatch"]["inputs"]
if not any("cui" in k.lower() for k in _inp if k != "paso") and "DEMO_DIGIFACT_CUI_PRUEBA" in txt_df and "inputs.paso == 'consultar-cui-privado'" in txt_df: ok("[digifact-test] el CUI de prueba viene de un secreto del entorno (nunca una entrada de la ejecución) y solo se carga en los pasos que lo necesitan")
else: mal("[digifact-test] el CUI de prueba debe venir solo del secreto DEMO_DIGIFACT_CUI_PRUEBA")
_cnp = open("fel/proveedores/src/consulta_nit_privada.ts", encoding="utf-8").read()
if "console." not in _cnp and "hacia producción" not in _cnp and 'ambiente: "test"' in _cnp and "esquemaAutorizacion: \"raw\"" in _cnp: ok("[consulta_nit_privada] ambiente fijo TEST, un solo esquema (sin segundo intento) y el módulo no imprime nada")
else: mal("[consulta_nit_privada] debe fijar TEST, un solo esquema y no imprimir")
RB = ".github/workflows/respaldo-nube.yml"; DN = ".github/workflows/fel-demo-navegador.yml"; PERMITIDOS = {R, DF, MG, RB, DN}   # RB: respaldo (solo lectura; guardianes propios más abajo); DN: vista previa de la demostración en el navegador (guardianes propios más abajo)
for f in glob.glob(".github/workflows/*.yml"):
    if f not in PERMITIDOS and re.search(r"secrets\.DEMO_", open(f, encoding="utf-8").read()): mal(f"{f} usa secretos DEMO_")
else: ok("ningún otro flujo de trabajo usa los secretos DEMO_")
for f in glob.glob(".github/workflows/*.yml"):
    if f not in PERMITIDOS and "demo-privada" in open(f, encoding="utf-8").read(): mal(f"{f} usa el entorno demo-privada")
sh = open("fel/tools/publicar-nube.sh", encoding="utf-8").read(); pp = open("fel/tools/pages-proyecto.sh", encoding="utf-8").read()
if "nexa|nexacorp" in sh and "nexa|nexacorp" in pp and "nexa-fel-demo" in pp: ok("el proyecto de Pages solo puede ser nexa-fel-demo; nexa y nexacorp están vetados")
else: mal("faltan los vetos a nexa/nexacorp en los scripts de publicación")
if "pages project create" in pp and "2>&1 || " not in pp and "/dev/null 2>&1 ||" not in pp: ok("la creación del proyecto de Pages no oculta errores")
else: mal("la creación de Pages oculta errores")
if "PROHIBIDO: FEL_DEMO_PROYECTO_REF no es" in sh and "$REF_ESPERADA" in sh: ok("publicar-nube.sh rechaza cualquier referencia distinta de la fijada")
else: mal("publicar-nube.sh no valida la referencia fijada")
if "comprobar_cli" in sh and "--no-verify-jwt" in sh: ok("se comprueba la compatibilidad de la CLI antes de actuar")
else: mal("falta la comprobación de la CLI")
sb = open("fel/tools/supabase-hospedado.sh", encoding="utf-8").read(); d = open("fel/tools/destinos-demo.sh", encoding="utf-8").read()
if 'REF_ESPERADA="sbmchmknfercbtziwrge"' in d and 'PAGES_ESPERADO="nexa-fel-demo"' in d: ok("destinos únicos en tools/destinos-demo.sh")
else: mal("destinos no fijados en destinos-demo.sh")
hospedadas = [l for l in sb.splitlines() if re.search(r"supabase (db push|secrets set|functions deploy)", l)]
def _bien(l):
    if "--project-ref" in l: return False
    if "db push" in l:
        if '--remote="$URL_SESION"' not in l: return False
        return ("--dry-run" in l and "--yes" not in l) or ("--yes" in l and "--dry-run" not in l)
    return '--remote="$REF"' in l and "--yes" in l
if len(hospedadas) == 5 and all(_bien(l) for l in hospedadas) and sum("--dry-run" in l for l in hospedadas) == 1: ok("las 5 órdenes hospedadas llevan destino explícito: db push por --remote=\"$URL_SESION\" (la de conexión solo con --dry-run, sin --yes; la de migraciones con --yes), y secrets/functions con --remote=<ref> y --yes; sin --project-ref obsoleto")
else: mal(f"órdenes hospedadas sin destino explícito: {hospedadas}")
if "destinos-demo.sh" in sh and "destinos-demo.sh" in sb and 'REF" = "$REF_ESPERADA"' in sb: ok("ambos scripts usan los destinos únicos y rechazan otra referencia")
else: mal("los scripts no validan contra destinos-demo.sh")
if r"pooler\.supabase\.com" in sb and "postgres\\.${REF}" in sb and "(6543|5432)" in sb and ":5432/postgres" in sb: ok("la URL de base de datos se valida contra el pooler compartido de nexa-demo y se deriva al puerto 5432 (Session Pooler, IPv4)")
else: mal("falta la validación/derivación del Session Pooler")
dg = sb[sb.index("  diagnostico)"):sb.index("  estado)")]
if "-c 'select 1'" in dg and "psql" in dg and dg.count("psql ") >= 1 and not re.search(r"insert|update|delete|drop|create|alter|--yes", dg, re.I): ok("el diagnóstico de contraseña solo hace «select 1» (lectura) y no usa --yes")
else: mal("el diagnóstico de contraseña debe ser solo lectura")
dg_sin_mascara = "\n".join(l for l in dg.splitlines() if "::add-mask::" not in l)   # «::add-mask::» OCULTA el valor en el registro de GitHub; no lo imprime
if not re.search(r'echo[^\n|]*\$\{?(CLAVE_URL|CLAVE_DB|CLAVE_BD)\b', dg_sin_mascara): ok("el diagnóstico de contraseña nunca imprime las contraseñas (solo SI/NO)")
else: mal("el diagnóstico imprime una contraseña")
es = sb[sb.index("  estado)"):sb.index("  migraciones)")]
if "default_transaction_read_only=on" in es and not re.search(r"insert |update |delete |drop |create |alter |truncate |grant |revoke |copy |--yes", es, re.I): ok("el reconocimiento del estado de la base es solo lectura de metadatos (sesión con default_transaction_read_only=on, solo SELECT)")
else: mal("el reconocimiento del estado de la base debe ser solo lectura")
es_sin_mascara = "\n".join(l for l in es.splitlines() if "::add-mask::" not in l)
if not re.search(r'echo[^\n|]*\$\{?(CLAVE_URL|CLAVE_BD)\b', es_sin_mascara): ok("el reconocimiento del estado nunca imprime la contraseña")
else: mal("el reconocimiento del estado imprime la contraseña")

# ---------------------------------------------------------------- flujo «solo migraciones» (por etapas): no puede desplegar nada más
txt_mg = verificar_flujo(MG, "migraciones-nube", "APLICAR-MIGRACIONES", "inputs.confirmar", push_de_registro=True, pasos_con_secretos=4)
PERMITIDOS_MG = {"DEMO_SUPABASE_PROYECTO_REF", "DEMO_SUPABASE_ACCESS_TOKEN", "DEMO_SUPABASE_DB_PASSWORD", "DEMO_BD_URL", "DEMO_SUPABASE_ANON_KEY"}
usados_mg = set(re.findall(r"secrets\.([A-Za-z0-9_]+)", txt_mg))
if usados_mg and usados_mg <= PERMITIDOS_MG: ok(f"[migraciones-nube] solo recibe {len(usados_mg)} secretos de base de datos; ninguno de la función, Cloudflare, el intermediario ni las claves de la demostración")
else: mal(f"[migraciones-nube] secretos no permitidos: {sorted(usados_mg - PERMITIDOS_MG)}")
cuerpo_mg = "\n".join(l for l in txt_mg.splitlines() if not l.lstrip().startswith("#"))
if not re.search(r"wrangler|cloudflare|pages|functions deploy|secrets set|publicar-nube\.sh|setup-deno|setup-node|SERVICE_ROLE", cuerpo_mg, re.I): ok("[migraciones-nube] el flujo no menciona función, Cloudflare/Pages, Wrangler, publicación ni clave service_role")
else: mal("[migraciones-nube] el flujo menciona algo que despliega o que no necesita")
if "supabase-hospedado.sh" in cuerpo_mg and 'migraciones-etapa' in cuerpo_mg and 'verificar-etapa' in cuerpo_mg and 'verificar-inicial' in cuerpo_mg and 'diagnostico-inicial' in cuerpo_mg and not re.search(r"supabase-hospedado\.sh[^\n]*\b(funcion|migraciones|conexion|estado|diagnostico|validar)\b(?![-\w])", cuerpo_mg): ok("[migraciones-nube] solo invoca las acciones verificar-inicial, diagnostico-inicial, verificar-etapa y migraciones-etapa del script (no «migraciones» completa ni «funcion»)")
else: mal("[migraciones-nube] invoca acciones del script no permitidas")
me_completo = sb[sb.index("  migraciones-etapa|verificar-etapa)"):sb.index("  funcion)")]
# La etapa 4 (migración 30, tipos de documento) usa EXACTAMENTE el mismo mecanismo que las etapas 1–3 (carpeta temporal con las migraciones de la etapa y un único «db push» que registra la versión en el historial);
# solo añade sus precondiciones de solo lectura, que se extraen aquí para sus propias guardias ([tipos]).
_i4 = me_completo.index('      if [ "$ETAPA" = "4" ]; then\n        # SOLO LECTURA, ANTES de tocar nada: (a) la 30'); _j4 = me_completo.index('      if [ "$ETAPA" = "3" ]; then')
bloque_etapa4 = me_completo[_i4:_j4]
me = me_completo
me_sin_comentarios = "\n".join(l for l in me.splitlines() if not l.lstrip().startswith("#"))
if not re.search(r"functions deploy|secrets set|wrangler|--include-all|--project-ref=|\bdb reset\b|\bdb remote\b", me_sin_comentarios): ok("[etapas] las acciones por etapas no despliegan función, no cargan secretos, no usan --include-all y no reinician la base")
else: mal("[etapas] las acciones por etapas contienen una orden no permitida")
if 'db push --remote="$URL_SESION" --yes --workdir "$SUB"' in me and me.count("db push") == 1 and 'FEL_CONFIRMAR_MIGRACIONES:-}" = "APLICAR-MIGRACIONES"' in me: ok("[etapas] un único «db push», sobre la carpeta temporal con SOLO las migraciones de la etapa, y con la confirmación literal exigida también dentro del script")
else: mal("[etapas] el «db push» no está acotado a la carpeta de la etapa o falta la confirmación literal")
# única excepción permitida abajo: la escritura de PRUEBA que debe ser rechazada (zz_nexa_prueba_escritura)
# Las consultas de las etapas pasan por las ayudas globales ro_c / ro_f / prueba_solo_lectura (definidas antes del «case»): se revisan ellas y el cuerpo de las etapas.
ayudas = sb[sb.index("ro_c() {"):sb.index("derivar_url_sesion() {")]; ayudas_sin = "\n".join(l for l in ayudas.splitlines() if not l.lstrip().startswith("#")); todo_etapas = ayudas_sin + "\n" + me_sin_comentarios
# única escritura permitida: la de PRUEBA que PostgreSQL debe RECHAZAR (zz_nexa_prueba_escritura)
if ayudas.count("PGOPTIONS=") >= 3 and not re.search(r"psql [^\n]*(?<!read_only=on)\"? -c \"(?!create temp table zz_nexa_prueba_escritura )(insert|update|delete|create|alter|drop|truncate)", todo_etapas, re.I) and all("default_transaction_read_only=on" in l for l in todo_etapas.splitlines() if "psql \"host=" in l) and 'psql "host=' not in me_sin_comentarios: ok("[etapas] todas las consultas de precondición y verificación usan la sesión forzada a solo lectura (y la única escritura es la de prueba que debe ser rechazada)")
else: mal("[etapas] alguna consulta no está forzada a solo lectura")
if 'begin transaction read only" -c "$1" -c "rollback"' in ayudas and "prueba_solo_lectura || return 1" in me and "create temp table zz_nexa_prueba_escritura" in ayudas and 'ro_f "$ARCH"' in me and me.count('-f "$ARCH"') == 0 and "ro_c " in me: ok("[etapas] cada consulta y cada archivo de catálogo van dentro de «begin transaction read only» y, antes de verificar, una escritura de prueba debe ser RECHAZADA por PostgreSQL (no se confía en PGOPTIONS)")
else: mal("[etapas] falta la transacción de solo lectura o la prueba de escritura rechazada")
_l = [l for l in ayudas.splitlines() if "zz_nexa_prueba_escritura" in l and "psql" in l]
if len(_l) == 1 and "-v ON_ERROR_STOP=1" in _l[0] and _l[0].index('-c "begin transaction read only"') < _l[0].index("current_setting('transaction_read_only')") < _l[0].index("create temp table zz_nexa_prueba_escritura") and _l[0].index("create temp table zz_nexa_prueba_escritura") < _l[0].index('-c "rollback"'): ok("[etapas] la escritura de prueba va DESPUÉS de «begin transaction read only» y de comprobar transaction_read_only=on, con ON_ERROR_STOP: nunca se intenta fuera de la transacción de solo lectura")
else: mal("[etapas] la escritura de prueba podría ejecutarse fuera de la transacción de solo lectura")
if "depf=\"comprobacion <> '$depx'\"" in me_sin_comentarios and 'depx="DELETE ... WHERE false sobre auth.sessions se ejecuta"' in me_sin_comentarios and "not like" not in me_sin_comentarios.split("dependencias de Auth")[0][-1200:] and "comprobacion = '$depx'" in me_sin_comentarios and "privilegio DELETE sobre auth.sessions%" in me_sin_comentarios and "No se da por verificada" in me_sin_comentarios: ok("[etapas] en solo lectura solo se excluye de las dependencias de Auth la fila «DELETE ... WHERE false sobre auth.sessions se ejecuta», por NOMBRE EXACTO (igualdad), y si esa fila o la del privilegio DELETE faltan o se repiten, la verificación falla")
else: mal("[etapas] la exclusión de dependencias de Auth no es exactamente la fila prevista o no falla si la función cambia")
if not re.search(r'echo[^\n|]*\$\{?(CLAVE_URL|CLAVE_BD|URL_SESION)\b', "\n".join(l for l in me_sin_comentarios.splitlines() if "::add-mask::" not in l)): ok("[etapas] ninguna salida imprime la contraseña ni la URL de conexión")
else: mal("[etapas] una salida imprime la contraseña o la URL")

# ---------------------------------------------------------------- «verificar-inicial»: solo lectura estricta, mínimo de secretos y ninguna ruta hacia las migraciones
wmg = yaml.safe_load(open(MG, encoding="utf-8").read()); pasos = wmg["jobs"]["migraciones"]["steps"]; disp = wmg.get(True, wmg.get("on"))["workflow_dispatch"]["inputs"]
paso_vi = [p for p in pasos if "run" in p and "verificar-inicial" in str(p["run"])]
paso_et = [p for p in pasos if "run" in p and "ACCION" in str(p.get("env", {}))]
if len(paso_vi) == 1 and str(paso_vi[0].get("if", "")) == "inputs.accion == 'verificar-inicial'" and set(paso_vi[0].get("env", {})) == {"FEL_DEMO_PROYECTO_REF", "FEL_DEMO_BD_URL"}: ok("[verificar-inicial] su paso recibe SOLO 2 secretos (referencia del proyecto y cadena de conexión): sin token de Supabase, sin contraseña aparte, sin confirmación de migraciones")
else: mal("[verificar-inicial] su paso debe existir una vez, con su condición y solo FEL_DEMO_PROYECTO_REF y FEL_DEMO_BD_URL")
if paso_vi and re.fullmatch(r"\s*bash fel/tools/supabase-hospedado\.sh verificar-inicial\s*", str(paso_vi[0]["run"])): ok("[verificar-inicial] su paso ejecuta únicamente «verificar-inicial» (sin variables de acción, sin etapas)")
else: mal("[verificar-inicial] su paso debe ejecutar solo «verificar-inicial»")
if len(paso_et) == 1 and "verificar-inicial" not in str(paso_et[0].get("if", "")) and "verificar-etapa" in str(paso_et[0].get("if", "")) and "migraciones-etapa" in str(paso_et[0].get("if", "")) and "verificar-inicial" not in str(paso_et[0]["run"]): ok("[verificar-inicial] el paso de las etapas (que sí puede aplicar migraciones) queda EXCLUIDO cuando la acción es verificar-inicial")
else: mal("[verificar-inicial] el paso de las etapas no excluye verificar-inicial")
cli = [p for p in pasos if p.get("uses") == "./.github/actions/supabase-cli"]
if len(cli) == 1 and str(cli[0].get("if", "")) == "inputs.accion != 'verificar-inicial' && inputs.accion != 'diagnostico-inicial' && inputs.accion != 'verificar-api-vault'": ok("[verificar-inicial] la CLI de Supabase NO se instala ni en la verificación inicial, ni en el diagnóstico, ni en la comprobación de la API")
else: mal("[verificar-inicial] la CLI de Supabase debe omitirse en verificar-inicial y diagnostico-inicial")
if disp["accion"].get("default") == "verificar-inicial" and "verificar-inicial" in disp["accion"]["options"]: ok("[verificar-inicial] es la acción por defecto del flujo (la de solo lectura)")
else: mal("[verificar-inicial] debe ser la acción por defecto")
vi = sb[sb.index("  verificar-inicial)"):sb.index("  migraciones-etapa|verificar-etapa)")]
vi_sc = "\n".join(l for l in vi.splitlines() if not l.lstrip().startswith("#"))
if not re.search(r"\bsupabase\b\s+(link|db|functions|secrets|migration|projects|start|stop)|db push|--yes|--include-all|FEL_CONFIRMAR_MIGRACIONES|SUPABASE_ACCESS_TOKEN|mktemp -d|cp supabase/migrations", vi_sc): ok("[verificar-inicial] el código de la acción no invoca la CLI de Supabase, ni «db push», ni lee el token ni la confirmación: no hay ruta hacia las migraciones")
else: mal("[verificar-inicial] el código de la acción contiene una ruta hacia migraciones o la CLI")
if all(x in vi for x in ["verificar-sql-solo-lectura.py", "envolver_solo_lectura", "default_transaction_read_only=on", "sesión de solo lectura | on | on | OK"]) and vi.count("psql ") >= 1 and all("default_transaction_read_only=on" in l for l in vi.splitlines() if 'psql "host=' in l): ok("[verificar-inicial] usa las 4 capas: verificador del SQL, transacción de solo lectura, sesión forzada a solo lectura y confirmación en el resultado")
else: mal("[verificar-inicial] faltan capas de solo lectura")
env_rl = "\n".join(l for l in open("fel/tools/sql-solo-lectura.sh", encoding="utf-8").read().splitlines() if not l.lstrip().startswith("#"))   # solo el código, no los comentarios
if "'begin transaction read only;'" in env_rl and "'rollback;'" in env_rl and not re.search(r"\b(commit|end)\b", env_rl, re.I) and env_rl.count("begin") == 1: ok("[verificar-inicial] el envoltorio es «begin transaction read only … rollback» y no contiene COMMIT")
else: mal("[verificar-inicial] el envoltorio no es de solo lectura")
sys.dont_write_bytecode = True   # no dejar __pycache__ en el repositorio
sys.path.insert(0, "fel/tools")
import importlib.util
_spec = importlib.util.spec_from_file_location("vsl", "fel/tools/verificar-sql-solo-lectura.py"); _vsl = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(_vsl)
_err = _vsl.revisar(open("fel/docs/migracion-28/verificacion-inicial-nexa-demo.sql", encoding="utf-8").read())
if not _err: ok("[verificar-inicial] el SQL de verificación contiene solo SELECT (verificador estático)")
else: mal(f"[verificar-inicial] el SQL contiene algo que no es SELECT: {_err[:2]}")

# ---------------------------------------------------------------- «diagnostico-inicial»: misma barrera que verificar-inicial (solo lectura, 2 secretos, sin CLI, sin ruta hacia las migraciones)
paso_di = [p for p in pasos if "run" in p and "diagnostico-inicial" in str(p["run"])]
if len(paso_di) == 1 and str(paso_di[0].get("if", "")) == "inputs.accion == 'diagnostico-inicial'" and set(paso_di[0].get("env", {})) == {"FEL_DEMO_PROYECTO_REF", "FEL_DEMO_BD_URL"} and re.fullmatch(r"\s*bash fel/tools/supabase-hospedado\.sh diagnostico-inicial\s*", str(paso_di[0]["run"])): ok("[diagnostico-inicial] su paso recibe SOLO 2 secretos, no lleva variables de acción y ejecuta únicamente «diagnostico-inicial»")
else: mal("[diagnostico-inicial] su paso debe existir una vez, con su condición, solo FEL_DEMO_PROYECTO_REF y FEL_DEMO_BD_URL y ejecutar solo «diagnostico-inicial»")
if paso_et and "diagnostico-inicial" not in str(paso_et[0].get("if", "")) and "diagnostico-inicial" not in str(paso_et[0]["run"]): ok("[diagnostico-inicial] el paso de las etapas (que sí puede aplicar migraciones) queda EXCLUIDO cuando la acción es diagnostico-inicial")
else: mal("[diagnostico-inicial] el paso de las etapas no excluye diagnostico-inicial")
di = sb[sb.index("  diagnostico-inicial)"):sb.index("  verificar-inicial)")]
di_sc = "\n".join(l for l in di.splitlines() if not l.lstrip().startswith("#"))
if not re.search(r"\bsupabase\b\s+(link|db|functions|secrets|migration|projects|start|stop)|db push|--yes|--include-all|FEL_CONFIRMAR_MIGRACIONES|SUPABASE_ACCESS_TOKEN|mktemp -d|cp supabase/migrations", di_sc): ok("[diagnostico-inicial] el código de la acción no invoca la CLI de Supabase, ni «db push», ni lee el token ni la confirmación: no hay ruta hacia las migraciones")
else: mal("[diagnostico-inicial] el código de la acción contiene una ruta hacia migraciones o la CLI")
if all(x in di for x in ["verificar-sql-solo-lectura.py", "envolver_solo_lectura", "default_transaction_read_only=on", "00 sesión | transaction_read_only | on"]) and all("default_transaction_read_only=on" in l for l in di.splitlines() if 'psql "host=' in l): ok("[diagnostico-inicial] usa las 4 capas: verificador del SQL, transacción de solo lectura, sesión forzada a solo lectura y confirmación en el resultado")
else: mal("[diagnostico-inicial] faltan capas de solo lectura")
_err2 = _vsl.revisar(open("fel/docs/migracion-28/diagnostico-funcion-y-vault-nexa-demo.sql", encoding="utf-8").read())
if not _err2: ok("[diagnostico-inicial] el SQL de diagnóstico contiene solo SELECT (verificador estático)")
else: mal(f"[diagnostico-inicial] el SQL contiene algo que no es SELECT: {_err2[:2]}")
if not re.search(r"vault\.(decrypted_secrets|secrets)\b[^\n]*\bfrom\b|from\s+vault\.(decrypted_secrets|secrets)\b", open("fel/docs/migracion-28/diagnostico-funcion-y-vault-nexa-demo.sql", encoding="utf-8").read().replace("'", "§")): ok("[diagnostico-inicial] el SQL NO lee el contenido de vault.secrets ni de vault.decrypted_secrets (solo privilegios y catálogo)")
else: mal("[diagnostico-inicial] el SQL lee el contenido de Vault")

# ---------------------------------------------------------------- huella controlada de la función de plataforma (rls_auto_enable)
import hashlib
_real = open("fel/supabase/tests/plataforma/rls_auto_enable_real.sql", encoding="utf-8").read()
_huella = hashlib.sha256(_real.split("$function$")[1].encode()).hexdigest()
_vi_sql = open("fel/docs/migracion-28/verificacion-inicial-nexa-demo.sql", encoding="utf-8").read()
if _vi_sql.count(_huella) >= 4 and re.findall(r"[0-9a-f]{64}", _vi_sql) and set(re.findall(r"[0-9a-f]{64}", _vi_sql)) == {_huella}: ok("[huella] la huella SHA-256 fijada en la verificación inicial es EXACTAMENTE la del cuerpo de la definición verificada (rls_auto_enable_real.sql) y no hay otra")
else: mal("[huella] la huella fijada en la verificación inicial no coincide con la definición verificada del repositorio")
if all(x in _vi_sql for x in ["'ensure_rls'", "p.prosecdef", "search_path=pg_catalog", "'event_trigger'::regtype", "e.evtenabled = 'O'", "ddl_command_end", "'supabase_admin'"]) and "not f.reconocida" in _vi_sql: ok("[huella] el reconocimiento exige huella, SECURITY DEFINER, search_path, tipo, propietario y el disparador ensure_rls activo; todo lo demás es REVISAR")
else: mal("[huella] el reconocimiento de la función de plataforma no exige todas las condiciones")
_tl = open("fel/tools/test-local.sh", encoding="utf-8").read(); _ci = open(".github/workflows/fel-tests.yml", encoding="utf-8").read()
if "test-plataforma-ensure-rls.sh" in _tl and "test-plataforma-ensure-rls.sh" in _ci and "image: postgres:16" in _ci: ok("[huella] la prueba con la función real corre en test-local.sh y en el CI (con un PostgreSQL de superusuario)")
else: mal("[huella] la prueba con la función real no está en test-local.sh o en el CI")

# ---------------------------------------------------------------- «verificar-api-vault»: solo lectura (GET a una tabla inexistente de la API), clave anon pública, sin base de datos, sin CLI, sin claves de servicio
paso_av = [p for p in pasos if "run" in p and "verificar-api-vault" in str(p["run"])]
if len(paso_av) == 1 and str(paso_av[0].get("if", "")) == "inputs.accion == 'verificar-api-vault'" and set(paso_av[0].get("env", {})) == {"FEL_DEMO_PROYECTO_REF", "FEL_DEMO_ANON_KEY"} and "secrets.DEMO_SUPABASE_ANON_KEY" in str(paso_av[0]["env"]["FEL_DEMO_ANON_KEY"]) and re.fullmatch(r"\s*bash fel/tools/supabase-hospedado\.sh verificar-api-vault\s*", str(paso_av[0]["run"])): ok("[verificar-api-vault] su paso recibe SOLO la referencia del proyecto y la clave anon pública (sin cadena de conexión, sin token, sin claves de servicio) y ejecuta únicamente esa acción")
else: mal("[verificar-api-vault] su paso debe existir una vez, con su condición, solo FEL_DEMO_PROYECTO_REF y FEL_DEMO_ANON_KEY (DEMO_SUPABASE_ANON_KEY) y ejecutar solo esa acción")
if paso_et and "verificar-api-vault" not in str(paso_et[0].get("if", "")) and "verificar-api-vault" not in str(paso_et[0]["run"]): ok("[verificar-api-vault] el paso de las etapas (que sí puede aplicar migraciones) queda EXCLUIDO cuando la acción es verificar-api-vault")
else: mal("[verificar-api-vault] el paso de las etapas no excluye verificar-api-vault")
av = sb[sb.index("  verificar-api-vault)"):sb.index("  diagnostico-inicial)")]
av_sc = "\n".join(l for l in av.splitlines() if not l.lstrip().startswith("#"))
if not re.search(r"\bpsql\b|\bsupabase\b\s+(link|db|functions|secrets|migration|projects)|db push|FEL_DEMO_BD_URL|SERVICE_ROLE|SUPABASE_ACCESS_TOKEN|FEL_CONFIRMAR_MIGRACIONES|--yes", av_sc): ok("[verificar-api-vault] el código de la acción no usa psql, ni la CLI, ni la cadena de conexión, ni claves de servicio, ni el token: no hay ruta hacia la base ni las migraciones")
else: mal("[verificar-api-vault] el código de la acción usa algo que no debe")
curls = re.findall(r"\bcurl\b[^\n]*", av_sc)
if len(curls) == 1 and "-K -" in curls[0] and 'https://${REF}.supabase.co/rest/v1/${SONDA_RUTA}?limit=0"' in curls[0] and 'SONDA_RUTA="fel_sonda_inexistente"' in av_sc and not re.search(r"\s-X\b|--request|\s-d\b|--data|\s-T\b|--upload|\s-F\b|--form|--json|--post|--put|--delete", curls[0]): ok("[verificar-api-vault] una sola orden curl: GET a «/rest/v1/fel_sonda_inexistente» (tabla inexistente: no se lee ningún dato) del proyecto fijado, con la clave por la entrada estándar y sin ningún método ni cuerpo de escritura")
else: mal("[verificar-api-vault] la orden curl no es un GET a la tabla inexistente de la sonda del proyecto fijado")
if "sb_secret_*" in av and 'p.get("role") == "anon"' in av and 'p.get("ref") == os.environ["R"]' in av: ok("[verificar-api-vault] solo admite la clave publicable o el JWT anon de este proyecto y rechaza las claves secretas antes de enviar nada")
else: mal("[verificar-api-vault] no valida que la clave sea pública y de este proyecto")
# ---- Digifact TEST hacia la función: opcional, apagado por defecto, todo o nada, solo a los secretos de la función y sin imprimir valores
import yaml as _yaml
_pn = _yaml.safe_load(open(R, encoding="utf-8")); _txt_pn = open(R, encoding="utf-8").read()
_ent = _pn[True]["workflow_dispatch"]["inputs"].get("digifact", {})
if _ent.get("default") == "apagado" and _ent.get("options") == ["apagado", "habilitado"]: ok("[publicar-nube] Digifact TEST llega a la función solo si eliges «habilitado» en la ejecución (por defecto: apagado)")
else: mal("[publicar-nube] el interruptor «digifact» debe ser apagado/habilitado con valor por defecto apagado")
_dg_todos = [l for l in _txt_pn.splitlines() if re.search(r"secrets\.DEMO_DIGIFACT", l)]
_dg_correo = [l for l in _dg_todos if "DEMO_DIGIFACT_CORREO_DESTINATARIOS" in l]; _dg = [l for l in _dg_todos if l not in _dg_correo]   # el correo tiene su propio interruptor (verificado más abajo)
if _dg and all("inputs.digifact == 'habilitado'" in l for l in _dg): ok(f"[publicar-nube] los {len(_dg)} secretos de Digifact solo se cargan con digifact=habilitado")
else: mal("[publicar-nube] hay un secreto de Digifact que se carga sin el interruptor")
if len({x for x in re.findall(r"secrets\.(DEMO_DIGIFACT_\w+)", _txt_pn)}) == 7 and "DEMO_DIGIFACT_TEST_PASSWORD" in _txt_pn: ok("[publicar-nube] los secretos de Digifact son DEMO_* y están en el mismo único paso que los demás")
else: mal("[publicar-nube] conjunto inesperado de secretos de Digifact")
# ---- correo de la factura por Digifact: INDEPENDIENTE (otro interruptor, apagado por defecto), solo interruptor + empresa + lista cerrada de destinatarios; nunca credenciales, emisor, huella ni referencia
_ec = _pn[True]["workflow_dispatch"]["inputs"].get("digifact_correo", {})
if _ec.get("default") == "apagado" and _ec.get("options") == ["apagado", "habilitado"] and "digifact_correo_empresa" in _pn[True]["workflow_dispatch"]["inputs"]: ok("[publicar-nube] el correo por Digifact es otro interruptor («digifact_correo»), apagado por defecto, con su empresa")
else: mal("[publicar-nube] falta el interruptor «digifact_correo» (apagado/habilitado, por defecto apagado) con su empresa")
_lc = [l for l in _txt_pn.splitlines() if re.search(r"FEL_DIGIFACT_CORREO\w*:", l)]
if len(_lc) == 3 and all("inputs.digifact_correo == 'habilitado'" in l for l in _lc) and len(_dg_correo) == 1 and "inputs.digifact_correo == 'habilitado'" in _dg_correo[0] and not any(re.search(r"DEMO_DIGIFACT_(TEST|CUI)", l) for l in _lc): ok("[publicar-nube] el correo solo carga su interruptor, su empresa y la lista cerrada (secreto del entorno protegido), y solo con digifact_correo=habilitado: nunca credenciales, emisor ni referencia")
else: mal("[publicar-nube] las variables del correo no cumplen la disciplina de secretos (solo interruptor, empresa y lista, solo con su interruptor)")
_sh_correo = sb[sb.index('case "${FEL_DIGIFACT_CORREO:-}" in'):sb.index("    # APAGAR DE VERDAD")] if 'case "${FEL_DIGIFACT_CORREO:-}" in' in sb else ""
if _sh_correo and "todo o nada" in _sh_correo and "no habilita la certificación" in _sh_correo and not re.search(r"DIGIFACT_TEST_(USERNAME|PASSWORD|NIT)|FEL_DIGIFACT_TEST_(EMISOR|HUELLA)", _sh_correo.replace("DIGIFACT_TEST_(USERNAME", "")) and "SECRETOS_CORREO" in sb: ok("[funcion] el correo por Digifact es todo o nada, no lleva credenciales ni datos del emisor y no habilita la certificación; se retira de verdad al apagarlo")
else: mal("[funcion] el bloque del correo por Digifact no cumple (todo o nada, sin credenciales, sin habilitar la certificación)")
# ---- consulta de NIT por Digifact TEST: INDEPENDIENTE de la certificación (otro interruptor, solo las credenciales de consulta, nunca el emisor ni la huella ni la autorización de una prueba)
_en = _pn[True]["workflow_dispatch"]["inputs"].get("digifact_nit", {})
if _en.get("default") == "apagado" and _en.get("options") == ["apagado", "habilitado"]: ok("[publicar-nube] la consulta de NIT por Digifact TEST es otro interruptor («digifact_nit»), apagado por defecto")
else: mal("[publicar-nube] falta el interruptor «digifact_nit» (apagado/habilitado, por defecto apagado)")
_solo_cert = [l for l in _dg if re.search(r"DEMO_DIGIFACT_TEST_(EMPRESA|EMISOR|HUELLA)", l)]
if len(_solo_cert) == 3 and all("digifact_nit" not in l and "digifact_cui" not in l for l in _solo_cert): ok("[publicar-nube] el emisor, su huella y la empresa de certificación NUNCA se cargan por los interruptores de consulta (NIT ni CUI)")
else: mal("[publicar-nube] una consulta carga datos de certificación")
# ---- consulta de CUI: tercer interruptor independiente (mismas credenciales de TEST; nunca emisor, huella ni autorización)
_ec = _pn[True]["workflow_dispatch"]["inputs"].get("digifact_cui", {})
if _ec.get("default") == "apagado" and _ec.get("options") == ["apagado", "habilitado"]: ok("[publicar-nube] la consulta de CUI por Digifact TEST es otro interruptor («digifact_cui»), apagado por defecto")
else: mal("[publicar-nube] falta el interruptor «digifact_cui» (apagado/habilitado, por defecto apagado)")
_lin_cui = [l for l in _txt_pn.splitlines() if re.search(r"^\s*FEL_DIGIFACT_CUI(_EMPRESA)?:", l)]
if len(_lin_cui) == 2 and all("inputs.digifact_cui == 'habilitado'" in l and "inputs.digifact ==" not in l and "digifact_nit" not in l for l in _lin_cui): ok("[publicar-nube] FEL_DIGIFACT_CUI y su empresa dependen solo de digifact_cui (no de la certificación ni del NIT)")
else: mal("[publicar-nube] FEL_DIGIFACT_CUI debe depender solo del interruptor digifact_cui")
if not any(re.search(r"^\s*FEL_DIGIFACT_NIT(_EMPRESA)?:", l) and "digifact_cui" in l for l in _txt_pn.splitlines()): ok("[publicar-nube] la consulta de NIT no depende del interruptor de CUI")
else: mal("[publicar-nube] la consulta de NIT depende del interruptor de CUI")
_cred = [l for l in _dg if re.search(r"DEMO_DIGIFACT_TEST_(USERNAME|PASSWORD|NIT)\b", l)]
if len(_cred) == 3 and all("inputs.digifact_nit == 'habilitado'" in l and "inputs.digifact == 'habilitado'" in l and "inputs.digifact_cui == 'habilitado'" in l for l in _cred): ok("[publicar-nube] las credenciales de TEST se cargan solo con digifact=habilitado, digifact_nit=habilitado o digifact_cui=habilitado")
else: mal("[publicar-nube] las credenciales de TEST deben depender solo de los tres interruptores")
_lin_nit = [l for l in _txt_pn.splitlines() if re.search(r"^\s*FEL_DIGIFACT_NIT(_EMPRESA)?:", l)]
if len(_lin_nit) == 2 and all("inputs.digifact_nit == 'habilitado'" in l and "inputs.digifact ==" not in l for l in _lin_nit): ok("[publicar-nube] FEL_DIGIFACT_NIT y su empresa dependen solo de digifact_nit (no de la certificación)")
else: mal("[publicar-nube] FEL_DIGIFACT_NIT debe depender solo del interruptor digifact_nit")
_pub = open("fel/tools/publicar-nube.sh", encoding="utf-8").read(); _pub_sc = "\n".join(l for l in _pub.splitlines() if not l.lstrip().startswith("#"))
_lineas_dg = [l for l in _pub_sc.splitlines() if re.search(r"DIGIFACT|__DG_|DG_VARS", l)]
if all(not re.search(r"wrangler|npx|pages|aprovisionar|construir|migraciones|curl|\becho\b[^\n]*\$\{?(__DG_|DIGIFACT|FEL_DIGIFACT)", l) or "DG_ESTADO" in l for l in _lineas_dg): ok("[publicar-nube.sh] las variables de Digifact se apartan y nunca van en la misma orden que Cloudflare, las migraciones o la construcción, ni se imprimen")
else: mal("[publicar-nube.sh] una orden mezcla variables de Digifact con otro paso o las imprime")
_ult = [l for l in _pub_sc.splitlines() if "supabase-hospedado.sh funcion" in l]
if len(_ult) == 1 and "( for v in" in _ult[0] and "export" in _ult[0]: ok("[publicar-nube.sh] solo el paso de la función (en un subshell) recibe las variables de Digifact")
else: mal("[publicar-nube.sh] el paso de la función no aísla las variables de Digifact")
_fun = sb[sb.index("  funcion)"):]; _fun_sc = "\n".join(l for l in _fun.splitlines() if not l.lstrip().startswith("#"))
if all(x in _fun_sc for x in ["todo o nada", "no se publica la función", '*"\'"*', "FEL_DIGIFACT_TEST_HUELLA no es una huella", "solo admite «habilitado»"]) and not re.search(r"echo[^\n]*\$\{?(valor|DIGIFACT_TEST_PASSWORD|DIGIFACT_TEST_USERNAME|FEL_DIGIFACT_TEST_EMISOR)", _fun_sc): ok("[funcion] Digifact: todo o nada, valida el formato, rechaza comillas y saltos de línea y no imprime ningún valor")
else: mal("[funcion] la transmisión de Digifact no es todo-o-nada validada o imprime valores")
# ---- apagado REAL de Digifact en la función (secrets unset): solo nombres de Digifact, falla seguro y verifica por la lista (solo nombres)
_sh = open("fel/tools/supabase-hospedado.sh", encoding="utf-8").read(); _sh_sc = "\n".join(l for l in _sh.splitlines() if not l.lstrip().startswith("#"))
_nombres = re.findall(r"^SECRETOS_(?:CERT|NIT|CUI|CRED)=\(([^)]*)\)", _sh_sc, re.M); _todos = " ".join(_nombres).split()
if len(_todos) == 12 and all(n.startswith(("FEL_DIGIFACT", "DIGIFACT_TEST")) for n in _todos): ok("[funcion] los secretos que «apagado» puede retirar son EXACTAMENTE los 12 de Digifact (ninguno ajeno)")
else: mal("[funcion] la lista de secretos retirables debe ser solo los 12 de Digifact")
_unsets = [l for l in _sh_sc.splitlines() if "secrets unset" in l]
if len(_unsets) == 1 and '"${SOBRAN[@]}"' in _unsets[0] and "--remote=\"$REF\"" in _unsets[0] and "--yes" in _unsets[0] and "exit 3" in _unsets[0]: ok("[funcion] hay UN solo «secrets unset», sobre los secretos de Digifact sobrantes, con --remote=<ref> y --yes, y si falla la función no se publica (exit 3)")
else: mal("[funcion] «secrets unset» debe aparecer una vez, solo sobre SOBRAN y con salida segura")
_ant = _sh_sc.index("secrets unset"); _set = _sh_sc.index('secrets set --env-file'); _dep = _sh_sc.index("functions deploy")
if _ant < _set < _dep and _sh_sc.count("exit 3") >= 5: ok("[funcion] orden seguro: primero se retira lo apagado, luego se fijan los secretos, se verifica por la lista y solo entonces se despliega")
else: mal("[funcion] el orden debe ser retirar → fijar → verificar → desplegar")
_cli = open("fel/tools/publicar-nube.sh", encoding="utf-8").read()
if all(x in _cli for x in ('"secrets unset|--remote"', '"secrets unset|--yes"', '"secrets list|--remote"')) and "empresa-demo" in _cli and "secretos-estado" in _cli: ok("[publicar-nube.sh] la comprobación de la CLI incluye «secrets unset/list» y el modo verificar lee la empresa y los secretos (solo lectura)")
else: mal("[publicar-nube.sh] falta comprobar la CLI de unset/list o las lecturas del modo verificar")
_wk = open("fel/demo-facturacion/nube/pages/worker.ts", encoding="utf-8").read()
if not re.search(r"DIGIFACT|digifact", _wk): ok("[cloudflare] el intermediario de Cloudflare no conoce nada de Digifact: ningún secreto fiscal llega ni al navegador ni a Cloudflare")
else: mal("[cloudflare] el worker menciona Digifact")
# ---- migraciones 29 (almacén persistente de Digifact) y 30 (tipos de documento): el conjunto ejecutable son EXACTAMENTE las 28 aprobadas (inmutables, con su huella) + la 29 + la 30; ninguna otra
_mig = sorted(os.path.basename(f) for f in glob.glob("fel/supabase/migrations/*.sql"))
M29 = "20261114000100_fel_digifact_operaciones.sql"; M30 = "20261115000100_fel_tipos_documento.sql"
if len(_mig) == 30 and _mig[-2] == M29 and _mig[-1] == M30 and not any(m > M30 for m in _mig): ok("[migraciones 29 y 30] el conjunto ejecutable son exactamente las 30 (las 28 aprobadas + la 29 + la 30, la última 20261115000100)")
else: mal(f"[migraciones 29 y 30] el conjunto de migraciones ejecutables cambió ({len(_mig)} archivos, última {_mig[-1] if _mig else '—'}): una migración nueva exige autorización expresa")
_i3 = [l.split() for l in open("fel/supabase/tests/inmutables_migraciones_29_30.sha256", encoding="utf-8").read().splitlines() if l.strip()] if os.path.exists("fel/supabase/tests/inmutables_migraciones_29_30.sha256") else []
_c3 = [r for h, r in _i3 if (not os.path.exists(r)) or hashlib.sha256(open(r, "rb").read()).hexdigest() != h]
if [r for h, r in _i3] == ["fel/supabase/migrations/" + M29, "fel/supabase/migrations/" + M30] and not _c3: ok("[migraciones 29 y 30] la 29 y la 30 no cambiaron respecto de su huella SHA-256 registrada (una vez aplicadas en una base, son inmutables)")
else: mal(f"[migraciones 29 y 30] cambió la 29 o la 30 respecto de su huella (o falta el archivo de huellas): {_c3}")
_inm = [l.split() for l in open("fel/supabase/tests/inmutables_migraciones_1_28.sha256", encoding="utf-8").read().splitlines() if l.strip()]
_cambiadas = [r for h, r in _inm if (not os.path.exists(r)) or hashlib.sha256(open(r, "rb").read()).hexdigest() != h]
if len(_inm) == 28 and not _cambiadas: ok("[migración 29] las 28 migraciones anteriores no cambiaron (huella SHA-256 de cada archivo)")
else: mal(f"[migración 29] cambió una de las 28 migraciones aprobadas: {_cambiadas[:3]}")
_m29 = open("fel/supabase/migrations/" + M29, encoding="utf-8").read() if os.path.exists("fel/supabase/migrations/" + M29) else ""
_m29c = re.sub(r"--[^\n]*", "", _m29)
_mal29 = [x for x in (re.findall(r"\bdrop\s+\w+", _m29c, re.I) + re.findall(r"\btruncate\b", _m29c, re.I) + re.findall(r"\bdelete\s+from\b", _m29c, re.I)
                      + [m for m in re.findall(r"\b(?:update|insert\s+into|alter\s+table|create\s+trigger\s+\w+\s+\w+\s+\w+(?:\s+or\s+\w+)*\s+on)\s+(?:only\s+)?public\.(\w+)", _m29c, re.I) if not m.startswith("digifact_")]
                      + re.findall(r"\bgrant\b", _m29c, re.I))]
if _m29 and not _mal29 and "enable row level security" in _m29c and _m29c.count("revoke all on public.digifact_") == 2: ok("[migración 29] es ADITIVA: sin DROP/TRUNCATE/DELETE, sin tocar tablas ajenas, sin ningún GRANT y con RLS y revoke en sus dos tablas")
else: mal(f"[migración 29] no es aditiva o abre privilegios: {_mal29[:5]}")
if all(os.path.exists(f"fel/docs/migracion-29/{x}") for x in ("verificacion-posterior-29.sql", "reversion-29.sql")) and os.path.exists("fel/supabase/tests/29_digifact_operaciones.sql") and os.path.exists("fel/supabase/tests/procedimiento_migracion_29.sh"): ok("[migración 29] existen su verificación posterior, su reversión segura y sus pruebas")
else: mal("[migración 29] falta la verificación posterior, la reversión o sus pruebas")
_rev = open("fel/docs/migracion-29/reversion-29.sql", encoding="utf-8").read() if os.path.exists("fel/docs/migracion-29/reversion-29.sql") else ""
if "REVERSIÓN 29 RECHAZADA" in _rev and "count(*) into a" in _rev and _rev.index("RECHAZADA") < _rev.index("drop table"): ok("[migración 29] la reversión comprueba las filas ANTES de cualquier DROP y se niega si hay rastro de certificaciones")
else: mal("[migración 29] la reversión no se niega con datos antes de borrar")
if "ESPERADAS=29" in sb and "20261114000100" in sb and "docs/migracion-29/verificacion-posterior-29.sql" in sb and "EXACTAMENTE las $ANT migraciones anteriores" in sb: ok("[migración 29] supabase-hospedado.sh conoce la etapa 3 con sus precondiciones (28 exactas, 29 ausente, catálogo de la 28 sano)")
else: mal("[migración 29] falta la etapa 3 o sus precondiciones en supabase-hospedado.sh")

# ---- correo de facturas (propio, con Resend): la propuesta del historial vive fuera de supabase/migrations y NINGUNA etapa de publicación lo conoce todavía (nada de correo real se publica sin autorización)
if os.path.exists("fel/docs/migracion-correo/20261121000100_fel_correo_envios.sql") and not any("correo" in m for m in _mig): ok("[correo] la propuesta del historial de envíos está en docs/migracion-correo, fuera de supabase/migrations")
else: mal("[correo] la propuesta del historial de envíos debe vivir en docs/migracion-correo y no en supabase/migrations")
# ---- tipos de documento (DTE) = migración 30: vive en supabase/migrations, se aplica a una base hospedada SOLO con la etapa 4 y no habilita certificar nada nuevo
_pt = "fel/supabase/migrations/20261115000100_fel_tipos_documento.sql"
if os.path.exists(_pt) and all(os.path.exists(f"fel/docs/migracion-tipos-documento/{x}") for x in ("verificacion-tipos.sql", "reversion-tipos.sql")) and os.path.exists("fel/supabase/tests/30_tipos_documento.sql") and not os.path.exists("fel/docs/migracion-tipos-documento/20261115000100_fel_tipos_documento.sql"): ok("[tipos] la migración 30 está en supabase/migrations (única copia) y existen su verificación posterior, su reversión segura y su suite SQL")
else: mal("[tipos] la migración 30 debe estar (una sola copia) en supabase/migrations, con su verificación, su reversión y su suite SQL")
_ptc = open(_pt, encoding="utf-8").read() if os.path.exists(_pt) else ""
if _ptc and re.findall(r"\('(?:FACT|[A-Z]{4})',[^\n]*?'(?:implementado|en_pruebas|pendiente)',\s*true", _ptc) == ["('FACT', 'Factura', 'factura', 'implementado', true"] and "certificacion_habilitada or disponibilidad = 'implementado'" in _ptc: ok("[tipos] en la migración 30 solo FACT tiene la certificación habilitada y la tabla impide habilitar un tipo que no esté implementado")
else: mal("[tipos] la migración 30 habilita certificar un tipo distinto de FACT o perdió su restricción")
_ptcs = re.sub(r"--[^\n]*", "", _ptc)
# («truncate» también aparece como evento de un disparador: solo cuenta como sentencia al inicio de línea)
if _ptc and not re.search(r"digifact_operaciones[^;]*\b(alter|drop|delete|update|truncate)\b", _ptcs, re.I) and not re.search(r"\bdrop\s+(table|function|trigger|policy|index|column)\b(?!\s+if\s+exists\s+public\.fel_tipos)", _ptcs, re.I) and not re.search(r"(?m)^\s*truncate\b|\bdelete\s+from\b", _ptcs, re.I) and not re.search(r"\bgrant\b[^;]*\bto\b[^;]*\b(anon|authenticated)\b[^;]*function|grant execute on function[^;]*\bto\b[^;]*(anon|authenticated)", _ptcs, re.I): ok("[tipos] la migración 30 es aditiva: no toca la tabla de la 29, no borra ni vacía nada y no abre funciones a anon/authenticated")
else: mal("[tipos] la migración 30 toca la tabla de la 29, borra algo o abre funciones a la API")
_pub = " ".join(open(f, encoding="utf-8").read() for f in ("fel/tools/publicar-nube.sh", ".github/workflows/publicar-nube.yml", "fel/tools/supabase-hospedado.sh") if os.path.exists(f))
_pub_directa = " ".join(open(f, encoding="utf-8").read() for f in ("fel/tools/publicar-nube.sh", ".github/workflows/publicar-nube.yml") if os.path.exists(f))
_mig_blk = sb[sb.index("  migraciones)"):sb.index("  verificar-api-vault)")]
if not re.search(r"migracion-tipos-documento|fel_tipos_dte|FEL_TIPOS|20261115", _pub_directa) and "PROHIBIDO: la base ya tiene $NREG migraciones registradas y hay $PEND PENDIENTE" in _mig_blk and _mig_blk.index("PROHIBIDO: la base ya tiene $NREG") < _mig_blk.index("supabase db push") and "exit 2" in _mig_blk and "no se pudo comprobar el historial" in _mig_blk: ok("[tipos] «publicar» no menciona la 30 y su paso de migraciones se NIEGA (antes del db push) si la base ya tiene historial y hay pendientes: la 30 entra solo por la etapa 4; en un proyecto nuevo se aplican todas")
else: mal("[tipos] «publicar» podría aplicar migraciones pendientes sobre una base ya migrada")
_sh4 = bloque_etapa4
_sh4_sc = "\n".join(l for l in _sh4.splitlines() if not l.lstrip().startswith("#"))
if "4) HASTA=20261115000100; ESPERADAS=30" in sb and "fel_tipos_dte') is null" in _sh4_sc and "to_regclass('public.digifact_operaciones') is not null" in _sh4_sc and "ro_f docs/migracion-29/verificacion-posterior-29.sql" in _sh4_sc and _sh4_sc.count("exit 2") >= 3 and "psql" not in _sh4_sc.replace("ro_f", "") and "db push" not in _sh4_sc and "functions deploy" not in _sh4_sc and "secrets set" not in _sh4_sc and 'ARCH="docs/migracion-tipos-documento/verificacion-tipos.sql"' in sb and "verificacion && echo" in sb: ok("[tipos] la etapa 4 usa el mismo mecanismo que las 1–3 (HASTA=20261115000100, ESPERADAS=30: las 29 anteriores exactas, la 30 ausente, dependencias presentes y el catálogo de la 29 sano, todo en solo lectura ANTES del push) y verifica los tipos y el catálogo de la 29 después")
else: mal("[tipos] la etapa 4 no tiene sus precondiciones, su verificación posterior o usa un mecanismo distinto")
_mn = open(".github/workflows/migraciones-nube.yml", encoding="utf-8").read()
if 'options: ["1", "2", "3", "4"]' in _mn and "case \"$ETAPA\" in 1|2|3|4)" in _mn and "inputs.accion == 'migraciones-etapa' && inputs.confirmar != 'APLICAR-MIGRACIONES'" in _mn and "environment: demo-privada" in _mn: ok("[tipos] migraciones-nube admite la etapa 4 con el mismo entorno protegido y la misma confirmación literal")
else: mal("[tipos] migraciones-nube no admite la etapa 4 con su protección")
if not re.search(r"RESEND|FEL_CORREO|migracion-correo", _pub): ok("[correo] la publicación (scripts y flujo) no conoce el correo: ni claves de Resend ni la propuesta de migración")
else: mal("[correo] un script o flujo de publicación menciona el correo: requiere autorización expresa")

# ---- respaldo de nexa-demo (fase 1): ningún archivo de respaldo puede salir del ejecutor y el destino de la restauración no es configurable desde fuera
RB = ".github/workflows/respaldo-nube.yml"; RS = "fel/tools/respaldo-nexa-demo.sh"
if os.path.exists(RB) and os.path.exists(RS):
    _w = yaml.safe_load(open(RB, encoding="utf-8").read()); _d = _w.get(True, _w.get("on")); _t = open(RB, encoding="utf-8").read(); _rs = open(RS, encoding="utf-8").read()
    _trozos = [l for l in _t.splitlines() if not l.lstrip().startswith("#")]; _sin = "\n".join(_trozos)
    if set(_d) == {"workflow_dispatch", "push"} and _d["push"].get("paths") == [RB] and not _d["push"].get("branches") and list(_d["workflow_dispatch"]["inputs"]) == ["accion"]: ok("[respaldo] solo manual (el único «push» es de registro, limitado a este archivo) y su única entrada es «accion»: el destino no se elige desde fuera")
    else: mal("[respaldo] disparadores o entradas no permitidos")
    if _w.get("permissions") == {"contents": "read"}: ok("[respaldo] permisos mínimos: solo contents: read")
    else: mal("[respaldo] permisos distintos de contents: read")
    _jobs = _w["jobs"]
    if all(j.get("environment") == "demo-privada" and "github.event_name == 'workflow_dispatch'" in str(j.get("if")) and "refs/heads/fel-proveedores-diseno" in str(j.get("if")) for j in _jobs.values()): ok("[respaldo] todos los trabajos exigen el entorno protegido «demo-privada», el lanzamiento manual y la rama fija")
    else: mal("[respaldo] algún trabajo no exige demo-privada, el lanzamiento manual o la rama")
    _usos = [s.get("uses") for j in _jobs.values() for s in j["steps"] if s.get("uses")]
    if _usos and all(u in ("actions/checkout@v4", "./.github/actions/postgresql-17") for u in _usos) and all(s.get("with", {}).get("persist-credentials") is False for j in _jobs.values() for s in j["steps"] if s.get("uses") == "actions/checkout@v4"): ok("[respaldo] las únicas acciones son actions/checkout@v4 (sin conservar credenciales) y la acción local verificada de PostgreSQL 17: no hay upload-artifact, cachés ni releases")
    else: mal("[respaldo] usa acciones distintas de actions/checkout@v4 (¿artefactos o cachés?): " + str(_usos))
    if not re.search(r"upload-artifact|actions/cache|gh release|git push|git commit|gh api|aws s3|rclone|curl[^\n]*(-T|--upload-file|--data|-X POST)|wrangler|supabase (db|functions|secrets|link|migration)|db push", _sin + _rs.replace("#", " ")): ok("[respaldo] ni el flujo ni el script publican, suben, empujan ni aplican nada (sin artefactos, cachés, releases, git push, CLI de Supabase ni migraciones)")
    else: mal("[respaldo] el flujo o el script contienen una operación de publicación o escritura")
    _sec = {n: [j for j, jb in _jobs.items() if f"secrets.{n}" in str(jb)] for n in set(re.findall(r"secrets\.([A-Za-z0-9_]+)", _t))}
    if _sec == {"DEMO_SUPABASE_PROYECTO_REF": ["verificar-respaldo", "ensayo-respaldo", "respaldo-persistente"], "DEMO_SUPABASE_ACCESS_TOKEN": ["verificar-respaldo"], "DEMO_BD_URL": ["ensayo-respaldo", "respaldo-persistente"], "R2_ACCOUNT_ID": ["respaldo-persistente"], "R2_ACCESS_KEY_ID": ["respaldo-persistente"], "R2_SECRET_ACCESS_KEY": ["respaldo-persistente"]}: ok("[respaldo] cada secreto solo en el trabajo que lo necesita: el token de gestión solo para verificar-respaldo; la cadena de la base solo para el ensayo y el respaldo persistente; los tres secretos de R2 SOLO en respaldo-persistente")
    else: mal(f"[respaldo] secretos mal repartidos: {_sec}")
    _pasos = [(jn, s.get("name") or s.get("uses")) for jn, jb in _jobs.items() for s in jb["steps"] if "secrets." in str(s.get("env", ""))]
    if len(_pasos) == 3 and not any("secrets." in str(jb.get("env", "")) or "vars." in str(jb.get("env", "")) for jb in _jobs.values()) and [x[0] for x in _pasos] == ["verificar-respaldo", "ensayo-respaldo", "respaldo-persistente"]: ok("[respaldo] los secretos van solo en 3 pasos propios (run, uno por trabajo), no a nivel de trabajo")
    else: mal(f"[respaldo] secretos en pasos no permitidos: {_pasos}")
    _dest = re.findall(r"FEL_ENSAYO_DESTINO_URL: (.+)", _t)
    if len(_dest) == 2 and all(re.fullmatch(r"postgresql://postgres:[A-Za-z0-9-]+@127\.0\.0\.1:5432/postgres", _x.strip()) and "secrets." not in _x and "inputs." not in _x for _x in _dest) and "inputs." not in _sin.replace("inputs.accion", ""): ok("[respaldo] el destino de la restauración está FIJO en el archivo: 127.0.0.1 (el contenedor de servicio efímero); ni entrada ni secreto lo cambian")
    else: mal("[respaldo] el destino de la restauración no está fijo en un PostgreSQL local")
    if "image: postgres:17" in _t and "127.0.0.1:5432:5432" in _t: ok("[respaldo] el destino efímero es un contenedor de servicio postgres:17, publicado solo en 127.0.0.1 del ejecutor")
    else: mal("[respaldo] falta el contenedor de servicio efímero o se publica fuera de 127.0.0.1")
    # ---- respaldo persistente (fase 2): cifrado con clave PÚBLICA, subida solo tras el ensayo, a R2, sin publicar el volcado en claro
    _rp = _jobs.get("respaldo-persistente", {}); _pp = _rp.get("steps", []); _pt = _t.split("  respaldo-persistente:")[-1]
    _ru = open("fel/tools/r2_subir.py", encoding="utf-8").read() if os.path.exists("fel/tools/r2_subir.py") else ""
    _bloque = _rs[_rs.index("# ---- 12."):] if "# ---- 12." in _rs else ""
    if _rp and "respaldo-persistente" in str(_d["workflow_dispatch"]["inputs"]["accion"]["options"]) and _pt.count("environment: demo-privada") == 1: ok("[respaldo-persistente] trabajo manual y SEPARADO, en el entorno protegido «demo-privada», seleccionable solo como acción del lanzamiento manual")
    else: mal("[respaldo-persistente] falta el trabajo separado o no está protegido")
    _e = next((x.get("env", {}) for x in _pp if "respaldo-nexa-demo.sh respaldo-persistente" in str(x.get("run", ""))), {})
    if all(k in _e for k in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "AGE_PUBLIC_KEY")) and "secrets.R2_ACCOUNT_ID" in _e["R2_ACCOUNT_ID"] and "secrets.R2_ACCESS_KEY_ID" in _e["R2_ACCESS_KEY_ID"] and "secrets.R2_SECRET_ACCESS_KEY" in _e["R2_SECRET_ACCESS_KEY"] and "vars.R2_BUCKET" in _e["R2_BUCKET"] and "vars.AGE_PUBLIC_KEY" in _e["AGE_PUBLIC_KEY"] and "secrets.AGE" not in _t and "PRIVATE" not in _t.upper().replace("PRIVADO", "") .replace("PRIVADA", ""): ok("[respaldo-persistente] usa los nombres acordados (secretos R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY; variables R2_BUCKET y AGE_PUBLIC_KEY) y NO hay clave privada de age en el flujo")
    else: mal("[respaldo-persistente] los nombres de secretos/variables no son los acordados o aparece una clave privada")
    if not re.search(r"upload-artifact|actions/cache|download-artifact|gh release|actions/upload", _t) and "AGE-SECRET-KEY" not in _t + _rs + _ru + open("fel/docs/migracion-29/PROCEDIMIENTO-RESPALDO-PERSISTENTE-ANTES-ETAPA-4.md", encoding="utf-8").read(): ok("[respaldo-persistente] ni artefactos, ni cachés, ni releases, y ninguna clave privada de age en el repositorio")
    else: mal("[respaldo-persistente] hay artefactos/cachés/releases o una clave privada de age")
    _i_age = _bloque.find("age -r \"$AGE_PUBLIC_KEY\""); _i_sub = _bloque.find("r2_subir.py"); _subidas = re.findall(r"r2_subir\.py\"? poner|python3 tools/r2_subir\.py poner", _bloque)
    if _bloque and 0 <= _i_age < _i_sub and len(_subidas) == 1 and 'PERSISTENTE" = 1' in _bloque and _rs.index("# ---- 12.") > _rs.index("VERIFICACION POSTERIOR 29 OK") and "rm -rf" not in _bloque: ok("[respaldo-persistente] el cifrado precede a la subida, la subida solo ocurre en la fase 12 (tras el ensayo y todas sus comprobaciones) y en un único punto")
    else: mal("[respaldo-persistente] el orden cifrado → subida, o su condición, no es el previsto")
    _sube = re.findall(r'"([^"]*):\$\{BASE\}\.([a-z.0-9]+)"', _bloque)
    if sorted(x[1] for x in _sube) == ["dump.age", "dump.sha256", "informe.txt"] and _sube[-1][1] == "dump.age" and "respaldo.dump:" not in _bloque and '"$T/respaldo.dump"' not in _bloque.split("for par in")[1]: ok("[respaldo-persistente] solo se suben el cifrado (.dump.age, el último), su .dump.sha256 y el .informe.txt; el volcado en claro NO está entre lo subido")
    else: mal("[respaldo-persistente] la lista de objetos subidos no es exactamente cifrado + huella + informe")
    if 'BASE="nexa-demo/${AHORA_UTC}-${SHA:0:8}"' in _bloque and 'date -u +%Y%m%d-%H%M%S' in _bloque and "If-None-Match" not in _bloque and '"if-none-match": "*"' in _ru and "412" in _ru and "AWS4-HMAC-SHA256" in _ru and "127.0.0.1" in _ru and "nexa-demo/[0-9]{8}-[0-9]{6}-[0-9a-f]{8}" in _ru: ok("[respaldo-persistente] nombre nexa-demo/AAAAMMDD-HHMMSS-<sha8> (UTC), subida firmada SigV4 sin sobrescribir (If-None-Match: *) y claves de objeto restringidas al patrón")
    else: mal("[respaldo-persistente] el nombre del objeto o la subida sin sobrescribir no son los previstos")
    if re.search(r"\bage -r\b", _bloque) and not re.search(r"\bage (-d|--decrypt|-p|--passphrase)\b|AGE_PRIVATE|AGE_SECRET", _rs + _t) and "print(" not in _bloque.replace("echo", ""): ok("[respaldo-persistente] se cifra solo con destinatario público (age -r); no hay descifrado, contraseña ni variable de clave privada en el flujo ni en el script")
    else: mal("[respaldo-persistente] cifrado distinto del de clave pública o presencia de descifrado/contraseña")
    if not re.search(r"\bset -x\b|\bxtrace\b|echo[^\n]*\$(R2_SECRET|R2_ACCESS|R2_ACCOUNT|AGE_PUBLIC)|print\([^\n]*(secreto|SECRET)", _rs + _ru) and "enmascarar \"$R2_SECRET_ACCESS_KEY\"" in _rs: ok("[respaldo-persistente] ninguna orden imprime las credenciales de R2 y se enmascaran en el registro de GitHub")
    else: mal("[respaldo-persistente] podría imprimirse una credencial de R2 o falta enmascararlas")
    _ft2 = open(".github/workflows/fel-tests.yml", encoding="utf-8").read()
    if "apt-get install -y -qq age" in _ft2 and _ft2.index("apt-get install -y -qq age") < _ft2.index("test-respaldo-nexa-demo.sh"): ok("[respaldo-persistente] el CI instala age antes de la prueba (que exige age y NO se omite)")
    else: mal("[respaldo-persistente] el CI no instala age antes de la prueba del respaldo")
    # ---- recuperación desde R2 (paso 6): se ejecuta en el equipo del propietario, jamás toca nexa-demo y nunca lee ni imprime la clave privada
    _rr = open("fel/tools/recuperar-respaldo.py", encoding="utf-8").read() if os.path.exists("fel/tools/recuperar-respaldo.py") else ""
    _ps = open("fel/tools/recuperar-respaldo.ps1", encoding="utf-8").read() if os.path.exists("fel/tools/recuperar-respaldo.ps1") else ""
    _dc = open("fel/docs/migracion-29/PROCEDIMIENTO-RECUPERACION-DESDE-R2.md", encoding="utf-8").read() if os.path.exists("fel/docs/migracion-29/PROCEDIMIENTO-RECUPERACION-DESDE-R2.md") else ""
    if _rr and not re.search(r"pooler\.supabase|supabase\.co|DEMO_BD_URL|FEL_DEMO|postgres\.[a-z0-9]{20}", _rr) and '"-h", "127.0.0.1"' in _rr and "listen_addresses=127.0.0.1" in _rr and "token_urlsafe" in _rr and "scram-sha-256" in _rr and "geteuid() == 0" in _rr: ok("[recuperación] el programa no conoce ninguna cadena de nexa-demo ni de Supabase: solo restaura en un PostgreSQL propio, en 127.0.0.1, con contraseña aleatoria y sin permitir administrador")
    else: mal("[recuperación] recuperar-respaldo.py podría tocar una base alojada o no aísla su PostgreSQL")
    if _rr and "open(a.clave" not in _rr and "a.clave" in _rr and '"-i", a.clave' in _rr and not re.search(r"print\([^\n]*(a\.clave|environ|R2_SECRET)", _rr) and 'AGE-SECRET-KEY-\\S+", "***"' in _rr: ok("[recuperación] la clave privada de age solo se pasa por RUTA a «age -i»: no se lee, no se imprime y los mensajes de age se depuran")
    else: mal("[recuperación] recuperar-respaldo.py podría leer o imprimir la clave privada o las credenciales")
    if _rr and "sha256(arch[\"age\"]) != m_cif[1]" in _rr and _rr.index("sha256(arch[\"age\"]) != m_cif[1]") < _rr.index("\"-d\", \"-i\"") < _rr.index("pg.inicia()") and "s != decl or s != m_cla[1]" in _rr and _rr.index("s != decl or s != m_cla[1]") < _rr.index("pg.inicia()") and "No se descifra" in _rr: ok("[recuperación] el orden es huella del cifrado → descifrado → huella del volcado → PostgreSQL temporal: nada se descifra ni restaura si una huella no coincide")
    else: mal("[recuperación] el orden de verificación (huellas antes de descifrar y de restaurar) no es el previsto")
    if _rr and all(x in _rr for x in ("relrowsecurity", "pg_policies", "verificacion-posterior-29.sql", "schema_migrations", "tablas/filas restauradas", "shutil.rmtree(trabajo", "b\"\\0\" * n")): ok("[recuperación] verifica tablas, filas, historial de migraciones, RLS y políticas y el catálogo de la 29, y al terminar sobrescribe y borra el volcado descifrado")
    else: mal("[recuperación] faltan verificaciones (tablas, filas, migraciones, RLS, catálogo de la 29) o el borrado seguro")
    if '30) CON29=1; CON30=1; HASTA_V=20261115000100' in _rs and '28) CON29=0; HASTA_V=20261113000100' in _rs and '29) CON29=1; HASTA_V=20261114000100' in _rs and "objetos de la migración 30 sin tenerla registrada" in _rs and "verificacion-tipos.sql" in _rs and "verificacion-tipos.sql" in _rr and 'con30 != (nm == "30")' in _rr and "docs/migracion-29/verificacion-posterior-29.sql" in _rs: ok("[recuperación] el ensayo y la recuperación valen para los estados 28, 29 y 30 (respaldos anteriores incluidos), rechazan la deriva entre historial y base y verifican los tipos cuando la 30 está")
    else: mal("[recuperación] el ensayo o la recuperación no admiten los tres estados (28, 29 y 30) o no detectan la deriva")
    _dk = [l for l in _rr.splitlines() if '"docker", "run"' in l]
    if len(_dk) == 1 and '"-p"' not in _dk[0] and "--rm" in _dk[0] and "secrets.token_hex" in _rr and "docker rm" not in _rr.replace('"docker", "rm"', "") and '"docker", "rm", "-f", s.nombre' in _rr and "el nombre del contenedor ya existe" in _rr and "el archivo de informe ya existe; no se sobrescribe" in _rr and "postgres:17" in _rr: ok("[recuperación] el modo Docker crea un contenedor postgres:17 NUEVO (nombre único, --rm) sin publicar puertos, no reutiliza nada existente, lo elimina al terminar y el informe en archivo nunca sobrescribe otro")
    else: mal("[recuperación] el modo Docker podría publicar puertos, reutilizar un contenedor o sobrescribir un informe")
    _ft3 = open(".github/workflows/fel-tests.yml", encoding="utf-8").read() if os.path.exists(".github/workflows/fel-tests.yml") else ""
    _tt = open("fel/tools/test-respaldo-nexa-demo.sh", encoding="utf-8").read()
    if 'REC_PG=--docker' in _tt and 'en CI Docker debe estar disponible' in _tt and "test-respaldo-nexa-demo.sh" in _ft3: ok("[recuperación] el modo Docker se prueba de verdad en el CI (donde Docker es obligatorio) con el servidor R2 falso y datos de prueba")
    else: mal("[recuperación] el modo Docker no se prueba en el CI")
    if _ps and "AsSecureString" in _ps and "ZeroFreeBSTR" in _ps and "finally" in _ps and 'Remove-Item "Env:$v"' in _ps and not re.search(r"Write-(Host|Output)[^\n]*(\$env:R2|\$Clave\b|\$seguro)|Get-Content[^\n]*\$Clave|AGE-SECRET-KEY", _ps): ok("[recuperación] el envoltorio de PowerShell pide el secreto sin mostrarlo, lo borra de la sesión al terminar y no lee ni imprime la clave privada")
    else: mal("[recuperación] el envoltorio de PowerShell podría exponer credenciales o la clave privada")
    if "\"xb\"" in _ru and "no se sobrescribe" in _ru and all(x in _dc for x in ("20261124-120509-b0bd6343", "Opción A", "Opción B", "recuperar-respaldo.ps1", "RECUPERACIÓN VERIFICADA: OK", "sin probar", "Docker Desktop", "informe de recuperación")): ok("[recuperación] la descarga nunca sobrescribe un archivo y el procedimiento documenta ambas opciones, el resultado esperado y lo que NO demuestra")
    else: mal("[recuperación] falta la descarga sin sobrescritura o el procedimiento documentado")
    # el script: solo lectura hacia nexa-demo y restauración solo hacia variables del destino local
    _lineas = [l for l in _rs.splitlines() if not l.lstrip().startswith("#")]
    _origen_escribe = [l for l in _lineas if re.search(r"src (pg_restore|createdb|dropdb)|src psql [^|]*\b(insert|update|delete|truncate|grant|revoke|alter|drop)\b", l, re.I)]
    _restores = [l for l in _lineas if re.search(r"\bpg_restore\b", l) and "--list" not in l and "--version" not in l and "command -v" not in l]
    _creadrop = [l for l in _lineas if re.search(r"(create|drop) database", l, re.I)]
    if not _origen_escribe and _restores and all(('"$DEST_DB"' in l) or ('-f "$T/' in l and "-d " not in l and "DEST" not in l and "ORIGEN" not in l) for l in _restores) and all('"$DEST_ADMIN"' in l for l in _creadrop) and not any("$ORIGEN" in l or "$HOST_BD" in l or "$U\"" in l for l in _restores + _creadrop): ok("[respaldo] el script solo restaura y crea/borra bases en el destino local ($DEST_DB / $DEST_ADMIN) y nunca dirige una escritura al origen")
    else: mal("[respaldo] el script podría restaurar o escribir en un destino que no es el local")
    if 'begin transaction read only" -c "$1" -c "rollback"' in _rs and "zz_nexa_prueba_escritura" in _rs and "--schema=public --schema=supabase_migrations" in _rs and "falla()" in _rs and "trap limpiar EXIT" in _rs and "shred -u" in _rs and '"${TMPDIR:-/tmp}/nexa-respaldo.XXXXXX"' in _rs and "chmod 700" in _rs: ok("[respaldo] el script lee el origen solo dentro de transacciones de solo lectura (con la escritura de prueba rechazada), falla ante diferencias y borra la copia temporal (fuera del espacio de trabajo, permisos 700) incluso si falla")
    else: mal("[respaldo] al script le falta la solo lectura demostrable, la falla ante diferencias o el borrado de la copia")
    if 'isolation level repeatable read read only' in _rs and "pg_export_snapshot()" in _rs and '--snapshot="$SNAP_ID"' in _rs and "cierra_snap" in _rs and _rs.index("pg_export_snapshot()") < _rs.index('--snapshot="$SNAP_ID"') and "SQL_CONTENIDO" in _rs and "SQL_ESTRUCTURA" in _rs and "INFO  el origen cambió DESPUÉS de la instantánea" in _rs: ok("[respaldo] consistencia: los conteos, el contenido, la estructura y el pg_dump leen UNA MISMA instantánea exportada (REPEATABLE READ, solo lectura); un cambio posterior se informa como legítimo y no se confunde con una restauración incorrecta")
    else: mal("[respaldo] el script no garantiza que conteos, contenido, estructura y pg_dump salgan de la misma instantánea")
    if all(x in _rs for x in ["'privilegio'", "'acl_defecto'", "'propietario'", "has_table_privilege(r, rel.oid, p)", "has_function_privilege(r, fn.oid, 'EXECUTE')", "has_schema_privilege(r, n.oid, p)", "has_sequence_privilege(r, rel.oid, p)", "'anon'", "'authenticated'", "'service_role'", "estructura, los propietarios o los permisos de lo restaurado NO coinciden", "LIMITACIONES de esta validación"]): ok("[respaldo] la restauración se compara en estructura, propietarios, ACL, privilegios por defecto y privilegios efectivos de anon/authenticated/service_role, y declara sus limitaciones")
    else: mal("[respaldo] falta la comparación de propietarios, privilegios o la declaración de limitaciones")
    _ac = open(".github/actions/postgresql-17/action.yml", encoding="utf-8").read() if os.path.exists(".github/actions/postgresql-17/action.yml") else ""; _in = open("fel/tools/instalar-postgresql-17.sh", encoding="utf-8").read() if os.path.exists("fel/tools/instalar-postgresql-17.sh") else ""
    if ('"hostaddr", "service"' in _rs or '"host", "hostaddr", "service"' in _rs) and 'p.hostname and any(k in q for k in ("host"' in _rs and 'pg_dump $VC no puede volcar un servidor PostgreSQL $VS' in _rs: ok("[respaldo] el destino rechaza parámetros que redirigen la conexión (host, hostaddr, service) y el script verifica que pg_dump no sea más viejo que el servidor")
    else: mal("[respaldo] falta endurecer el destino o comparar la versión del cliente con la del servidor")
    if "B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8" in _in and "signed-by=/usr/share/keyrings/pgdg.gpg" in _in and "MAYOR=17" in _in and "verificar_huella" in _in and "verificar_instalacion" in _in and "create_main_cluster = false" in _in and "https://apt.postgresql.org/pub/repos/apt" in _in and not re.search(r"curl[^\n]*\|\s*(sudo\s+)?(ba)?sh|apt-key|--allow-unauthenticated|trusted=yes|--force-yes", _in): ok("[respaldo] PostgreSQL 17 se instala del repositorio oficial con la huella de la clave verificada, apt con «signed-by», versión mayor fijada, sin clúster automático y herramientas comprobadas (sin curl|sh, apt-key ni paquetes sin firma)")
    else: mal("[respaldo] la instalación de PostgreSQL 17 no verifica la huella de la clave, la firma o la versión")
    if 'instalar-postgresql-17.sh' in _ac and "secrets." not in _ac and "PGBIN=" in _ac and 'servidor' in _ac: ok("[respaldo] la acción local solo llama al instalador verificado, no recibe secretos y deja PGBIN para los pasos siguientes")
    else: mal("[respaldo] la acción local de PostgreSQL 17 no es la prevista")
    _ft = yaml.safe_load(open(".github/workflows/fel-tests.yml", encoding="utf-8").read()); _pasos = _ft["jobs"]["funcion"]["steps"] if "funcion" in _ft["jobs"] else next(j for j in _ft["jobs"].values() if any("test-respaldo-nexa-demo.sh" in str(x.get("run", "")) for x in j["steps"]))["steps"]
    _i = [k for k, x in enumerate(_pasos) if "test-respaldo-nexa-demo.sh" in str(x.get("run", ""))]
    if len(_i) == 1 and _i[0] == len(_pasos) - 1 and _pasos[_i[0] - 1].get("uses") == "./.github/actions/postgresql-17" and _pasos[_i[0] - 1].get("with", {}).get("servidor") == "true" and not any(x.get("continue-on-error") or "|| true" in str(x.get("run", "")) for x in _pasos[-2:]): ok("[respaldo] en el CI la prueba del respaldo va al FINAL del trabajo, tras instalar PostgreSQL 17 con servidor, sin continue-on-error ni «|| true» (un fallo no deja sin ejecutar los demás pasos ni se oculta)")
    else: mal("[respaldo] la prueba del respaldo en el CI no está al final del trabajo, no instala PostgreSQL 17 con servidor o se puede ignorar")
    if "/usr/lib/postgresql/16" not in open("fel/tools/test-respaldo-nexa-demo.sh", encoding="utf-8").read() and "detectar_pg" in open("fel/tools/test-respaldo-nexa-demo.sh", encoding="utf-8").read(): ok("[respaldo] la prueba no depende de una ruta fija de PostgreSQL 16: detecta la versión instalada y exige initdb, pg_ctl, psql, pg_dump y pg_restore (y no se omite si faltan)")
    else: mal("[respaldo] la prueba del respaldo depende de una ruta fija de PostgreSQL")
    if not re.search(r'echo[^\n|]*\$\{?(CLAVE_URL|CLAVE_BD|FEL_DEMO_BD_URL|TOKEN|SUPABASE_ACCESS_TOKEN)\b', "\n".join(l for l in _lineas if "::add-mask::" not in l and "enmascarar" not in l)): ok("[respaldo] ninguna salida del script imprime la contraseña, la cadena de conexión ni el token")
    else: mal("[respaldo] una salida del script imprime un secreto")
else: mal("[respaldo] faltan el flujo o el script de respaldo")

# ---- ensayo 1E (proyecto de pruebas aislado «nexa-fel-test»): entorno y secretos PROPIOS; jamás los de la demostración ni sus entornos
EN = ".github/workflows/ensayo-1e.yml"
if os.path.exists(EN):
    wen = yaml.safe_load(open(EN, encoding="utf-8").read()); tx = open(EN, encoding="utf-8").read(); dis = wen.get(True, wen.get("on")); jb = wen["jobs"]; j1 = next(iter(jb.values()))
    if set(dis) == {"workflow_dispatch"} and len(jb) == 1: ok("[ensayo-1e] solo manual (workflow_dispatch) y un único trabajo")
    else: mal("[ensayo-1e] debe ser solo workflow_dispatch con un único trabajo")
    if j1.get("environment") == "ensayo-1e" and "demo-privada" not in tx: ok("[ensayo-1e] entorno protegido propio «ensayo-1e» (y nunca demo-privada)")
    else: mal("[ensayo-1e] debe usar environment: ensayo-1e y no mencionar demo-privada")
    if "refs/heads/fel-proveedores-diseno" in str(j1.get("if", "")): ok("[ensayo-1e] solo corre desde la rama fija")
    else: mal("[ensayo-1e] falta la restricción de rama")
    sec = set(re.findall(r"secrets\.([A-Za-z0-9_]+)", tx)); codigo_tx = "\n".join(l for l in tx.splitlines() if not l.lstrip().startswith("#"))   # los comentarios pueden nombrar a la demostración; el código, no
    if sec and all(n.startswith("ENSAYO_") for n in sec) and "DEMO_" not in codigo_tx and "nexa-demo" not in codigo_tx: ok(f"[ensayo-1e] los {len(sec)} secretos tienen prefijo ENSAYO_ y no se menciona ningún secreto DEMO_ ni nexa-demo")
    else: mal(f"[ensayo-1e] secretos fuera de ENSAYO_ o referencias a la demostración: {sorted(n for n in sec if not n.startswith('ENSAYO_'))}")
    if "secrets." not in str(j1.get("env", "")) and [s.get("name") for s in j1["steps"] if "secrets." in str(s.get("env", "")) or "secrets." in str(s.get("with", ""))] == ["Ejecutar el ensayo"]: ok("[ensayo-1e] los secretos solo se inyectan en el paso «Ejecutar el ensayo» (ni acciones de terceros ni nivel de trabajo)")
    else: mal("[ensayo-1e] secretos en pasos no permitidos")
    if "ENSAYAR-EN-NEXA-FEL-TEST" in tx and "inputs.confirmar" in tx: ok("[ensayo-1e] aplicar/probar exigen la confirmación literal")
    else: mal("[ensayo-1e] falta la confirmación explícita")
    if "upload-artifact" not in tx and "::add-mask" not in tx and "echo ${{ secrets" not in tx and "set -x" not in tx: ok("[ensayo-1e] sin artefactos, sin eco de secretos y sin trazas de comandos")
    else: mal("[ensayo-1e] un paso podría exponer secretos")
    sh = open("fel/tools/ensayo-1e.sh", encoding="utf-8").read()
    if "set -x" not in sh and not re.search(r'echo[^\n]*\$\{?ENSAYO_(URL|CLAVE)', sh) and "FEL_DEMO_PROYECTO_REF" in sh: ok("[ensayo-1e] el script no imprime cadenas de conexión ni contraseñas y se niega ante el proyecto de la demostración")
    else: mal("[ensayo-1e] el script podría imprimir secretos o no se protege de nexa-demo")
else: mal("[ensayo-1e] falta el flujo")
# ---- fel-demo-navegador.yml: vista previa SIMULADA en Cloudflare Pages (solo manual; el despliegue exige confirmación literal, entorno protegido y rama que no sea la de producción)
_dn = open(DN, encoding="utf-8").read(); _y = yaml.safe_load(_dn) if "yaml" in globals() else None
import re as _re
_on = (_y or {}).get(True, (_y or {}).get("on", {})) if _y else {}
if _y and set(_on.keys()) <= {"workflow_dispatch", "push"} and "workflow_dispatch" in _on and (_on.get("push", {}).get("paths") in (None, [".github/workflows/fel-demo-navegador.yml"])): ok("[demo-navegador] solo manual (el único push es de registro, limitado a este archivo)")
else: mal("[demo-navegador] solo debe ser manual (push únicamente de registro, limitado a su archivo)")
_jd = (_y or {}).get("jobs", {}).get("desplegar", {}) if _y else {}
if _jd.get("environment") == "demo-privada" and "PUBLICAR-VISTA-PREVIA" in str(_jd.get("if", "")): ok("[demo-navegador] el despliegue exige el entorno protegido demo-privada y la confirmación literal")
else: mal("[demo-navegador] «desplegar» debe exigir environment demo-privada y PUBLICAR-VISTA-PREVIA")
if (_y or {}).get("permissions") == {"contents": "read"}: ok("[demo-navegador] permisos mínimos: solo contents: read")
else: mal("[demo-navegador] permisos mínimos: solo contents: read")
_cons = (_y or {}).get("jobs", {}).get("construir", {}) if _y else {}
if "DEMO_" not in str(_cons): ok("[demo-navegador] el trabajo de construcción y pruebas no recibe ningún secreto DEMO_")
else: mal("[demo-navegador] «construir» no debe usar secretos DEMO_")
if _re.search(r"main|master|production", _dn) and "se niega" in _dn: ok("[demo-navegador] se niega a publicar en la rama de producción del proyecto (y en main/master/production)")
else: mal("[demo-navegador] debe negarse a publicar en la rama de producción")
if "supabase" not in _dn.lower().replace("sin supabase", ""): ok("[demo-navegador] no usa Supabase ni nexa-demo")
else: mal("[demo-navegador] no debe usar Supabase")

sys.exit(1 if fallos else 0)

