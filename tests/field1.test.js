import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/field1.js";

const fixtureText = (name) => readFileSync(new URL(`./fixtures/field1/${name}`, import.meta.url), "utf8");
const fixtureBytes = (name) => readFileSync(new URL(`./fixtures/field1/${name}`, import.meta.url));
const F = {
  search: fixtureText("search_athelete.html"),
  searchEmpty: fixtureText("search_empty.html"),
  ageGate: fixtureText("age_gate.html"),
  detail: fixtureText("detail_ath08d.html"),
  detailRelative: fixtureText("detail_relative.html"),
  detailVod: fixtureText("detail_vod.html"),
  detailDeb: fixtureText("detail_deb03d.html"),
};
const SJIS_BYTES = fixtureBytes("detail_sjis.html");

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" };
const WORK_KEYS = [
  "actors",
  "code",
  "coverUrl",
  "director",
  "externalId",
  "fanartUrl",
  "label",
  "originalTitle",
  "plot",
  "rating",
  "raw",
  "releaseDate",
  "runtime",
  "sampleImages",
  "series",
  "source",
  "sourceUrl",
  "studio",
  "tags",
  "title",
];

function htmlResponse(html, status = 200, statusText = undefined) {
  return new Response(html, { status, statusText, headers: HTML_HEADERS });
}

function bytesResponse(bytes, contentType, status = 200) {
  return new Response(bytes, { status, headers: { "content-type": contentType } });
}

function slugFromUrl(url) {
  const match = /\/item\/itemgenre\/[^/]+\/[^/]+\/([^/]+)\/?$/.exec(new URL(String(url)).pathname);
  return match ? decodeURIComponent(match[1]) : "";
}

/** 记录每次请求的时间、并发数与参数；fixture 全部从本地读取。 */
function createResponder(routes = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const call = {
      url: String(url),
      method: init.method || "GET",
      headers: init.headers || {},
      startedAt: performance.now(),
      finishedAt: null,
    };
    calls.push(call);
    stats.active += 1;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    try {
      if (routes.latencyMs) await new Promise((resolve) => setTimeout(resolve, routes.latencyMs));
      let result;
      if (typeof routes.respond === "function") {
        result = await routes.respond(target, call, calls.length - 1);
      } else if (target.searchParams.has("s")) {
        const keyword = target.searchParams.get("s");
        result = typeof routes.search === "function" ? routes.search(keyword, target, call) : routes.search;
      } else {
        const slug = slugFromUrl(target.href);
        if (slug) {
          result = typeof routes.details === "function" ? routes.details(slug, target, call) : routes.details?.[slug];
        }
      }
      if (result === null || result === undefined) {
        return htmlResponse("<html><body>not found</body></html>", 404, "Not Found");
      }
      if (result && result.__bytes) return bytesResponse(result.__bytes, result.contentType);
      if (typeof result === "string") return htmlResponse(result);
      return result;
    } finally {
      call.finishedAt = performance.now();
      stats.active -= 1;
    }
  }
  return { fetchImpl, calls, stats };
}

function makeProvider(routes, options = {}) {
  const mock = createResponder(routes);
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, ...options });
  return { provider, ...mock };
}

test("info 与 supportsUrl：官方来源元数据、仅接受 field1.co.jp / www.field1.co.jp", () => {
  assert.equal(info.id, "field1");
  assert.equal(info.name, "FIELD EXPRESS");
  assert.equal(info.homepage, "https://field1.co.jp/");
  assert.equal(info.mode, "按需查询");
  assert.equal(info.kind, "official");
  assert.deepEqual([...info.hosts], ["field1.co.jp", "www.field1.co.jp"]);
  assert.ok(info.description.length > 0);
  for (const prefix of ["ATH", "SSR", "DEB", "NPG", "STJ", "SPK", "NSS", "EXPD", "V6", "SS", "HM"]) {
    assert.ok(info.codePrefixes.includes(prefix), `codePrefixes 应包含 ${prefix}`);
  }
  assert.ok(Array.isArray(info.titleKeywords) && info.titleKeywords.length > 0);

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");
  assert.equal(provider.supportsUrl, supportsUrl);

  for (const url of [
    "https://field1.co.jp/",
    "http://www.field1.co.jp/",
    "https://www.field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/?entered=true",
    "https://FIELD1.CO.JP/?s=ATHELETE",
    "http://field1.co.jp:8080/item/itemgenre/sell-movie/mv-ath/ath08mv_07/",
    new URL("https://field1.co.jp/?entered=true"),
  ]) {
    assert.equal(supportsUrl(url), true, `应接受 ${String(url)}`);
  }
  for (const url of [
    "https://sub.field1.co.jp/",
    "https://field1.co.jp.evil.example/",
    "https://evil-field1.co.jp/",
    "https://evil.example/?next=https://field1.co.jp/",
    "https://field1.co.jp@evil.example/",
    "https://user:pass@field1.co.jp/",
    "ftp://field1.co.jp/",
    "javascript:alert(1)",
    "/item/itemgenre/sell-dvd/dvd-ath/ath08d/",
    "field1.co.jp",
    "not a url",
    "",
    null,
    undefined,
    123,
  ]) {
    assert.equal(supportsUrl(url), false, `应拒绝 ${String(url)}`);
  }
});

test("normalizeCode 归一化大小写/全角并去掉销售后缀，保留站内 slug 下划线", () => {
  assert.equal(normalizeCode("ath08d"), "ATH08D");
  assert.equal(normalizeCode("ＡＴＨ－０８Ｄ"), "ATH-08D");
  assert.equal(normalizeCode("ath08d_DVD"), "ATH08D");
  assert.equal(normalizeCode("ath08d-BD"), "ATH08D");
  assert.equal(normalizeCode("ath08d_BLURAY"), "ATH08D");
  assert.equal(normalizeCode("ath08d_DOWNLOAD"), "ATH08D");
  assert.equal(normalizeCode("ath08mv_07"), "ATH08MV_07");
  assert.equal(normalizeCode("【ath08d】"), "ATH08D");
  assert.equal(normalizeCode(""), "");
});

test("fetchDetail(ATH-08D)：解析完整 NormalizedWork、实体、封面与样例图", async () => {
  const mock = makeProvider({ details: { ath08d: F.detail } }, { userAgent: "GVScraper-Test/1.0" });
  const work = await mock.provider.fetchDetail("ATH-08D");

  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
  assert.equal(mock.calls[0].method, "GET");
  assert.equal(mock.calls[0].headers["User-Agent"], "GVScraper-Test/1.0");
  assert.equal(mock.calls[0].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(mock.stats.maxActive, 1);

  assert.deepEqual(Object.keys(work).sort(), WORK_KEYS);
  assert.equal(work.source, "field1");
  assert.equal(work.externalId, "ath08d");
  assert.equal(work.sourceUrl, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
  assert.equal(work.code, "ATH08D");
  assert.equal(work.title, "ATHELETE８［この選手が喘ぎ悶えて暴発する瞬間!!］");
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.releaseDate, null);
  assert.equal(work.runtime, 160);
  assert.equal(work.studio, "FIELD EXPRESS");
  assert.equal(work.label, "ACTIVE");
  assert.equal(work.series, "Athlete-アスリート");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://field1.co.jp/active2/wp-content/uploads/2026/01/pkg_ath_08.jpg");
  assert.equal(work.fanartUrl, "https://field1.co.jp/active2/wp-content/uploads/2026/02/ath08_gallery_002.jpg");
  assert.deepEqual(work.sampleImages, [
    "https://field1.co.jp/active2/wp-content/uploads/2026/02/ath08_gallery_002.jpg",
    "https://field1.co.jp/active2/wp-content/uploads/2026/02/ath08_gallery_004.jpg",
    "https://field1.co.jp/active2/wp-content/uploads/2026/02/ath08_gallery_005.jpg",
    "https://field1.co.jp/active2/wp-content/uploads/2026/02/ath08_gallery_006.jpg",
    "https://field1.co.jp/active2/wp-content/uploads/2026/02/ath08_gallery_007.jpg",
  ]);
  assert.deepEqual(work.actors, [], "公开页没有演员字段，保持空数组");
  assert.deepEqual(work.tags, [], "公开页没有标签字段，保持空数组");
  assert.ok(work.plot.startsWith("顔、体ともに文句無しのオール10代現役アスリート7名を収録！"));
  assert.ok(work.plot.endsWith("必見間違いナシの「アスリート８」"));
  assert.doesNotMatch(work.plot, /収録時間|&nbsp;|<\/?[a-z]|&lt;br/i);
  assert.equal(work.raw.listing, "detail");
  assert.equal(work.raw.category, "dvd-ath");
  assert.equal(work.raw.mediaType, "DVD");
  assert.equal(work.raw.itemName, "【DVD】アスリート８");
  assert.equal(work.raw.itemCode, "Athlete 8");
  assert.equal(work.raw.priceText, "¥8,400 ¥6,000");
  assert.equal(work.raw.stock, "入荷待ち");
  assert.equal(work.raw.actorsPublished, false);
  assert.equal(work.raw.tagsPublished, false);
  assert.deepEqual(work.raw.missingFields, ["releaseDate", "actors", "tags", "director"]);
});

test("fetchDetail(详情 URL)：接受 www 域名的绝对 URL，输出站内规范 URL", async () => {
  const mock = makeProvider({ details: { ath08d: F.detail } });
  const work = await mock.provider.fetchDetail(
    "https://www.field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/?entered=true&utm_source=test#gallery",
  );
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
  assert.equal(work.externalId, "ath08d");
  assert.equal(work.sourceUrl, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
});

test("search(关键词)：解析站内搜索结果、补全详情，详情失败时保留真实搜索线索", async () => {
  // ath07d 的详情页故意返回 404，验证回退到搜索卡片字段。
  const mock = makeProvider({ search: F.search, details: { ath08d: F.detail } });
  const works = await mock.provider.search("ATHELETE", { limit: 2 });

  assert.equal(mock.calls.length, 3);
  assert.equal(mock.calls[0].url, "https://field1.co.jp/?s=ATHELETE");
  assert.equal(mock.calls[1].url, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
  assert.equal(mock.calls[2].url, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath07d/");
  assert.equal(mock.stats.maxActive, 1);

  assert.equal(works.length, 2);
  assert.equal(works[0].externalId, "ath08d");
  assert.equal(works[0].title, "ATHELETE８［この選手が喘ぎ悶えて暴発する瞬間!!］");
  assert.equal(works[0].runtime, 160);

  const fallback = works[1];
  assert.equal(fallback.externalId, "ath07d");
  assert.equal(fallback.source, "field1");
  assert.equal(fallback.code, "ATH07D");
  assert.equal(fallback.title, "ATHELETE７［極上ラガーマンの絶品の巨根を食す!!］");
  assert.equal(fallback.sourceUrl, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath07d/");
  assert.equal(fallback.coverUrl, "https://field1.co.jp/active2/wp-content/uploads/2026/01/pkg_ath_07.jpg");
  assert.equal(fallback.series, "Athlete-アスリート");
  assert.deepEqual(fallback.sampleImages, []);
  assert.equal(fallback.raw.listing, "search");
  assert.match(fallback.raw.detailError, /未找到作品：ath07d/);
  assert.deepEqual(Object.keys(fallback).sort(), WORK_KEYS);
});

test("search(番号)：站内不索引 slug，纯番号按 slug 模式直连详情且不请求搜索页", async () => {
  const mock = makeProvider({ details: { ath08d: F.detail } }, { userAgent: "GVScraper-Test/1.0" });
  const works = await mock.provider.search("ATH-08D", { limit: 8 });
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
  assert.equal(works.length, 1);
  assert.equal(works[0].externalId, "ath08d");
  assert.equal(works[0].code, "ATH08D");
  assert.equal(works[0].title, "ATHELETE８［この選手が喘ぎ悶えて暴発する瞬間!!］");

  const vodMock = makeProvider({ details: { ath08mv_07: F.detailVod } });
  const vodWorks = await vodMock.provider.search("ath08mv_07", { limit: 1 });
  assert.equal(vodMock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-movie/mv-ath/ath08mv_07/");
  assert.equal(vodWorks[0].externalId, "ath08mv_07");

  const vodHyphenMock = makeProvider({ details: { ath08mv_07: F.detailVod } });
  const vodHyphenWorks = await vodHyphenMock.provider.search("ATH08MV-07", { limit: 1 });
  assert.equal(vodHyphenMock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-movie/mv-ath/ath08mv_07/");
  assert.equal(vodHyphenWorks[0].externalId, "ath08mv_07");
});

test("search 无结果、空关键词、limit=0：返回 [] 且不编造作品", async () => {
  const mock = makeProvider({ search: F.searchEmpty });
  assert.deepEqual(await mock.provider.search("zzzznonexistentzzzz", { limit: 8 }), []);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://field1.co.jp/?s=zzzznonexistentzzzz");

  const quiet = makeProvider({ search: F.search });
  assert.deepEqual(await quiet.provider.search("", { limit: 8 }), []);
  assert.deepEqual(await quiet.provider.search("   ", { limit: 8 }), []);
  assert.deepEqual(await quiet.provider.search("ATHELETE", { limit: 0 }), []);
  assert.deepEqual(await quiet.provider.search("ATHELETE", { limit: -1 }), []);
  assert.equal(quiet.calls.length, 0);
});

test("缓存：重复查询不重复请求，返回副本互不污染", async () => {
  const mock = makeProvider({ search: F.search, details: { ath08d: F.detail } });
  const first = await mock.provider.search("ATHELETE", { limit: 1 });
  assert.equal(mock.calls.length, 2);
  const second = await mock.provider.search("ATHELETE", { limit: 1 });
  assert.equal(mock.calls.length, 2, "搜索页与详情页都应命中缓存");
  assert.deepEqual(second[0], first[0]);

  first[0].title = "被调用方修改";
  first[0].sampleImages.push("https://example.invalid/x.jpg");
  first[0].raw.missingFields.push("mutated");
  const third = await mock.provider.search("ATHELETE", { limit: 1 });
  assert.equal(third[0].title, "ATHELETE８［この選手が喘ぎ悶えて暴発する瞬間!!］");
  assert.equal(third[0].sampleImages.length, 5);
  assert.ok(!third[0].raw.missingFields.includes("mutated"));
  assert.equal(mock.calls.length, 2);
});

test("VOD 详情：解析规格表、年份与时长，识别 mv-* 分类", async () => {
  const mock = makeProvider({ details: { ath08mv_07: F.detailVod } });
  const work = await mock.provider.fetchDetail("ATH08MV_07");

  assert.equal(mock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-movie/mv-ath/ath08mv_07/");
  assert.equal(work.externalId, "ath08mv_07");
  assert.equal(work.code, "ATH08MV_07");
  assert.equal(work.title, "ATHELETE８［Model No.07］");
  assert.equal(work.runtime, 28);
  assert.equal(work.releaseDate, null, "只有年份，不能拼造 YYYY-MM-DD");
  assert.equal(work.raw.releaseDateText, "2005年");
  assert.equal(work.raw.releaseYear, "2005");
  assert.equal(work.raw.mediaType, "VOD");
  assert.equal(work.raw.status, "準備中");
  assert.equal(work.raw.category, "mv-ath");
  assert.equal(work.series, "Athlete-アスリート");
  assert.equal(work.coverUrl, "https://field1.co.jp/active2/wp-content/uploads/2026/01/gallery_sorry.jpg");
  assert.deepEqual(work.sampleImages, []);
  assert.deepEqual(work.raw.vodSpec.headers, ["発売日", "再生時間", "仕様", "解像度", "ファイル容量"]);
  assert.equal(work.raw.vodSpec.values[1], "0:28:17");
  assert.ok(work.plot.startsWith("［178cm×76kg 18歳 サッカー部］"));
  assert.ok(!work.plot.includes("収録時間"));
  assert.ok(work.raw.missingFields.includes("releaseDate"));
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, []);

  // 旧作动画面（nss/v6/expd/ss/hm 等）的 slug 形态，统一在 mv-other。
  const legacyMock = makeProvider({ details: { nssmv_all: F.detailVod } });
  await legacyMock.provider.fetchDetail("NSSMV_ALL");
  assert.equal(legacyMock.calls.length, 1);
  assert.equal(legacyMock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-movie/mv-other/nssmv_all/");

  const legacySearchMock = makeProvider({ details: { nssmv_all: F.detailVod } });
  const legacySearchWorks = await legacySearchMock.provider.search("NSSMV_ALL", { limit: 1 });
  assert.equal(legacySearchMock.calls.length, 1);
  assert.equal(legacySearchWorks[0].externalId, "nssmv_all");
});

test("实体解码与剧情分段：DEBUT 详情标题中的 &#038; 转为 &", async () => {
  const mock = makeProvider({ details: { deb03d: F.detailDeb } });
  const work = await mock.provider.fetchDetail("DEB03D");
  assert.equal(work.title, "DEBUT Vol.03［Pick Up Model-SATOSHI & SATORU］");
  assert.ok(!work.title.includes("&#038;"));
  assert.equal(work.code, "DEB03D");
  assert.equal(work.series, "DEBUT-デビュー");
  assert.equal(work.runtime, 160);
  assert.ok(work.plot.startsWith("第三弾はピックアップモデル「サトシ君」・「サトル君」をはじめ"));
  assert.equal(work.coverUrl, "https://field1.co.jp/active2/wp-content/uploads/2026/01/pkg_deb_03.jpg");
});

test("相对 URL：封面、样例图按详情页 URL 转为绝对地址", async () => {
  const mock = makeProvider({ details: { ath08d: F.detailRelative } });
  const work = await mock.provider.fetchDetail("ATH08D");
  assert.equal(work.coverUrl, "https://field1.co.jp/active2/wp-content/uploads/2026/01/pkg_ath_08.jpg");
  assert.equal(work.sampleImages.length, 5);
  assert.equal(work.sampleImages[0], "https://field1.co.jp/active2/wp-content/uploads/2026/02/ath08_gallery_002.jpg");
  assert.ok(work.sampleImages.every((url) => url.startsWith("https://field1.co.jp/active2/")));
});

test("编码：按响应头与 meta charset 解码 Shift_JIS/CP932", async () => {
  // 1) 响应头声明 Shift_JIS。
  const headerMock = makeProvider({
    details: { ath08d: { __bytes: SJIS_BYTES, contentType: "text/html; charset=Shift_JIS" } },
  });
  const headerWork = await headerMock.provider.fetchDetail("ATH08D");
  assert.equal(headerWork.title, "アスリート８［シフトJIS試験］");
  assert.equal(headerWork.runtime, 160);
  assert.ok(headerWork.plot.includes("顔、体ともに文句無しのオール10代現役アスリート7名を収録！"));
  assert.equal(headerWork.coverUrl, "https://field1.co.jp/active2/wp-content/uploads/2026/01/pkg_ath_08.jpg");

  // 2) 响应头不带 charset，回退读取 <meta charset="Shift_JIS">。
  const metaMock = makeProvider({
    details: { ath08d: { __bytes: SJIS_BYTES, contentType: "text/html" } },
  });
  const metaWork = await metaMock.provider.fetchDetail("ATH08D");
  assert.equal(metaWork.title, "アスリート８［シフトJIS試験］");
  assert.ok(metaWork.plot.includes("現役アスリート7名を収録"));
});

test("年龄确认页：搜索结果页若被年龄门拦截，自动带 entered=true 重试一次", async () => {
  const mock = makeProvider({
    respond: (target) => {
      if (target.searchParams.has("s")) {
        return target.searchParams.has("entered") ? F.search : F.ageGate;
      }
      return slugFromUrl(target.href) === "ath08d" ? F.detail : null;
    },
  });
  const works = await mock.provider.search("ATHELETE", { limit: 1 });
  assert.equal(mock.calls.length, 3);
  assert.equal(mock.calls[0].url, "https://field1.co.jp/?s=ATHELETE");
  assert.equal(mock.calls[1].url, "https://field1.co.jp/?s=ATHELETE&entered=true");
  assert.equal(mock.calls[2].url, "https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
  assert.equal(works.length, 1);
  assert.equal(works[0].title, "ATHELETE８［この選手が喘ぎ悶えて暴発する瞬間!!］");
});

test("不存在的编号/错误输入：清晰中文错误，不发起无谓请求", async () => {
  const mock = makeProvider({});
  await assert.rejects(() => mock.provider.fetchDetail("zzzz9999x"), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.code, "FIELD1_NOT_FOUND");
    assert.match(error.message, /FIELD EXPRESS 未找到作品：zzzz9999x/);
    return true;
  });
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://field1.co.jp/item/itemgenre/sell-dvd/other/zzzz9999x/");

  const before = mock.calls.length;
  await assert.rejects(() => mock.provider.fetchDetail(""), /需要作品编号或详情页 URL/);
  await assert.rejects(() => mock.provider.fetchDetail(undefined), TypeError);
  await assert.rejects(() => mock.provider.fetchDetail(null), TypeError);
  await assert.rejects(() => mock.provider.fetchDetail(123), TypeError);
  await assert.rejects(() => mock.provider.fetchDetail("!!!"), /无效的 FIELD EXPRESS 作品编号/);
  await assert.rejects(
    () => mock.provider.fetchDetail("https://evil.example/item/itemgenre/sell-dvd/dvd-ath/ath08d/"),
    /仅支持 field1\.co\.jp/,
  );
  await assert.rejects(
    () => mock.provider.fetchDetail("ftp://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/"),
    /仅支持 field1\.co\.jp/,
  );
  await assert.rejects(() => mock.provider.fetchDetail("https://field1.co.jp/foo"), /仅支持 \/item\/itemgenre/);
  assert.equal(mock.calls.length, before, "非法引用不应访问网络");
});

test("限速与串行：同一实例内请求串行且有间隔", async () => {
  const mock = makeProvider({ search: F.search, details: { ath08d: F.detail }, latencyMs: 5 }, { delayMs: 45 });
  const [work, works] = await Promise.all([
    mock.provider.fetchDetail("ATH08D"),
    mock.provider.search("ATHELETE", { limit: 1 }),
  ]);
  assert.equal(work.externalId, "ath08d");
  assert.equal(works[0].externalId, "ath08d");
  assert.equal(mock.stats.maxActive, 1, "请求必须串行");
  assert.equal(mock.calls.length, 2, "详情已缓存，search 只再取搜索页");

  let lastFinished = null;
  for (const call of mock.calls) {
    if (lastFinished !== null) {
      const gap = call.startedAt - lastFinished;
      assert.ok(gap >= 30, `相邻请求间隔应接近 delayMs=45，实际 ${gap.toFixed(1)}ms`);
    }
    lastFinished = call.finishedAt;
  }
});

test("参数校验与 baseUrl 处理", () => {
  const okFetch = async () => htmlResponse("");
  assert.throws(() => createProvider({ fetchImpl: okFetch, delayMs: -1 }), /delayMs/);
  assert.throws(() => createProvider({ fetchImpl: okFetch, delayMs: "abc" }), /delayMs/);
  assert.throws(() => createProvider({ fetchImpl: okFetch, timeoutMs: 0 }), /timeoutMs/);
  assert.throws(() => createProvider({ fetchImpl: okFetch, timeoutMs: -5 }), /timeoutMs/);
  assert.throws(() => createProvider({ fetchImpl: null }), /fetchImpl/);
  assert.throws(() => createProvider({ fetchImpl: okFetch, baseUrl: "ftp://field1.co.jp/" }), /baseUrl 仅支持/);
  assert.throws(() => createProvider({ fetchImpl: okFetch, baseUrl: "not a url" }), /baseUrl 不是有效 URL/);

  // 自定义 www baseUrl：详情请求与 sourceUrl 都使用该来源；www 域名同样被 supportsUrl 接受。
  const mock = makeProvider({ details: { ath08d: F.detail } }, { baseUrl: "https://www.field1.co.jp/" });
  return mock.provider.fetchDetail("ATH08D").then((work) => {
    assert.equal(work.sourceUrl, "https://www.field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
    assert.equal(mock.calls[0].url, "https://www.field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/");
  });
});
