// EXFEED provider 离线测试：只读 tests/fixtures/exfeed 下的真实公开 HTML，不访问外网。
// 运行：node --test --test-isolation=none tests/exfeed.test.js（在 gvscraper 目录）。

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { info, createProvider, supportsUrl, normalizeCode } from "../src/providers/exfeed.js";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/exfeed/", import.meta.url));
const readText = (name) => fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8");
const readBytes = (name) => fs.readFileSync(path.join(FIXTURE_DIR, name));

const PID_EXSD244 = "2fa780e51f8fd2253a247c7f18292d64";
const PID_EXSD226 = "767f2a7e5b816b2867a2e588546e4242";

function textResponse(body, init = {}) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });
}

// routes: [{ match: string|RegExp, response: Response|(href, opts)=>Response }]
function makeFetch(routes) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    const href = String(url);
    calls.push({ url: href, opts });
    const route = routes.find((entry) =>
      entry.match instanceof RegExp ? entry.match.test(href) : href.includes(entry.match),
    );
    if (!route) throw new Error(`unexpected mock URL: ${href}`);
    return typeof route.response === "function" ? route.response(href, opts, calls.length) : route.response;
  };
  fn.calls = calls;
  return fn;
}

// 搜索页 + 详情页的真实 fixture 路由。
function fixtureFetch() {
  return makeFetch([
    {
      match: "type=search",
      response: (href) =>
        textResponse(href.includes("kwd=EXSD-244") || href.includes("kwd=EXSD226") ? readText("search_exsd244.html") : readText("search_keyword.html")),
    },
    {
      match: "datail?pid=",
      response: (href) => textResponse(href.includes(PID_EXSD244) ? readText("detail_exsd244.html") : readText("detail_exsd226.html")),
    },
  ]);
}

test("info 元数据与 supportsUrl 域名白名单", () => {
  assert.equal(info.id, "exfeed");
  assert.equal(info.kind, "official");
  assert.equal(info.homepage, "https://exfeed.jp/");
  assert.deepEqual([...info.hosts], ["exfeed.jp", "www.exfeed.jp"]);
  assert.ok(info.codePrefixes.includes("EXSD"));
  assert.ok(info.codePrefixes.includes("EXORHD"));
  assert.ok(info.titleKeywords.includes("EXFEED"));
  assert.ok(Object.isFrozen(info));

  assert.equal(supportsUrl("https://exfeed.jp/datail?pid=abc"), true);
  assert.equal(supportsUrl("http://www.exfeed.jp/product"), true);
  assert.equal(supportsUrl("https://evil.example/datail?pid=abc"), false);
  assert.equal(supportsUrl("ftp://exfeed.jp/"), false);
  assert.equal(supportsUrl("https://user:pass@exfeed.jp/"), false);
  assert.equal(supportsUrl("not a url"), false);
  assert.equal(supportsUrl(null), false);
  assert.equal(supportsUrl(undefined), false);
});

test("normalizeCode 归一化番号", () => {
  assert.equal(normalizeCode("exsd-244"), "EXSD-244");
  assert.equal(normalizeCode("EXSD-244_DVD"), "EXSD-244");
  assert.equal(normalizeCode("【EXORHD-1119】"), "EXORHD-1119");
  assert.equal(normalizeCode("  exsd 244  "), "EXSD244");
});

test("按番号搜索：EXSD-244 返回补全后的详情，支持不带连字符写法和销售后缀", async () => {
  const provider = createProvider({ fetchImpl: fixtureFetch(), delayMs: 0 });
  const works = await provider.search("EXSD-244");
  assert.equal(works.length, 1);
  const work = works[0];
  assert.equal(work.source, "exfeed");
  assert.equal(work.externalId, PID_EXSD244);
  assert.equal(work.code, "EXSD-244");
  assert.equal(work.title, "お兄さんしゃぶらせてぇ~!! vol.5");
  assert.equal(work.sourceUrl, `https://exfeed.jp/datail?pid=${PID_EXSD244}`);
  assert.equal(work.releaseDate, "2027-01-01");
  assert.equal(work.runtime, 120);
  assert.equal(work.series, "お兄さんしゃぶらせてぇ~");
  assert.deepEqual(work.tags, ["体育会", "フェラチオ"]);
  assert.ok(work.plot.includes("01.マッチョ部員くんしゃぶらせて!"));
  assert.ok(work.coverUrl.startsWith("https://exfeed.jp/imgview?i="));
  assert.ok(work.sampleImages.length >= 1);
  assert.ok(work.sampleImages.every((url) => url.startsWith("https://exfeed.jp/")));
  assert.equal(work.fanartUrl, work.sampleImages[0]);
  assert.deepEqual(work.actors, []);
  assert.equal(work.studio, "EXFEED");
  assert.equal(work.label, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.raw.productCode, "EXSD-244");
  assert.match(work.raw.hiddenFields, /actors/);

  // 连字符变体与销售后缀都归到站内写法。
  for (const query of ["exsd244", "EXSD-244_DVD"]) {
    const fetchImpl = fixtureFetch();
    const p = createProvider({ fetchImpl, delayMs: 0 });
    const result = await p.search(query);
    assert.equal(result.length, 1);
    assert.equal(result[0].code, "EXSD-244");
    assert.match(fetchImpl.calls[0].url, /kwd=EXSD-244/);
    assert.match(fetchImpl.calls[0].url, /type=search/);
  }
});

test("按关键词搜索：标题匹配、limit 生效、详情补全与去重", async () => {
  const fetchImpl = fixtureFetch();
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const works = await provider.search("しゃぶらせて", { limit: 2 });
  assert.equal(works.length, 2);
  assert.equal(new Set(works.map((work) => work.externalId)).size, 2);
  assert.ok(works.some((work) => work.code === "EXSD-244"));
  assert.ok(works.every((work) => work.title.length > 0));
  assert.ok(works.every((work) => work.raw && work.raw.listing));
  // 第一次请求是搜索列表，随后才是详情。
  assert.match(fetchImpl.calls[0].url, /type=search/);
  assert.match(decodeURIComponent(fetchImpl.calls[0].url), /kwd=しゃぶらせて/);
  assert.match(fetchImpl.calls[1].url, /datail\?pid=/);
  // 每次请求都带公开年龄确认 cookie。
  assert.ok(fetchImpl.calls.every((call) => call.opts.headers.Cookie.includes("exfeed_age_ck=1")));
});

test("详情解析：标题、品番、简介、系列、类别、时长、封面与剧照", async () => {
  const provider = createProvider({ fetchImpl: fixtureFetch(), delayMs: 0 });
  const work = await provider.fetchDetail(PID_EXSD244);
  assert.equal(work.externalId, PID_EXSD244);
  assert.equal(work.code, "EXSD-244");
  assert.equal(work.title, "お兄さんしゃぶらせてぇ~!! vol.5");
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.releaseDate, "2027-01-01");
  assert.equal(work.runtime, 120);
  assert.equal(work.series, "お兄さんしゃぶらせてぇ~");
  assert.deepEqual(work.tags, ["体育会", "フェラチオ"]);
  assert.equal(work.plot, work.plot.trim());
  assert.match(work.plot, /\n02\.イケメンラグ部員包茎バナナヌキ!/);
  assert.equal(work.coverUrl, "https://exfeed.jp/imgview?i=83dc66cf19775d74f31412a06eb934ca0f7af1c255632212e63bed7e4fdbc74c");
  assert.equal(work.sampleImages.length, 10);
  assert.equal(work.fanartUrl, work.sampleImages[0]);
  assert.ok(!work.sampleImages.includes(work.coverUrl));
  assert.equal(work.raw.productCode, "EXSD-244");
  assert.equal(work.raw.price, "10,980");
  assert.match(work.raw.codeLabel, /品番:EXSD-244/);
  assert.equal(work.raw.ageGate, "cookie:exfeed_age_ck=1");
});

test("fetchDetail 接受 pid、绝对/站内 URL、对象与番号", async () => {
  const fetchImpl = fixtureFetch();
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const byPid = await provider.fetchDetail(PID_EXSD244);
  const byUrl = await provider.fetchDetail(`https://exfeed.jp/datail?pid=${PID_EXSD244}`);
  const byPath = await provider.fetchDetail(`/datail?pid=${PID_EXSD244}`);
  const byObject = await provider.fetchDetail({ sourceUrl: `https://exfeed.jp/datail?pid=${PID_EXSD244}` });
  const byWww = await provider.fetchDetail(`https://www.exfeed.jp/datail?pid=${PID_EXSD244}`);
  for (const work of [byPid, byUrl, byPath, byObject, byWww]) {
    assert.equal(work.externalId, PID_EXSD244);
    assert.equal(work.code, "EXSD-244");
  }
  // 同一 pid 的详情命中缓存：上面 5 次调用只发 1 次详情请求。
  assert.equal(fetchImpl.calls.filter((call) => call.url.includes("datail?pid=")).length, 1);

  // 番号查询：先搜索，再按详情页品番精确比对。
  const byCode = await provider.fetchDetail("exfeed:EXSD-244");
  assert.equal(byCode.externalId, PID_EXSD244);
  assert.equal(byCode.code, "EXSD-244");
  // 详情已缓存，这次只补发了一次番号搜索。
  assert.match(fetchImpl.calls.at(-1).url, /kwd=EXSD-244/);
  assert.equal(fetchImpl.calls.filter((call) => call.url.includes("datail?pid=")).length, 1);
});

test("非法 ref / 参数校验返回清晰中文错误", async () => {
  const fetchImpl = makeFetch([]);
  const provider = createProvider({ fetchImpl, delayMs: 0 });

  await assert.rejects(() => provider.fetchDetail(123), /EXFEED 需要/);
  await assert.rejects(() => provider.fetchDetail(""), /EXFEED 需要/);
  await assert.rejects(() => provider.fetchDetail("   "), /EXFEED 需要/);
  await assert.rejects(
    () => provider.fetchDetail("https://evil.example/datail?pid=2fa780e51f8fd2253a247c7f18292d64"),
    /仅支持 exfeed\.jp/,
  );
  await assert.rejects(
    () => provider.fetchDetail("https://exfeed.jp/product?pid=2fa780e51f8fd2253a247c7f18292d64"),
    /仅支持 \/datail/,
  );
  await assert.rejects(() => provider.fetchDetail("https://exfeed.jp/datail?pid=zz"), /pid/);
  await assert.rejects(() => provider.fetchDetail("https://exfeed.jp/datail"), /pid/);
  await assert.rejects(() => provider.fetchDetail("EX SD-244!!"), /无效的 EXFEED 作品引用/);
  await assert.rejects(() => provider.fetchDetail("a"), /无效的 EXFEED 作品引用/);
  assert.equal(fetchImpl.calls.length, 0);

  assert.throws(() => createProvider({ delayMs: -1 }), /delayMs/);
  assert.throws(() => createProvider({ delayMs: "abc" }), /delayMs/);
  assert.throws(() => createProvider({ timeoutMs: 0 }), /timeoutMs/);
  assert.throws(() => createProvider({ baseUrl: "ftp://exfeed.jp" }), /baseUrl/);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /baseUrl/);
  assert.throws(() => createProvider({ fetchImpl: null }), /fetchImpl/);
  assert.throws(() => createProvider({ fetchImpl: "nope" }), /fetchImpl/);

  // limit <= 0 或空查询不发请求。
  const quiet = makeFetch([]);
  const quietProvider = createProvider({ fetchImpl: quiet, delayMs: 0 });
  assert.deepEqual(await quietProvider.search("しゃぶらせて", { limit: 0 }), []);
  assert.deepEqual(await quietProvider.search(""), []);
  assert.deepEqual(await quietProvider.search("   "), []);
  assert.equal(quiet.calls.length, 0);
});

test("无结果与番号不存在：search 返回 []，fetchDetail 抛未找到", async () => {
  const fetchImpl = makeFetch([
    { match: "type=search", response: () => textResponse(readText("search_noresult.html")) },
  ]);
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  assert.deepEqual(await provider.search("zzqqxxnoresult"), []);
  await assert.rejects(() => provider.fetchDetail("ZZZZ-9999"), /EXFEED 未找到作品：ZZZZ-9999/);
  // 无结果页不应带出任何 movieListBox。
  assert.ok(!readText("search_noresult.html").includes('class="movieListBox"'));
});

test("年龄确认页与 HTTP 错误：给出可识别的中文错误", async () => {
  const ageFetch = makeFetch([{ match: /.*/, response: () => textResponse(readText("age_confirm.html")) }]);
  const ageProvider = createProvider({ fetchImpl: ageFetch, delayMs: 0 });
  await assert.rejects(() => ageProvider.search("EXSD-244"), /年龄确认页拦截/);
  await assert.rejects(() => ageProvider.fetchDetail(PID_EXSD244), /年龄确认页拦截/);

  const notFoundFetch = makeFetch([
    {
      match: /.*/,
      response: () => new Response("not found", { status: 404, statusText: "Not Found" }),
    },
  ]);
  const notFoundProvider = createProvider({ fetchImpl: notFoundFetch, delayMs: 0 });
  await assert.rejects(() => notFoundProvider.fetchDetail(PID_EXSD244), /HTTP 404/);

  const failingFetch = async () => {
    throw new Error("network down");
  };
  const failingProvider = createProvider({ fetchImpl: failingFetch, delayMs: 0 });
  await assert.rejects(() => failingProvider.fetchDetail(PID_EXSD244), /network down/);
});

test("HTML 实体解码与相对图片 URL 转绝对地址", async () => {
  let html = readText("detail_exsd244.html");
  html = html.replace(
    /<h4 class="detailBox_head_tit">[\s\S]*?<\/h4>/,
    '<h4 class="detailBox_head_tit">A &amp; B &lt;test&gt; &#x30C6;</h4>',
  );
  html = html.replace(/(<div class="detail_imageMain">\s*)<img src="[^"]*"/, '$1<img src="./imgview?i=relcover"');
  html = html.replace(/(<div class="detail_imageThumbBox">\s*)<img src="[^"]*"/, '$1<img src="/imgview?i=relsample"');
  const fetchImpl = makeFetch([{ match: "datail?pid=", response: textResponse(html) }]);
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const work = await provider.fetchDetail(PID_EXSD244);
  assert.equal(work.title, "A & B <test> テ");
  assert.equal(work.coverUrl, "https://exfeed.jp/imgview?i=relcover");
  assert.ok(work.sampleImages.includes("https://exfeed.jp/imgview?i=relsample"));
  assert.equal(work.fanartUrl, "https://exfeed.jp/imgview?i=relsample");
});

test("Shift_JIS / CP932 fixture 按 meta charset 正确解码", async () => {
  const bytes = readBytes("detail_exsd244_cp932.html");
  assert.ok(bytes.includes(Buffer.from('charset="shift_jis"')));
  const fetchImpl = makeFetch([
    { match: "datail?pid=", response: new Response(bytes, { status: 200, headers: { "content-type": "text/html" } }) },
  ]);
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const work = await provider.fetchDetail(PID_EXSD244);
  assert.equal(work.title, "お兄さんしゃぶらせてぇ~!! vol.5");
  assert.equal(work.code, "EXSD-244");
  assert.equal(work.series, "お兄さんしゃぶらせてぇ~");
  assert.ok(work.plot.includes("マッチョ部員"));
});

test("限速串行、缓存复用与返回副本隔离", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return textResponse(readText("detail_exsd244.html"));
  };
  const cache = new Map();
  const provider = createProvider({ fetchImpl, delayMs: 30, cache });
  const started = performance.now();
  const [a, b] = await Promise.all([provider.fetchDetail(PID_EXSD244), provider.fetchDetail(PID_EXSD226)]);
  const elapsed = performance.now() - started;
  assert.equal(maxActive, 1, "同一实例请求必须串行");
  assert.ok(elapsed >= 20, `请求间应有约 30ms 间隔，实际 ${elapsed}ms`);
  assert.equal(calls.length, 2);
  assert.equal(a.externalId, PID_EXSD244);
  assert.equal(b.externalId, PID_EXSD226);

  // 修改返回值不污染缓存。
  const before = calls.length;
  a.title = "mutated";
  a.tags.push("x");
  a.sampleImages.length = 0;
  a.raw.injected = true;
  const again = await provider.fetchDetail(PID_EXSD244);
  assert.equal(calls.length, before);
  assert.notEqual(again.title, "mutated");
  assert.ok(!again.tags.includes("x"));
  assert.ok(again.sampleImages.length > 0);
  assert.equal(again.raw.injected, undefined);
  assert.ok(cache.size >= 2);
  assert.ok([...cache.keys()].every((key) => key.startsWith("exfeed:")));
});

test("搜索列表结果按关键词排序，详情失败时保留列表线索并标注", async () => {
  const fetchImpl = makeFetch([
    { match: "type=search", response: () => textResponse(readText("search_keyword.html")) },
    {
      match: "datail?pid=",
      response: () => new Response("not found", { status: 404, statusText: "Not Found" }),
    },
  ]);
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const works = await provider.search("しゃぶらせて", { limit: 1 });
  assert.equal(works.length, 1);
  assert.equal(works[0].code, "");
  assert.ok(works[0].title.includes("しゃぶらせて"));
  assert.match(works[0].raw.detailError, /HTTP 404/);
  assert.ok(works[0].coverUrl.startsWith("https://exfeed.jp/imgview?i="));
  assert.equal(works[0].sourceUrl.startsWith("https://exfeed.jp/datail?pid="), true);
  // 第 1 个请求是搜索，随后是详情。
  assert.equal(fetchImpl.calls.length, 2);
});
