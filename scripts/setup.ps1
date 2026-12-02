# One-time setup: Python env, demo data, web dependencies and build.
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
# The venv lives outside OneDrive on purpose so it does not sync.
$root = Split-Path -Parent $PSScriptRoot
$venv = if ($env:SIG_VENV) { $env:SIG_VENV } else { Join-Path $env:USERPROFILE ".virtualenvs\sigcr" }
$py = Join-Path $venv "Scripts\python.exe"
if (-not (Test-Path $py)) {
  python -m venv $venv
  & $py -m pip install --upgrade pip
}
& $py -m pip install -r (Join-Path $root "backend\requirements.txt")
Set-Location (Join-Path $root "backend")
& $py -m app.seed --reset
& $py -m pytest -q

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  $portable = Join-Path $env:LOCALAPPDATA "Programs\node"
  if (Test-Path (Join-Path $portable "node.exe")) { $env:PATH = "$portable;$env:PATH" }
  else { Write-Error "Node.js not found. Install Node 20+ from nodejs.org"; exit 1 }
}
Set-Location (Join-Path $root "web")
npm install
npm run build
