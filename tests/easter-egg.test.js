import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../src/server.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("彩蛋：Logo 点击入口、视频资源与静态返回", async () => {
  const html = fs.readFileSync(path.join(ROOT, "src", "web", "index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(ROOT, "src", "web", "app.js"), "utf8");
  const videoPath = path.join(ROOT, "src", "web", "easter-egg.mp4");
  assert.match(html, /id="brand-logo"/);
  assert.match(appJs, /openEasterEgg/);
  assert.ok(fs.statSync(videoPath).size > 1000);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-easter-egg-"));
  const instance = await startServer({
    port: 0,
    host: "127.0.0.1",
    dataDir: path.join(tmp, "data"),
    openBrowser: false,
    quiet: true,
  });
  try {
    const response = await fetch(`${instance.url}/easter-egg.mp4`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "video/mp4");
    assert.equal((await response.arrayBuffer()).byteLength, fs.statSync(videoPath).size);
  } finally {
    await instance.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
