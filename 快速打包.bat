@echo off
chcp 65001 >nul
cd /d %~dp0
echo ========================================
echo   制片工作台 - 打包脚本
echo ========================================
echo.

echo [1/3] 设置 Electron 镜像...
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/

echo [2/3] 安装依赖...
if not exist node_modules (
    call npm install --ignore-scripts
) else (
    echo 依赖已存在
)

echo [3/3] 下载 Electron 并打包...
node node_modules/electron/install.js
call npx electron-packager . 制片工作台 --platform=win32 --arch=x64 --out=dist --overwrite

if %errorlevel% neq 0 (
    echo 打包失败！
    pause
    exit /b 1
)

echo.
echo ========================================
echo   打包成功！
echo ========================================
echo.
echo 打包结果: dist\制片工作台-win32-x64\制片工作台.exe
echo.
echo 使用方式:
echo   1. 双击 制片工作台.exe 启动
echo   2. 首次启动输入您的名字
echo   3. 左下角显示局域网连接状态
echo   4. 同一局域网内的工作台会自动发现
echo.
pause
