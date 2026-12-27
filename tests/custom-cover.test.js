import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

test("自定义封面：上传、预览 URL、应用时写入 poster", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-custom-cover-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await fsp.mkdir(mediaDir, { recursive: true });
    await fsp.writeFile(path.join(mediaDir, "TEST-001.mp4"), "demo");
    const root = await app.service.addRoot(mediaDir);
    const scan = app.service.startScan(root.id);
    for (;;) {
      const job = app.service.getJob(scan.id);
      if (["done", "failed"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const file = app.service.listFiles({}).files[0];
    const workId = app.service.store.upsertWork(
      { source: "test", sourceName: "Test", externalId: "TEST-001", code: "TEST-001", title: "Test", coverUrl: "", fanartUrl: "", sampleImages: [], actors: [], tags: [], raw: {} },
      "Test",
    );
    app.service.store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready' WHERE id = ?").run(workId, file.id);

    const detail = await app.service.setCustomCover(file.id, `data:image/png;base64,${PNG_BASE64}`);
    assert.match(detail.file.customCoverUrl, /^\/api\/custom-cover\/\d+\?v=/);
    const row = app.service.store.db.prepare("SELECT custom_cover_path FROM files WHERE id = ?").get(file.id);
    assert.ok(row.custom_cover_path && fs.existsSync(row.custom_cover_path));
    assert.deepEqual(await fsp.readFile(row.custom_cover_path), Buffer.from(PNG_BASE64, "base64"));

    const applied = await app.service.applyFile(file.id, {
      writeNfo: false,
      downloadPoster: true,
      downloadFanart: false,
      renameEnabled: false,
      moveEnabled: false,
    });
    assert.ok(applied.outputs.posterPath);
    assert.ok(fs.existsSync(applied.outputs.posterPath));

    const cleared = await app.service.clearCustomCover(file.id);
    assert.equal(cleared.file.customCoverUrl, null);
    await assert.rejects(() => app.service.setCustomCover(file.id, "not-an-image"), /请选择有效的图片文件/);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
