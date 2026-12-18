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
$devUrl = "http://127.0.0.1:5174"

$viteProc = Start-Process -FilePath "pnpm" -ArgumentList @("run", "dev:renderer") -WorkingDirectory $desktopDir -PassThru -NoNewWindow

try {
    $ready = $false
    for ($i = 0; $i -lt 60; $i++) {
        if ($viteProc.HasExited) {
            throw "Vite dev server exited early with code $($viteProc.ExitCode)"
        }
        try {
            $resp = Invoke-WebRequest -Uri $devUrl -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500) {
                $ready = $true
                break
            }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (-not $ready) {
        throw "Timed out waiting for Vite dev server at $devUrl"
    }

    $env:HERMESBOT_DEV_URL = $devUrl
    Push-Location $tauriDir
    try {
        & cargo run
        if ($LASTEXITCODE -ne 0) {
            exit $LASTEXITCODE
        }
    } finally {
        Pop-Location
    }
} finally {
    if ($viteProc -and -not $viteProc.HasExited) {
        Stop-Process -Id $viteProc.Id -Force -ErrorAction SilentlyContinue
    }
}
