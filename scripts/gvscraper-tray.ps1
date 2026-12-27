param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ServerArgs
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$script:DpiAwarenessSource = @"
using System;
using System.Runtime.InteropServices;

public static class GVDpiAwareness {
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    public static bool Enable() {
        try {
            // Per-monitor v2 awareness keeps the tray menu and text sharp on
            // Windows 10/11 scaling (125%, 150%, 200%).
            return SetProcessDpiAwarenessContext(new IntPtr(-4));
        } catch {
            try { return SetProcessDPIAware(); } catch { return false; }
        }
    }
}
"@
Add-Type -TypeDefinition $script:DpiAwarenessSource
try { [void][GVDpiAwareness]::Enable() } catch {}
try { [System.Windows.Forms.Application]::SetCompatibleTextRenderingDefault($false) } catch {}

$script:MenuRendererSource = @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

public class GVMenuColorTable : ProfessionalColorTable {
    public override Color MenuBorder { get { return Color.FromArgb(52, 62, 74); } }
    public override Color MenuItemBorder { get { return Color.FromArgb(72, 64, 48); } }
    public override Color MenuItemSelected { get { return Color.FromArgb(38, 45, 56); } }
    public override Color MenuItemPressedGradientBegin { get { return Color.FromArgb(43, 51, 62); } }
    public override Color MenuItemPressedGradientEnd { get { return Color.FromArgb(29, 35, 44); } }
    public override Color ToolStripDropDownBackground { get { return Color.FromArgb(17, 21, 27); } }
    public override Color ToolStripBorder { get { return Color.FromArgb(52, 62, 74); } }
    public override Color ImageMarginGradientBegin { get { return Color.FromArgb(17, 21, 27); } }
    public override Color ImageMarginGradientMiddle { get { return Color.FromArgb(17, 21, 27); } }
    public override Color ImageMarginGradientEnd { get { return Color.FromArgb(17, 21, 27); } }
    public override Color SeparatorDark { get { return Color.FromArgb(43, 51, 62); } }
    public override Color SeparatorLight { get { return Color.FromArgb(27, 33, 42); } }
}

public class GVMenuRenderer : ToolStripProfessionalRenderer {
    public GVMenuRenderer() : base(new GVMenuColorTable()) {
        RoundedEdges = false;
    }

    protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) {
        e.Graphics.Clear(Color.FromArgb(17, 21, 27));
    }

    protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {
        using (var pen = new Pen(Color.FromArgb(52, 62, 74))) {
            var rect = new Rectangle(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
            e.Graphics.DrawRectangle(pen, rect);
        }
    }

    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
        if (!e.Item.Selected || !e.Item.Enabled) {
            base.OnRenderMenuItemBackground(e);
            return;
        }
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        var rect = new Rectangle(4, 2, Math.Max(0, e.Item.Width - 8), Math.Max(0, e.Item.Height - 4));
        using (var path = RoundedRect(rect, 7))
        using (var brush = new SolidBrush(Color.FromArgb(39, 47, 58)))
        using (var pen = new Pen(Color.FromArgb(72, 64, 48))) {
            e.Graphics.FillPath(brush, path);
            e.Graphics.DrawPath(pen, path);
        }
    }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
        e.Graphics.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        if (e.Item is ToolStripLabel) {
            e.TextColor = Color.FromArgb(232, 190, 122);
        } else if (e.Item.Tag as string == "danger") {
            e.TextColor = e.Item.Selected ? Color.FromArgb(255, 180, 176) : Color.FromArgb(232, 139, 136);
        } else if (!e.Item.Enabled) {
            e.TextColor = Color.FromArgb(103, 111, 122);
        } else if (e.Item.Selected) {
            e.TextColor = Color.FromArgb(243, 214, 157);
        } else {
            e.TextColor = Color.FromArgb(232, 235, 239);
        }
        base.OnRenderItemText(e);
    }

    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
        using (var pen = new Pen(Color.FromArgb(43, 51, 62))) {
            int y = e.Item.Height / 2;
            e.Graphics.DrawLine(pen, 12, y, Math.Max(12, e.Item.Width - 12), y);
        }
    }

    private static GraphicsPath RoundedRect(Rectangle bounds, int radius) {
        var path = new GraphicsPath();
        int diameter = radius * 2;
        if (bounds.Width <= 0 || bounds.Height <= 0) return path;
        path.AddArc(bounds.X, bounds.Y, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Y, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }
}
"@
Add-Type -TypeDefinition $script:MenuRendererSource -ReferencedAssemblies System.Windows.Forms,System.Drawing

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
  $menu.Renderer = New-Object GVMenuRenderer
  $menu.BackColor = [System.Drawing.Color]::FromArgb(17, 21, 27)
  $menu.ForeColor = [System.Drawing.Color]::FromArgb(232, 235, 239)
  $menu.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 9.5, [System.Drawing.FontStyle]::Regular)
  $menu.ShowImageMargin = $false
  $menu.ShowCheckMargin = $false
  $menu.Padding = New-Object System.Windows.Forms.Padding(6)
  $menu.DropShadowEnabled = $true

  $header = New-Object System.Windows.Forms.ToolStripLabel("GVScraper  ·  本地服务运行中")
  $header.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 9.5, [System.Drawing.FontStyle]::Bold)
  $header.Padding = New-Object System.Windows.Forms.Padding(10, 8, 10, 6)
  [void]$menu.Items.Add($header)
  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

  $openItem = New-Object System.Windows.Forms.ToolStripMenuItem("打开 GVScraper")
  $openItem.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 9.5, [System.Drawing.FontStyle]::Bold)
  $openItem.Padding = New-Object System.Windows.Forms.Padding(10, 7, 10, 7)
  $openItem.add_Click({ Open-GVScraper })
  $dataItem = New-Object System.Windows.Forms.ToolStripMenuItem("打开数据目录")
  $dataItem.Padding = New-Object System.Windows.Forms.Padding(10, 7, 10, 7)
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
  $restartItem.Padding = New-Object System.Windows.Forms.Padding(10, 7, 10, 7)
  $restartItem.add_Click({ Restart-GVScraper })
  $exitItem = New-Object System.Windows.Forms.ToolStripMenuItem("退出 GVScraper（停止后台服务）")
  $exitItem.Padding = New-Object System.Windows.Forms.Padding(10, 7, 10, 7)
  $exitItem.Tag = "danger"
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
