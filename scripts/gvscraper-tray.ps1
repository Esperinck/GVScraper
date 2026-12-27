param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ServerArgs
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$script:Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$script:StatePath = Join-Path $script:Root ".gvscraper-tray.json"
$script:ReadyFile = Join-Path $env:TEMP ("gvscraper-ready-{0}.json" -f $PID)
$script:ExitRequested = $false
$script:NodeProcess = $null
$script:NodeCommand = $null
$script:ArgLine = $null
$script:ServerUrl = ""
$script:DataDir = ""
$script:Restarting = $false
$script:Notify = $null
$script:Menu = $null
$script:Timer = $null
$script:Mutex = $null

function Show-TrayError([string]$Message) {
  try {
    [System.Windows.Forms.MessageBox]::Show(
      $Message,
      "GVScraper",
      [System.Windows.Forms.MessageBoxButtons]::OK,
      [System.Windows.Forms.MessageBoxIcon]::Error
    ) | Out-Null
  } catch {
    Write-Error $Message
  }
}

function Open-GVScraper {
  if ($env:GVSCRAPER_TRAY_NO_OPEN -eq "1") { return }
  if ($script:ServerUrl) {
    try {
      Start-Process $script:ServerUrl | Out-Null
    } catch {
    }
  }
}

function Stop-GVScraper {
  if ($script:ExitRequested) { return }
  $script:ExitRequested = $true
  try { if ($script:Timer) { $script:Timer.Stop() } } catch {}
  try {
    if ($script:NodeProcess -and -not $script:NodeProcess.HasExited) {
      & taskkill.exe /PID $script:NodeProcess.Id /T /F 2>$null | Out-Null
    }
  } catch {}
  try { Remove-Item -LiteralPath $script:ReadyFile -Force -ErrorAction SilentlyContinue } catch {}
  try { Remove-Item -LiteralPath $script:StatePath -Force -ErrorAction SilentlyContinue } catch {}
  try {
    if ($script:Notify) {
      $script:Notify.Visible = $false
      $script:Notify.Dispose()
    }
  } catch {}
  try { if ($script:Mutex) { $script:Mutex.ReleaseMutex() } } catch {}
  try { [System.Windows.Forms.Application]::Exit() } catch {}
}

function Restart-GVScraper {
  if ($script:ExitRequested -or $script:Restarting) { return }
  $script:Restarting = $true
  try {
    try { if ($script:Timer) { $script:Timer.Stop() } } catch {}
    try { if ($script:Notify) { $script:Notify.Text = "GVScraper - 正在重启…" } } catch {}
    try { Stop-NodeServer } catch {}
    $ready = Start-NodeServer
    $script:ServerUrl = [string]$ready.url
    $script:DataDir = [string]$ready.dataDir
    Save-TrayState
    try { if ($script:Notify) { $script:Notify.Text = "GVScraper - 本地服务运行中" } } catch {}
    try {
      if ($script:Notify) {
        $script:Notify.ShowBalloonTip(
          3000,
          "GVScraper 已快速重启",
          "后台服务已重新启动，正在打开界面。",
          [System.Windows.Forms.ToolTipIcon]::Info
        )
      }
    } catch {}
    Open-GVScraper
  } catch {
    $script:NodeProcess = $null
    try { if ($script:Notify) { $script:Notify.Text = "GVScraper - 重启失败" } } catch {}
    try { Show-TrayError ("GVScraper 快速重启失败：" + $_.Exception.Message) } catch {}
  } finally {
    $script:Restarting = $false
    try { if ($script:Timer) { $script:Timer.Start() } } catch {}
  }
}

function Quote-Arg([string]$Value) {
  if ($Value -match '[\s"]') {
    return '"' + ($Value -replace '"', '\"') + '"'
  }
  return $Value
}

function Get-ServerArgLine {
  $argParts = @("src\server.js")
  if ($script:ServerArgs) {
    foreach ($arg in $script:ServerArgs) { $argParts += (Quote-Arg $arg) }
  }
  $argParts += @("--no-open", "--quiet", "--ready-file", (Quote-Arg $script:ReadyFile))
  return ($argParts -join " ")
}

function Save-TrayState {
  try {
    @{
      url = $script:ServerUrl
      pid = $script:NodeProcess.Id
      dataDir = $script:DataDir
      startedAt = (Get-Date).ToString("o")
    } | ConvertTo-Json | Set-Content -LiteralPath $script:StatePath -Encoding UTF8
  } catch {}
}

function Stop-NodeServer {
  if ($script:NodeProcess -and -not $script:NodeProcess.HasExited) {
    try { & taskkill.exe /PID $script:NodeProcess.Id /T /F 2>$null | Out-Null } catch {}
    try { [void]$script:NodeProcess.WaitForExit(5000) } catch {}
  }
  $script:NodeProcess = $null
  try { Remove-Item -LiteralPath $script:ReadyFile -Force -ErrorAction SilentlyContinue } catch {}
}

function Start-NodeServer {
  if (-not $script:NodeCommand) { throw "Node.js 路径尚未初始化。" }
  if (-not $script:ArgLine) { $script:ArgLine = Get-ServerArgLine }
  try { Remove-Item -LiteralPath $script:ReadyFile -Force -ErrorAction SilentlyContinue } catch {}
  $script:NodeProcess = Start-Process -FilePath $script:NodeCommand -ArgumentList $script:ArgLine -WorkingDirectory $script:Root -WindowStyle Hidden -PassThru

  $ready = $null
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $script:ReadyFile) {
      try {
        $candidate = Get-Content -LiteralPath $script:ReadyFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($candidate.url) {
          $ready = $candidate
          break
        }
      } catch {}
    }
    if ($script:NodeProcess.HasExited) { break }
    Start-Sleep -Milliseconds 200
  }
  if (-not $ready) {
    if ($script:NodeProcess -and -not $script:NodeProcess.HasExited) {
      try { & taskkill.exe /PID $script:NodeProcess.Id /T /F 2>$null | Out-Null } catch {}
    }
    throw "GVScraper 后台服务未能在 30 秒内启动。请在项目目录执行 node src\server.js 查看错误。"
  }
  return $ready
}

# 同一时间只运行一个托盘实例；再次双击 .bat 直接打开已有界面。
$script:Mutex = New-Object -TypeName System.Threading.Mutex -ArgumentList $false, "Local\GVScraperTray"
$acquired = $false
try {
  $acquired = $script:Mutex.WaitOne(0)
} catch [System.Threading.AbandonedMutexException] {
  $acquired = $true
}
if (-not $acquired) {
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $script:StatePath) {
      try {
        $existing = Get-Content -LiteralPath $script:StatePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($existing.url) {
          Start-Process ([string]$existing.url) | Out-Null
          break
        }
      } catch {}
    }
    Start-Sleep -Milliseconds 300
  }
  exit 0
}

try {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) {
    throw "Node.js 22.5 or newer is required. Download: https://nodejs.org/"
  }
  if (-not (Test-Path -LiteralPath (Join-Path $script:Root "src\server.js"))) {
    throw "Cannot find src\server.js under $($script:Root)."
  }
  $script:NodeCommand = $node.Path
  $script:ArgLine = Get-ServerArgLine
  $ready = Start-NodeServer

  $script:ServerUrl = [string]$ready.url
  $script:DataDir = [string]$ready.dataDir
  Save-TrayState

  [System.Windows.Forms.Application]::EnableVisualStyles()
  $script:Notify = New-Object System.Windows.Forms.NotifyIcon
  $iconPath = Join-Path $script:Root "assets\gvscraper.ico"
  if (Test-Path -LiteralPath $iconPath) {
    $script:Notify.Icon = New-Object -TypeName System.Drawing.Icon -ArgumentList $iconPath
  } else {
    $script:Notify.Icon = [System.Drawing.SystemIcons]::Application
  }
  $script:Notify.Text = "GVScraper - 本地服务运行中"

  $menu = New-Object System.Windows.Forms.ContextMenuStrip
  $openItem = New-Object System.Windows.Forms.ToolStripMenuItem("打开 GVScraper")
  $openItem.add_Click({ Open-GVScraper })
  $dataItem = New-Object System.Windows.Forms.ToolStripMenuItem("打开数据目录")
  $dataItem.add_Click({
    try {
      if ($script:DataDir -and (Test-Path -LiteralPath $script:DataDir)) {
        Start-Process "explorer.exe" -ArgumentList ('"' + $script:DataDir + '"') | Out-Null
      } else {
        Start-Process "explorer.exe" -ArgumentList ('"' + $script:Root + '"') | Out-Null
      }
    } catch {}
  })
  $restartItem = New-Object System.Windows.Forms.ToolStripMenuItem("快速重启")
  $restartItem.add_Click({ Restart-GVScraper })
  $exitItem = New-Object System.Windows.Forms.ToolStripMenuItem("退出 GVScraper（停止后台服务）")
  $exitItem.add_Click({ Stop-GVScraper })
  [void]$menu.Items.Add($openItem)
  [void]$menu.Items.Add($dataItem)
  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  [void]$menu.Items.Add($restartItem)
  [void]$menu.Items.Add($exitItem)
  $script:Menu = $menu
  $script:Notify.ContextMenuStrip = $menu
  $script:Notify.add_DoubleClick({ Open-GVScraper })
  $script:Notify.Visible = $true

  $script:Timer = New-Object System.Windows.Forms.Timer
  $script:Timer.Interval = 1500
  $script:Timer.add_Tick({
    if ($script:ExitRequested -or $script:Restarting) { return }
    if ($script:NodeProcess -and $script:NodeProcess.HasExited) {
      $script:ExitRequested = $true
      try { if ($script:Timer) { $script:Timer.Stop() } } catch {}
      try {
        if ($script:Notify) {
          $script:Notify.ShowBalloonTip(
            4000,
            "GVScraper 服务已退出",
            "后台服务已停止，可重新启动 .bat。",
            [System.Windows.Forms.ToolTipIcon]::Warning
          )
          Start-Sleep -Milliseconds 400
          $script:Notify.Visible = $false
          $script:Notify.Dispose()
        }
      } catch {}
      try { Remove-Item -LiteralPath $script:ReadyFile -Force -ErrorAction SilentlyContinue } catch {}
      try { Remove-Item -LiteralPath $script:StatePath -Force -ErrorAction SilentlyContinue } catch {}
      try { if ($script:Mutex) { $script:Mutex.ReleaseMutex() } } catch {}
      try { [System.Windows.Forms.Application]::Exit() } catch {}
    }
  })
  $script:Timer.Start()

  $script:Notify.ShowBalloonTip(
    3500,
    "GVScraper 已在后台运行",
    "双击托盘图标打开界面；右键可快速重启或退出服务。",
    [System.Windows.Forms.ToolTipIcon]::Info
  )
  if ($env:GVSCRAPER_TRAY_NO_OPEN -ne "1") {
    Start-Process $script:ServerUrl | Out-Null
  }
  [System.Windows.Forms.Application]::Run()
} catch {
  Show-TrayError ("GVScraper 启动失败：" + $_.Exception.Message)
  try {
    if ($script:NodeProcess -and -not $script:NodeProcess.HasExited) {
      & taskkill.exe /PID $script:NodeProcess.Id /T /F 2>$null | Out-Null
    }
  } catch {}
  try { Remove-Item -LiteralPath $script:ReadyFile -Force -ErrorAction SilentlyContinue } catch {}
  try { Remove-Item -LiteralPath $script:StatePath -Force -ErrorAction SilentlyContinue } catch {}
  try { if ($script:Mutex) { $script:Mutex.ReleaseMutex() } } catch {}
  exit 1
}
