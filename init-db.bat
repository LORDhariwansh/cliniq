@echo off
echo ========================================================
echo Ponytail Dermatology Clinic - Database Initialization
echo ========================================================

set PG_BIN="C:\Program Files\PostgreSQL\18\bin"
set PG_DATA=%~dp0backend\pg_data
set PORT=5433

if not exist "%PG_DATA%" (
    echo Initializing local PostgreSQL cluster at %PG_DATA%...
    %PG_BIN%\initdb.exe -D "%PG_DATA%" -U postgres --auth=trust -E UTF8
    if errorlevel 1 (
        echo Error: Failed to initialize PostgreSQL cluster.
        exit /b 1
    )
)

echo Starting PostgreSQL service on port %PORT%...
%PG_BIN%\pg_ctl.exe -D "%PG_DATA%" -o "-p %PORT%" -l "%PG_DATA%\pg.log" start
timeout /t 2 >nul

echo Ensuring ponytail_cms database exists...
%PG_BIN%\psql.exe -U postgres -p %PORT% -h 127.0.0.1 -c "CREATE DATABASE ponytail_cms;" 2>nul
%PG_BIN%\psql.exe -U postgres -p %PORT% -h 127.0.0.1 -c "CREATE DATABASE ponytail_cms_test;" 2>nul

echo Running database migrations...
cd /d "%~dp0backend"
python -m alembic upgrade head

echo Database is initialized and ready!
