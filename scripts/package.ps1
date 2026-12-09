param(
    [string]$OutDir,
    [switch]$Zip
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# 本机开发环境可指向便携 Node；CI 上直接用 PATH 里的 node/npm
$nodeDir = $env:PROMPTPALETTE_NODE_DIR
if (-not $nodeDir) { $nodeDir = 'D:\Dev\node\node-v22.14.0-win-x64' }
if (Test-Path $nodeDir) { $env:Path = "$nodeDir;$env:Path" }

if (-not $OutDir) { $OutDir = Join-Path $root 'dist' }

$nodeExe = if (Test-Path (Join-Path $nodeDir 'node.exe')) { Join-Path $nodeDir 'node.exe' } else { 'node' }

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-helper.ps1')
& $nodeExe (Join-Path $PSScriptRoot 'make-icons.js')

$electronVersion = (& $nodeExe -p "require('electron/package.json').version").Trim()
$appVersion = (& $nodeExe -p "require('./package.json').version").Trim()

$packagerArgs = @(
    '.', 'PromptPalette',
    '--platform=win32',
    '--arch=x64',
    "--out=$OutDir",
    '--overwrite',
    '--asar',
    "--icon=$(Join-Path $root 'assets\icon.ico')",
    "--electron-version=$electronVersion",
    "--app-version=$appVersion",
    '--ignore=^/data',
    '--ignore=^/dist',
    '--ignore=^/docs',
    '--ignore=^/native',
    '--ignore=^/resources/helper',
    '--ignore=^/node_modules/electron($|/)',
    '--ignore=^/node_modules/@electron/packager'
)

# 本机有离线 electron 压缩包时复用，避免重复下载
$zipDir = $env:ELECTRON_ZIP_DIR
if (-not $zipDir) { $zipDir = 'D:\Dev\electron-cache' }
if (Test-Path (Join-Path $zipDir "electron-v$electronVersion-win32-x64.zip")) {
    $packagerArgs += "--electron-zip-dir=$zipDir"
}

Push-Location $root
try {
    Get-Process -Name PromptPalette -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2

    & npx --no-install electron-packager @packagerArgs

    if ($LASTEXITCODE -ne 0) { throw "electron-packager 失败 ($LASTEXITCODE)" }
}
finally {
    Pop-Location
}

$appDir = Join-Path $OutDir 'PromptPalette-win32-x64'
$helperTarget = Join-Path $appDir 'resources\helper'
New-Item -ItemType Directory -Force -Path $helperTarget | Out-Null
Copy-Item (Join-Path $root 'resources\helper\PromptPaletteHelper.exe') (Join-Path $helperTarget 'PromptPaletteHelper.exe') -Force

if ($Zip) {
    $zipPath = Join-Path $OutDir "PromptPalette-$appVersion-win32-x64.zip"
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
    Compress-Archive -Path (Join-Path $appDir '*') -DestinationPath $zipPath -CompressionLevel Optimal
    Write-Host "压缩包: $zipPath"
}

Write-Host ""
Write-Host "打包完成: $appDir\PromptPalette.exe"
