import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store, nowIso } from "../src/db.js";
import { applyWorkToFile, buildNfo } from "../src/export.js";
import { scoreCandidate, titleSimilarity } from "../src/match.js";
import { parseFilename, normalizeTitleForCompare } from "../src/parser.js";
import { scanRoots } from "../src/scan.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("parseFilename 识别常见 GV 文件命名", () => {
  const a = parseFilename("[KG532] DGS -男子学園スポーツ特待生-.mp4");
  assert.equal(a.code, "KG532");
  assert.equal(a.title, "DGS -男子学園スポーツ特待生-");
  assert.deepEqual(a.actors, []);

  const b = parseFilename("KRA081_DVD - 秘密の露出授業 -鈴鹿 武也- [1080p].mkv");
  assert.equal(b.code, "KRA081");
  assert.ok(b.title.startsWith("秘密の露出授業"));
  assert.ok(!b.title.includes("DVD"));
  assert.ok(!b.title.includes("1080p"));
  assert.equal(b.title, "秘密の露出授業 -鈴鹿 武也-");

  const c = parseFilename("HUNK-0123 体育会の汗 1080p x264.mkv");
  assert.equal(c.code, "HUNK-0123");
  assert.equal(c.title, "体育会の汗");

  const d = parseFilename("CO-ME00038.mp4");
  assert.equal(d.code, "CO-ME00038");

  const noise = parseFilename("1080p x264 中文字幕.mp4");
  assert.equal(noise.code, "");
});

test("parseFilename 从额外方括号提取演员候选并排除质量标签", () => {
  const parsed = parseFilename("[KG532] DGS -男子学園スポーツ特待生- [敦貴、斎藤士熊] [1080p].mp4");
  assert.equal(parsed.code, "KG532");
  assert.deepEqual(parsed.actors, ["敦貴", "斎藤士熊"]);
});

test("parseFilename 忽略【优秀】等整理标签，纯番号文件仍按番号确认候选", () => {
  const parsed = parseFilename("【Mix】【优秀】Capy-113.mp4");
  assert.equal(parsed.code, "CAPY-113");
  assert.equal(parsed.title, "Capy-113");
  assert.deepEqual(parsed.actors, []);
  const scored = scoreCandidate(parsed, {
    code: "CAPY-113",
    title: "大好評原宿ジャニ系ゆーやが男のフェラテクに堕ちてアナルまで。。美青年ミルクをどっぴゅん!!",
    actors: [],
  });
  assert.ok(scored.score >= 0.9, `score=${scored.score}`);
  const withTitle = parseFilename("【Mix】【优秀】Capy-113 作品名.mp4");
  assert.equal(withTitle.title, "作品名");
});

test("parseFilename 忽略 1500K 码率标记，KBEA 文件不会被低分过滤", () => {
  const parsed = parseFilename("【Mix】Kbea312 1500K.mp4");
  assert.equal(parsed.code, "KBEA312");
  const scored = scoreCandidate(parsed, {
    code: "KBEA312",
    title: "アナル解禁 木下修平",
    actors: [],
  });
  assert.ok(scored.score >= 0.9, `score=${scored.score}`);
  assert.ok(parsed.title.includes("Kbea312"));
  assert.ok(!parsed.actors.includes("1500K"));
});

test("parseFilename 识别 FC 的 7 位 FC2 编号", () => {
  const parsed = parseFilename("FC-1901404 作品名.mp4");
  assert.equal(parsed.code, "FC-1901404");
  assert.equal(parsed.title, "作品名");
  const onlyCode = parseFilename("【Mix】FC-3088011.mp4");
  assert.equal(onlyCode.code, "FC-3088011");
});

test("parseFilename 为只有系列标题的 BACK SNIPER 013 补出 COAT1467", () => {
  const parsed = parseFilename("【Mix】BACK SNIPER 013.mp4");
  assert.equal(parsed.code, "COAT1467");
  assert.equal(parsed.title, "BACK SNIPER 013");
  assert.equal(parseFilename("【Mix】Coat1467 Back Sniper 13.mp4").code, "COAT1467");
});

test("parseFilename 识别番号后紧接日文标题的 KKE0017 文件", () => {
  const parsed = parseFilename("【Mix】KKE0017職ハメ -マジでエロすぎる職場5選.mp4");
  assert.equal(parsed.code, "KKE0017");
  assert.equal(parsed.title, "職ハメ -マジでエロすぎる職場5選");
});

test("parseFilename 处理 Men's Rush 的 _DL 后缀，RSA 编号仍可确认候选", () => {
  const parsed = parseFilename("RSA-061_DL.mp4");
  assert.equal(parsed.code, "RSA-061");
  assert.equal(parsed.title, "RSA-061");
  const scored = scoreCandidate(parsed, {
    code: "RSA-061",
    title: "選抜選手 part.31 /先輩の上で興奮する超エリート選手(後編)【アングルA】",
    actors: [],
  });
  assert.ok(scored.score >= 0.9, `score=${scored.score}`);
});

test("标题相似度支持平假名/片假名归一", () => {
  assert.equal(normalizeTitleForCompare("ゲイ・動画！"), "ゲイ動画");
  assert.equal(normalizeTitleForCompare("げい・動画！"), "ゲイ動画");
  assert.ok(titleSimilarity("秘密の露出授業 -鈴鹿 武也-", "秘密の露出授業－鈴鹿 武也－") > 0.95);
});

test("scoreCandidate 编号一致 + 标题一致应达到自动选中阈值", () => {
  const parsed = { code: "KG532", title: "DGS -男子学園スポーツ特待生-", actors: [] };
  const result = scoreCandidate(parsed, {
    code: "KG532",
    title: "DGS -男子学園スポーツ特待生-",
    actors: [{ name: "敦貴" }, { name: "北尾慎吾" }],
  });
  assert.ok(result.score >= 0.9, `score=${result.score}`);
  assert.ok(result.reasons.includes("编号一致"));
});

test("scoreCandidate 无编号时标题吻合仅作为候选而非自动确认", () => {
  const parsed = { code: "", title: "体育教師 15", actors: [] };
  const result = scoreCandidate(parsed, { code: "KKUR159", title: "体育教師 15", actors: [] });
  assert.ok(result.score >= 0.7 && result.score < 0.9, `score=${result.score}`);
  const unrelated = scoreCandidate(parsed, { code: "OTHER001", title: "完全不相关的标题", actors: [] });
  assert.ok(unrelated.score < 0.2, `score=${unrelated.score}`);
});

test("scoreCandidate 番号精确但标题不一致时保留候选，不自动选中", () => {
  const parsed = parseFilename("【Mix】PDR38 Temptation.mp4");
  assert.equal(parsed.code, "PDR38");
  const scored = scoreCandidate(parsed, {
    source: "gvdb",
    code: "PDR38",
    title: "密室でのマッサージ中に淫らな手技で客のチンポを勃起させ雄交尾で溜まった精子をぶっ放す淫乱マッチョ整体師",
    actors: [],
    raw: { codes: ["PDR38", "KPAN037"] },
  });
  assert.ok(scored.score >= 0.2, `应保留为候选，score=${scored.score}`);
  assert.ok(scored.score < 0.9, `不应自动选中，score=${scored.score}`);
  assert.ok(scored.reasons.some((reason) => reason.includes("标题不一致")));
});

test("buildNfo 输出合法 XML 转义与媒体库字段", () => {
  const nfo = buildNfo(
    {
      source: "gvwiki",
      externalId: "WwrKevV",
      sourceUrl: "https://www.gvwiki.com/video/WwrKevV",
      code: "KG532",
      title: "DGS & <男子学園>",
      originalTitle: "DGS & <男子学園>",
      plot: "第一行\n第二行 <tag>",
      releaseDate: "2027-01-08",
      runtime: 180,
      studio: "KO-VIDEO",
      label: "裸王-RAOH-",
      rating: 4.5,
      actors: [{ name: "敦貴" }, { name: "A&B" }],
      tags: ["筋肉・ガチムチ", "アスリート・体育会系"],
    },
    { posterFilename: "movie-poster.webp", fanartFilename: "movie-fanart.jpg" },
  );
  assert.match(nfo, /^<\?xml version="1\.0" encoding="UTF-8"/);
  assert.ok(nfo.includes("<title>DGS &amp; &lt;男子学園&gt;</title>"));
  assert.ok(nfo.includes("<runtime>180</runtime>"));
  assert.ok(nfo.includes('<uniqueid type="gvwiki" default="true">WwrKevV</uniqueid>'));
  assert.ok(nfo.includes('<thumb aspect="poster">movie-poster.webp</thumb>'));
  assert.ok(nfo.includes("<fanart>"));
  assert.ok(nfo.includes("<name>A&amp;B</name>"));
  assert.ok(!nfo.includes("<plot>第一行\n第二行 <tag>"));
});

test("扫描、入库与导出闭环：生成 NFO、海报并备份覆盖", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-core-"));
  let store;
  try {
    const mediaDir = path.join(tmp, "媒体");
    const dataDir = path.join(tmp, "data");
    await fsp.mkdir(mediaDir, { recursive: true });
    await fsp.mkdir(path.join(dataDir, "backups"), { recursive: true });
    await fsp.writeFile(path.join(mediaDir, "[KG532] DGS -男子学園スポーツ特待生-.mp4"), "fake video");
    await fsp.writeFile(path.join(mediaDir, "readme.txt"), "not a video");
    store = new Store(path.join(dataDir, "test.db"));
    const rootInfo = store.db.prepare("INSERT INTO roots(path, created_at) VALUES (?, ?)").run(mediaDir, nowIso());
    const root = store.db.prepare("SELECT * FROM roots WHERE id = ?").get(Number(rootInfo.lastInsertRowid));
    const totals = await scanRoots(store, [root]);
    assert.equal(totals.found, 1);
    assert.equal(totals.added, 1);
    assert.equal(totals.skipped, 0);
    const file = store.db.prepare("SELECT * FROM files").get();
    assert.equal(file.code, "KG532");
    assert.equal(file.match_status, "unmatched");
    // 再次扫描不重复入库。
    const again = await scanRoots(store, [root]);
    assert.equal(again.found, 1);
    assert.equal(again.skipped, 1);
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM files").get().n, 1);

    const workId = store.upsertWork(
      {
        source: "gvwiki",
        sourceName: "GV WiKi",
        externalId: "WwrKevV",
        sourceUrl: "https://www.gvwiki.com/video/WwrKevV",
        code: "KG532",
        title: "DGS -男子学園スポーツ特待生-",
        releaseDate: "2027-01-08",
        runtime: 180,
        studio: "KO-VIDEO",
        coverUrl: "https://www.gvwiki.com/media/cover.webp",
        actors: [{ name: "敦貴" }],
        tags: ["筋肉・ガチムチ"],
      },
      "GV WiKi",
    );
    store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.96 WHERE id = ?").run(workId, file.id);
    const work = store.getWork(workId);
    let calls = 0;
    const fakeHttp = {
      async buffer(url) {
        calls += 1;
        assert.equal(url, work.coverUrl);
        return { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9, calls]), contentType: "image/jpeg" };
      },
    };
    const paths = { backupsDir: path.join(dataDir, "backups") };
    const first = await applyWorkToFile({ store, paths, http: fakeHttp, fileId: file.id, work, options: { downloadPoster: true, downloadFanart: false } });
    assert.equal(calls, 1);
    assert.ok(fs.existsSync(first.outputs.nfoPath));
    assert.ok(fs.existsSync(first.outputs.posterPath));
    assert.ok(first.outputs.posterPath.endsWith("-poster.jpg"));
    assert.equal(first.backupDir, null);
    const nfo = await fsp.readFile(first.outputs.nfoPath, "utf8");
    assert.ok(nfo.includes("<title>DGS -男子学園スポーツ特待生-</title>"));
    const updated = store.db.prepare("SELECT * FROM files WHERE id = ?").get(file.id);
    assert.equal(updated.match_status, "applied");
    assert.equal(updated.nfo_written, 1);
    assert.equal(updated.poster_written, 1);

    const second = await applyWorkToFile({ store, paths, http: fakeHttp, fileId: file.id, work, options: { downloadPoster: true, downloadFanart: false } });
    assert.equal(calls, 2);
    assert.ok(second.backupDir && fs.existsSync(second.backupDir));
    assert.ok(fs.existsSync(path.join(second.backupDir, path.basename(first.outputs.nfoPath))));
    assert.ok(fs.existsSync(path.join(second.backupDir, path.basename(first.outputs.posterPath))));
  } finally {
    store?.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
