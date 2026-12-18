@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Instala Node.js 24 o superior y vuelve a abrir este archivo.
  pause
  exit /b 1
)
where pnpm.cmd >nul 2>nul
if errorlevel 1 (
  echo No se encontro pnpm. Instalalo desde una terminal con npm install -g pnpm
  pause
  exit /b 1
)
call pnpm install --frozen-lockfile
if errorlevel 1 (
  echo No se pudo preparar el proyecto.
  pause
  exit /b 1
)
echo Abre http://127.0.0.1:5173/gela-pack/ en Chrome.
call pnpm dev
pause
