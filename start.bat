@echo off
title Finora
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed. Download the LTS version from https://nodejs.org
  echo  then double-click this file again.
  echo.
  pause
  exit /b 1
)
echo Starting Finora... a browser tab will open automatically.
node dist\server.cjs %*
pause
