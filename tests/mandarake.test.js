import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, supportsUrl } from "../src/providers/mandarake.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/mandarake/${name}`, import.meta.url), "utf8");
const F = {
  listGeidvd: fixture("list_geidvd.html"),
  listEmpty: fixture("list_empty.html"),
  listHunk: fixture("list_hunk.html"),
  detail4591: fixture("detail_1358754591.html"),
  detail2049: fixture("detail_1355092049.html"),
  detail8038: fixture("detail_1301768038.html"),
  detailSold: fixture("detail_1358755514.html"),
};

const PRIME_URL = "https://www.mandarake.co.jp/index2.html";
const LIST_URL = "https://order.mandarake.co.jp/order/listPage/list";
const DETAIL_URL = "https://order.mandarake.co.jp/order/detailPage/item";
const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" };
const DEFAULT_COOKIE = "tr_mndrk_user=test-session.abc; path=/; domain=.mandarake.co.jp";

function htmlResponse(body, { status = 200, statusText = "", headers = {} } = {}) {
  return new Response(body, { status, statusText, headers: { ...HTML_HEADERS, ...headers } });
}

/**
 * 模拟 Mandarake：www/index2.html 下发 tr_mndrk_user；order 子域没带该 cookie 时 302 回 www。
 * 其余响应全部来自本地 fixture。
 */
function createResponder(routes = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  let redirectBudget = Number(routes.redirectFirstOrder || 0);
  let primeCount = 0;

  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const call = {
      url: String(url),
      host: target.hostname.toLowerCase(),
      pathname: target.pathname,
      keyword: target.searchParams.get("keyword"),
      itemCode: target.searchParams.get("itemCode"),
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
      if (target.hostname.toLowerCase() === "www.mandarake.co.jp") {
        primeCount += 1;
        const cookie = typeof routes.primeCookie === "function" ? routes.primeCookie(primeCount) : routes.primeCookie;
        const headers = { ...HTML_HEADERS };
        if (cookie !== null && cookie !== undefined) headers["set-cookie"] = cookie;
        return new Response("<html><head><title>MANDARAKE</title></head><body>landing</body></html>", {
          status: routes.primeStatus ?? 200,
          headers,
        });
      }

      const cookieHeader = String(init.headers?.Cookie || "");
      if (!/(?:^|;\s*)tr_mndrk_user=/.test(cookieHeader)) {
        return htmlResponse("", { status: 302, headers: { location: "https://www.mandarake.co.jp/" } });
      }
      if (redirectBudget > 0) {
        redirectBudget -= 1;
        return htmlResponse("", { status: 302, headers: { location: "https://www.mandarake.co.jp/" } });
      }

      let entry;
      if (target.pathname === "/order/listPage/list") {
        entry = typeof routes.list === "function" ? await routes.list(call.keyword) : routes.list;
      } else if (target.pathname === "/order/detailPage/item") {
        entry =
          typeof routes.details === "function"
            ? await routes.details(call.itemCode)
            : routes.details?.[call.itemCode];
      }
      if (entry === undefined || entry === null) return htmlResponse("An error occurred.", { status: 404, statusText: "Not Found" });
      if (typeof entry === "string") return htmlResponse(entry);
      if (entry instanceof Response) return entry;
      return htmlResponse(entry.body ?? "", entry);
    } finally {
      call.finishedAt = performance.now();
      stats.active -= 1;
    }
  }
  return { fetchImpl, calls, stats };
}

function makeProvider(routes, options = {}) {
  const mock = createResponder({ primeCookie: DEFAULT_COOKIE, ...routes });
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, ...options });
  return { provider, ...mock };
}

const orderCalls = (calls) => calls.filter((call) => call.host === "order.mandarake.co.jp");
const primeCalls = (calls) => calls.filter((call) => call.host === "www.mandarake.co.jp");

test("info 与 supportsUrl：只接受 order / www 两个 Mandarake 主机，不声明番号前缀", () => {
  assert.equal(info.id, "mandarake");
  assert.equal(info.name, "まんだらけ Mandarake");
  assert.equal(info.homepage, "https://order.mandarake.co.jp/order/");
  assert.equal(info.mode, "按需查询");
  assert.equal(info.kind, "distributor");
  assert.deepEqual([...info.hosts], ["order.mandarake.co.jp", "www.mandarake.co.jp"]);
  assert.deepEqual([...info.codePrefixes], [], "站点不按番号检索，不得声明可路由的番号前缀");
  assert.ok(info.titleKeywords.includes("ゲイDVD"));
  assert.ok(info.description.length > 20);

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");

  for (const url of [
    "https://order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591",
    "http://order.mandarake.co.jp/order/listPage/list?keyword=HUNK",
    "https://www.mandarake.co.jp/index2.html",
    "https://ORDER.MANDARAKE.CO.JP/order/detailPage/item?itemCode=1358754591",
    new URL("https://order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591"),
  ]) {
    assert.equal(supportsUrl(url), true, `应接受 ${String(url)}`);
  }
  for (const url of [
    "https://img.mandarake.co.jp/webshopimg/03/81/468/0381721468/03817214680.jpg",
    "https://sub.order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591",
    "https://order.mandarake.co.jp.evil.example/order/detailPage/item?itemCode=1358754591",
    "https://evil.example/?next=https://order.mandarake.co.jp/",
    "https://order.mandarake.co.jp@evil.example/",
    "https://user:pass@order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591",
    "ftp://order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591",
    "javascript:alert(1)",
    "/order/detailPage/item?itemCode=1358754591",
    "order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591",
    "not a url",
    "",
    null,
    undefined,
    123,
  ]) {
    assert.equal(supportsUrl(url), false, `应拒绝 ${String(url)}`);
  }
});

test("首次请求先 GET www/index2.html 取 tr_mndrk_user，再带 cookie 请求列表与详情", async () => {
  const mock = makeProvider({ list: F.listGeidvd });
  const works = await mock.provider.search("ゲイDVD", { limit: 1 });

  assert.equal(works.length, 1);
  assert.equal(works[0].externalId, "1354614273");
  assert.match(works[0].raw.detailError, /HTTP 404/);
  assert.equal(mock.calls.length, 3, "会话页 1 次 + 列表 1 次 + 详情 1 次");

  const prime = mock.calls[0];
  assert.equal(prime.url, PRIME_URL);
  assert.equal(prime.headers.Cookie, undefined, "会话页请求不应伪造 cookie");
  assert.equal(prime.redirect, "manual");

  const list = mock.calls[1];
  assert.equal(list.url, `${LIST_URL}?keyword=%E3%82%B2%E3%82%A4DVD`);
  assert.equal(list.method, "GET");
  assert.equal(list.headers.Cookie, "tr_mndrk_user=test-session.abc");
  assert.match(list.headers["User-Agent"], /Mozilla\/5\.0/);
  assert.equal(list.headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(list.redirect, "manual");
  assert.equal(list.hasSignal, true);

  const detail = mock.calls[2];
  assert.equal(detail.url, `${DETAIL_URL}?itemCode=1354614273`);
  assert.equal(detail.headers.Cookie, "tr_mndrk_user=test-session.abc");
});

test("会话 cookie 缓存在注入 cache：后续 provider 实例直接复用，不再请求 www 首页", async () => {
  const cache = new Map();
  const mock = createResponder({
    primeCookie: DEFAULT_COOKIE,
    details: { 1358754591: F.detail4591, 1355092049: F.detail2049 },
  });
  const first = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache });
  await first.fetchDetail("1358754591");
  assert.equal(primeCalls(mock.calls).length, 1);
  assert.equal(cache.get("mandarake:https://order.mandarake.co.jp:session:cookie"), "tr_mndrk_user=test-session.abc");

  const before = mock.calls.length;
  const second = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache });
  const work = await second.fetchDetail("1355092049");
  assert.equal(work.title, "ACCEED アダルトDVD IKUZE20 EMPEROR");
  assert.equal(primeCalls(mock.calls).length, 1, "复用缓存 cookie，不重复取会话页");
  assert.equal(mock.calls.length, before + 1, "只发一次详情请求");
  assert.equal(mock.calls.at(-1).headers.Cookie, "tr_mndrk_user=test-session.abc");
});

test("会话 cookie 被拒（302）时重新取一次 cookie 并重试；持续 302 只重试一次后报错", async () => {
  const recovered = makeProvider({ redirectFirstOrder: 1, details: { 1358754591: F.detail4591 } });
  const work = await recovered.provider.fetchDetail("1358754591");
  assert.equal(work.title, "スーパースリー アダルトDVD ゲイ ノンケトリプルオルガスムス");
  assert.deepEqual(
    recovered.calls.map((call) => `${call.host}${call.pathname}`),
    [
      "www.mandarake.co.jp/index2.html",
      "order.mandarake.co.jp/order/detailPage/item",
      "www.mandarake.co.jp/index2.html",
      "order.mandarake.co.jp/order/detailPage/item",
    ],
  );
  assert.equal(primeCalls(recovered.calls).length, 2);
  assert.equal(orderCalls(recovered.calls).length, 2);

  const blocked = makeProvider({ redirectFirstOrder: 99, details: { 1358754591: F.detail4591 } });
  await assert.rejects(blocked.provider.fetchDetail("1358754591"), (error) => {
    assert.equal(error.status, 302);
    assert.match(error.message, /Mandarake 请求被重定向：HTTP 302/);
    return true;
  });
  assert.equal(blocked.calls.length, 4, "会话页 + 详情 + 会话页 + 详情，必须停止重试");
  assert.equal(primeCalls(blocked.calls).length, 2);
});

test("search 标题关键词：真实列表解析出 R18+ ゲイDVD，价格/店铺/售罄与缺省字段不编造", async () => {
  const mock = makeProvider({ list: F.listGeidvd });
  const works = await mock.provider.search("ゲイDVD", { limit: 3 });

  assert.deepEqual(works.map((work) => work.externalId), ["1354614273", "1356902078", "1355681781"]);
  assert.deepEqual(works.map((work) => work.title), [
    "アダルトDVD ゲイ 快活少年",
    "アダルトDVD-R ゲイ 絶倫洋熊",
    "アダルトDVD-R ゲイ 鳶職情話",
  ]);
  assert.equal(mock.calls.length, 5, "会话页 + 列表 + 前三条详情各 1 次");
  assert.equal(orderCalls(mock.calls)[0].keyword, "ゲイDVD");

  const [first, second, third] = works;
  assert.equal(first.source, "mandarake");
  assert.equal(first.code, "", "站点没有番号检索，code 必须为空");
  assert.equal(first.sourceUrl, `${DETAIL_URL}?itemCode=1354614273`);
  assert.equal(first.raw.adult, true);
  assert.equal(first.raw.soldOut, false);
  assert.equal(first.raw.shop, "コンプレックス");
  assert.equal(first.raw.price, 2400);
  assert.equal(first.raw.priceTaxIncluded, 2640);
  assert.equal(first.raw.stock, "在庫確認します");
  assert.match(first.raw.itemNumber, /^2cmp-.*\(0383\d+\)$/);
  assert.equal(first.coverUrl, "https://img.mandarake.co.jp/webshopimg/03/83/405/0383134405/s_03831344050.jpg");
  assert.equal(first.raw.rawTitle, first.title);
  for (const work of works) {
    assert.equal(work.releaseDate, null);
    assert.equal(work.runtime, null);
    assert.equal(work.rating, null);
    assert.equal(work.plot, "");
    assert.equal(work.studio, "");
    assert.equal(work.label, "");
    assert.deepEqual(work.actors, []);
    assert.deepEqual(work.tags, []);
    assert.deepEqual(work.sampleImages, []);
    assert.match(work.coverUrl, /^https:\/\/img\.mandarake\.co\.jp\//);
    assert.match(work.raw.detailError, /HTTP 404/);
  }
  assert.equal(second.raw.soldOut, true, "列表页的売り切れ");
  assert.equal(second.raw.price, 3200);
  assert.equal(second.raw.priceTaxIncluded, 3520);
  assert.equal(third.raw.price, 2400);
});

test("search 第一页 48 件全解析并合并详情：售罄、含税价、商品状态、分类、样例图", async () => {
  const mock = makeProvider({
    list: F.listGeidvd,
    details: (itemCode) => (itemCode === "1358755514" ? F.detailSold : undefined),
  });
  const works = await mock.provider.search("ゲイDVD", { limit: 100 });

  assert.equal(works.length, 48, "站点列表一页 48 件，limit 超出后只取第一页");
  assert.equal(new Set(works.map((work) => work.externalId)).size, 48);
  assert.equal(orderCalls(mock.calls).filter((call) => call.pathname === "/order/listPage/list").length, 1);
  assert.equal(orderCalls(mock.calls).filter((call) => call.pathname === "/order/detailPage/item").length, 48);
  assert.ok(works.every((work) => work.raw.adult === true), "该结果页 48 件全部带 data-adult=1");

  const sold = works.find((work) => work.externalId === "1358755514");
  assert.ok(sold, "售罄商品 1358755514 应在第一页");
  assert.equal(sold.title, "Freedom Video アダルトDVD-R ゲイ ジャニ系フェチ３", "角标「新着商品」不进标题");
  assert.equal(sold.raw.soldOut, true);
  assert.equal(sold.raw.adult, true);
  assert.equal(sold.raw.price, 600);
  assert.equal(sold.raw.priceTaxIncluded, 660);
  assert.equal(sold.raw.shop, "中野店 禁書房", "详情页店铺覆盖列表页简称");
  assert.equal(sold.raw.condition, "(7)並");
  assert.deepEqual(sold.raw.categories, ["禁書房", "アダルト", "アダルトDVD"]);
  assert.equal(sold.raw.itemNumber, "knsb230905-00MGYUGQ (0381721445-0000000)");
  assert.equal(sold.raw.packageSize, "190mm x 135mm x 15mm / 100g");
  assert.deepEqual(sold.tags, ["Freedom Video", "アダルトDVD", "Adult Video", "ゲイ"]);
  assert.equal(sold.coverUrl, "https://img.mandarake.co.jp/webshopimg/03/81/445/0381721445/03817214450.jpg");
  assert.deepEqual(sold.sampleImages, ["https://img.mandarake.co.jp/webshopimg/03/81/445/0381721445/03817214451.jpg"]);
});

test("search 混排 fixture：默认 limit=8、成人/非成人标记、limit 100 返回 12 条；空查询不发请求", async () => {
  const defaults = makeProvider({ list: F.listHunk });
  const first = await defaults.provider.search("HUNK");
  assert.equal(first.length, 8, "默认 limit 为 8");
  assert.equal(orderCalls(defaults.calls).length, 9, "列表 + 前 8 条详情");

  const all = makeProvider({ list: F.listHunk });
  const works = await all.provider.search("HUNK", { limit: 100 });
  assert.equal(works.length, 12);
  const toy = works.find((work) => work.externalId === "1301768038");
  assert.equal(toy.title, "NECA PLAYER SELECT HUNK 7インチ");
  assert.equal(toy.raw.adult, false);
  assert.equal(toy.raw.price, 6000);
  assert.equal(toy.raw.priceTaxIncluded, 6600);
  assert.equal(toy.raw.shop, "コンプレックス");
  assert.equal(toy.coverUrl, "https://img.mandarake.co.jp/shopimg/00/00/504/213/s_0000504213_1.jpg");
  assert.equal(toy.code, "");
  const adult = works.find((work) => work.externalId === "1223159105");
  assert.equal(adult.raw.adult, true);
  assert.match(adult.title, /HUNK CANDY2/);

  const idle = makeProvider({ list: F.listHunk });
  assert.deepEqual(await idle.provider.search("   "), []);
  assert.deepEqual(await idle.provider.search(null), []);
  assert.deepEqual(await idle.provider.search("HUNK", { limit: 0 }), []);
  assert.deepEqual(await idle.provider.search("HUNK", { limit: -3 }), []);
  assert.equal(idle.calls.length, 0, "空查询/limit<=0 不得发请求");
});

test("番号关键词（KPP-1132 / KPAN030 / HUNK-190）在 Mandarake 没有结果，返回空且不伪造番号", async () => {
  const mock = makeProvider({ list: F.listEmpty });
  for (const keyword of ["KPP-1132", "KPAN030", "HUNK-190"]) {
    const works = await mock.provider.search(keyword);
    assert.deepEqual(works, [], `${keyword} 应返回空`);
  }
  assert.deepEqual(
    orderCalls(mock.calls).map((call) => call.keyword),
    ["KPP-1132", "KPAN030", "HUNK-190"],
  );
  assert.equal(orderCalls(mock.calls).every((call) => call.pathname === "/order/listPage/list"), true);
  assert.equal(primeCalls(mock.calls).length, 1, "同一实例只取一次会话 cookie");
});

test("fetchDetail 真实详情页：标题/价格/店铺/状态/标签/图库，不提供日期与演员", async () => {
  const mock = makeProvider({
    details: {
      1358754591: F.detail4591,
      1355092049: F.detail2049,
      1301768038: F.detail8038,
      1358755514: F.detailSold,
    },
  });

  const work = await mock.provider.fetchDetail("1358754591");
  assert.equal(mock.calls.length, 2, "会话页 + 详情");
  assert.equal(work.source, "mandarake");
  assert.equal(work.externalId, "1358754591");
  assert.equal(work.sourceUrl, `${DETAIL_URL}?itemCode=1358754591`);
  assert.equal(work.code, "");
  assert.equal(work.title, "スーパースリー アダルトDVD ゲイ ノンケトリプルオルガスムス");
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.plot, "");
  assert.equal(work.releaseDate, null);
  assert.equal(work.runtime, null);
  assert.equal(work.studio, "");
  assert.equal(work.label, "");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://img.mandarake.co.jp/webshopimg/03/81/468/0381721468/03817214680.jpg");
  assert.deepEqual(work.sampleImages, ["https://img.mandarake.co.jp/webshopimg/03/81/468/0381721468/03817214681.jpg"]);
  assert.equal(work.fanartUrl, work.sampleImages[0]);
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, ["スーパースリー", "アダルトDVD", "Adult Video", "ゲイ"]);
  assert.equal(work.raw.itemCode, "1358754591");
  assert.equal(work.raw.adult, true);
  assert.equal(work.raw.shop, "中野店 禁書房");
  assert.equal(work.raw.itemNumber, "knsb230904-00MGYTR3 (0381721468-0000000)");
  assert.equal(work.raw.stock, "在庫確認します");
  assert.equal(work.raw.price, 1000);
  assert.equal(work.raw.priceTaxIncluded, null);
  assert.equal(work.raw.soldOut, null);
  assert.equal(work.raw.condition, "(7)並");
  assert.deepEqual(work.raw.categories, ["禁書房", "アダルト", "アダルトDVD"]);
  assert.equal(work.raw.packageSize, "190mm x 135mm x 15mm / 100g");
  assert.equal(work.raw.rawTitle, work.title);

  const acceed = await mock.provider.fetchDetail({ externalId: "1355092049" });
  assert.equal(acceed.title, "ACCEED アダルトDVD IKUZE20 EMPEROR");
  assert.equal(acceed.raw.adult, true);
  assert.equal(acceed.raw.shop, "名古屋店");
  assert.equal(acceed.raw.price, 1000);
  assert.deepEqual(acceed.tags, ["ACCEED", "アダルトDVD", "Adult Video", "ゲイ"]);
  assert.equal(acceed.coverUrl, "https://img.mandarake.co.jp/webshopimg/03/67/963/0367073963/03670739632.jpg");
  assert.deepEqual(acceed.sampleImages, ["https://img.mandarake.co.jp/webshopimg/03/67/963/0367073963/03670739633.jpg"]);

  const toy = await mock.provider.fetchDetail("1301768038");
  assert.equal(toy.title, "NECA PLAYER SELECT HUNK 7インチ");
  assert.equal(toy.raw.adult, false);
  assert.equal(toy.raw.price, 6000);
  assert.equal(toy.raw.condition, "未開封・パッケージいたみ");
  assert.deepEqual(toy.tags, ["NECA", "PLAYER SELECT", "BIOHAZARD"]);
  assert.deepEqual(toy.sampleImages, ["https://img.mandarake.co.jp/shopimg/00/00/504/213/0000504213_2.jpg"]);
  assert.equal(toy.coverUrl, "https://img.mandarake.co.jp/shopimg/00/00/504/213/0000504213_1.jpg");

  const sold = await mock.provider.fetchDetail("1358755514");
  assert.equal(sold.title, "Freedom Video アダルトDVD-R ゲイ ジャニ系フェチ３");
  assert.equal(sold.raw.adult, true);
  assert.equal(sold.raw.price, 600);
  assert.equal(mock.calls.length, 5, "会话页 + 4 条详情");
});

test("fetchDetail 接受商品编号/对象/站内路径/URL 并命中缓存；非法引用不发请求", async () => {
  const mock = makeProvider({ details: { 1358754591: F.detail4591 } });
  const byCode = await mock.provider.fetchDetail("1358754591");
  const byObject = await mock.provider.fetchDetail({ externalId: "1358754591" });
  const byPath = await mock.provider.fetchDetail("/order/detailPage/item?itemCode=1358754591&ref=list");
  const byUrl = await mock.provider.fetchDetail(
    "https://order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591&ref=list&keyword=HUNK#gallery",
  );
  const byUrlObject = await mock.provider.fetchDetail(
    new URL("https://www.mandarake.co.jp/order/detailPage/item?itemCode=1358754591"),
  );
  for (const work of [byObject, byPath, byUrl, byUrlObject]) {
    assert.equal(work.externalId, "1358754591");
    assert.equal(work.title, byCode.title);
  }
  assert.equal(mock.calls.length, 2, "同一商品只发一次详情请求（会话页 + 详情）");
  assert.equal(orderCalls(mock.calls)[0].itemCode, "1358754591");

  const before = mock.calls.length;
  for (const bad of [
    "",
    "   ",
    "abc",
    "12345",
    "1234567890123",
    "/order/listPage/list?keyword=HUNK",
    `${DETAIL_URL}?itemCode=abc`,
    `${DETAIL_URL}?itemCode=`,
    "https://img.mandarake.co.jp/order/detailPage/item?itemCode=1358754591",
    "https://order.mandarake.co.jp.evil.example/order/detailPage/item?itemCode=1358754591",
    "not a url",
    null,
    undefined,
    123,
  ]) {
    await assert.rejects(mock.provider.fetchDetail(bad), `${String(bad)} 应被拒绝`);
  }
  assert.equal(mock.calls.length, before, "非法引用不得发请求");
});

test("缓存键按来源/基址/类型/关键字段隔离；相同关键词与详情复用缓存", async () => {
  const cache = new Map();
  // 列表前两条没有单独 fixture，用任意真实详情页充当 200 响应，只验证缓存计数与键。
  const routes = { list: F.listHunk, details: () => F.detail8038 };
  const mock = createResponder({ primeCookie: DEFAULT_COOKIE, ...routes });
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache });
  await provider.search("HUNK", { limit: 2 });
  const firstCallCount = mock.calls.length;
  await provider.search("HUNK", { limit: 2 });
  assert.equal(mock.calls.length, firstCallCount, "相同关键词与已抓详情全部命中缓存");
  assert.ok(cache.has("mandarake:https://order.mandarake.co.jp:list:HUNK"));
  assert.ok(cache.has("mandarake:https://order.mandarake.co.jp:detail:1296104432"));
  await provider.fetchDetail("1239234840");
  await provider.fetchDetail("1239234840");
  assert.ok(cache.has("mandarake:https://order.mandarake.co.jp:detail:1239234840"));
  assert.equal(mock.calls.length, firstCallCount + 1);
});

test("详情 404 报错带 status；失败不阻塞后续请求（队列继续）", async () => {
  const mock = makeProvider({
    list: (keyword) => {
      if (keyword === "boom") throw new Error("list exploded");
      return F.listHunk;
    },
    details: { 1358754591: F.detail4591 },
  });

  await assert.rejects(mock.provider.fetchDetail("9999999999"), (error) => {
    assert.equal(error.status, 404);
    assert.match(error.message, /Mandarake 请求失败：HTTP 404/);
    return true;
  });
  await assert.rejects(mock.provider.search("boom"), /list exploded/);
  const works = await mock.provider.search("HUNK", { limit: 1 });
  assert.equal(works.length, 1, "前面的网络/解析错误不应卡死队列");
  const ok = await mock.provider.fetchDetail("1358754591");
  assert.equal(ok.title, "スーパースリー アダルトDVD ゲイ ノンケトリプルオルガスムス");
});

test("delayMs 串行限速：请求间至少间隔 delayMs，且同一实例不并发", async () => {
  const mock = makeProvider({ list: F.listHunk, details: {} }, { delayMs: 40 });
  await mock.provider.search("HUNK", { limit: 1 });
  assert.equal(mock.calls.length, 3);
  assert.equal(mock.stats.maxActive, 1);
  for (let index = 1; index < mock.calls.length; index += 1) {
    const gap = mock.calls[index].startedAt - mock.calls[index - 1].finishedAt;
    assert.ok(gap >= 30, `第 ${index} 次请求间隔 ${Math.round(gap)}ms 应接近 delayMs=40`);
  }
});

test("options 校验：delayMs/timeoutMs/fetchImpl/baseUrl", () => {
  const fetchImpl = async () => htmlResponse("");
  assert.throws(() => createProvider({ fetchImpl, delayMs: -1 }), RangeError);
  assert.throws(() => createProvider({ fetchImpl, delayMs: Number.NaN }), RangeError);
  assert.throws(() => createProvider({ fetchImpl, timeoutMs: 0 }), RangeError);
  assert.throws(() => createProvider({ fetchImpl, timeoutMs: -5 }), RangeError);
  assert.throws(() => createProvider({ fetchImpl: null }), TypeError);
  assert.throws(() => createProvider({ fetchImpl, baseUrl: "ftp://order.mandarake.co.jp" }), /baseUrl/);
  assert.throws(() => createProvider({ fetchImpl, baseUrl: "not a url" }), /baseUrl/);
  const base = createProvider({ fetchImpl, delayMs: 0, baseUrl: "https://order.mandarake.co.jp/" });
  assert.equal(typeof base.search, "function");
});
