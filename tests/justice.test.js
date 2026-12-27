import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { info, createProvider, supportsUrl, normalizeCode, parseCode } from "../src/providers/justice.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(__dirname, "fixtures", "justice");
const fixture = (name) => fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8");

const SEARCH_JUSTICE18 = fixture("search-justice18.html");
const SEARCH_YUKIYA = fixture("search-yukiya.html");
const SEARCH_EMPTY = fixture("search-empty.html");
const DETAIL_JUSTICE185 = fixture("detail-justice185th.html");
const SEARCH_GUILTY06 = fixture("search-guilty06.html");
const DETAIL_GUILTY064 = fixture("detail-guilty064th.html");
const DETAIL_JUSTICE5TH02 = fixture("detail-justice5th02.html");

// 真实公开页面的裁剪 fixture 只保留解析需要的结构；以下为测试专用的小页面，用于编码/相对 URL 分支。
const CP932_PAGE_BASE64 =
  "PCFET0NUWVBFIGh0bWw+PGh0bWwgbGFuZz0iamEiPjxoZWFkPjxtZXRhIGNoYXJzZXQ9IlNoaWZ0X0pJUyI+PHRpdGxlPkpVU1RJQ0U5OSg3dGgpPC90aXRsZT48bWV0YSBwcm9wZXJ0eT0iYXJ0aWNsZTpwdWJsaXNoZWRfdGltZSIgY29udGVudD0iMjAyNi0xMS0yN1QwNzowOToxMiswOTowMCI+PGxpbmsgcmVsPSJjYW5vbmljYWwiIGhyZWY9Imh0dHBzOi8vd3d3Lmp1c3RpY2UwMS5jb20vanVzdGljZTk5N3RoLyI+PC9oZWFkPjxib2R5PjxhcnRpY2xlIGlkPSJwb3N0LTk5MDEiIGNsYXNzPSJwb3N0LTk5MDEgZW50cnktY2FyZCBwb3N0IHR5cGUtcG9zdCBoZW50cnkgY2F0ZWdvcnktanVzdGljZTd0aC1wb3N0Ij48aGVhZGVyPjxoMSBjbGFzcz0iZW50cnktdGl0bGUiPkpVU1RJQ0U5OSg3dGgpPC9oMT48L2hlYWRlcj48ZGl2IGNsYXNzPSJlbnRyeS1jb250ZW50Ij48ZmlndXJlPjxpbWcgc3JjPSIvd3AtY29udGVudC91cGxvYWRzL2NvdmVyLUEuanBnIiBhbHQ9IiI+PGZpZ2NhcHRpb24+gXmDV4ODg1CDYoNnQYF6PC9maWdjYXB0aW9uPjwvZmlndXJlPjxkaXYgY2xhc3M9InNwLXNsaWRlcyI+PGRpdiBjbGFzcz0ic3Atc2xpZGUiPjxpbWcgc3JjPSIvYmxhbmsuZ2lmIiBjbGFzcz0ic3AtaW1hZ2UiIGFsdD0iSlVTOTkoN3RoKUEiIGRhdGEtc3JjPSIvd3AtY29udGVudC91cGxvYWRzL0EuanBnIj48L2Rpdj48ZGl2IGNsYXNzPSJzcC1zbGlkZSI+PGltZyBzcmM9Ii9ibGFuay5naWYiIGNsYXNzPSJzcC1pbWFnZSIgYWx0PSJTdGlsbDAwMSIgZGF0YS1zcmM9Ii93cC1jb250ZW50L3VwbG9hZHMvU3RpbGwwMDEuanBnIj48L2Rpdj48ZGl2IGNsYXNzPSJzcC1zbGlkZSI+PGltZyBzcmM9Ii9ibGFuay5naWYiIGNsYXNzPSJzcC1pbWFnZSIgYWx0PSJTdGlsbDAwMiIgZGF0YS1zcmM9Ii93cC1jb250ZW50L3VwbG9hZHMvU3RpbGwwMDIuanBnIj48L2Rpdj48L2Rpdj48aDI+SlVTVElDRTk5KDd0aCmDjINyg4WBWzwvaDI+PHAgY2xhc3M9IndwLWJsb2NrLXBhcmFncmFwaCI+MjAyNpROgUkxMoyOjeyVaYFJgUmBSTxicj6Bd0pVU1RJQ0U5OSg3dGgpgXgxMoyOMTiT+pStlISBSYFJgUlBJmFtcDtCPC9wPjxoMz5BY3QxgUaBeVlVS0lZQYF6PC9oMz48cCBjbGFzcz0id3AtYmxvY2stcGFyYWdyYXBoIj6DZYNYg2eKVJd2PC9wPjxwIGNsYXNzPSJ3cC1ibG9jay1wYXJhZ3JhcGgiPo77mF6BSTKOnorUMzOVqoFJgUk8L3A+PC9kaXY+PC9hcnRpY2xlPjwvYm9keT48L2h0bWw+Cg==";

function htmlResponse(body) {
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
}

function makeFetch(overrides = {}) {
  const calls = [];
  async function fetchImpl(url) {
    calls.push({ url: String(url), at: performance.now() });
    const u = new URL(String(url));
    if (overrides.detailMissing && !u.searchParams.get("s")) {
      return new Response("not found", { status: 404, statusText: "Not Found" });
    }
    if (overrides.handle && overrides.handle(u)) return overrides.handle(u);
    const s = u.searchParams.get("s");
    if (s) {
      if (s === "JUSTICE18") return htmlResponse(SEARCH_JUSTICE18);
      if (s === "YUKIYA") return htmlResponse(SEARCH_YUKIYA);
      if (s === "GUILTY06") return htmlResponse(SEARCH_GUILTY06);
      return htmlResponse(SEARCH_EMPTY);
    }
    if (u.pathname === "/justice185th/" || u.searchParams.get("p") === "6277") return htmlResponse(DETAIL_JUSTICE185);
    if (u.pathname === "/guilty064th/") return htmlResponse(DETAIL_GUILTY064);
    if (u.pathname === "/justice5th02/") return htmlResponse(DETAIL_JUSTICE5TH02);
    if (u.pathname === "/shop/products/detail/591") {
      return htmlResponse(
        '<html><head><meta charset="utf-8"></head><body><div class="ec-productRole"><div class="slide-item"><img src="/shop/html/upload/save_image/justice18a.jpg" alt="JUSTICE18(5th)A"></div><h2 class="ec-headingTitle">JUSTICE18(5th)A</h2></div></body></html>',
      );
    }
    return new Response("not found", { status: 404, statusText: "Not Found" });
  }
  fetchImpl.calls = calls;
  return fetchImpl;
}

function providerWith(fetchImpl, extra = {}) {
  return createProvider({ fetchImpl, delayMs: 0, ...extra });
}

test("info 暴露 justice 官方源的路由元数据", () => {
  assert.equal(info.id, "justice");
  assert.equal(info.kind, "official");
  assert.equal(info.homepage, "https://www.justice01.com/");
  assert.deepEqual([...info.hosts], ["www.justice01.com", "justice01.com"]);
  assert.ok(info.codePrefixes.includes("JUSTICE"));
  assert.ok(info.codePrefixes.includes("GUILTY"));
  assert.ok(info.titleKeywords.includes("JUSTICE"));
  assert.ok(info.description.length > 10);
});

test("supportsUrl 只接受 justice01.com 的 http/https 页面", () => {
  assert.equal(supportsUrl("https://www.justice01.com/justice185th/"), true);
  assert.equal(supportsUrl("http://justice01.com/"), true);
  assert.equal(supportsUrl(new URL("https://www.justice01.com/justice185th/")), true);
  assert.equal(supportsUrl("https://example.com/justice185th/"), false);
  assert.equal(supportsUrl("ftp://www.justice01.com/justice185th/"), false);
  assert.equal(supportsUrl("https://user:pass@www.justice01.com/justice185th/"), false);
  assert.equal(supportsUrl("not a url"), false);
  assert.equal(supportsUrl(null), false);
});

test("normalizeCode 兼容标题写法、旧编号写法与销售后缀", () => {
  assert.equal(normalizeCode("JUSTICE18(5th)"), "JUSTICE5TH18");
  assert.equal(normalizeCode("justice5th02_dvd"), "JUSTICE5TH02");
  assert.equal(normalizeCode("JUSTICE-5TH-18"), "JUSTICE5TH18");
  assert.equal(normalizeCode("guilty_4th_06_blu-ray"), "GUILTY4TH06");
  assert.equal(normalizeCode("justice185th"), "JUSTICE5TH18");
  assert.equal(normalizeCode("guilty064th"), "GUILTY4TH06");
  assert.equal(normalizeCode("GUILTY06(4th)"), "GUILTY4TH06");
  assert.equal(normalizeCode("JUSTICE18"), "JUSTICE18");
  assert.equal(normalizeCode("JUSTICE3rd BEST5+1"), "JUSTICE3RDBEST5+1");
  assert.equal(parseCode("JUSTICE18(5th)"), "JUSTICE5TH18");
  assert.equal(parseCode("YUKIYA"), "");
});

test("search 用番号查询会过滤到精确作品并补全详情", async () => {
  const fetchImpl = makeFetch();
  const provider = providerWith(fetchImpl);
  const results = await provider.search("JUSTICE18(5th)");
  assert.equal(results.length, 1);
  const work = results[0];
  assert.equal(work.source, "justice");
  assert.equal(work.externalId, "6277");
  assert.equal(work.code, "JUSTICE5TH18");
  assert.equal(work.title, "JUSTICE18(5th)");
  assert.equal(work.originalTitle, "JUSTICE18(5th)");
  assert.equal(work.series, "JUSTICE5th");
  assert.equal(work.studio, "JUSTICE");
  assert.equal(work.label, "JUSTICE");
  assert.equal(work.releaseDate, "2026-12-18");
  assert.equal(work.runtime, 153);
  assert.deepEqual(work.actors.map((actor) => actor.name), ["YUKIYA", "ENOKI"]);
  assert.ok(work.tags.includes("JUSTICE5th"));
  assert.ok(work.tags.includes("ゲイビデオ・DVD"));
  assert.equal(work.sourceUrl, "https://www.justice01.com/justice185th/");
  assert.ok(work.coverUrl.endsWith("A%E8%A1%A81.jpg"));
  assert.ok(work.coverUrl.startsWith("https://www.justice01.com/wp-content/uploads/"));
  assert.ok(work.sampleImages.length >= 10);
  assert.ok(work.sampleImages.every((url) => /^https:\/\/www\.justice01\.com\//.test(url)));
  assert.ok(!work.sampleImages.includes(work.coverUrl));
  assert.match(work.plot, /12月18日発売/);
  assert.match(work.plot, /3篇収録/);
  assert.equal(work.raw.postId, "6277");
  assert.equal(work.raw.access, "public");
  assert.equal(work.raw.price, 7100);
  assert.deepEqual(work.raw.shopProductIds, ["591", "592"]);
  assert.equal(fetchImpl.calls.length, 2);
  assert.ok(fetchImpl.calls[0].url.includes("s=JUSTICE18"));
  assert.equal(fetchImpl.calls[1].url, "https://www.justice01.com/justice185th/");
});

test("search 支持演员关键词并遵守 limit", async () => {
  const fetchImpl = makeFetch();
  const provider = providerWith(fetchImpl);
  const results = await provider.search("YUKIYA", { limit: 1 });
  assert.equal(results.length, 1);
  assert.equal(results[0].title, "JUSTICE18(5th)");
  assert.equal(results[0].externalId, "6277");
  assert.equal(fetchImpl.calls.length, 2);
  assert.ok(fetchImpl.calls[0].url.includes("s=YUKIYA"));
});

test("search 空查询/limit=0 不发起请求，无结果返回空数组", async () => {
  const fetchImpl = makeFetch();
  const provider = providerWith(fetchImpl);
  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search("JUSTICE", { limit: 0 }), []);
  assert.equal(fetchImpl.calls.length, 0);
  assert.deepEqual(await provider.search("zzzznotfound"), []);
  assert.equal(fetchImpl.calls.length, 1);
  assert.ok(fetchImpl.calls[0].url.includes("s=zzzznotfound"));
});

test("fetchDetail 接受详情 URL、站内路径与 externalId", async () => {
  const urlFetch = makeFetch();
  const byUrl = await providerWith(urlFetch).fetchDetail("https://www.justice01.com/justice185th/");
  assert.equal(byUrl.code, "JUSTICE5TH18");
  assert.equal(byUrl.title, "JUSTICE18(5th)");

  const pathFetch = makeFetch();
  const byPath = await providerWith(pathFetch).fetchDetail("/justice185th/");
  assert.equal(byPath.externalId, "6277");
  assert.equal(pathFetch.calls[0].url, "https://www.justice01.com/justice185th/");

  const idFetch = makeFetch();
  const byId = await providerWith(idFetch).fetchDetail("6277");
  assert.equal(byId.code, "JUSTICE5TH18");
  assert.ok(idFetch.calls[0].url.includes("p=6277"));
});

test("fetchDetail 接受番号并先经搜索定位作品页", async () => {
  const fetchImpl = makeFetch();
  const provider = providerWith(fetchImpl);
  const work = await provider.fetchDetail("justice5th18");
  assert.equal(work.code, "JUSTICE5TH18");
  assert.equal(work.title, "JUSTICE18(5th)");
  assert.ok(fetchImpl.calls[0].url.includes("s=JUSTICE18"));
  assert.equal(fetchImpl.calls[1].url, "https://www.justice01.com/justice185th/");
});

test("GUILTY 番号按补零标题写法检索（GUILTY4TH06 → GUILTY06）", async () => {
  const fetchImpl = makeFetch();
  const work = await providerWith(fetchImpl).fetchDetail("GUILTY4TH06");
  assert.equal(work.code, "GUILTY4TH06");
  assert.equal(work.title, "GUILTY06(4th)");
  assert.equal(work.label, "GUILTY");
  assert.equal(work.series, "GUILTY4th");
  assert.equal(work.studio, "JUSTICE");
  assert.ok(fetchImpl.calls[0].url.includes("s=GUILTY06"));
});

test("旧编号写法页面只提取演员，不把商品规格标题当演员", async () => {
  const fetchImpl = makeFetch();
  const work = await providerWith(fetchImpl).fetchDetail("https://www.justice01.com/justice5th02/");
  assert.equal(work.code, "JUSTICE5TH02");
  assert.equal(work.title, "JUSTICE5th02");
  assert.deepEqual(work.actors.map((actor) => actor.name), ["RYUSEI", "MANABU"]);
  assert.equal(work.releaseDate, "2025-04-19");
  assert.equal(work.runtime, 254);
  assert.ok(work.sampleImages.length > 5);
});

test("fetchDetail 兼容商城商品详情 URL，并转回作品评测页", async () => {
  const fetchImpl = makeFetch();
  const provider = providerWith(fetchImpl);
  const work = await provider.fetchDetail("https://www.justice01.com/shop/products/detail/591");
  assert.equal(work.code, "JUSTICE5TH18");
  assert.equal(work.title, "JUSTICE18(5th)");
  assert.equal(fetchImpl.calls.length, 3);
});

test("非法引用与不存在的作品抛出清晰中文错误", async () => {
  const provider = providerWith(makeFetch());
  await assert.rejects(() => provider.fetchDetail("https://example.com/justice185th/"), /仅支持 www\.justice01\.com/);
  await assert.rejects(() => provider.fetchDetail("https://www.justice01.com/?s=JUSTICE"), /搜索页 URL 不是作品详情页/);
  await assert.rejects(() => provider.fetchDetail("not a valid ref!!"), /无效的 JUSTICE 作品引用/);
  await assert.rejects(() => provider.fetchDetail("   "), /需要作品番号/);
  await assert.rejects(() => provider.fetchDetail("JUSTICE5TH99"), /未找到番号/);
  await assert.rejects(() => provider.fetchDetail("https://www.justice01.com/nope/"), /HTTP 404/);
});

test("详情请求失败时搜索保留列表线索并标注 detailError", async () => {
  const fetchImpl = makeFetch({ detailMissing: true });
  const provider = providerWith(fetchImpl);
  const results = await provider.search("JUSTICE18(5th)");
  assert.equal(results.length, 1);
  assert.equal(results[0].code, "JUSTICE5TH18");
  assert.equal(results[0].title, "JUSTICE18(5th)");
  assert.match(results[0].raw.detailError, /HTTP 404/);
  assert.ok(results[0].coverUrl);
});

test("缓存命中避免重复请求，返回副本互不污染", async () => {
  const fetchImpl = makeFetch();
  const provider = providerWith(fetchImpl);
  const first = await provider.fetchDetail("https://www.justice01.com/justice185th/");
  first.actors.push({ name: "INJECTED" });
  first.sampleImages.push("https://evil.invalid/x.jpg");
  first.raw.injected = true;
  const second = await provider.fetchDetail("https://www.justice01.com/justice185th/");
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(second.actors.length, 2);
  assert.ok(!second.sampleImages.includes("https://evil.invalid/x.jpg"));
  assert.equal(second.raw.injected, undefined);
});

test("同一实例内请求串行并保持 delayMs 间隔", async () => {
  const fetchImpl = makeFetch();
  const provider = createProvider({ fetchImpl, delayMs: 30 });
  await provider.fetchDetail("6277");
  await provider.fetchDetail("https://www.justice01.com/justice185th/");
  assert.equal(fetchImpl.calls.length, 2);
  const gap = fetchImpl.calls[1].at - fetchImpl.calls[0].at;
  assert.ok(gap >= 20, `请求间隔应至少约 30ms，实际 ${gap.toFixed(1)}ms`);
});

test("按响应/页面 meta 的 Shift_JIS 解码，并解析实体与相对图片 URL", async () => {
  const bytes = Buffer.from(CP932_PAGE_BASE64, "base64");
  const fetchImpl = async () => new Response(bytes, { status: 200, headers: { "content-type": "text/html" } });
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const work = await provider.fetchDetail("9901");
  assert.equal(work.title, "JUSTICE99(7th)");
  assert.equal(work.code, "JUSTICE7TH99");
  assert.equal(work.actors[0].name, "YUKIYA");
  assert.equal(work.releaseDate, "2026-12-18");
  assert.equal(work.runtime, 153);
  assert.equal(work.coverUrl, "https://www.justice01.com/wp-content/uploads/cover-A.jpg");
  assert.deepEqual(work.sampleImages, [
    "https://www.justice01.com/wp-content/uploads/Still001.jpg",
    "https://www.justice01.com/wp-content/uploads/Still002.jpg",
  ]);
  assert.match(work.plot, /A&B/);
  assert.match(work.plot, /12月18日発売/);
});

test("创建参数校验", () => {
  assert.throws(() => createProvider({ delayMs: -1 }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0 }), RangeError);
  assert.throws(() => createProvider({ baseUrl: "ftp://www.justice01.com" }), /仅支持 http\/https/);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /不是有效 URL/);
  assert.throws(() => createProvider({ fetchImpl: null }), TypeError);
});
