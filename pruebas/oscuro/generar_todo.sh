#!/bin/bash
# Regenera las hojas oscuras de todas las apps (descubre solas las que cargan apple/tema.js).
set -e; cd "$(dirname "$0")/../.."; python3 pruebas/oscuro/generar_todo.py
