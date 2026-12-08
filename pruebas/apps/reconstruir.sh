#!/usr/bin/env bash
# Rehace nexa/index.html v575 desde la versión publicada (origin/main) + integrar.py
set -e; cd "$(dirname "$0")/../.."
git show origin/main:nexa/index.html > nexa/index.html
python3 pruebas/apps/integrar.py
python3 - <<'PY'
f='nexa/index.html';s=open(f,encoding='utf-8').read();old="const APP_VER='v574';";assert s.count(old)==1
s=s.replace(old,"/* v575 · Apps estilo lanzador: pantalla «Apps» con mosaicos (2+ apps; Gastos, Dar acceso y Panel CORE solo creador), botón «Planes ▾» para cambiar de app y menú Perfil (Avisos, Instalar, Seguridad, Salir). Sin consultas nuevas. */\nconst APP_VER='v575';");open(f,'w',encoding='utf-8').write(s)
PY
