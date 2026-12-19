@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 18 or newer first. & pause & exit /b 1)
node tools\stage.mjs --open
if errorlevel 1 pause
