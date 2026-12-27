@echo off
rem Starts the SQL console. The first run sets up its own Python environment.
rem You can also drop a SQLite file onto this script to open it.
setlocal
set "HERE=%~dp0"
call "%HERE%setup_env.bat" || goto failed
"%PY%" -c "import fastapi, uvicorn" 2>nul
if errorlevel 1 (
    "%PY%" -m pip install --quiet --disable-pip-version-check -r "%HERE%requirements.txt" || goto failed
)
"%PY%" "%HERE%app.py" %*
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo The SQL console could not start. The reason is shown above.
pause
exit /b 1
