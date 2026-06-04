@echo off
chcp 65001 >nul
echo.
echo  Ostanovka ARGUS...
echo.

for %%p in (15173 18443 19000 19101 19102 19103 19104) do (
    for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr " :%%p "') do (
        if not "%%a"=="" (
            taskkill /F /PID %%a >nul 2>&1
        )
    )
)

taskkill /FI "WINDOWTITLE eq ARGUS*" /F >nul 2>&1

echo  Ostanovka Redis...
docker stop redis >nul 2>&1

echo.
echo  ARGUS ostanovlen.
echo  (dlya zapuska: start.bat)
echo.
pause
