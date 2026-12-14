@echo off
cd /d "%~dp0app"
if not exist node_modules call npm install
call npm run agent -- BTC ETH --settle
pause
