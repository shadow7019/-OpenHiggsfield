@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo ERROR: Node.js 22.18 or newer is required to run OpenHiggsfield.
  echo Download it from https://nodejs.org and then double-click this file again.
  echo.
  pause
  exit /b 1
)

node "%~dp0bootstrap.mjs" %*
if errorlevel 1 (
  echo.
  echo OpenHiggsfield encountered an error. Review the message above.
  echo.
  pause
  exit /b 1
)
