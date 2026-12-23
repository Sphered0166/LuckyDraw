param(
  [Parameter(Mandatory = $true)][string]$Source,
  [Parameter(Mandatory = $true)][string]$OutputDir
)

$ErrorActionPreference = 'Stop'
$powerPoint = $null
$presentation = $null
$wasRunning = $false

try {
  try {
    $powerPoint = [Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
    $wasRunning = $true
  } catch {
    $powerPoint = New-Object -ComObject PowerPoint.Application
  }

  # msoTrue = -1, msoFalse = 0. A hidden read-only copy keeps the show on the projector untouched.
  $presentation = $powerPoint.Presentations.Open($Source, -1, 0, 0)
  $width = 1920
  $height = [int][Math]::Round($width * $presentation.PageSetup.SlideHeight / $presentation.PageSetup.SlideWidth)
  New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null

  for ($i = 1; $i -le $presentation.Slides.Count; $i++) {
    $file = Join-Path $OutputDir ('slide-{0:D4}.png' -f $i)
    $presentation.Slides.Item($i).Export($file, 'PNG', $width, $height)
  }
  Write-Output $presentation.Slides.Count
} finally {
  if ($presentation) {
    try { $presentation.Close() } catch {}
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($presentation) } catch {}
  }
  if ($powerPoint) {
    if (-not $wasRunning) {
      try { $powerPoint.Quit() } catch {}
    }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($powerPoint) } catch {}
  }
}
