#!/usr/bin/env python3
"""Transforma el SQL de NEXA FEL (esquemas public y api) a los esquemas propios dentro de CORE (fel y fel_api).
No toca el rol PUBLIC («from public», «to public»). Uso: esquema_core.py [--ts] <archivo>... (reescribe en el lugar).
Con --ts (código del servidor, TypeScript): solo el esquema public → fel en el SQL de las cadenas ('public.x', 'public', "public");
NO toca «api.» (en TS hay variables «api») ni «public» de TypeScript (constructor(public x…)): el perfil de la Data API se fija con FEL_DATA_API_ESQUEMA=fel_api."""
import re, sys
REGLAS = [
    (re.compile(r'(?<![\w."])public\.'), 'fel.'),
    (re.compile(r'"public"\.'), '"fel".'),
    (re.compile(r'(?<![\w."])public\\\.'), r'fel\\.'),   # dentro de expresiones regulares de las pruebas: public\.
    (re.compile(r'(?<![\w./\-"])api\\\.'), r'fel_api\\.'),
    (re.compile(r'\bschema(\s+(?:if\s+(?:not\s+)?exists\s+)?)public\b', re.I), r'schema\1fel'),
    (re.compile(r"'public'"), "'fel'"),
    (re.compile(r'(search_path\s*(?:=|to)\s*)public\b', re.I), r'\1fel'),
    (re.compile(r'(search_path\s*(?:=|to)\s*[^;\n]*?,\s*)public\b', re.I), r'\1fel'),
    (re.compile(r'(?<![\w./\-"])api\.'), 'fel_api.'),
    (re.compile(r'\bschema(\s+(?:if\s+(?:not\s+)?exists\s+)?)api\b', re.I), r'schema\1fel_api'),
    # 'api' como NOMBRE DE ESQUEMA solamente (el valor 'api' de bolson_extractos.fuente es un dato y NO se toca)
    (re.compile(r"'api'(?=\s*::\s*regnamespace)"), "'fel_api'"),
    (re.compile(r"(to_regnamespace\(\s*)'api'"), r"\1'fel_api'"),
    (re.compile(r"(schema_privilege\(\s*[^,()]+,\s*)'api'"), r"\1'fel_api'"),
    (re.compile(r"\b((?:n\.)?(?:nspname|schemaname|table_schema|routine_schema|schema_name)\s*=\s*)'api'"), r"\1'fel_api'"),
    (re.compile(r"\b((?:n\.)?(?:nspname|schemaname|table_schema|routine_schema|schema_name)\s+in\s*\()([^)]*)\)"), lambda m: m.group(1) + m.group(2).replace("'api'", "'fel_api'") + ")"),
]
REGLAS_TS = [
    (re.compile(r'(?<![\w."])public\.(?=[a-z_$])'), 'fel.'),
    (re.compile(r"'public'"), "'fel'"),
    (re.compile(r'"public"'), '"fel"'),
    (re.compile(r'(?<![\w."])public\\\.'), r'fel\\.'),   # public\. dentro de expresiones regulares
    (re.compile(r"'api'(?=\s*::\s*regnamespace)"), "'fel_api'"),            # SQL de catálogo dentro del TS
    (re.compile(r"(to_regnamespace\(\s*)'api'"), r"\1'fel_api'"),
    (re.compile(r'("(?:content|accept)-profile"\s*:\s*)"api"'), r'\1"fel_api"'),   # peticiones directas a la Data API (pruebas)
]
def transformar_ts(t: str) -> str:
    for r, s in REGLAS_TS: t = r.sub(s, t)
    return t
ROL = re.compile(r"(privilege\s*\(\s*)'public'", re.I)   # el rol PUBLIC como texto (has_*_privilege('public', …)) no es el esquema
def transformar(t: str) -> str:
    t = ROL.sub(lambda m: m.group(1) + "'\x00ROL_PUBLIC\x00'", t)
    for r, s in REGLAS: t = r.sub(s, t)
    return t.replace("'\x00ROL_PUBLIC\x00'", "'public'")
if __name__ == '__main__':
    ts = '--ts' in sys.argv[1:]; f = transformar_ts if ts else transformar
    for p in [a for a in sys.argv[1:] if a != '--ts']:
        t = open(p, encoding='utf-8').read(); n = f(t)
        if n != t: open(p, 'w', encoding='utf-8').write(n)
