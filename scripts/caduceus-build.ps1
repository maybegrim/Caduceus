$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$toolsRoot = Join-Path $env:LOCALAPPDATA "hermes\tools"
$extraPaths = @()

if (Test-Path (Join-Path $HOME ".cargo\bin")) {
    $extraPaths += (Join-Path $HOME ".cargo\bin")
}
if (Test-Path $toolsRoot) {
    $nodeDir = Get-ChildItem -Path $toolsRoot -Directory -Filter "node-*" | Sort-Object Name -Descending | Select-Object -First 1
    if ($nodeDir) { $extraPaths += $nodeDir.FullName }
    $pnpmDir = Get-ChildItem -Path $toolsRoot -Directory -Filter "pnpm-*" | Sort-Object Name -Descending | Select-Object -First 1
    if ($pnpmDir) { $extraPaths += $pnpmDir.FullName }
}
if ($extraPaths.Count -gt 0) {
    $env:PATH = ($extraPaths -join ";") + ";" + $env:PATH
}

$desktopDir = Join-Path $repoRoot "apps\desktop"
$tauriDir = Join-Path $repoRoot "apps\tauri"

Push-Location $desktopDir
try {
    & pnpm exec vite build --outDir dist-webapp
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
} finally {
    Pop-Location
}

Push-Location $tauriDir
try {
    & cargo build --release
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
} finally {
    Pop-Location
}
