import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, extractSearchCards, parseDetail, supportsUrl } from "../src/providers/daiichisouko.js";
import { listProviderInfo } from "../src/providers/index.js";
import { selectRoutedProviderIds } from "../src/providers/routing.js";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/daiichisouko/", import.meta.url));
const SEARCH_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "search.html"), "utf8");
const DETAIL_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "detail.html"), "utf8");

test("第壱倉庫：来源注册、二手分销分类与番号路由", () => {
  const info = listProviderInfo().find((item) => item.id === "daiichisouko");
  assert.ok(info, "应注册 daiichisouko 来源");
  assert.equal(info.name, "第壱倉庫");
  assert.equal(info.kind, "distributor");
  assert.ok(info.hosts.includes("www.daiichisouko.com"));
  for (const prefix of ["KSST", "KPAN", "COCODV", "BR", "JUS"]) {
    assert.ok(info.codePrefixes.includes(prefix), `codePrefixes 应包含 ${prefix}`);
  }
  const providers = listProviderInfo().map((item) => ({ ...item, enabled: item.id === "daiichisouko" }));
  const settings = { providers: { daiichisouko: { enabled: true } } };
  const routed = selectRoutedProviderIds({ providers, settings, parsed: { code: "KSST020", title: "" } });
  assert.ok(routed.includes("daiichisouko"), routed.join(","));
});

test("第壱倉庫：详情解析商品代码、厂牌、日期、时长与封面", () => {
  const detail = parseDetail(DETAIL_HTML, "https://www.daiichisouko.com/products/detail.php?product_id=13450");
  assert.equal(detail.source, "daiichisouko");
  assert.equal(detail.externalId, "13450");
  assert.equal(detail.code, "KSST020");
  assert.deepEqual(detail.codes, ["KSST020"]);
  assert.equal(detail.title, "SUPER STAR -OSAMU-");
  assert.equal(detail.releaseDate, "2018-12-19");
  assert.equal(detail.runtime, 140);
  assert.equal(detail.studio, "KO");
  assert.equal(detail.label, "SUPER STAR");
  assert.ok(detail.tags.includes("体育会系"));
  assert.ok(detail.tags.includes("スジ筋"));
  assert.ok(detail.tags.includes("アナルSEX"));
  assert.match(detail.plot, /究極BEST登場/);
  assert.match(detail.coverUrl, /\/upload\/save_image\/\/products\/256\/KSST020_DVD\.jpg/);
  assert.deepEqual(detail.actors, [], "本站不公开出演者，不能编造");
  assert.equal(detail.raw.rank, "S");
  assert.equal(detail.raw.price, "¥2,300");
  assert.equal(detail.raw.arrivalDate, "2026-03-07");
  assert.equal(detail.raw.productCode, "KSST020");
});

test("第壱倉庫：搜索卡片解析、年龄确认 cookie 与详情补全", async () => {
  const calls = [];
  const cookies = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    calls.push(href);
    const headers = init.headers || {};
    cookies.push(headers.Cookie || headers.cookie || "");
    if (href.includes("/frontparts/age_check.php")) {
      return new Response("", { status: 302, headers: { location: "/", "set-cookie": "SOUKOID=test-session; path=/" } });
    }
    if (href === "https://www.daiichisouko.com/") {
      return new Response("<html><body>home</body></html>", { status: 200 });
    }
    if (href.includes("/products/list.php")) {
      return new Response(SEARCH_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (href.includes("product_id=13450")) {
      return new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (href.includes("/products/detail.php")) {
      return new Response("<html><body>商品は見つかりません</body></html>", { status: 200 });
    }
    throw new Error(`unexpected url: ${href}`);
  };

  const cards = extractSearchCards(SEARCH_HTML);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].id, "13450");
  assert.equal(cards[0].title, "SUPER STAR -OSAMU-");
  assert.equal(cards[0].maker, "KO");
  assert.equal(cards[0].label, "SUPER STAR");
  assert.equal(cards[0].rank, "S");
  assert.equal(cards[1].id, "18244");

  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  assert.equal(supportsUrl("https://www.daiichisouko.com/products/detail.php?product_id=13450"), true);
  assert.equal(supportsUrl("https://www.daiichisouko.com/products/list.php?mode=search&name=KSST020"), false);
  assert.equal(supportsUrl("https://example.com/products/detail.php?product_id=13450"), false);

  const works = await provider.search("KSST020", { limit: 2 });
  assert.equal(works.length, 2);
  assert.equal(works[0].code, "KSST020");
  assert.equal(works[0].source, "daiichisouko");
  assert.equal(works[0].runtime, 140);
  assert.match(works[0].coverUrl, /KSST020_DVD\.jpg/);
  // 列表页图片文件名不是可靠品番，代码必须来自详情页。
  assert.equal(works[1].code, "");
  assert.equal(works[1].title, "シン潮吹き坊主");
  assert.ok(calls.some((url) => url.includes("/products/list.php?mode=search&name=KSST020&class_id=1")));
  assert.ok(calls.some((url) => url.includes("/products/detail.php?product_id=13450")));
  assert.ok(cookies.some((cookie) => /SOUKOID=test-session/.test(cookie)), "后续请求应带年龄确认下发的 cookie");

  const byUrl = await provider.fetchDetail("https://www.daiichisouko.com/products/detail.php?product_id=13450");
  assert.equal(byUrl.code, "KSST020");
  const byId = await provider.fetchDetail({ externalId: "13450" });
  assert.equal(byId.title, "SUPER STAR -OSAMU-");
});
