$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
    throw "找不到 .NET Framework 4 编译器: $csc"
}

$outDir = Join-Path $root 'resources\helper'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$source = Join-Path $root 'native\PromptPaletteHelper.cs'
$target = Join-Path $outDir 'PromptPaletteHelper.exe'

& $csc /nologo /target:exe /platform:anycpu /optimize+ /out:$target `
    /reference:System.dll `
    /reference:System.Core.dll `
    /reference:System.Drawing.dll `
    /reference:System.Windows.Forms.dll `
    $source

if ($LASTEXITCODE -ne 0) { throw "编译辅助程序失败 ($LASTEXITCODE)" }
Write-Host "helper -> $target"
