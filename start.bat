@echo off
cd /d "%~dp0"

REM === locate Python interpreter (portable / migratable, no hardcoded paths) ===
set "PY="
where py >nul 2>nul && set "PY=py"
if not defined PY (
  where python >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo [ERROR] Python not found. Install Python 3.10+ and enable "Add to PATH".
  pause
  exit /b 1
)

REM === install dependencies on first run (silent if already satisfied) ===
echo Checking dependencies...
%PY% -m pip install -q -r requirements.txt 2>nul

set "PORT=5000"

REM === if a server is already listening on the port, just open the browser ===
powershell -NoProfile -Command "try{$c=New-Object System.Net.Sockets.TcpClient('127.0.0.1',%PORT%);$c.Close();exit 0}catch{exit 1}"
if %errorlevel%==0 (
  echo Server already running. Opening browser...
  start "" "http://127.0.0.1:%PORT%/"
  goto :eof
)

REM === start server in a minimized window (close that window to stop) ===
echo Starting Perler Pattern Maker...
start "PerlerPatternMaker" /min %PY% app.py

REM === wait until the port is ready, then open the browser ===
:wait
powershell -NoProfile -Command "try{$c=New-Object System.Net.Sockets.TcpClient('127.0.0.1',%PORT%);$c.Close();exit 0}catch{exit 1}"
if %errorlevel%==0 goto :open
timeout /t 1 /nobreak >nul
goto :wait

:open
echo Server ready. Opening browser...
start "" "http://127.0.0.1:%PORT%/"
echo Tip: close the minimized server window to stop the service.
goto :eof
