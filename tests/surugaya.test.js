// 说明（2026-12-27）：www.suruga-ya.jp 在本机被 Cloudflare Managed Challenge 403 拦截。
// fixtures 中的商品编号、标题、メーカー、型番、発売日、定価、售价取自公开索引里的
// 真实駿河屋商品片段；页面骨架按公开 scraper（KomgaScrape / surugaya-scraper / pricewave-girls）
// 实测过的选择器重建。它们不是服务端原始响应；测试全程离线、不联网。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/surugaya.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/surugaya/${name}`, import.meta.url), "utf8");
const F = {
  searchGeidvd: fixture("search_geidvd.html"),
  searchKpan: fixture("search_kpan-043.html"),
  searchEmpty: fixture("search_empty.html"),
  searchAgeGate: fixture("search_age_gate.html"),
  searchChallenge: fixture("search_challenge.html"),
  detail131901604: fixture("detail_131901604.html"),
  detail131950054: fixture("detail_131950054.html"),
  detail131946614: fixture("detail_131946614.html"),
  detailNotFound: fixture("detail_not_found.html"),
  detailAgeGate: fixture("detail_age_gate.html"),
  detailNoTitle: fixture("detail_no_title.html"),
};

const AGE_COOKIE = "safe_search_option=3; safe_search_expired=3";
const HTML_HEADERS = { "content-type": "text/html; charset=UTF-8" };

function htmlResponse(body, { status = 200, statusText = "", headers = {} } = {}) {
  return new Response(body, { status, statusText, headers: { ...HTML_HEADERS, ...headers } });
}

/** 记录每次请求的 URL、请求头与并发数；所有响应均来自本地 fixture 或测试内联 HTML。 */
function createResponder(routes = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const call = {
      url: String(url),
      pathname: target.pathname,
      searchParams: target.searchParams,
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
      if (target.pathname === "/search") {
        const word = target.searchParams.get("search_word") || "";
        entry = Object.hasOwn(routes.search || {}, word) ? routes.search[word] : routes.searchDefault;
      } else if (target.pathname.startsWith("/product/detail/")) {
        const id = target.pathname.slice("/product/detail/".length);
        entry = routes.details?.[id];
      } else {
        entry = routes.pages?.[target.pathname];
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

function makeProvider(routes, options = {}) {
  const mock = createResponder(routes);
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, ...options });
  return { provider, ...mock };
}

const detailRoutes = {
  "131901604": F.detail131901604,
  "131950054": F.detail131950054,
  "131946614": F.detail131946614,
};

test("info 与 supportsUrl：只接受 suruga-ya.jp 两个页面主机", () => {
  assert.equal(info.id, "surugaya");
  assert.equal(info.name, "駿河屋 Surugaya");
  assert.equal(info.kind, "distributor");
  assert.equal(info.mode, "按需查询");
  assert.equal(info.homepage, "https://www.suruga-ya.jp/");
  assert.deepEqual([...info.hosts], ["www.suruga-ya.jp", "suruga-ya.jp"]);
  assert.ok(info.codePrefixes.includes("KPAN"));
  assert.ok(info.codePrefixes.includes("KBEA"));
  assert.ok(info.codePrefixes.includes("KPP"));
  assert.ok(info.codePrefixes.includes("HNK"));
  assert.ok(info.titleKeywords.includes("ゲイDVD"));
  assert.ok(info.description.length > 10);

  assert.equal(supportsUrl("https://www.suruga-ya.jp/product/detail/131901604"), true);
  assert.equal(supportsUrl("http://suruga-ya.jp/search?search_word=x"), true);
  assert.equal(supportsUrl(new URL("https://www.suruga-ya.jp/")), true);
  // 图片 CDN 不是页面主机；不得用它做 URL 导入。
  assert.equal(supportsUrl("https://cdn.suruga-ya.jp/database/pics/game/131901604.jpg"), false);
  assert.equal(supportsUrl("https://suruga-ya.jp.evil.example/product/detail/131901604"), false);
  assert.equal(supportsUrl("https://user:pass@www.suruga-ya.jp/product/detail/131901604"), false);
  assert.equal(supportsUrl("javascript:alert(1)"), false);
  assert.equal(supportsUrl(""), false);
  assert.equal(supportsUrl(null), false);
});

test("normalizeCode：型番补连字符、去销售后缀、全角与大小写归一", () => {
  assert.equal(normalizeCode("kpan-043"), "KPAN-043");
  assert.equal(normalizeCode("KPAN043"), "KPAN-043");
  assert.equal(normalizeCode("KPP_062_DVD"), "KPP-062");
  assert.equal(normalizeCode("HNK-075"), "HNK-075");
  assert.equal(normalizeCode("we bsdv 001"), "WEBSDV-001");
  assert.equal(normalizeCode("COAVBSD-01"), "COAVBSD-01");
  assert.equal(normalizeCode("  ＫＰＡＮ－０４３ "), "KPAN-043");
  assert.equal(normalizeCode("KPP-1132B"), "KPP-1132B");
  assert.equal(normalizeCode("XYZ"), "XYZ");
  assert.equal(normalizeCode(""), "");
  assert.equal(normalizeCode(null), "");
});

test("fetchDetail 接受商品编号、站内路径、externalId 与绝对 URL，并命中缓存", async () => {
  const { provider, calls } = makeProvider({ details: detailRoutes });
  const byId = await provider.fetchDetail("131901604");
  const byObject = await provider.fetchDetail({ externalId: "131901604" });
  const byPath = await provider.fetchDetail("/product/detail/131901604");
  const byUrl = await provider.fetchDetail("https://www.suruga-ya.jp/product/detail/131901604?branch_number=0001#price");
  const bySource = await provider.fetchDetail({ sourceUrl: "https://www.suruga-ya.jp/product/detail/131901604" });

  assert.equal(byId.code, "KPAN-043");
  assert.equal(byId.sourceUrl, "https://www.suruga-ya.jp/product/detail/131901604");
  for (const work of [byObject, byPath, byUrl, bySource]) {
    assert.equal(work.externalId, "131901604");
    assert.equal(work.title, byId.title);
  }
  // 同一作品只发一次请求。
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, "/product/detail/131901604");
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].headers.Cookie, AGE_COOKIE);
  assert.match(calls[0].headers["User-Agent"], /Mozilla\/5\.0/);
  assert.equal(calls[0].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(calls[0].hasSignal, true);

  const other = await provider.fetchDetail({ externalId: "131946614" });
  assert.equal(other.externalId, "131946614");
  assert.equal(other.code, "");
  assert.deepEqual(
    calls.map((call) => call.pathname),
    ["/product/detail/131901604", "/product/detail/131946614"],
  );
});

test("详情解析（131901604）：标题、メーカー、型番、発売日、定価、售价、品切れ、封面", async () => {
  const { provider } = makeProvider({ details: detailRoutes });
  const work = await provider.fetchDetail("131901604");

  assert.equal(work.source, "surugaya");
  assert.equal(work.externalId, "131901604");
  assert.equal(work.sourceUrl, "https://www.suruga-ya.jp/product/detail/131901604");
  assert.equal(work.code, "KPAN-043");
  assert.equal(work.title, "近親相姦 義父さん、もう我慢できないよ");
  assert.equal(work.originalTitle, "ゲイDVD 近親相姦 義父さん、もう我慢できないよ");
  assert.equal(work.plot, "");
  assert.equal(work.releaseDate, "2018-05-18");
  assert.equal(work.runtime, null);
  assert.equal(work.studio, "ケーオーカンパニー");
  assert.equal(work.label, "");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://cdn.suruga-ya.jp/database/pics/game/131901604.jpg");
  assert.equal(work.fanartUrl, "");
  assert.deepEqual(work.sampleImages, []);
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, ["ゲイDVD"]);

  assert.equal(work.raw.productId, "131901604");
  assert.equal(work.raw.rawTitle, "ゲイDVD 近親相姦 義父さん、もう我慢できないよ");
  assert.equal(work.raw.managementNumber, "131901604001");
  assert.equal(work.raw.maker, "ケーオーカンパニー");
  assert.equal(work.raw.modelNumber, "KPAN-043");
  assert.equal(work.raw.jan, "");
  assert.equal(work.raw.releaseDate, "2018-05-18");
  assert.equal(work.raw.listPrice, 11000);
  assert.equal(work.raw.listPriceText, "11,000円");
  assert.equal(work.raw.salePrice, 285);
  assert.equal(work.raw.condition, "中古");
  assert.equal(work.raw.stockStatus, "out_of_stock");
  assert.equal(work.raw.category, "ゲイDVD");
  assert.equal(work.raw.ageRestricted, true);
  assert.equal(work.raw.fields["型番"], "KPAN-043");
  assert.equal(work.raw.fields["JAN"], undefined);
});

test("详情解析（131950054 / 131946614）：售价与在库、缺型番、photo.php 转 CDN", async () => {
  const { provider } = makeProvider({ details: detailRoutes });

  const kbea = await provider.fetchDetail("131950054");
  assert.equal(kbea.code, "KBEA-298");
  assert.equal(kbea.title, "スリ筋巨根ノンケ雄穴崩壊計画 加々美明宏編");
  assert.equal(kbea.originalTitle, "ゲイDVD スリ筋巨根ノンケ雄穴崩壊計画 加々美明宏編（ＡＶ）");
  assert.equal(kbea.releaseDate, "2020-06-18");
  assert.equal(kbea.studio, "ケーオーカンパニー");
  assert.equal(kbea.raw.listPrice, 11550);
  assert.equal(kbea.raw.salePrice, 240);
  assert.equal(kbea.raw.condition, "中古");
  assert.equal(kbea.raw.stockStatus, "in_stock");
  assert.equal(kbea.coverUrl, "https://cdn.suruga-ya.jp/database/pics/game/131950054.jpg");
  assert.deepEqual(kbea.tags, ["ゲイDVD"]);

  const dream = await provider.fetchDetail("131946614");
  assert.equal(dream.code, "");
  assert.equal(dream.title, "スーパーワイルドボーイ 2 [DVD-R]");
  assert.equal(dream.originalTitle, "ゲイDVD スーパーワイルドボーイ 2 [DVD-R]（ＡＶ）");
  assert.equal(dream.studio, "Dream Navigation");
  assert.equal(dream.releaseDate, "2012-11-15");
  assert.equal(dream.raw.listPrice, 8800);
  assert.equal(dream.raw.salePrice, 570);
  assert.equal(dream.raw.condition, "中古");
  assert.equal(dream.raw.stockStatus, "in_stock");
  assert.equal(dream.raw.modelNumber, "");
  assert.equal(dream.raw.jan, "");
  // 无 og:image 时取 #item_image；photo.php?shinaban= 改写为 CDN 直链。
  assert.equal(dream.coverUrl, "https://cdn.suruga-ya.jp/database/pics/game/131946614.jpg");
  assert.deepEqual(dream.sampleImages, []);
});

test("search 型番直达：卡片标题不含番号时，以详情页型番确认；搜索 URL 不带 adult_s", async () => {
  const { provider, calls, stats } = makeProvider({
    search: { "KPAN-043": F.searchKpan, kpan043: F.searchKpan },
    details: detailRoutes,
  });
  const works = await provider.search("KPAN-043");
  assert.equal(works.length, 1);
  assert.equal(works[0].externalId, "131901604");
  assert.equal(works[0].code, "KPAN-043");
  assert.equal(works[0].title, "近親相姦 義父さん、もう我慢できないよ");
  assert.equal(works[0].sourceUrl, "https://www.suruga-ya.jp/product/detail/131901604");
  assert.equal(works[0].raw.detailError, undefined);
  assert.equal(works[0].raw.salePrice, 285);
  assert.equal(works[0].raw.stockStatus, "out_of_stock");

  assert.deepEqual(
    calls.map((call) => call.pathname),
    ["/search", "/product/detail/131901604"],
  );
  const searchCall = calls[0];
  assert.equal(searchCall.method, "GET");
  assert.equal(searchCall.searchParams.get("category"), "");
  assert.equal(searchCall.searchParams.get("search_word"), "KPAN-043");
  assert.equal(searchCall.searchParams.get("searchbox"), "1");
  assert.equal(searchCall.searchParams.has("adult_s"), false);
  assert.equal(searchCall.headers.Cookie, AGE_COOKIE);
  assert.equal(stats.maxActive, 1);

  // 大小写/无连字符写法同样能识别为番号。
  const lower = await provider.search("kpan043", { limit: 1 });
  assert.equal(lower.length, 1);
  assert.equal(lower[0].code, "KPAN-043");
  assert.equal(calls.filter((call) => call.pathname === "/search").length, 2);
  assert.equal(calls.filter((call) => call.pathname === "/product/detail/131901604").length, 1, "详情缓存命中");
});

test("search 关键词：标题筛选、排序、limit、按需补详情", async () => {
  const { provider, calls } = makeProvider({
    search: {
      "ゲイDVD": F.searchGeidvd,
      "スリ筋": F.searchGeidvd,
      "存在しない作品XYZ": F.searchGeidvd,
    },
    details: detailRoutes,
  });

  const limited = await provider.search("ゲイDVD", { limit: 2 });
  assert.deepEqual(
    limited.map((work) => work.externalId),
    ["131901604", "131950054"],
  );
  assert.equal(limited[0].code, "KPAN-043");
  assert.equal(limited[1].code, "KBEA-298");
  assert.deepEqual(
    calls.map((call) => call.pathname),
    ["/search", "/product/detail/131901604", "/product/detail/131950054"],
  );

  const one = await provider.search("スリ筋", { limit: 1 });
  assert.equal(one.length, 1);
  assert.equal(one[0].externalId, "131950054");
  assert.equal(one[0].code, "KBEA-298");
  assert.equal(one[0].raw.stockStatus, "in_stock");

  const noMatch = await provider.search("存在しない作品XYZ");
  assert.deepEqual(noMatch, []);
  // 标题无命中且不是番号前缀时不抓详情。
  assert.equal(calls.filter((call) => call.pathname === "/search").length, 3);
  assert.equal(calls.filter((call) => call.pathname.startsWith("/product/detail/")).length, 2);
});

test("search 番号前缀：纯字母前缀可从详情型番补命中", async () => {
  const { provider, calls } = makeProvider({
    search: { "KPAN": F.searchGeidvd },
    details: detailRoutes,
  });
  const works = await provider.search("KPAN", { limit: 2 });
  assert.equal(works.length, 1);
  assert.equal(works[0].code, "KPAN-043");
  // 前缀查询会看前几条详情以确认型番。
  assert.equal(calls.filter((call) => call.pathname === "/search").length, 1);
  assert.ok(calls.filter((call) => call.pathname.startsWith("/product/detail/")).length >= 1);
});

test("search 空结果：404/200 的「検索結果は０件です」都返回 []；空查询不发请求", async () => {
  const empty404 = makeProvider({
    search: { "なし-404": { status: 404, statusText: "Not Found", body: F.searchEmpty } },
  });
  assert.deepEqual(await empty404.provider.search("なし-404"), []);
  assert.equal(empty404.calls.length, 1);

  const empty200 = makeProvider({ search: { "なし-200": F.searchEmpty } });
  assert.deepEqual(await empty200.provider.search("なし-200"), []);
  assert.equal(empty200.calls.length, 1);

  const idle = makeProvider({});
  assert.deepEqual(await idle.provider.search(""), []);
  assert.deepEqual(await idle.provider.search("   "), []);
  assert.deepEqual(await idle.provider.search(null), []);
  assert.deepEqual(await idle.provider.search("ゲイDVD", { limit: 0 }), []);
  assert.equal(idle.calls.length, 0);
});

test("搜索卡片字段：价格、状态、封面、年龄标记与字段缺失", async () => {
  const { provider } = makeProvider({
    // 详情全部不可用，检查搜索结果卡片自身保留了哪些真实线索。
    search: { "ゲイDVD": F.searchGeidvd },
  });
  const works = await provider.search("ゲイDVD", { limit: 3 });
  assert.equal(works.length, 3);
  for (const work of works) {
    assert.equal(work.source, "surugaya");
    assert.equal(work.code, "");
    assert.match(work.raw.detailError, /未找到商品/);
    assert.ok(work.coverUrl.startsWith("https://cdn.suruga-ya.jp/database/pics/game/"));
    assert.equal(work.raw.ageRestricted, true);
    assert.deepEqual(work.sampleImages, []);
  }
  const soldout = works.find((work) => work.externalId === "131901604");
  assert.equal(soldout.title, "近親相姦 義父さん、もう我慢できないよ");
  assert.equal(soldout.raw.salePrice, 285);
  assert.equal(soldout.raw.condition, "中古");
  assert.equal(soldout.raw.cardStockStatus, "out_of_stock");
  assert.equal(soldout.studio, "ケーオーカンパニー");
  assert.equal(soldout.releaseDate, "2018-05-18");

  const dream = works.find((work) => work.externalId === "131946614");
  assert.equal(dream.title, "スーパーワイルドボーイ 2 [DVD-R]");
  assert.equal(dream.raw.salePrice, 570);
  assert.equal(dream.studio, "Dream Navigation");
  assert.equal(dream.raw.category, "ゲイDVD");
});

test("详情售价：排除「その他の状態を選ぶ」与「他のショップ」；タイムセール取现价", async () => {
  const inline = (body) => `<!DOCTYPE html><html><head><title>ゲイDVD テスト</title></head><body>${body}</body></html>`;
  const baseTable = `
    <h1>ゲイDVD 近親相姦 義父さん、もう我慢できないよ</h1>
    <p>この商品は成人向け商品です。18歳以上の方のみご購入できます。</p>
    <table class="tbl_product_info">
      <tr><th>管理番号</th><td>中古 ：131901604001</td><th>メーカー</th><td>ケーオーカンパニー</td></tr>
      <tr><th>発売日</th><td>2018/05/18</td><th>定価</th><td>11,000円</td><th>型番</th><td>KPAN-043</td></tr>
    </table>`;
  const cases = [
    ["中古 285円 (税込) 新品 3,000円 (税込)", 285, "中古"],
    ["新品 3,000円 (税込) 中古 285円 (税込)", 3000, "新品"],
    ["予約 4,500円 (税込)", 4500, "予約"],
    ["中古 ※タイムセール 6,000円 5,400円 (税込)", 5400, "中古"],
  ];
  for (const [priceText, expectedPrice, expectedCondition] of cases) {
    const { provider } = makeProvider({
      details: { "131901604": inline(`${baseTable}<div class="item_price">${priceText}</div><p>カートに入れる</p>`) },
    });
    const work = await provider.fetchDetail("131901604");
    assert.equal(work.raw.salePrice, expectedPrice, priceText);
    assert.equal(work.raw.condition, expectedCondition, priceText);
    assert.equal(work.raw.listPrice, 11000, "定価不得被当成售价");
    assert.equal(work.raw.stockStatus, "in_stock");
  }

  const otherOnly = makeProvider({
    details: {
      "131901604": inline(
        `${baseTable}<div class="item_price">中古 285円 (税込)</div><p>品切れ中です。</p>` +
          `<h2>その他の状態を選ぶ</h2><div>中古 箱・ジャケット・ケース不備（中） 6,500円 (税込)</div>` +
          `<h2>他のショップ</h2><div>他のショップ (5) 6,780円 ～</div>`,
      ),
    },
  });
  const other = await otherOnly.provider.fetchDetail("131901604");
  assert.equal(other.raw.salePrice, 285, "其他状态与其他店铺价格不得覆盖主售价");
  assert.equal(other.raw.condition, "中古");
  assert.equal(other.raw.stockStatus, "out_of_stock");

  const outOnly = makeProvider({
    details: { "131901604": inline(`${baseTable}<p>品切れ中です。</p><h2>他のショップ</h2><div>他のショップ (5) 6,780円 ～</div>`) },
  });
  const out = await outOnly.provider.fetchDetail("131901604");
  assert.equal(out.raw.salePrice, null, "品切れ时不得用其他店铺价格充当主售价");
  assert.equal(out.raw.stockStatus, "out_of_stock");
});

test("JAN：详情表出现 JAN 行时解析，缺失时保持空串", async () => {
  const body = `<!DOCTYPE html><html><head><title>ゲイDVD テスト</title></head><body>
    <h1>ゲイDVD 近親相姦 義父さん、もう我慢できないよ</h1>
    <p>この商品は成人向け商品です。18歳以上の方のみご購入できます。</p>
    <div class="item_price">中古 285円 (税込)</div>
    <table class="tbl_product_info">
      <tr><th>管理番号</th><td>中古 ：131901604001</td><th>メーカー</th><td>ケーオーカンパニー</td></tr>
      <tr><th>発売日</th><td>2018/05/18</td><th>定価</th><td>11,000円</td><th>型番</th><td>KPAN-043</td></tr>
      <tr><th>JANコード</th><td>4580276794248</td></tr>
    </table></body></html>`;
  const { provider } = makeProvider({ details: { "131901604": body } });
  const work = await provider.fetchDetail("131901604");
  assert.equal(work.raw.jan, "4580276794248");

  const noJan = makeProvider({ details: { "131901604": F.detail131901604 } });
  const without = await noJan.provider.fetchDetail("131901604");
  assert.equal(without.raw.jan, "");
});

test("年龄确认 Cookie 可关闭；搜索 URL 始终不带 adult_s", async () => {
  const { provider, calls } = makeProvider(
    { search: { "KPAN-043": F.searchKpan }, details: detailRoutes },
    { ageConfirmed: false },
  );
  await provider.search("KPAN-043");
  assert.equal(calls[0].pathname, "/search");
  assert.equal(calls[0].headers.Cookie, undefined);
  assert.equal(calls[0].searchParams.has("adult_s"), false);
});

test("成人确认页、Cloudflare 校验页、结构异常、404/500 都抛出清晰错误", async () => {
  const searchGate = makeProvider({ search: { adult: F.searchAgeGate } });
  await assert.rejects(searchGate.provider.search("adult"), /搜索页要求年龄确认/);

  const detailGate = makeProvider({ details: { "131901604": F.detailAgeGate } });
  await assert.rejects(detailGate.provider.fetchDetail("131901604"), /商品页要求年龄确认/);

  const searchChallenge = makeProvider({
    search: { blocked: { status: 403, statusText: "Forbidden", body: F.searchChallenge, headers: { "cf-mitigated": "challenge" } } },
  });
  await assert.rejects(searchChallenge.provider.search("blocked"), /人机校验拦截/);

  const detailChallenge = makeProvider({
    details: { "131901604": { status: 403, statusText: "Forbidden", body: F.searchChallenge } },
  });
  await assert.rejects(detailChallenge.provider.fetchDetail("131901604"), /人机校验拦截/);

  const brokenSearch = makeProvider({ search: { odd: "<html><body><h1>検索結果</h1></body></html>" } });
  await assert.rejects(brokenSearch.provider.search("odd"), /搜索页未解析到商品/);

  const search404 = makeProvider({ search: { "not-found": { status: 404, statusText: "Not Found", body: "<html>not found</html>" } } });
  await assert.rejects(search404.provider.search("not-found"), /HTTP 404/);

  const detail404 = makeProvider({ details: { "131999999": { status: 404, statusText: "Not Found", body: "not found" } } });
  await assert.rejects(detail404.provider.fetchDetail("131999999"), /未找到商品：131999999/);

  const detailNotFoundPage = makeProvider({ details: { "131901605": F.detailNotFound } });
  await assert.rejects(detailNotFoundPage.provider.fetchDetail("131901605"), /未找到商品/);

  const noTitle = makeProvider({ details: { "131901606": F.detailNoTitle } });
  await assert.rejects(noTitle.provider.fetchDetail("131901606"), /无法识别标题/);

  const http500 = makeProvider({
    details: { "131901604": { status: 500, statusText: "Internal Server Error", body: "oops" } },
  });
  await assert.rejects(http500.provider.fetchDetail("131901604"), /HTTP 500 Internal Server Error/);

  const broken = createProvider({ fetchImpl: async () => null, delayMs: 0 });
  await assert.rejects(broken.fetchDetail("131901604"), /响应无效/);
});

test("非法引用：仅支持商品编号与 /product/detail/<id>", async () => {
  const { provider, calls } = makeProvider({ details: detailRoutes });
  await assert.rejects(provider.fetchDetail("KPAN-043"), /无效的 駿河屋 商品编号/);
  await assert.rejects(provider.fetchDetail("12345"), /无效的 駿河屋 商品编号/);
  await assert.rejects(provider.fetchDetail("   "), /需要商品编号或详情页 URL/);
  await assert.rejects(provider.fetchDetail(131901604), TypeError);
  await assert.rejects(provider.fetchDetail({}), /需要商品编号或详情页 URL/);
  await assert.rejects(provider.fetchDetail("https://evil.example/product/detail/131901604"), /仅支持 www\.suruga-ya\.jp/);
  await assert.rejects(
    provider.fetchDetail("https://www.suruga-ya.jp/search?search_word=KPAN-043"),
    /仅支持 \/product\/detail\/<商品编号>/,
  );
  await assert.rejects(
    provider.fetchDetail("https://www.suruga-ya.jp/product/other/131901604"),
    /仅支持 \/product\/detail\/<商品编号>/,
  );
  assert.equal(calls.length, 0, "非法引用不得发出网络请求");
});

test("番号查询在详情页番号不符时不返回无关结果；详情失败时退回卡片线索", async () => {
  const wrongCode = makeProvider({
    search: { "KPAN-043": F.searchKpan },
    details: { "131901604": F.detail131946614 }, // 型番缺失，无法确认 KPAN-043
  });
  assert.deepEqual(await wrongCode.provider.search("KPAN-043"), []);

  const fallback = makeProvider({
    search: { "近親": F.searchGeidvd },
    // 详情 404，仅保留搜索卡片。
  });
  const works = await fallback.provider.search("近親");
  assert.equal(works.length, 1);
  assert.equal(works[0].externalId, "131901604");
  assert.match(works[0].raw.detailError, /未找到商品/);
  assert.equal(works[0].raw.salePrice, 285);
  assert.equal(works[0].code, "");
});

test("限速与串行：并发调用也串行执行，间隔不小于 delayMs", async () => {
  const { provider, calls, stats } = makeProvider(
    { details: detailRoutes },
    { delayMs: 60 },
  );
  const [a, b] = await Promise.all([provider.fetchDetail("131901604"), provider.fetchDetail("131950054")]);
  assert.equal(a.code, "KPAN-043");
  assert.equal(b.code, "KBEA-298");
  assert.equal(stats.maxActive, 1);
  assert.equal(calls.length, 2);
  const gap = calls[1].startedAt - calls[0].finishedAt;
  assert.ok(gap >= 45, `相邻请求间隔应接近 delayMs，实际 ${gap.toFixed(1)}ms`);
});

test("缓存：注入 cache 生效，返回副本互不污染", async () => {
  const cache = new Map();
  const { provider, calls } = makeProvider({ details: detailRoutes }, { cache });
  const first = await provider.fetchDetail("131901604");
  assert.ok(cache.size >= 1);
  first.title = "MUTATED";
  first.code = "MUTATED";
  first.tags.push("MUTATED");
  first.raw.productId = "MUTATED";
  first.raw.nested = { changed: true };
  const second = await provider.fetchDetail("131901604");
  assert.notEqual(first, second);
  assert.notEqual(first.tags, second.tags);
  assert.equal(second.title, "近親相姦 義父さん、もう我慢できないよ");
  assert.equal(second.code, "KPAN-043");
  assert.deepEqual(second.tags, ["ゲイDVD"]);
  assert.equal(second.raw.productId, "131901604");
  assert.equal(second.raw.nested, undefined);
  assert.equal(calls.length, 1);
});

test("参数校验：delayMs/timeoutMs/baseUrl/fetchImpl 非法时明确报错", () => {
  assert.throws(() => createProvider({ delayMs: -1 }), RangeError);
  assert.throws(() => createProvider({ delayMs: Number.NaN }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0 }), RangeError);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /baseUrl 不是有效 URL/);
  assert.throws(() => createProvider({ baseUrl: "ftp://www.suruga-ya.jp" }), /baseUrl 仅支持 http\/https/);
  assert.throws(() => createProvider({ fetchImpl: null }), TypeError);
});
