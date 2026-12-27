import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server.js";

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
