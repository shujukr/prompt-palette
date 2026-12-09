param(
    [string]$OutDir = 'D:\PromptPalette'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$nodeDir = 'D:\Dev\node\node-v22.14.0-win-x64'
if (Test-Path $nodeDir) { $env:Path = "$nodeDir;$env:Path" }
$env:npm_config_cache = 'D:\Dev\cache\npm'
$env:ELECTRON_CACHE = 'D:\Dev\cache\electron'

$nodeExe = if (Test-Path (Join-Path $nodeDir 'node.exe')) { Join-Path $nodeDir 'node.exe' } else { 'node' }
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-helper.ps1')
& $nodeExe (Join-Path $PSScriptRoot 'make-icons.js')

$zipDir = 'D:\Dev\electron-cache'
$electronVersion = (& $nodeExe -p "require('electron/package.json').version").Trim()

Push-Location $root
try {
    Get-Process -Name PromptPalette -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2

    & npx electron-packager . 'PromptPalette' `
        --platform=win32 `
        --arch=x64 `
        --out=$OutDir `
        --overwrite `
        --asar `
        --icon=(Join-Path $root 'assets\icon.ico') `
        --electron-zip-dir=$zipDir `
        --electron-version=$electronVersion `
        --app-version=(& $nodeExe -p "require('./package.json').version") `
        --ignore='^/data' `
        --ignore='^/dist' `
        --ignore='^/native' `
        --ignore='^/resources/helper' `
        --ignore='^/node_modules/electron($|/)' `
        --ignore='^/node_modules/@electron/packager'

    if ($LASTEXITCODE -ne 0) { throw "electron-packager 失败 ($LASTEXITCODE)" }
}
finally {
    Pop-Location
}

$appDir = Join-Path $OutDir 'PromptPalette-win32-x64'
$helperTarget = Join-Path $appDir 'resources\helper'
New-Item -ItemType Directory -Force -Path $helperTarget | Out-Null
Copy-Item (Join-Path $root 'resources\helper\PromptPaletteHelper.exe') (Join-Path $helperTarget 'PromptPaletteHelper.exe') -Force

Write-Host ""
Write-Host "打包完成: $appDir\PromptPalette.exe"
