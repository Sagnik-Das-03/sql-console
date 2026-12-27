@echo off
rem Starts the SQL console. The first run sets up its own Python environment.
rem You can also drop a SQLite file onto this script to open it.
setlocal
set "HERE=%~dp0"
set "VENV=%HERE%.venv"
set "PY=%VENV%\Scripts\python.exe"

if not exist "%PY%" (
    echo Setting up, this only happens once...
    python -m venv "%VENV%" || py -3 -m venv "%VENV%" || goto failed
)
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
