import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";
import { hasSeriesVolume, normalizeTitleForCompare, titleSearchVariants } from "../src/parser.js";
import { scoreCandidate, titleSimilarity, volumesConflict } from "../src/match.js";

test("标题检索变体：去掉拉丁转写与英文副标题，保留卷号", () => {
  assert.deepEqual(titleSearchVariants("Bijirihan 美尻犯1"), ["美尻犯 1", "美尻犯1", "美尻犯I", "美尻犯一", "美尻犯", "Bijirihan 美尻犯1"]);
  assert.deepEqual(titleSearchVariants("Bijirihan 美尻犯ex6"), ["美尻犯 ex6", "美尻犯ex6", "美尻犯", "Bijirihan 美尻犯ex6"]);
  assert.deepEqual(titleSearchVariants("ぶらり ちん道中 1 - Obscene Hot Springs"), [
    "ぶらり ちん道中 1",
    "ぶらり ちん道中I",
    "ぶらり ちん道中一",
    "ぶらり ちん道中",
    "ぶらり ちん道中 1 - Obscene Hot Springs",
  ]);
  assert.deepEqual(titleSearchVariants("ぶらり ちん道中 2 - Lusty Hot Springs, Sea Of Cocks"), [
    "ぶらり ちん道中 2",
    "ぶらり ちん道中II",
    "ぶらり ちん道中二",
    "ぶらり ちん道中",
    "ぶらり ちん道中 2 - Lusty Hot Springs, Sea Of Cocks",
  ]);
  assert.deepEqual(titleSearchVariants("20代限定 発展場スジ筋乱交"), ["20代限定 発展場スジ筋乱交"]);
  assert.deepEqual(titleSearchVariants("Obscene Camera 001"), [
    "Obscene Camera 001",
    "猥褻カメラ 001",
    "Obscene Camera",
    "猥褻カメラ",
  ]);
  assert.deepEqual(titleSearchVariants("[Deep] Obscene Camera 001"), [
    "Obscene Camera 001",
    "猥褻カメラ 001",
    "Obscene Camera",
    "猥褻カメラ",
    "[Deep] Obscene Camera 001",
    "[Deep] 猥褻カメラ 001",
  ]);
  assert.deepEqual(titleSearchVariants("[Justice] Justice 01"), ["Justice 01", "Justice", "[Justice] Justice 01"]);
  assert.deepEqual(titleSearchVariants("[Justice] Justice 20 - Type-A - Sweet Pain"), [
    "Justice 20",
    "Justice",
    "Justice 20 - Type-A - Sweet Pain",
    "[Justice] Justice 20 - Type-A - Sweet Pain",
  ]);
  assert.deepEqual(titleSearchVariants("[Machofucker]Champ'sfuckdoll"), [
    "Champ'sfuckdoll",
    "[Machofucker]Champ'sfuckdoll",
  ]);
  assert.deepEqual(titleSearchVariants("美尻犯XII"), ["美尻犯 XII", "美尻犯XII", "美尻犯十二", "美尻犯"]);
  assert.deepEqual(titleSearchVariants("美尻犯十二"), ["美尻犯 十二", "美尻犯十二", "美尻犯XII", "美尻犯"]);
  // GV Wi Ki 按标题搜索「生撮り 11」才有结果，带空格的卷号写法要优先尝试。
  assert.deepEqual(titleSearchVariants("Raw Cam 生撮り11"), ["生撮り 11", "生撮り11", "生撮りXI", "生撮り十一", "生撮り", "Raw Cam 生撮り11"]);
  // KO TUBE 的 美尻犯III 需要罗马数字写法。
  assert.deepEqual(titleSearchVariants("Bijirihan 美尻犯3"), ["美尻犯 3", "美尻犯3", "美尻犯III", "美尻犯三", "美尻犯", "Bijirihan 美尻犯3"]);
});

test("系列卷号：阿拉伯数字、罗马数字与日语/汉字数字等价", () => {
  for (const [left, right] of [
    ["美尻犯1", "美尻犯I"],
    ["美尻犯1", "美尻犯 一"],
    ["美尻犯10", "美尻犯X"],
    ["美尻犯11", "美尻犯XI"],
    ["美尻犯24", "美尻犯XXIV"],
    ["美尻犯26", "美尻犯XXVI"],
    ["美尻犯12", "美尻犯十二"],
    ["美尻犯24", "美尻犯二十四"],
    ["美尻犯 壱", "美尻犯1"],
    ["JUSTICE 01", "JUSTICE 1"],
    ["CLIMAX VIII", "CLIMAX 8"],
  ]) {
    assert.equal(normalizeTitleForCompare(left), normalizeTitleForCompare(right), `${left} ↔ ${right}`);
  }
  assert.equal(titleSimilarity("美尻犯10", "美尻犯X"), 1);
  // 普通英文单词不应当被当作罗马数字。
  assert.equal(normalizeTitleForCompare("MIX"), "mix");
  // KO TUBE 等来源的标题带装饰前缀与副标题时，仍应与简洁标题等价。
  assert.equal(
    normalizeTitleForCompare("【Secret Film】 生撮り 10 -欲情少年密撮-"),
    normalizeTitleForCompare("生撮り 10"),
  );
  assert.equal(titleSimilarity("生撮り 10", "【Secret Film】 生撮り 10 -欲情少年密撮-"), 1);
  // 标题长短不同、但系列名与卷号一致时仍应识别为高度相似。
  assert.ok(titleSimilarity("美尻犯1", "secretfilm美尻犯1欲情少年密撮") >= 0.9);
  assert.ok(titleSimilarity("生撮り10", "secretfilm生撮り10欲情少年密撮") >= 0.9);
  // 英文标题与日文标题的已知别名：Scoop!! ↔ スクープ!!
  const scoopVariants = titleSearchVariants("[koc] scoop!! 7");
  assert.ok(scoopVariants.includes("スクープ!! 7"));
  assert.ok(scoopVariants.includes("スクープ!!"));
  assert.ok(titleSimilarity("scoop!! 7", "スクープ!!007 激うまデカマラFuck!") >= 0.9);
  // 英文系列名与日文写法：Sperm Violence ↔ スペルマバイオレンス
  const spermVariants = titleSearchVariants("[Deep] Sperm Violence 10");
  assert.ok(spermVariants.includes("スペルマバイオレンス 10"));
  assert.ok(spermVariants.includes("スペルマバイオレンス"));
  assert.ok(titleSimilarity("Sperm Violence 10", "スペルマバイオレンス -第十章- 雄種淫乱汁") >= 0.9);
  assert.equal(normalizeTitleForCompare("スペルマバイオレンス -第十七章-"), "spermviolence17");
});

test("系列标题带卷号识别：只对带数字/罗马数字/汉字卷号的标题生效", () => {
  assert.equal(hasSeriesVolume("Bijirihan 美尻犯1"), true);
  assert.equal(hasSeriesVolume("Raw Cam 生撮り11"), true);
  assert.equal(hasSeriesVolume("美尻犯XII"), true);
  assert.equal(hasSeriesVolume("Obscene Camera 001"), true);
  assert.equal(hasSeriesVolume("DGS -男子学園スポーツ特待生-"), false);
  assert.equal(hasSeriesVolume("20代限定 発展場スジ筋乱交"), false);
});

test("清理后的标题能让系列候选通过最低分过滤", () => {
  const candidate = {
    source: "gvwiki",
    externalId: "4wgJWdR",
    code: "",
    title: "美尻犯",
  };
  const noisyScore = scoreCandidate({ code: "", title: "Bijirihan 美尻犯1", actors: [] }, candidate).score;
  const cleanedScore = scoreCandidate({ code: "", title: "美尻犯1", actors: [] }, candidate).score;
  assert.ok(noisyScore < 0.25);
  assert.ok(cleanedScore >= 0.5);
});

test("系列第一卷无编号：文件名补的 1/一 与作品标题省略卷号等价", () => {
  assert.equal(titleSimilarity("美尻犯1", "美尻犯"), 1);
  assert.equal(titleSimilarity("美尻犯一", "美尻犯"), 1);
  assert.equal(titleSimilarity("美尻犯 1", "美尻犯"), 1);
  assert.equal(titleSimilarity("生撮り 1", "【Secret Film】 生撮り"), 1);
  // 首卷带装饰副标题：剥掉「-淫肛密戯-」后与补了 1 的文件名等价。
  assert.equal(titleSimilarity("美尻犯1", "【Secret Film】 美尻犯 -淫肛密戯-"), 1);
  // 明显不同的卷号不能靠首卷规则混在一起：第 1 卷不应压过第 10 卷太多。
  assert.ok(titleSimilarity("美尻犯1", "美尻犯X") < titleSimilarity("美尻犯1", "【Secret Film】 美尻犯 -淫肛密戯-"));
  // 反向：文件标题没写卷号，候选标题写了 1，同样视为同一部。
  assert.equal(titleSimilarity("美尻犯", "美尻犯1"), 1);
  // 其他卷号不能与无卷号标题等价。
  assert.ok(titleSimilarity("美尻犯2", "美尻犯") < 0.9);
  assert.ok(titleSimilarity("美尻犯1", "美尻犯2") < 0.9);
  // 带番号的首卷因此可以达到自动选中阈值。
  const scored = scoreCandidate(
    { code: "KSF203", title: "美尻犯1", actors: [] },
    { code: "KSF203", title: "美尻犯", codes: ["KSF203"], actors: [] },
  );
  assert.ok(scored.score >= 0.9, `score=${scored.score}`);
  assert.ok(scored.reasons.some((reason) => reason.includes("首卷无编号")));
});

test("标题别名：KO DEEP 的 Obscene Camera ↔ 猥褻カメラ", () => {
  const variants = titleSearchVariants("【Mix】[Deep] Obscene Camera 001");
  assert.ok(variants.includes("猥褻カメラ 001"));
  assert.ok(variants.includes("猥褻カメラ"));
  assert.equal(titleSimilarity("Obscene Camera 011", "猥褻カメラ011"), 1);
});

test("同系列不同卷：卷号不一致时不得判为高度相似，也不能自动选中", () => {
  // 「Obscene Camera 001」与「猥褻カメラ010」曾经拿到 96% 相似度并被自动选中。
  assert.ok(titleSimilarity("Obscene Camera 001", "猥褻カメラ010") <= 0.4);
  assert.ok(titleSimilarity("【Mix】[Deep] Obscene Camera 001", "【deep】 猥褻カメラ010") <= 0.4);
  assert.ok(titleSimilarity("美尻犯1", "美尻犯2") <= 0.4);
  // 卷号一致的同一卷仍为 1。
  assert.equal(titleSimilarity("Obscene Camera 003", "猥褻カメラ003"), 1);
  assert.ok(volumesConflict("obscenecamera1", "obscenecamera10"));
  assert.ok(!volumesConflict("obscenecamera1", "obscenecamera1"));

  // 别的卷即使番号一致（GVDB 扩张出的番号集合）也不能通过自动选中阈值。
  const wrong = scoreCandidate(
    { code: "", title: "[Deep] Obscene Camera 001", codes: ["KDE052"], actors: [] },
    { code: "KDE052", title: "猥褻カメラ010", actors: [] },
  );
  assert.ok(wrong.score < 0.9, `score=${wrong.score}`);
  assert.ok(wrong.reasons.some((reason) => reason.includes("卷号不同")));

  // 对得上卷号的那一版仍是高置信。
  const right = scoreCandidate(
    { code: "", title: "[Deep] Obscene Camera 003", codes: ["DEP22"], actors: [] },
    { code: "DEP22", title: "猥褻カメラ003", actors: [] },
  );
  assert.ok(right.score >= 0.9, `score=${right.score}`);
});

test("标题检索变体会继续尝试更精确的写法，直到出现高置信候选", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-title-multi-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const mediaDir = path.join(tmp, "media");
    await fsp.mkdir(mediaDir, { recursive: true });
    await fsp.writeFile(path.join(mediaDir, "Raw Cam 生撮り11.mp4"), "demo");
    const root = await app.service.addRoot(mediaDir);
    const scan = app.service.startScan(root.id);
    for (;;) {
      const job = app.service.getJob(scan.id);
      if (["done", "failed"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const file = app.service.listFiles({}).files[0];
    app.service.updateSettings({
      providers: Object.fromEntries(listProviderInfo().map((p) => [p.id, { enabled: p.id === "gvwiki" }])),
    });
    const calls = [];
    const work = (externalId, code, title) => ({
      externalId,
      code,
      title,
      coverUrl: "",
      fanartUrl: "",
      sampleImages: [],
      actors: [],
      tags: [],
      raw: { codes: code ? [code] : [] },
    });
    app.service.createProvider = () => ({
      info: { id: "gvwiki", name: "GV Wi Ki", kind: "database", hosts: [] },
      supportsUrl: () => false,
      search: async (query) => {
        calls.push(query);
        if (query === "生撮り 11") return [work("low", "", "生撮り 19")];
        if (query === "生撮り11") return [work("exact", "SFM218", "生撮り 11")];
        return [];
      },
      fetchDetail: async () => {
        throw new Error("not used");
      },
    });
    const detail = await app.service.searchFile(file.id);
    assert.ok(calls.includes("生撮り 11"));
    assert.ok(calls.includes("生撮り11"));
    assert.ok(detail.candidates.some((candidate) => candidate.title === "生撮り 11" && candidate.score >= 0.8));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
