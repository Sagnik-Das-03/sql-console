@echo off
rem Used by run.bat and build.bat: makes sure .venv exists and has Python 3.13 or newer.
set "VENV=%~dp0.venv"
set "PY=%VENV%\Scripts\python.exe"
set "RECENT=import sys; sys.exit(sys.version_info < (3, 13))"

if exist "%PY%" "%PY%" -c "%RECENT%" && exit /b 0
echo Setting up, this only happens once...
rem "py" finds the newest Python installed, even when "python" is an older one.
py -3 -c "%RECENT%" 2>nul && py -3 -m venv --clear "%VENV%" && exit /b 0
python -c "%RECENT%" 2>nul && python -m venv --clear "%VENV%" && exit /b 0
echo Python 3.13 or newer is needed: https://www.python.org/downloads/
echo If it is installed, close any running SQL console and try again.
exit /b 1
