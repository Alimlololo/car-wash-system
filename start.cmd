@echo off
setlocal
chcp 65001 >nul
set "SRC=%~dp0."
set "APP=%LOCALAPPDATA%\carwash\app"
where node >nul 2>nul || (echo Node.js is not installed. Install version 22 or newer from https://nodejs.org & pause & exit /b 1)
rem The working copy lives outside OneDrive so thousands of library files are not synced.
robocopy "%SRC%" "%APP%" /E /XD node_modules .next .git .claude /XF next-env.d.ts *.zip /NFL /NDL /NJH /NJS /NP >nul
set RC=%ERRORLEVEL%
if %RC% GEQ 8 (echo Could not copy the app to %APP% & pause & exit /b 1)
cd /d "%APP%"
rem Robocopy bit 1 means files were copied; other bits only report extra files in the working copy.
set /a CHANGED=%RC% %% 2
if %CHANGED%==1 if exist .next rmdir /s /q .next
if %CHANGED%==1 goto install
if exist node_modules\.ready goto build
:install
call npm ci || (pause & exit /b 1)
echo ok> node_modules\.ready
:build
if not exist .next\BUILD_ID call npm run build || (pause & exit /b 1)
start "" /min cmd /c "ping -n 9 127.0.0.1 >nul & start http://localhost:3000"
call npm run local
pause
