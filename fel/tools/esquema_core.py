#!/usr/bin/env python3
"""Transforma el SQL de NEXA FEL (esquemas public y api) a los esquemas propios dentro de CORE (fel y fel_api).
No toca el rol PUBLIC («from public», «to public»). Uso: esquema_core.py <archivo>... (reescribe en el lugar)."""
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
    (re.compile(r"'api'"), "'fel_api'"),
]
ROL = re.compile(r"(privilege\s*\(\s*)'public'", re.I)   # el rol PUBLIC como texto (has_*_privilege('public', …)) no es el esquema
def transformar(t: str) -> str:
    t = ROL.sub(lambda m: m.group(1) + "'\x00ROL_PUBLIC\x00'", t)
    for r, s in REGLAS: t = r.sub(s, t)
    return t.replace("'\x00ROL_PUBLIC\x00'", "'public'")
if __name__ == '__main__':
    for p in sys.argv[1:]:
        t = open(p, encoding='utf-8').read(); n = transformar(t)
        if n != t: open(p, 'w', encoding='utf-8').write(n)
