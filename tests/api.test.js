import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

async function call(base, pathname, { method = "GET", body } = {}) {
  const response = await fetch(base + pathname, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer());
  return { status: response.status, data, contentType: type };
}

async function waitJob(base, jobId) {
  for (let i = 0; i < 200; i += 1) {
    const { data } = await call(base, `/api/jobs/${jobId}`);
    if (["done", "failed", "cancelled"].includes(data.status)) return data;
    await sleep(20);
  }
  throw new Error("job timeout");
}

test("HTTP API 闭环：目录、扫描、候选选择、应用、作品库与批量任务", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-api-"));
  const mediaDir = path.join(tmp, "媒体库");
  const dataDir = path.join(tmp, "data");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, "[KG532] DGS -男子学園スポーツ特待生-.mp4"), "fake video bytes");
  const app = createApp({ dataDir });
  const server = http.createServer(app.handler);
  let base;
  try {
    const port = await listen(server);
    base = `http://127.0.0.1:${port}`;

    const health = await call(base, "/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.dataDir, dataDir);

    const dash0 = await call(base, "/api/dashboard");
    assert.equal(dash0.data.stats.totalFiles, 0);
    assert.ok(dash0.data.providers.some((p) => p.id === "gvwiki"));

    const badRoot = await call(base, "/api/roots", { method: "POST", body: { path: path.join(tmp, "不存在") } });
    assert.equal(badRoot.status, 400);
    assert.match(badRoot.data.error.message, /目录不存在/);

    const added = await call(base, "/api/roots", { method: "POST", body: { path: mediaDir } });
    assert.equal(added.status, 201);
    assert.equal(added.data.root.path, mediaDir);
    assert.equal(added.data.root.exists, true);
    const rootId = added.data.root.id;

    const scanRes = await call(base, "/api/scan", { method: "POST", body: { rootId } });
    assert.equal(scanRes.status, 202);
    const scanJob = await waitJob(base, scanRes.data.job.id);
    assert.equal(scanJob.status, "done", JSON.stringify(scanJob));
    assert.equal(scanJob.result.added, 1);
    assert.equal(scanJob.processed, 1);

    const list = await call(base, "/api/files?status=unmatched");
    assert.equal(list.data.total, 1);
    const file = list.data.files[0];
    assert.equal(file.code, "KG532");
    assert.equal(file.filename, "[KG532] DGS -男子学園スポーツ特待生-.mp4");
    assert.equal(file.status, "unmatched");

    const detail0 = await call(base, `/api/files/${file.id}`);
    assert.equal(detail0.status, 200);
    assert.equal(detail0.data.work, null);
    assert.equal(detail0.data.nfoPreview, null);

    const badApply = await call(base, `/api/files/${file.id}/apply`, { method: "POST", body: {} });
    assert.equal(badApply.status, 400);

    const ignored = await call(base, `/api/files/${file.id}/ignore`, { method: "POST", body: {} });
    assert.equal(ignored.data.file.status, "ignored");
    const reset = await call(base, `/api/files/${file.id}/reset`, { method: "POST", body: {} });
    assert.equal(reset.data.file.status, "unmatched");

    const badSettings = await call(base, "/api/settings", { method: "PUT", body: { requestDelayMs: 10 } });
    assert.equal(badSettings.status, 400);
    const badPort = await call(base, "/api/settings", { method: "PUT", body: { localPort: 80 } });
    assert.equal(badPort.status, 400);
    const goodSettings = await call(base, "/api/settings", { method: "PUT", body: { requestDelayMs: 300, minAutoScore: 0.9, providers: { gvwiki: { enabled: false } } } });
    assert.equal(goodSettings.status, 200);
    assert.equal(goodSettings.data.settings.requestDelayMs, 300);
    assert.equal(goodSettings.data.providers.find((p) => p.id === "gvwiki").enabled, false);
    const portSettings = await call(base, "/api/settings", { method: "PUT", body: { localPort: 9123 } });
    assert.equal(portSettings.status, 200);
    assert.equal(portSettings.data.settings.localPort, 9123);
    await call(base, "/api/settings", { method: "PUT", body: { localPort: 8765 } });
    await call(base, "/api/settings", { method: "PUT", body: { providers: { gvwiki: { enabled: true } } } });

    const badImport = await call(base, "/api/import/url", { method: "POST", body: { url: "not-a-url", fileId: file.id } });
    assert.equal(badImport.status, 400);

    // 直接注入候选以离线验证选择 → NFO 预览 → 写入 → 本地图片服务，不依赖外网。
    const candidate = {
      source: "gvwiki",
      sourceName: "GV WiKi",
      externalId: "WwrKevV",
      sourceUrl: "https://www.gvwiki.com/video/WwrKevV",
      code: "KG532",
      title: "DGS -男子学園スポーツ特待生-",
      originalTitle: "DGS -男子学園スポーツ特待生-",
      plot: "第一行\n第二行",
      releaseDate: "2027-01-08",
      runtime: 180,
      studio: "KO-VIDEO",
      label: "裸王-RAOH-",
      series: "その他",
      rating: 4.5,
      coverUrl: "https://www.gvwiki.com/media/test-cover.webp",
      sampleImages: ["https://www.gvwiki.com/media/test-cover.webp"],
      actors: [{ name: "敦貴" }, { name: "北尾慎吾" }],
      tags: ["筋肉・ガチムチ"],
      score: 0.96,
      reasons: ["编号一致", "标题高度相似 100%"],
    };
    app.service.store.db.prepare("UPDATE files SET candidates_json = ?, confidence = 0.96, match_status = 'candidates' WHERE id = ?").run(JSON.stringify([candidate]), file.id);

    const selected = await call(base, `/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
    assert.equal(selected.status, 200);
    assert.equal(selected.data.file.status, "ready");
    assert.equal(selected.data.work.title, "DGS -男子学園スポーツ特待生-");
    assert.ok(selected.data.nfoPreview.includes("<movie>"));
    assert.ok(selected.data.nfoPreview.includes("<name>敦貴</name>"));
    assert.ok(selected.data.nfoPreview.includes("<uniqueid type=\"gvwiki\" default=\"true\">WwrKevV</uniqueid>"));

    const badIndex = await call(base, `/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 9 } });
    assert.equal(badIndex.status, 400);

    let imageFetches = 0;
    app.service.http.buffer = async (url) => {
      imageFetches += 1;
      assert.equal(url, candidate.coverUrl);
      return { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x47, 0x56]), contentType: "image/jpeg" };
    };

    const applied = await call(base, `/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: true, downloadFanart: false } });
    assert.equal(applied.status, 200, JSON.stringify(applied.data));
    assert.equal(applied.data.ok, true);
    assert.equal(applied.data.file.status, "applied");
    assert.equal(applied.data.file.nfoWritten, true);
    assert.equal(applied.data.file.posterWritten, true);
    assert.ok(fs.existsSync(applied.data.outputs.nfoPath));
    assert.ok(fs.existsSync(applied.data.outputs.posterPath));
    assert.equal(imageFetches, 1);

    const poster = await call(base, `/api/poster/${file.id}`);
    assert.equal(poster.status, 200);
    assert.equal(poster.contentType, "image/jpeg");
    assert.deepEqual([...poster.data], [0xff, 0xd8, 0xff, 0xd9, 0x47, 0x56]);

    const works = await call(base, "/api/works");
    assert.equal(works.data.total, 1);
    assert.equal(works.data.works[0].title, "DGS -男子学園スポーツ特待生-");
    assert.equal(works.data.works[0].fileCount, 1);
    assert.equal(works.data.works[0].localPosterUrl, `/api/poster/${file.id}`);
    assert.equal(works.data.works[0].actors.length, 2);

    const batch = await call(base, "/api/apply", { method: "POST", body: { fileIds: [file.id, 99999], downloadPoster: true } });
    assert.equal(batch.status, 202);
    const batchJob = await waitJob(base, batch.data.job.id);
    assert.equal(batchJob.status, "done", JSON.stringify(batchJob));
    assert.equal(batchJob.succeeded, 1);
    assert.equal(batchJob.failed, 1);
    assert.equal(batchJob.processed, 2);

    const activity = await call(base, "/api/activity");
    assert.ok(Array.isArray(activity.data.activity) && activity.data.activity.length > 0);
    const dash = await call(base, "/api/dashboard");
    assert.equal(dash.data.stats.applied, 1);
    assert.equal(dash.data.stats.works, 1);
    assert.equal(dash.data.stats.actors, 2);

    const removed = await call(base, `/api/roots/${rootId}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    const afterDelete = await call(base, "/api/files");
    assert.equal(afterDelete.data.total, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve)).catch(() => {});
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
