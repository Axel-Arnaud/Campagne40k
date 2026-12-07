@echo off
setlocal
set "NODE_MODULES=%TEMP%\opencode\node_modules"
if not exist "%NODE_MODULES%\jsdom\package.json" (
  echo jsdom introuvable dans "%NODE_MODULES%".
  echo Installer : npm install jsdom --prefix "%TEMP%\opencode" --no-save --no-package-lock --ignore-scripts
  exit /b 1
)
if defined NODE_PATH (set "NODE_PATH=%NODE_MODULES%;%NODE_PATH%") else (set "NODE_PATH=%NODE_MODULES%")
node "%~dp0tests\dom.test.cjs" %*
exit /b %errorlevel%
