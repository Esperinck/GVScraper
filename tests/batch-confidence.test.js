import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

test("批量应用按置信度比例筛选：低于阈值的文件计入跳过而非失败", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-batch-confidence-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  for (const name of ["A-001 高置信.mp4", "B-002 中置信.mp4", "C-003 低置信.mp4"]) {
    await fsp.writeFile(path.join(mediaDir, name), "demo");
  }
  const app = createApp({ dataDir: path.join(tmp, "data") });
  const server = http.createServer(app.handler);
  try {
    const port = await listen(server);
    const base = `http://127.0.0.1:${port}`;
    const call = async (p, method = "GET", body) => {
      const res = await fetch(base + p, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: await res.json() };
    };
    const root = (await call("/api/roots", "POST", { path: mediaDir })).data.root;
    const scan = (await call("/api/scan", "POST", { rootId: root.id })).data.job;
    for (;;) {
      const j = (await call(`/api/jobs/${scan.id}`)).data;
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const files = (await call("/api/files")).data.files.sort((a, b) => a.id - b.id);
    assert.equal(files.length, 3);
    const workId = app.service.store.upsertWork({
      source: "gvwiki", sourceName: "GV WiKi", externalId: "test-work", code: "A-001",
      title: "测试作品", tags: [], actors: [],
    }, "GV WiKi");
    const confidences = [0.95, 0.85, 0.6];
    files.forEach((file, index) => {
      app.service.store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = ? WHERE id = ?").run(workId, confidences[index], file.id);
    });

    const bad = await call("/api/apply", "POST", { fileIds: files.map((f) => f.id), minConfidence: 1.5 });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error?.message || JSON.stringify(bad.data), /置信度/);

    const batch = await call("/api/apply", "POST", {
      fileIds: files.map((f) => f.id),
      minConfidence: 0.8,
      writeNfo: true,
      downloadPoster: false,
      downloadFanart: false,
    });
    assert.equal(batch.status, 202);
    let job;
    for (;;) {
      job = (await call(`/api/jobs/${batch.data.job.id}`)).data;
      if (["done", "failed", "cancelled"].includes(job.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(job.status, "done", JSON.stringify(job));
    assert.equal(job.total, 3);
    assert.equal(job.succeeded, 2);
    assert.equal(job.skipped, 1);
    assert.equal(job.failed, 0);
    assert.equal(job.processed, 3);
    assert.equal(job.minConfidence, 0.8);
    assert.deepEqual(job.result.skippedIds, [files[2].id]);
    assert.match(job.message, /成功 2.*跳过 1.*失败 0/);

    const after = (await call("/api/files")).data.files.sort((a, b) => a.id - b.id);
    assert.equal(after[0].status, "applied");
    assert.equal(after[1].status, "applied");
    assert.equal(after[2].status, "ready", "低于阈值的文件应保持原状态");
    assert.equal(after[2].nfoWritten, false);
  } finally {
    await new Promise((resolve) => server.close(resolve)).catch(() => {});
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
