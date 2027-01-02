@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Jarvis

rem Installs Jarvis for this user. No administrator rights are needed.
rem Jarvis and its own copy of Node.js go to one folder, Jarvis inside LOCALAPPDATA,
rem and an icon is added to the desktop and to the Start menu.
rem Running this file again brings the newest version. The settings and the contacts
rem are kept in another folder, so they stay.

set "APP_ZIP=https://github.com/mandydayan-jpg/legendary-adventure/archive/refs/heads/claude/zen-fermi-xtixs0.zip"
set "NODE_VERSION=v24.24.0"
set "TARGET=%LOCALAPPDATA%\Jarvis"
set "SYS=%SystemRoot%\System32"

set "CPU=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "CPU=%PROCESSOR_ARCHITEW6432%"
set "NODE_SHA256="
if /i "%CPU%"=="AMD64" set "NODE_NAME=node-%NODE_VERSION%-win-x64"
if /i "%CPU%"=="AMD64" set "NODE_SHA256=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
if /i "%CPU%"=="ARM64" set "NODE_NAME=node-%NODE_VERSION%-win-arm64"
if /i "%CPU%"=="ARM64" set "NODE_SHA256=e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f"
if not defined NODE_SHA256 goto old_windows
if not exist "%SYS%\curl.exe" goto old_windows
if not exist "%SYS%\tar.exe" goto old_windows

echo.
echo   Installing Jarvis. It can take a few minutes. Keep this window open.
echo.

rem An open Jarvis closes here by itself, and opens again at the end. An older version has to be closed by hand.
if exist "%TARGET%\app\server\running.js" if exist "%TARGET%\node\node.exe" "%TARGET%\node\node.exe" "%TARGET%\app\start.cjs" close

:check_open
"%SYS%\curl.exe" --silent --noproxy "*" --max-time 3 http://127.0.0.1:4777/api/ping 2>nul | "%SYS%\find.exe" "jarvis" >nul
if errorlevel 1 goto not_open
echo   Jarvis is open now. Close its black window, and then press any key here.
pause >nul
goto check_open

:not_open
if not exist "%TARGET%\" mkdir "%TARGET%"
cd /d "%TARGET%"
if errorlevel 1 goto failed
if exist "new\" rmdir /s /q "new"
mkdir "new"
if errorlevel 1 goto failed

set "HAVE="
if exist "node\node.exe" for /f "delims=" %%v in ('node\node.exe --version') do set "HAVE=%%v"
if "%HAVE%"=="%NODE_VERSION%" goto node_ready
echo   1 of 3: Node.js, the free engine that runs Jarvis
call :download "https://nodejs.org/dist/%NODE_VERSION%/%NODE_NAME%.zip" "new\node.zip"
if errorlevel 1 goto no_download
"%SYS%\certutil.exe" -hashfile "new\node.zip" SHA256 | "%SYS%\find.exe" /i "%NODE_SHA256%" >nul
if errorlevel 1 goto damaged
"%SYS%\tar.exe" -xf "new\node.zip" -C "new"
if errorlevel 1 goto failed
call :place "new\%NODE_NAME%" "node"
if errorlevel 1 goto in_use

:node_ready
echo   2 of 3: Jarvis
call :download "%APP_ZIP%" "new\jarvis.zip"
if errorlevel 1 goto no_download
"%SYS%\tar.exe" -xf "new\jarvis.zip" -C "new"
if errorlevel 1 goto failed
set "FOUND="
for /d %%d in ("new\legendary-adventure-*") do set "FOUND=%%~d\jarvis"
if not exist "%FOUND%\start.cjs" goto failed
call :place "%FOUND%" "app"
if errorlevel 1 goto in_use
rmdir /s /q "new" >nul 2>nul

rem WScript.Shell breaks shortcuts to folders with Hebrew names, so Shell.Application fills in an empty shortcut.
echo   3 of 3: The Jarvis icon
set "PS=$ErrorActionPreference = 'Stop'"
set "PS=%PS%; $app = Join-Path (Get-Location).Path 'app'"
set "PS=%PS%; $shell = New-Object -ComObject Shell.Application"
set "PS=%PS%; foreach ($place in 'Desktop', 'Programs') {"
set "PS=%PS% $folder = [Environment]::GetFolderPath($place)"
set "PS=%PS%; $file = Join-Path $folder 'Jarvis.lnk'"
set "PS=%PS%; try {"
set "PS=%PS% [IO.File]::Create($file).Close()"
set "PS=%PS%; $link = $shell.NameSpace($folder).ParseName('Jarvis.lnk').GetLink"
set "PS=%PS%; $link.Path = Join-Path $app 'start-windows.bat'"
set "PS=%PS%; $link.WorkingDirectory = $app"
set "PS=%PS%; $link.SetIconLocation((Join-Path $app 'install\jarvis.ico'), 0)"
set "PS=%PS%; $link.Save()"
set "PS=%PS% } catch { [IO.File]::Delete($file); throw } }"
"%SYS%\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "%PS%"
if errorlevel 1 goto no_icon
echo.
echo   The Jarvis icon is on the desktop. From now on, open Jarvis with it.
goto start

:no_icon
echo.
echo   The icon could not be added. From now on, open Jarvis with this file:
echo   "%TARGET%\app\start-windows.bat"

:start
endlocal & "%TARGET%\app\start-windows.bat"
exit /b

rem Downloads %1 to the file %2.
:download
"%SYS%\curl.exe" --fail --location --retry 3 --connect-timeout 30 --progress-bar --ssl-revoke-best-effort --output "%~2" "%~1"
if not errorlevel 1 exit /b 0
rem An old curl does not know --ssl-revoke-best-effort.
"%SYS%\curl.exe" --fail --location --retry 3 --connect-timeout 30 --progress-bar --output "%~2" "%~1"
if errorlevel 1 exit /b 1
exit /b 0

rem Moves the new folder %1 to %2, in place of the old one.
rem An antivirus can hold new files for a moment, so it keeps trying for a while.
:place
set "TRIES=0"
:place_again
if exist "old\" rmdir /s /q "old" >nul 2>nul
if exist "%~2\" move "%~2" "old" >nul 2>nul
if not exist "%~2\" move "%~1" "%~2" >nul 2>nul
if not exist "%~1\" goto placed
set /a TRIES+=1
if %TRIES% geq 15 goto not_placed
"%SYS%\ping.exe" -n 2 127.0.0.1 >nul
goto place_again
:placed
if exist "old\" rmdir /s /q "old" >nul 2>nul
exit /b 0
:not_placed
if not exist "%~2\" if exist "old\" move "old" "%~2" >nul 2>nul
exit /b 1

:old_windows
echo.
echo   Jarvis needs a 64-bit Windows 10 or 11, with its updates installed.
goto stopped
:no_download
echo.
echo   The download did not work. Check the internet connection, and run this file again.
goto stopped
:damaged
echo.
echo   The file was damaged on the way. Run this file again.
goto stopped
:in_use
echo.
echo   The previous version is still in use. Close Jarvis, and run this file again.
goto stopped
:failed
echo.
echo   The installation stopped. The reason is written above.
:stopped
echo.
pause
exit /b 1
