import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";

function candidate(source, externalId, code, title, score, coverUrl) {
  return {
    source,
    sourceName: source === "gvwiki" ? "GV Wi Ki" : "KO VIDEO",
    externalId,
    code,
    title,
    coverUrl,
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags: [],
    raw: { codes: [code] },
    score,
    reasons: [],
  };
}

test("重选待应用文件：自动选中的文件按 GV Wi Ki 优先级切换，手动选择保持不变", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-reselect-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await fsp.mkdir(mediaDir, { recursive: true });
    await fsp.writeFile(path.join(mediaDir, "A-001.mp4"), "one");
    await fsp.writeFile(path.join(mediaDir, "A-002.mp4"), "two");
    const root = await app.service.addRoot(mediaDir);
    const scan = app.service.startScan(root.id);
    for (;;) {
      const job = app.service.getJob(scan.id);
      if (["done", "failed"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const files = app.service.listFiles({}).files.sort((a, b) => a.id - b.id);
    const title = "テスト作品";
    const currentWork = app.service.store.upsertWork(
      candidate("kocompany", "ko-A-001", "A-001", title, 0.98, "https://ko.example/cover.jpg"),
      "KO VIDEO",
    );
    const candidates = [
      candidate("kocompany", "ko-A-001", "A-001", title, 0.98, "https://ko.example/cover.jpg"),
      candidate("gvwiki", "gvwiki:A-001", "A-001", title, 0.95, "https://gvwiki.example/cover.jpg"),
    ];
    const update = app.service.store.db.prepare(
      `UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.98, candidates_json = ?, updated_at = ? WHERE id = ?`,
    );
    for (const file of files) {
      update.run(currentWork, JSON.stringify(candidates), new Date().toISOString(), file.id);
    }
    app.service.store.addOperation("search", "auto", files[0].id, { autoSelected: true });
    app.service.store.addOperation("search", "auto", files[1].id, { autoSelected: true });
    app.service.store.addOperation("select", "manual", files[1].id, { source: "kocompany" });

    const result = app.service.reselectReadyFiles();
    assert.equal(result.total, 2);
    assert.equal(result.changed, 1);
    assert.equal(result.skippedManual, 1);
    const first = app.service.getFileDetail(files[0].id);
    const second = app.service.getFileDetail(files[1].id);
    assert.equal(first.work.source, "gvwiki");
    assert.equal(first.file.status, "ready");
    assert.equal(second.work.source, "kocompany");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
