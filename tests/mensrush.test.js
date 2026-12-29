import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/mensrush.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/mensrush/${name}`, import.meta.url), "utf8");
const F = {
  searchGt: fixture("search_gt.html"),
  searchGtPage2: fixture("search_gt_page2.html"),
  searchGt2863: fixture("search_gt2863.html"),
  searchCapy: fixture("search_capy.html"),
  searchEmpty: fixture("search_empty.html"),
  detailMR: fixture("detail_MR-KR2430_DL.html"),
  detailGT: fixture("detail_GT-2863_DL.html"),
  detailTOU: fixture("detail_TOU-120_DL.html"),
  detailJUS: fixture("detail_JUS-573_DL.html"),
  detailCapy: fixture("detail_CAPY-1131_DL.html"),
  detailMissing: fixture("detail_missing.html"),
};
const HTML_HEADERS = { "content-type": "text/html; charset=UTF-8" };

function htmlResponse(body, { status = 200, statusText = "" } = {}) {
  return new Response(body, { status, statusText, headers: HTML_HEADERS });
}

/** 记录每次请求；列表/详情响应只来自本地 fixture，未知列表返回空结果页。 */
function createResponder({ lists = {}, details = {} } = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const call = {
      url: String(url),
      pathname: target.pathname,
      keyword: target.searchParams.get("keyword"),
      page: target.searchParams.get("page"),
      id: target.searchParams.get("id"),
      method: init.method || "GET",
      headers: init.headers || {},
      redirect: init.redirect,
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
      if (target.pathname === "/list.php") {
        const page = target.searchParams.get("page") ?? "0";
        entry = lists[`${call.keyword}:${page}`] ?? lists[call.keyword];
        if (entry === undefined) entry = F.searchEmpty;
      } else if (target.pathname === "/single.php") {
        entry = details[call.id];
        if (entry === undefined) entry = F.detailMissing;
      }
      if (typeof entry === "string") return htmlResponse(entry);
      if (entry && typeof entry === "object") return htmlResponse(entry.body ?? "", entry);
      return htmlResponse("<html><body>not found</body></html>", { status: 404, statusText: "Not Found" });
    } finally {
      call.finishedAt = performance.now();
      stats.active -= 1;
    }
  }
  return { fetchImpl, calls, stats };
}

function makeProvider(routes = {}, options = {}) {
  const mock = createResponder(routes);
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, ...options });
  return { provider, ...mock };
}

const DETAIL_ROUTES = {
  "MR-KR2430_DL": F.detailMR,
  "GT-2863_DL": F.detailGT,
  "TOU-120_DL": F.detailTOU,
  "JUS-573_DL": F.detailJUS,
  "CAPY-1131_DL": F.detailCapy,
};

test("info 与 supportsUrl：仅接受 mensrush.tv 两个官方主机", () => {
  assert.equal(info.id, "mensrush");
  assert.equal(info.name, "Men's Rush.TV");
  assert.equal(info.kind, "official");
  assert.equal(info.mode, "按需查询");
  assert.equal(info.homepage, "https://www.mensrush.tv/");
  assert.deepEqual([...info.hosts], ["www.mensrush.tv", "mensrush.tv"]);
  assert.deepEqual([...info.codePrefixes], ["MR", "GT", "TOU", "RSA", "CAPY", "BOB", "ACM"]);
  assert.equal(info.hyphenFallback, true, "站内检索按 ACM-022_DL 子串匹配，紧凑写法查不到要兜底连字符写法");
  for (const keyword of ["メンズラッシュ", "Men's Rush", "GET-film"]) {
    assert.ok(info.titleKeywords.includes(keyword), `titleKeywords 应包含 ${keyword}`);
  }
  assert.ok(info.description.length > 10);

  assert.equal(supportsUrl("https://www.mensrush.tv/single.php?id=GT-2863_DL"), true);
  assert.equal(supportsUrl("http://mensrush.tv/list.php?keyword=GT"), true);
  assert.equal(supportsUrl(new URL("https://www.mensrush.tv/top.php")), true);
  assert.equal(supportsUrl("https://img.mensrush.tv/goods/gt-2863_dl/gt-2863_dl.webp"), false);
  assert.equal(supportsUrl("https://mensrush.tv.evil.example/single.php?id=GT-2863_DL"), false);
  assert.equal(supportsUrl("https://user:pass@www.mensrush.tv/single.php?id=GT-2863_DL"), false);
  assert.equal(supportsUrl("ftp://www.mensrush.tv/top.php"), false);
  assert.equal(supportsUrl("javascript:alert(1)"), false);
  assert.equal(supportsUrl(""), false);
  assert.equal(supportsUrl(null), false);
});

test("normalizeCode：大小写、全角、销售后缀与前导/尾部清理", () => {
  assert.equal(normalizeCode("gt-2863_dl"), "GT-2863");
  assert.equal(normalizeCode("GT-2863"), "GT-2863");
  assert.equal(normalizeCode("MR-KR2430_DL"), "MR-KR2430");
  assert.equal(normalizeCode("GT-2863-DVD"), "GT-2863");
  assert.equal(normalizeCode("gt-2863_download"), "GT-2863");
  assert.equal(normalizeCode("  ＧＴ－２８６３＿ＤＬ "), "GT-2863");
  assert.equal(normalizeCode("【GT-2863】"), "GT-2863");
  assert.equal(normalizeCode("TOU–120"), "TOU-120");
  assert.equal(normalizeCode(""), "");
  assert.equal(normalizeCode(null), "");
});

test("fetchDetail 接受带/不带 _DL 的编号、站内路径、对象与 URL，并命中缓存", async () => {
  const { provider, calls } = makeProvider({ details: DETAIL_ROUTES });
  const byId = await provider.fetchDetail("MR-KR2430_DL");
  const variants = [
    await provider.fetchDetail("MR-KR2430"),
    await provider.fetchDetail("mr-kr2430_dl"),
    await provider.fetchDetail("MR-KR2430_DVD"),
    await provider.fetchDetail("ＭＲ－ＫＲ２４３０＿ＤＬ"),
    await provider.fetchDetail({ externalId: "MR-KR2430_DL" }),
    await provider.fetchDetail({ sourceUrl: "https://www.mensrush.tv/single.php?id=MR-KR2430_DL" }),
    await provider.fetchDetail({ code: "MR-KR2430" }),
    await provider.fetchDetail("/single.php?id=MR-KR2430_DL"),
    await provider.fetchDetail("single.php?id=MR-KR2430_DL"),
    await provider.fetchDetail("https://www.mensrush.tv/single.php?id=mr-kr2430_dl&from=list"),
    await provider.fetchDetail("https://mensrush.tv/single.php?id=MR-KR2430_DL"),
  ];
  assert.equal(byId.code, "MR-KR2430");
  assert.equal(byId.externalId, "MR-KR2430_DL");
  assert.equal(byId.sourceUrl, "https://www.mensrush.tv/single.php?id=MR-KR2430_DL");
  for (const work of variants) {
    assert.equal(work.externalId, "MR-KR2430_DL");
    assert.equal(work.code, "MR-KR2430");
    assert.equal(work.title, byId.title);
  }
  // 同一作品只发一次详情请求。
  assert.equal(calls.length, 1);
  assert.deepEqual(calls.map((call) => call.pathname), ["/single.php"]);
  assert.equal(calls[0].method, "GET");
  assert.match(calls[0].headers["User-Agent"], /Mozilla\/5\.0/);
  assert.equal(calls[0].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(calls[0].redirect, "follow");
  assert.equal(calls[0].hasSignal, true);

  const gt = await provider.fetchDetail("GT-2863");
  assert.equal(gt.code, "GT-2863");
  assert.equal(gt.studio, "GET-film");
  assert.equal(calls.length, 2);
});

test("详情解析（MR-KR2430_DL）：标题、时长、厂牌、演员、标签、简介、封面与样例图", async () => {
  const { provider } = makeProvider({ details: DETAIL_ROUTES });
  const work = await provider.fetchDetail("MR-KR2430");

  assert.equal(work.source, "mensrush");
  assert.equal(work.externalId, "MR-KR2430_DL");
  assert.equal(work.sourceUrl, "https://www.mensrush.tv/single.php?id=MR-KR2430_DL");
  assert.equal(work.code, "MR-KR2430");
  assert.equal(work.title, "3P解禁🤩日焼け跡がエロいデカ尻君が巨マラ2本でガチ掘られ！！");
  assert.equal(work.originalTitle, work.title);
  assert.ok(work.plot.startsWith("3P解禁！！日焼け跡がエロいデカ尻君がRYOSUKEとYUITOを迎えて"));
  assert.ok(work.plot.includes("\n"));
  assert.ok(work.plot.includes("【メンズラッシュ】"));
  assert.ok(!work.plot.includes("作品の検索には"));
  assert.equal(work.runtime, 20);
  assert.equal(work.studio, "メンズラッシュ");
  assert.equal(work.label, "");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.releaseDate, null);
  assert.equal(work.rating, null);
  assert.equal(
    work.coverUrl,
    "https://img.mensrush.tv/goods/mr-kr2430_dl/mr-kr2430_dl.webp?s=67731",
  );
  assert.equal(work.sampleImages.length, 3);
  for (const url of work.sampleImages) {
    assert.match(url, /^https:\/\/img\.mensrush\.tv\/goods\/mr-kr2430_dl\/mr-kr2430_dl_sub\d+\.webp\?s=\d+$/);
    assert.notEqual(url, work.coverUrl);
  }
  assert.equal(work.fanartUrl, work.sampleImages[0]);
  assert.deepEqual(work.actors, [{ name: "RYOSUKE" }, { name: "YUITO" }]);
  assert.deepEqual(work.tags, [
    "巨根",
    "カラミ",
    "サンプルムービー対応",
    "生SEX",
    "3P・複数・乱交",
    "プレミアム視聴",
    "飲精・口内射精・食ザー",
  ]);
  assert.equal(work.raw.productId, "MR-KR2430_DL");
  assert.equal(work.raw.rawTitle, work.title);
  assert.equal(work.raw.maker, "メンズラッシュ");
  assert.equal(work.raw.videoSize, "1920×1080");
  assert.equal(work.raw.titleTruncated, false);
  assert.equal(work.raw.detailRestricted, false);
});

test("GET-film 与代销厂牌：GT-2863 / TOU-120 / JUS-573 字段完整且不编造日系列表", async () => {
  const { provider } = makeProvider({ details: DETAIL_ROUTES });

  const gt = await provider.fetchDetail("GT-2863_DL");
  assert.equal(gt.code, "GT-2863");
  assert.equal(gt.title, "🔥ハンサムな黒髪ノンケ男子のガン堀りセックス🔥");
  assert.equal(gt.runtime, 24);
  assert.equal(gt.studio, "GET-film");
  assert.deepEqual(gt.actors, [{ name: "RITSUKI" }]);
  assert.deepEqual(gt.tags, ["カラミ", "サンプルムービー対応", "生SEX", "プレミアム視聴"]);
  assert.equal(gt.releaseDate, null);
  assert.equal(gt.series, "");
  assert.equal(gt.coverUrl, "https://img.mensrush.tv/goods/gt-2863_dl/gt-2863_dl.webp?s=71806");
  assert.equal(gt.sampleImages.length, 3);

  // TOU 系列同样属于 GET-film（实测 TOU-120 的 メーカー 为 GET-film）。
  const tou = await provider.fetchDetail("TOU-120_DL");
  assert.equal(tou.code, "TOU-120");
  assert.equal(tou.title, "Target Extra AOI〜AOIとHINATAとKAZUMAの修学旅行〜");
  assert.equal(tou.runtime, 105);
  assert.equal(tou.studio, "GET-film");
  assert.deepEqual(tou.actors, [{ name: "AOI" }, { name: "HINATA" }, { name: "KAZUMA" }]);

  const jus = await provider.fetchDetail("JUS-573_DL");
  assert.equal(jus.code, "JUS-573");
  assert.equal(jus.title, "GUILTY17 3rd アオイ");
  assert.equal(jus.runtime, 80);
  assert.equal(jus.studio, "JUSTICE");
  assert.deepEqual(jus.actors, []);
  assert.ok(jus.tags.length > 0);
  assert.equal(jus.series, "");
});

test("长标题截断：fetchDetail 保留原文并标注，search 用列表页完整标题补全", async () => {
  const plain = makeProvider({ details: DETAIL_ROUTES });
  const truncated = await plain.provider.fetchDetail("CAPY-1131_DL");
  assert.equal(truncated.code, "CAPY-1131");
  assert.ok(truncated.title.endsWith("⋯"));
  assert.equal(truncated.raw.titleTruncated, true);
  assert.equal(truncated.raw.titleRecoveredFromList, undefined);
  // 该作品详情页没有 モデル 行，演员保持空数组；厂牌/时长/标签仍可解析。
  assert.deepEqual(truncated.actors, []);
  assert.equal(truncated.studio, "カピバラワークス");
  assert.equal(truncated.runtime, 64);
  assert.ok(truncated.tags.includes("手コキ"));
  assert.equal(truncated.releaseDate, null);
  assert.equal(truncated.series, "");
  assert.equal(truncated.label, "");
  assert.equal(truncated.director, "");
  assert.equal(truncated.rating, null);

  const searched = makeProvider({
    lists: { "CAPY-1131:0": F.searchCapy },
    details: DETAIL_ROUTES,
  });
  const works = await searched.provider.search("CAPY-1131");
  assert.equal(works.length, 1);
  assert.equal(works[0].externalId, "CAPY-1131_DL");
  assert.equal(
    works[0].title,
    "【極男/GOKUMEN】街中で声かけた男がまさかの連続2回戦で掘られ逝き！顔・体・性器の3拍子が揃った男がアナルマシンの餌食で豪快潮吹き！！",
  );
  assert.equal(works[0].raw.titleTruncated, true);
  assert.equal(works[0].raw.titleRecoveredFromList, true);
  assert.equal(works[0].runtime, 64);
});

test("search 番号直达：只请求 1 次列表 + 1 次详情；空查询/limit=0 不发请求", async () => {
  const { provider, calls } = makeProvider({
    lists: { "GT-2863:0": F.searchGt2863, "gt-2863:0": F.searchGt2863 },
    details: DETAIL_ROUTES,
  });
  const direct = await provider.search("GT-2863");
  assert.equal(direct.length, 1);
  assert.equal(direct[0].code, "GT-2863");
  assert.equal(direct[0].title, "🔥ハンサムな黒髪ノンケ男子のガン堀りセックス🔥");
  assert.equal(direct[0].studio, "GET-film");
  assert.equal(direct[0].runtime, 24);
  assert.deepEqual(
    calls.map((call) => call.pathname),
    ["/list.php", "/single.php"],
  );
  assert.equal(calls[0].keyword, "GT-2863");
  assert.equal(calls[0].page, null);

  assert.equal((await provider.search("gt-2863"))[0].code, "GT-2863");
  assert.equal(calls.length, 3, "大小写不同的查询各自请求一次列表，详情命中缓存");

  const before = calls.length;
  assert.deepEqual(await provider.search("GT-2863", { limit: 0 }), []);
  assert.deepEqual(await provider.search(""), []);
  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search(null), []);
  assert.deepEqual(await provider.search(undefined), []);
  assert.equal(calls.length, before, "空查询与 limit=0 不应发请求");
});

test("search 关键词：站内顺序、详情补全、详情失败保留列表线索、HTML 实体解码", async () => {
  const { provider, calls } = makeProvider({
    lists: { "GT:0": F.searchGt },
    details: { "GT-2863_DL": F.detailGT },
  });

  const works = await provider.search("GT");
  assert.equal(works.length, 8, "默认 limit=8");
  assert.equal(works[0].code, "GT-2863");
  assert.equal(works[0].title, "🔥ハンサムな黒髪ノンケ男子のガン堀りセックス🔥");
  assert.equal(works[0].studio, "GET-film");
  assert.equal(works[0].raw.detailError, undefined);

  const fallback = works[1];
  assert.equal(fallback.code, "GT-2862");
  assert.equal(fallback.title, "クリっとした目のスリム男子ゆっくりと挿入して徐々に早くなるピストン🔥");
  assert.equal(fallback.raw.listOnly, true);
  assert.match(fallback.raw.detailError, /未找到作品：GT-2862/);
  assert.deepEqual(fallback.sampleImages, []);
  assert.equal(fallback.releaseDate, null);
  assert.equal(fallback.coverUrl, "https://img.mensrush.tv/goods/gt-2862_dl/gt-2862_dl_sm.webp?s=34998");

  // 列表页标题里的 &amp; 应解码为 &。
  const entity = works.find((work) => work.code === "GT-2857");
  assert.ok(entity, "GT-2857 应在前 8 条中");
  assert.match(entity.title, /掘られイキ&ザーメン顔射！/);

  assert.equal(calls.filter((call) => call.pathname === "/list.php").length, 1);
  assert.equal(calls.filter((call) => call.pathname === "/single.php").length, 8);

  const limited = await provider.search("GT", { limit: 3 });
  assert.deepEqual(
    limited.map((work) => work.code),
    ["GT-2863", "GT-2862", "GT-2861"],
  );
  assert.equal(calls.filter((call) => call.pathname === "/list.php").length, 1, "列表页候选命中缓存");
});

test("search 分页：limit 大于首页候选数时按「次へ」翻页，空页终止", async () => {
  const { provider, calls } = makeProvider({
    lists: { "GT:0": F.searchGt, "GT:1": F.searchGtPage2 },
    details: DETAIL_ROUTES,
  });

  const eleven = await provider.search("GT", { limit: 11 });
  assert.equal(eleven.length, 11);
  assert.deepEqual(eleven.slice(0, 3).map((work) => work.code), ["GT-2863", "GT-2862", "GT-2861"]);
  assert.ok(eleven.some((work) => work.code === "GT-2821"));
  const listCalls = calls.filter((call) => call.pathname === "/list.php");
  assert.deepEqual(listCalls.map((call) => call.page), [null, "1"]);

  const more = makeProvider({
    lists: { "GT:0": F.searchGt, "GT:1": F.searchGtPage2 },
    details: DETAIL_ROUTES,
  });
  const all = await more.provider.search("GT", { limit: 100 });
  assert.equal(all.length, 15, "首页 9 + 第二页 6；第三页空结果终止");
  assert.deepEqual(
    more.calls.filter((call) => call.pathname === "/list.php").map((call) => call.page),
    [null, "1", "2"],
  );
});

test("search 无结果：空结果页返回 []，不请求详情页", async () => {
  const { provider, calls } = makeProvider({ lists: {}, details: DETAIL_ROUTES });
  assert.deepEqual(await provider.search("存在しない作品XYZ"), []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, "/list.php");
  assert.equal(calls[0].keyword, "存在しない作品XYZ");
});

test("错误路径：未知 ID、非法引用、不支持 URL、HTTP 错误与无效响应", async () => {
  const { provider } = makeProvider({ details: DETAIL_ROUTES });
  await assert.rejects(provider.fetchDetail("GT-999"), /Men's Rush\.TV 未找到作品：GT-999/);
  await assert.rejects(provider.fetchDetail("https://www.mensrush.tv/top.php"), /仅支持 \/single\.php/);
  await assert.rejects(provider.fetchDetail("https://evil.example/single.php?id=GT-2863_DL"), /仅支持 www\.mensrush\.tv/);
  await assert.rejects(provider.fetchDetail("https://www.mensrush.tv/single.php"), /缺少 id 参数/);
  await assert.rejects(provider.fetchDetail("GT/2863"), /无效的 Men's Rush\.TV 商品编号/);
  await assert.rejects(provider.fetchDetail("   "), /需要作品编号或详情页 URL/);
  await assert.rejects(provider.fetchDetail({}), /需要作品编号或详情页 URL/);
  await assert.rejects(provider.fetchDetail(null), TypeError);
  await assert.rejects(provider.fetchDetail(2863), TypeError);
  await assert.rejects(provider.fetchDetail("GT-2863!!"), /无效的 Men's Rush\.TV 商品编号/);

  const http = makeProvider({
    details: { "GT-2863_DL": { status: 500, statusText: "Internal Server Error", body: "oops" } },
  });
  await assert.rejects(http.provider.fetchDetail("GT-2863"), /HTTP 500 Internal Server Error/);

  const broken = createProvider({ fetchImpl: async () => null, delayMs: 0 });
  await assert.rejects(broken.fetchDetail("GT-2863"), /响应无效/);
});

test("限速与串行：并发调用也串行执行，间隔不小于 delayMs", async () => {
  const { provider, calls, stats } = makeProvider(
    { details: DETAIL_ROUTES },
    { delayMs: 60 },
  );
  const [a, b] = await Promise.all([provider.fetchDetail("MR-KR2430"), provider.fetchDetail("GT-2863")]);
  assert.equal(a.code, "MR-KR2430");
  assert.equal(b.code, "GT-2863");
  assert.equal(stats.maxActive, 1);
  assert.equal(calls.length, 2);
  const gap = calls[1].startedAt - calls[0].finishedAt;
  assert.ok(gap >= 45, `相邻请求间隔应接近 delayMs，实际 ${gap.toFixed(1)}ms`);
});

test("缓存：注入 cache 生效，返回副本互不污染", async () => {
  const cache = new Map();
  const { provider, calls } = makeProvider({ details: DETAIL_ROUTES }, { cache });
  const first = await provider.fetchDetail("MR-KR2430");
  assert.ok(cache.size >= 1);
  first.title = "MUTATED";
  first.tags.push("MUTATED");
  first.actors.push({ name: "x" });
  first.sampleImages.push("https://evil.example/x.jpg");
  first.raw.maker = "MUTATED";
  const second = await provider.fetchDetail("MR-KR2430");
  assert.notEqual(first, second);
  assert.equal(second.title, "3P解禁🤩日焼け跡がエロいデカ尻君が巨マラ2本でガチ掘られ！！");
  assert.ok(!second.tags.includes("MUTATED"));
  assert.equal(second.actors.length, 2);
  assert.equal(second.sampleImages.length, 3);
  assert.equal(second.raw.maker, "メンズラッシュ");
  assert.equal(calls.length, 1);
});

test("参数校验：delayMs/timeoutMs/baseUrl/fetchImpl 非法时明确报错", () => {
  assert.throws(() => createProvider({ delayMs: -1 }), RangeError);
  assert.throws(() => createProvider({ delayMs: Number.NaN }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0 }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: Number.POSITIVE_INFINITY }), RangeError);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /baseUrl 不是有效 URL/);
  assert.throws(() => createProvider({ baseUrl: "ftp://www.mensrush.tv" }), /baseUrl 仅支持 http\/https/);
  assert.throws(() => createProvider({ fetchImpl: null }), TypeError);

  const custom = createProvider({
    fetchImpl: async () => htmlResponse(F.detailMR),
    baseUrl: "https://www.mensrush.tv/",
    delayMs: 0,
  });
  assert.equal(typeof custom.search, "function");
  assert.equal(typeof custom.fetchDetail, "function");
  assert.equal(typeof custom.supportsUrl, "function");
});
