# Start the API (port 8000) and the dashboard with hot reload (port 5173).
#   powershell -ExecutionPolicy Bypass -File scripts\dev.ps1
$root = Split-Path -Parent $PSScriptRoot
$venv = if ($env:SIG_VENV) { $env:SIG_VENV } else { Join-Path $env:USERPROFILE ".virtualenvs\sigcr" }
$py = Join-Path $venv "Scripts\python.exe"
if (-not (Test-Path $py)) { Write-Error "Python venv not found at $venv. Run scripts\setup.ps1 first."; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  $portable = Join-Path $env:LOCALAPPDATA "Programs\node"
  if (Test-Path (Join-Path $portable "node.exe")) { $env:PATH = "$portable;$env:PATH" }
  else { Write-Error "Node.js not found. Install Node 20+ from nodejs.org"; exit 1 }
}
Start-Process -FilePath $py -ArgumentList "-m","uvicorn","app.main:app","--port","8000","--reload" -WorkingDirectory (Join-Path $root "backend")
Set-Location (Join-Path $root "web")
if (-not (Test-Path "node_modules")) { npm install }
npm run dev
