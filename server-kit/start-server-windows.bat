@echo off
chcp 65001 >nul
rem Sonora Server на Windows-компьютере (круглосуточный ПК друга / домашний сервер).
rem Нужен Node.js LTS: https://nodejs.org
cd /d "%~dp0.."
where cargo >nul 2>nul || (echo Установи Rust с https://rustup.rs/ & pause & exit /b 1)
where node >nul 2>nul || (echo Установи Node.js LTS с https://nodejs.org & pause & exit /b 1)
cargo build --release --locked || (pause & exit /b 1)
netsh advfirewall firewall show rule name="Sonora Server" >nul 2>nul || netsh advfirewall firewall add rule name="Sonora Server" dir=in action=allow protocol=TCP localport=8787 >nul 2>nul
set PORT=8787
set HOST=0.0.0.0
set DATA=%~dp0sonora-data
echo Адреса для друзей (один из них):
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do echo    http://%%a:8787
echo Не закрывай это окно — пока оно открыто, сервер работает.
:loop
node server\sonora-server.js
echo Сервер остановился, перезапуск через 3 секунды...
timeout /t 3 >nul
goto loop
