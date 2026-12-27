import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { openLocalPath } from "../src/open-path.js";
import { startServer } from "../src/server.js";

function fakeSpawn({ code = 0, stderr = "", error = null } = {}) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout = new EventEmitter();
    process.nextTick(() => {
      if (error) child.emit("error", error);
      else {
        if (stderr) child.stderr.emit("data", Buffer.from(stderr, "utf8"));
        child.emit("close", code);
      }
    });
    return child;
  };
  return { calls, spawnImpl };
}

async function scanOne(app, name = "A-001 作品.mp4") {
  const mediaDir = path.join(path.dirname(app.paths.dataDir), "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  const filePath = path.join(mediaDir, name);
  await fsp.writeFile(filePath, "demo");
  const root = await app.service.addRoot(mediaDir);
  const job = app.service.startScan(root.id);
  for (;;) {
    const current = app.service.getJob(job.id);
    if (["done", "failed"].includes(current.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return { mediaDir, filePath, file: app.service.listFiles({}).files[0] };
}

test("打开本地文件/文件夹：Windows 通过环境变量传路径，避免特殊字符命令行注入", async () => {
  const target = 'C:\\媒体\\A & B "quote".mp4';
  const win = fakeSpawn();
  const result = await openLocalPath(target, { platform: "win32", spawnImpl: win.spawnImpl });
  assert.deepEqual(result, { ok: true, path: target });
  assert.equal(win.calls[0].command, "powershell.exe");
  assert.ok(win.calls[0].args.includes("-NoProfile"));
  assert.equal(win.calls[0].options.env.GVSCRAPER_OPEN_PATH, target);
  assert.equal(win.calls[0].options.env.GVSCRAPER_OPEN_ACTIVATE, "0");
  assert.equal(win.calls[0].options.windowsHide, true);
  // Windows 不能用 detached 启动 PowerShell：否则 ShellExecute 不会在当前桌面打开窗口。
  assert.notEqual(win.calls[0].options.detached, true);

  const activated = fakeSpawn();
  await openLocalPath(target, { platform: "win32", spawnImpl: activated.spawnImpl, activate: true });
  assert.equal(activated.calls[0].options.env.GVSCRAPER_OPEN_ACTIVATE, "1");

  const mac = fakeSpawn();
  await openLocalPath("/tmp/A & B.mp4", { platform: "darwin", spawnImpl: mac.spawnImpl });
  assert.equal(mac.calls[0].command, "open");
  assert.deepEqual(mac.calls[0].args, ["/tmp/A & B.mp4"]);
});

test("打开本地文件：打开失败与系统缺少打开程序时给出明确错误", async () => {
  const denied = Object.assign(new Error("spawn powershell.exe EACCES"), { code: "EACCES" });
  await assert.rejects(
    () => openLocalPath("C:\\missing.mp4", { platform: "win32", spawnImpl: fakeSpawn({ error: denied }).spawnImpl }),
    /打开失败/,
  );
  const missing = Object.assign(new Error("spawn xdg-open ENOENT"), { code: "ENOENT" });
  await assert.rejects(
    () => openLocalPath("/tmp/missing.mp4", { platform: "linux", spawnImpl: fakeSpawn({ error: missing }).spawnImpl }),
    /缺少可用的文件打开程序/,
  );
});

test("文件详情打开目标：file 选择影片路径，folder 选择所在文件夹，缺失时拒绝", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-open-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const { mediaDir, filePath, file } = await scanOne(app);
    const opened = [];
    app.service.openPath = async (value, options) => {
      opened.push({ value, options });
      return { ok: true, path: value };
    };
    assert.deepEqual(await app.service.openFileTarget(file.id, "file"), { ok: true, target: "file", path: filePath });
    assert.deepEqual(await app.service.openFileTarget(file.id, "folder"), { ok: true, target: "folder", path: mediaDir });
    assert.deepEqual(opened[0], { value: filePath, options: undefined });
    assert.deepEqual(opened[1], { value: mediaDir, options: { activate: true } });
    await assert.rejects(() => app.service.openFileTarget(file.id, "other"), /只能是 file 或 folder/);

    fs.unlinkSync(filePath);
    await assert.rejects(() => app.service.openFileTarget(file.id, "file"), /影片文件不存在/);
    await fsp.rm(mediaDir, { recursive: true, force: true });
    await assert.rejects(() => app.service.openFileTarget(file.id, "folder"), /文件夹不存在/);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("HTTP API：POST /api/files/:id/open 调用系统打开并返回目标类型", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-open-api-"));
  const instance = await startServer({
    port: 0,
    host: "127.0.0.1",
    dataDir: path.join(tmp, "data"),
    openBrowser: false,
    quiet: true,
  });
  try {
    const { filePath, file } = await scanOne(instance.app, "B-002.mp4");
    const opened = [];
    instance.app.service.openPath = async (value) => {
      opened.push(value);
      return { ok: true, path: value };
    };
    const response = await fetch(`${instance.url}/api/files/${file.id}/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: "file" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, target: "file", path: filePath });
    assert.deepEqual(opened, [filePath]);
  } finally {
    await instance.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
