import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/kotube.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/kotube/${name}`, import.meta.url), "utf8");
const F = {
  top: fixture("top.html"),
  searchDgs: fixture("search_dgs.html"),
  searchSeitai: fixture("search_seitai.html"),
  searchKt: fixture("search_kt95964.html"),
  searchKg532: fixture("search_kg532.html"),
  product96091: fixture("product_96091.html"),
  package28564: fixture("package_28564.html"),
  package26512: fixture("package_26512.html"),
  extraPackage25160: fixture("extra_package_25160.html"),
};

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" };
const AGE_GATE_HTML = "<!doctype html><html><head><title>年齢確認</title></head><body><h1>18歳以上ですか？</h1></body></html>";

function htmlResponse(html, status = 200, extraHeaders = {}) {
  const headers = new Headers(HTML_HEADERS);
  for (const [key, value] of Object.entries(extraHeaders)) headers.append(key, value);
  return new Response(html, { status, headers });
}

function notFoundResponse() {
  return new Response("not found", { status: 404, statusText: "Not Found", headers: new Headers(HTML_HEADERS) });
}

function redirectResponse(location, setCookie = "") {
  const headers = new Headers({ location });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response("", { status: 302, headers });
}

/**
 * 离线站点模拟：/top 下发 KO_TUBE_PC；/search/index 只有在带该 cookie 时才 302 到
 * /search/result/keep:1 并下发会话 cookie；结果页必须带两个 cookie 才返回保存的检索条件。
 * 这样测试才真正覆盖“逐跳保存 cookie 再跟随”的流程。
 */
function createSite(routes = {}) {
  const calls = [];
  const sessions = new Map();
  const stats = { active: 0, maxActive: 0 };
  let sessionSeq = 0;

  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const requestHeaders = init.headers || {};
    const cookie = String(requestHeaders.Cookie || requestHeaders.cookie || "");
    const call = {
      url: String(url),
      pathname: target.pathname,
      method: init.method || "GET",
      cookie,
      headers: requestHeaders,
      redirect: init.redirect,
      startedAt: performance.now(),
      finishedAt: null,
    };
    calls.push(call);
    stats.active += 1;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    try {
      await Promise.resolve();

      if (target.pathname === "/top") {
        const html = routes.topHtml === undefined ? F.top : routes.topHtml;
        if (routes.topHtml !== undefined) return htmlResponse(html); // 模拟被年龄确认页拦截
        return htmlResponse(html, 200, { "set-cookie": "KO_TUBE_PC=1; Path=/; HttpOnly" });
      }

      if (target.pathname === "/search/index") {
        if (!cookie.includes("KO_TUBE_PC=1")) return redirectResponse("/");
        const keyword = target.searchParams.get("kw") || "";
        const page = routes.search && Object.prototype.hasOwnProperty.call(routes.search, keyword) ? routes.search[keyword] : undefined;
        if (page === undefined) return notFoundResponse();
        const sid = `s${(sessionSeq += 1)}`;
        sessions.set(sid, keyword);
        return redirectResponse("/search/result/keep:1", `KO_TUBE_SESSION=${sid}; Path=/; HttpOnly`);
      }

      if (target.pathname === "/search/result/keep:1") {
        if (!cookie.includes("KO_TUBE_PC=1")) return redirectResponse("/");
        const sid = /KO_TUBE_SESSION=([^;]+)/.exec(cookie)?.[1] || "";
        const keyword = sessions.get(sid);
        // 没有保留检索条件的会话时，真实站点只会给通用列表；这里退回入口页。
        if (keyword === undefined) return redirectResponse("/");
        return htmlResponse(routes.search[keyword]);
      }

      const product = /^\/product\/index\/(\d{1,8})$/.exec(target.pathname);
      if (product) {
        const html = routes.products?.[product[1]];
        return typeof html === "string" ? htmlResponse(html) : notFoundResponse();
      }

      const pkg = /^\/package\/index\/(\d{1,8})$/.exec(target.pathname);
      if (pkg) {
        const html = routes.packages?.[pkg[1]];
        return typeof html === "string" ? htmlResponse(html) : notFoundResponse();
      }

      const extraPkg = /^\/extra\/package\/(\d{1,8})$/.exec(target.pathname);
      if (extraPkg) {
        const html = routes.extraPackages?.[extraPkg[1]];
        return typeof html === "string" ? htmlResponse(html) : notFoundResponse();
      }

      const extraProduct = /^\/extra\/product\/(\d{1,8})\/(\d{1,8})$/.exec(target.pathname);
      if (extraProduct) {
        const html = routes.extraProducts?.[`${extraProduct[1]}/${extraProduct[2]}`];
        return typeof html === "string" ? htmlResponse(html) : notFoundResponse();
      }

      return notFoundResponse();
    } finally {
      call.finishedAt = performance.now();
      stats.active -= 1;
    }
  }

  return { fetchImpl, calls, stats };
}

function makeProvider(routes, options = {}) {
  const site = createSite(routes);
  const provider = createProvider({ fetchImpl: site.fetchImpl, delayMs: 0, ...options });
  return { provider, ...site };
}

test("info 与 supportsUrl：KO TUBE 独立来源，仅接受 ko-tube.com 两个主机", () => {
  assert.equal(info.id, "kotube");
  assert.equal(info.name, "KO TUBE");
  assert.equal(info.homepage, "https://www.ko-tube.com/");
  assert.equal(info.kind, "official");
  assert.equal(info.mode, "按需查询");
  assert.deepEqual([...info.hosts], ["www.ko-tube.com", "ko-tube.com"]);
  assert.deepEqual([...info.codePrefixes], ["KT"], "KO TUBE 单品在 GVDB 记为 KT-<单品ID>，不复用 KO VIDEO 的 K* 前缀");
  assert.ok(info.titleKeywords.includes("KO TUBE"));
  assert.ok(info.titleKeywords.includes("TUBEオリジナル"));
  assert.ok(info.description.length > 0);

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");

  for (const url of [
    "https://www.ko-tube.com/product/index/96091",
    "http://www.ko-tube.com/package/index/28564",
    "https://ko-tube.com/top",
    "https://KO-TUBE.COM/product/index/96091",
    "http://www.ko-tube.com:8080/",
    new URL("https://www.ko-tube.com/product/index/96091"),
  ]) {
    assert.equal(supportsUrl(url), true, `应接受 ${String(url)}`);
  }
  for (const url of [
    "https://sub.ko-tube.com/product/index/96091",
    "https://www.ko-tube.com.evil.example/product/index/96091",
    "https://evilko-tube.com/",
    "https://www.ko-tube.com@evil.example/",
    "https://user:pass@www.ko-tube.com/product/index/96091",
    "ftp://www.ko-tube.com/product/index/96091",
    "javascript:alert(1)",
    "/product/index/96091",
    "www.ko-tube.com/product/index/96091",
    "",
    null,
    undefined,
    123,
  ]) {
    assert.equal(supportsUrl(url), false, `应拒绝 ${String(url)}`);
  }
});

test("normalizeCode：KT 品番归一大写，KO VIDEO 套餐品番保留但不加 KT 前缀", () => {
  assert.equal(normalizeCode("KT-96091"), "KT-96091");
  assert.equal(normalizeCode("kt96091"), "KT-96091");
  assert.equal(normalizeCode("kt_96091_dvd"), "KT-96091");
  assert.equal(normalizeCode("KT-87617"), "KT-87617");
  assert.equal(normalizeCode("kg532_dvd"), "KG532");
  assert.equal(normalizeCode("KKE0051_DVD"), "KKE0051");
  assert.equal(normalizeCode("96091"), "96091");
  assert.equal(normalizeCode(""), "");
});

test("fetchDetail 单品 96091：解析标题/简介/时长/厂牌/演员/标签/剧照与 KO VIDEO 链接", async () => {
  const mock = makeProvider(
    { products: { 96091: F.product96091 } },
    { userAgent: "GVScraper-Test/1.0" },
  );
  const work = await mock.provider.fetchDetail("https://www.ko-tube.com/product/index/96091");

  // 先 /top 取 cookie，再带 cookie 取详情；全程串行。
  assert.deepEqual(
    mock.calls.map((call) => call.pathname),
    ["/top", "/product/index/96091"],
  );
  assert.equal(mock.calls[0].cookie, "", "首次访问 /top 时不带 cookie");
  assert.match(mock.calls[1].cookie, /KO_TUBE_PC=1/, "详情请求必须携带 /top 下发的 cookie");
  assert.equal(mock.calls[1].headers["User-Agent"], "GVScraper-Test/1.0");
  assert.equal(mock.calls[1].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(mock.calls[1].redirect, "manual", "手动跟随以便逐跳保存 Set-Cookie");
  assert.equal(mock.stats.maxActive, 1);

  assert.equal(work.source, "kotube");
  assert.equal(work.externalId, "KT-96091");
  assert.equal(work.code, "KT-96091");
  assert.equal(work.sourceUrl, "https://www.ko-tube.com/product/index/96091");
  assert.equal(
    work.title,
    "「先生の事見てたらムラムラしちゃって…」 【パッケージ新作、1ヶ月間限定単品販売対象作】",
  );
  assert.equal(
    work.plot,
    [
      "外国人教師が放課後に呼び出され受けた相談。",
      "「先生の事見てたらムラムラしちゃって…」",
      "まさかの甘い誘惑!?「家に来てくれるの待ってますね。」",
      "若い子の性欲は半端ない!?部屋に入るなりエロモードはスイッチオン!",
      "先生の大きなチンポで掘られて欲求は満たされたかな!?",
    ].join("\n"),
  );
  assert.doesNotMatch(work.plot, /<br|&nbsp;|<\/?[a-z]/i);
  assert.equal(work.releaseDate, "2026-12-26");
  assert.equal(work.runtime, 31, "新プレイヤー表的 31分35秒 → 31 分钟；不能误取注释里的旧表 12時間");
  assert.equal(work.studio, "KO COMPANY");
  assert.equal(work.label, "LINE");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://www.ko-tube.com/picture/parent/01-15-0040-04-01_3.jpg");
  assert.equal(work.fanartUrl, "https://www.ko-tube.com/picture/parent/01-15-0040-04-02_3.jpg");
  assert.equal(work.sampleImages.length, 19);
  assert.equal(work.sampleImages[0], work.fanartUrl);
  assert.equal(work.sampleImages.at(-1), "https://www.ko-tube.com/picture/parent/01-15-0040-04-20_3.jpg");
  assert.equal(new Set(work.sampleImages).size, 19);
  assert.ok(!work.sampleImages.includes(work.coverUrl));
  assert.deepEqual(work.actors, [{ name: "天城月兎" }, { name: "Kenji" }]);
  assert.deepEqual(work.tags, ["アナルSEX", "ストーリー", "標準・ムッチリ"]);

  assert.equal(work.raw.itemType, "product");
  assert.equal(work.raw.itemId, "96091");
  assert.equal(work.raw.workNumber, "01-15-0040-04");
  assert.equal(work.raw.dvdCode, "KLIN040_DVD");
  assert.equal(work.raw.koVideoCode, "KLIN040");
  assert.equal(work.raw.dvdRelease, "2026-11");
  assert.equal(work.raw.pageDate, "2026-12-26");
  assert.deepEqual(work.raw.price, { gold: "3,530", regular: "3,630" });
  assert.equal(work.raw.packageId, "28529");
  assert.equal(work.raw.packageTitle, "【LINE】 イケメン発情モード3");
  assert.deepEqual(work.raw.playTags, ["アナルSEX", "ストーリー"]);
  assert.deepEqual(work.raw.modelTypes, ["標準・ムッチリ"]);
});

test("fetchDetail 套餐 28564（DGS）：品番来自 ko-video 链接，收录单品进 raw，无演员不编造", async () => {
  const mock = makeProvider({ packages: { 28564: F.package28564 } });
  const work = await mock.provider.fetchDetail("https://www.ko-tube.com/package/index/28564");

  assert.deepEqual(
    mock.calls.map((call) => call.pathname),
    ["/top", "/package/index/28564"],
  );
  assert.equal(work.source, "kotube");
  assert.equal(work.externalId, "package:28564");
  assert.equal(work.code, "KG532", "套餐品番取自 ko-video.com product_code=KG532_DVD");
  assert.equal(work.title, "【KO】 DGS -男子学園スポーツ特待生-");
  assert.ok(work.plot.startsWith("【新作クーポン封入】 業界在籍ボーイNO.1の出張ホスト"));
  assert.ok(work.plot.includes("\n全5パート180分収録!!"));
  assert.ok(!work.plot.includes("サンプル動画を見るにはログインが必要です"), "登录提示在 sample_box 内，不能混进简介");
  assert.doesNotMatch(work.plot, /<br|&nbsp;|<\/?[a-z]/i);
  assert.equal(work.releaseDate, "2026-12-25");
  assert.equal(work.runtime, null, "套餐页没有时长字段");
  assert.equal(work.studio, "KO COMPANY");
  assert.equal(work.label, "KO COMPANY");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://www.ko-tube.com/picture/parent/01-99-0532_C.jpg");
  assert.deepEqual(work.sampleImages, [
    "https://www.ko-tube.com/picture/parent/01-99-0532-01-01_3.jpg",
    "https://www.ko-tube.com/picture/parent/01-99-0532-02-01_3.jpg",
    "https://www.ko-tube.com/picture/parent/01-99-0532-03-01_3.jpg",
    "https://www.ko-tube.com/picture/parent/01-99-0532-04-01_3.jpg",
    "https://www.ko-tube.com/picture/parent/01-99-0532-05-01_3.jpg",
  ]);
  assert.equal(work.fanartUrl, work.sampleImages[0]);
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, []);

  assert.equal(work.raw.itemType, "package");
  assert.equal(work.raw.itemId, "28564");
  assert.equal(work.raw.dvdCode, "KG532_DVD");
  assert.equal(work.raw.koVideoCode, "KG532");
  assert.equal(work.raw.dvdRelease, "2027-01");
  assert.equal(work.raw.pageDate, "2026-12-25");
  assert.deepEqual(work.raw.price, { gold: "7,475", regular: "8,050" });
  assert.equal(work.raw.scenes.length, 5);
  assert.deepEqual(work.raw.scenes[0], {
    productId: "96459",
    title: "しんご158㎝63㎏21歳",
    summary: work.raw.scenes[0].summary,
    image: "https://www.ko-tube.com/picture/parent/01-99-0532-01-01_3.jpg",
    sourceUrl: "https://www.ko-tube.com/product/index/96459",
  });
  assert.ok(work.raw.scenes[0].summary.startsWith("しんご158㎝63㎏21歳\nスポーツ歴:柔道、ラグビー"));
  assert.equal(work.raw.scenes.at(-1).productId, "96463");
  assert.equal(work.raw.scenes.at(-1).title, "しぐま165㎝68㎏22歳");
});

test("fetchDetail 套餐 26512：旧套餐的品番从 http://ko-video.com 链接提取，日期与厂牌可解析", async () => {
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: createSite({ packages: { 26512: F.package26512 } }).fetchImpl,
  });
  const work = await provider.fetchDetail("package:26512");

  assert.equal(work.externalId, "package:26512");
  assert.equal(work.code, "KKE0051");
  assert.equal(work.title, "【Boys Crush】 学園ビッチ部♂");
  assert.equal(work.releaseDate, "2018-03-03");
  assert.equal(work.studio, "KO EAST");
  assert.equal(work.label, "Boys Crash");
  assert.equal(work.coverUrl, "https://www.ko-tube.com/picture/parent/81-04-0001_C.jpg");
  assert.equal(work.sampleImages.length, 4);
  assert.equal(work.raw.koVideoCode, "KKE0051");
  assert.equal(work.raw.dvdRelease, "2018-03");
  assert.equal(work.raw.scenes.length, 4);
  assert.equal(work.raw.scenes[0].productId, "79707");
  assert.equal(work.raw.scenes[0].title, "ビッチ部が居るという保健室、そこにいたのはケツ穴を開いて待っているビッチ!");
  assert.ok(work.plot.startsWith("新レーベル【Boys Crash】創刊号!!"));
});

test("search 标题关键词 DGS：/top cookie → /search/index 302 → 结果页保留条件 → 套餐详情", async () => {
  const mock = makeProvider(
    { search: { DGS: F.searchDgs }, packages: { 28564: F.package28564 } },
    { userAgent: "GVScraper-Test/1.0" },
  );
  const works = await mock.provider.search("DGS", { limit: 8 });

  assert.deepEqual(
    mock.calls.map((call) => `${call.pathname}${new URL(call.url).search}`),
    ["/top", "/search/index?kw=DGS&sk=0", "/search/result/keep:1", "/package/index/28564"],
  );
  assert.equal(mock.calls[0].cookie, "");
  assert.match(mock.calls[1].cookie, /KO_TUBE_PC=1/);
  assert.match(mock.calls[2].cookie, /KO_TUBE_PC=1/, "结果页需要 /top cookie");
  assert.match(mock.calls[2].cookie, /KO_TUBE_SESSION=s\d+/, "必须保存 /search/index 302 下发的会话 cookie");
  assert.match(mock.calls[3].cookie, /KO_TUBE_PC=1/);
  assert.equal(mock.calls[1].redirect, "manual");
  assert.equal(mock.stats.maxActive, 1, "搜索、跟随重定向与详情串行");

  assert.equal(works.length, 1);
  const work = works[0];
  assert.equal(work.source, "kotube");
  assert.equal(work.externalId, "package:28564");
  assert.equal(work.code, "KG532");
  assert.equal(work.title, "【KO】 DGS -男子学園スポーツ特待生-");
  assert.equal(work.coverUrl, "https://www.ko-tube.com/picture/parent/01-99-0532_C.jpg");
  assert.equal(work.releaseDate, "2026-12-25");
  assert.equal(work.runtime, null);
  assert.equal(work.raw.detailError, undefined, "详情成功时不应写 detailError");

  // 搜索时已经取过套餐详情：记住 KG532 → package:28564，后续按 KO VIDEO 品番复用缓存。
  const callsBefore = mock.calls.length;
  const byCode = await mock.provider.fetchDetail("KG532");
  assert.equal(byCode.externalId, "package:28564");
  assert.equal(byCode.code, "KG532");
  assert.equal(mock.calls.length, callsBefore, "已有详情与品番映射时不应再请求");
});

test("search 标题关键词 整体師：保持站点顺序，limit 只补全前 N 条，单品/套餐混排", async () => {
  const mock = makeProvider({
    search: { 整体師: F.searchSeitai },
    products: { 96090: F.product96091, 96124: F.product96091 },
    packages: { 28529: F.package28564 },
  });
  const works = await mock.provider.search("整体師", { limit: 3 });

  assert.deepEqual(
    mock.calls.map((call) => call.pathname),
    [
      "/top",
      "/search/index",
      "/search/result/keep:1",
      "/product/index/96090",
      "/product/index/96124",
      "/package/index/28529",
    ],
  );
  const indexUrl = new URL(mock.calls[1].url);
  assert.equal(indexUrl.searchParams.get("kw"), "整体師");
  assert.equal(indexUrl.searchParams.get("sk"), "0");
  assert.equal(indexUrl.search, `?kw=${encodeURIComponent("整体師")}&sk=0`);

  assert.equal(works.length, 3);
  assert.deepEqual(
    works.map((work) => work.externalId),
    ["KT-96090", "KT-96124", "package:28529"],
    "结果页顺序是 96090、96124、套餐 28529，不能被本地重排",
  );
  assert.deepEqual(
    works.map((work) => work.code),
    ["KT-96090", "KT-96124", "KG532"],
  );
  // 前两条的详情由同一个 96091 快照提供，说明取的是详情页而不是结果卡片。
  assert.equal(works[0].title, "「先生の事見てたらムラムラしちゃって…」 【パッケージ新作、1ヶ月間限定単品販売対象作】");
  assert.equal(works[0].runtime, 31);
  assert.equal(works[0].actors.length, 2);
  // 套餐由 28564 快照提供。
  assert.equal(works[2].title, "【KO】 DGS -男子学園スポーツ特待生-");
  assert.equal(works[2].actors.length, 0);
  for (const work of works) {
    assert.match(work.coverUrl, /^https:\/\/www\.ko-tube\.com\/picture\//);
  }
});

test("search 关键词 0 件（KG532 / KT-95964）：返回 [] 且不伪造裸番号检索", async () => {
  const mock = makeProvider({ search: { KG532: F.searchKg532, "KT-95964": F.searchKt } });
  const kg = await mock.provider.search("KG532", { limit: 8 });
  assert.deepEqual(kg, []);
  assert.deepEqual(
    mock.calls.map((call) => call.pathname),
    ["/top", "/search/index", "/search/result/keep:1"],
    "0 件结果页只应发生 /top + 搜索跳转，不再请求详情",
  );
  assert.equal(new URL(mock.calls[1].url).searchParams.get("kw"), "KG532");

  // KT-95964 是品番：走单品详情直取，不进入站内关键词搜索（站点按标题检索对它也是 0 件）。
  const callsBefore = mock.calls.length;
  const kt = await mock.provider.search("KT-95964", { limit: 8 });
  assert.deepEqual(kt, [], "站内没有该品番的搜索结果；直取详情 404 后应返回 []");
  assert.deepEqual(
    mock.calls.slice(callsBefore).map((call) => call.pathname),
    ["/product/index/95964"],
  );
});

test("search KT 品番 / 纯数字 ID 直取单品详情，不调用站内搜索；结果可由缓存复用", async () => {
  const mock = makeProvider({ products: { 95964: F.product96091, 96091: F.product96091 } });

  const kt = await mock.provider.search("KT-95964", { limit: 8 });
  assert.equal(kt.length, 1);
  assert.equal(kt[0].externalId, "KT-95964");
  assert.equal(kt[0].code, "KT-95964");
  assert.deepEqual(
    mock.calls.map((call) => call.pathname),
    ["/top", "/product/index/95964"],
    "KT 品番不应先打 /search/index",
  );
  assert.match(mock.calls[1].cookie, /KO_TUBE_PC=1/);

  const compact = await mock.provider.search("KT95964", { limit: 8 });
  assert.equal(compact[0].externalId, "KT-95964");
  assert.equal(mock.calls.length, 2, "同一单品的第二次查询命中详情缓存");

  const numeric = await mock.provider.search("96091", { limit: 8 });
  assert.equal(numeric[0].externalId, "KT-96091");
  assert.equal(numeric[0].title, "「先生の事見てたらムラムラしちゃって…」 【パッケージ新作、1ヶ月間限定単品販売対象作】");
  assert.deepEqual(mock.calls.map((call) => call.pathname), ["/top", "/product/index/95964", "/product/index/96091"]);
});

test("search 纯数字单品不存在时退回关键词搜索；KT 不存在时返回 []", async () => {
  const fallback = makeProvider({
    search: { 2026: F.searchDgs },
    packages: { 28564: F.package28564 },
  });
  const works = await fallback.provider.search("2026", { limit: 8 });
  assert.equal(works.length, 1);
  assert.equal(works[0].externalId, "package:28564");
  assert.deepEqual(fallback.calls.map((call) => call.pathname), [
    "/top",
    "/product/index/2026",
    "/search/index",
    "/search/result/keep:1",
    "/package/index/28564",
  ]);

  const ktMissing = makeProvider({ search: { "KT-99999": F.searchKt } });
  assert.deepEqual(await ktMissing.provider.search("KT-99999", { limit: 8 }), []);
  assert.deepEqual(ktMissing.calls.map((call) => call.pathname), ["/top", "/product/index/99999"]);
});

test("fetchDetail 接受 KT 品番、站内路径、index2 别名、package:<id>、URL 与对象引用", async () => {
  const mock = makeProvider({
    products: { 96091: F.product96091 },
    packages: { 28564: F.package28564 },
  });
  const refs = [
    "KT-96091",
    "kt96091",
    "/product/index/96091",
    "/product/index2/96091/",
    "https://www.ko-tube.com/product/index/96091",
    "https://ko-tube.com/product/index/96091?utm_source=test",
    { sourceUrl: "https://www.ko-tube.com/product/index/96091" },
    { externalId: "KT-96091" },
  ];
  for (const ref of refs) {
    const work = await mock.provider.fetchDetail(ref);
    assert.equal(work.externalId, "KT-96091", `引用 ${JSON.stringify(ref)}`);
    assert.equal(work.code, "KT-96091");
  }
  const packageRefs = [
    "package:28564",
    "pkg28564",
    "/package/index/28564",
    "https://www.ko-tube.com/package/index/28564",
    "http://ko-tube.com/package/index/28564/",
  ];
  for (const ref of packageRefs) {
    const work = await mock.provider.fetchDetail(ref);
    assert.equal(work.externalId, "package:28564", `引用 ${JSON.stringify(ref)}`);
    assert.equal(work.code, "KG532");
  }
  // 未见过该套餐品番时不能凭空定位；取过 28564 详情后才记住 KG532 → package:28564。
  const fresh = makeProvider({ packages: { 28564: F.package28564 } });
  await assert.rejects(fresh.provider.fetchDetail("KG532"), /无效的 KO TUBE 作品引用/);
  assert.equal(fresh.calls.length, 0, "无效引用在发起请求前就被拒绝");
  const pkg = await fresh.provider.fetchDetail("package:28564");
  assert.equal(pkg.code, "KG532");
  const byCode = await fresh.provider.fetchDetail("KG532");
  assert.equal(byCode.externalId, "package:28564");
});

test("fetchDetail 拒绝空值、站外域名、非作品页与非法品番，且不发起请求", async () => {
  const mock = makeProvider({ products: { 96091: F.product96091 } });
  const badRefs = [
    "",
    "   ",
    null,
    undefined,
    123,
    true,
    "KRA081",
    "KG532",
    "KT-",
    "KT-123456789",
    "96091/2",
    "../96091",
    "package:",
    "package:abc",
    "https://evil.example/product/index/96091",
    "https://sub.ko-tube.com/product/index/96091",
    "https://www.ko-tube.com@evil.example/product/index/96091",
    "ftp://www.ko-tube.com/product/index/96091",
    "https://www.ko-tube.com/",
    "https://www.ko-tube.com/search/index?kw=DGS&sk=0",
    "https://www.ko-tube.com/search/result/keep:1",
    "https://www.ko-tube.com/product/index/",
    "https://www.ko-tube.com/product/index/123456789",
  ];
  for (const ref of badRefs) {
    await assert.rejects(mock.provider.fetchDetail(ref), Error, `应拒绝 ${String(ref)}`);
  }
  assert.equal(mock.calls.length, 0, "非法引用不应触发 /top 或详情请求");
});

test("HTTP 404 与 200 错误页给出清晰错误，且不污染缓存；失败后仍可重试", async () => {
  const missing = makeProvider({ products: {} });
  await assert.rejects(missing.provider.fetchDetail("KT-99999"), (error) => {
    assert.match(error.message, /未找到作品：KT-99999/);
    assert.equal(error.code, "KOTUBE_NOT_FOUND");
    return true;
  });
  await assert.rejects(missing.provider.fetchDetail("KT-99999"), /未找到作品：KT-99999/);
  assert.deepEqual(missing.calls.map((call) => call.pathname), [
    "/top",
    "/product/index/99999",
    "/product/index/99999",
  ]);

  const errorPage = makeProvider({ products: { 123: "<html><body><h2>エラー</h2></body></html>" } });
  await assert.rejects(errorPage.provider.fetchDetail("KT-123"), (error) => {
    assert.match(error.message, /无法识别/);
    assert.equal(error.code, "KOTUBE_PARSE");
    return true;
  });

  // /top 返回 503 时带 status 抛给调用方。
  const broken = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      if (new URL(String(url)).pathname === "/top") {
        return htmlResponse(F.top, 503, { "set-cookie": "KO_TUBE_PC=1; Path=/" });
      }
      return htmlResponse(F.product96091);
    },
  });
  await assert.rejects(broken.fetchDetail("KT-96091"), (error) => {
    assert.match(error.message, /HTTP 503/);
    assert.equal(error.status, 503);
    return true;
  });
});

test("年龄确认页 / 非结果页会被识别为失败，不绕过确认表单", async () => {
  const gated = makeProvider({ topHtml: AGE_GATE_HTML, search: { DGS: F.searchDgs } });
  await assert.rejects(gated.provider.search("DGS", { limit: 8 }), /会话初始化失败/);
  assert.deepEqual(gated.calls.map((call) => call.pathname), ["/top"], "拿不到 /top 目录页时不应继续搜索");
  await assert.rejects(gated.provider.fetchDetail("KT-96091"), /会话初始化失败/);
  assert.deepEqual(
    gated.calls.map((call) => call.pathname),
    ["/top", "/top"],
    "失败后不缓存会话成功状态；下一次操作仍只重试 /top",
  );

  // /top 正常但 cookie 吸收失败时，/search/index 没带 cookie → 站点点回入口页。
  const site = createSite({ search: { DGS: F.searchDgs } });
  const rawFetch = site.fetchImpl;
  const noCookieFetch = async (url, init) => {
    const response = await rawFetch(url, init);
    if (new URL(String(url)).pathname === "/top") {
      const headers = new Headers(response.headers);
      headers.delete("set-cookie");
      return new Response(await response.text(), { status: response.status, headers });
    }
    return response;
  };
  const broken = createProvider({ delayMs: 0, fetchImpl: noCookieFetch });
  await assert.rejects(broken.search("DGS", { limit: 8 }), /KO TUBE 请求失败/);
});

test("重定向到站外域名会被拒绝，不携带 KO TUBE cookie 泄漏", async () => {
  const site = createSite({});
  const evilRedirectFetch = async (url, init) => {
    if (new URL(String(url)).pathname === "/top") {
      return redirectResponse("https://evil.example/steal", "KO_TUBE_PC=1; Path=/");
    }
    return site.fetchImpl(url, init);
  };
  const provider = createProvider({ delayMs: 0, fetchImpl: evilRedirectFetch });
  await assert.rejects(provider.fetchDetail("KT-96091"), /重定向到站外地址/);
  assert.equal(site.calls.length, 0, "不应向站外地址发起请求");
});

test("可注入 cache：搜索结果、详情与品番映射共享缓存，返回对象互相隔离", async () => {
  const cache = new Map();
  const mock = makeProvider({ search: { DGS: F.searchDgs }, packages: { 28564: F.package28564 } }, { cache });

  const first = await mock.provider.search("DGS", { limit: 1 });
  assert.equal(first.length, 1);
  assert.equal(mock.calls.length, 4, "/top + index + result + 套餐详情");
  const cacheKeys = [...cache.keys()].sort();
  assert.deepEqual(cacheKeys, [
    "kotube:https://www.ko-tube.com:detail:package:28564",
    "kotube:https://www.ko-tube.com:packageCode:KG532",
    "kotube:https://www.ko-tube.com:search:DGS",
  ]);

  const second = await mock.provider.search("DGS", { limit: 1 });
  assert.deepEqual(second, first);
  assert.notEqual(second[0], first[0], "每次返回副本，调用方修改不会污染缓存");
  assert.equal(mock.calls.length, 4, "相同查询与 limit 命中缓存");

  first[0].tags.push("MUTATED");
  first[0].actors.push({ name: "MUTATED" });
  first[0].sampleImages.push("https://example.invalid/x.jpg");
  first[0].raw.scenes[0].title = "MUTATED";
  first[0].raw.scenes.push({ productId: "MUTATED" });
  const third = await mock.provider.search("DGS", { limit: 1 });
  assert.deepEqual(third, second);
  const direct = await mock.provider.fetchDetail("package:28564");
  assert.deepEqual(direct, second[0]);
  assert.equal(mock.calls.length, 4, "显式详情也命中同一缓存");
});

test("limit 处理：0 / 负数 / NaN 直接返回 [] 且不发起请求；默认 8；上限 60", async () => {
  const site = createSite({ search: { DGS: F.searchDgs }, packages: { 28564: F.package28564 } });
  const provider = createProvider({ delayMs: 0, fetchImpl: site.fetchImpl });
  for (const limit of [0, -1, Number.NaN]) {
    assert.deepEqual(await provider.search("DGS", { limit }), []);
  }
  assert.equal(site.calls.length, 0, "无效 limit 不应发起任何请求");

  // 不传 limit 时默认 8；只有 1 个结果时返回 1 条。
  const works = await provider.search("DGS");
  assert.equal(works.length, 1);

  // 结果页实测“68件中1～60件表示”，第一页 60 张卡片里有 2 张是 /extra/package/<id>
  // 特典页（不是公开的 /package/index 作品页，适配器不解析），所以可解析的是 58 条。
  // 这里不准备这 58 个详情（统一 404），验证上限与结果页线索保留。
  const bigSite = createSite({ search: { 整体師: F.searchSeitai } });
  const bigProvider = createProvider({ delayMs: 0, fetchImpl: bigSite.fetchImpl });
  const big = await bigProvider.search("整体師", { limit: 100 });
  assert.equal(big.length, 58);
  const detailCalls = bigSite.calls.filter((call) => call.pathname.startsWith("/product/index/") || call.pathname.startsWith("/package/index/"));
  assert.equal(detailCalls.length, 58);
  assert.equal(detailCalls[detailCalls.length - 1].pathname, "/product/index/56573");
  assert.ok(big.every((work) => typeof work.raw.detailError === "string"), "详情 404 时保留结果页线索");
});

test("同一 provider 实例串行请求，相邻请求间隔不小于 delayMs", async () => {
  const delayMs = 40;
  const mock = makeProvider(
    { products: { 96091: F.product96091 }, packages: { 28564: F.package28564 } },
    { delayMs },
  );
  const started = performance.now();
  const works = await Promise.all([
    mock.provider.fetchDetail("KT-96091"),
    mock.provider.fetchDetail("package:28564"),
  ]);
  const elapsed = performance.now() - started;

  assert.deepEqual(works.map((work) => work.externalId), ["KT-96091", "package:28564"]);
  assert.deepEqual(mock.calls.map((call) => call.pathname), ["/top", "/product/index/96091", "/package/index/28564"]);
  assert.equal(mock.stats.maxActive, 1, "不应并发抓取");
  for (let index = 1; index < mock.calls.length; index += 1) {
    const gap = mock.calls[index].startedAt - mock.calls[index - 1].finishedAt;
    assert.ok(gap >= delayMs - 10, `请求 ${index} 与上一请求间隔 ${gap.toFixed(1)}ms，应至少约 ${delayMs}ms`);
  }
  assert.ok(elapsed >= 2 * (delayMs - 10), `三次请求总耗时 ${elapsed.toFixed(1)}ms，应包含两次限速等待`);
});

test("fetchDetail 特典套餐 /extra/package/25160：解析标题、封面、番号与收录作品", async () => {
  const mock = makeProvider({ extraPackages: { 25160: F.extraPackage25160 } });
  const work = await mock.provider.fetchDetail("https://www.ko-tube.com/extra/package/25160");

  assert.equal(work.externalId, "extra_package:25160");
  assert.equal(work.code, "SEC056");
  assert.equal(work.title, "【Secret Film】 Secret File 056 美尻犯EX V優作編");
  assert.equal(work.coverUrl, "https://www.ko-tube.com/picture/parent/01-02-9056_C.jpg");
  assert.equal(work.releaseDate, "2017-05-30");
  assert.equal(work.studio, "KO COMPANY");
  assert.equal(work.label, "Secret Film");
  assert.match(work.plot, /人気モデル・優作/);
  assert.equal(work.raw.itemType, "extraPackage");
  assert.equal(work.raw.itemId, "25160");
  assert.equal(work.raw.koVideoCode, "SEC056");
  assert.equal(work.raw.scenes.length, 1);
  assert.equal(work.raw.scenes[0].productId, "71466");
  assert.equal(work.raw.scenes[0].sourceUrl, "https://www.ko-tube.com/extra/product/25160/71466");
  assert.ok(work.sampleImages.includes("https://www.ko-tube.com/picture/parent/01-02-9056-01-01_3.jpg"));
});

test("构造参数校验：delayMs / timeoutMs / fetchImpl / baseUrl", () => {
  assert.throws(() => createProvider({ delayMs: -1 }), /delayMs 必须是非负数字/);
  assert.throws(() => createProvider({ delayMs: Number.NaN }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0 }), /timeoutMs 必须是正数/);
  assert.throws(() => createProvider({ timeoutMs: -5 }), RangeError);
  assert.throws(() => createProvider({ fetchImpl: null }), /需要可用的 fetchImpl/);
  assert.throws(() => createProvider({ fetchImpl: "fetch" }), TypeError);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /baseUrl 不是有效 URL/);
  assert.throws(() => createProvider({ baseUrl: "ftp://www.ko-tube.com" }), /仅支持 http\/https/);
  // 合法自定义 baseUrl（同一主机的 http 端口）可用，重定向仍限制在该主机。
  const custom = createProvider({ baseUrl: "http://www.ko-tube.com:8080/", delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(custom.info, info);
});
