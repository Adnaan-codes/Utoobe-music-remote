@echo off
title YTM Remote Launcher
cd /d "%~dp0"

where node >nul 2>nul || (echo Node.js 18 or newer is required. Get it from https://nodejs.org & pause & exit /b 1)
where cloudflared >nul 2>nul || (echo cloudflared is required. Install it with: winget install Cloudflare.cloudflared & pause & exit /b 1)

if not exist node_modules (
  echo Installing dependencies, first run only...
  call npm install --omit=dev
)

rem ---- Control token: chosen once, then saved in token.txt ----
rem To change it later, delete token.txt and run this again.
if exist token.txt goto have_token

echo.
echo First-time setup: choose a control token. It works like a password
echo for your remote, so make it hard to guess.
echo Use at least 8 letters, numbers, - or _ . Press Enter for a random one.
echo.

:ask_token
set "NEWTOKEN="
set /p "NEWTOKEN=Token: "
if not defined NEWTOKEN (
  for /f %%T in ('powershell -NoProfile -Command "[guid]::NewGuid().ToString('N')"') do set "NEWTOKEN=%%T"
  goto save_token
)
echo "%NEWTOKEN%"| findstr /r /c:"^\"[A-Za-z0-9_-][A-Za-z0-9_-]*\"$" >nul || (echo Only letters, numbers, - and _ are allowed. & goto ask_token)
if "%NEWTOKEN:~7,1%"=="" (echo Too short, use at least 8 characters. & goto ask_token)

:save_token
>token.txt echo %NEWTOKEN%

:have_token
set /p CONTROL_TOKEN=<token.txt
rem ------------------------------------------------------------

echo Starting server...
start "YTM Remote Server" cmd /k npm start

echo Starting Cloudflare tunnel...
if exist tunnel.log del tunnel.log
start "Cloudflare Tunnel" /min cmd /c "cloudflared tunnel --url http://localhost:3000 2> tunnel.log"

echo Waiting for the tunnel address (up to 40 seconds)...
set "TUNNEL_URL="
for /f "usebackq delims=" %%U in (`powershell -NoProfile -Command "$u=$null; for($i=0; $i -lt 40 -and -not $u; $i++){ Start-Sleep 1; if(Test-Path tunnel.log){ $m=Select-String -Path tunnel.log -Pattern 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' -List; if($m){ $u=$m.Matches[0].Value } } }; $u"`) do set "TUNNEL_URL=%%U"

echo.
if not defined TUNNEL_URL (
  echo Could not find the tunnel address.
  echo Check tunnel.log, and make sure cloudflared is installed and on your PATH.
  echo.
  pause
  exit /b 1
)

echo|set /p="%TUNNEL_URL%"|clip

echo ==================================================
echo   YTM Remote is running
echo.
echo   Server address:
echo   %TUNNEL_URL%
echo.
echo   Control token:
echo   %CONTROL_TOKEN%
echo ==================================================
echo.
echo The server address has been copied to your clipboard.
echo Enter both on your phone's remote page.
echo Leave the "YTM Remote Server" and "Cloudflare Tunnel" windows open.
echo Close them to stop everything.
echo.
pause
