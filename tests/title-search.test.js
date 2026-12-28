import test from "node:test";
import assert from "node:assert/strict";
import { titleSearchVariants } from "../src/parser.js";
import { scoreCandidate } from "../src/match.js";

test("标题检索变体：去掉拉丁转写与英文副标题，保留卷号", () => {
  assert.deepEqual(titleSearchVariants("Bijirihan 美尻犯1"), ["美尻犯", "美尻犯1", "Bijirihan 美尻犯1"]);
  assert.deepEqual(titleSearchVariants("Bijirihan 美尻犯ex6"), ["美尻犯", "美尻犯ex6", "Bijirihan 美尻犯ex6"]);
  assert.deepEqual(titleSearchVariants("ぶらり ちん道中 1 - Obscene Hot Springs"), [
    "ぶらり ちん道中",
    "ぶらり ちん道中 1",
    "ぶらり ちん道中 1 - Obscene Hot Springs",
  ]);
  assert.deepEqual(titleSearchVariants("20代限定 発展場スジ筋乱交"), ["20代限定 発展場スジ筋乱交"]);
  assert.deepEqual(titleSearchVariants("Obscene Camera 001"), ["Obscene Camera 001"]);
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
