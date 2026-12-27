import { spawn } from "node:child_process";
import { AppError } from "./errors.js";

function launchCommand(spawnImpl, command, args, { env = {} } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(command, args, {
        env: { ...process.env, ...env },
        windowsHide: true,
        stdio: "ignore",
      });
    } catch (error) {
      reject(error);
      return;
    }
    let settled = false;
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    // 等待打开命令自身退出（播放器/资源管理器由 ShellExecute 独立运行）。
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) resolve({ ok: true });
      else reject(new Error(`系统打开程序退出码 ${code ?? "未知"}`));
    });
  });
}

/**
 * 用系统默认程序打开本地文件或文件夹。
 * Windows 通过环境变量把路径传给 PowerShell，避免命令行拼接导致特殊字符注入。
 */
function windowsOpenScript() {
  return [
    "$ErrorActionPreference='Stop'",
    "$psi = New-Object System.Diagnostics.ProcessStartInfo",
    "$psi.FileName = $env:GVSCRAPER_OPEN_PATH",
    "$psi.UseShellExecute = $true",
    "[System.Diagnostics.Process]::Start($psi) | Out-Null",
    "if ($env:GVSCRAPER_OPEN_ACTIVATE -eq '1') {",
    "  try {",
    "    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class GvWin32 { [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId); [DllImport(\"user32.dll\")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach); [DllImport(\"user32.dll\")] public static extern bool BringWindowToTop(IntPtr hWnd); [DllImport(\"user32.dll\")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab); }'",
    "    Start-Sleep -Milliseconds 450",
    "    $targetUri = ([Uri][IO.Path]::GetFullPath($env:GVSCRAPER_OPEN_PATH)).AbsoluteUri",
    "    for ($i = 0; $i -lt 18; $i++) {",
    "      $shell = New-Object -ComObject Shell.Application",
    "      $win = @($shell.Windows()) | Where-Object { $_.LocationURL -and ($_.LocationURL -ieq $targetUri) } | Select-Object -First 1",
    "      if ($win) {",
    "        $hwnd = [IntPtr]$win.HWND",
    "        $fgPid = [uint32]0",
    "        $targetPid = [uint32]0",
    "        $fgThread = [GvWin32]::GetWindowThreadProcessId([GvWin32]::GetForegroundWindow(), [ref]$fgPid)",
    "        $targetThread = [GvWin32]::GetWindowThreadProcessId($hwnd, [ref]$targetPid)",
    "        [GvWin32]::AttachThreadInput($fgThread, $targetThread, $true) | Out-Null",
    "        [GvWin32]::ShowWindow($hwnd, 9) | Out-Null",
    "        [GvWin32]::BringWindowToTop($hwnd) | Out-Null",
    "        [GvWin32]::SwitchToThisWindow($hwnd, $true)",
    "        [GvWin32]::SetForegroundWindow($hwnd) | Out-Null",
    "        [GvWin32]::AttachThreadInput($fgThread, $targetThread, $false) | Out-Null",
    "        break",
    "      }",
    "      Start-Sleep -Milliseconds 150",
    "    }",
    "  } catch {}",
    "}",
  ].join("; ");
}

export async function openLocalPath(targetPath, { platform = process.platform, spawnImpl = spawn, activate = false } = {}) {
  const target = String(targetPath ?? "");
  if (!target) throw new AppError(400, "BAD_PATH", "缺少要打开的路径");
  try {
    if (platform === "win32") {
      await launchCommand(
        spawnImpl,
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          windowsOpenScript(),
        ],
        { env: { GVSCRAPER_OPEN_PATH: target, GVSCRAPER_OPEN_ACTIVATE: activate ? "1" : "0" } },
      );
    } else if (platform === "darwin") {
      await launchCommand(spawnImpl, "open", [target]);
    } else {
      await launchCommand(spawnImpl, "xdg-open", [target]);
    }
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new AppError(501, "OPEN_UNAVAILABLE", "当前系统缺少可用的文件打开程序（Windows 需要 PowerShell，Linux 需要 xdg-open）");
    }
    throw new AppError(500, "OPEN_FAILED", `打开失败：${error?.message || error}`);
  }
  return { ok: true, path: target };
}
