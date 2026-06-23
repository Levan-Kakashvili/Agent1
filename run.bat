@echo off
rem ============================================================
rem  Agent1 - Control Room launcher (Windows)
rem
rem  Runs the dashboard server in THIS window and opens your
rem  browser to it. Each project is built under  .\projects\<name>\
rem
rem  Env overrides:  set CLAUDE_MODEL=opus   set MAX_ITERS=100   set PORT=4505
rem ============================================================
setlocal
set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
if "%PORT%"=="" set "PORT=4505"

rem --- first-run requirement check / auto-install (separate file) ---
call "%SCRIPT_DIR%\setup.bat"
set "SETUP_RC=%ERRORLEVEL%"
if not "%SETUP_RC%"=="0" (
  echo.
  pause
  exit /b %SETUP_RC%
)

echo ------------------------------------------------------------
echo   Agent1 Control Room
echo ------------------------------------------------------------
echo   A browser tab should open automatically in a moment.
echo   If it does NOT, copy this address into your browser:
echo.
echo         http://127.0.0.1:%PORT%/
echo.
echo   Projects are built under: %SCRIPT_DIR%\projects
echo   KEEP THIS WINDOW OPEN while you work.
echo   To shut down: press Ctrl+C here, or just close this window.
echo ------------------------------------------------------------
echo.

node "%SCRIPT_DIR%\server.js"

echo.
echo ============================================================
echo   The Control Room server has STOPPED.
echo   - If you pressed Ctrl+C or closed the dashboard, this is normal.
echo   - If it stopped on its own, the log is here:
echo         %SCRIPT_DIR%\server.log
echo ============================================================
if exist "%SCRIPT_DIR%\server.log" (
  echo   --- last lines of server.log ---
  powershell -NoProfile -Command "Get-Content -Tail 15 '%SCRIPT_DIR%\server.log'" 2>nul
)
echo.
pause
endlocal
