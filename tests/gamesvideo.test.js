import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/gamesvideo.js";

const fixtureBytes = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/gamesvideo/${name}`, import.meta.url)));
const fixtureText = (name) => readFileSync(new URL(`./fixtures/gamesvideo/${name}`, import.meta.url), "utf8");

const F = {
  searchHnk190: fixtureText("search_hnk190.html"),
  searchActor: fixtureText("search_actor.html"),
  searchShinjin: fixtureText("search_shinjin.html"),
  searchWig390: fixtureText("search_wig390.html"),
  searchEmpty: fixtureText("search_empty.html"),
  detailHnk190: fixtureText("detail_hnk190.html"),
  detailWig390: fixtureText("detail_wig390.html"),
  detailHnk025: fixtureText("detail_hnk025.html"),
};

const HTML_HEADERS = { "content-type": "text/html; charset=UTF-8" };

function htmlResponse(body, { status = 200, statusText = "", contentType = "text/html; charset=UTF-8" } = {}) {
  return new Response(body, { status, statusText, headers: { "content-type": contentType } });
}

function makeResponse(entry) {
  if (entry === undefined || entry === null) {
    return htmlResponse("<html><body>not found</body></html>", { status: 404, statusText: "Not Found" });
  }
  if (typeof entry === "string" || entry instanceof Uint8Array || Buffer.isBuffer(entry)) return htmlResponse(entry);
  if (typeof entry === "object" && entry.body !== undefined) return htmlResponse(entry.body, entry);
  return htmlResponse(String(entry));
}

/** 记录每次请求的时间、并发数与参数；fixture 全部从本地读取，不访问外网。 */
function createResponder(routes = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const call = {
      url: String(url),
      method: init.method || "GET",
      headers: init.headers || {},
      hasSignal: Boolean(init.signal),
      startedAt: performance.now(),
      finishedAt: null,
    };
    calls.push(call);
    stats.active += 1;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    try {
      await Promise.resolve();
      let entry;
      if (target.pathname === "/search.php") {
        const keyword = target.searchParams.get("s");
        entry = typeof routes.search === "function" ? routes.search(keyword, target) : routes.search;
      } else if (target.pathname === "/dvd_detail.php") {
        const code = target.searchParams.get("code");
        entry = typeof routes.details === "function" ? routes.details(code, target) : routes.details?.[code];
      }
      return makeResponse(entry);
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

test("info 与 supportsUrl 仅接受 games-video.co.jp 两个官方主机", () => {
  assert.equal(info.id, "games_video");
  assert.equal(info.name, "GAMES VIDEO");
  assert.equal(info.homepage, "https://www.games-video.co.jp/");
  assert.equal(info.kind, "official");
  assert.equal(info.mode, "按需查询");
  assert.ok(info.description.length > 0);
  assert.deepEqual([...info.hosts], ["www.games-video.co.jp", "games-video.co.jp"]);
  assert.deepEqual(
    [...info.codePrefixes],
    ["HNK", "WIG", "CLC", "VGG", "URG", "STG", "GMS", "MST", "PLD"],
  );
  assert.equal(Object.isFrozen(info), true);
  assert.equal(Object.isFrozen(info.hosts), true);

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");

  for (const url of [
    "https://www.games-video.co.jp/dvd_detail.php?code=HNK-190",
    "http://www.games-video.co.jp/dvd_detail.php?code=WIG-390",
    "https://games-video.co.jp/",
    "https://GAMES-VIDEO.CO.JP/dvd_index.php",
    "http://www.games-video.co.jp:8080/search.php?s=HNK-190",
    new URL("https://www.games-video.co.jp/dvd_detail.php?code=HNK-025"),
  ]) {
    assert.equal(supportsUrl(url), true, `应接受 ${String(url)}`);
  }
  for (const url of [
    "https://sub.games-video.co.jp/dvd_detail.php?code=HNK-190",
    "https://games-video.co.jp.evil.example/dvd_detail.php?code=HNK-190",
    "https://evilgames-video.co.jp/",
    "https://evil.example/?next=https://www.games-video.co.jp/",
    "https://www.games-video.co.jp@evil.example/",
    "https://user:pass@www.games-video.co.jp/dvd_detail.php?code=HNK-190",
    "ftp://www.games-video.co.jp/dvd_detail.php?code=HNK-190",
    "javascript:alert(1)",
    "/dvd_detail.php?code=HNK-190",
    "www.games-video.co.jp/dvd_detail.php?code=HNK-190",
    "not a url",
    "",
    null,
    undefined,
    123,
  ]) {
    assert.equal(supportsUrl(url), false, `应拒绝 ${String(url)}`);
  }
});

test("normalizeCode 去掉销售载体后缀并大写；createProvider 校验选项", () => {
  assert.equal(normalizeCode("hnk-190"), "HNK-190");
  assert.equal(normalizeCode("HNK-190_DVD"), "HNK-190");
  assert.equal(normalizeCode("wig-390_BD"), "WIG-390");
  assert.equal(normalizeCode("WIG-390_Blu-ray"), "WIG-390");
  assert.equal(normalizeCode("WIG-390_DVD_EXTRA"), "WIG-390_DVD_EXTRA");
  assert.equal(normalizeCode("  gms-049 "), "GMS-049");
  assert.equal(normalizeCode(""), "");

  const fetchImpl = async () => htmlResponse("");
  assert.throws(() => createProvider({ delayMs: -1, fetchImpl }), RangeError);
  assert.throws(() => createProvider({ delayMs: "abc", fetchImpl }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0, fetchImpl }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: -5, fetchImpl }), RangeError);
  assert.throws(() => createProvider({ fetchImpl: null }), TypeError);
  assert.throws(() => createProvider({ fetchImpl, baseUrl: "ftp://www.games-video.co.jp" }), /仅支持 http\/https/);
  assert.throws(() => createProvider({ fetchImpl, baseUrl: "not a url" }), /不是有效 URL/);
});

test("search HNK-190：先搜列表再取详情，真实页面字段完整解析", async () => {
  const mock = makeProvider(
    { search: F.searchHnk190, details: { "HNK-190": F.detailHnk190 } },
    { userAgent: "GVScraper-Test/1.0" },
  );
  const works = await mock.provider.search("HNK-190", { limit: 8 });

  assert.deepEqual(mock.calls.map((call) => call.url), [
    "https://www.games-video.co.jp/search.php?s=HNK-190&fromSearch=on",
    "https://www.games-video.co.jp/dvd_detail.php?code=HNK-190",
  ]);
  assert.equal(mock.calls[0].method, "GET");
  assert.equal(mock.calls[0].headers["User-Agent"], "GVScraper-Test/1.0");
  assert.equal(mock.calls[0].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(mock.calls[0].hasSignal, true);
  assert.equal(mock.stats.maxActive, 1);

  assert.equal(works.length, 1);
  const work = works[0];
  assert.equal(work.source, "games_video");
  assert.equal(work.externalId, "HNK-190");
  assert.equal(work.code, "HNK-190");
  assert.equal(work.sourceUrl, "https://www.games-video.co.jp/dvd_detail.php?code=HNK-190");
  assert.equal(work.title, "MOTONARI〜第四集〜");
  assert.equal(work.originalTitle, "MOTONARI〜第四集〜");
  assert.equal(work.releaseDate, "2026-10-16");
  assert.equal(work.runtime, 235);
  assert.equal(work.studio, "HUNK VIDEO");
  assert.equal(work.label, "HUNK VIDEO");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://www.games-video.co.jp/product/l/hnk-190.jpg");
  assert.equal(work.fanartUrl, "https://www.games-video.co.jp/product/thumb_b/HNK-190/1.jpg");
  assert.equal(work.sampleImages.length, 48);
  assert.equal(work.sampleImages[0], "https://www.games-video.co.jp/product/thumb_b/HNK-190/1.jpg");
  assert.equal(work.sampleImages[47], "https://www.games-video.co.jp/product/thumb_b/HNK-190/48.jpg");
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, [
    "生掘り",
    "巨根",
    "複数",
    "美尻",
    "顔射",
    "マッチョ",
    "スーツ",
    "アスリート",
    "ブリーフ",
    "HUNK VIDEO",
  ]);
  assert.ok(
    work.plot.startsWith(
      "動画配信サイト「MEGA HUNKCHANNEL」で話題の大人気シリーズ「MOTONARI」のDVD化第四弾が遂に登場!!\n第四集は、",
    ),
  );
  assert.ok(work.plot.includes("\n\n【収録内容】\n\n"));
  assert.ok(work.plot.includes("松永文生の乱(みだれ)。"));
  assert.ok(!work.plot.includes("<"), "plot 不应残留 HTML 标签");
  assert.deepEqual(work.raw, { code: "HNK-190", label: "HUNK VIDEO", media: "DVD" });
});

test("search 番号归一：HNK190 / hnk_190 会把查询改成站内写法 HNK-190", async () => {
  for (const query of ["HNK190", "hnk190", "hnk_190", "HNK-190"]) {
    const mock = makeProvider(
      { search: (keyword) => (keyword === "HNK-190" ? F.searchHnk190 : F.searchEmpty), details: { "HNK-190": F.detailHnk190 } },
    );
    const works = await mock.provider.search(query, { limit: 1 });
    assert.equal(mock.calls[0].url, "https://www.games-video.co.jp/search.php?s=HNK-190&fromSearch=on", query);
    assert.equal(works.length, 1, query);
    assert.equal(works[0].code, "HNK-190", query);
    assert.equal(works[0].title, "MOTONARI〜第四集〜", query);
  }
});

test("search 日文演员名：URL 编码正确，列表与详情串行补全", async () => {
  const mock = makeProvider({ search: F.searchActor, details: { "HNK-190": F.detailHnk190 } });
  const works = await mock.provider.search("滝川雄斗", { limit: 3 });

  assert.equal(
    mock.calls[0].url,
    "https://www.games-video.co.jp/search.php?s=%E6%BB%9D%E5%B7%9D%E9%9B%84%E6%96%97&fromSearch=on",
  );
  assert.equal(mock.calls[1].url, "https://www.games-video.co.jp/dvd_detail.php?code=HNK-190");
  assert.equal(mock.calls.length, 2);
  assert.equal(mock.stats.maxActive, 1);
  assert.deepEqual(works.map((work) => work.code), ["HNK-190"]);
  assert.equal(works[0].title, "MOTONARI〜第四集〜");
});

test("search 多结果排序：标题命中的 WIG-364 排第一；详情 404 时回退列表线索", async () => {
  const route = (keyword) => {
    if (keyword === "リーマンずラブ ５" || keyword === "WIG-364") return F.searchShinjin;
    return F.searchEmpty;
  };
  const mock = makeProvider({ search: route });
  const works = await mock.provider.search("リーマンずラブ ５", { limit: 3 });

  assert.equal(mock.calls.length, 4, "列表 1 次 + 排序后前 3 条详情各 1 次");
  assert.deepEqual(works.map((work) => work.code), ["WIG-364", "WIG-382", "WIG-349"]);
  assert.equal(works[0].title, "リーマンずラブ ５");
  assert.equal(mock.stats.maxActive, 1);
  for (const work of works) {
    assert.match(work.raw.detailError, /HTTP 404/);
    assert.equal(work.plot, "");
    assert.equal(work.releaseDate, null);
    assert.equal(work.runtime, null);
    assert.deepEqual(work.actors, []);
    assert.deepEqual(work.tags, []);
    assert.equal(work.externalId, work.code);
    assert.equal(work.sourceUrl, `https://www.games-video.co.jp/dvd_detail.php?code=${work.code}`);
    assert.match(work.coverUrl, /^https:\/\/www\.games-video\.co\.jp\/product\/pickup\/[a-z0-9-]+\.jpg$/);
  }
  assert.equal(works[0].coverUrl, "https://www.games-video.co.jp/product/pickup/wig-364.jpg");

  const byCode = makeProvider({ search: route });
  const [top] = await byCode.provider.search("WIG-364", { limit: 1 });
  assert.equal(top.code, "WIG-364");
  assert.equal(byCode.calls[0].url, "https://www.games-video.co.jp/search.php?s=WIG-364&fromSearch=on");
  assert.equal(byCode.calls.length, 2);
});

test("无结果/空查询/limit 边界：不编造，番号查询失败时回退原始写法", async () => {
  const empty = makeProvider({ search: F.searchEmpty });
  assert.deepEqual(await empty.provider.search("ZZZZQQQQ", { limit: 3 }), []);
  assert.equal(empty.calls.length, 1);
  assert.equal(empty.calls[0].url, "https://www.games-video.co.jp/search.php?s=ZZZZQQQQ&fromSearch=on");

  const variants = makeProvider({ search: F.searchEmpty });
  assert.deepEqual(await variants.provider.search("HNK999", { limit: 3 }), []);
  assert.deepEqual(variants.calls.map((call) => call.url), [
    "https://www.games-video.co.jp/search.php?s=HNK-999&fromSearch=on",
    "https://www.games-video.co.jp/search.php?s=HNK999&fromSearch=on",
  ]);

  const noQuery = makeProvider({ search: F.searchEmpty });
  assert.deepEqual(await noQuery.provider.search("", { limit: 3 }), []);
  assert.deepEqual(await noQuery.provider.search("   "), []);
  assert.deepEqual(await noQuery.provider.search(undefined), []);
  assert.deepEqual(await noQuery.provider.search("HNK-190", { limit: 0 }), []);
  assert.deepEqual(await noQuery.provider.search("HNK-190", { limit: -5 }), []);
  assert.equal(noQuery.calls.length, 0);

  const defaultLimit = makeProvider({ search: F.searchShinjin });
  const many = await defaultLimit.provider.search("新人");
  assert.equal(many.length, 8, "limit 默认 8");
  assert.equal(defaultLimit.calls.length, 9);
  assert.equal(defaultLimit.stats.maxActive, 1);
});

test("fetchDetail：支持详情 URL / 外部编号 / 相对详情 URL；WIG-390 解析演员与系列", async () => {
  const mock = makeProvider({
    search: F.searchWig390,
    details: { "WIG-390": F.detailWig390, "HNK-190": F.detailHnk190 },
  });

  const byUrl = await mock.provider.fetchDetail("https://www.games-video.co.jp/dvd_detail.php?code=wig-390");
  assert.equal(mock.calls[0].url, "https://www.games-video.co.jp/dvd_detail.php?code=WIG-390");
  assert.equal(byUrl.externalId, "WIG-390");
  assert.equal(byUrl.code, "WIG-390");
  assert.equal(byUrl.title, "AIにシナリオを作らせてみた！〜雄穴中出し外伝〜");
  assert.equal(byUrl.releaseDate, "2026-12-04");
  assert.equal(byUrl.runtime, 175);
  assert.equal(byUrl.studio, "WILD GAMES");
  assert.equal(byUrl.label, "WILD GAMES");
  assert.equal(byUrl.series, "雄穴中出し");
  assert.deepEqual(byUrl.actors, [{ name: "武生(たけお)" }, { name: "既婚ノンケX" }, { name: "彰人(あきひと)" }]);
  assert.deepEqual(byUrl.tags, [
    "生掘り",
    "巨根",
    "複数",
    "美尻",
    "マッチョ",
    "コスプレ",
    "アスリート",
    "スジ筋",
    "wild",
    "雄穴中出しシリーズ",
  ]);
  assert.equal(byUrl.coverUrl, "https://www.games-video.co.jp/product/l/wig-390.jpg");
  assert.equal(byUrl.fanartUrl, "https://www.games-video.co.jp/product/thumb_b/WIG-390/1.jpg");
  assert.equal(byUrl.sampleImages.length, 40);
  assert.ok(byUrl.plot.startsWith("GAMES VIDEOの大人気シリーズ「雄穴中出し」のシナリオをもしAIが作ったら?!\n"));

  const byId = await mock.provider.fetchDetail("wig-390");
  assert.equal(byId.code, "WIG-390");
  assert.equal(mock.calls.length, 1, "同一番号命中缓存，不重复请求");

  const byRelative = await mock.provider.fetchDetail("/dvd_detail.php?code=hnk-190");
  assert.equal(byRelative.code, "HNK-190");
  assert.equal(mock.calls[1].url, "https://www.games-video.co.jp/dvd_detail.php?code=HNK-190");

  const bySuffix = await mock.provider.fetchDetail("HNK-190_DVD");
  assert.equal(bySuffix.code, "HNK-190");
  assert.equal(mock.calls.length, 2, "_DVD 销售后缀归一后命中缓存");
});

test("fetchDetail 旧作品页 HNK-025：无演员区、SOLDOUT 也解析公开字段，相对 URL 转绝对", async () => {
  const mock = makeProvider({ details: { "HNK-025": F.detailHnk025 } });
  const work = await mock.provider.fetchDetail("HNK-025");

  assert.equal(work.title, "がってん!!参 〜究極啓次〜");
  assert.equal(work.releaseDate, "2014-02-07");
  assert.equal(work.runtime, 123);
  assert.equal(work.label, "HUNK VIDEO");
  assert.equal(work.series, "");
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, ["コスプレ", "エロ下着", "大人の玩具", "GANTS", "HUNK VIDEO"]);
  assert.equal(work.coverUrl, "https://www.games-video.co.jp/product/l/hnk-025.jpg");
  assert.equal(work.sampleImages.length, 21);
  assert.equal(work.sampleImages[0], "https://www.games-video.co.jp/product/thumb_b/HNK-025/1.jpg");
  assert.ok(work.plot.startsWith("マッスルフルボディ!! 理想的な雄臭い兄貴「啓次」のコンプリートベストが遂に販売!!\n"));
  assert.ok(work.plot.includes("啓次"));
  assert.deepEqual(work.raw, { code: "HNK-025", label: "HUNK VIDEO", media: "DVD" });
});

test("编码：UTF-8 BOM 页与 Shift_JIS 页（响应头或 meta 声明）都能正确解码", async () => {
  const bomBytes = fixtureBytes("detail_hnk190.html");
  assert.deepEqual(Array.from(bomBytes.slice(0, 3)), [0xef, 0xbb, 0xbf], "fixture 保留真实 UTF-8 BOM");

  const bomMock = makeProvider({ details: { "HNK-190": { body: bomBytes, contentType: "text/html" } } });
  const bomWork = await bomMock.provider.fetchDetail("HNK-190");
  assert.equal(bomWork.title, "MOTONARI〜第四集〜");
  assert.equal(bomWork.label, "HUNK VIDEO");
  assert.equal(bomWork.sampleImages.length, 48);

  const sjisBytes = fixtureBytes("detail_shiftjis.html");
  assert.notEqual(sjisBytes[0], 0xef, "Shift_JIS fixture 不应是 UTF-8 BOM");

  const sjisHeader = makeProvider({
    details: { "HNK-190": { body: sjisBytes, contentType: "text/html; charset=Shift_JIS" } },
  });
  const headerWork = await sjisHeader.provider.fetchDetail("HNK-190");
  // CP932 转码后 WHATWG Shift_JIS 解码会把 U+301C(〜) 映射为 U+FF5E(～)，属编码标准差异。
  assert.equal(headerWork.title, "MOTONARI～第四集～");
  assert.equal(headerWork.label, "HUNK VIDEO");
  assert.equal(headerWork.releaseDate, "2026-10-16");
  assert.equal(headerWork.runtime, 235);
  assert.deepEqual(headerWork.tags.slice(0, 3), ["生掘り", "巨根", "複数"]);
  assert.ok(headerWork.plot.includes("MEGA HUNKCHANNEL"));
  assert.equal(headerWork.sampleImages.length, 48);
  assert.equal(headerWork.coverUrl, "https://www.games-video.co.jp/product/l/hnk-190.jpg");

  const sjisMeta = makeProvider({ details: { "HNK-190": { body: sjisBytes, contentType: "text/html" } } });
  const metaWork = await sjisMeta.provider.fetchDetail("HNK-190");
  assert.equal(metaWork.title, "MOTONARI～第四集～");
  assert.equal(metaWork.label, "HUNK VIDEO");
});

test("错误：非法引用、非详情 URL、HTTP 404/500 均抛清晰错误，队列可恢复", async () => {
  const mock = makeProvider({ details: { "HNK-190": F.detailHnk190 } });

  await assert.rejects(() => mock.provider.fetchDetail("https://evil.example/dvd_detail.php?code=HNK-190"), /仅支持/);
  await assert.rejects(
    () => mock.provider.fetchDetail("https://www.games-video.co.jp/search.php?s=HNK-190"),
    /仅支持 \/dvd_detail\.php/,
  );
  await assert.rejects(() => mock.provider.fetchDetail("https://www.games-video.co.jp/dvd_detail.php"), /缺少 code/);
  await assert.rejects(() => mock.provider.fetchDetail(""), /需要番号或详情页 URL/);
  await assert.rejects(() => mock.provider.fetchDetail("HNK 190!!"), /无效的 GAMES VIDEO 番号/);
  await assert.rejects(() => mock.provider.fetchDetail(123), TypeError);
  await assert.rejects(() => mock.provider.fetchDetail(null), TypeError);

  const missing = makeProvider({});
  await assert.rejects(
    () => missing.provider.fetchDetail("ZZZ-001"),
    (error) => error.status === 404 && /HTTP 404/.test(error.message),
  );

  const failing = makeProvider({
    search: { body: "<html>error</html>", status: 500, statusText: "Internal Server Error" },
    details: { "HNK-190": F.detailHnk190 },
  });
  await assert.rejects(
    () => failing.provider.search("HNK-190", { limit: 1 }),
    (error) => error.status === 500 && /HTTP 500/.test(error.message),
  );
  const recovered = await failing.provider.fetchDetail("HNK-190");
  assert.equal(recovered.code, "HNK-190");
  assert.equal(failing.calls.length, 2, "失败的列表请求之后仍能继续请求详情");
});

test("限速与串行：delayMs 注入生效，同一实例内不会并发请求", async () => {
  const mock = makeProvider(
    { details: { "HNK-190": F.detailHnk190, "WIG-390": F.detailWig390 } },
    { delayMs: 60 },
  );
  await mock.provider.fetchDetail("HNK-190");
  await mock.provider.fetchDetail("WIG-390");

  assert.equal(mock.calls.length, 2);
  const gap = mock.calls[1].startedAt - mock.calls[0].finishedAt;
  assert.ok(gap >= 50, `请求间隔应约 60ms，实际 ${gap.toFixed(1)}ms`);
  assert.equal(mock.stats.maxActive, 1);

  const parallel = makeProvider(
    { details: { "HNK-190": F.detailHnk190, "WIG-390": F.detailWig390 } },
    { delayMs: 0 },
  );
  const [a, b] = await Promise.all([
    parallel.provider.fetchDetail("HNK-190"),
    parallel.provider.fetchDetail("WIG-390"),
  ]);
  assert.equal(a.code, "HNK-190");
  assert.equal(b.code, "WIG-390");
  assert.equal(parallel.stats.maxActive, 1);
});

test("缓存：详情与搜索都命中实例缓存；返回副本不污染缓存；支持注入自定义 cache", async () => {
  const mock = makeProvider({
    search: F.searchWig390,
    details: { "WIG-390": F.detailWig390, "HNK-190": F.detailHnk190 },
  });

  const first = await mock.provider.fetchDetail("WIG-390");
  first.tags.push("MUTATED");
  first.actors.push({ name: "MUTATED" });
  first.sampleImages.length = 0;
  first.raw.label = "MUTATED";
  const second = await mock.provider.fetchDetail("WIG-390");
  assert.equal(mock.calls.length, 1);
  assert.equal(second.tags.includes("MUTATED"), false);
  assert.equal(second.actors.length, 3);
  assert.equal(second.sampleImages.length, 40);
  assert.equal(second.raw.label, "WILD GAMES");

  const fresh = makeProvider({ search: F.searchWig390, details: { "WIG-390": F.detailWig390 } });
  const list1 = await fresh.provider.search("WIG-390", { limit: 2 });
  const afterFirstSearch = fresh.calls.length;
  assert.equal(afterFirstSearch, 2);
  list1[0].title = "MUTATED";
  const list2 = await fresh.provider.search("WIG-390", { limit: 2 });
  assert.equal(fresh.calls.length, afterFirstSearch, "重复搜索命中列表与详情缓存");
  assert.equal(list2[0].title, "AIにシナリオを作らせてみた！〜雄穴中出し外伝〜");

  const store = new Map();
  const logs = { gets: [], sets: [] };
  const customCache = {
    get(key) {
      logs.gets.push(key);
      return store.get(key);
    },
    set(key, value) {
      logs.sets.push(key);
      store.set(key, value);
    },
  };
  const injected = makeProvider({ details: { "HNK-190": F.detailHnk190 } }, { cache: customCache });
  await injected.provider.fetchDetail("HNK-190");
  await injected.provider.fetchDetail("HNK-190");
  assert.equal(injected.calls.length, 1);
  assert.equal(logs.sets.length, 1);
  assert.equal(logs.gets.length, 2);
  assert.match(logs.sets[0], /^games_video:https:\/\/www\.games-video\.co\.jp:detail:HNK-190$/);
});
