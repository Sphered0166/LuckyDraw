$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$installer = Join-Path $projectRoot "release\LuckyNight-Setup-$($package.version).exe"
$appExe = Join-Path $projectRoot "release\win-unpacked\$($package.build.win.executableName).exe"

foreach ($file in @($appExe, $installer)) {
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
    throw "Missing build artifact: $file"
  }
  $signature = Get-AuthenticodeSignature -LiteralPath $file
  if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate) {
    throw "Invalid Authenticode signature: $file (status: $($signature.Status))"
  }
  Write-Output "Valid signature: $file"
  Write-Output "Publisher: $($signature.SignerCertificate.Subject)"
}
