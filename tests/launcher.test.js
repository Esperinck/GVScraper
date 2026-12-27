import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { createApp } from "../src/app.js";
import { startServer } from "../src/server.js";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

test("托盘启动器：server 启动后写出 ready 文件（url/port/pid/dataDir）", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-ready-"));
  const readyFile = path.join(tmp, "nested", "ready.json");
  const instance = await startServer({
    port: 0,
    host: "127.0.0.1",
    dataDir: path.join(tmp, "data"),
    openBrowser: false,
    quiet: true,
    readyFile,
  });
  try {
    assert.ok(fs.existsSync(readyFile));
    const ready = JSON.parse(fs.readFileSync(readyFile, "utf8"));
    assert.equal(ready.url, instance.url);
    assert.equal(ready.port, instance.port);
    assert.equal(ready.pid, process.pid);
    assert.equal(ready.dataDir, path.join(tmp, "data"));
    const response = await fetch(`${instance.url}/api/health`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
  } finally {
    await instance.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("本地端口设置：未传 --port 时读取已保存的 localPort", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-port-setting-"));
  const dataDir = path.join(tmp, "data");
  const previousPort = process.env.PORT;
  delete process.env.PORT;
  let instance;
  try {
    const port = await getFreePort();
    const seed = createApp({ dataDir });
    try {
      seed.service.updateSettings({ localPort: port });
    } finally {
      seed.close();
    }
    instance = await startServer({ dataDir, openBrowser: false, quiet: true });
    assert.equal(instance.port, port);
    assert.equal(instance.url, `http://127.0.0.1:${port}`);
  } finally {
    if (instance) await instance.close();
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
