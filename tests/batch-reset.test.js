import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { nowIso } from "../src/db.js";

test("批量重置：清空候选、作品引用和状态，并记录一次操作", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-batch-reset-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const now = nowIso();
    const insert = app.service.store.db.prepare(
      `INSERT INTO files (
         root_id, path, dir, filename, ext, code, parsed_title, match_status,
         confidence, candidates_json, error, scanned_at, updated_at
       ) VALUES (?, ?, ?, ?, '.mp4', ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const ids = [];
    for (const [code, status] of [["SBA-0123", "ready"], ["FC-2576964", "applied"], ["BOB-133", "ignored"]]) {
      const filename = `${code}.mp4`;
      const result = insert.run(
        root.id,
        path.join(mediaDir, filename),
        mediaDir,
        filename,
        code,
        code,
        status,
        0.9,
        JSON.stringify([{ source: "gvdb", code, title: "demo" }]),
        status === "applied" ? "old error" : null,
        now,
        now,
      );
      ids.push(Number(result.lastInsertRowid));
    }

    const result = app.service.resetFiles(ids);
    assert.equal(result.reset, 3);
    const rows = app.service.store.db
      .prepare(`SELECT match_status, confidence, candidates_json, matched_work_id, error FROM files WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids);
    for (const row of rows) {
      assert.equal(row.match_status, "unmatched");
      assert.equal(row.confidence, 0);
      assert.equal(row.candidates_json, null);
      assert.equal(row.matched_work_id, null);
      assert.equal(row.error, null);
    }
    const op = app.service.store.listOperations(20).find((item) => item.type === "reset");
    assert.equal(op.detail.count, 3);
    assert.equal(op.fileId, null);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
