import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../src/server.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("程序图标资产：ICO 多尺寸、SVG 与网页引用齐全", () => {
  const ico = fs.readFileSync(path.join(ROOT, "assets", "gvscraper.ico"));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 5, "ICO 应包含多个尺寸");
  const svg = fs.readFileSync(path.join(ROOT, "assets", "gvscraper.svg"), "utf8");
  assert.match(svg, /<svg/);
  assert.match(svg, /data:image\/png;base64,/);
  const html = fs.readFileSync(path.join(ROOT, "src", "web", "index.html"), "utf8");
  assert.match(html, /href="\/favicon\.svg(?:\?[^"]*)?"/);
  assert.match(html, /href="\/favicon\.ico(?:\?[^"]*)?"/);
  assert.match(html, /class="brand-mark"[\s\S]*<img src="\/favicon\.svg"/);
  const tray = fs.readFileSync(path.join(ROOT, "scripts", "gvscraper-tray.ps1"), "utf8");
  assert.match(tray, /assets\\gvscraper\.ico/);
  assert.match(tray, /快速重启/);
  assert.match(tray, /Restart-GVScraper/);
  assert.match(tray, /GVMenuRenderer/);
  assert.doesNotMatch(tray, /RenderMode\s*=/);
  assert.match(tray, /SetProcessDpiAwarenessContext/);
});

test("图标静态资源：favicon 与 apple-touch-icon 可由服务返回", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-icon-"));
  const instance = await startServer({
    port: 0,
    host: "127.0.0.1",
    dataDir: path.join(tmp, "data"),
    openBrowser: false,
    quiet: true,
  });
  try {
    for (const [pathname, type] of [
      ["/favicon.ico", "image/x-icon"],
      ["/favicon.svg", "image/svg+xml"],
      ["/favicon-32.png", "image/png"],
      ["/apple-touch-icon.png", "image/png"],
    ]) {
      const response = await fetch(instance.url + pathname);
      assert.equal(response.status, 200, pathname);
      assert.equal(response.headers.get("content-type"), type, pathname);
      assert.ok((await response.arrayBuffer()).byteLength > 100, pathname);
    }
  } finally {
    await instance.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
