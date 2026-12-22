@echo off
setlocal
"%~dp0meshport.exe" install
if errorlevel 1 pause
