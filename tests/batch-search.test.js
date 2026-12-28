import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";
import { startServer } from "../src/server.js";

function fakeKoProvider(delayMs = 0) {
  return {
    info: { id: "kocompany", name: "KO VIDEO", kind: "official", hosts: ["ko-video.com"] },
    supportsUrl: () => false,
    search: async (query) => {
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      const match = /KG\d{3}/.exec(String(query));
      if (!match) return [];
      return [
        {
          externalId: `fake-${match[0]}`,
          code: match[0],
          title: `作品 ${match[0]}`,
          coverUrl: "",
          fanartUrl: "",
          sampleImages: [],
          actors: [],
          tags: [],
          raw: { codes: [match[0]] },
        },
      ];
    },
    fetchDetail: async () => {
      throw new Error("not used");
    },
  };
}

async function waitJob(app, jobId) {
  for (;;) {
    const job = app.service.getJob(jobId);
    if (["done", "failed", "cancelled"].includes(job.status)) return job;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function seedFiles(app, names) {
  const mediaDir = path.join(path.dirname(app.paths.dataDir), "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  for (const name of names) await fsp.writeFile(path.join(mediaDir, name), "demo");
  const root = await app.service.addRoot(mediaDir);
  const scan = app.service.startScan(root.id);
  for (;;) {
    const job = app.service.getJob(scan.id);
    if (["done", "failed"].includes(job.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return app.service.listFiles({}).files;
}

function setupFakeKo(app, delayMs = 0) {
  const enabled = Object.fromEntries(listProviderInfo().map((p) => [p.id, { enabled: p.id === "kocompany" }]));
  app.service.updateSettings({ providers: enabled });
  app.service.createProvider = () => fakeKoProvider(delayMs);
}

test("后台批量抓取：服务端任务逐文件检索并写入候选，完成后保留任务结果", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-batch-search-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const files = await seedFiles(app, ["KG001.mp4", "KG002.mp4"]);
    setupFakeKo(app);
    const job = app.service.startBatchSearch(files.map((file) => file.id));
    assert.equal(job.type, "search");
    const done = await waitJob(app, job.id);
    assert.equal(done.status, "done", JSON.stringify(done));
    assert.equal(done.total, 2);
    assert.equal(done.processed, 2);
    assert.equal(done.succeeded, 2);
    assert.equal(done.failed, 0);
    assert.equal(done.currentFileId, null);
    for (const file of app.service.listFiles({}).files) {
      assert.ok(file.candidateCount > 0, file.filename);
    }
    const op = app.service.store.listOperations(20).find((item) => item.type === "search_batch");
    assert.equal(op.detail.succeeded, 2);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("后台批量抓取：取消在服务端生效，当前文件完成后停止", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-batch-search-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const files = await seedFiles(app, ["KG101.mp4", "KG102.mp4", "KG103.mp4"]);
    setupFakeKo(app, 350);
    const job = app.service.startBatchSearch(files.map((file) => file.id));
    for (let i = 0; i < 100; i += 1) {
      if (app.service.getJob(job.id).status === "running") break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    app.service.cancelJob(job.id);
    const cancelled = await waitJob(app, job.id);
    assert.equal(cancelled.status, "cancelled");
    assert.ok(cancelled.processed < 3);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("HTTP API：POST /api/search 启动后台批量抓取，刷新后仍可从 /api/jobs 查询", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-batch-search-api-"));
  const instance = await startServer({
    port: 0,
    host: "127.0.0.1",
    dataDir: path.join(tmp, "data"),
    openBrowser: false,
    quiet: true,
  });
  try {
    const files = await seedFiles(instance.app, ["KG201.mp4"]);
    setupFakeKo(instance.app, 200);
    const response = await fetch(`${instance.url}/api/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileIds: files.map((file) => file.id) }),
    });
    assert.equal(response.status, 202);
    const started = await response.json();
    assert.equal(started.job.type, "search");
    // 模拟页面刷新：新页面只通过 /api/jobs 读取任务，而不依赖启动它的页面状态。
    await new Promise((resolve) => setTimeout(resolve, 80));
    const list = await fetch(`${instance.url}/api/jobs?limit=12`).then((r) => r.json());
    assert.ok(list.jobs.some((job) => String(job.id) === String(started.job.id) && job.type === "search"));
    let current = started.job;
    for (;;) {
      current = await fetch(`${instance.url}/api/jobs/${encodeURIComponent(started.job.id)}`).then((r) => r.json());
      if (["done", "failed", "cancelled"].includes(current.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(current.status, "done");
    assert.equal(current.succeeded, 1);
  } finally {
    await instance.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("后台批量抓取：无结果不计入成功，单独累计 noResult 并写入提示", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-batch-empty-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const files = await seedFiles(app, ["KG301.mp4", "KG302.mp4"]);
    const enabled = Object.fromEntries(
      listProviderInfo().map((p) => [p.id, { enabled: p.id === "kocompany" }]),
    );
    app.service.updateSettings({ providers: enabled });
    app.service.createProvider = () => ({
      info: { id: "kocompany", name: "KO VIDEO", kind: "official", hosts: [] },
      supportsUrl: () => false,
      search: async () => [],
      fetchDetail: async () => {
        throw new Error("not used");
      },
    });
    const job = app.service.startBatchSearch(files.map((file) => file.id));
    const done = await waitJob(app, job.id);
    assert.equal(done.status, "done", JSON.stringify(done));
    assert.equal(done.processed, 2);
    assert.equal(done.succeeded, 0);
    assert.equal(done.noResult, 2);
    assert.equal(done.failed, 0);
    assert.match(done.message, /有结果 0/);
    assert.match(done.message, /无结果 2/);
    assert.equal(done.result.noResult, 2);
    for (const file of app.service.listFiles({}).files) {
      assert.equal(file.candidateCount, 0);
    }
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
