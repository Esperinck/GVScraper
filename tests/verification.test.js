import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";

function blockedProvider() {
  return {
    info: { id: "gvdb", name: "GVDB", kind: "database", hosts: ["md.gvdb.org"], codePrefixes: [], titleKeywords: [] },
    supportsUrl: () => false,
    search: async () => {
      const error = new Error("GVDB 暂时限流或启用了人机校验（Imunify360/Cloudflare），本来源已暂停，其他来源仍会继续检索");
      error.code = "GVDB_BLOCKED";
      error.status = 403;
      error.url = "https://md.gvdb.org/?s=KG532";
      throw error;
    },
    fetchDetail: async () => {
      throw new Error("not used");
    },
  };
}

async function scanOne(app, filename) {
  const mediaDir = path.join(path.dirname(app.paths.dataDir), `media-${Date.now()}-${Math.random().toString(16).slice(2)}`);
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

function useGvdbOnly(app) {
  app.service.updateSettings({
    providers: Object.fromEntries(listProviderInfo().map((provider) => [provider.id, { enabled: provider.id === "gvdb" }])),
  });
  app.service.createProvider = (id) => (id === "gvdb" ? blockedProvider() : undefined);
}

test("搜索遇到 GVDB 人机验证时返回结构化提示并记录操作", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-verification-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "KG532.mp4");
    useGvdbOnly(app);
    const detail = await app.service.searchFile(file.id);
    assert.equal(detail.verification?.length, 1);
    assert.equal(detail.verification[0].source, "gvdb");
    assert.equal(detail.verification[0].status, 403);
    assert.match(detail.verification[0].message, /人机校验/);
    assert.match(detail.verification[0].url, /md\.gvdb\.org/);
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.verification[0].source, "gvdb");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("批量抓取遇到人机验证时任务累积来源提示", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-verification-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "KG532.mp4");
    useGvdbOnly(app);
    const job = app.service.startBatchSearch([file.id], { query: "", force: true });
    let finished = null;
    for (;;) {
      const current = app.service.getJob(job.id);
      if (["done", "failed", "cancelled"].includes(current.status)) {
        finished = current;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(finished.status, "done");
    assert.equal(finished.verification?.length, 1);
    assert.equal(finished.verification[0].source, "gvdb");
    assert.equal(finished.verification[0].count, 1);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
