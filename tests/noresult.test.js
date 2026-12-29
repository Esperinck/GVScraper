import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fakeProvider(id, name, kind, search) {
  return {
    info: { id, name, kind, hosts: [], codePrefixes: [], titleKeywords: [] },
    supportsUrl: () => false,
    search,
    fetchDetail: async () => {
      throw new Error("not used");
    },
  };
}

async function scanFiles(app, names) {
  const mediaDir = path.join(path.dirname(app.paths.dataDir), "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  for (const name of names) await fsp.writeFile(path.join(mediaDir, name), "demo");
  const root = await app.service.addRoot(mediaDir);
  const job = app.service.startScan(root.id);
  for (;;) {
    const current = app.service.getJob(job.id);
    if (["done", "failed"].includes(current.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return app.service.listFiles({}).files;
}

function setupProviders(app, search) {
  app.service.updateSettings({
    providers: Object.fromEntries(listProviderInfo().map((p) => [p.id, { enabled: p.id === "gvdb" }])),
  });
  app.service.createProvider = () => fakeProvider("gvdb", "GVDB", "database", search);
}

test("搜索无候选：文件归入「无结果」，与从未搜索的待匹配区分开", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-noresult-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const files = await scanFiles(app, ["NO-HIT-001.mp4", "UNSEARCHED-002.mp4"]);
    const hit = files.find((f) => f.filename === "NO-HIT-001.mp4");
    const untouched = files.find((f) => f.filename === "UNSEARCHED-002.mp4");
    setupProviders(app, async () => []);
    const detail = await app.service.searchFile(hit.id);
    assert.equal(detail.file.status, "noresult");
    assert.equal(detail.candidates.length, 0);
    assert.equal(app.service.getFileRow(untouched.id).match_status, "unmatched");

    const stats = app.service.dashboard().stats;
    assert.equal(stats.noresult, 1);
    assert.equal(stats.unmatched, 1);

    const list = app.service.listFiles({ status: "noresult" });
    assert.equal(list.total, 1);
    assert.equal(list.files[0].id, hit.id);

    // 无结果文件可继续搜索，也可移入旧档
    const archived = await app.service.archiveFile(hit.id);
    assert.equal(archived.file.status, "noresult");
    assert.ok(archived.file.path.includes(`${path.sep}旧档${path.sep}`));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("搜索无候选：只有来源全部失败时才记为错误", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-noresult-error-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const files = await scanFiles(app, ["FAIL-001.mp4"]);
    setupProviders(app, async () => {
      throw new Error("网络错误");
    });
    const detail = await app.service.searchFile(files[0].id);
    assert.equal(detail.file.status, "error");
    const stats = app.service.dashboard().stats;
    assert.equal(stats.errors, 1);
    assert.equal(stats.noresult, 0);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("界面：全局刮削弹窗提供待匹配/错误/无结果勾选框", () => {
  const appJs = fs.readFileSync(path.join(ROOT, "src", "web", "app.js"), "utf8");
  assert.match(appJs, /noresult: \{ label: "无结果" \}/);
  assert.match(appJs, /type: "batch-fetch"/);
  assert.match(appJs, /id: "batch-fetch-form"/);
  assert.match(appJs, /batch-fetch-noresult/);
  assert.match(appJs, /batch-fetch-unmatched/);
  assert.match(appJs, /batch-fetch-error/);
  assert.match(appJs, /有结果/);
});
