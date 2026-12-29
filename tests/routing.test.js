import test from "node:test";
import assert from "node:assert/strict";
import { listProviderInfo } from "../src/providers/index.js";
import { selectRoutedProviderIds, routeMeta, routePrefixesForCode } from "../src/providers/routing.js";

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
const allIds = providers.map((p) => p.id).sort();

test("路由：番号检索遍历全部已启用来源，不按登记前缀过滤", () => {
  for (const code of [
    "KG532",
    "KPAN028",
    "PDR-019",
    "KERO140",
    "KBEA398",
    "BEA-398",
    "ERS-139",
    "COCODV546",
    "HUNK-0123",
    "GMS287",
    "ACD-012",
    "ZZZ999",
    "ACM022",
  ]) {
    const ids = pick({ parsed: { code, title: "" } });
    assert.deepEqual([...ids].sort(), allIds, `${code} 应查询全部已启用来源`);
  }
  // 手动输入番号同样遍历全部来源。
  const manualCode = pick({ parsed: { code: "" }, explicitQuery: "PDR-019" });
  assert.deepEqual([...manualCode].sort(), allIds);
});

test("路由：手动标题查询走全部启用来源", () => {
  const manualTitle = pick({ parsed: { code: "COCODV546" }, explicitQuery: "体育教師 15" });
  assert.equal(manualTitle.length, providers.length);
});

test("路由：只有标题时按通用来源与 titleKeywords 命中", () => {
  const meta = routeMeta({ id: "acceed_official", codePrefixes: ["ACD"], titleKeywords: ["ACCEED"] });
  assert.deepEqual(meta.prefixes, ["ACD"]);
  const list = [
    { id: "gvwiki" },
    { id: "acceed_official", codePrefixes: ["ACD"], titleKeywords: ["acceed"] },
    { id: "kocompany" },
  ];
  const listSettings = { providers: Object.fromEntries(list.map((p) => [p.id, { enabled: true }])) };
  const withKeyword = selectRoutedProviderIds({
    providers: list,
    settings: listSettings,
    parsed: { code: "", title: "ACCEED 新作" },
  });
  assert.ok(withKeyword.includes("acceed_official"));
  assert.ok(withKeyword.includes("gvwiki"));
  assert.ok(!withKeyword.includes("kocompany"));
});

test("路由：关闭的来源不参与，哪怕番号检索遍历全部", () => {
  const disabled = {
    providers: { ...settings.providers, gvdb: { enabled: false }, kocompany: { enabled: false } },
  };
  const ids = selectRoutedProviderIds({ providers, settings: disabled, parsed: { code: "KG532" } });
  assert.deepEqual([...ids].sort(), ["acceed_official", "coat_official", "games_video", "gvwiki", "hunk_channel"].sort());
  assert.ok(!ids.includes("gvdb"));
  assert.ok(!ids.includes("kocompany"));
});

test("路由：纯标题且通用来源关闭时回退到全部启用来源", () => {
  const list = [{ id: "gvwiki", kind: "database" }, { id: "kocompany", kind: "official" }, { id: "gvdb", kind: "database" }];
  const onlyKo = {
    providers: { gvwiki: { enabled: false }, kocompany: { enabled: true }, gvdb: { enabled: false } },
  };
  const ids = selectRoutedProviderIds({ providers: list, settings: onlyKo, parsed: { code: "", title: "美尻犯1" } });
  assert.deepEqual(ids, ["kocompany"]);
});

test("来源注册表：全部来源接入，前缀与标题关键词仍登记（供标题路由与查询排序使用）", () => {
  const actual = listProviderInfo();
  // 原有 24 个来源 + TRANCE VIDEO（trance_video）+ Achilles Matrix（achilles_matrix）。
  assert.equal(actual.length, 27);
  const byId = Object.fromEntries(actual.map((provider) => [provider.id, provider]));
  // 前缀登记仍然存在（用于查询变体排序与调试），但番号检索不再据此过滤来源。
  assert.ok(byId.hunk_channel.codePrefixes.includes("KPP"));
  assert.ok(byId.hunk_channel.titleKeywords.includes("カピバラワークス"));
  assert.ok(byId.kotube.titleKeywords.includes("生撮り"));
  assert.ok(byId.kotube.titleKeywords.includes("美尻犯"));
  assert.ok(byId.mensrush.codePrefixes.includes("ACM"));
  assert.ok(byId.achilles_matrix.codePrefixes.includes("AXVN"));
  assert.ok(routeMeta(byId.ko_shop).prefixes.includes("KG"), "KO-SHOP 的 KO 前缀来自路由补充表");
  assert.ok(byId.ck_download.codePrefixes.includes("WEBS"));
  assert.ok(byId.boy_studio.codePrefixes.includes("BOY"));
  assert.ok(byId.str8boys.codePrefixes.includes("SBM"));
  assert.ok(byId.acceed_official.codePrefixes.includes("ACD"));
  assert.ok(byId.field1.codePrefixes.includes("ATH"));
  assert.ok(byId.justice.codePrefixes.includes("JUSTICE"));
  assert.ok(byId.kaimeikan.codePrefixes.includes("DVD"));
  assert.ok(byId.exfeed.codePrefixes.includes("EXSD"));
  assert.ok(byId.ns_ch.codePrefixes.includes("NS"));
  assert.ok(byId.bravo_works.codePrefixes.includes("BR"));
  assert.ok(byId.daiichisouko.codePrefixes.includes("KSST"));
  assert.ok(byId.trance_video.codePrefixes.includes("TR"));
  assert.ok(byId.surugaya.codePrefixes.includes("KPAN"));
  assert.ok(byId.mandarake.titleKeywords.includes("Mandarake"));
  assert.ok(actual.some((p) => p.id === "japan_pictures"));
  // 路由调试辅助仍可用。
  assert.ok(routePrefixesForCode("AXVN155").includes("AXVN"));
  assert.ok(routePrefixesForCode("ACM022").includes("ACM"));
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
});
