import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { buildOrganizationPlan, renderNameTemplate } from "../src/organize.js";
import { normalizeTitleForCompare, parseFilename } from "../src/parser.js";
import { parsePartInfo, stripPartMarkers } from "../src/parts.js";

test("识别上下部/前后篇/多部/Part/Vol/第N部/EP/Disc 等分部标记", () => {
  assert.deepEqual(
    (({ index, total, label, short }) => ({ index, total, label, short }))(parsePartInfo("作品 1of2")),
    { index: 1, total: 2, label: "第1部", short: "1" },
  );
  assert.equal(parsePartInfo("作品 2of2").label, "第2部");
  assert.equal(parsePartInfo("作品 前編").label, "前篇");
  assert.equal(parsePartInfo("作品 後編").label, "后篇");
  assert.equal(parsePartInfo("作品 中編").label, "中篇");
  assert.equal(parsePartInfo("作品 上巻").label, "上部");
  assert.equal(parsePartInfo("作品 下巻").label, "下部");
  assert.equal(parsePartInfo("作品 Part 2 of 3").total, 3);
  assert.equal(parsePartInfo("作品 Part2").label, "第2部");
  assert.equal(parsePartInfo("作品 Vol.2").label, "第2卷");
  assert.equal(parsePartInfo("作品 Disc 1").label, "第1碟");
  assert.equal(parsePartInfo("作品 EP03").label, "第3话");
  assert.equal(parsePartInfo("作品 第1部").label, "第1部");
  assert.equal(parsePartInfo("作品 第一話").label, "第1话");
  assert.equal(parsePartInfo("作品 其の二").label, "第2部");
  // 「前後編」是完整版，不是单独的後編。
  assert.equal(parsePartInfo("作品 前後編").kind, "complete");
  assert.equal(parsePartInfo("作品 前後編").label, "");
});

test("分部标记从标题剥离，标题比较不再受 1of2/前編 影响", () => {
  assert.equal(stripPartMarkers("恋するケツマン男子 1of2"), "恋するケツマン男子");
  assert.equal(stripPartMarkers("作品 [前編]"), "作品");
  assert.equal(normalizeTitleForCompare("作品 前編"), normalizeTitleForCompare("作品"));
  assert.equal(normalizeTitleForCompare("作品 2of2"), normalizeTitleForCompare("作品"));

  const first = parseFilename("【Mix】BRV099 恋するケツマン男子 1of2.mp4");
  assert.equal(first.code, "BRV099");
  assert.equal(first.title, "恋するケツマン男子");
  assert.equal(first.part.index, 1);
  assert.equal(first.part.total, 2);
  const second = parseFilename("BRV099 恋するケツマン男子 2of2.mp4");
  assert.equal(second.title, "恋するケツマン男子");
  assert.equal(second.part.index, 2);
  const front = parseFilename("作品 前編.mp4");
  assert.equal(front.title, "作品");
  assert.equal(front.part.label, "前篇");
  const complete = parseFilename("作品 前後編.mp4");
  assert.equal(complete.title, "作品");
  assert.equal(complete.part.kind, "complete");
});

test("重命名/文件夹模板支持分部变量，默认模板自动避免上下部同名", () => {
  const work = { code: "BR-099", title: "恋するケツマン男子", actors: [] };
  const row1 = { path: path.resolve("library", "BRV099 恋するケツマン男子 1of2.mp4"), filename: "BRV099 恋するケツマン男子 1of2.mp4", ext: ".mp4" };
  const row2 = { path: path.resolve("library", "BRV099 恋するケツマン男子 2of2.mp4"), filename: "BRV099 恋するケツマン男子 2of2.mp4", ext: ".mp4" };
  const settings = { renameEnabled: true, renameTemplate: "{code} - {title}", folderPerWork: true, folderTemplate: "{code} {title}" };
  const p1 = buildOrganizationPlan({ row: row1, work, settings });
  const p2 = buildOrganizationPlan({ row: row2, work, settings });
  assert.equal(p1.targetDir, path.join(path.resolve("library"), "BR-099 + BRV-099 恋するケツマン男子"));
  assert.equal(p1.targetFilename, "BR-099 + BRV-099 - 恋するケツマン男子 - 第1部.mp4");
  assert.equal(p2.targetFilename, "BR-099 + BRV-099 - 恋するケツマン男子 - 第2部.mp4");

  const explicit = buildOrganizationPlan({
    row: row1, work,
    settings: { renameEnabled: true, renameTemplate: "{code} - {title}{partSuffix}", folderPerWork: true, folderTemplate: "{code} {title} {partLabel}" },
  });
  assert.equal(explicit.targetFilename, "BR-099 + BRV-099 - 恋するケツマン男子 - 第1部.mp4");
  assert.equal(explicit.targetDir, path.join(path.resolve("library"), "BR-099 + BRV-099 恋するケツマン男子 第1部"));
  assert.equal(renderNameTemplate("{part}/{partLabel}/{partTotal}/{partOf}{partSuffix}", work, parsePartInfo("x 1of2")), "1/第1部/2/1/2 - 第1部");
  assert.equal(renderNameTemplate("{code}{partSuffix}", work, null), "BR-099 + BRV-099");
});

test("同一作品的上下部应用后进入同一文件夹且文件名/NFO 不冲突", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-parts-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  const names = ["BRV099 恋するケツマン男子 1of2.mp4", "BRV099 恋するケツマン男子 2of2.mp4"];
  for (const name of names) await fsp.writeFile(path.join(mediaDir, name), "demo");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const job = app.service.startScan(root.id);
    for (;;) {
      const j = app.service.getJob(job.id);
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const workId = app.service.store.upsertWork({
      source: "bravo_works", sourceName: "BRAVO WORKS", externalId: "br-099", code: "BR-099",
      title: "恋するケツマン男子", tags: [], actors: [],
    }, "BRAVO WORKS");
    const files = app.service.listFiles({}).files.sort((a, b) => a.id - b.id);
    assert.equal(files.length, 2);
    for (const file of files) {
      app.service.store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.99 WHERE id = ?").run(workId, file.id);
    }
    app.service.updateSettings({
      renameEnabled: true,
      renameTemplate: "{code} - {title}",
      moveEnabled: false,
      folderPerWork: true,
      folderTemplate: "{code} {title}",
      downloadPoster: false,
      downloadFanart: false,
    });
    const applied = [];
    for (const file of files) applied.push(await app.service.applyFile(file.id, {}));
    const folder = path.join(mediaDir, "BR-099 + BRV-099 恋するケツマン男子");
    assert.equal(applied[0].file.path, path.join(folder, "BR-099 + BRV-099 - 恋するケツマン男子 - 第1部.mp4"));
    assert.equal(applied[1].file.path, path.join(folder, "BR-099 + BRV-099 - 恋するケツマン男子 - 第2部.mp4"));
    assert.ok(fs.existsSync(path.join(folder, "BR-099 + BRV-099 - 恋するケツマン男子 - 第1部.nfo")));
    assert.ok(fs.existsSync(path.join(folder, "BR-099 + BRV-099 - 恋するケツマン男子 - 第2部.nfo")));
    assert.equal(fs.readdirSync(folder).some((name) => name.includes("(2)")), false);
    // 列表摘要带分部信息。
    const summaries = app.service.listFiles({}).files;
    assert.equal(summaries.find((f) => f.id === files[0].id).part.label, "第1部");
    assert.equal(summaries.find((f) => f.id === files[1].id).part.label, "第2部");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
