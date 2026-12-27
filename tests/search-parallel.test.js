import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";

test("搜索：多个来源并行请求，等待时间为最慢来源而非总和", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-search-parallel-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await fsp.mkdir(mediaDir, { recursive: true });
    await fsp.writeFile(path.join(mediaDir, "KG532.mp4"), "demo");
    const root = await app.service.addRoot(mediaDir);
    const scan = app.service.startScan(root.id);
    for (;;) {
      const job = app.service.getJob(scan.id);
      if (["done", "failed"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const file = app.service.listFiles({}).files[0];
    app.service.updateSettings({
      providers: Object.fromEntries(
        listProviderInfo().map((provider) => [provider.id, { enabled: provider.id === "kocompany" || provider.id === "ko_shop" }]),
      ),
    });
    let active = 0;
    let maxActive = 0;
    const fakeProvider = (id, name, kind) => ({
      info: { id, name, kind },
      search: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 80));
        active -= 1;
        return [];
      },
    });
    const providers = {
      kocompany: fakeProvider("kocompany", "KO VIDEO", "official"),
      ko_shop: fakeProvider("ko_shop", "KO-SHOP", "official"),
    };
    app.service.createProvider = (id) => providers[id];
    await app.service.searchFile(file.id);
    assert.equal(maxActive, 2);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
