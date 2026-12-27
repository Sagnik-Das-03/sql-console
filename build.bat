@echo off
rem Builds dist\SQL Console.exe, a single file that needs no Python to run.
setlocal
cd /d "%~dp0"
set "PY=.venv\Scripts\python.exe"

if not exist "%PY%" (
    python -m venv .venv || py -3 -m venv .venv || goto failed
)
"%PY%" -m pip install --quiet --disable-pip-version-check -r requirements.txt "pyinstaller>=6,<7" || goto failed
"%PY%" -m PyInstaller --noconfirm --onefile --log-level WARN --name "SQL Console" --specpath build --add-data "%~dp0static;static" app.py || goto failed
echo.
echo Built: %~dp0dist\SQL Console.exe
exit /b 0

:failed
echo.
echo The build failed. The reason is shown above.
exit /b 1
