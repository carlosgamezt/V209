#!/usr/bin/env python3
"""Revisión estática del flujo core-verificacion-real.yml: solo manual, con entorno de aprobación, solo main, sin interpolación en scripts, sin imprimir secretos, destino fijo."""
import re, sys, yaml
f = '.github/workflows/core-verificacion-real.yml'; t = open(f).read(); y = yaml.safe_load(t); fallos = 0
def ok(c, m):
    global fallos
    print(('OK    ' if c else 'FALLO ') + m); fallos += 0 if c else 1
on = y.get(True) or y.get('on')
ok(list(on.keys()) == ['workflow_dispatch'], 'se dispara solo a mano (workflow_dispatch), nunca por push ni programación')
j = y['jobs']['ejecutar']
ok(j.get('environment') == 'core-verificacion-real', 'el trabajo exige el entorno de aprobación manual «core-verificacion-real»')
ok("refs/heads/main" in j.get('if', ''), 'solo se ejecuta desde la rama main (una rama modificada no puede usar los secretos)')
ok(y['permissions'] == {'contents': 'read'}, 'permisos mínimos del token (solo lectura del repositorio)')
runs = [s.get('run', '') for s in j['steps']]
ok(not any('${{' in r for r in runs), 'ningún script interpola expresiones ${{ }} (sin inyección: los valores entran por variables de entorno)')
ok('service_role' not in t.lower() and 'SERVICE_ROLE' not in t, 'no usa la clave service_role')
ok(all(not re.search(r'echo[^\n]*\$\{?(A_PASS|B_PASS|SUPABASE_ACCESS_TOKEN)', '\n'.join(l for l in r.split('\n') if 'add-mask' not in l)) for r in runs), 'ningún script imprime contraseñas ni el token')
ok(any('add-mask' in r for r in runs), 'enmascara las contraseñas explícitamente además del enmascarado de GitHub')
ok('znicbyzszdztwyecydbl' in t and 'no corresponde a pa carlos' in t, 'comprueba que el destino es SOLO el proyecto pa carlos antes de actuar')
ok(len(re.findall(r'supabase/(propuestas/core|consultas)/[a-z_]+\.sql', t)) >= 3 and 'Archivo no permitido' in t, 'solo ejecuta archivos SQL fijos de una lista cerrada')
secretos = set(re.findall(r'secrets\.([A-Z_]+)', t)); ok(secretos == {'SUPABASE_ACCESS_TOKEN', 'SUPABASE_PROJECT_REF', 'CORE_PRUEBA_A_PASS', 'CORE_PRUEBA_B_PASS'}, 'usa únicamente 4 secretos: ' + ', '.join(sorted(secretos)))
sys.exit(1 if fallos else 0)
