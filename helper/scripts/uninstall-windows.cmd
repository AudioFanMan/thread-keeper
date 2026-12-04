@echo off
rem Thread Keeper Helper - uninstaller for Windows. Your library folder is not touched.
setlocal
set "DEST=%LOCALAPPDATA%\ThreadKeeperHelper"
if exist "%DEST%\thread-keeper-helper.exe" "%DEST%\thread-keeper-helper.exe" --uninstall
rmdir /S /Q "%DEST%" 2>nul
echo Thread Keeper Helper has been removed.
pause
