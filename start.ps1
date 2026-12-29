param(
    [switch]$Dev,
    [switch]$Rebuild,
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

function Resolve-Python {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        try {
            & py -3 -c "import sys; assert sys.version_info >= (3, 11)" 2>$null
            if ($LASTEXITCODE -eq 0) { return @("py", "-3") }
        } catch {}
    }
    if (Get-Command python -ErrorAction SilentlyContinue) {
        try {
            & python -c "import sys; assert sys.version_info >= (3, 11)" 2>$null
            if ($LASTEXITCODE -eq 0) { return @("python") }
        } catch {}
    }
    return $null
}

$Missing = @()
foreach ($Bin in @("ffmpeg", "ffprobe", "node", "npm")) {
    if (-not (Get-Command $Bin -ErrorAction SilentlyContinue)) {
        $Missing += $Bin
    }
}
$PyCmd = Resolve-Python
if (-not $PyCmd) {
    $Missing += "python 3.11+"
}

if ($Missing.Count -gt 0) {
    Write-Host "Missing required tools: $($Missing -join ', ')" -ForegroundColor Red
    Write-Host "Install them with winget, then reopen PowerShell:" -ForegroundColor Yellow
    Write-Host "  winget install Gyan.FFmpeg Python.Python.3.12 OpenJS.NodeJS.LTS"
    exit 1
}

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "Creating Python virtual environment (.venv)..." -ForegroundColor Cyan
    if ($PyCmd.Count -gt 1) {
        & $PyCmd[0] $PyCmd[1] -m venv .venv
    } else {
        & $PyCmd[0] -m venv .venv
    }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$VenvPy = Join-Path $RootDir ".venv\Scripts\python.exe"
$ReqStamp = Join-Path $RootDir ".venv\.req.sha256"
$ReqHash = (Get-FileHash -Path (Join-Path $RootDir "requirements.txt") -Algorithm SHA256).Hash.ToLowerInvariant()

$NeedDeps = -not (Test-Path $ReqStamp) -or ((Get-Content $ReqStamp -Raw).Trim() -ne $ReqHash)
if ($NeedDeps) {
    Write-Host "Installing backend dependencies from requirements.txt..." -ForegroundColor Cyan
    & $VenvPy -m pip install --upgrade pip
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $VenvPy -m pip install -r requirements.txt
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Set-Content -Path $ReqStamp -Value $ReqHash -NoNewline
}

if (-not (Test-Path "frontend\node_modules")) {
    Write-Host "Installing frontend dependencies (npm ci)..." -ForegroundColor Cyan
    Push-Location frontend
    npm ci
    $NpmRc = $LASTEXITCODE
    Pop-Location
    if ($NpmRc -ne 0) { exit $NpmRc }
}

if ($Dev) {
    Write-Host "Starting DubSync Studio (dev mode): http://localhost:5173 (API: http://127.0.0.1:$Port)" -ForegroundColor Green
    $FrontProc = Start-Process -FilePath "npm.cmd" -ArgumentList "run", "dev" -WorkingDirectory (Join-Path $RootDir "frontend") -PassThru -NoNewWindow
    try {
        & $VenvPy -m uvicorn backend.main:app --reload --port $Port
    } finally {
        if ($FrontProc -and -not $FrontProc.HasExited) {
            & taskkill /PID $FrontProc.Id /T /F 2>$null | Out-Null
        }
    }
    exit $LASTEXITCODE
}

$DistIndex = Join-Path $RootDir "frontend\dist\index.html"
$NeedBuild = $Rebuild.IsPresent -or (-not (Test-Path $DistIndex))
if (-not $NeedBuild) {
    $DistTime = (Get-Item $DistIndex).LastWriteTimeUtc
    $LatestSrc = Get-ChildItem -Path (Join-Path $RootDir "frontend\src"), (Join-Path $RootDir "frontend\index.html"), (Join-Path $RootDir "frontend\package.json") -Recurse -File |
        Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    if ($LatestSrc -and $LatestSrc.LastWriteTimeUtc -gt $DistTime) {
        $NeedBuild = $true
    }
}

if ($NeedBuild) {
    Write-Host "Building frontend (frontend/dist)..." -ForegroundColor Cyan
    Push-Location frontend
    npm run build
    $BuildRc = $LASTEXITCODE
    Pop-Location
    if ($BuildRc -ne 0) { exit $BuildRc }
}

Write-Host "Starting DubSync Studio at http://localhost:$Port" -ForegroundColor Green
& $VenvPy -m uvicorn backend.main:app --host 127.0.0.1 --port $Port
