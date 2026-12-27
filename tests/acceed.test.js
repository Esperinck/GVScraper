import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/acceed.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/acceed/${name}`, import.meta.url), "utf8");
const F = {
  acst432: fixture("search_acst432.html"),
  kiniku: fixture("search_kiniku.html"),
  acsm355: fixture("search_acsm355.html"),
  acsm355Tm1: fixture("search_acsm355_tm_1.html"),
  empty: fixture("search_empty.html"),
};

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" };

function htmlResponse(html, status = 200, statusText = "") {
  return new Response(html, { status, statusText, headers: HTML_HEADERS });
}

/**
 * 本地 fixture 应答器：按 /search.php 的 s 参数（或路径）路由；
 * 记录每次请求的 URL、参数、起止时间与并发数，测试不访问网络。
 */
function createResponder(routes = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const query = target.searchParams.get("s");
    const call = {
      url: target.href,
      path: target.pathname,
      query,
      page: target.searchParams.get("p"),
      startedAt: performance.now(),
      finishedAt: null,
      headerKeys: Object.keys(init.headers || {}),
    };
    calls.push(call);
    stats.active += 1;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    try {
      await Promise.resolve();
      const route = Object.prototype.hasOwnProperty.call(routes, target.pathname)
        ? routes[target.pathname]
        : routes[query];
      if (route === undefined) return htmlResponse(F.empty);
      if (typeof route === "function") {
        const out = await route(target, call);
        return out instanceof Response ? out : htmlResponse(out);
      }
      if (route && typeof route === "object" && !(route instanceof Response)) {
        return htmlResponse(route.html ?? "", route.status ?? 200, route.statusText ?? "");
      }
      return route instanceof Response ? route : htmlResponse(route);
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

// 用真实 ACST432 卡片结构复制出多页列表，仅用于验证 p=2 分页逻辑。
const CARD_TEMPLATE = (() => {
  const start = F.acst432.indexOf('<div class="item_img');
  const end = F.acst432.indexOf('<div class="pagemenu', start);
  return F.acst432.slice(start, end).replaceAll("ACST432", "__CODE__");
})();

function buildPagedHtml(count, prefix) {
  const cards = Array.from({ length: count }, (_, index) =>
    CARD_TEMPLATE.replaceAll("__CODE__", `${prefix}${String(index + 1).padStart(3, "0")}`),
  ).join("\n");
  return `<!doctype html><html><body><div class="product1">${cards}</div></body></html>`;
}

test("info：官方来源元数据与 codePrefixes", () => {
  assert.equal(info.id, "acceed_official");
  assert.equal(info.name, "ACCEED");
  assert.equal(info.homepage, "https://acceed.jp/");
  assert.equal(info.kind, "official");
  assert.equal(info.mode, "按需查询");
  assert.deepEqual([...info.hosts], ["acceed.jp", "www.acceed.jp"]);
  assert.deepEqual([...info.codePrefixes], ["ACST", "ACSM", "ACD", "OCON"]);
  assert.ok(info.description.length > 0);

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(provider.info, info);
  assert.equal(provider.supportsUrl, supportsUrl);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");
});

test("supportsUrl 仅接受 acceed.jp / www.acceed.jp 的 http(s) 地址", () => {
  assert.equal(supportsUrl("https://acceed.jp/detail.ACST432.html"), true);
  assert.equal(supportsUrl("https://www.acceed.jp/top_index.php"), true);
  assert.equal(supportsUrl("http://acceed.jp/search.php?s=x"), true);
  assert.equal(supportsUrl(new URL("https://acceed.jp/detail.ACST432.html")), true);

  assert.equal(supportsUrl("https://acceed.jp.evil.example/detail.ACST432.html"), false);
  assert.equal(supportsUrl("https://evil.example/detail.ACST432.html"), false);
  assert.equal(supportsUrl("https://user:pass@acceed.jp/detail.ACST432.html"), false);
  assert.equal(supportsUrl("ftp://acceed.jp/detail.ACST432.html"), false);
  assert.equal(supportsUrl("javascript:alert(1)"), false);
  assert.equal(supportsUrl("detail.ACST432.html"), false);
  assert.equal(supportsUrl(""), false);
  assert.equal(supportsUrl(null), false);
  assert.equal(supportsUrl(432), false);
});

test("search 按番号命中：解析公开搜索卡片的标题/封面/演员/标签/简介", async () => {
  const { provider, calls } = makeProvider({ ACST432: F.acst432 });
  const works = await provider.search("ACST432");

  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/search.php");
  assert.equal(calls[0].query, "ACST432");
  assert.equal(calls[0].page, null);
  assert.equal(calls[0].url, "https://acceed.jp/search.php?s=ACST432");

  assert.equal(works.length, 1);
  const work = works[0];
  assert.equal(work.source, "acceed_official");
  assert.equal(work.externalId, "ACST432");
  assert.equal(work.sourceUrl, "https://acceed.jp/detail.ACST432.html");
  assert.equal(work.code, "ACST432");
  assert.equal(
    work.title,
    "IKUZE～スジ筋ドＭ青年ガン掘りされて連続痙攣ケツイキ!気持ちよすぎて中出しを懇願!!～",
  );
  assert.equal(work.originalTitle, work.title);
  assert.ok(work.plot.startsWith("初登場のスジ筋青年は全身性感帯のドＭ。"));
  assert.ok(work.plot.includes("\n"), "简介应保留原文本换行");
  assert.ok(!work.plot.includes("<"), "简介不应残留 HTML 标签");
  assert.ok(!/&(?:amp|nbsp|#\d+|#x[0-9a-f]+);/i.test(work.plot), "简介应完成实体解码");
  assert.equal(work.coverUrl, "https://acceed.jp/pic_base/product/ACST432/ACST432_pickup.jpg");
  assert.deepEqual(work.actors, [{ name: "あきら (彰)" }]);
  assert.ok(work.tags.includes("スジ筋"));
  assert.ok(work.tags.includes("中出し"));
  assert.ok(work.tags.includes("巨根"));
  assert.ok(work.tags.includes("IKUZE(イクぜ!!）"));
  assert.equal(new Set(work.tags).size, work.tags.length, "标签去重");
  assert.equal(work.tags.filter((tag) => tag === "巨根").length, 1);

  // 详情页需会员登录，公开卡片拿不到的发行日/时长等保持为空，不伪造；厂牌由官网身份补全。
  assert.equal(work.releaseDate, null);
  assert.equal(work.runtime, null);
  assert.equal(work.rating, null);
  assert.equal(work.studio, "ACCEED");
  assert.equal(work.label, "ACCEED");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.deepEqual(work.sampleImages, []);
  assert.equal(work.fanartUrl, "");

  assert.equal(work.raw.productCode, "ACST432");
  assert.equal(work.raw.detailUrl, "https://acceed.jp/detail.ACST432.html");
  assert.equal(work.raw.detailRestricted, true);
  assert.equal(work.raw.format, "ストリーミング限定");
  assert.equal(work.raw.priceLabel, "シーン価格");
  assert.equal(work.raw.priceText, "￥1,000");
  assert.equal(work.raw.priceYen, 1000);
  assert.ok(work.raw.saleLabel.includes("ストリーミングウィンターセール2026"));
  assert.equal(work.raw.detailFallback, undefined);
});

test("search 日语关键词：只请求公开搜索页，按 limit 截断且封面全部为绝对地址", async () => {
  const { provider, calls } = makeProvider({ 筋肉: F.kiniku });
  const all = await provider.search("筋肉");
  assert.equal(all.length, 5, "fixture 裁剪保留了 5 张卡片，小于默认 limit 8");
  assert.equal(calls.length, 1, "单页结果不应再请求下一页");

  const limited = await provider.search("筋肉", { limit: 3 });
  assert.equal(limited.length, 3);
  assert.equal(calls.length, 1, "limit 不同但同一关键词第 1 页复用缓存");
  assert.ok(calls.every((call) => call.path === "/search.php"));
  assert.ok(calls.every((call) => call.query === "筋肉"));
  assert.equal(calls[0].url, "https://acceed.jp/search.php?s=%E7%AD%8B%E8%82%89");

  for (const work of limited) {
    assert.equal(work.source, "acceed_official");
    assert.match(work.code, /^(?:ACST|ACSM|OCON)\d+$/);
    assert.match(work.externalId, /^(?:ACST|ACSM|OCON)\d+(?:_[A-Z0-9_]+)?$/);
    assert.ok(work.title.length > 0);
    assert.equal(new URL(work.coverUrl).origin, "https://acceed.jp");
    assert.equal(work.coverUrl, `https://acceed.jp/pic_base/product/${work.externalId}/${work.externalId}_pickup.jpg`);
    assert.ok(Array.isArray(work.actors));
    assert.ok(Array.isArray(work.tags));
    assert.ok(work.tags.every((tag) => typeof tag === "string" && tag.length > 0));
  }
  // 卡片上的演员链接（search.php?model=on&c=...）应归入 actors，而不是 tags。
  assert.ok(limited.some((work) => work.actors.some((actor) => actor.name.length > 0)));
  assert.ok(limited.every((work) => work.actors.every((actor) => !actor.name.startsWith("search.php"))));
});

test("search 排序：完整番号优先于 _TM_ 特典卡片", async () => {
  const { provider } = makeProvider({ ACSM355: F.acsm355 });
  const works = await provider.search("ACSM355", { limit: 2 });
  assert.equal(works.length, 2);
  assert.equal(works[0].externalId, "ACSM355");
  assert.equal(works[0].code, "ACSM355");
  assert.equal(works[1].externalId, "ACSM355_TM_1");
  assert.equal(works[1].code, "ACSM355", "特典后缀归一到主番号");
  assert.equal(works[1].sourceUrl, "https://acceed.jp/detail.ACSM355_TM_1.html");
});

test("fetchDetail 接受详情 URL / externalId，并从公开搜索页回退取字段", async () => {
  const { provider, calls } = makeProvider({ ACST432: F.acst432 });

  const byUrl = await provider.fetchDetail("https://acceed.jp/detail.ACST432.html");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/search.php", "详情页登录门，只请求公开搜索页");
  assert.equal(calls[0].query, "ACST432");
  assert.equal(byUrl.externalId, "ACST432");
  assert.equal(byUrl.raw.detailRestricted, true);
  assert.equal(byUrl.raw.detailFallback, "search");

  const byId = await provider.fetchDetail("acst432");
  assert.equal(byId.externalId, "ACST432");
  assert.equal(byId.title, byUrl.title);
  assert.equal(calls.length, 1, "同一 externalId 复用详情缓存");

  const relative = await provider.fetchDetail("detail.ACST432.html");
  assert.equal(relative.externalId, "ACST432");
  const rootRelative = await provider.fetchDetail("/detail.ACST432.html");
  assert.equal(rootRelative.externalId, "ACST432");
  const wwwUrl = await provider.fetchDetail("https://www.acceed.jp/detail.ACST432.html");
  assert.equal(wwwUrl.externalId, "ACST432");
  assert.equal(calls.length, 1);
});

test("fetchDetail 处理 _TM_n 特典番号：直接命中或退回主番号精确匹配", async () => {
  const direct = makeProvider({ ACSM355_TM_1: F.acsm355Tm1 });
  const directWork = await direct.provider.fetchDetail("ACSM355_TM_1");
  assert.equal(direct.calls.length, 1);
  assert.equal(direct.calls[0].query, "ACSM355_TM_1");
  assert.equal(directWork.externalId, "ACSM355_TM_1");
  assert.equal(directWork.code, "ACSM355");
  assert.ok(directWork.title.startsWith("龍澤慧"));

  // 完整番号搜不到时，用主番号搜索后再按 externalId 精确挑选，不拿别的卡片顶替。
  const fallback = makeProvider({ ACSM355: F.acsm355, ACSM355_TM_1: F.empty });
  const fallbackWork = await fallback.provider.fetchDetail("ACSM355_TM_1");
  assert.equal(fallback.calls.length, 2);
  assert.deepEqual(
    fallback.calls.map((call) => call.query),
    ["ACSM355_TM_1", "ACSM355"],
  );
  assert.equal(fallbackWork.externalId, "ACSM355_TM_1");
  assert.ok(fallbackWork.title.startsWith("龍澤慧"));
  assert.equal(fallbackWork.raw.detailFallback, "search");

  const baseWork = await fallback.provider.fetchDetail("ACSM355");
  assert.equal(baseWork.externalId, "ACSM355");
  assert.equal(fallback.calls.length, 2, "主番号页已在上一步缓存");
  assert.equal(fallback.calls[1].query, "ACSM355");
});

test("fetchDetail 与 supportsUrl 的错误分支：错误域名、错误路径、无效编号、查无此作", async () => {
  const { provider, calls } = makeProvider({});

  await assert.rejects(provider.fetchDetail("https://evil.example/detail.ACST432.html"), /acceed\.jp/);
  await assert.rejects(provider.fetchDetail("https://acceed.jp/products/ACST432.html"), /detail\.<作品编号>\.html/);
  await assert.rejects(provider.fetchDetail("https://acceed.jp/detail.ACST432.jpg"), /detail\.<作品编号>\.html/);
  await assert.rejects(provider.fetchDetail("ACST 432"), /无效的 ACCEED 作品编号/);
  await assert.rejects(provider.fetchDetail(""), /需要作品编号或详情页 URL/);
  await assert.rejects(provider.fetchDetail(null), TypeError);
  await assert.rejects(provider.fetchDetail(432), TypeError);
  assert.equal(calls.length, 0, "参数非法时不应发出请求");

  await assert.rejects(provider.fetchDetail("ACST999"), /未找到作品：ACST999/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].query, "ACST999");
});

test("空查询、无结果与 limit 边界都返回空数组", async () => {
  const { provider, calls } = makeProvider({});
  assert.deepEqual(await provider.search(""), []);
  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search(null), []);
  assert.deepEqual(await provider.search("ACST432", { limit: 0 }), []);
  assert.deepEqual(await provider.search("ACST432", { limit: -3 }), []);
  assert.equal(calls.length, 0);

  assert.deepEqual(await provider.search("zzzz-nohit-99999"), []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].query, "zzzz-nohit-99999");
});

test("限速与串行：并发 search 合并到队列，请求间隔不小于 delayMs", async () => {
  const delayMs = 60;
  const { provider, calls, stats } = makeProvider(
    { ACST432: F.acst432, ACSM355: F.acsm355 },
    { delayMs },
  );
  const [first, second] = await Promise.all([provider.search("ACST432"), provider.search("ACSM355")]);
  assert.equal(first.length, 1);
  assert.equal(second.length, 3);
  assert.equal(calls.length, 2);
  assert.equal(stats.maxActive, 1, "同一 provider 内不得并发请求");
  assert.ok(
    calls[1].startedAt - calls[0].finishedAt >= delayMs - 10,
    `第二次请求应在上次完成后等待 ${delayMs}ms，实际 ${Math.round(calls[1].startedAt - calls[0].finishedAt)}ms`,
  );
});

test("缓存：重复查询与详情复用同一搜索页缓存，返回克隆对象", async () => {
  const { provider, calls } = makeProvider({ ACST432: F.acst432 });

  const first = await provider.search("ACST432", { limit: 1 });
  const second = await provider.search("ACST432", { limit: 1 });
  assert.equal(calls.length, 1);
  assert.notEqual(first[0], second[0]);
  assert.notEqual(first[0].raw, second[0].raw);
  assert.notEqual(first[0].tags, second[0].tags);

  first[0].raw.detailRestricted = false;
  first[0].tags.push("__mutated__");
  first[0].actors[0].name = "__mutated__";
  const third = await provider.search("ACST432", { limit: 1 });
  assert.equal(third[0].raw.detailRestricted, true);
  assert.ok(!third[0].tags.includes("__mutated__"));
  assert.equal(third[0].actors[0].name, "あきら (彰)");

  const detail = await provider.fetchDetail("ACST432");
  assert.equal(calls.length, 1, "fetchDetail 应复用同关键词第 1 页的搜索缓存");
  assert.equal(detail.raw.detailFallback, "search");
  assert.equal(detail.raw.detailRestricted, true);
  await provider.fetchDetail("https://acceed.jp/detail.ACST432.html");
  assert.equal(calls.length, 1, "详情结果自身也有缓存");

  const cache = new Map();
  const custom = makeProvider({ ACST432: F.acst432 }, { cache });
  await custom.provider.search("ACST432");
  assert.ok([...cache.keys()].some((key) => key.includes("acceed_official:") && key.includes(":search:")));
});

test("分页：limit 超过单页 20 条时请求 search.php?p=2 并去重", async () => {
  const routes = {
    ボディ: (target) => {
      const page = Number(target.searchParams.get("p") || "1");
      return page === 1 ? buildPagedHtml(20, "P") : buildPagedHtml(20, "Q");
    },
  };
  const { provider, calls } = makeProvider(routes);
  const works = await provider.search("ボディ", { limit: 25 });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].page, null);
  assert.equal(calls[1].page, "2");
  assert.ok(calls[1].url.includes("p=2"));
  assert.equal(works.length, 25);
  assert.equal(works[0].externalId, "P001");
  assert.equal(works[19].externalId, "P020");
  assert.equal(works[20].externalId, "Q001");
  assert.equal(new Set(works.map((work) => work.externalId)).size, 25);
});

test("注入 fetchImpl 的 HTTP 错误与超时会向上抛出", async () => {
  const { provider } = makeProvider({
    ACST500: { html: "<html>server error</html>", status: 500, statusText: "Internal Server Error" },
  });
  await assert.rejects(
    () => provider.search("ACST500"),
    (error) => error instanceof Error && error.status === 500 && /HTTP 500/.test(error.message),
  );
  await assert.rejects(() => provider.fetchDetail("ACST500"), /HTTP 500/);

  const hang = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason || new Error("aborted")));
    });
  const slow = createProvider({ fetchImpl: hang, delayMs: 0, timeoutMs: 25 });
  await assert.rejects(
    () => slow.search("ACST432"),
    (error) => error instanceof Error && /abort|timeout/i.test(error.message),
  );
});

test("createProvider 校验注入参数", () => {
  const fetchImpl = async () => htmlResponse("");
  assert.throws(() => createProvider({ delayMs: -1, fetchImpl }), /delayMs/);
  assert.throws(() => createProvider({ delayMs: "abc", fetchImpl }), /delayMs/);
  assert.throws(() => createProvider({ timeoutMs: 0, fetchImpl }), /timeoutMs/);
  assert.throws(() => createProvider({ fetchImpl: null }), /fetchImpl/);
  assert.throws(() => createProvider({ fetchImpl, baseUrl: "ftp://acceed.jp" }), /baseUrl/);
  assert.throws(() => createProvider({ fetchImpl, baseUrl: "not a url" }), /baseUrl/);
});

test("normalizeCode：大写并去掉多卷/特典后缀", () => {
  assert.equal(normalizeCode("ACSM295_1"), "ACSM295");
  assert.equal(normalizeCode("ACSM355_TM_1"), "ACSM355");
  assert.equal(normalizeCode("ACST432"), "ACST432");
  assert.equal(normalizeCode("ocOn251"), "OCON251");
  assert.equal(normalizeCode("  ocon251  "), "OCON251");
  assert.equal(normalizeCode(""), "");
});
