$ErrorActionPreference = 'Stop'
$existing = $null
try { $existing = [Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application') } catch { }
if ($existing) {
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($existing)
  Write-Output 'SKIP: PowerPoint already in use; live test leaves user presentations untouched.'
  exit 0
}

$testDirectory = Join-Path ([IO.Path]::GetTempPath()) ('lucky-night-ppt-reuse-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($testDirectory)
$source = Join-Path $testDirectory 'reuse-test.pptx'
$scriptPath = Join-Path $PSScriptRoot 'control-pptx.ps1'
$app = $null
$fixture = $null

function Invoke-Control([string]$action, [int]$page = 1) {
  $output = & powershell.exe -NoProfile -NonInteractive -Sta -ExecutionPolicy Bypass -File $scriptPath $action $source $page
  if ($LASTEXITCODE -ne 0) { throw ('Control failed: ' + ($output -join ' ')) }
  return ($output | Select-Object -Last 1 | ConvertFrom-Json)
}

function Assert-True([bool]$condition, [string]$message) {
  if (-not $condition) { throw $message }
}

try {
  $app = New-Object -ComObject PowerPoint.Application
  $fixture = $app.Presentations.Add(0)
  for ($page = 1; $page -le 31; $page++) {
    $slide = $fixture.Slides.Add($page, 12)
    $shape = $slide.Shapes.AddTextbox(1, 40, 40, 600, 100)
    $shape.TextFrame.TextRange.Text = 'Reuse test - slide ' + $page
    if ($page -eq 1) { [void]$slide.TimeLine.MainSequence.AddEffect($shape, 1, 0, 1) }
  }
  $fixture.SaveAs($source, 24)
  $fixture.Close()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($fixture)
  $fixture = $null

  $first = Invoke-Control 'start' 1
  Assert-True $first.running 'Initial show did not start.'
  Assert-True ($first.windowHandle -ne 0) ('Expected a native slideshow window handle. App: ' + $app.Name + ' ' + $app.Version + '; Status: ' + ($first | ConvertTo-Json -Compress))
  Assert-True ($first.clickCount -gt 0) 'Original click animation was not preserved.'
  $animation = Invoke-Control 'next'
  Assert-True ($animation.slide -eq 1 -and $animation.clickIndex -gt $first.clickIndex) 'Next skipped the click animation.'

  for ($page = 2; $page -le 31; $page++) {
    $status = Invoke-Control 'start' $page
    Assert-True ($status.running -and $status.slide -eq $page) ('Wrong slide after cue ' + $page)
    Assert-True ($status.windowHandle -eq $first.windowHandle) ('A new slideshow was opened for cue ' + $page)
  }
  Assert-True ($app.Presentations.Count -eq 1) 'Cue changes opened additional presentation documents.'
  Assert-True ($app.SlideShowWindows.Count -eq 1) 'Cue changes opened additional slideshow windows.'
  Write-Output 'PASS: 31 page cues reuse one presentation and one slideshow window; click animation preserved.'

  $paused = Invoke-Control 'pause'
  Assert-True (-not $paused.running -and $paused.loaded -and $paused.paused) 'Pause must preserve the loaded PPT and pause its show.'
  Assert-True $paused.visible 'Lottery switch must keep the slideshow window open in the background.'
  Assert-True ($app.SlideShowWindows.Count -eq 1) 'Lottery switch ended the native slideshow.'
  $resumed = Invoke-Control 'start' 15
  Assert-True ($resumed.running -and $resumed.slide -eq 15) 'Resume did not jump to the requested page.'
  Assert-True ($resumed.windowHandle -eq $first.windowHandle) 'Returning from lottery recreated the slideshow.'
  Assert-True ($app.Presentations.Count -eq 1) 'Returning from lottery reopened the presentation.'
  Write-Output 'PASS: lottery pause/resume leaves PPT open in the background and keeps the same native window.'
} finally {
  try { if (Test-Path -LiteralPath $source) { [void](Invoke-Control 'stop') } } catch { }
  if ($fixture) { try { $fixture.Close() } catch { } }
  if ($app) {
    try { if ($app.Presentations.Count -eq 0) { $app.Quit() } } catch { }
    try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch { }
  }
  $safeRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
  $resolved = [IO.Path]::GetFullPath($testDirectory)
  if ($resolved.StartsWith($safeRoot, [StringComparison]::OrdinalIgnoreCase) -and ([IO.Path]::GetFileName($resolved)).StartsWith('lucky-night-ppt-reuse-')) {
    Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
  }
}
