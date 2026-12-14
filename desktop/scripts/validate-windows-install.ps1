[CmdletBinding()]
param(
  [ValidateSet("development", "production")]
  [string]$Channel = "production"
)

$ErrorActionPreference = "Stop"
$package = Get-Content -Raw -Path "package.json" | ConvertFrom-Json
$productName = if ($Channel -eq "development") { "WA Pro Dev" } else { "WA Pro" }
$releaseDirectory = if ($Channel -eq "development") { "release/dev" } else { "release/prod" }
$installerName = "$productName-$($package.version)-win.exe"
$installerPath = Join-Path $releaseDirectory $installerName

if (-not (Test-Path -LiteralPath $installerPath -PathType Leaf)) {
  throw "Universal Windows installer is missing: $installerPath"
}

$installer = Resolve-Path -LiteralPath $installerPath
$installProcess = Start-Process `
  -FilePath $installer `
  -ArgumentList @("/S", "/currentuser") `
  -Wait `
  -PassThru

if ($installProcess.ExitCode -ne 0) {
  throw "Windows installer failed with exit code $($installProcess.ExitCode)."
}

$installDirectory = Join-Path $env:LOCALAPPDATA "Programs/$productName"
$mainExecutable = Join-Path $installDirectory "$productName.exe"
$requiredPaths = @(
  $mainExecutable,
  (Join-Path $installDirectory "ffmpeg.dll"),
  (Join-Path $installDirectory "resources/app.asar"),
  (Join-Path $installDirectory "resources/extension/manifest.json")
)
$missingPaths = @(
  $requiredPaths | Where-Object {
    -not (Test-Path -LiteralPath $_ -PathType Leaf)
  }
)

if ($missingPaths.Count -gt 0) {
  throw "Installed package is missing required files: $($missingPaths -join ', ')"
}

$smokeProcess = Start-Process `
  -FilePath $mainExecutable `
  -ArgumentList @("--installation-smoke-test") `
  -PassThru

if (-not $smokeProcess.WaitForExit(30000)) {
  Stop-Process -Id $smokeProcess.Id -Force -ErrorAction SilentlyContinue
  throw "Installed application did not complete its smoke test within 30 seconds."
}

if ($smokeProcess.ExitCode -ne 0) {
  throw "Installed application smoke test failed with exit code $($smokeProcess.ExitCode)."
}

Write-Host "Validated the installed $productName $($package.version) application."
