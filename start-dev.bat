@echo off
echo ========================================================
echo Ponytail Dermatology Clinic - Full Development Environment
echo ========================================================

set SCRIPT_DIR=%~dp0

echo 1. Starting PostgreSQL cluster...
call "%SCRIPT_DIR%init-db.bat"

echo 2. Launching FastAPI backend server in new window...
start "Ponytail Backend (FastAPI)" cmd /c "%SCRIPT_DIR%start-backend.bat"
timeout /t 3 >nul

echo 3. Launching React Desktop UI...
start "Ponytail Desktop Frontend" cmd /c "%SCRIPT_DIR%start-frontend.bat"
timeout /t 3 >nul

echo 4. Opening clinic application in browser...
start http://localhost:5173

echo ========================================================
echo Ponytail Clinic System is running!
echo Frontend: http://localhost:5173
echo Backend API Docs: http://127.0.0.1:8000/docs
echo Health Check: http://127.0.0.1:8000/api/v1/health
echo ========================================================
pause
