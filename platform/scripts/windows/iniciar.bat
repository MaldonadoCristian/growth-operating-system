@echo off
rem Bluemoney Creative OS en esta PC: panel + agentes + produccion de videos.
rem Cerrar las dos ventanas negras apaga todo.
setlocal
set REPO=%~dp0..\..\..
cd /d "%REPO%\platform\apps\api"
start "Bluemoney - panel y agentes" cmd /k node --env-file="%REPO%\platform\.env" dist\main.js
cd /d "%REPO%"
start "Bluemoney - videos" cmd /k python -m gos core-worker --interval 30
timeout /t 5 /nobreak >nul
start "" http://localhost:3000/panel
