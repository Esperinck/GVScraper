import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";

async function scanMedia(app, mediaDir, names) {
  await fsp.mkdir(mediaDir, { recursive: true });
  for (const name of names) {
    const target = path.join(mediaDir, name);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, "demo");
  }
  const root = await app.service.addRoot(mediaDir);
  const scan = app.service.startScan(root.id);
  for (;;) {
    const job = app.service.getJob(scan.id);
    if (["done", "failed"].includes(job.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return root;
}

test("移入旧档：单个待匹配文件移动到媒体目录下的旧档文件夹", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-archive-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await scanMedia(app, mediaDir, ["ARCH-001.mp4"]);
    const file = app.service.listFiles({}).files[0];
    const detail = await app.service.archiveFile(file.id);
    const archiveDir = path.join(mediaDir, "旧档");
    assert.equal(detail.file.path, path.join(archiveDir, "ARCH-001.mp4"));
    assert.ok(fs.existsSync(detail.file.path));
    assert.equal(detail.file.status, "unmatched");
    const row = app.service.getFileRow(file.id);
    assert.equal(row.dir, archiveDir);
    await assert.rejects(() => app.service.archiveFile(file.id), /已经在旧档文件夹中/);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("移入旧档：批量移动、同名冲突追加序号、非待匹配文件跳过", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-archive-batch-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await scanMedia(app, mediaDir, ["a/same.mp4", "b/same.mp4", "READY-001.mp4"]);
    const files = app.service.listFiles({}).files;
    const ready = files.find((file) => file.filename === "READY-001.mp4");
    app.service.store.db.prepare("UPDATE files SET match_status = 'ready' WHERE id = ?").run(ready.id);
    const result = await app.service.archiveFiles(files.map((file) => file.id));
    assert.equal(result.moved, 2);
    assert.equal(result.skipped, 1);
    assert.equal(result.failed, 0);
    const archiveDir = path.join(mediaDir, "旧档");
    assert.ok(fs.existsSync(path.join(archiveDir, "same.mp4")));
    assert.ok(fs.existsSync(path.join(archiveDir, "same (2).mp4")));
    const readyRow = app.service.getFileRow(ready.id);
    assert.equal(readyRow.match_status, "ready");
    assert.equal(readyRow.dir, mediaDir);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("移入旧档：同名 NFO 旁路文件跟随移动并更新数据库路径", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-archive-sidecar-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await scanMedia(app, mediaDir, ["SIDE-001.mp4"]);
    const file = app.service.listFiles({}).files[0];
    const nfoPath = path.join(mediaDir, "SIDE-001.nfo");
    await fsp.writeFile(nfoPath, "<movie></movie>");
    app.service.store.db.prepare("UPDATE files SET nfo_path = ? WHERE id = ?").run(nfoPath, file.id);
    const rowBefore = app.service.getFileRow(file.id);
    await app.service.archiveFile(file.id);
    const archiveDir = path.join(mediaDir, "旧档");
    const rowAfter = app.service.getFileRow(file.id);
    assert.equal(rowAfter.path, path.join(archiveDir, "SIDE-001.mp4"));
    assert.equal(rowAfter.nfo_path, path.join(archiveDir, "SIDE-001.nfo"));
    assert.ok(fs.existsSync(rowAfter.nfo_path));
    assert.equal(fs.existsSync(nfoPath), false);
    assert.equal(rowBefore.nfo_path, nfoPath);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
