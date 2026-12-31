import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { localizeCandidateTags, localizeTag, localizeTags, localizeWorkTags } from "../src/localize.js";

test("真实 GV 标签分类汉化", () => {
  assert.equal(localizeTag("スリム・細め"), "苗条・偏瘦");
  assert.equal(localizeTag("普通・スジ筋"), "标准・精瘦匀称");
  assert.equal(localizeTag("筋肉・ガチムチ"), "肌肉・壮硕");
  assert.equal(localizeTag("アスリート・体育会系"), "运动员・体育系");
  assert.equal(localizeTag("短髪・ヒゲ・野郎系"), "短发・胡须・硬汉系");
  assert.equal(localizeTag("企画/リアリティ"), "企划/写实");
  assert.equal(localizeTag("オンリー・単体作品"), "仅此一部・单体作品");
  assert.equal(localizeTag("ゲイビデオ・DVD"), "男同影片・DVD");
});

test("常见性行为/身体/场景标签与后缀规则汉化", () => {
  assert.equal(localizeTag("生掘り"), "无套插弄");
  assert.equal(localizeTag("巨根"), "巨根");
  assert.equal(localizeTag("中出し"), "内射");
  assert.equal(localizeTag("フェラチオ"), "口交");
  assert.equal(localizeTag("アナル責め"), "肛门刺激");
  assert.equal(localizeTag("筋肉フェチ"), "肌肉恋物癖");
  assert.equal(localizeTag("サッカー好き"), "喜欢足球");
  assert.equal(localizeTag("イケメン系"), "帅哥系");
});

test("品牌/英文/未知标签保持原文，混合标签可部分汉化", () => {
  assert.equal(localizeTag("HUNK VIDEO"), "HUNK VIDEO");
  assert.equal(localizeTag("GANTS"), "GANTS");
  assert.equal(localizeTag("Full HD"), "高清");
  assert.equal(localizeTag("謎タグ"), "謎タグ");
  assert.equal(localizeTag("筋肉・謎タグ"), "肌肉、謎タグ");
});

test("标签汉化去重并保持顺序，不修改原始作品对象", () => {
  assert.deepEqual(localizeTags(["フェラ", "フェラチオ", "中出し", "HUNK VIDEO", "中出し"]), ["口交", "内射", "HUNK VIDEO"]);
  const work = { id: 1, title: "テスト", tags: ["筋肉", "体育会系"] };
  const localized = localizeWorkTags(work);
  assert.deepEqual(localized.tags, ["肌肉", "体育系"]);
  assert.deepEqual(work.tags, ["筋肉", "体育会系"]);
  assert.equal(localizeCandidateTags({ tags: ["巨根"] }).tags[0], "巨根");
});

test("服务层：候选/作品/NFO 使用中文标签，关闭开关恢复原文且数据库保留原文", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-localize-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, "TAG-001.mp4"), "demo");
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
      source: "gvwiki",
      sourceName: "GV WiKi",
      externalId: "tag-001",
      code: "TAG-001",
      title: "タグ测试",
      tags: ["筋肉・ガチムチ", "中出し", "HUNK VIDEO", "フェラ"],
      actors: [],
    }, "GV WiKi");
    const candidates = [
      { source: "gvwiki", sourceName: "GV WiKi", externalId: "tag-001", code: "TAG-001", title: "タグ测试", tags: ["筋肉・ガチムチ", "中出し"], actors: [], score: 0.99 },
      { source: "gvdb", sourceName: "GVDB", externalId: "gvdb:TAG-001", code: "TAG-001", title: "タグ测试", tags: ["体育会系", "中出し"], actors: [], score: 0.98 },
    ];
    app.service.store.db
      .prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.99, candidates_json = ? WHERE id = ?")
      .run(workId, JSON.stringify(candidates), file.id);

    const detail = app.service.getFileDetail(file.id);
    assert.deepEqual(detail.work.tags, ["肌肉・壮硕", "内射", "HUNK VIDEO", "口交"]);
    assert.deepEqual(detail.candidates[0].tags, ["肌肉・壮硕", "内射"]);
    assert.deepEqual(detail.candidates[1].tags, ["体育系", "内射"]);
    assert.ok(detail.nfoPreview.includes("<genre>肌肉・壮硕</genre>"));
    assert.ok(!detail.nfoPreview.includes("<genre>筋肉・ガチムチ</genre>"));
    assert.deepEqual(app.service.listWorks({}).works.find((w) => w.id === workId).tags, ["肌肉・壮硕", "内射", "HUNK VIDEO", "口交"]);
    assert.deepEqual(app.service.listFiles({}).files[0].work.tags, ["肌肉・壮硕", "内射", "HUNK VIDEO", "口交"]);
    assert.deepEqual(app.service.store.getWork(workId).tags, ["筋肉・ガチムチ", "中出し", "HUNK VIDEO", "フェラ"], "数据库应保留来源原文");

    await app.service.applyFile(file.id, { downloadPoster: false, downloadFanart: false });
    const nfo = fs.readFileSync(app.service.getFileRow(file.id).nfo_path, "utf8");
    assert.ok(nfo.includes("<genre>肌肉・壮硕</genre>"));
    assert.ok(nfo.includes("<genre>内射</genre>"));
    assert.ok(nfo.includes("<genre>HUNK VIDEO</genre>"));
    assert.ok(!nfo.includes("<genre>筋肉・ガチムチ</genre>"));

    app.service.updateSettings({ translateTags: false });
    const rawDetail = app.service.getFileDetail(file.id);
    assert.deepEqual(rawDetail.work.tags, ["筋肉・ガチムチ", "中出し", "HUNK VIDEO", "フェラ"]);
    assert.deepEqual(rawDetail.candidates[0].tags, ["筋肉・ガチムチ", "中出し"]);
    assert.ok(rawDetail.nfoPreview.includes("<genre>筋肉・ガチムチ</genre>"));

    app.service.updateSettings({ translateTags: true });
    assert.deepEqual(app.service.getFileDetail(file.id).work.tags, ["肌肉・壮硕", "内射", "HUNK VIDEO", "口交"]);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("补充词典：气质/服装/玩法/场景/系列标签汉化", () => {
  assert.equal(localizeTag("さわやか・カッコイイ系"), "清爽・帅气系");
  assert.equal(localizeTag("カワイイ・美少年系"), "可爱・美少年系");
  assert.equal(localizeTag("ガッチリ・マッスル"), "结实肌肉");
  assert.equal(localizeTag("ガテン系"), "蓝领系");
  assert.equal(localizeTag("学ラン"), "学生制服");
  assert.equal(localizeTag("ふんどし"), "兜裆布");
  assert.equal(localizeTag("スパンキング"), "打屁股");
  assert.equal(localizeTag("ボンデージ"), "束缚");
  assert.equal(localizeTag("拘束・ハード系"), "拘束・重口系");
  assert.equal(localizeTag("放尿・スカトロ"), "放尿・排泄系");
  assert.equal(localizeTag("飲精・口内射精・食ザー"), "饮精・口内射精・食精");
  assert.equal(localizeTag("目隠し/SM"), "蒙眼/SM");
  assert.equal(localizeTag("顔面騎乗"), "骑脸");
  assert.equal(localizeTag("電マ"), "电动按摩棒");
  assert.equal(localizeTag("逆さ吊り"), "倒吊");
  assert.equal(localizeTag("鳶装束"), "建筑工装");
  assert.equal(localizeTag("男子寮"), "男生宿舍");
  assert.equal(localizeTag("廃盤タイトル"), "停售作品");
  assert.equal(localizeTag("ハイビジョン"), "高清");
  assert.equal(localizeTag("Bar(酒場)"), "Bar（酒场）");
  assert.equal(localizeTag("はっぴ(祭衣装)"), "法被（祭典服装）");
  assert.equal(localizeTag("その他"), "其他");
  assert.equal(localizeTag("アナル舐め"), "舔肛");
  assert.equal(localizeTag("マニアック"), "重口");
  assert.equal(localizeTag("学園もの"), "学园题材");
  assert.equal(localizeTag("風呂エッチ"), "浴室性爱");
  assert.equal(localizeTag("中出し・種付け"), "内射、配种");
  assert.equal(localizeTag("スジ筋・爽やか"), "精瘦匀称、清爽");
});

test("补充词典：演员名等无通用译名的标签保持原文", () => {
  assert.equal(localizeTag("一翔"), "一翔");
  assert.equal(localizeTag("信太"), "信太");
  assert.equal(localizeTag("どじょう"), "どじょう");
  assert.equal(localizeTag("謎タグ"), "謎タグ");
});

test("品牌・系列名保持原文，不做汉化", () => {
  for (const name of [
    "Capybara カピバラワークス",
    "カピバラワークス",
    "おなコレ ONA Collection",
    "バキStriker",
    "バキのガチ撮り!!",
    "バキッシュ!!",
    "俺たち妄想族",
    "風神雷神",
    "猥褻24時",
    "ボーイズバンク",
    "Yutoの秘密部屋",
    "Men's Eros メンズエロマ",
  ]) {
    assert.equal(localizeTag(name), name);
  }
});

test("标签补充汉化：检查后新增的常见日文标签", () => {
  assert.equal(localizeTag("覗き見"), "偷窥");
  assert.equal(localizeTag("ガッカリ"), "失望");
  assert.equal(localizeTag("ロッカールーム"), "更衣室");
  assert.equal(localizeTag("レ●プ"), "强奸");
  assert.equal(localizeTag("FREEZEシリーズ"), "FREEZE 系列");
  assert.equal(localizeTag("自宅"), "家中");
  assert.equal(localizeTag("放尿"), "排尿");
  assert.equal(localizeTag("猥褻24時"), "猥褻24時", "系列名保持原文");
});
