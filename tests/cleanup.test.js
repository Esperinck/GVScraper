import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { nowIso } from "../src/db.js";

test("清理无主文件：删除无主 NFO/封面/剧照与空文件夹，保留有主与数据库引用文件", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-cleanup-"));
  const mediaDir = path.join(tmp, "media");
  const nestedDir = path.join(mediaDir, "nested");
  await fsp.mkdir(nestedDir, { recursive: true });
  const emptyDir = path.join(mediaDir, "empty-dir");
  const orphanOnlyDir = path.join(mediaDir, "orphan-only");
  const nestedEmptyDir = path.join(nestedDir, "empty-child");
  for (const dir of [emptyDir, orphanOnlyDir, nestedEmptyDir]) await fsp.mkdir(dir, { recursive: true });
  const files = [
    "keep.mp4",
    "keep.nfo",
    "keep-poster.jpg",
    "keep-fanart.webp",
    "orphan.nfo",
    "orphan-poster.jpg",
    "orphan-fanart.png",
    "dbonly.nfo",
    "nested/orphan2.nfo",
    "nested/video2.mp4",
    "nested/video2.nfo",
    "orphan-only/orphan3.nfo",
  ];
  for (const name of files) await fsp.writeFile(path.join(mediaDir, name), "demo");

  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const now = nowIso();
    app.service.store.db
      .prepare(
        `INSERT INTO files (root_id, path, dir, filename, ext, nfo_path, scanned_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(root.id, path.join(mediaDir, "dbonly.mp4"), mediaDir, "dbonly.mp4", ".mp4", path.join(mediaDir, "dbonly.nfo"), now, now);

    const job = app.service.startCleanupOrphans();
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
    assert.equal(finished.total, 5);
    assert.equal(finished.succeeded, 5);
    assert.equal(finished.failed, 0);
    for (const removed of ["orphan.nfo", "orphan-poster.jpg", "orphan-fanart.png", "nested/orphan2.nfo", "orphan-only/orphan3.nfo"]) {
      assert.equal(fs.existsSync(path.join(mediaDir, removed)), false, `${removed} 应被清理`);
    }
    for (const kept of files.filter((name) => !["orphan.nfo", "orphan-poster.jpg", "orphan-fanart.png", "nested/orphan2.nfo", "orphan-only/orphan3.nfo"].includes(name))) {
      assert.equal(fs.existsSync(path.join(mediaDir, kept)), true, `${kept} 不应被清理`);
    }
    for (const dir of [emptyDir, orphanOnlyDir, nestedEmptyDir]) {
      assert.equal(fs.existsSync(dir), false, `${path.relative(mediaDir, dir)} 应被清理`);
    }
    assert.equal(fs.existsSync(nestedDir), true, "仍含视频的文件夹不应被删除");
    assert.equal(fs.existsSync(mediaDir), true, "媒体根目录不应被删除");
    const op = app.service.store.listOperations(20).find((item) => item.type === "cleanup");
    assert.ok(op);
    assert.equal(op.detail.removed, 5);
    assert.equal(op.detail.removedFolders, 3);
    assert.equal(op.detail.failedFolders, 0);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("清理空文件夹：只剩 Thumbs.db / desktop.ini / .DS_Store 的目录也视为空并删除", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-cleanup-junk-"));
  const mediaDir = path.join(tmp, "media");
  const thumbsOnly = path.join(mediaDir, "只含缩略图缓存");
  const nested = path.join(mediaDir, "层级", "子层");
  const keepDir = path.join(mediaDir, "有视频");
  await fsp.mkdir(thumbsOnly, { recursive: true });
  await fsp.mkdir(nested, { recursive: true });
  await fsp.mkdir(keepDir, { recursive: true });
  await fsp.writeFile(path.join(thumbsOnly, "Thumbs.db"), "x");
  await fsp.writeFile(path.join(nested, "desktop.ini"), "x");
  await fsp.writeFile(path.join(nested, ".DS_Store"), "x");
  await fsp.writeFile(path.join(keepDir, "keep.mp4"), "video");
  await fsp.writeFile(path.join(keepDir, "Thumbs.db"), "x");

  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    await app.service.addRoot(mediaDir);
    const job = app.service.startCleanupOrphans();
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
    assert.equal(fs.existsSync(thumbsOnly), false, "只含 Thumbs.db 的目录应被删除");
    assert.equal(fs.existsSync(path.join(mediaDir, "层级")), false, "子目录清空后上层空目录也应被删除");
    assert.equal(fs.existsSync(keepDir), true, "仍含视频的目录保留");
    assert.equal(fs.existsSync(path.join(keepDir, "Thumbs.db")), true, "有内容的目录不动它的 Thumbs.db");
    const op = app.service.store.listOperations(20).find((item) => item.type === "cleanup");
    assert.ok(op);
    assert.equal(op.detail.removedFolders, 3);
    assert.equal(op.detail.removedJunkFiles, 3);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
