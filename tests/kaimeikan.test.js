import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/kaimeikan.js";

const fixtureBytes = (name) => readFileSync(new URL(`./fixtures/kaimeikan/${name}`, import.meta.url));
const decodeShiftJis = (name) => new TextDecoder("shift_jis").decode(fixtureBytes(name));

// 全部为真实公开 HTML（Shift_JIS 原始字节），可离线复现。
const ROUTES = {
  "/video/index.html": "video_index.html",
  "/homan/video/homanvideolist01.html": "homan_list.html",
  "/video/DVD613.html": "video_DVD613.html",
  "/video/DVD439.html": "video_DVD439.html",
  "/video/dvd_S_1117.html": "video_dvd_S_1117.html",
  "/video/dvd_S_1118.html": "video_dvd_S_1118.html",
  "/video/dvd_H_305.html": "video_dvd_H_305.html",
  "/homan/video/homanvideo80.html": "homanvideo80.html",
  "/homan/video/homanvideo30.html": "homanvideo30.html",
};

function createResponder(extra = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const call = { url: String(url), path: target.pathname, startedAt: performance.now(), finishedAt: null };
    calls.push(call);
    stats.active += 1;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    try {
      await Promise.resolve();
      if (Object.prototype.hasOwnProperty.call(extra, target.pathname)) {
        const value = extra[target.pathname];
        return typeof value === "function" ? await value(target, init) : value;
      }
      const file = ROUTES[target.pathname];
      if (file) {
        return new Response(fixtureBytes(file), { status: 200, headers: { "content-type": "text/html" } });
      }
      return new Response("<!DOCTYPE html><title>Not Found</title>", { status: 404, statusText: "Not Found" });
    } finally {
      call.finishedAt = performance.now();
      stats.active -= 1;
    }
  }
  return { fetchImpl, calls, stats };
}

function makeProvider(extra = {}, options = {}) {
  const mock = createResponder(extra);
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, ...options });
  return { provider, ...mock };
}

test("info 与 supportsUrl：官方来源元数据、仅接受海鳴館域名", () => {
  assert.equal(info.id, "kaimeikan");
  assert.equal(info.name, "海鳴館（KAIMEIKAN）");
  assert.equal(info.homepage, "https://www.kaimeikan.co.jp/");
  assert.equal(info.mode, "按需查询");
  assert.equal(info.kind, "official");
  assert.deepEqual([...info.hosts], ["www.kaimeikan.co.jp", "kaimeikan.co.jp"]);
  assert.ok(info.description.includes("海鳴館"));
  assert.ok(info.codePrefixes.includes("DVD"));
  assert.ok(info.codePrefixes.includes("HOMANVIDEO"));
  for (const keyword of ["海鳴館", "KAIMEIKAN", "サムソン", "豊漫"]) {
    assert.ok(info.titleKeywords.includes(keyword), `titleKeywords 应包含 ${keyword}`);
  }

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => new Response("") });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");
  assert.equal(provider.supportsUrl, supportsUrl);

  for (const url of [
    "https://www.kaimeikan.co.jp/video/DVD613.html",
    "http://www.kaimeikan.co.jp/video/dvd_S_1117.html",
    "https://kaimeikan.co.jp/index2.html",
    "https://WWW.KAIMEIKAN.CO.JP/video/DVD439.html",
    "http://www.kaimeikan.co.jp:8080/video/DVD613.html",
    new URL("https://www.kaimeikan.co.jp/video/dvd_H_305.html"),
  ]) {
    assert.equal(supportsUrl(url), true, `应接受 ${String(url)}`);
  }
  for (const url of [
    "https://sub.kaimeikan.co.jp/video/DVD613.html",
    "https://www.kaimeikan.co.jp.evil.example/video/DVD613.html",
    "https://evil-kaimeikan.co.jp/",
    "https://evil.example/?next=https://www.kaimeikan.co.jp/",
    "https://www.kaimeikan.co.jp@evil.example/",
    "https://user:pass@www.kaimeikan.co.jp/video/DVD613.html",
    "ftp://www.kaimeikan.co.jp/video/DVD613.html",
    "javascript:alert(1)",
    "/video/DVD613.html",
    "www.kaimeikan.co.jp/video/DVD613.html",
    "not a url",
    "",
    null,
    undefined,
    123,
  ]) {
    assert.equal(supportsUrl(url), false, `应拒绝 ${String(url)}`);
  }
});

test("normalizeCode：本站目录号大写、去空白、去销售后缀，保留下划线", () => {
  assert.equal(normalizeCode("DVD613"), "DVD613");
  assert.equal(normalizeCode("  dvd613  "), "DVD613");
  assert.equal(normalizeCode("dvd_S_1117"), "DVD_S_1117");
  assert.equal(normalizeCode("dvd_H_305"), "DVD_H_305");
  assert.equal(normalizeCode("homanvideo80"), "HOMANVIDEO80");
  assert.equal(normalizeCode("DVD613_DL"), "DVD613");
  assert.equal(normalizeCode("dvd_S_1117-DVD"), "DVD_S_1117");
  assert.equal(normalizeCode("【DVD439】"), "DVD439");
  assert.equal(normalizeCode(null), "");
});

test("fetchDetail 番号：解析标题、时长、品牌、价格、简介与绝对封面（Shift_JIS 原始字节）", async () => {
  const { provider, calls } = makeProvider();
  const work = await provider.fetchDetail("DVD613");

  assert.equal(work.source, "kaimeikan");
  assert.equal(work.externalId, "DVD613");
  assert.equal(work.code, "DVD613");
  assert.equal(work.sourceUrl, "https://www.kaimeikan.co.jp/video/DVD613.html");
  assert.equal(work.title, "淫乱出張");
  assert.equal(work.originalTitle, "淫乱出張");
  assert.match(work.plot, /^この穴は太マラのもの！もっとハメまくって！/);
  assert.match(work.plot, /\n\nパート１『淫乱出張』/);
  assert.match(work.plot, /パート２『初めてのハメごと』/);
  assert.equal(work.runtime, 120);
  assert.equal(work.studio, "サムソンビデオ");
  assert.equal(work.label, "");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.releaseDate, null);
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://www.kaimeikan.co.jp/video/DVD613.jpg");
  assert.equal(work.fanartUrl, "");
  assert.deepEqual(work.sampleImages, []);
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, []);
  assert.equal(work.raw.productCode, "DVD613");
  assert.equal(work.raw.price, "6,000円（税別）");
  assert.equal(work.raw.accessRestricted, false);
  assert.ok(work.raw.unavailableFields.includes("actors"));
  assert.ok(work.raw.unavailableFields.includes("releaseDate"));
  assert.ok(work.raw.unavailableFields.includes("sampleImages"));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/video/DVD613.html");
});

test("fetchDetail 接受详情 URL、站内路径、externalId 与带连字符番号，均指向同一作品", async () => {
  const { provider } = makeProvider();
  const refs = [
    "https://www.kaimeikan.co.jp/video/dvd_S_1117.html",
    "http://kaimeikan.co.jp/video/dvd_S_1117.html",
    "/video/dvd_S_1117.html",
    "dvd_S_1117",
    "S_1117",
    "s1117",
    "kaimeikan:S_1117",
  ];
  for (const ref of refs) {
    const work = await provider.fetchDetail(ref);
    assert.equal(work.externalId, "S_1117", `ref=${ref}`);
    assert.equal(work.title, "2008ベスト1 眼鏡親父編", `ref=${ref}`);
    assert.equal(work.runtime, 120);
    assert.equal(work.studio, "サムソンビデオ");
    // 简介必须取正文，而不是「ブックスマルの通信販売で購入する」白底格。
    assert.match(work.plot, /2008年発売DVDからタイプ別に編んだお得なベスト版。/);
    assert.match(work.plot, /5作品を収録しモデル18人で盛りだくさん!/);
    assert.ok(!work.plot.includes("ブックスマル"));
    assert.equal(work.coverUrl, "https://www.kaimeikan.co.jp/video/S_1117.jpg");
    assert.equal(work.raw.price, "6,600円（税込）");
  }

  const h = await provider.fetchDetail("H_305");
  assert.equal(h.code, "H_305");
  assert.equal(h.title, "でかまら爺ちゃん3");
  assert.equal(h.runtime, 115);
  assert.equal(h.studio, "豊漫ビデオ");
  assert.equal(h.coverUrl, "https://www.kaimeikan.co.jp/video/H_305.jpg");
  assert.match(h.plot, /爺ちゃんのでかまらはおいしくて気持ちいい!!/);
  assert.match(h.plot, /パート②「でかまらvsちびパパ」/);

  const wrappedObject = await provider.fetchDetail({ externalId: "H_305" });
  assert.equal(wrappedObject.title, "でかまら爺ちゃん3");
});

test("HTML 实体与 L 版封面：両刀兄貴&times;女ベスト → 両刀兄貴×女ベスト", async () => {
  const { provider } = makeProvider();
  const work = await provider.fetchDetail("https://www.kaimeikan.co.jp/video/DVD439.html");
  assert.equal(work.title, "両刀兄貴×女ベスト");
  assert.equal(work.originalTitle, "両刀兄貴×女ベスト");
  assert.equal(work.runtime, 120);
  assert.equal(work.studio, "サムソンビデオ");
  assert.equal(work.coverUrl, "https://www.kaimeikan.co.jp/video/DVD439L.jpg");
  assert.match(work.plot, /^収録タイトル\n\n『夫婦生活』『その男ノンケにつき』『変態現場監督』『乱恥タイム』/);
  assert.match(work.raw.price, /6,000円/);

  const byKeyword = await provider.search("両刀兄貴", { limit: 3 });
  assert.equal(byKeyword.length, 1);
  assert.equal(byKeyword[0].externalId, "DVD439");
  assert.equal(byKeyword[0].title, "両刀兄貴×女ベスト");
  assert.equal(byKeyword[0].raw.catalogSource, "video");
});

test("豊漫支线详情：HOMANVIDEO80 用总时长 79 分而非简介里的分集 39 分；旧页无 charset 也能解码", async () => {
  const { provider } = makeProvider();

  const modern = await provider.fetchDetail("HOMANVIDEO80");
  assert.equal(modern.externalId, "HOMANVIDEO80");
  assert.equal(modern.sourceUrl, "https://www.kaimeikan.co.jp/homan/video/homanvideo80.html");
  assert.equal(modern.title, "豊漫クラシックVol.8");
  assert.equal(modern.runtime, 79);
  assert.equal(modern.studio, "豊漫ビデオ");
  assert.equal(modern.coverUrl, "https://www.kaimeikan.co.jp/homan/video/hvdvd80L.jpg");
  assert.equal(modern.raw.price, "6300円");
  assert.match(modern.plot, /「快戯室～クルージングⅡ～」 39分/);
  assert.match(modern.plot, /「熱い滴り」 40分/);
  assert.match(modern.plot, /\n\n/);

  // homanvideo30 是旧式 IBM HomePage Builder 页面：无 meta charset、无响应头 charset，
  // 字节实际为 Shift_JIS，必须能自动识别，否则标题会乱码。
  const legacy = await provider.fetchDetail("/homan/video/homanvideo30.html");
  assert.equal(legacy.externalId, "HOMANVIDEO30");
  assert.equal(legacy.title, "豊漫コレクションVOL1");
  assert.equal(legacy.runtime, 90);
  assert.equal(legacy.studio, "豊漫ビデオ");
  assert.equal(legacy.coverUrl, "https://www.kaimeikan.co.jp/homan/video/hvdvd29M.jpg");
  assert.match(legacy.plot, /豊漫ビデオのベスト版/);
  assert.equal(legacy.raw.price, "6300円");
});

test("search 关键词：目录本地过滤后补详情、合并目录字段；目录详情缺失时保留摘要并标注错误", async () => {
  const { provider, calls } = makeProvider();
  const works = await provider.search("淫乱", { limit: 8 });
  assert.equal(works.length, 8);
  // 目录里大量「淫乱」作品详情 fixture 不存在 → 用搜索摘要降级，不编造字段。
  const fallback = works.find((work) => work.externalId === "H_292");
  assert.ok(fallback, "应包含目录摘要 H_292（淫乱穴親父2）");
  assert.equal(fallback.title, "淫乱穴親父2");
  assert.equal(fallback.runtime, 120);
  assert.equal(fallback.raw.catalogSource, "video");
  assert.equal(fallback.raw.modelAge, "50～70代");
  assert.match(fallback.raw.detailError, /HTTP 404/);
  assert.equal(fallback.raw.detailRestricted, undefined);

  // DVD613 的详情 fixture 存在：应补全简介/封面，并保留目录的 modelAge。
  const full = works.find((work) => work.externalId === "DVD613");
  assert.ok(full, "应包含可补全详情的 DVD613");
  assert.equal(full.title, "淫乱出張");
  assert.equal(full.raw.modelAge, "50代");
  assert.equal(full.raw.catalogSource, "video");
  assert.match(full.plot, /パート１『淫乱出張』/);
  assert.equal(full.coverUrl, "https://www.kaimeikan.co.jp/video/DVD613.jpg");
  assert.equal(full.raw.detailError, undefined);

  assert.equal(calls[0].path, "/video/index.html");
  assert.equal(calls[1].path, "/homan/video/homanvideolist01.html");
  assert.ok(calls.some((call) => call.path === "/video/DVD613.html"));
});

test("search 豊漫关键词：命中豊漫目录并从 /homan/video/ 补详情", async () => {
  const { provider } = makeProvider();
  const works = await provider.search("豊漫コレクション", { limit: 8 });
  assert.ok(works.length >= 1);
  const legacy = works.find((work) => work.externalId === "HOMANVIDEO30");
  assert.ok(legacy, "应命中 HOMANVIDEO30");
  assert.equal(legacy.title, "豊漫コレクションVOL1");
  assert.equal(legacy.raw.catalogSource, "homan");
  assert.equal(legacy.sourceUrl, "https://www.kaimeikan.co.jp/homan/video/homanvideo30.html");
  assert.equal(legacy.coverUrl, "https://www.kaimeikan.co.jp/homan/video/hvdvd29M.jpg");
  assert.equal(legacy.runtime, 90);
});

test("search 番号直查不读目录；不存在的番号 404 返回 []；空查询/limit=0 返回 []", async () => {
  const { provider, calls } = makeProvider();
  const direct = await provider.search("DVD613", { limit: 5 });
  assert.equal(direct.length, 1);
  assert.equal(direct[0].externalId, "DVD613");
  assert.equal(direct[0].title, "淫乱出張");
  assert.deepEqual(calls.map((call) => call.path), ["/video/DVD613.html"]);

  const missing = await provider.search("DVD999", { limit: 5 });
  assert.deepEqual(missing, []);

  assert.deepEqual(await provider.search("", { limit: 5 }), []);
  assert.deepEqual(await provider.search("   ", { limit: 5 }), []);
  assert.deepEqual(await provider.search("淫乱", { limit: 0 }), []);
  assert.deepEqual(await provider.search("淫乱", { limit: -3 }), []);
});

test("无结果与非法引用：清晰中文错误，不访问错误域名", async () => {
  const { provider, calls } = makeProvider();
  const noMatch = await provider.search("絶対に存在しない作品タイトルXYZ", { limit: 5 });
  assert.deepEqual(noMatch, []);

  await assert.rejects(() => provider.fetchDetail("DVD999"), (error) => {
    assert.equal(error.status, 404);
    assert.match(error.message, /海鳴館未找到作品：DVD999/);
    return true;
  });
  await assert.rejects(() => provider.fetchDetail("https://evil.example/video/DVD613.html"), /仅支持 kaimeikan\.co\.jp/);
  await assert.rejects(() => provider.fetchDetail("https://www.kaimeikan.co.jp/video/nope.html"), /无效的海鳴館作品引用/);
  await assert.rejects(() => provider.fetchDetail("/video/index.html"), /无效的海鳴館作品引用/);
  await assert.rejects(() => provider.fetchDetail("NOT_A_PRODUCT"), /无效的海鳴館作品引用/);
  await assert.rejects(() => provider.fetchDetail(""), /海鳴館需要作品番号或详情页 URL/);
  await assert.rejects(() => provider.fetchDetail(null), TypeError);
  await assert.rejects(() => provider.fetchDetail(undefined), TypeError);

  // 上述失败中只有 DVD999 触发过一次站内请求，未向其他域名发请求。
  assert.ok(calls.every((call) => call.url.startsWith("https://www.kaimeikan.co.jp/")));
});

test("缓存与副本隔离：同实例重复取详情只请求一次；返回对象改动不污染缓存；可注入共享 cache", async () => {
  const mock = createResponder();
  const cache = new Map();
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache });
  const first = await provider.fetchDetail("DVD613");
  first.title = "被调用方改写";
  first.sampleImages.push("https://example.invalid/x.jpg");
  first.raw.price = "0円";
  const second = await provider.fetchDetail("DVD613");
  assert.equal(second.title, "淫乱出張");
  assert.deepEqual(second.sampleImages, []);
  assert.equal(second.raw.price, "6,000円（税別）");
  assert.equal(mock.calls.length, 1);

  // 另一个 provider 实例复用同一缓存对象时不再请求。
  const provider2 = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache });
  const third = await provider2.fetchDetail("https://www.kaimeikan.co.jp/video/DVD613.html");
  assert.equal(third.title, "淫乱出張");
  assert.equal(mock.calls.length, 1);

  // 目录缓存：第二次关键词搜索不重复抓目录页。
  await provider.search("淫乱", { limit: 1 });
  const before = mock.calls.length;
  await provider.search("淫乱", { limit: 1 });
  const catalogCallsAfter = mock.calls.slice(before).filter((call) => call.path.endsWith("index.html") || call.path.endsWith("homanvideolist01.html"));
  assert.deepEqual(catalogCallsAfter, []);
});

test("限速与串行：同一实例请求间隔 ≥ delayMs，且并发调用不重叠", async () => {
  const mock = createResponder();
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 80 });
  const started = performance.now();
  const [a, b] = await Promise.all([provider.fetchDetail("DVD613"), provider.fetchDetail("S_1117")]);
  const elapsed = performance.now() - started;
  assert.equal(a.title, "淫乱出張");
  assert.equal(b.title, "2008ベスト1 眼鏡親父編");
  assert.equal(mock.calls.length, 2);
  assert.equal(mock.stats.maxActive, 1, "请求必须串行");
  assert.ok(mock.calls[1].startedAt - mock.calls[0].finishedAt >= 60, "两次请求之间应有约 80ms 间隔");
  assert.ok(elapsed >= 70, "总耗时应包含限速等待");
});

test("参数校验：delayMs/timeoutMs/fetchImpl/userAgent/cache 注入", async () => {
  assert.throws(() => createProvider({ delayMs: -1 }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0 }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: -5 }), RangeError);
  assert.throws(() => createProvider({ fetchImpl: "not a function" }), TypeError);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /baseUrl 不是有效 URL/);
  assert.throws(() => createProvider({ baseUrl: "ftp://www.kaimeikan.co.jp" }), /仅支持 http\/https/);

  const mock = createResponder();
  const provider = createProvider({
    fetchImpl: mock.fetchImpl,
    delayMs: 0,
    timeoutMs: 12345,
    userAgent: "KaimeiTest/1.0",
    cache: {
      store: new Map(),
      get(key) {
        return this.store.get(key);
      },
      set(key, value) {
        this.store.set(key, value);
      },
    },
  });
  // 自定义 fetch 的 headers 与 abort signal 都被传入。
  const original = mock.fetchImpl;
  let seenInit = null;
  const providerWithSpy = createProvider({
    fetchImpl: async (url, init) => {
      seenInit = init;
      return original(url, init);
    },
    delayMs: 0,
    userAgent: "KaimeiTest/1.0",
  });
  await providerWithSpy.fetchDetail("DVD613");
  assert.equal(seenInit.method, "GET");
  assert.equal(seenInit.headers["User-Agent"], "KaimeiTest/1.0");
  assert.ok(seenInit.headers.Accept.includes("text/html"));
  assert.equal(seenInit.redirect, "follow");
  assert.ok(seenInit.signal instanceof AbortSignal);

  const work = await provider.fetchDetail("DVD613");
  assert.equal(work.raw.price, "6,000円（税別）");
});

test("编码兜底：fetchImpl 返回已解码 UTF-8 字符串（页面 meta 仍写 Shift_JIS）不会二次乱码", async () => {
  const decoded = decodeShiftJis("video_DVD613.html");
  assert.ok(decoded.includes("淫乱出張"));
  const { provider } = makeProvider({
    "/video/DVD613.html": new Response(decoded, { status: 200, headers: { "content-type": "text/html" } }),
  });
  const work = await provider.fetchDetail("DVD613");
  assert.equal(work.title, "淫乱出張");
  assert.match(work.plot, /パート１『淫乱出張』/);
  assert.equal(work.runtime, 120);
});

test("入口/年龄页与详情页均公开可达：首页元数据与目录页路径无需 cookie 或登录", async () => {
  // 首页只有年龄说明和一道门；适配器不抓取首页，只用公开目录与详情路由。
  const entry = decodeShiftJis("index2.html");
  assert.ok(entry.includes("video/index.html"));
  assert.ok(entry.includes("homan/index.html"));

  const { provider, calls } = makeProvider();
  await provider.fetchDetail("DVD613");
  const call = calls[0];
  assert.equal(call.url, "https://www.kaimeikan.co.jp/video/DVD613.html");
  assert.ok(!call.url.includes("login"));
  assert.ok(!call.url.includes("captcha"));
});
