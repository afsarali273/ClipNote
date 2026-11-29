# ClipNote – build the Windows installer and portable zip on a Windows machine.
# Usage (PowerShell, from the project folder):  .\scripts\build-windows.ps1
# Optional: -Clean to remove old build output first.
param([switch]$Clean)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }

Step 'Checking Node.js'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js is not installed. Install Node 22 LTS from https://nodejs.org and open a new terminal.' }
$major = [int]((node -v).TrimStart('v').Split('.')[0])
if ($major -lt 20) { throw "Node $major found; Node 20 or newer is required." }
Write-Host "Node $(node -v), npm $(npm -v)"

if ($Clean) { Step 'Cleaning old output'; Remove-Item -Recurse -Force dist, node_modules -ErrorAction SilentlyContinue }

Step 'Installing dependencies'
if (Test-Path package-lock.json) { npm ci } else { npm install }

Step 'Building installer and portable zip'
npm run dist

Step 'Done'
Get-ChildItem dist -Include *.exe, *.zip -Recurse | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB,1)}} | Format-Table -AutoSize
Write-Host 'Installer: dist\ClipNote-Setup-<version>.exe' -ForegroundColor Green
