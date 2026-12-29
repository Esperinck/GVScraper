import test from "node:test";
import assert from "node:assert/strict";
import { listProviderInfo } from "../src/providers/index.js";
import { selectRoutedProviderIds, routeMeta } from "../src/providers/routing.js";

const providers = [
  { id: "gvwiki" },
  { id: "kocompany" },
  { id: "gvdb" },
  { id: "hunk_channel", codePrefixes: ["HUNK", "GMS"] },
  { id: "acceed_official", codePrefixes: ["ACD", "ACC"] },
  { id: "games_video", codePrefixes: ["GMS"] },
  { id: "coat_official", codePrefixes: ["COCODV", "KUCTDV", "COME", "CTO"] },
];
const settings = { providers: Object.fromEntries(providers.map((p) => [p.id, { enabled: true }])) };
const pick = (extra) => selectRoutedProviderIds({ providers, settings, ...extra });

test("路由：KO 番号与旧别名只走 KO + 通用来源", () => {
  for (const code of ["KG532", "KPAN028", "PDR-019", "KERO140", "KBEA398", "BEA-398"]) {
    const ids = pick({ parsed: { code, title: "" } });
    assert.ok(ids.includes("kocompany"), code);
    assert.ok(ids.includes("gvwiki"), code);
    assert.ok(ids.includes("gvdb"), code);
    assert.ok(!ids.includes("coat_official"), code);
    assert.ok(!ids.includes("acceed_official"), code);
  }
  // ERS 旧番号没有现行 KO 前缀；KO 官网检索不到，交由 GV WiKi/GVDB 的元数据旧番号匹配。
  const ers = pick({ parsed: { code: "ERS-139", title: "絶倫海人" } });
  assert.deepEqual(new Set(ers), new Set(["gvwiki", "gvdb"]));
});

test("路由：COAT 番号只加 COAT 官网，不请求无关官网", () => {
  const ids = pick({ parsed: { code: "COCODV546", title: "サウナ" } });
  assert.ok(ids.includes("coat_official"));
  assert.ok(ids.includes("gvwiki"));
  assert.ok(ids.includes("gvdb"));
  assert.ok(!ids.includes("kocompany"));
  assert.ok(!ids.includes("hunk_channel"));
  assert.ok(!ids.includes("acceed_official"));
});

test("路由：HUNK/G@MES、ACCEED 前缀命中对应官网", () => {
  const hunk = pick({ parsed: { code: "HUNK-0123", title: "" } });
  assert.ok(hunk.includes("hunk_channel"));
  assert.ok(!hunk.includes("coat_official"));
  const gmes = pick({ parsed: { code: "GMS287", title: "" } });
  assert.ok(gmes.includes("games_video"));
  assert.ok(gmes.includes("hunk_channel"));
  const acceed = pick({ parsed: { code: "ACD-012", title: "" } });
  assert.ok(acceed.includes("acceed_official"));
  assert.ok(!acceed.includes("games_video"));
});

test("路由：省略 GV- 前缀的 G@MES 系列仍路由到 HUNK", () => {
  const actual = listProviderInfo();
  const allOn = { providers: Object.fromEntries(actual.map((p) => [p.id, { enabled: true }])) };
  for (const code of ["AI0104", "OGP0123", "NGM0123", "THT0123"]) {
    const ids = selectRoutedProviderIds({ providers: actual, settings: allOn, parsed: { code, title: "" } });
    assert.ok(ids.includes("hunk_channel"), `${code} 应路由到 HUNK: ${ids.join(",")}`);
  }
});

test("路由：未知番号只走通用来源；手动标题查询走全部启用来源", () => {
  const unknown = pick({ parsed: { code: "ZZZ999", title: "未知标题" } });
  assert.deepEqual(new Set(unknown), new Set(["gvwiki", "gvdb"]));

  const manualTitle = pick({ parsed: { code: "COCODV546" }, explicitQuery: "体育教師 15" });
  assert.equal(manualTitle.length, providers.length);

  const manualCode = pick({ parsed: { code: "" }, explicitQuery: "PDR-019" });
  assert.ok(manualCode.includes("kocompany"));
  assert.ok(!manualCode.includes("coat_official"));
});

test("路由：关闭的来源被排除；titleKeywords 可命中官网", () => {
  const disabled = {
    providers: { ...settings.providers, gvdb: { enabled: false }, kocompany: { enabled: false } },
  };
  const ids = selectRoutedProviderIds({ providers, settings: disabled, parsed: { code: "KG532" } });
  assert.deepEqual(ids, ["gvwiki"]);

  const meta = routeMeta({ id: "acceed_official", codePrefixes: ["ACD"], titleKeywords: ["ACCEED"] });
  assert.deepEqual(meta.prefixes, ["ACD"]);
  const withKeyword = selectRoutedProviderIds({
    providers: [{ id: "gvwiki" }, { id: "acceed_official", codePrefixes: ["ACD"], titleKeywords: ["acceed"] }],
    settings: { providers: { gvwiki: { enabled: true }, acceed_official: { enabled: true } } },
    parsed: { code: "", title: "ACCEED 新作" },
  });
  assert.ok(withKeyword.includes("acceed_official"));
});

test("路由：第二批官网按前缀接入实际 Provider 注册表", () => {
  const actual = listProviderInfo();
  // 原有 24 个来源 + TRANCE VIDEO（trance_video）+ Achilles Matrix（achilles_matrix）。
  assert.equal(actual.length, 27);
  const allOn = { providers: Object.fromEntries(actual.map((p) => [p.id, { enabled: true }])) };
  const routed = (code) => selectRoutedProviderIds({ providers: actual, settings: allOn, parsed: { code, title: "" } });
  const cases = [
    ["ATH08D", "field1"],
    ["BR-388", "bravo_works"],
    ["EXSD-244", "exfeed"],
    ["NS-1287", "ns_ch"],
    ["JUSTICE18", "justice"],
    ["DVD613", "kaimeikan"],
  ];
  for (const [code, expected] of cases) {
    const ids = routed(code);
    assert.ok(ids.includes(expected), `${code} 应路由到 ${expected}: ${ids.join(",")}`);
    assert.ok(ids.includes("gvwiki"));
    assert.ok(ids.includes("gvdb"));
    assert.ok(!ids.includes("kocompany"), `${code} 不应请求 KO`);
  }
  // 未知前缀的 JAPAN PICTURES 仍可注册/启停，但商店不可达时不广播到它。
  assert.ok(actual.some((p) => p.id === "japan_pictures"));
});

test("路由：CAPY / カピバラワークス KPP 系列命中 HUNK CHANNEL（并保留 GV WiKi/GVDB）", () => {
  const actual = listProviderInfo();
  const allOn = { providers: Object.fromEntries(actual.map((p) => [p.id, { enabled: true }])) };
  const byCode = selectRoutedProviderIds({ providers: actual, settings: allOn, parsed: { code: "KPP-1132", title: "" } });
  assert.ok(byCode.includes("hunk_channel"), byCode.join(","));
  assert.ok(byCode.includes("gvwiki"));
  assert.ok(byCode.includes("gvdb"));
  assert.ok(!byCode.includes("kocompany"));
  const byTitle = selectRoutedProviderIds({ providers: actual, settings: allOn, parsed: { code: "", title: "カピバラワークス作品" } });
  assert.ok(byTitle.includes("hunk_channel"), byTitle.join(","));
  // 查询排序：HUNK 的 KPP 有连字符写法优先，避免先尝试 KPP1132。
  assert.equal(actual.find((p) => p.id === "hunk_channel").codePrefixes.includes("KPP"), true);
  assert.ok(actual.find((p) => p.id === "hunk_channel").titleKeywords.includes("カピバラワークス"));
});

test("路由：Men's Rush / Surugaya / Mandarake 分销来源接入注册表", () => {
  const actual = listProviderInfo();
  assert.equal(actual.length, 27);
  const allOn = { providers: Object.fromEntries(actual.map((p) => [p.id, { enabled: true }])) };
  const route = (code, title = "") => selectRoutedProviderIds({ providers: actual, settings: allOn, parsed: { code, title } });
  assert.ok(route("MR-KR2430").includes("mensrush"));
  // Achilles Matrix 的作品在 Men's Rush 是 ACM-022_DL，在自己的官网是 axvn022。
  assert.ok(route("ACM022").includes("mensrush"));
  assert.ok(route("ACM022").includes("achilles_matrix"));
  assert.ok(route("AXVN155").includes("achilles_matrix"));
  assert.ok(route("GT-2863").includes("mensrush"));
  assert.ok(route("TOU-120").includes("mensrush"));
  assert.ok(route("KPAN-043").includes("surugaya"));
  assert.ok(route("KPP-1132").includes("surugaya"));
  assert.ok(route("KG532").includes("ko_shop"));
  assert.ok(route("BKG-0249").includes("hunk_channel"));
  assert.ok(route("WEBS013-HD").includes("ck_download"));
  assert.ok(route("BYB-0112").includes("hunk_channel"));
  assert.ok(route("KOC288").includes("hunk_channel"));
  // Mandarake 不按番号检索；标题含店名时命中。
  assert.ok(!route("KPP-1132").includes("mandarake"));
  assert.ok(route("", "まんだらけ ゲイDVD 作品").includes("mandarake"));
  assert.ok(route("", "駿河屋 ゲイDVD 作品").includes("surugaya"));
  assert.ok(route("KT-96091").includes("kotube"));
  assert.ok(route("SBM-0578").includes("hunk_channel"));
  assert.ok(route("RSA-061").includes("mensrush"));
  assert.ok(route("CAPY-833").includes("mensrush"));
  assert.ok(route("OND21004").includes("hunk_channel"));
  assert.ok(route("BOY-709").includes("boy_studio"));
  assert.ok(route("BYB-0072").includes("boy_studio"));
  assert.ok(route("STR8BOYS-794").includes("str8boys"));
  assert.ok(route("SBM-0688").includes("str8boys"));
  assert.ok(route("SBA-0123").includes("str8boys"));
  assert.ok(route("XIK-11002").includes("hunk_channel"));
  assert.ok(route("FRZ-0504").includes("hunk_channel"));
  assert.ok(route("COB-002").includes("hunk_channel"));
  assert.ok(route("OAV1025").includes("hunk_channel"));
  assert.ok(route("", "STR8 BOYS 作品").includes("hunk_channel"));
  assert.ok(!route("CAPY-1132").includes("hunk_channel"));
  assert.ok(route("", "CAPY カピバラワークス 作品").includes("hunk_channel"));
  assert.ok(route("FC-1901404").includes("gvdb"));
  for (const code of ["ACD-028", "ACD276", "ACSM278", "ACST044"]) {
    assert.ok(route(code).includes("acceed_official"), `${code} 应路由到 ACCEED 官网`);
    assert.ok(route(code).includes("gvdb"), `${code} 应保留 GVDB`);
  }
  assert.ok(route("BOB-195").includes("mensrush"));
  assert.ok(route("KPP-1132").includes("inmu_wiki"));
});

test("路由：纯标题且通用来源关闭时回退到全部启用来源", () => {
  const list = [{ id: "gvwiki", kind: "database" }, { id: "kocompany", kind: "official" }, { id: "gvdb", kind: "database" }];
  const onlyKo = {
    providers: { gvwiki: { enabled: false }, kocompany: { enabled: true }, gvdb: { enabled: false } },
  };
  const ids = selectRoutedProviderIds({ providers: list, settings: onlyKo, parsed: { code: "", title: "美尻犯1" } });
  assert.deepEqual(ids, ["kocompany"]);
});

test("路由：生撮り / Secret Film / 美尻犯 标题会查询 KO TUBE", () => {
  const actual = listProviderInfo();
  const allOn = { providers: Object.fromEntries(actual.map((p) => [p.id, { enabled: true }])) };
  const ids = selectRoutedProviderIds({
    providers: actual,
    settings: allOn,
    parsed: { code: "", title: "Raw Cam 生撮り11" },
  });
  assert.ok(ids.includes("kotube"), ids.join(","));
  const meshiri = selectRoutedProviderIds({
    providers: actual,
    settings: allOn,
    parsed: { code: "", title: "Bijirihan 美尻犯1" },
  });
  assert.ok(meshiri.includes("kotube"), meshiri.join(","));
  assert.ok(meshiri.includes("kocompany"), meshiri.join(","));
  assert.ok(meshiri.includes("ko_shop"), meshiri.join(","));
  assert.ok(meshiri.includes("ck_download"), meshiri.join(","));
  assert.ok(meshiri.includes("hunk_channel"), meshiri.join(","));
  assert.ok(actual.find((p) => p.id === "kotube").titleKeywords.includes("生撮り"));
  assert.ok(actual.find((p) => p.id === "kotube").titleKeywords.includes("美尻犯"));
});
