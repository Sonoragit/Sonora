@echo off
chcp 65001 >nul
title Сборка установщика Sonora
cd /d "%~dp0"
echo.
echo   === Сборка установщика Sonora ===
echo.
where cargo >nul 2>nul || (echo Установи Rust с https://rustup.rs/ & pause & exit /b 1)
where node >nul 2>nul
if errorlevel 1 (
  echo [!] Не найден Node.js. Сейчас откроется сайт — скачай версию LTS, установи и запусти этот файл снова.
  start https://nodejs.org/
  pause
  exit /b 1
)
echo [1/2] Установка зависимостей...
call npm install
if errorlevel 1 ( echo [!] Не удалось установить зависимости. Проверь интернет и попробуй ещё раз. & pause & exit /b 1 )
echo.
echo [2/2] Сборка установщика...
echo      Если увидишь строку "downloading" — идёт загрузка Electron (~115 МБ).
echo      Это только в первый раз, дальше берётся из кэша. Окно не закрывай.
echo.
call npm run dist
if errorlevel 1 ( echo [!] Сборка не удалась — пришли скриншот ошибки выше. & pause & exit /b 1 )
echo.
echo   Готово! Установщик: dist\Sonora-Setup-1.0.0.exe
start "" "%~dp0dist"
pause
