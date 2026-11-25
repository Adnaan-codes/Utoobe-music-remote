@echo off
title YTM Remote Launcher
cd /d "%~dp0"

rem ---- EDIT THIS if you want a different token ----
set "CONTROL_TOKEN=k9szep5lvrdnu1ifytcxm04bjh2wag83"
rem -------------------------------------------------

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
echo Leave the "YTM Remote Server" and "Cloudflare Tunnel" windows open.
echo Close them to stop everything.
echo.
pause
