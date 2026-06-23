@echo off
rem alert.bat - print a loud, colored "HUMAN NEEDED" banner (Windows).
rem Usage: alert.bat "short message about what you need"
setlocal
set "MSG=%~1"
if "%MSG%"=="" set "MSG=Agent1 is blocked and needs YOU. See HUMAN_TODO.md."
set "ALERT_MSG=%MSG%"
powershell -NoProfile -Command "$b=(':' * 72); Write-Host ''; Write-Host $b -ForegroundColor White -BackgroundColor Red; Write-Host '::    H U M A N   N E E D E D   -   G O D   M O D E                      ::' -ForegroundColor White -BackgroundColor Red; Write-Host $b -ForegroundColor White -BackgroundColor Red; Write-Host ('  [!] ' + $env:ALERT_MSG) -ForegroundColor Yellow; Write-Host '  ->  Agent1 (your head angel) controls the other agents, but only YOU' -ForegroundColor Cyan; Write-Host '      (god mode) can do this part.' -ForegroundColor Cyan; Write-Host '  ->  Open HUMAN_TODO.md and do the unchecked [ ] items (simple steps inside).' -ForegroundColor Cyan; Write-Host '  ->  Then DOUBLE-CLICK run.bat (Windows) / run.command (Mac) again, press ENTER.' -ForegroundColor Cyan; Write-Host $b -ForegroundColor White -BackgroundColor Red; Write-Host ''; [console]::beep(880,250)"
endlocal
