@echo off
rem Thread Keeper Helper - installer for Windows (no administrator rights needed)
setlocal
set "DEST=%LOCALAPPDATA%\ThreadKeeperHelper"
echo Installing Thread Keeper Helper into %DEST%
if not exist "%DEST%" mkdir "%DEST%"
copy /Y "%~dp0thread-keeper-helper.exe" "%DEST%\thread-keeper-helper.exe" >nul
if errorlevel 1 (
  echo Could not copy the program. Close Firefox and try again.
  pause
  exit /b 1
)
"%DEST%\thread-keeper-helper.exe" --install
if errorlevel 1 (
  echo Something went wrong - see the message above.
  pause
  exit /b 1
)
echo.
echo Done. Restart Firefox, then open Thread Keeper's library: Settings, Data folder.
pause
