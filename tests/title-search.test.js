import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTitleForCompare, titleSearchVariants } from "../src/parser.js";
import { scoreCandidate, titleSimilarity } from "../src/match.js";

test("标题检索变体：去掉拉丁转写与英文副标题，保留卷号", () => {
  assert.deepEqual(titleSearchVariants("Bijirihan 美尻犯1"), ["美尻犯 1", "美尻犯1", "美尻犯", "Bijirihan 美尻犯1"]);
  assert.deepEqual(titleSearchVariants("Bijirihan 美尻犯ex6"), ["美尻犯 ex6", "美尻犯ex6", "美尻犯", "Bijirihan 美尻犯ex6"]);
  assert.deepEqual(titleSearchVariants("ぶらり ちん道中 1 - Obscene Hot Springs"), [
    "ぶらり ちん道中 1",
    "ぶらり ちん道中",
    "ぶらり ちん道中 1 - Obscene Hot Springs",
  ]);
  assert.deepEqual(titleSearchVariants("ぶらり ちん道中 2 - Lusty Hot Springs, Sea Of Cocks"), [
    "ぶらり ちん道中 2",
    "ぶらり ちん道中",
    "ぶらり ちん道中 2 - Lusty Hot Springs, Sea Of Cocks",
  ]);
  assert.deepEqual(titleSearchVariants("20代限定 発展場スジ筋乱交"), ["20代限定 発展場スジ筋乱交"]);
  assert.deepEqual(titleSearchVariants("Obscene Camera 001"), ["Obscene Camera 001", "Obscene Camera"]);
  assert.deepEqual(titleSearchVariants("[Deep] Obscene Camera 001"), [
    "Obscene Camera 001",
    "Obscene Camera",
    "[Deep] Obscene Camera 001",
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
  assert.deepEqual(titleSearchVariants("美尻犯XII"), ["美尻犯 XII", "美尻犯XII", "美尻犯"]);
  assert.deepEqual(titleSearchVariants("美尻犯十二"), ["美尻犯 十二", "美尻犯十二", "美尻犯"]);
  // GV Wi Ki 按标题搜索「生撮り 11」才有结果，带空格的卷号写法要优先尝试。
  assert.deepEqual(titleSearchVariants("Raw Cam 生撮り11"), ["生撮り 11", "生撮り11", "生撮り", "Raw Cam 生撮り11"]);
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
