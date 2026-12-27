import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { replaceNfoGenres } from "../src/export.js";

test("replaceNfoGenres 只替换 genre 节点并保留其它内容", () => {
  const xml = [
    "<movie>",
    "  <title>Test</title>",
    "  <genre>中出し</genre>",
    "  <genre>筋肉・ガチムチ</genre>",
    "  <tag>manual</tag>",
    "</movie>",
    "",
  ].join("\n");
  const out = replaceNfoGenres(xml, ["内射", "肌肉・壮硕", "内射"]);
  assert.ok(out.includes("<title>Test</title>"));
  assert.ok(out.includes("<tag>manual</tag>"));
  assert.deepEqual(
    [...out.matchAll(/<genre>([^<]*)<\/genre>/g)].map((m) => m[1]),
    ["内射", "肌肉・壮硕"],
  );
  assert.equal(replaceNfoGenres("<not-movie/>", ["x"]), null);
});

test("已应用文件的 NFO 同步为中文标签，品牌与演员名保持原文", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-nfo-tags-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await fsp.mkdir(mediaDir, { recursive: true });
    await fsp.writeFile(path.join(mediaDir, "SYNC-001.mp4"), "demo");
    const root = await app.service.addRoot(mediaDir);
    const scan = app.service.startScan(root.id);
    for (;;) {
      const job = app.service.getJob(scan.id);
      if (["done", "failed"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const file = app.service.listFiles({}).files[0];
    const workId = app.service.store.upsertWork(
      {
        source: "test",
        sourceName: "Test",
        externalId: "SYNC-001",
        code: "SYNC-001",
        title: "Test",
        coverUrl: "",
        fanartUrl: "",
        sampleImages: [],
        actors: [],
        tags: ["中出し", "筋肉・ガチムチ", "Capybara カピバラワークス", "一翔"],
        raw: {},
      },
      "Test",
    );
    app.service.store.db
      .prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready' WHERE id = ?")
      .run(workId, file.id);

    await app.service.applyFile(file.id, {
      downloadPoster: false,
      downloadFanart: false,
      renameEnabled: false,
      moveEnabled: false,
    });
    const nfoPath = app.service.getFileRow(file.id).nfo_path;
    assert.ok(nfoPath && fs.existsSync(nfoPath));

    // 模拟旧版本写出的日文标签 NFO，并加入一行手动字段验证不会被覆盖。
    const legacy = fs
      .readFileSync(nfoPath, "utf8")
      .replace(
        /^  <genre>[^<]*<\/genre>\n/gm,
        "  <genre>中出し</genre>\n  <genre>筋肉・ガチムチ</genre>\n  <genre>Capybara カピバラワークス</genre>\n  <genre>一翔</genre>\n",
      )
      .replace("</movie>", "  <tag>manual</tag>\n</movie>");
    fs.writeFileSync(nfoPath, legacy, "utf8");

    const job = app.service.startNfoTagSync();
    for (;;) {
      const current = app.service.getJob(job.id);
      if (["done", "failed"].includes(current.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(app.service.getJob(job.id).status, "done");

    const after = fs.readFileSync(nfoPath, "utf8");
    assert.deepEqual(
      [...after.matchAll(/<genre>([^<]*)<\/genre>/g)].map((m) => m[1]),
      ["内射", "肌肉・壮硕", "Capybara カピバラワークス", "一翔"],
    );
    assert.ok(after.includes("<tag>manual</tag>"));
    assert.ok(after.includes("<title>Test</title>"));

    // 再次同步应无变化。
    const again = await app.service.syncNfoGenreTags();
    assert.equal(again.updated, 0);
    assert.equal(again.unchanged, 1);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
