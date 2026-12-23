param(
  [Parameter(Mandatory = $true)][ValidateSet('start', 'goto', 'next', 'previous', 'pause', 'stop', 'status')][string]$Action,
  [Parameter(Mandatory = $true)][string]$Source,
  [int]$Page = 1,
  [int]$RangeStart = 0,
  [int]$RangeEnd = 0
)

$ErrorActionPreference = 'Stop'
$powerPoint = $null
$presentation = $null
$show = $null
$script:comMode = 'none'
$appLabel = 'unknown'
$script:skippedSettings = @()

# 切到抽獎時把放映留在後台，保留同一簡報和視窗；自動切換不搶鍵盤焦點。
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
namespace LuckyNight {
  public static class PresentationWindow {
    private delegate bool EnumWindow(IntPtr handle, IntPtr param);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback, IntPtr param);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, StringBuilder text, int maximum);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr handle, StringBuilder text, int maximum);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr handle, uint command);
    [StructLayout(LayoutKind.Sequential)] private struct FlashInfo {
      public uint size; public IntPtr handle; public uint flags; public uint count; public uint timeout;
    }
    [DllImport("user32.dll")] private static extern bool FlashWindowEx(ref FlashInfo info);
    private static void StopAttention(IntPtr handle) {
      if (handle == IntPtr.Zero) return;
      var info = new FlashInfo { size = (uint)Marshal.SizeOf(typeof(FlashInfo)), handle = handle, flags = 0 };
      FlashWindowEx(ref info);
    }
    public static void Present(IntPtr handle, bool front) {
      if (handle == IntPtr.Zero) return;
      // SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW
      const uint flags = 0x0053;
      SetWindowPos(handle, new IntPtr(front ? -1 : -2), 0, 0, 0, 0, flags);
      if (!front) SetWindowPos(handle, new IntPtr(1), 0, 0, 0, 0, flags); // HWND_BOTTOM
      StopAttention(handle);
      StopAttention(GetWindow(handle, 4)); // GW_OWNER: 清除本次放映給 PowerPoint 按鈕留下的閃爍。
    }
    public static IntPtr Find(string name) {
      IntPtr found = IntPtr.Zero;
      string stem = System.IO.Path.GetFileNameWithoutExtension(name);
      EnumWindows(delegate(IntPtr handle, IntPtr param) {
        var windowClass = new StringBuilder(256);
        GetClassName(handle, windowClass, windowClass.Capacity);
        if (!windowClass.ToString().Equals("screenClass", StringComparison.OrdinalIgnoreCase)) return true;
        var title = new StringBuilder(2048);
        GetWindowText(handle, title, title.Capacity);
        if (title.ToString().IndexOf(name, StringComparison.OrdinalIgnoreCase) < 0 &&
            title.ToString().IndexOf(stem, StringComparison.OrdinalIgnoreCase) < 0) return true;
        found = handle;
        return false;
      }, IntPtr.Zero);
      return found;
    }
  }
}
'@

function Get-ShowHandle($show) {
  # Microsoft PowerPoint 的 SlideShowWindow 並不保證暴露 HWND；用唯一資源檔名
  # 定位本放映的 screenClass 視窗，EnumWindows 也能找到已隱藏的視窗。
  try { if ($show.HWND) { return [IntPtr][long]$show.HWND } } catch { }
  return [LuckyNight.PresentationWindow]::Find([string]$show.Presentation.Name)
}

function Show-PresentationWindow($show) {
  try { $show.View.State = 1 } catch { } # ppSlideShowRunning
  [LuckyNight.PresentationWindow]::Present((Get-ShowHandle $show), $true)
}

# 診斷日誌：桌面版設定了 LUCKY_NIGHT_DATA_DIR，子程序會繼承。
# 現場機器再出「屬性不存在」這類無法復現的問題時，這裡有據可查。
function Write-ControlLog([hashtable]$payload) {
  try {
    $dir = $env:LUCKY_NIGHT_DATA_DIR
    if ($dir) {
      $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + ($payload | ConvertTo-Json -Compress)
      Add-Content -LiteralPath (Join-Path $dir 'pptx-control.log') -Value $line -Encoding UTF8
    }
  } catch { }
}

# PowerPoint.Application 這個 ProgID 在不同機器上可能解析到不同實現
# （正版 MS Office、WPS 相容層），SlideShowSettings 的可選屬性不保證齊全。
# 2026-10-08 現場 bug：$settings.ShowType = 1 拋 PropertyNotFound，放映起不來。
# 缺哪個屬性就跳過哪個，別讓一個可選屬性攔住整場放映。
function Set-ShowSetting($settings, [string]$Name, $Value) {
  try { $settings.$Name = $Value } catch {
    $script:skippedSettings += $Name
  }
}

# 各欄位獨立容錯：個別實現缺 GetClickIndex/GetClickCount 時，
# 其餘欄位照常返回，放映狀態不至於整體誤報成「沒在放映」。
function Get-ShowStatus($show) {
  $slide = 0
  $count = 0
  $clickIndex = 0
  $clickCount = 0
  $visible = $true
  $windowHandle = 0
  $paused = $false
  try { $paused = [int]$show.View.State -eq 2 } catch { }
  try {
    $windowHandle = (Get-ShowHandle $show).ToInt64()
    if ($windowHandle -ne 0) { $visible = [LuckyNight.PresentationWindow]::IsWindowVisible([IntPtr]$windowHandle) }
  } catch { }
  try { $slide = [int]$show.View.Slide.SlideIndex } catch { }
  try { $count = [int]$show.Presentation.Slides.Count } catch { }
  try { $clickIndex = [Math]::Max(0, [int]$show.View.GetClickIndex()) } catch { }
  try { $clickCount = [Math]::Max(0, [int]$show.View.GetClickCount()) } catch { }
  return @{
    running = $visible -and -not $paused
    visible = $visible
    paused = $paused
    loaded = $true
    windowHandle = $windowHandle
    slide = $slide
    count = $count
    clickIndex = $clickIndex
    clickCount = $clickCount
  }
}

# 根因修復（2026-10-08）：本功能每次點選都新起一個 powershell 程序連 COM，
# 管理端輪詢 + 連續操作會造成多程序併發。實測併發時 GetActiveObject 可能
# 抓到 ROT 裡註冊/註銷中的半初始化實例——連 Name/Version 都讀為空串
# （診斷日誌 app=" " 那條），對它賦值 SlideShowSettings 任意屬性就是
# PropertyNotFound，也就是原始 bug。這裡做健康門禁：抓到實例先讀 Version，
# 讀不出來就鬆手重試；順帶吸收 PowerPoint 忙時「呼叫被拒絕」的抖動。
function Resolve-PowerPoint([bool]$allowLaunch) {
  for ($attempt = 1; $attempt -le 4; $attempt++) {
    $app = $null
    $viaGetActive = $false
    try {
      $app = [Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
      $viaGetActive = $true
    } catch { }
    if (-not $app -and $allowLaunch) {
      try { $app = New-Object -ComObject PowerPoint.Application } catch { }
    }
    if ($app) {
      $version = $null
      try { $version = [string]$app.Version } catch { $version = $null }
      if ($version) {
        if ($viaGetActive) { $script:comMode = 'getactive#' + $attempt }
        else { $script:comMode = 'new#' + $attempt }
        return $app
      }
      try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch { }
    }
    # 非啟動動作且 ROT 裡壓根沒有條目：等一輪確認不是註冊視窗期，然後就放棄，
    # 保持「沒在放映 = 快速返回」的語義，不給輪詢拖後腿。
    if (-not $app -and -not $allowLaunch -and $attempt -ge 2) { return $null }
    Start-Sleep -Milliseconds 350
  }
  return $null
}

try {
  $powerPoint = Resolve-PowerPoint ($Action -eq 'start')
  if (-not $powerPoint) {
    if ($Action -eq 'start') {
      throw [InvalidOperationException]::new('PowerPoint COM unavailable')
    }
    @{ running = $false; slide = 0; count = 0 } | ConvertTo-Json -Compress
    exit 0
  }

  try { $appLabel = [string]$powerPoint.Name + ' ' + [string]$powerPoint.Version } catch { }

  for ($i = 1; $i -le $powerPoint.Presentations.Count; $i++) {
    $candidate = $powerPoint.Presentations.Item($i)
    if ([string]::Equals($candidate.FullName, $Source, [StringComparison]::OrdinalIgnoreCase)) {
      $presentation = $candidate
      break
    }
  }

  for ($i = 1; $i -le $powerPoint.SlideShowWindows.Count; $i++) {
    $candidate = $powerPoint.SlideShowWindows.Item($i)
    if ([string]::Equals($candidate.Presentation.FullName, $Source, [StringComparison]::OrdinalIgnoreCase)) {
      $show = $candidate
      break
    }
  }

  if ($Action -eq 'start') {
    if (-not $presentation) {
      # ReadOnly=-1, Untitled=0, WithWindow=0. 原檔案僅作放映，不讓使用者誤改。
      $presentation = $powerPoint.Presentations.Open($Source, -1, 0, 0)
    }
    $Page = [Math]::Max(1, [Math]::Min($Page, $presentation.Slides.Count))
    if (-not $show) {
      $settings = $presentation.SlideShowSettings
      Set-ShowSetting $settings 'ShowType' 1            # ppShowTypeSpeaker
      Set-ShowSetting $settings 'ShowPresenterView' 0
      Set-ShowSetting $settings 'ShowWithAnimation' -1
      # 一次載入整份檔案，流程邊界由播放控制台處理，不能把放映鎖死在前一個環節的單頁。
      Set-ShowSetting $settings 'RangeType' 1           # ppShowAll
      Set-ShowSetting $settings 'StartingSlide' 1
      Set-ShowSetting $settings 'EndingSlide' $presentation.Slides.Count
      Set-ShowSetting $settings 'AdvanceMode' 1         # ppSlideShowManualAdvance
      $show = $settings.Run()
      try {
        # 範圍屬性被跳過時放映會從第 1 頁開始，備援跳到目標頁。
        if ([int]$show.View.Slide.SlideIndex -ne $Page) {
          $show.View.GotoSlide($Page, -1)
        }
      } catch { }
    } else {
      $show.View.GotoSlide($Page, -1)
    }
    Show-PresentationWindow $show
  } elseif ($Action -eq 'stop') {
    if ($show) { try { $show.View.Exit() } catch { }; $show = $null }
    # 只有明確結束/退出應用才關簡報，不能在每個環節切換時 Close。
    if ($presentation) { try { $presentation.Close() } catch { }; $presentation = $null }
  } elseif ($show) {
    switch ($Action) {
      'goto' {
        $Page = [Math]::Max(1, [Math]::Min($Page, $show.Presentation.Slides.Count))
        $show.View.GotoSlide($Page, -1)
        Show-PresentationWindow $show
      }
      'next' {
        $advanced = $false
        $beforeSlide = 0
        $totalSlides = 0
        try { $beforeSlide = [int]$show.View.Slide.SlideIndex } catch { }
        try { $totalSlides = [int]$show.Presentation.Slides.Count } catch { }
        try {
          $clickIndex = [int]$show.View.GetClickIndex()
          $clickCount = [int]$show.View.GetClickCount()
          if ($clickIndex -lt $clickCount) {
            $show.View.GotoClick([Math]::Max(1, $clickIndex + 1))
            $advanced = $true
          }
        } catch { }
        if (-not $advanced) {
          $show.View.Next()
          # PowerPoint 16.0 在 GotoSlide 後首次 Next() 可能只更新 CurrentShowPosition 而不切頁，備援精準切到下一頁。
          $afterSlide = $beforeSlide
          try { $afterSlide = [int]$show.View.Slide.SlideIndex } catch { }
          if ($beforeSlide -gt 0 -and $afterSlide -eq $beforeSlide -and $beforeSlide -lt $totalSlides) {
            $show.View.GotoSlide($beforeSlide + 1, -1)
          }
        }
      }
      'previous' {
        $moved = $false
        $beforeSlide = 0
        try { $beforeSlide = [int]$show.View.Slide.SlideIndex } catch { }
        try {
          $clickIndex = [int]$show.View.GetClickIndex()
          if ($clickIndex -gt 0) {
            $show.View.GotoClick($clickIndex - 1)
            $moved = $true
          }
        } catch { }
        if (-not $moved) {
          $show.View.Previous()
          $afterSlide = $beforeSlide
          try { $afterSlide = [int]$show.View.Slide.SlideIndex } catch { }
          if ($beforeSlide -gt 1 -and $afterSlide -eq $beforeSlide) {
            $show.View.GotoSlide($beforeSlide - 1, -1)
          }
        }
      }
      'pause' {
        # 不 Exit、不 Close、不最小化：讓抽獎大螢幕在前，PPT 放映暫停留在後台。
        try { $show.View.State = 2 } catch { } # ppSlideShowPaused
        [LuckyNight.PresentationWindow]::Present((Get-ShowHandle $show), $false)
      }
    }
  }

  if ($show) {
    try {
      Get-ShowStatus $show | ConvertTo-Json -Compress
    } catch {
      @{ running = $false; slide = 0; count = 0 } | ConvertTo-Json -Compress
    }
  } else {
    @{ running = $false; loaded = [bool]$presentation; slide = 0; count = 0 } | ConvertTo-Json -Compress
  }

  Write-ControlLog @{
    action = $Action; page = $Page; mode = $script:comMode; app = $appLabel
    skipped = $script:skippedSettings
  }
} catch {
  # PowerShell 5.1 把異常寫進 stderr 時用系統 GBK 編碼，Electron 按 UTF-8
  # 解碼就是滿畫面亂碼。這裡把錯誤收斂成一行 ASCII JSON，由 api.js 提煉後展示。
  $reason = 'Unknown'
  $detail = ''
  try { $reason = $_.Exception.GetType().Name } catch { }
  try { $detail = [string]$_.Exception.FullyQualifiedErrorId } catch { }
  Write-ControlLog @{
    action = $Action; page = $Page; mode = $script:comMode; app = $appLabel
    skipped = $script:skippedSettings
    error = ($reason + ' ' + $detail)
  }
  @{ running = $false; slide = 0; count = 0; error = ('PPT_CONTROL_FAILED ' + $reason + ' ' + $detail) } | ConvertTo-Json -Compress
  exit 1
} finally {
  if ($show) { try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($show) } catch {} }
  if ($presentation) { try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($presentation) } catch {} }
  if ($powerPoint) { try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($powerPoint) } catch {} }
}
