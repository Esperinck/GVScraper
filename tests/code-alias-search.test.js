import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";

function work(code, title) {
  return {
    externalId: `ko-${code}`,
    code,
    title,
    coverUrl: "",
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags: [],
    raw: { codes: [code] },
  };
}

async function scanOne(app, filename) {
  const mediaDir = path.join(path.dirname(app.paths.dataDir), "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, filename), "demo");
  const root = await app.service.addRoot(mediaDir);
  const job = app.service.startScan(root.id);
  for (;;) {
    const current = app.service.getJob(job.id);
    if (["done", "failed"].includes(current.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return app.service.listFiles({}).files[0];
}

function setupFakeKo(app, candidates) {
  app.service.updateSettings({
    providers: Object.fromEntries(listProviderInfo().map((p) => [p.id, { enabled: p.id === "kocompany" }])),
  });
  app.service.createProvider = () => ({
    info: { id: "kocompany", name: "KO VIDEO", kind: "official", hosts: [] },
    supportsUrl: () => false,
    search: async () => candidates,
    fetchDetail: async () => {
      throw new Error("not used");
    },
  });
}

test("旧番号搜索：KUR137 可匹配官方返回的 KKUR137", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-kur-alias-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "【Mix】KUR137.mp4");
    setupFakeKo(app, [work("KKUR137", "体育教師 11")]);
    const detail = await app.service.searchFile(file.id);
    assert.equal(detail.candidates.length, 1);
    assert.equal(detail.candidates[0].code, "KKUR137");
    assert.ok(detail.candidates[0].score >= 0.9);
    assert.equal(detail.file.status, "ready");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("旧番号搜索：有实质标题时不会把不同编号误判为同作品", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-kur-alias-negative-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "KKUR080 + KUR82 - 体育会専門変態ストーカー 3.mp4");
    setupFakeKo(app, [work("KKUR082", "エロい男は声でいかす")]);
    const detail = await app.service.searchFile(file.id);
    assert.equal(detail.candidates.length, 0);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
