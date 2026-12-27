@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

:: Windows may attach Mark-of-the-Web to launcher scripts after downloading.
:: Remove it once so future launches do not show the publisher prompt.
set "GV_SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Unblock-File -LiteralPath $env:GV_SELF -ErrorAction SilentlyContinue; $root=Split-Path -Parent $env:GV_SELF; Get-ChildItem -LiteralPath (Join-Path $root 'scripts') -File -Recurse -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue" >nul 2>nul

where node >nul 2>nul
if errorlevel 1 (
  echo [GVScraper] Node.js 22.5 or newer is required.
  echo Download: https://nodejs.org/
  pause
  exit /b 1
)
if not exist "scripts\gvscraper-tray.vbs" (
  echo [GVScraper] Missing scripts\gvscraper-tray.vbs; starting in console mode...
  node src\server.js %*
  exit /b %errorlevel%
)
wscript.exe "%~dp0scripts\gvscraper-tray.vbs" %*
if errorlevel 1 (
  echo [GVScraper] Tray launcher failed; starting in console mode...
  node src\server.js %*
)
exit /b 0
