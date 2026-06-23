@echo off
rem ============================================================
rem  setup.bat - first-run requirement check & auto-install (Windows)
rem
rem  Called by run.bat BEFORE starting the dashboard. Checks for
rem  git, Node.js and the Claude CLI and installs whatever is
rem  missing (via winget for git/Node, via npm for Claude).
rem
rem  Exit codes (read by run.bat):
rem     0 = everything ready, go ahead
rem     1 = something was just installed; Windows needs a fresh
rem         window to see it -> user must re-run run.bat
rem     2 = a tool is missing and could not be auto-installed
rem         -> manual instructions were printed
rem ============================================================
setlocal enabledelayedexpansion

set "NEED_RESTART=0"
set "MISSING="

echo ============================================================
echo   First-run check: Node.js, git, and the Claude CLI
echo ============================================================

set "HAVE_WINGET=1"
where winget >nul 2>nul || set "HAVE_WINGET=0"

rem -------------------- git --------------------
where git >nul 2>nul
if errorlevel 1 (
  echo  [ ] git is NOT installed.
  if "!HAVE_WINGET!"=="1" (
    echo      Installing git ^(you may see a Windows permission popup - click Yes^)...
    winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements --silent
    set "NEED_RESTART=1"
  ) else (
    set "MISSING=!MISSING! git"
  )
) else (
  echo  [x] git is installed.
)

rem -------------------- Node.js --------------------
where node >nul 2>nul
if errorlevel 1 (
  echo  [ ] Node.js is NOT installed.
  if "!HAVE_WINGET!"=="1" (
    echo      Installing Node.js LTS ^(you may see a Windows permission popup - click Yes^)...
    winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements --silent
    set "NEED_RESTART=1"
  ) else (
    set "MISSING=!MISSING! Node.js"
  )
) else (
  echo  [x] Node.js is installed.
)

rem -------------------- Claude CLI --------------------
where claude >nul 2>nul
if errorlevel 1 (
  echo  [ ] Claude CLI is NOT installed.
  where npm >nul 2>nul
  if errorlevel 1 (
    if "!NEED_RESTART!"=="1" (
      echo      Claude will be installed automatically after Node.js is ready.
    ) else (
      set "MISSING=!MISSING! Claude"
    )
  ) else (
    echo      Installing Claude Code ^(npm install -g @anthropic-ai/claude-code^)...
    call npm install -g @anthropic-ai/claude-code
    where claude >nul 2>nul || set "NEED_RESTART=1"
  )
) else (
  echo  [x] Claude CLI is installed.
)

echo ------------------------------------------------------------

if not "!MISSING!"=="" (
  echo.
  echo  Sorry - these could not be installed automatically:!MISSING!
  echo  ^(This PC does not have "winget", so please install them by hand.^)
  echo.
  echo    Node.js : open https://nodejs.org and click the big green LTS button
  echo    git     : open https://git-scm.com/download/win
  echo    Claude  : after Node.js is installed, this script will handle Claude
  echo.
  echo  When done, double-click run.bat again.
  endlocal & exit /b 2
)

if "!NEED_RESTART!"=="1" (
  echo.
  echo  Installation finished. Windows needs a fresh window to see the new tools.
  echo  Please CLOSE this window, then DOUBLE-CLICK run.bat again to continue.
  endlocal & exit /b 1
)

echo  All set - everything is installed.
echo ============================================================
endlocal & exit /b 0
