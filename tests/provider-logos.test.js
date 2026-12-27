import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listProviderInfo } from "../src/providers/index.js";
import { startServer } from "../src/server.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("数据源卡片：每个来源都有本地 logo 且静态资源可访问", async () => {
  const providers = listProviderInfo();
  assert.ok(providers.length > 0);
  for (const provider of providers) {
    assert.match(provider.logo, /^\/provider-logos\/[a-z0-9_-]+\.png$/, provider.id);
    const file = path.join(ROOT, "src", "web", provider.logo.slice(1));
    assert.ok(fs.existsSync(file), `${provider.id} 缺少 ${file}`);
    assert.ok(fs.statSync(file).size > 100, `${provider.id} logo 文件为空`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-logo-"));
  const instance = await startServer({
    port: 0,
    host: "127.0.0.1",
    dataDir: path.join(tmp, "data"),
    openBrowser: false,
    quiet: true,
  });
  try {
    const provider = providers[0];
    const response = await fetch(instance.url + provider.logo);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.ok((await response.arrayBuffer()).byteLength > 100);
  } finally {
    await instance.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
