@echo off
echo ========================================================
echo Ponytail Dermatology Clinic - FastAPI Application Server
echo ========================================================

cd /d "%~dp0backend"
echo Checking PostgreSQL status on port 5433...
set PG_BIN="C:\Program Files\PostgreSQL\18\bin"
set PG_DATA=%~dp0backend\pg_data
%PG_BIN%\pg_ctl.exe -D "%PG_DATA%" status >nul 2>&1
if errorlevel 1 (
    echo Starting PostgreSQL cluster...
    %PG_BIN%\pg_ctl.exe -D "%PG_DATA%" -o "-p 5433" -l "%PG_DATA%\pg.log" start
    timeout /t 2 >nul
)

echo Starting FastAPI server at http://127.0.0.1:8000 ...
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
