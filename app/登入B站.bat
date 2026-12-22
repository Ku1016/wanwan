@echo off
rem Windows launcher: runs the .ps1 with the same name next to this file (see that file for what it does)
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dpn0.ps1"
