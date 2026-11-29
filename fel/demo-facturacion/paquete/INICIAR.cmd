@echo off
title NEXA FEL - demostracion SIMULADA
echo Iniciando NEXA FEL (demostracion SIMULADA, sin valor fiscal)...
echo La primera vez tarda unos segundos. Se abrira el navegador. Para salir, cierra esta ventana.
echo.
set FEL_CORREO=simulado
"%~dp0nexa-fel-demo.exe" --abrir
pause
