#!/usr/bin/env python3
"""Revisión estática del flujo core-validacion-real.yml: solo manual y desde main, permisos mínimos, sin interpolación en scripts, sin imprimir credenciales, destino fijo, archivos SQL fijos y retiro SIEMPRE al final."""
import re, sys, yaml
f = '.github/workflows/core-validacion-real.yml'; t = open(f).read(); y = yaml.safe_load(t); fallos = 0
def ok(c, m):
    global fallos
    print(('OK    ' if c else 'FALLO ') + m); fallos += 0 if c else 1
on = y.get(True) or y.get('on')
ok(list(on.keys()) == ['workflow_dispatch'], 'se dispara solo a mano (workflow_dispatch), nunca por push ni programación')
j = y['jobs']['validar']; pasos = j['steps']
ok("refs/heads/main" in j.get('if', ''), 'solo se ejecuta desde la rama main (una rama modificada no puede usar los secretos)')
ok(y['permissions'] == {'contents': 'read'}, 'permisos mínimos del token (solo lectura del repositorio)')
runs = [s.get('run', '') for s in pasos]
ok(not any('${{' in r for r in runs), 'ningún script interpola expresiones ${{ }} (sin inyección: los valores entran por variables de entorno)')
ok('service_role' not in t.lower(), 'no usa la clave de servicio')
ok(all(not re.search(r'echo[^\n]*\$\{?[A-Z_]*PASS|echo[^\n]*\$\{?SUPABASE_ACCESS_TOKEN', '\n'.join(l for l in r.split('\n') if 'add-mask' not in l and 'GITHUB_ENV' not in l)) for r in runs), 'ningún script imprime contraseñas ni el token')
ok(any('add-mask' in r for r in runs), 'enmascara cada contraseña generada')
ok('znicbyzszdztwyecydbl' in t and 'no corresponde a pa carlos' in t, 'comprueba que el destino es SOLO el proyecto pa carlos antes de actuar')
ok('Archivo no permitido' in t and len(re.findall(r'validacion_(retirar|datos)\.sql', t)) >= 2, 'solo ejecuta archivos SQL fijos de una lista cerrada')
secretos = set(re.findall(r'secrets\.([A-Z_]+)', t)); ok(secretos == {'SUPABASE_ACCESS_TOKEN', 'SUPABASE_PROJECT_REF'}, 'usa únicamente 2 secretos (los que ya usan los flujos de publicación): ' + ', '.join(sorted(secretos)))
ult = pasos[-1]; ok(ult.get('if') == 'always()' and 'validacion_retirar.sql' in ult['run'] and 'Quedan residuos' in ult['run'], 'el último paso retira SIEMPRE lo creado (también si la validación falla) y falla si queda algún residuo')
ok(any('validacion_retirar.sql' in s.get('run', '') for s in pasos[:-1]), 'antes de crear nada retira restos de ejecuciones anteriores')
sys.exit(1 if fallos else 0)
