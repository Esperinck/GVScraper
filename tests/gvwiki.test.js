import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, info, GwWikiError } from "../src/providers/gvwiki.js";
import { TtlMap } from "../src/cache.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures", "gvwiki");
const BASE = "https://www.gvwiki.com";
const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const fixtureToken = /name="csrfmiddlewaretoken"\s+value="([^"]+)"/.exec(fixture("search_get.html"))[1];

function htmlResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
}

function getHeader(call, name) {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(call.headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return "";
}

// 离线模拟站：GET /search 发 cookie，POST 302，结果页与详情页均来自真实保存的 HTML。
function makeSite({ detailById = {}, searchPost = "search_post_KG532.html" } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    assert.equal(u.origin, BASE, `测试不应访问站外地址：${url}`);
    const method = (init.method || "GET").toUpperCase();
    const call = {
      url: String(url),
      pathname: u.pathname,
      search: u.search,
      method,
      headers: { ...(init.headers || {}) },
      body: init.body,
      start: performance.now(),
      end: 0,
    };
    calls.push(call);
    try {
      if (u.pathname === "/search" && method === "GET" && !u.search) {
        const headers = new Headers({ "content-type": "text/html; charset=utf-8" });
        headers.append("set-cookie", "csrftoken=test-csrf-cookie; Path=/; SameSite=Lax");
        headers.append("set-cookie", "gdaydid=test-visitor-id; Path=/; HttpOnly");
        return new Response(fixture("search_get.html"), { status: 200, headers });
      }
      if (u.pathname === "/search" && method === "POST") {
        const headers = new Headers({ location: "/search?q=KG532&r=vm" });
        headers.append("set-cookie", "gsscher=test-session; Path=/; HttpOnly");
        return new Response(null, { status: 302, headers });
      }
      if (u.pathname === "/search" && method === "GET") return htmlResponse(fixture(searchPost));
      const m = /^\/video\/([^/]+)\/?$/.exec(u.pathname);
      if (m && method === "GET") {
        const id = decodeURIComponent(m[1]);
        let spec = detailById[id];
        if (typeof spec === "function") spec = await spec(id, call);
        if (spec === undefined) return htmlResponse("Not found", { status: 404 });
        if (spec instanceof Response) return spec;
        if (typeof spec === "string") return htmlResponse(spec);
        if (spec.network) throw spec.network;
        if (spec.status && spec.status !== 200) return htmlResponse(spec.body ?? "Error", { status: spec.status });
        return htmlResponse(spec.html ?? fixture(spec.fixture));
      }
      return htmlResponse("Not found", { status: 404 });
    } finally {
      call.end = performance.now();
    }
  };
  return { calls, detailById, fetchImpl, provider: createProvider({ fetchImpl, delayMs: 0 }) };
}

test("info 元数据与 supportsUrl 只接受 GV WiKi 域名", () => {
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async () => {
      throw new Error("不应发请求");
    },
  });
  assert.equal(info.id, "gvwiki");
  assert.equal(info.name, "GV WiKi");
  assert.equal(info.homepage, "https://www.gvwiki.com/");
  assert.equal(info.mode, "按需查询");
  assert.deepEqual(info.hosts, ["www.gvwiki.com", "gvwiki.com"]);
  assert.equal(provider.info, info);
  assert.equal(provider.info.id, "gvwiki");

  for (const url of [
    "https://www.gvwiki.com/",
    "https://www.gvwiki.com/video/WwrKevV",
    "http://gvwiki.com/video/WwrKevV?from=test",
    "https://WWW.GVWIKI.COM/video/abc",
  ]) {
    assert.equal(provider.supportsUrl(url), true, url);
  }
  for (const url of [
    "",
    null,
    "not a url",
    "https://www.gvwiki.com.evil.example/video/WwrKevV",
    "https://evilgvwiki.com/video/WwrKevV",
    "https://gvwiki.com.cn/video/WwrKevV",
    "https://www.gvwiki.com@evil.example/video/WwrKevV",
    "https://example.com/?next=https://www.gvwiki.com/video/WwrKevV",
    "ftp://www.gvwiki.com/video/WwrKevV",
    "javascript:alert(1)",
  ]) {
    assert.equal(provider.supportsUrl(url), false, String(url));
  }
});

test("search：GET 取 cookie/CSRF → POST 表单 → 手动 302 → 抓取并归一化详情，按编号过滤补齐推荐", async () => {
  const site = makeSite({ detailById: { WwrKevV: { fixture: "detail_KG532.html" } } });
  const { provider, calls } = site;
  const results = await provider.search("KG532");

  assert.equal(results.length, 1, "KG532 只应返回编号命中的作品，不返回站点补齐的推荐卡片");
  const work = results[0];
  assert.deepEqual(
    { source: work.source, externalId: work.externalId, sourceUrl: work.sourceUrl, code: work.code, title: work.title },
    {
      source: "gvwiki",
      externalId: "WwrKevV",
      sourceUrl: "https://www.gvwiki.com/video/WwrKevV",
      code: "KG532",
      title: "DGS -男子学園スポーツ特待生-",
    },
  );
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.releaseDate, "2027-01-08");
  assert.equal(work.runtime, null);
  assert.equal(work.studio, "KO-VIDEO");
  assert.equal(work.label, "");
  assert.equal(work.series, "その他");
  assert.equal(work.director, "");
  assert.equal(work.rating, 4.5);
  assert.equal(work.coverUrl, "https://www.gvwiki.com/media/vimg/2026/12/26/m/mw60j.webp");
  assert.equal(work.fanartUrl, "https://www.gvwiki.com/media/vimg/2026/12/26/p/pzx6x.webp");
  assert.equal(work.sampleImages.length, 28);
  assert.equal(work.sampleImages[0], work.fanartUrl);
  assert.ok(work.sampleImages.every((u) => /^https:\/\/www\.gvwiki\.com\/media\/vimg\//.test(u)));
  assert.equal(new Set(work.sampleImages).size, work.sampleImages.length);
  assert.deepEqual(work.actors, [
    { name: "敦貴 (あつき)" },
    { name: "斎藤士熊" },
    { name: "北尾慎吾 (しんご)" },
  ]);
  assert.deepEqual(work.tags, ["普通・スジ筋", "筋肉・ガチムチ", "アスリート・体育会系"]);
  assert.deepEqual(work.raw.codes, ["KG532"]);
  assert.equal(work.raw.ratingText, "90%");
  assert.equal(work.raw.views, 134);
  assert.equal(work.raw.datePublished, "2026-12-26T01:05:00Z");
  assert.equal(work.raw.buyUrl, "https://ko-video.com/products/detail.php?product_code=KG532_DVD");

  assert.ok(
    work.plot.startsWith(
      "※2027年1月6日まで新作予約30%オフで購入できます。予約特典として\nPOCKET　TENGAが1個ついてきます(色指定はできません)\n\n業界在籍ボーイNO.1の出張ホスト",
    ),
  );
  assert.ok(work.plot.includes("全5パート180分収録!!\nスペシャルな男達"));
  assert.ok(work.plot.includes("【2】しんた169㎝66㎏22歳\nスポ―ツ歴:野球"));
  assert.ok(work.plot.endsWith("お客さんの激しい腰振りピストンにケツマン絶頂射精!!"));
  assert.ok(!/<[^>]+>|&[a-z#0-9]+;|Show more|magsrv|nativeads|zoneid|mt-3/.test(work.plot));
  assert.ok(!work.plot.includes("\n\n\n"));
  assert.equal(work.plot, work.plot.trim());

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.pathname}${c.search}`),
    ["GET /search", "POST /search", "GET /search?q=KG532&r=vm", "GET /video/WwrKevV"],
    "命中唯一精确编号后不再抓取其余推荐卡片",
  );
  assert.equal(getHeader(calls[0], "user-agent"), CHROME_UA);
  assert.equal(getHeader(calls[0], "cookie"), "");
  assert.equal(getHeader(calls[1], "user-agent"), CHROME_UA);
  assert.equal(getHeader(calls[1], "referer"), "https://www.gvwiki.com/search");
  assert.equal(getHeader(calls[1], "origin"), BASE);
  assert.match(getHeader(calls[1], "content-type"), /^application\/x-www-form-urlencoded/);
  assert.match(getHeader(calls[1], "cookie"), /csrftoken=test-csrf-cookie/);
  assert.match(getHeader(calls[1], "cookie"), /gdaydid=test-visitor-id/);
  assert.ok(!/HttpOnly|Path=|SameSite|Max-Age/.test(getHeader(calls[1], "cookie")), "只发送 name=value");
  const form = new URLSearchParams(calls[1].body);
  assert.equal(form.get("q"), "KG532");
  assert.equal(form.get("range"), "vm");
  assert.equal(form.get("csrfmiddlewaretoken"), fixtureToken);
  assert.equal(calls[1].body, new URLSearchParams({ q: "KG532", range: "vm", csrfmiddlewaretoken: fixtureToken }).toString());

  assert.equal(calls[2].method, "GET");
  assert.equal(calls[2].body, undefined, "302 后改为无 body 的 GET");
  assert.match(getHeader(calls[2], "cookie"), /csrftoken=test-csrf-cookie/);
  assert.match(getHeader(calls[2], "cookie"), /gsscher=test-session/, "重定向响应的 Set-Cookie 必须并入后续请求");
  assert.equal(getHeader(calls[2], "content-type"), "");

  assert.equal(calls[3].method, "GET");
  assert.equal(getHeader(calls[3], "user-agent"), CHROME_UA);
  assert.equal(getHeader(calls[3], "referer"), "https://www.gvwiki.com/search?q=KG532&r=vm");
  assert.match(getHeader(calls[3], "cookie"), /gsscher=test-session/);

  // search 已写入内部缓存：fetchDetail 直接命中，不再发请求，且返回副本。
  work.title = "被调用方修改";
  const fromCache = await provider.fetchDetail("WwrKevV");
  assert.equal(calls.length, 4);
  assert.equal(fromCache.title, "DGS -男子学園スポーツ特待生-");
  assert.equal(fromCache.plot, fromCache.plot.trim());
});

test("search：支持编号带销售后缀、标题关键词查询与空查询/零结果", async () => {
  const site = makeSite({
    detailById: {
      WwrKevV: { fixture: "detail_KG532.html" },
      "3V9JJYD": { fixture: "detail_KG352.html" },
    },
  });
  const { provider, calls } = site;

  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search("KG532", { limit: 0 }), []);
  assert.equal(calls.length, 0, "空查询或 limit=0 不发请求");

  const bySuffix = await provider.search("  kg532_dvd  ");
  assert.deepEqual(bySuffix.map((w) => w.externalId), ["WwrKevV"]);
  assert.equal(new URLSearchParams(calls[1].body).get("q"), "kg532_dvd");
  assert.equal(calls.filter((c) => c.pathname.startsWith("/video/")).length, 1);

  const freshForTitle = createProvider({ fetchImpl: site.fetchImpl, delayMs: 0 });
  const beforeTitle = calls.length;
  const byTitle = await freshForTitle.search("DGS 男子学園");
  assert.deepEqual(byTitle.map((w) => w.externalId), ["WwrKevV"]);
  assert.equal(new URLSearchParams(calls[beforeTitle + 1].body).get("q"), "DGS 男子学園");
  assert.equal(
    calls.slice(beforeTitle).filter((c) => c.pathname.startsWith("/video/")).length,
    8,
    "标题查询检查窗口内 8 张卡片，过滤无关推荐",
  );

  const freshForNone = createProvider({ fetchImpl: site.fetchImpl, delayMs: 0 });
  const beforeNone = calls.length;
  const none = await freshForNone.search("zzzzqqxx");
  assert.deepEqual(none, []);
  assert.ok(calls.slice(beforeNone).some((c) => c.pathname === "/video/WwrKevV"), "确实解析了详情但相关度为 0");
});

test("search：按标题/编号相关度重排并应用 limit", async () => {
  // 在真实 KG494 详情结构上只改标题/编号，验证精确标题优先于部分词命中。
  const exactHtml = fixture("detail_KG494.html").replaceAll("KG494", "KG495");
  const partialHtml = fixture("detail_KG494.html").replaceAll("KO VALUE SET 012", "KO VALUE SET 020").replaceAll("KG494", "KG496");
  const site = makeSite({
    detailById: {
      WwrKevV: { fixture: "detail_KG532.html" },
      "3V9JJYD": { fixture: "detail_KG352.html" },
      "0wy1d8w": { html: partialHtml },
      OwqBzaV: { html: exactHtml },
    },
  });
  const { provider, calls } = site;
  const results = await provider.search("KO VALUE SET 012");
  assert.deepEqual(results.map((w) => w.externalId), ["OwqBzaV", "0wy1d8w"]);
  assert.equal(results[0].title, "KO VALUE SET 012");
  assert.equal(results[0].code, "KG495");
  assert.equal(results[1].title, "KO VALUE SET 020");
  assert.equal(results[1].code, "KG496");
  assert.ok(!results.some((w) => ["WwrKevV", "3V9JJYD"].includes(w.externalId)), "无关作品被过滤");
  assert.equal(calls.filter((c) => c.pathname.startsWith("/video/")).length, 8, "默认最多解析 8 张候选卡片");

  const top1 = await provider.search("KO VALUE SET 012", { limit: 1 });
  assert.deepEqual(top1.map((w) => w.externalId), ["OwqBzaV"]);
});

test("search：POST 返回 403 时刷新 CSRF/cookie 并重试一次", async () => {
  let getCount = 0;
  let postCount = 0;
  const posts = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = (init.method || "GET").toUpperCase();
    if (u.pathname === "/search" && method === "GET" && !u.search) {
      getCount += 1;
      const html = fixture("search_get.html").replace(fixtureToken, `test-fresh-token-${getCount}`);
      const headers = new Headers({ "content-type": "text/html; charset=utf-8" });
      headers.append("set-cookie", `csrftoken=fresh-cookie-${getCount}; Path=/; SameSite=Lax`);
      return new Response(html, { status: 200, headers });
    }
    if (u.pathname === "/search" && method === "POST") {
      postCount += 1;
      const form = new URLSearchParams(init.body);
      posts.push({ token: form.get("csrfmiddlewaretoken"), cookie: getHeader({ headers: init.headers }, "cookie") });
      if (postCount === 1) return htmlResponse("<html><body>CSRF verification failed</body></html>", { status: 403 });
      return new Response(null, { status: 302, headers: { location: "/search?q=KG532&r=vm" } });
    }
    if (u.pathname === "/search") return htmlResponse(fixture("search_post_KG532.html"));
    if (u.pathname === "/video/WwrKevV") return htmlResponse(fixture("detail_KG532.html"));
    return htmlResponse("Not found", { status: 404 });
  };
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const results = await provider.search("KG532");
  assert.deepEqual(results.map((w) => w.externalId), ["WwrKevV"]);
  assert.equal(getCount, 2);
  assert.equal(postCount, 2);
  assert.deepEqual(
    posts.map((p) => p.token),
    ["test-fresh-token-1", "test-fresh-token-2"],
  );
  assert.match(posts[0].cookie, /csrftoken=fresh-cookie-1/);
  assert.match(posts[1].cookie, /csrftoken=fresh-cookie-2/);
});

test("fetchDetail：接受详情 URL 或 externalId，规范化 URL，缓存且返回独立副本", async () => {
  const site = makeSite({ detailById: { WwrKevV: { fixture: "detail_KG532.html" } } });
  const { provider, calls } = site;
  const fromUrl = await provider.fetchDetail("https://www.gvwiki.com/video/WwrKevV/?utm_source=test#top");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://www.gvwiki.com/video/WwrKevV");
  assert.equal(calls[0].method, "GET");
  assert.equal(getHeader(calls[0], "user-agent"), CHROME_UA);
  assert.equal(getHeader(calls[0], "cookie"), "");
  assert.equal(getHeader(calls[0], "referer"), "https://www.gvwiki.com/");
  assert.equal(fromUrl.sourceUrl, "https://www.gvwiki.com/video/WwrKevV");
  assert.equal(fromUrl.code, "KG532");

  fromUrl.title = "changed by caller";
  fromUrl.sampleImages.length = 0;
  fromUrl.actors.push({ name: "不应污染缓存" });
  const fromId = await provider.fetchDetail("WwrKevV");
  const fromShortHost = await provider.fetchDetail("http://gvwiki.com/video/WwrKevV");
  assert.equal(calls.length, 1, "同一实例内按 externalId 命中缓存");
  for (const w of [fromId, fromShortHost]) {
    assert.equal(w.title, "DGS -男子学園スポーツ特待生-");
    assert.equal(w.sourceUrl, "https://www.gvwiki.com/video/WwrKevV");
    assert.equal(w.sampleImages.length, 28);
    assert.equal(w.actors.length, 3);
  }

  for (const ref of [
    "",
    null,
    "bad/id",
    "Wwr KevV",
    "https://example.com/video/WwrKevV",
    "https://www.gvwiki.com.evil.example/video/WwrKevV",
    "https://www.gvwiki.com/model/YRa0rdG",
    "https://www.gvwiki.com/video/",
    "ftp://www.gvwiki.com/video/WwrKevV",
  ]) {
    await assert.rejects(provider.fetchDetail(ref), (err) => err instanceof GwWikiError, String(ref));
  }
  assert.equal(calls.length, 1, "非法引用不发请求");
});

test("fetchDetail：旧版详情多编号 KG352 / KUR5、HTML 实体、演员与封面剧照", async () => {
  const site = makeSite({ detailById: { "3V9JJYD": { fixture: "detail_KG352.html" } } });
  const w = await site.provider.fetchDetail("https://www.gvwiki.com/video/3V9JJYD");
  assert.equal(w.externalId, "3V9JJYD");
  assert.equal(w.code, "KG352");
  assert.deepEqual(w.raw.codes, ["KG352", "KUR5"]);
  assert.equal(w.title, "近親相姦 第二章");
  assert.equal(w.originalTitle, w.title);
  assert.equal(w.releaseDate, "2010-10-20");
  assert.equal(w.runtime, null);
  assert.equal(w.studio, "KO-VIDEO");
  assert.equal(w.series, "近親相姦");
  assert.equal(w.label, "");
  assert.equal(w.director, "");
  assert.equal(w.rating, 4.5);
  assert.equal(w.raw.ratingText, "90%");
  assert.equal(w.raw.views, 777);
  assert.equal(w.raw.buyUrl, "https://ko-video.com/products/detail.php?product_code=KG352_DVD");
  assert.equal(w.coverUrl, "https://www.gvwiki.com/media/vimg/2023/3/29/z/zvwr7pq47p.webp");
  assert.equal(w.fanartUrl, "https://www.gvwiki.com/media/vimg/2023/3/29/o/o8o4n8mv49.webp");
  assert.equal(w.sampleImages.length, 16);
  assert.ok([w.coverUrl, w.fanartUrl, ...w.sampleImages].every((u) => u.startsWith("https://www.gvwiki.com/media/vimg/")));
  assert.deepEqual(w.actors, [
    { name: "五十嵐駿" },
    { name: "菊池智也" },
    { name: "水島悠志" },
    { name: "佐々木翔" },
    { name: "叶瑛士 (エイジ)" },
  ]);
  assert.deepEqual(w.tags, ["スリム・細め", "普通・スジ筋", "アイドル系"]);

  assert.ok(w.plot.startsWith("どうしてこんなに、体中が熱いの…？お兄ちゃんに初めて犯されてから"));
  assert.ok(w.plot.includes("「近親相姦　第二章」遂に幕をあける。"));
  assert.ok(w.plot.includes("翔とユウシ…衝撃の告白に、理性の鍵が解けていく…。"));
  assert.ok(w.plot.endsWith("許されないからこそ燃えあがる禁断の扉がいま…。"));
  assert.ok(!/&[a-z#0-9]+;|<[^>]+>|Show more|magsrv|nativeads|zoneid|mt-3/.test(w.plot));
  assert.equal(w.plot, w.plot.trim());
});

test("fetchDetail：带 <p>/<br> 与广告块的旧版详情保留段落并解码实体（KG494）", async () => {
  const site = makeSite({ detailById: { kDJ4elw: { fixture: "detail_KG494.html" } } });
  const w = await site.provider.fetchDetail("kDJ4elw");
  assert.equal(w.code, "KG494");
  assert.deepEqual(w.raw.codes, ["KG494"]);
  assert.equal(w.title, "KO VALUE SET 012");
  assert.equal(w.releaseDate, "2025-04-23");
  assert.equal(w.series, "旧作2枚組");
  assert.equal(w.studio, "KO-VIDEO");
  assert.equal(w.rating, 4.5);
  assert.equal(w.raw.views, 350);
  assert.equal(w.coverUrl, "https://www.gvwiki.com/media/vimg/2025/4/20/l/lr9lkpz.webp");
  assert.equal(w.fanartUrl, "https://www.gvwiki.com/media/vimg/2022/6/30/9/9n1l8voo3w.webp");
  assert.equal(w.sampleImages.length, 18);
  assert.deepEqual(w.actors, [{ name: "松崎将 (松崎翔)" }, { name: "みずは" }, { name: "石川勝" }]);
  assert.deepEqual(w.tags, ["普通・スジ筋", "筋肉・ガチムチ"]);

  assert.ok(w.plot.startsWith("※2025年4月21日まで予約特典として通常20%割引が30%割引になります\n予約期間中　POCKET TENGAがついてくる!!"));
  assert.ok(w.plot.includes("スペシャルセット&価格改定版の2本組!!\nお得なVALUE SETをお楽しみください!!"));
  assert.ok(w.plot.includes("\n\nチャプター2\nSNSで知り合った男性を部屋に招き、\n"));
  assert.ok(w.plot.includes("\n\nチャプター3\nノンケとSEXが出来ると男友達を誘いみんなでSEX。\n"));
  assert.ok(w.plot.endsWith("ケツアナも慣れてきて複数を楽しむ勝。"));
  assert.ok(!/&[a-z#0-9]+;|<[^>]+>|Show more|magsrv|nativeads|zoneid|mt-3/.test(w.plot));
  assert.ok(!w.plot.includes("\n\n\n"));
  assert.ok(w.plot.split("\n").length > 40);
});

test("fetchDetail：缺少 JSON-LD 时回退轮播图并转绝对 URL；编号去除销售后缀", async () => {
  const noLd = fixture("detail_KG532.html").replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, "");
  const suffixed = fixture("detail_KG494.html").replaceAll("KO VALUE SET 012", "KO VALUE SET 013").replaceAll("KG494", "KG532_DVD");
  const site = makeSite({ detailById: { "no-ld": { html: noLd }, suffixed: { html: suffixed } } });
  const w = await site.provider.fetchDetail("no-ld");
  assert.equal(w.title, "DGS -男子学園スポーツ特待生-");
  assert.equal(w.code, "KG532");
  assert.equal(w.coverUrl, "https://www.gvwiki.com/media/vimg/2026/12/26/m/mw60j.webp");
  assert.equal(w.fanartUrl, "https://www.gvwiki.com/media/vimg/2026/12/26/p/pzx6x.webp");
  assert.equal(w.sampleImages.length, 28);
  assert.ok([w.coverUrl, w.fanartUrl, ...w.sampleImages].every((u) => u.startsWith("https://www.gvwiki.com/")));

  const w2 = await site.provider.fetchDetail("suffixed");
  assert.equal(w2.code, "KG532");
  assert.deepEqual(w2.raw.codes, ["KG532"]);
  assert.equal(w2.title, "KO VALUE SET 013");
});

test("错误路径：缺 CSRF、POST 非 403 失败、详情失败不缓存、无标题页与网络异常", async () => {
  let fetchCount = 0;
  const noToken = createProvider({
    delayMs: 0,
    fetchImpl: async () => {
      fetchCount += 1;
      return htmlResponse("<html><body>challenge page without form</body></html>");
    },
  });
  await assert.rejects(noToken.search("KG532"), (err) => err instanceof GwWikiError && /CSRF token/.test(err.message));
  assert.equal(fetchCount, 1, "缺少 token 不发 POST");

  let postCount = 0;
  const post500 = createProvider({
    delayMs: 0,
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      if ((init.method || "GET") === "GET") return htmlResponse(fixture("search_get.html"));
      postCount += 1;
      return htmlResponse("<html><body>server exploded</body></html>", { status: 500 });
    },
  });
  await assert.rejects(
    post500.search("KG532"),
    (err) => err instanceof GwWikiError && err.status === 500 && /搜索提交失败/.test(err.message) && /HTTP 500/.test(err.message),
  );
  assert.equal(postCount, 1);

  let attempts = 0;
  const site = makeSite({
    detailById: {
      WwrKevV: () => {
        attempts += 1;
        return attempts === 1 ? { status: 404, body: "<html><body>Not found</body></html>" } : { fixture: "detail_KG532.html" };
      },
      broken: { status: 200, html: "<html><body><main><h1></h1></main></body></html>" },
      reset: { network: new Error("socket reset by peer") },
    },
  });
  const { provider, calls } = site;
  await assert.rejects(
    provider.fetchDetail("WwrKevV"),
    (err) => err instanceof GwWikiError && err.status === 404 && /HTTP 404/.test(err.message),
  );
  const recovered = await provider.fetchDetail("WwrKevV");
  assert.equal(recovered.code, "KG532");
  assert.equal(attempts, 2, "失败结果不得写入缓存，可重试成功");

  await assert.rejects(
    provider.fetchDetail("broken"),
    (err) => err instanceof GwWikiError && err.status === 200 && /未找到作品标题/.test(err.message),
  );
  await assert.rejects(
    provider.fetchDetail("reset"),
    (err) => err instanceof GwWikiError && /请求失败/.test(err.message) && /socket reset by peer/.test(err.message),
  );
  await assert.rejects(provider.fetchDetail("broken"), GwWikiError, "失败结果不缓存，再次请求仍应失败");
  assert.equal(calls.filter((c) => c.pathname === "/video/broken").length, 2);
  assert.equal(calls.filter((c) => c.pathname === "/video/reset").length, 1);
});

test("礼貌限速：同一实例内请求串行，下一请求在上一次完成后至少间隔 delayMs", async () => {
  const stamps = [];
  const delayMs = 40;
  const provider = createProvider({
    delayMs,
    userAgent: "TestUA/1.0",
    fetchImpl: async (url) => {
      const id = new URL(url).pathname.split("/").pop();
      const start = performance.now();
      await new Promise((resolve) => setTimeout(resolve, 8));
      const end = performance.now();
      stamps.push({ id, start, end });
      return htmlResponse(fixture(id === "WwrKevV" ? "detail_KG532.html" : "detail_KG352.html"));
    },
  });

  const [a, b] = await Promise.all([provider.fetchDetail("WwrKevV"), provider.fetchDetail("3V9JJYD")]);
  assert.equal(a.externalId, "WwrKevV");
  assert.equal(b.externalId, "3V9JJYD");
  assert.deepEqual(stamps.map((s) => s.id), ["WwrKevV", "3V9JJYD"], "串行且按调用顺序");
  assert.ok(stamps[1].start >= stamps[0].end, "请求不得并发重叠");
  const gap = stamps[1].start - stamps[0].end;
  assert.ok(gap >= delayMs - 3, `请求间隔 ${gap.toFixed(1)}ms 应接近至少 ${delayMs}ms`);
});

test("多个 provider 实例共享 TtlMap 缓存时，详情页不会重复请求", async () => {
  const site = makeSite({ detailById: { WwrKevV: { fixture: "detail_KG532.html" } } });
  const sharedCache = new TtlMap({ ttlMs: 60000, maxSize: 50 });
  const first = createProvider({ fetchImpl: site.fetchImpl, delayMs: 0, cache: sharedCache });
  const second = createProvider({ fetchImpl: site.fetchImpl, delayMs: 0, cache: sharedCache });
  const a = await first.fetchDetail("WwrKevV");
  const callsAfterFirst = site.calls.length;
  const b = await second.fetchDetail("WwrKevV");
  assert.equal(site.calls.length, callsAfterFirst, "第二次读取应命中共享缓存");
  assert.equal(a.coverUrl, b.coverUrl);
  assert.deepEqual(b.raw.codes, ["KG532"]);
});

test("搜索次数达到上限页会抛出明确限流错误，而不是返回空候选", async () => {
  const site = makeSite({ searchPost: "search_rate_limit.html" });
  await assert.rejects(
    () => site.provider.search("KG532", { limit: 2 }),
    (error) => error instanceof GwWikiError && /搜索次数达到站点上限/.test(error.message),
  );
});
