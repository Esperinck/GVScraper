import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { nowIso } from "../src/db.js";

test("文件库封面筛选：无封面/有封面可组合状态查询", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-cover-filter-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const now = nowIso();
    const posterPath = path.join(mediaDir, "poster.jpg");
    await fsp.writeFile(posterPath, "poster");
    const coverWork = app.service.store.upsertWork({
      source: "gvwiki",
      sourceName: "GV WiKi",
      externalId: "cover-work",
      code: "COV-001",
      title: "有封面作品",
      coverUrl: "https://example.com/cover.jpg",
    }, "GV WiKi");
    const bareWork = app.service.store.upsertWork({
      source: "gvwiki",
      sourceName: "GV WiKi",
      externalId: "bare-work",
      code: "COV-002",
      title: "无封面作品",
      coverUrl: "",
    }, "GV WiKi");
    const insert = app.service.store.db.prepare(
      `INSERT INTO files (
         root_id, path, dir, filename, ext, code, parsed_title, match_status,
         confidence, candidates_json, matched_work_id, poster_written, poster_path,
         scanned_at, updated_at
       ) VALUES (?, ?, ?, ?, '.mp4', ?, ?, 'ready', 0.9, '[]', ?, ?, ?, ?, ?)`,
    );
    const add = (code, workId, posterWritten, poster) =>
      Number(
        insert.run(
          root.id,
          path.join(mediaDir, `${code}.mp4`),
          mediaDir,
          `${code}.mp4`,
          code,
          code,
          workId,
          posterWritten ? 1 : 0,
          poster,
          now,
          now,
        ).lastInsertRowid,
      );
    const remoteOnly = add("COV-003", coverWork, false, null);
    const noCoverWork = add("COV-004", bareWork, false, null);
    const localPoster = add("COV-005", bareWork, true, posterPath);
    const noWork = add("COV-006", null, false, null);

    const missing = app.service.listFiles({ cover: "missing" }).files.map((file) => file.id);
    const present = app.service.listFiles({ cover: "present" }).files.map((file) => file.id);
    assert.deepEqual(new Set(missing), new Set([noCoverWork, noWork]));
    assert.deepEqual(new Set(present), new Set([remoteOnly, localPoster]));
    assert.throws(() => app.service.listFiles({ cover: "bogus" }), /封面筛选只能/);

    const appliedMissing = app.service.listFiles({ status: "ready", cover: "missing" }).files.map((file) => file.id);
    assert.deepEqual(new Set(appliedMissing), new Set([noCoverWork, noWork]));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
