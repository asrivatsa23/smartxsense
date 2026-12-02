@echo off
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

if exist "%ROOT%\backend\.venv\Scripts\python.exe" (
    set "PY=%ROOT%\backend\.venv\Scripts\python.exe"
) else (
    set "PY=python"
)

if not exist "%ROOT%\backend\.env" (
    echo [SmartXSense] Running local setup...
    "%PY%" "%ROOT%\scripts\setup_local.py"
    if errorlevel 1 exit /b 1
)

if not exist "%ROOT%\ml_engine\data\features\retail\demo_retail\train.parquet" (
    echo [SmartXSense] Building demo feature artifacts...
    "%PY%" "%ROOT%\scripts\build_demo_features.py"
    if errorlevel 1 exit /b 1
)

if not exist "%ROOT%\frontend\node_modules" (
    echo [SmartXSense] Installing frontend packages...
    pushd "%ROOT%\frontend"
    call npm install
    if errorlevel 1 (
        popd
        exit /b 1
    )
    popd
)

echo [SmartXSense] Launching backend on http://127.0.0.1:5000 ...
start "SmartXSense Backend" cmd /k "cd /d ""%ROOT%\backend"" && ""%PY%"" run.py"

echo [SmartXSense] Launching frontend on http://localhost:5173 ...
start "SmartXSense Frontend" cmd /k "cd /d ""%ROOT%\frontend"" && npm run dev"

echo.
echo SmartXSense is starting:
echo   Frontend: http://localhost:5173
echo   Backend:  http://127.0.0.1:5000/api/v1/health
endlocal
