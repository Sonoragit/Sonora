@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Установи Node.js LTS с https://nodejs.org & start https://nodejs.org/ & pause & exit /b 1)
if not exist node_modules call npm install
if not exist node_modules\electron\dist call node node_modules\electron\install.js
call npm start
