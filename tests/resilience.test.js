import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { codeMatchesWork, codeQueryVariants } from "../src/codes.js";
import { dedupeCandidates, scoreCandidate } from "../src/match.js";
import { cleanSearchTitle, parseFilename } from "../src/parser.js";
import { createProvider as createGvdbProvider } from "../src/providers/gvdb.js";

test("旧文件标题：【Mix】前缀与番号被清理，GER9 这类一位数番号也能识别", () => {
  const brv = parseFilename("【Mix】BRV099 恋するケツマン男子 1of2.mp4");
  assert.equal(brv.code, "BRV099");
  assert.equal(brv.title, "恋するケツマン男子");
  assert.equal(brv.part.label, "第1部");
  const ger = parseFilename("【Mix】GER9 淫乱若造エロ日誌.mp4");
  assert.equal(ger.code, "GER9");
  assert.equal(ger.title, "淫乱若造エロ日誌");
  assert.equal(cleanSearchTitle("【Mix】PDR13 父ほど年の差のあるちょいキモ親父に慰みものにされる美少年", "PDR13"), "父ほど年の差のあるちょいキモ親父に慰みものにされる美少年");
});

test("BRAVO 旧番号 BRV099 可归一到 BR-099，但番号相似但标题冲突的候选不得自动选中", () => {
  assert.ok(codeQueryVariants("BRV099").includes("BR099"));
  assert.equal(codeMatchesWork("BRV099", { code: "BR-099" }), true);
  const file = { code: "BRV099", title: "恋するケツマン男子", actors: [] };
  const wrongSameNumber = scoreCandidate(file, { code: "BRV99", title: "雷神ゴリ太 -元カレとの性処理便器決戦の結末!-", actors: [] });
  assert.ok(wrongSameNumber.score < 0.9, `误匹配不应自动选中，实际 ${wrongSameNumber.score}`);
  assert.ok(wrongSameNumber.reasons.some((r) => r.includes("标题不一致")));
  const correct = scoreCandidate(file, { code: "BR-099", title: "恋するケツマン男子❤︎", actors: [] });
  assert.ok(correct.score >= 0.9);
});

test("GVDB 返回 200 人机校验页时抛出可识别的限流错误，而不是伪装成无结果", async () => {
  const provider = createGvdbProvider({
    delayMs: 0,
    fetchImpl: async () => new Response("<html><head><title>少々お待ちください…</title></head><body>Imunify360 bot-protection</body></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
  });
  await assert.rejects(() => provider.search("KOC238", { limit: 2 }), (error) => {
    assert.equal(error.code, "GVDB_BLOCKED");
    assert.match(error.message, /限流|人机校验/);
    return true;
  });
});

test("来源 403 后进入短暂熔断，其他来源仍可被视为完成检索", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-resilience-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    assert.equal(app.service._providerCooldownActive("gvdb"), false);
    assert.equal(app.service._markProviderFailure("gvdb", { status: 403 }), true);
    assert.equal(app.service._providerCooldownActive("gvdb"), true);
    app.service.providerCooldowns.set("gvdb", Date.now() - 1);
    assert.equal(app.service._providerCooldownActive("gvdb"), false);
    // 普通超时不算限流，不熔断。
    assert.equal(app.service._markProviderFailure("gvwiki", new Error("timeout")), false);
    assert.equal(app.service._providerCooldownActive("gvwiki"), false);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("同一来源同一番号同标题的重复卡片按补充键去重", () => {
  const base = { source: "gvwiki", code: "KGAK005", title: "露出で僕は...", score: 0.74 };
  const list = dedupeCandidates([
    { ...base, externalId: "kDJ2qzD" },
    { ...base, externalId: "kDJ2qzD?from=search" },
    { ...base, externalId: "other", code: "KGAK006", title: "别的作品" },
  ]);
  assert.equal(list.length, 2);
});

test("置信度：有标题时标题优先于番号，标题匹配但编号不同可压过编号匹配但标题不符", () => {
  const parsed = { code: "ABC001", title: "正确的作品标题", actors: [] };
  const titleOnlyMatch = scoreCandidate(parsed, { code: "XYZ999", title: "正确的作品标题", actors: [] });
  const codeOnlyMatch = scoreCandidate(parsed, { code: "ABC001", title: "完全不同的另一部作品", actors: [] });
  assert.ok(titleOnlyMatch.score > codeOnlyMatch.score, `title=${titleOnlyMatch.score} code=${codeOnlyMatch.score}`);
  assert.ok(titleOnlyMatch.reasons.includes("标题高度相似 100%"));
  assert.ok(codeOnlyMatch.reasons.includes("编号一致"));
  assert.ok(titleOnlyMatch.score >= 0.7 && titleOnlyMatch.score < 0.9, `标题但编号不同应作为高优先候选而非自动确认：${titleOnlyMatch.score}`);
  assert.ok(codeOnlyMatch.score < 0.7);

  // 只有番号、没有标题的文件仍可直接自动确认。
  const codeOnlyFile = scoreCandidate({ code: "ABC001", title: "ABC001", actors: [] }, { code: "ABC001", title: "任意标题", actors: [] });
  assert.ok(codeOnlyFile.score >= 0.9);
});
