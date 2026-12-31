@echo off
title Jarvis
cd /d "%~dp0"
if not exist "start.cjs" goto not_extracted

rem The installation keeps its own copy of Node.js in a folder next to this one.
set "PATH=%~dp0..\node;%PATH%"
rem Some antivirus programs check secure connections with a certificate of their own. Windows trusts it, and so will Node.js.
set "NODE_USE_SYSTEM_CA=1"

where node >nul 2>nul
if not errorlevel 1 goto start
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto no_node

:start
node start.cjs
if errorlevel 21 goto failed
if errorlevel 20 goto no_node
if errorlevel 1 goto failed
exit /b 0

:no_node
echo.
echo   Jarvis needs Node.js, which is free. The page that opens now explains how to install it.
echo.
start "" "docs\install-node.html"
pause
exit /b 1

:not_extracted
echo.
echo   Please extract the ZIP file first: right click on it and choose "Extract All".
echo   Then open the new folder and start Jarvis from there.
echo.
pause
exit /b 1

:failed
echo.
echo   Jarvis stopped. The reason is written above.
echo.
pause
exit /b 1
