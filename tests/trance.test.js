import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, extractSearchCards, parseDetail, supportsUrl } from "../src/providers/trance_video.js";
import { listProviderInfo } from "../src/providers/index.js";
import { selectRoutedProviderIds } from "../src/providers/routing.js";
import { parseFilename } from "../src/parser.js";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/trance/", import.meta.url));
const SEARCH_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "search.html"), "utf8");
const DETAIL_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "detail.html"), "utf8");

test("TRANCE VIDEO：来源注册与番号路由", () => {
  const info = listProviderInfo().find((item) => item.id === "trance_video");
  assert.ok(info, "应注册 trance_video 来源");
  assert.equal(info.name, "TRANCE VIDEO");
  assert.equal(info.kind, "official");
  assert.ok(info.hosts.includes("www.trance-video.com"));
  for (const prefix of ["TR", "TM", "TO", "TX", "TP"]) {
    assert.ok(info.codePrefixes.includes(prefix), `codePrefixes 应包含 ${prefix}`);
  }
  const settings = { providers: { trance_video: { enabled: true } } };
  const providerList = listProviderInfo().map((item) => ({ ...item, enabled: item.id === "trance_video" }));
  const routed = selectRoutedProviderIds({
    providers: providerList,
    settings,
    parsed: { code: "TR-11-0032-01", title: "" },
  });
  assert.ok(routed.includes("trance_video"));
  // 社内品番 TR-MG032（前缀 TRMG）也要能路由到 TRANCE VIDEO。
  const aliasRouted = selectRoutedProviderIds({
    providers: providerList,
    settings,
    parsed: { code: "TR-MG032", title: "" },
  });
  assert.ok(aliasRouted.includes("trance_video"));
});

test("TRANCE VIDEO：详情解析番号、别名、时长、厂牌与图集", () => {
  const detail = parseDetail(DETAIL_HTML, "https://www.trance-video.com/product/detail/39824");
  assert.equal(detail.source, "trance_video");
  assert.equal(detail.externalId, "39824");
  assert.equal(detail.code, "TR-11-0032-01");
  assert.deepEqual(detail.codes, ["TR-11-0032-01", "TR-MG032"]);
  assert.equal(detail.title, "【先行配信】マッサージ店で隣の客にバレないようにガン掘りしてみた part32");
  assert.equal(detail.releaseDate, "2022-08-25");
  assert.equal(detail.runtime, 24);
  assert.equal(detail.studio, "TRANCE VIDEO");
  assert.equal(detail.series, "マッサージ店で隣の客にバレないようにガン掘りしてみた");
  assert.deepEqual(detail.actors, [{ name: "翼" }]);
  assert.ok(detail.tags.includes("ユニフォーム"));
  assert.ok(detail.tags.includes("オナニー"));
  assert.ok(detail.tags.includes("盗撮"));
  assert.equal(detail.coverUrl, "https://www.trance-video.com/picture/parent/TR-11-0032-01-01_1.jpg");
  // 图集只取作品自身的 slides，不能把「同じシリーズ」推荐位里的图片算进来。
  assert.equal(detail.sampleImages.length, 2);
  assert.ok(detail.sampleImages.every((url) => url.includes("TR-11-0032-01-")));
  assert.match(detail.plot, /スイミングスクールのシャワールーム/);
  assert.equal(detail.raw.marker, "tr_mg_032");
  assert.equal(detail.raw.aliasCode, "TR-MG032");
  assert.equal(detail.raw.maker, "TRANCE");
  assert.equal(detail.raw.productId, "39824");
  assert.equal(detail.raw.resolution, "1920×1080pixel");
});

test("TRANCE VIDEO：列表解析、搜索 cookie 跟随与详情补全", async () => {
  const calls = [];
  const seenCookies = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    calls.push(href);
    const headers = init.headers || {};
    const cookie = headers.Cookie || headers.cookie || "";
    if (/\/product\/search\?keyword=/.test(href)) {
      return new Response("", {
        status: 302,
        headers: { location: "/product/result", "set-cookie": "TRANCE=session-1; path=/; HttpOnly" },
      });
    }
    if (/\/product\/result/.test(href)) {
      seenCookies.push(cookie);
      if (!/TRANCE=session-1/.test(cookie)) return new Response("<html><body>no results</body></html>", { status: 200 });
      return new Response(SEARCH_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (/\/product\/detail\/39824/.test(href)) {
      return new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (/\/product\/detail\/\d+/.test(href)) {
      return new Response("<html><body>Not Found</body></html>", { status: 200 });
    }
    throw new Error(`unexpected url: ${href}`);
  };

  const cards = extractSearchCards(SEARCH_HTML);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].id, "39824");
  assert.equal(cards[0].code, "TR-11-0032-01");
  assert.equal(cards[0].releaseDate, "2022-08-25");
  assert.equal(cards[1].code, "TR-30-0005-01");

  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  assert.equal(supportsUrl("https://www.trance-video.com/product/detail/39824"), true);
  assert.equal(supportsUrl("https://www.trance-video.com/sr/detail.php?id=39824"), true);
  assert.equal(supportsUrl("https://www.trance-video.com/product/search?keyword=TR-11-0032-01"), false);
  assert.equal(supportsUrl("https://example.com/product/detail/39824"), false);

  const works = await provider.search("TR-11-0032-01", { limit: 2 });
  assert.ok(works.length >= 1);
  const work = works[0];
  assert.equal(work.code, "TR-11-0032-01");
  assert.equal(work.source, "trance_video");
  assert.equal(work.externalId, "39824");
  assert.ok(work.codes.includes("TR-MG032"), "候选应带社内品番别名，便于与其他来源合并");
  assert.equal(work.runtime, 24);
  assert.match(work.coverUrl, /^https:\/\/www\.trance-video\.com\/picture\/parent\//);
  assert.ok(seenCookies.some((cookie) => /TRANCE=session-1/.test(cookie)), "结果页请求应带上搜索下发的会话 cookie");
  assert.ok(calls.some((url) => url.includes("/product/search?keyword=TR-11-0032-01")));
  assert.ok(calls.some((url) => url.includes("/product/detail/39824")));

  const byUrl = await provider.fetchDetail("https://www.trance-video.com/product/detail/39824");
  assert.equal(byUrl.code, "TR-11-0032-01");
  const byId = await provider.fetchDetail({ externalId: "39824" });
  assert.equal(byId.title, work.title);
});

test("TRANCE VIDEO：紧凑写法 TR11003201 会转成站内的 TR-11-0032-01 再检索", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const href = String(url);
    calls.push(href);
    if (/\/product\/search\?keyword=TR-11-0032-01$/.test(href)) {
      return new Response("", { status: 302, headers: { location: "/product/result", "set-cookie": "TRANCE=s1; path=/" } });
    }
    if (/\/product\/result/.test(href)) {
      return new Response(SEARCH_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (/\/product\/detail\/39824/.test(href)) {
      return new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    return new Response("<html><body>Not Found</body></html>", { status: 200 });
  };
  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  const works = await provider.search("TR11003201", { limit: 1 });
  assert.equal(works.length, 1);
  assert.equal(works[0].code, "TR-11-0032-01");
  assert.ok(calls.some((url) => url.includes("keyword=TR-11-0032-01")));
});

test("文件名解析：TRANCE 的多段数字编号不会被截断成 TR-11", () => {
  const parsed = parseFilename("TR-11-0032-01 + TR-MG032 - マッサージ店で隣の客にバレないようにガン掘りしてみた part32.mp4");
  assert.equal(parsed.code, "TR-11-0032-01");
  assert.ok(parsed.title.includes("マッサージ店"));
  assert.equal(parseFilename("【Mix】Tr-Td015.mp4").code, "TR-TD015");
  assert.equal(parseFilename("TP-01-0011-00 マッサージパック vol2.mp4").code, "TP-01-0011-00");
  assert.equal(parseFilename("TR-30-0005-01.mp4").code, "TR-30-0005-01");
  // 普通番号不受影响。
  assert.equal(parseFilename("KUR137.mp4").code, "KUR137");
  assert.equal(parseFilename("TRX12 普通番号.mp4").code, "TRX12");
});
