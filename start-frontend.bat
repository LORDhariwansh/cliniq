@echo off
echo ========================================================
echo Ponytail Dermatology Clinic - Vite Desktop UI Server
echo ========================================================

cd /d "%~dp0frontend"
echo Starting Vite development server at http://localhost:5173 ...
npm run dev
