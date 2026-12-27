import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { info, supportsUrl, createProvider } from "../src/providers/coat.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(__dirname, "fixtures", "coat", name), "utf8");
const HOME = fixture("home.html");
const NEWS = fixture("news_products.html");
const LOGIN = fixture("login.html");

const LOGIN_LOCATION = "https://www.coat.co.jp/mypage/login.php?transactionid=test";

function loginRedirect() {
  return new Response(null, { status: 302, headers: { location: LOGIN_LOCATION } });
}

// 离线 mock：真实商品路由全部模拟会员墙 302；首页与公告页返回真实公开页面裁剪。
function createMockFetch(options = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, redirect: init.redirect, headers: init.headers || {}, at: performance.now() });
    if (target.includes("/products/list.php")) {
      return loginRedirect();
    }
    if (target.includes("/products/detail.php")) {
      if (options.detailHtml) return new Response(options.detailHtml, { status: 200 });
      if (options.detailLoginHtml) return new Response(LOGIN, { status: 200 });
      if (options.detail404) return new Response("", { status: 404 });
      return loginRedirect();
    }
    if (target.includes("/wppost/plg_WpPost_post.php")) {
      if (options.newsError) throw new Error("news down");
      return new Response(NEWS, { status: 200 });
    }
    if (target === "http://www.coat.co.jp/" || target === "https://www.coat.co.jp/") {
      return new Response(HOME, { status: 200, headers: options.homeHeaders || {} });
    }
    return new Response("", { status: 404 });
  };
  return { fetchImpl, calls };
}

function makeProvider(mock, extra = {}) {
  return createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, timeoutMs: 5000, ...extra });
}

test("info 与 supportsUrl：ID、域名、协议与番号前缀", () => {
  assert.equal(info.id, "coat_official");
  assert.equal(info.kind, "official");
  assert.deepEqual([...info.hosts], ["www.coat.co.jp", "coat.co.jp"]);
  assert.equal(info.homepage, "http://www.coat.co.jp/");
  assert.ok(info.codePrefixes.includes("COCODV"));
  assert.ok(info.codePrefixes.includes("KUCTDV"));
  assert.ok(info.codePrefixes.includes("COME"));

  assert.equal(supportsUrl("http://www.coat.co.jp/products/detail.php?product_id=3280"), true);
  assert.equal(supportsUrl("https://coat.co.jp/"), true);
  assert.equal(supportsUrl(new URL("https://www.coat.co.jp/")), true);
  assert.equal(supportsUrl("https://www.coat.co.jp.evil.example/"), false);
  assert.equal(supportsUrl("https://user:pass@www.coat.co.jp/"), false);
  assert.equal(supportsUrl("ftp://www.coat.co.jp/"), false);
  assert.equal(supportsUrl("not a url"), false);
  assert.equal(supportsUrl("https://www.coat.co.jp/"), true);
  assert.equal(supportsUrl(42), false);

  const viaOptions = createProvider({ fetchImpl: createMockFetch().fetchImpl, delayMs: 0 });
  assert.equal(viaOptions.info, info);
  assert.equal(viaOptions.supportsUrl("http://coat.co.jp/"), true);
});

test("createProvider 参数校验", () => {
  const { fetchImpl } = createMockFetch();
  assert.throws(() => createProvider({ fetchImpl, delayMs: -1 }), /delayMs/);
  assert.throws(() => createProvider({ fetchImpl, timeoutMs: 0 }), /timeoutMs/);
  assert.throws(() => createProvider({ fetchImpl, baseUrl: "ftp://www.coat.co.jp" }), /仅支持 http\/https/);
  assert.throws(() => createProvider({ fetchImpl: "nope" }), /fetchImpl/);
});

test("搜索：会员墙下回退首页，按番号命中并保留公开字段", async () => {
  const mock = createMockFetch();
  const provider = makeProvider(mock);
  const works = await provider.search("COCODV751");

  assert.ok(works.length >= 1);
  const top = works[0];
  assert.equal(top.source, "coat_official");
  assert.equal(top.externalId, "3280");
  assert.equal(top.code, "COCODV751");
  assert.equal(top.title, "PRISONER GOSHI");
  assert.equal(top.originalTitle, "PRISONER GOSHI");
  assert.equal(top.sourceUrl, "http://www.coat.co.jp/products/detail.php?product_id=3280");
  assert.equal(top.coverUrl, "http://www.coat.co.jp/upload/save_image/COCODV751h.jpg");
  assert.deepEqual(top.sampleImages, []);
  assert.deepEqual(top.actors, []);
  assert.deepEqual(top.tags, []);
  assert.equal(top.releaseDate, null);
  assert.equal(top.raw.listing, "homepage");

  // 真实的站内搜索路由被尝试过，且带会员墙所需的 transactionid、cookie，并手动处理重定向。
  const listCall = mock.calls.find((call) => call.url.includes("/products/list.php"));
  assert.ok(listCall, "应尝试 /products/list.php");
  assert.equal(listCall.redirect, "manual");
  const listUrl = new URL(listCall.url);
  assert.equal(listUrl.searchParams.get("mode"), "search");
  assert.equal(listUrl.searchParams.get("name"), "COCODV751");
  assert.match(listUrl.searchParams.get("transactionid") || "", /^[0-9a-f]{16,}$/);
  assert.match(listCall.headers.Cookie, /(?:^|;\s*)over18=Yes/);
  assert.equal(mock.calls[0].redirect, "manual");
});

test("搜索：首页截断标题用图片 alt 补全，封面/番号取真实图片文件名", async () => {
  const mock = createMockFetch();
  const provider = makeProvider(mock);
  const works = await provider.search("Style One Title No.70 Soichiro");
  assert.ok(works.length >= 1);
  const top = works[0];
  assert.equal(top.externalId, "3279");
  assert.equal(top.code, "WEWEDV1609");
  assert.equal(top.title, "Style One Title No.70 Soichiro");
  assert.equal(top.coverUrl, "http://www.coat.co.jp/upload/save_image/WEWEDV1609h.jpg");
});

test("搜索：公告页公开片段提供番号/标题，且解码 HTML 实体", async () => {
  const mock = createMockFetch();
  const provider = makeProvider(mock);

  const byCode = await provider.search("COAVDV080");
  assert.equal(byCode[0].externalId, "2342");
  assert.equal(byCode[0].code, "COAVDV080");
  assert.equal(byCode[0].title, "ANOTHER VERSION 80 「BING! BING! 発情アクティベート!!」");
  assert.equal(byCode[0].coverUrl, "");
  assert.equal(byCode[0].sourceUrl, "http://www.coat.co.jp/products/detail.php?product_id=2342");
  assert.equal(byCode[0].raw.listing, "news");

  const byTitle = await provider.search("PREMIUM TAG 2 WEST & EAST");
  assert.equal(byTitle[0].externalId, "2258");
  assert.equal(byTitle[0].code, "WEWEDV942");
  assert.equal(byTitle[0].title, "PREMIUM TAG 2 WEST & EAST");

  const shortCode = await provider.search("COCODV040");
  assert.equal(shortCode[0].externalId, "2222");
  assert.equal(shortCode[0].title, "Hello! 汰一");

  // 公告页里带 HTML 实体的标题（BOY&#8217;S）也应被解码。
  const apostrophe = await provider.search("COPGDV178");
  assert.equal(apostrophe[0].title, "POWER GRIP 178 「BOY’S TACKLE 2」");
});

test("搜索：无结果返回空数组，limit 生效", async () => {
  const mock = createMockFetch();
  const provider = makeProvider(mock);

  assert.deepEqual(await provider.search("ZZZZ-NOT-A-REAL-CODE"), []);
  assert.deepEqual(await provider.search(""), []);
  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search("COCODV751", { limit: 0 }), []);

  const limited = await provider.search("COCODV", { limit: 2 });
  assert.equal(limited.length, 2);
  assert.ok(limited.every((work) => work.code.startsWith("COCODV")));
});

test("详情：会员墙回退公开目录，接受 product_id、URL、番号与 coat: 前缀", async () => {
  const mock = createMockFetch();
  const provider = makeProvider(mock);

  const byId = await provider.fetchDetail("3280");
  assert.equal(byId.externalId, "3280");
  assert.equal(byId.title, "PRISONER GOSHI");
  assert.equal(byId.code, "COCODV751");
  assert.equal(byId.coverUrl, "http://www.coat.co.jp/upload/save_image/COCODV751h.jpg");
  assert.equal(byId.raw.shopAccess, "member_only");
  assert.equal(byId.sourceUrl, "http://www.coat.co.jp/products/detail.php?product_id=3280");
  const detailCall = mock.calls.find((call) => call.url.includes("/products/detail.php"));
  assert.ok(detailCall);
  assert.equal(detailCall.redirect, "manual");

  const byUrl = await provider.fetchDetail("http://www.coat.co.jp/products/detail.php?product_id=3279");
  assert.equal(byUrl.externalId, "3279");
  assert.equal(byUrl.code, "WEWEDV1609");
  assert.equal(byUrl.title, "Style One Title No.70 Soichiro");

  const byHttpsUrl = await provider.fetchDetail("https://www.coat.co.jp/products/detail.php?product_id=3278");
  assert.equal(byHttpsUrl.externalId, "3278");
  assert.equal(byHttpsUrl.code, "COCODV1009");
  assert.equal(byHttpsUrl.title, "birth 莉央 -RIO-");
  // 回退地址仍按配置的 HTTP baseUrl 生成。
  assert.equal(byHttpsUrl.sourceUrl, "http://www.coat.co.jp/products/detail.php?product_id=3278");

  const byCode = await provider.fetchDetail("COCODV751");
  assert.equal(byCode.externalId, "3280");

  const byPrefix = await provider.fetchDetail("coat:3280");
  assert.equal(byPrefix.externalId, "3280");
});

test("详情：会员墙或登录页以外的未知商品给出清晰错误；无效引用被拒绝", async () => {
  const mock = createMockFetch();
  const provider = makeProvider(mock);
  await assert.rejects(provider.fetchDetail("999999"), /会员登录|未找到该作品/);
  await assert.rejects(provider.fetchDetail("hello world"), /无效的 COAT 商品引用/);
  await assert.rejects(provider.fetchDetail("ftp://www.coat.co.jp/products/detail.php?product_id=1"), /仅支持/);
  await assert.rejects(provider.fetchDetail("http://www.coat.co.jp/products/list.php?name=x"), /仅支持 \/products\/detail\.php/);
  await assert.rejects(
    provider.fetchDetail("http://www.coat.co.jp/products/detail.php"),
    /缺少 product_id/,
  );
});

test("详情：返回登录页 HTML（200）也识别为会员墙并回退", async () => {
  const mock = createMockFetch({ detailLoginHtml: true });
  const provider = makeProvider(mock);
  const work = await provider.fetchDetail("3280");
  assert.equal(work.title, "PRISONER GOSHI");
  assert.equal(work.raw.shopAccess, "member_only");
  assert.ok(mock.calls.some((call) => call.url.includes("/products/detail.php")));
});

test("限速：请求串行且间隔不小于 delayMs；缓存避免重复抓取", async () => {
  const mock = createMockFetch();
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 40, timeoutMs: 5000 });

  const first = await provider.search("COCODV751");
  assert.equal(mock.calls.length, 3, "首页 + 搜索路由 + 公告页");
  for (let index = 1; index < mock.calls.length; index += 1) {
    const gap = mock.calls[index].at - mock.calls[index - 1].at;
    assert.ok(gap >= 30, `第 ${index} 次请求间隔 ${gap}ms 应接近 40ms`);
  }
  assert.ok(first.length >= 1);

  const second = await provider.search("COCODV751");
  assert.equal(mock.calls.length, 3, "同一实例的首页/目录/会员墙状态已缓存，不应再发请求");
  assert.deepEqual(second, first);

  const detail = await provider.fetchDetail("3280");
  const afterDetail = mock.calls.length;
  assert.equal(detail.externalId, "3280");
  const detailAgain = await provider.fetchDetail("3280");
  assert.equal(mock.calls.length, afterDetail, "详情结果应命中缓存");
  assert.deepEqual(detailAgain, detail);
});

test("Cookie：保留年龄确认 cookie 并携带首页下发的会话 cookie", async () => {
  const mock = createMockFetch({ homeHeaders: { "set-cookie": "ECSESSID=testsession123; path=/" } });
  const provider = makeProvider(mock);
  await provider.search("COCODV751");
  assert.match(mock.calls[0].headers.Cookie, /over18=Yes/);
  const listCall = mock.calls.find((call) => call.url.includes("/products/list.php"));
  assert.match(listCall.headers.Cookie, /over18=Yes/);
  assert.match(listCall.headers.Cookie, /ECSESSID=testsession123/);
});

test("公告页不可用时仍返回首页公开作品并记录错误；首页失败则整体报错", async () => {
  const partial = createMockFetch({ newsError: true });
  const provider = makeProvider(partial);
  const works = await provider.search("PRISONER GOSHI");
  assert.ok(works.length >= 1);
  assert.equal(works[0].externalId, "3280");
  assert.match(works[0].raw.newsError, /news down/);

  const failing = createProvider({
    fetchImpl: async () => {
      throw new Error("network down");
    },
    delayMs: 0,
  });
  await assert.rejects(failing.search("COCODV751"), /network down/);
});

test("注入的自定义 cache 被用于保存首页与目录", async () => {
  const cache = new Map();
  const mock = createMockFetch();
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache });
  await provider.search("COCODV751");
  const keys = [...cache.keys()];
  assert.ok(keys.some((key) => key.startsWith("coat:http://www.coat.co.jp:home:")));
  assert.ok(keys.some((key) => key.startsWith("coat:http://www.coat.co.jp:catalog:")));
  assert.ok(keys.some((key) => key.startsWith("coat:http://www.coat.co.jp:news:")));
});
