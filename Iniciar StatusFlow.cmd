@echo off
title StatusFlow
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
if not exist "node_modules" (
  echo Instalando dependencias pela primeira vez...
  call npm install
)
echo Iniciando StatusFlow...
call npx electron .
