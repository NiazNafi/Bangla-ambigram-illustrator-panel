<#
  Start the Node service (if it is not already up) and then the portable Illustrator.

  Order matters: the panel pings the service on load, so bringing the service up
  first means the panel opens green instead of needing a manual re-ping.
#>
[CmdletBinding()]
param(
  # Folder holding the portable .exe. Defaults to $env:AMBIGRAM_PORTABLE so the path
  # is set once per machine rather than committed into the repo.
  [string] $Portable = $env:AMBIGRAM_PORTABLE,
  [int]    $Port = 3179,

  # Bring the service up but do not launch Illustrator.
  [switch] $ServiceOnly
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

function Test-Service {
  try {
    $r = Invoke-WebRequest -Uri "http://localhost:$Port/health" -UseBasicParsing -TimeoutSec 2
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

if (Test-Service) {
  Write-Host "ok    service already up on :$Port" -ForegroundColor Green
} else {
  Write-Host "      starting service..." -ForegroundColor DarkGray
  Start-Process -FilePath 'node' -ArgumentList 'src/server.js' `
                -WorkingDirectory $repo -WindowStyle Minimized

  # Poll rather than a blind sleep, so a service that fails to bind is reported
  # as such instead of silently launching Illustrator against nothing.
  $up = $false
  for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Milliseconds 600
    if (Test-Service) { $up = $true; break }
  }
  if ($up) {
    Write-Host "ok    service up on :$Port (minimized window holds its log)" -ForegroundColor Green
  } else {
    Write-Host "FAIL  service did not answer /health on :$Port" -ForegroundColor Red
    Write-Host "      check the minimized node window, or run 'npm start' to see the error" -ForegroundColor DarkGray
    exit 1
  }
}

if ($ServiceOnly) { exit 0 }

if ([string]::IsNullOrWhiteSpace($Portable)) {
  Write-Host "FAIL  no portable folder given" -ForegroundColor Red
  Write-Host '      set it once:  $env:AMBIGRAM_PORTABLE = "C:\path\to\portable"' -ForegroundColor DarkGray
  Write-Host '      or pass it:   npm run launch -- -Portable "C:\path\to\portable"' -ForegroundColor DarkGray
  exit 1
}

$exe = Get-ChildItem -Path $Portable -Filter '*.exe' |
       Where-Object { $_.Name -like '*Illustrator*' } |
       Select-Object -First 1
if ($null -eq $exe) {
  Write-Host "FAIL  no Illustrator .exe found in $Portable" -ForegroundColor Red; exit 1
}

Write-Host "      launching $($exe.Name) ..." -ForegroundColor DarkGray
Start-Process -FilePath $exe.FullName
Write-Host "ok    launched -- open Window > Extensions > Ambigram Library" -ForegroundColor Green
