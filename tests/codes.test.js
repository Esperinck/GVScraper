import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanCode,
  codeAliasStrings,
  codeHyphenVariants,
  codeMatchKeys,
  codeMatchesWork,
  codeParts,
  codeQueryVariants,
  codesEquivalent,
  isCodeLike,
  stripSalesSuffix,
} from "../src/codes.js";
import { scoreCandidate } from "../src/match.js";
import { parseFilename } from "../src/parser.js";

test("番号拆解：支持连字符、补零、版本字母与常见 KO 前缀", () => {
  assert.deepEqual(codeParts("PDR-019"), {
    prefix: "PDR", digits: "019", number: 19, suffix: "", padded: "019", compact: "PDR019",
  });
  assert.deepEqual(codeParts("KPAN028B_DVD"), {
    prefix: "KPAN", digits: "028", number: 28, suffix: "B", padded: "028", compact: "KPAN028B",
  });
  assert.deepEqual(codeParts("KBEA398"), {
    prefix: "KBEA", digits: "398", number: 398, suffix: "", padded: "398", compact: "KBEA398",
  });
  assert.equal(cleanCode("kpan-125_dvd"), "KPAN-125");
  assert.equal(codeParts("PDR-019").number, codeParts("PDR19").number);
  assert.equal(isCodeLike("PDR-019"), true);
  assert.equal(isCodeLike("ERS-139"), true);
  assert.equal(isCodeLike("1080p"), false);
  // 含空格的英文标题不是番号，不能按 SPERMVIOLENCE + 10 误判。
  assert.equal(isCodeLike("Sperm Violence 10"), false);
  assert.equal(isCodeLike("Obscene Camera 001"), false);
  assert.equal(isCodeLike("Raw Cam 生撮り10"), false);
});

test("文件名解析：KO 新旧番号写法都能识别", () => {
  const cases = [
    ["PDR-019 赤い糸.mp4", "PDR-019", "赤い糸"],
    ["[KPAN-019] 赤い糸.mp4", "KPAN-019", "赤い糸"],
    ["KPAN121B_DVD 一泊二日 秘密の修学旅行 3.mp4", "KPAN121B", "一泊二日 秘密の修学旅行 3"],
    ["ERS-139 絶倫海人.mp4", "ERS-139", "絶倫海人"],
    ["KBEA-398 汗だく穴交尾!極エロ野球部員07.mp4", "KBEA-398", "汗だく穴交尾!極エロ野球部員07"],
    ["KERO140 - 絶倫海人 [1080p].mp4", "KERO140", "絶倫海人"],
  ];
  for (const [filename, code, title] of cases) {
    const parsed = parseFilename(filename);
    assert.equal(parsed.code, code, filename);
    assert.equal(parsed.title, title, filename);
  }
});

test("HUNK 旧文件名省略 GV- 前缀：OND21004 与 GV-OND21004 等价", () => {
  assert.equal(codesEquivalent("OND21004", "GV-OND21004"), true);
  assert.equal(codesEquivalent("OND-21004", "GV-OND21004"), true);
  assert.equal(parseFilename("【Mix】【优秀】Ond21004.mp4").code, "OND21004");
});

test("BOYS.BANK 旧缩写 BYB 与站点品番等价", () => {
  assert.equal(codesEquivalent("BYB-0072", "BOYS.BANK-72"), true);
  assert.equal(codesEquivalent("BYB-0072", "BOYS.BANK-0072"), true);
  assert.ok(codeQueryVariants("BYB-0072").some((value) => /BOYS\.?BANK/i.test(value)));
});

test("G@MES 的 XIK / FRZ / COB 省略 GV- 前缀时仍可等价", () => {
  assert.equal(codesEquivalent("XIK-11002", "GV-XIK11002"), true);
  assert.equal(codesEquivalent("FRZ-0504", "GV-FRZ0504"), true);
  assert.equal(codesEquivalent("COB-002", "GV-COB002"), true);
  assert.equal(codesEquivalent("COB-002", "GV-COBL002"), false);
});

test("FC2 编号无连字符时也会尝试带连字符的交叉番号查询", () => {
  assert.ok(codeQueryVariants("FC2576964").includes("FC-2576964"));
  assert.equal(codesEquivalent("FC2576964", "FC-2576964"), true);
});

test("G@MES 的 OAV 省略 GV- 前缀时与 GV-OAV 等价", () => {
  assert.equal(codesEquivalent("OAV1025", "GV-OAV1025"), true);
  assert.ok(codeQueryVariants("OAV1025").includes("GVOAV1025"));
});

test("KPP 无连字符文件名仍会尝试带连字符的官方查询写法", () => {
  assert.ok(codeHyphenVariants("KPP0622").includes("KPP-0622"));
  assert.ok(codeHyphenVariants("KPP0998").includes("KPP-0998"));
  assert.equal(codeMatchKeys("KPP0622").join("|"), codeMatchKeys("KPP-0622").join("|"));
});

test("GV 系列统一别名：省略 GV- 前缀的文件名仍能生成官方查询变体", () => {
  assert.equal(codesEquivalent("AI0104", "GV-AI0104"), true);
  assert.ok(codeQueryVariants("AI0104").includes("GVAI0104"));
  assert.ok(codeHyphenVariants("AI0104").includes("GV-AI0104"));
  assert.equal(codesEquivalent("XIK11002", "GV-XIK11002"), true);
  assert.equal(codesEquivalent("COB002", "GV-COB002"), true);
});

test("JUSTICE / GUILTY 第几弹与作品号的连写/括号写法归一", () => {
  assert.equal(parseFilename("JUSTICE18(5th).mp4").code, "JUSTICE5TH18");
  assert.equal(parseFilename("GUILTY06(4th).mp4").code, "GUILTY4TH06");
  assert.equal(parseFilename("JUSTICE5TH18.mp4").code, "JUSTICE5TH18");
  assert.equal(parseFilename("GUILTY4TH06.mp4").code, "GUILTY4TH06");
  const old = parseFilename("JUSTICE5th02 作品名.mp4");
  assert.equal(old.code, "JUSTICE5TH02");
  assert.equal(old.title, "作品名");

  const parts = codeParts("JUSTICE5TH18");
  assert.equal(parts.prefix, "JUSTICE");
  assert.equal(parts.number, 18);
  assert.equal(parts.ordinal, "5TH");
  assert.ok(codeQueryVariants("JUSTICE18(5th)").includes("JUSTICE18(5th)"));
  assert.ok(codeQueryVariants("GUILTY06(4th)").includes("GUILTY4TH06"));
  assert.equal(codeMatchesWork("GUILTY06", { code: "GUILTY4TH06" }), true);
  assert.equal(codeMatchesWork("JUSTICE18", { code: "JUSTICE5TH18" }), true);
});

test("查询变体：PDR 不再按同数字猜测 KPAN，K 前缀仍按需增补", () => {
  const pdr = codeQueryVariants("PDR-019");
  for (const expected of ["PDR-019", "PDR019", "PDR19"]) {
    assert.ok(pdr.includes(expected), `PDR-019 缺少 ${expected}: ${pdr.join(",")}`);
  }
  assert.ok(!pdr.some((value) => value.startsWith("KPAN")), `PDR 查询不应自动改成 KPAN: ${pdr.join(",")}`);
  assert.equal(pdr[0], "PDR019", "应优先查询紧凑补零写法，减少来源站的空查询");
  assert.equal(new Set(pdr).size, pdr.length);

  const kpan = codeQueryVariants("KPAN028");
  assert.ok(kpan.includes("KPAN028"));
  assert.ok(!kpan.some((value) => value.startsWith("PDR")));

  const ers = codeQueryVariants("ERS-139");
  assert.deepEqual(ers, ["ERS139", "ERS-139"]);

  assert.equal(codeQueryVariants("CO-ME00038")[0], "CO-ME00038");

  const kbea = codeQueryVariants("KBEA-398");
  assert.ok(kbea.includes("KBEA398"));
  assert.ok(kbea.includes("BEA398"));

  assert.deepEqual(codeQueryVariants("非番号キーワード"), ["非番号キーワード"]);
});

test("匹配键：PDR 不按同数字猜测 KPAN；ERS/KERO 只认元数据中明确列出的旧番号", () => {
  assert.deepEqual(new Set(codeMatchKeys("PDR-019")), new Set(["PDR#19#"]));
  assert.equal(codeMatchesWork("PDR-019", { code: "KPAN019" }), false);
  assert.equal(
    codeMatchesWork("PDR-019", { code: "KPAN019", raw: { codes: ["KPAN019", "PDR19"] } }),
    true,
    "元数据明确列出成对番号时仍应匹配",
  );
  assert.equal(codeMatchesWork("KPAN-028", { code: "KPAN028" }), true);
  assert.equal(codeMatchesWork("KPAN028", { code: "PDR28" }), false);
  assert.equal(codeMatchesWork("KPAN028B", { code: "KPAN028" }), false);
  assert.equal(codeMatchesWork("BEA-398", { code: "KBEA398" }), true);
  assert.equal(codeMatchesWork("ERO-259", { code: "KERO259" }), true);
  assert.equal(codeMatchesWork("BUM-065", { code: "KBUM065" }), true);
  assert.equal(codeMatchesWork("SF-246", { code: "KSF246" }), true);

  const gvwikiEros = { code: "KERO140", raw: { codes: ["KERO140", "ERS139"] } };
  assert.equal(codeMatchesWork("ERS-139", gvwikiEros), true);
  assert.equal(codeMatchesWork("KERO140", gvwikiEros), true);
  assert.equal(codeMatchesWork("ERS140", gvwikiEros), false, "不能按数字近似猜测 ERS↔KERO");
  assert.equal(codeMatchesWork("ERS139", { code: "KERO140" }), false, "没有别名证据时不能硬配");

  // SUI002 与 KSUI002 可能在官方目录中同时存在，不能仅凭 K 前缀视为同一作品。
  assert.equal(codeMatchesWork("SUI002", { code: "KSUI002" }), false);
  assert.equal(codeMatchesWork("KUR021", { code: "KKUR021" }), false);
});

test("评分：旧番号文件遇到新番号候选，或反之时仍可高置信命中", () => {
  const gvWork = (code, codes) => ({
    source: "gvwiki",
    code,
    title: "絶倫海人",
    actors: [{ name: "池内裕太" }],
    raw: { codes },
  });

  const oldFile = { code: "ERS-139", title: "絶倫海人", actors: [] };
  const gvOld = scoreCandidate(oldFile, gvWork("KERO140", ["KERO140", "ERS139"]));
  assert.ok(gvOld.score >= 0.9, `score=${gvOld.score}`);
  assert.ok(gvOld.reasons.includes("编号一致"));
  assert.ok(gvOld.reasons.includes("番号补零/别名归一"));

  const pdrFile = { code: "PDR-019", title: "赤い糸", actors: [] };
  const gvPdr = scoreCandidate(pdrFile, {
    source: "gvwiki", code: "PDR19", title: "赤い糸", actors: [], raw: { codes: ["PDR19", "KPAN019"] },
  });
  assert.ok(gvPdr.score >= 0.9, `score=${gvPdr.score}`);

  const koKpan = scoreCandidate(pdrFile, {
    source: "kocompany",
    code: "KPAN019",
    title: "赤い糸",
    actors: [],
    raw: { codes: ["KPAN019", "PDR19"] },
  });
  assert.ok(koKpan.score >= 0.9, `元数据明确列出 PDR19/KPAN019 时应能识别，score=${koKpan.score}`);
  assert.ok(koKpan.reasons.includes("编号一致"));
  assert.ok(koKpan.reasons.includes("番号补零/别名归一"));

  // 只有 KO 候选且标题也不完全一致时，不靠猜测 ERS→KERO 关联自动选中。
  const koOnly = scoreCandidate(
    { code: "ERS-139", title: "絶倫海人", actors: [] },
    { source: "kocompany", code: "KERO140", title: "絶倫海人", actors: [] },
  );
  assert.ok(koOnly.score < 0.9, `score=${koOnly.score}`);
  assert.ok(koOnly.reasons.includes("编号不同"));
});

test("评分：只有补零/别名番号、没有标题时，编号一致仍可直接确认", () => {
  const parsed = { code: "PDR-019", title: "PDR-019", actors: [] };
  const result = scoreCandidate(parsed, {
    source: "gvwiki",
    code: "PDR19",
    title: "赤い糸",
    actors: [],
    raw: { codes: ["PDR19", "KPAN019"] },
  });
  assert.ok(result.score >= 0.9, `score=${result.score}`);
  assert.ok(result.reasons.includes("编号一致"));
  assert.ok(result.reasons.includes("番号补零/别名归一"));
});

test("CAPY / カピバラワークス 的 KPP 编号按 4 位补零", () => {
  assert.equal(codeParts("KPP-344").padded, "0344");
  assert.equal(codeParts("KPP-0344").padded, "0344");
  const variants = codeQueryVariants("KPP-344");
  assert.ok(variants.includes("KPP0344"));
  assert.ok(variants.includes("KPP344"));
  const parsed = parseFilename("KPP-344.mp4");
  assert.equal(parsed.code, "KPP-344");
  assert.equal(codeMatchesWork(parsed.code, { code: "KPP-0344" }), true);
});

test("KPP 与 CAPY 不按同号硬合并：避免 KPP-1006 ↔ CAPY-1005 这类错位配对产生假番号", () => {
  assert.equal(codesEquivalent("KPP-1006", "CAPY-1005"), false);
  assert.equal(codesEquivalent("KPP-1006", "CAPY-1006"), false);
  assert.deepEqual(codeAliasStrings("KPP-1006"), ["KPP-1006"]);
  const variants = codeQueryVariants("CAPY-1005");
  assert.ok(!variants.includes("KPP1005"));
  assert.ok(!variants.includes("KPP-1005"));
});

test("Achilles Matrix：ACM 与 AXVN 是同一作品的不同前缀写法，销售后缀不进入番号", () => {
  assert.equal(codesEquivalent("ACM022", "AXVN022"), true);
  assert.equal(codesEquivalent("ACM-155", "AXVN-155"), true);
  assert.equal(codesEquivalent("ACM-022", "ACM-023"), false);
  assert.ok(codeQueryVariants("ACM022").includes("AXVN022"));
  assert.ok(codeHyphenVariants("ACM022").includes("AXVN-022"));
  assert.ok(codeHyphenVariants("ACM022").includes("ACM-022"));
  // 商品 ID 末尾的 _DL / _DVD 等销售介质后缀在解析、比较时都要去掉。
  assert.equal(cleanCode("ACM-022_DL"), "ACM-022");
  assert.equal(cleanCode("kke0022_dvd"), "KKE0022");
  assert.equal(parseFilename("【Mix】Acm022.mp4").code, "ACM022");
  assert.equal(parseFilename("【Mix】ACM-022_DL.mp4").code, "ACM-022");
  assert.equal(codeMatchesWork("KKE0022", { code: "KKE0022_DVD" }), true);
});

test("stripSalesSuffix：去掉编号末尾的 _DL / _DVD / _BD 等销售后缀", () => {
  assert.equal(stripSalesSuffix("ACM-022_DL"), "ACM-022");
  assert.equal(stripSalesSuffix("KKE0022_DVD"), "KKE0022");
  assert.equal(stripSalesSuffix("KPAN121B_DVD"), "KPAN121B");
  assert.equal(stripSalesSuffix("CR-0961_DL"), "CR-0961");
  assert.equal(stripSalesSuffix("WEBS013-HD"), "WEBS013-HD");
});
