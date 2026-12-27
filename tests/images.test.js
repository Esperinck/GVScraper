import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { isPlaceholderImageUrl, normalizeImageContentType, sanitizeWorkImages, sniffImageMime } from "../src/images.js";
import { enrichCandidate } from "../src/merge.js";
import { createProvider as createGvWikiProvider } from "../src/providers/gvwiki.js";

test("识别来源站默认缺省图/占位图，真实作品图不受影响", () => {
  assert.equal(isPlaceholderImageUrl("https://www.gvwiki.com/static/app/img/no-image.webp"), true);
  assert.equal(isPlaceholderImageUrl("/static/app/img/noimage.png"), true);
  assert.equal(isPlaceholderImageUrl("https://example.com/assets/placeholder.jpg"), true);
  assert.equal(isPlaceholderImageUrl("https://example.com/img/loading.gif"), true);
  assert.equal(isPlaceholderImageUrl("https://www.gvwiki.com/media/vimg/2024/2/19/o/oq0wj3y.webp"), false);
  assert.equal(isPlaceholderImageUrl("https://ko-video.com/upload/save_image/pandora/KPAN030_DVD/KPAN030_DVD.jpg"), false);
  assert.equal(isPlaceholderImageUrl(""), false);
});

test("sanitizeWorkImages 清除占位封面/剧照，保留真实图片", () => {
  const work = {
    coverUrl: "https://www.gvwiki.com/static/app/img/no-image.webp",
    fanartUrl: "https://www.gvwiki.com/static/app/img/no-image.webp",
    sampleImages: ["https://www.gvwiki.com/static/app/img/no-image.webp", "https://www.gvwiki.com/media/vimg/a.webp"],
  };
  const cleaned = sanitizeWorkImages(work);
  assert.equal(cleaned.coverUrl, "");
  assert.equal(cleaned.fanartUrl, "");
  assert.deepEqual(cleaned.sampleImages, ["https://www.gvwiki.com/media/vimg/a.webp"]);
  assert.equal(work.coverUrl, "https://www.gvwiki.com/static/app/img/no-image.webp", "不修改原对象");
  const real = { coverUrl: "https://www.gvwiki.com/media/vimg/a.webp", fanartUrl: "", sampleImages: [] };
  assert.equal(sanitizeWorkImages(real), real);
});

test("CDN 返回 binary/octet-stream 时按文件头识别真实图片类型", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")]);
  assert.equal(sniffImageMime(jpeg), "image/jpeg");
  assert.equal(normalizeImageContentType("binary/octet-stream", jpeg), "image/jpeg");
  assert.equal(normalizeImageContentType("application/octet-stream", png), "image/png");
  assert.equal(normalizeImageContentType("binary/octet-stream", webp), "image/webp");
  assert.equal(normalizeImageContentType("image/avif", jpeg), "image/avif");
  assert.equal(normalizeImageContentType("text/html", Buffer.from("<html>")), "text/html");
});

test("GV WiKi 没有封面时返回空 coverUrl，不把 no-image.webp 当作品图", async () => {
  const fixture = fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", "gvwiki", "detail_KG532.html"), "utf8");
  const placeholder = "https://www.gvwiki.com/static/app/img/no-image.webp";
  const html = fixture
    .replace(/https:\/\/www\.gvwiki\.com\/media\/vimg\/[^"\s]+/g, placeholder)
    .replace(/\/media\/vimg\/[^"\s]+/g, "/static/app/img/no-image.webp");
  const provider = createGvWikiProvider({
    delayMs: 0,
    fetchImpl: async () => new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
  });
  const work = await provider.fetchDetail("WwrKevV");
  assert.equal(work.coverUrl, "");
  assert.equal(work.fanartUrl, "");
  assert.deepEqual(work.sampleImages, []);
});

test("封面缺口可由同作品官方候选补齐（GVDB/GV WiKi 占位图不再阻止补全）", () => {
  const gvwiki = {
    source: "gvwiki", sourceName: "GV WiKi", code: "PDR30", title: "気づいたらカテキョとマジSEXして大量射精した俺",
    coverUrl: "", fanartUrl: "", sampleImages: [], actors: [], tags: [], raw: { codes: ["PDR30", "KPAN030"] },
  };
  const ko = {
    source: "kocompany", sourceName: "KO VIDEO", code: "KPAN030", title: "気づいたらカテキョとマジSEXして大量射精した俺",
    coverUrl: "https://ko-video.com/upload/save_image/pandora/KPAN030_DVD/KPAN030_DVD.jpg", actors: [], tags: [], raw: { codes: ["KPAN030", "PDR30"] },
  };
  const merged = enrichCandidate(gvwiki, [ko]);
  assert.equal(merged.coverUrl, ko.coverUrl);
  assert.equal(merged.source, "gvwiki", "主候选来源不变");
});

test("已有数据库中的占位封面在读取/应用时不使用，也不下载为海报", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-images-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, "PDR30 作品.mp4"), "demo");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const job = app.service.startScan(root.id);
    for (;;) {
      const j = app.service.getJob(job.id);
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const file = app.service.listFiles({}).files[0];
    const workId = app.service.store.upsertWork({
      source: "gvwiki", sourceName: "GV WiKi", externalId: "ERB3ZJw", code: "PDR30", title: "作品",
      coverUrl: "https://www.gvwiki.com/static/app/img/no-image.webp", tags: [], actors: [],
    }, "GV WiKi");
    const placeholderCandidate = {
      source: "gvwiki", sourceName: "GV WiKi", externalId: "ERB3ZJw", code: "PDR30", title: "作品",
      coverUrl: "https://www.gvwiki.com/static/app/img/no-image.webp", sampleImages: ["https://www.gvwiki.com/static/app/img/no-image.webp"], tags: [], actors: [], score: 0.9,
    };
    app.service.store.db
      .prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.9, candidates_json = ? WHERE id = ?")
      .run(workId, JSON.stringify([placeholderCandidate]), file.id);
    let imageCalls = 0;
    app.service.http.buffer = async () => { imageCalls += 1; return { buffer: Buffer.from("x"), contentType: "image/webp" }; };
    const detail = app.service.getFileDetail(file.id);
    assert.equal(detail.work.coverUrl, "");
    assert.equal(detail.candidates[0].coverUrl, "");
    assert.deepEqual(detail.candidates[0].sampleImages, []);
    assert.ok(!detail.nfoPreview.includes("-poster"));
    const applied = await app.service.applyFile(file.id, { downloadPoster: true });
    assert.equal(imageCalls, 0, "占位图不应被下载");
    assert.equal(applied.file.posterWritten, false);
    assert.ok(applied.warnings.some((w) => w.includes("封面")));
    assert.equal(applied.outputs.posterPath, null);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
