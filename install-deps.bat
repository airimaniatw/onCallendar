@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  where winget >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] No winget. Install Node.js LTS manually.
    pause
    exit /b 1
  )
  winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo [ERROR] winget install failed.
    pause
    exit /b 1
  )
  echo [INFO] Node.js installed. Double-click install-deps.bat again to install dependencies.
  pause
  exit /b 0
)
call npm ci --omit=dev 2>nul || call npm install --omit=dev
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)
echo [DONE] Dependencies installed. Launch via onCallendar.vbs or npm start.
pause
