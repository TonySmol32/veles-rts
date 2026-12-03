@echo off
chcp 65001 >nul
cd /d "F:\VELES RTS"

echo === Veles RTS: Uploading changes ===

git add .

git commit -m "Update Veles RTS"

git push

echo.
echo === Upload complete ===
pause
