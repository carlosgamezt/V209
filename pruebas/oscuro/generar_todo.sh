#!/bin/bash
# Modo oscuro: rehace las hojas oscuras de cada app desde sus hojas claras actuales.
# Volver a correr cada vez que cambie el estilo claro de una app. Uso: bash pruebas/oscuro/generar_todo.sh
set -e; cd "$(dirname "$0")/../.."; O=pruebas/oscuro; A=nexa/apple; G="python3 $O/generar.py"
$G $A/oscuro-sistegua.css nexa/index.html +$O/base-comun.css +$O/base-sg.css
(cd $A && python3 ../../$O/generar.py oscuro-hotel.css nexa-apple-v48.css hotel.css nexa-apple-fijo.css ../hotel.html +../../$O/base-comun.css +../../$O/base-hotel.css)
$G $A/oscuro-core.css nexa/core.html +$O/base-comun.css +$O/base-core.css
$G $A/oscuro-gastos.css nexa/gastos.html +$O/base-comun.css +$O/base-gastos.css
ls -la $A/oscuro-*.css
