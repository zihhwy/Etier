# Build Etier (Rust + Tauri 2) on Windows
$ErrorActionPreference = "Stop"

$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
$winlibsBin = Join-Path $env:LOCALAPPDATA "winlibs-mingw64\bin"
if (Test-Path $cargoBin) { $env:PATH = "$cargoBin;$env:PATH" }
if (Test-Path $winlibsBin) { $env:PATH = "$winlibsBin;$env:PATH" }

$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    Write-Host "1/2 Building frontend + Rust Tauri 2 Release binary..." -ForegroundColor Cyan
    npm run tauri build -- --no-bundle

    $relDir = Join-Path $root "src-tauri\target\release"
    $exe = Join-Path $relDir "etier.exe"
    $loader = Join-Path $relDir "WebView2Loader.dll"

    $outDir = Join-Path $root "dist-portable\Etier"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    Copy-Item $exe (Join-Path $outDir "etier.exe") -Force
    if (Test-Path $loader) {
        Copy-Item $loader (Join-Path $outDir "WebView2Loader.dll") -Force
    }

    $sizeMB = [Math]::Round((Get-Item $exe).Length / 1MB, 2)
    Write-Host "`nBuild succeeded! Ready-to-run folder: $outDir (etier.exe: $sizeMB MB)" -ForegroundColor Green
} finally {
    Pop-Location
}
