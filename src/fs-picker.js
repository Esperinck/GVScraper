import { spawn } from "node:child_process";
import os from "node:os";
import { AppError } from "./errors.js";

let pickerBusy = false;

function cleanInput(inputPath) {
  let raw = String(inputPath ?? "").trim();
  if (raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))) {
    raw = raw.slice(1, -1).trim();
  }
  return raw;
}

function runCommand(spawnImpl, command, args, { env = {}, windowsHide = true } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(command, args, {
        env: { ...process.env, ...env },
        windowsHide,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 0, stdout, stderr }));
  });
}

function windowsScript() {
  return [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    // Shell.Application uses the native Explorer folder dialog. WinForms
    // FolderBrowserDialog can fail to create a visible window in this app's
    // hidden background process on some Windows 11 setups.
    "$shell = New-Object -ComObject Shell.Application",
    "$root = 0",
    "if ($env:GV_PICK_INITIAL -and (Test-Path -LiteralPath $env:GV_PICK_INITIAL -PathType Container)) { $root = $env:GV_PICK_INITIAL }",
    "$folder = $shell.BrowseForFolder(0, '选择目录', 0x50, $root)",
    "if ($folder) { [Console]::Out.Write($folder.Self.Path) } else { [Console]::Out.Write('__CANCEL__') }",
  ].join("; ");
}

/**
 * 打开操作系统原生目录选择框。返回 { canceled, path }。
 * 始终在服务器所在机器上弹出系统窗口；浏览器本身不内置目录列表。
 */
export async function pickDirectory(initialPath = "", { platform = process.platform, spawnImpl = spawn } = {}) {
  if (pickerBusy) throw new AppError(409, "DIR_PICKER_BUSY", "已有一个系统目录选择窗口打开，请先完成或关闭它");
  const initial = cleanInput(initialPath) || os.homedir();
  pickerBusy = true;
  try {
    if (platform === "win32") {
      const result = await runCommand(
        spawnImpl,
        "powershell.exe",
        ["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", windowsScript()],
        {
        env: { GV_PICK_INITIAL: initial },
          // The dialog is a GUI window; windowsHide can hide PowerShell's first
          // window on Windows and make the picker appear to never open.
          windowsHide: false,
        },
      );
      const output = result.stdout.trim();
      if (result.code !== 0 && !output) {
        throw new AppError(500, "DIR_PICKER", `无法打开系统目录选择窗口：${result.stderr.trim() || "PowerShell 退出异常"}`);
      }
      if (!output || output === "__CANCEL__") return { canceled: true, path: null };
      return { canceled: false, path: output };
    }
    if (platform === "darwin") {
      const script = initial
        ? `POSIX path of (choose folder with prompt "选择目录" default location POSIX file "${initial.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}")`
        : 'POSIX path of (choose folder with prompt "选择目录")';
      const result = await runCommand(spawnImpl, "osascript", ["-e", script]);
      if (result.code !== 0) {
        if (/User canceled|\(-128\)/i.test(result.stderr)) return { canceled: true, path: null };
        throw new AppError(500, "DIR_PICKER", `无法打开系统目录选择窗口：${result.stderr.trim() || "osascript 退出异常"}`);
      }
      const output = result.stdout.trim().replace(/\/+$/, "") || "/";
      return output ? { canceled: false, path: output } : { canceled: true, path: null };
    }
    // Linux/BSD：优先 zenity，其次 kdialog。
    for (const [command, args] of [
      ["zenity", ["--file-selection", "--directory", "--title=选择目录", `--filename=${initial}${initial.endsWith("/") ? "" : "/"}`]],
      ["kdialog", ["--getexistingdirectory", initial]],
    ]) {
      try {
        const result = await runCommand(spawnImpl, command, args);
        if (result.code === 0) {
          const output = result.stdout.trim();
          return output ? { canceled: false, path: output } : { canceled: true, path: null };
        }
        if (result.code === 1 && !result.stdout.trim()) return { canceled: true, path: null };
        throw new AppError(500, "DIR_PICKER", `无法打开系统目录选择窗口：${result.stderr.trim() || `${command} 退出码 ${result.code}`}`);
      } catch (error) {
        if (error?.code === "ENOENT") continue;
        throw error;
      }
    }
    throw new AppError(501, "DIR_PICKER_UNAVAILABLE", "当前系统未找到可用的原生目录选择器（需要 zenity 或 kdialog）");
  } finally {
    pickerBusy = false;
  }
}
