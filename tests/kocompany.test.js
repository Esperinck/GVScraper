import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/kocompany.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/ko/${name}`, import.meta.url), "utf8");
const F = {
  searchCode: fixture("search_code_kra081.html"),
  searchKg532: fixture("search_kg532.html"),
  searchName: fixture("search_name_takeya.html"),
  searchEmpty: fixture("search_empty.html"),
  listAll: fixture("list_all.html"),
  detailKra081: fixture("detail_kra081.html"),
  detailKg532: fixture("detail_kg532.html"),
  detailGoods: fixture("detail_goods_ppg2017.html"),
};

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" };

function htmlResponse(html, status = 200) {
  return new Response(html, { status, headers: HTML_HEADERS });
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
      await Promise.resolve();
      let html;
      if (target.pathname === "/products/list.php") {
        html = typeof routes.list === "function" ? routes.list(target.searchParams.get("name")) : routes.list;
      } else if (target.pathname === "/products/detail.php") {
        const code = target.searchParams.get("product_code");
        html = typeof routes.details === "function" ? routes.details(code) : routes.details?.[code];
      }
      return typeof html === "string"
        ? htmlResponse(html)
        : new Response("<html><body>not found</body></html>", { status: 404, statusText: "Not Found", headers: HTML_HEADERS });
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

test("info 与 supportsUrl 仅接受 ko-video.com / www.ko-video.com", () => {
  assert.equal(info.id, "kocompany");
  assert.equal(info.name, "KO VIDEO");
  assert.equal(info.homepage, "https://ko-video.com/");
  assert.deepEqual([...info.hosts], ["ko-video.com", "www.ko-video.com"]);
  assert.ok(info.description.length > 0);
  assert.equal(info.mode, "按需查询");

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");

  for (const url of [
    "https://ko-video.com/products/detail.php?product_code=KRA081_DVD",
    "http://ko-video.com/",
    "https://www.ko-video.com/products/detail.php?product_code=KRA081_DVD",
    "https://KO-VIDEO.COM/products/list.php?name=KG532",
    "http://www.ko-video.com:8080/",
    new URL("https://ko-video.com/products/detail.php?product_code=KG532_DVD"),
  ]) {
    assert.equal(supportsUrl(url), true, `应接受 ${String(url)}`);
  }
  for (const url of [
    "https://sub.ko-video.com/products/detail.php?product_code=KRA081_DVD",
    "https://ko-video.com.evil.example/products/detail.php?product_code=KRA081_DVD",
    "https://evilko-video.com/",
    "https://evil.example/?next=https://ko-video.com/",
    "https://www.ko-video.com@evil.example/",
    "https://user:pass@ko-video.com/products/detail.php?product_code=KRA081_DVD",
    "ftp://ko-video.com/products/detail.php?product_code=KRA081_DVD",
    "javascript:alert(1)",
    "/products/detail.php?product_code=KRA081_DVD",
    "ko-video.com/products/detail.php",
    "not a url",
    "",
    null,
    undefined,
    123,
  ]) {
    assert.equal(supportsUrl(url), false, `应拒绝 ${String(url)}`);
  }
});

test("normalizeCode 去掉销售载体后缀并大写，不吞掉真实变体字母", () => {
  assert.equal(normalizeCode("kg532_dvd"), "KG532");
  assert.equal(normalizeCode("KG532G_DVD"), "KG532G");
  assert.equal(normalizeCode("KRA008B_DVD"), "KRA008B");
  assert.equal(normalizeCode("PPG2017"), "PPG2017");
  assert.equal(normalizeCode("KSF245_BD"), "KSF245");
  assert.equal(normalizeCode("KSF245_Blu-ray"), "KSF245");
  assert.equal(normalizeCode("KSF245_DVD_EXTRA"), "KSF245_DVD_EXTRA");
  assert.equal(normalizeCode(""), "");
});

test("search 代码查询：解析真实列表页、按 limit 取候选并串行补全详情", async () => {
  const mock = makeProvider(
    { list: F.searchCode, details: { KRA081_DVD: F.detailKra081 } },
    { userAgent: "GVScraper-Test/1.0" },
  );
  const works = await mock.provider.search("KRA081", { limit: 8 });

  assert.equal(works.length, 1);
  assert.deepEqual(mock.calls.map((call) => call.url), [
    "https://ko-video.com/products/list.php?name=KRA081",
    "https://ko-video.com/products/detail.php?product_code=KRA081_DVD",
  ]);
  assert.equal(mock.calls[0].method, "GET");
  assert.equal(mock.calls[0].headers["User-Agent"], "GVScraper-Test/1.0");
  assert.equal(mock.calls[0].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(mock.stats.maxActive, 1);

  const work = works[0];
  assert.equal(work.source, "kocompany");
  assert.equal(work.externalId, "KRA081_DVD");
  assert.equal(work.code, "KRA081");
  assert.equal(work.sourceUrl, "https://ko-video.com/products/detail.php?product_code=KRA081_DVD");
  assert.equal(work.title, "秘密の露出授業 -鈴鹿 武也-");
  // 列表页封面是 _A 缩略主图，补全详情后应改用详情页主封面。
  assert.equal(work.coverUrl, "https://ko-video.com/upload/save_image/RAOH/KRA081_DVD/KRA081_DVD.jpg");
  assert.ok(work.plot.startsWith("15cmがそそり立つ!噂の甘フェイス巨根男子\nスポーティイケメン、武也がAV初登場!"));
  assert.equal(work.releaseDate, "2026-12-04");
  assert.equal(work.runtime, 120);
  assert.equal(work.studio, "KO");
  assert.equal(work.label, "裸王-RAOH-");
  assert.equal(work.series, "Raoh");
  assert.equal(work.sampleImages.length, 33);
  assert.equal(work.actors.length, 0);
  assert.deepEqual(work.tags, ["オンリー・単体作品", "普通・スジ筋"]);
});

test("search KG532：促销前缀只从标题清理，真实标题保留；仅取前 limit 个并尽力补全", async () => {
  const mock = makeProvider({ list: F.searchKg532, details: { KG532_DVD: F.detailKg532 } });
  const works = await mock.provider.search("KG532", { limit: 2 });

  assert.deepEqual(works.map((work) => work.externalId), ["KG532_DVD", "KG532G_DVD"]);
  assert.equal(mock.calls.length, 3, "列表 1 次 + 前两条详情各 1 次");
  assert.equal(mock.calls[0].url, "https://ko-video.com/products/list.php?name=KG532");

  const base = works[0];
  assert.equal(base.code, "KG532");
  assert.equal(base.title, "DGS -男子学園スポーツ特待生-");
  assert.equal(base.originalTitle, "DGS -男子学園スポーツ特待生-");
  assert.equal(base.raw.rawTitle, "【早割30%OFF】DGS -男子学園スポーツ特待生-");
  assert.equal(base.raw.detailError, undefined);
  assert.ok(base.plot.startsWith("※2027年1月6日まで新作予約30%オフで購入できます。予約特典として\nPOCKET　TENGAが1個ついてきます"));
  assert.deepEqual(base.actors.map((actor) => actor.name), ["北尾慎吾 Shingo", "いくま Ikuma", "斎藤士熊 Shiguma"]);
  assert.deepEqual(base.tags, ["企画/リアリティ", "普通・スジ筋", "筋肉・ガチムチ", "アスリート・体育会系"]);

  const variant = works[1];
  assert.equal(variant.code, "KG532G");
  assert.equal(variant.title, "【ごう君下着付】DGS -男子学園スポーツ特待生-【公式限定】");
  assert.equal(variant.raw.rawTitle, "【早割30%OFF】【ごう君下着付】DGS -男子学園スポーツ特待生-【公式限定】");
  assert.match(variant.raw.detailError, /HTTP 404/);
  assert.equal(variant.plot, "", "详情缺失时回退为列表页线索，不编造字段");
  assert.equal(variant.coverUrl, "https://ko-video.com/upload/save_image/ko/KG532G_DVD/KG532G_DVD_A.jpg");
  assert.equal(variant.releaseDate, null);
  assert.deepEqual(variant.actors, []);
  assert.deepEqual(variant.sampleImages, []);
});

test("search 相关性排序：编号变体和标题命中都能把靠后的条目提到前面", async () => {
  const byCode = makeProvider({ list: F.searchKg532 });
  const [variant] = await byCode.provider.search("kg532g", { limit: 1 });
  assert.equal(variant.externalId, "KG532G_DVD");
  assert.equal(variant.code, "KG532G");
  assert.equal(byCode.calls.length, 2, "只补全排序后的第一条");
  assert.equal(byCode.calls[1].url, "https://ko-video.com/products/detail.php?product_code=KG532G_DVD");

  const byTitle = makeProvider({ list: F.searchName });
  const [titleHit] = await byTitle.provider.search("秘密の露出授業", { limit: 1 });
  assert.equal(titleHit.externalId, "KRA081_DVD");
  assert.equal(titleHit.code, "KRA081");
  assert.equal(titleHit.title, "秘密の露出授業 -鈴鹿 武也-");
});

test("search 日文关键词：URL 编码、实体解码、相对图片转绝对地址", async () => {
  const mock = makeProvider({ list: F.searchName });
  const works = await mock.provider.search("武也", { limit: 4 });

  assert.equal(
    mock.calls[0].url,
    "https://ko-video.com/products/list.php?name=%E6%AD%A6%E4%B9%9F",
  );
  assert.deepEqual(works.map((work) => work.externalId), ["PPG2017", "PPG2005", "PPG1999", "KRA081_DVD"]);
  assert.deepEqual(works.map((work) => work.code), ["PPG2017", "PPG2005", "PPG1999", "KRA081"]);
  assert.deepEqual(works.map((work) => work.title), [
    "鈴鹿武也君着用ボクサー",
    "鈴鹿武也君着用ボクサー&Tシャツセット",
    "鈴鹿武也君着用競パン",
    "秘密の露出授業 -鈴鹿 武也-",
  ]);
  assert.equal(works[1].coverUrl, "https://ko-video.com/upload/save_image/PPG/PPG2005/PPG2005_A.jpg");
  assert.equal(works[3].coverUrl, "https://ko-video.com/upload/save_image/RAOH/KRA081_DVD/KRA081_DVD_A.jpg");
  assert.equal(works[3].sourceUrl, "https://ko-video.com/products/detail.php?product_code=KRA081_DVD");
  for (const work of works) {
    assert.equal(work.source, "kocompany");
    assert.match(work.sourceUrl, /^https:\/\/ko-video\.com\/products\/detail\.php\?product_code=/);
    assert.match(work.coverUrl, /^https:\/\/ko-video\.com\/upload\//);
    assert.equal(work.rating, null);
    assert.ok(Array.isArray(work.actors) && Array.isArray(work.tags) && Array.isArray(work.sampleImages));
  }
});

test("search 合并多个 ul.item_list、默认 limit=8、显式大 limit 可取全 20 条并去重", async () => {
  const mock = makeProvider({ list: F.listAll });
  const firstPage = await mock.provider.search("全作品");
  assert.equal(firstPage.length, 8, "默认 limit 为 8");
  assert.equal(mock.calls.length, 9, "列表 1 次 + 默认前 8 条详情各 1 次");

  const all = await mock.provider.search("全作品", { limit: 50 });
  assert.equal(all.length, 20, "三个 ul.item_list 中的 20 个 li 都应解析");
  assert.equal(new Set(all.map((work) => work.externalId)).size, 20);
  assert.equal(mock.calls.filter((call) => call.url.includes("/products/list.php")).length, 1, "相同关键词复用列表缓存");

  assert.equal(all[0].externalId, "KRA082_DVD");
  assert.equal(all[0].code, "KRA082");
  assert.equal(all[0].title, "SUPER SHOW 3 -TOMA-");
  assert.equal(all[0].raw.rawTitle, "【早割30%OFF】SUPER SHOW 3 -TOMA-");
  assert.equal(all[2].externalId, "KG532_DVD");
  assert.equal(all[2].title, "DGS -男子学園スポーツ特待生-");
  assert.equal(all[11].externalId, "KG532G_DVD");
  assert.equal(all[11].title, "【ごう君下着付】DGS -男子学園スポーツ特待生-【公式限定】");
  assert.equal(all[14].externalId, "KG532U_DVD");
  assert.equal(all[14].title, "【しんご君下着付】DGS -男子学園スポーツ特待生-【公式限定】");
  assert.equal(all[16].title, "RAOH VALUE SET 012");
  assert.equal(all[18].externalId, "KRA081_DVD");
  assert.equal(all[18].title, "秘密の露出授業 -鈴鹿 武也-");
  assert.equal(all[19].externalId, "KSF245_DVD");
  assert.equal(all[19].title, "油坊主と桃尻少年 第三章 邪淫ノ油篇");

  for (const work of all) {
    assert.doesNotMatch(work.title, /早割|％OFF|%OFF/i);
    assert.match(work.externalId, /_DVD$/);
    assert.match(work.code, /^[A-Z0-9]+$/);
    assert.match(work.coverUrl, /^https:\/\/ko-video\.com\/upload\/save_image\//);
    assert.equal(work.plot, "");
    assert.match(work.raw.detailError, /HTTP 404/);
  }
});

test("search 无结果、空关键词、limit<=0 都不编造作品，后两者不发请求", async () => {
  const empty = makeProvider({ list: F.searchEmpty });
  assert.deepEqual(await empty.provider.search("zzzz-no-such-ko-20261226"), []);
  assert.equal(empty.calls.length, 1);
  assert.equal(empty.calls[0].url, "https://ko-video.com/products/list.php?name=zzzz-no-such-ko-20261226");

  const idle = makeProvider({ list: F.searchCode, details: { KRA081_DVD: F.detailKra081 } });
  assert.deepEqual(await idle.provider.search("   "), []);
  assert.deepEqual(await idle.provider.search(null), []);
  assert.deepEqual(await idle.provider.search("KRA081", { limit: 0 }), []);
  assert.deepEqual(await idle.provider.search("KRA081", { limit: -3 }), []);
  assert.equal(idle.calls.length, 0);
});

test("fetchDetail(KRA081_DVD)：完整 NormalizedWork、HTML 实体/剧情换行与图库", async () => {
  const mock = makeProvider({ details: { KRA081_DVD: F.detailKra081 } });
  const work = await mock.provider.fetchDetail(
    "https://www.ko-video.com/products/detail.php?product_code=KRA081_DVD&utm_source=test#gallery",
  );

  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://ko-video.com/products/detail.php?product_code=KRA081_DVD");
  assert.equal(mock.calls[0].method, "GET");
  assert.equal(mock.stats.maxActive, 1);

  assert.deepEqual(Object.keys(work).sort(), [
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
  ]);
  assert.equal(work.source, "kocompany");
  assert.equal(work.externalId, "KRA081_DVD");
  assert.equal(work.sourceUrl, "https://ko-video.com/products/detail.php?product_code=KRA081_DVD");
  assert.equal(work.code, "KRA081");
  assert.equal(work.title, "秘密の露出授業 -鈴鹿 武也-");
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.releaseDate, "2026-12-04");
  assert.equal(work.runtime, 120);
  assert.equal(work.studio, "KO");
  assert.equal(work.label, "裸王-RAOH-");
  assert.equal(work.series, "Raoh");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://ko-video.com/upload/save_image/RAOH/KRA081_DVD/KRA081_DVD.jpg");
  assert.equal(work.fanartUrl, "https://ko-video.com/upload/save_image/RAOH/KRA081_DVD/gallery/03.jpg");
  assert.equal(work.sampleImages.length, 33);
  assert.equal(work.sampleImages[0], work.fanartUrl);
  assert.equal(work.sampleImages.at(-1), "https://ko-video.com/upload/save_image/RAOH/KRA081_DVD/gallery/35.jpg");
  assert.equal(new Set(work.sampleImages).size, work.sampleImages.length);
  assert.ok(!work.sampleImages.includes(work.coverUrl));
  for (const url of work.sampleImages) {
    assert.match(url, /^https:\/\/ko-video\.com\/upload\/save_image\/RAOH\/KRA081_DVD\/gallery\/\d{2}\.jpg$/);
  }

  assert.ok(work.plot.startsWith("15cmがそそり立つ!噂の甘フェイス巨根男子\nスポーティイケメン、武也がAV初登場!\n\n素朴さと男らしさを合わせ持つ"));
  assert.ok(work.plot.includes("\n\nPART1　はじめまして、武也です\n初撮影で緊張気味の武也君。"));
  assert.ok(work.plot.endsWith("その後正常位に体位を変えられ、容赦なくガンガンに…"));
  assert.doesNotMatch(work.plot, /<br|\/p>|&nbsp;|<\/?[a-z]/i);
  assert.ok(!/\n{3,}/.test(work.plot));

  // 该旧版详情只有“普通・スジ筋”这一类型，没有可核实的演员卡片；类型进 tags，不把类型当演员。
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, ["オンリー・単体作品", "普通・スジ筋"]);
  assert.deepEqual(work.raw, { productCode: "KRA081_DVD", rawTitle: "秘密の露出授業 -鈴鹿 武也-" });

  // 再次以 externalId 获取应命中实例内缓存，不再发请求。
  const cached = await mock.provider.fetchDetail("KRA081_DVD");
  assert.deepEqual(cached, work);
  assert.equal(mock.calls.length, 1);
});

test("fetchDetail(KG532_DVD)：清理 H2 促销前缀，解析多演员卡片与 52 张剧照", async () => {
  const mock = makeProvider({ details: { KG532_DVD: F.detailKg532 } });
  const work = await mock.provider.fetchDetail("KG532_DVD");

  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://ko-video.com/products/detail.php?product_code=KG532_DVD");
  assert.equal(work.externalId, "KG532_DVD");
  assert.equal(work.code, "KG532");
  assert.equal(work.title, "DGS -男子学園スポーツ特待生-");
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.raw.rawTitle, "【早割30%OFF】DGS -男子学園スポーツ特待生-");
  assert.equal(work.releaseDate, "2027-01-08");
  assert.equal(work.runtime, 180);
  assert.equal(work.studio, "KO");
  assert.equal(work.label, "KO");
  assert.equal(work.series, "その他");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.deepEqual(work.actors, [
    { name: "北尾慎吾 Shingo" },
    { name: "いくま Ikuma" },
    { name: "斎藤士熊 Shiguma" },
  ]);
  assert.deepEqual(work.tags, ["企画/リアリティ", "普通・スジ筋", "筋肉・ガチムチ", "アスリート・体育会系"]);
  assert.equal(work.coverUrl, "https://ko-video.com/upload/save_image/ko/KG532_DVD/KG532_DVD.jpg");
  assert.equal(work.fanartUrl, "https://ko-video.com/upload/save_image/ko/KG532_DVD/gallery/06.jpg");
  assert.equal(work.sampleImages.length, 52);
  assert.equal(work.sampleImages[0], work.fanartUrl);
  assert.equal(work.sampleImages.at(-1), "https://ko-video.com/upload/save_image/ko/KG532_DVD/gallery/58.jpg");
  assert.ok(!work.sampleImages.includes(work.coverUrl));
  assert.equal(new Set(work.sampleImages).size, 52);
  assert.ok(work.plot.startsWith("※2027年1月6日まで新作予約30%オフで購入できます。予約特典として\nPOCKET　TENGAが1個ついてきます"));
  assert.ok(work.plot.includes("\n\n業界在籍ボーイNO.1の出張ホスト"));
  assert.doesNotMatch(work.plot, /<br|&nbsp;|<\/?[a-z]/i);
});

test("fetchDetail 物贩页 PPG2017：缺 dl/gallery 时仍解析可得的标题、剧情、发售日与主图", async () => {
  const mock = makeProvider({ details: { PPG2017: F.detailGoods } });
  const work = await mock.provider.fetchDetail("PPG2017");

  assert.equal(work.externalId, "PPG2017");
  assert.equal(work.code, "PPG2017");
  assert.equal(work.title, "鈴鹿武也君着用ボクサー");
  assert.ok(work.plot.startsWith("裸王『秘密の露出授業 -鈴鹿 武也-』にて、鈴鹿武也君が着用したボクサーです!\n"));
  assert.ok(work.plot.includes("\n\n※サイズはMサイズです。"));
  assert.equal(work.releaseDate, "2026-12-17");
  assert.equal(work.runtime, null);
  assert.equal(work.studio, "");
  assert.equal(work.label, "");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://ko-video.com/upload/save_image/PPG/PPG2017/PPG2017.jpg");
  assert.equal(work.fanartUrl, "");
  assert.deepEqual(work.sampleImages, []);
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, []);
});

test("fetchDetail 拒绝空值、站外域名、非详情页和非法编号，且不发起请求", async () => {
  const mock = makeProvider({ details: { KRA081_DVD: F.detailKra081 } });
  const badRefs = [
    "",
    "   ",
    null,
    undefined,
    123,
    "KRA081/DVD",
    "../KRA081_DVD",
    "KRA081 DVD",
    "https://evil.example/products/detail.php?product_code=KRA081_DVD",
    "https://sub.ko-video.com/products/detail.php?product_code=KRA081_DVD",
    "ftp://ko-video.com/products/detail.php?product_code=KRA081_DVD",
    "https://ko-video.com/products/list.php?name=KRA081",
    "https://ko-video.com/",
    "https://ko-video.com/products/detail.php",
    "https://ko-video.com/products/detail.php?product_code=",
    "https://ko-video.com/products/detail.php?product_code=bad%2Fcode",
    "https://ko-video.com/products/detail.php?product_code=bad%20code",
  ];
  for (const ref of badRefs) {
    await assert.rejects(mock.provider.fetchDetail(ref), Error, `应拒绝 ${String(ref)}`);
  }
  assert.equal(mock.calls.length, 0);
});

test("HTTP 错误可读、失败不污染缓存且后续请求仍可执行；200 错误页不当作作品", async () => {
  let attempts = 0;
  const flaky = createProvider({
    delayMs: 0,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("service unavailable", { status: 503, statusText: "Service Unavailable", headers: HTML_HEADERS });
      }
      return htmlResponse(F.detailKra081);
    },
  });
  await assert.rejects(flaky.fetchDetail("KRA081_DVD"), (error) => {
    assert.match(error.message, /HTTP 503 Service Unavailable/);
    assert.equal(error.status, 503);
    return true;
  });
  const recovered = await flaky.fetchDetail("KRA081_DVD");
  assert.equal(recovered.code, "KRA081");
  assert.equal(attempts, 2, "第一次失败不应写缓存，第二次应重新请求并成功");

  let errorPageRequests = 0;
  const errorPage = createProvider({
    delayMs: 0,
    fetchImpl: async () => {
      errorPageRequests += 1;
      return htmlResponse("<!doctype html><html><body><h2>エラー</h2></body></html>");
    },
  });
  await assert.rejects(errorPage.fetchDetail("KG532_DVD"), /未找到商品：KG532_DVD/);
  await assert.rejects(errorPage.fetchDetail("KG532_DVD"), /未找到商品：KG532_DVD/);
  assert.equal(errorPageRequests, 2, "错误页也不应进入缓存");
});

test("可注入 cache：搜索结果、详情补全与显式详情共用缓存，返回对象互相隔离", async () => {
  const cache = new Map();
  const mock = makeProvider(
    { list: F.searchKg532, details: { KG532_DVD: F.detailKg532 } },
    { cache },
  );
  const first = await mock.provider.search("KG532", { limit: 1 });
  assert.equal(first.length, 1);
  assert.equal(mock.calls.length, 2, "列表 1 次 + KG532_DVD 详情 1 次");
  assert.equal(cache.size, 2);

  const second = await mock.provider.search("KG532", { limit: 1 });
  assert.deepEqual(second, first);
  assert.notEqual(second[0], first[0], "每次返回副本，调用方修改不会污染缓存");
  assert.equal(mock.calls.length, 2, "相同查询与 limit 命中缓存");

  first[0].tags.push("MUTATED");
  first[0].actors[0].name = "MUTATED";
  first[0].sampleImages.push("https://example.invalid/x.jpg");
  first[0].raw.productCode = "MUTATED";
  const third = await mock.provider.search("KG532", { limit: 1 });
  assert.deepEqual(third, second);
  const direct = await mock.provider.fetchDetail("KG532_DVD");
  assert.deepEqual(direct, second[0]);
  assert.equal(mock.calls.length, 2);
});

test("同一 provider 实例串行请求，相邻请求间隔不小于 delayMs", async () => {
  const delayMs = 60;
  const mock = makeProvider(
    {
      details: {
        KRA081_DVD: F.detailKra081,
        KG532_DVD: F.detailKg532,
        PPG2017: F.detailGoods,
      },
    },
    { delayMs },
  );
  const started = performance.now();
  const works = await Promise.all([
    mock.provider.fetchDetail("KRA081_DVD"),
    mock.provider.fetchDetail("KG532_DVD"),
    mock.provider.fetchDetail("PPG2017"),
  ]);
  const elapsed = performance.now() - started;

  assert.deepEqual(works.map((work) => work.externalId), ["KRA081_DVD", "KG532_DVD", "PPG2017"]);
  assert.equal(mock.calls.length, 3);
  assert.equal(mock.stats.maxActive, 1, "不应并发抓取");
  for (let index = 1; index < mock.calls.length; index += 1) {
    const gap = mock.calls[index].startedAt - mock.calls[index - 1].finishedAt;
    assert.ok(gap >= delayMs - 10, `请求 ${index} 与上一请求间隔 ${gap.toFixed(1)}ms，应至少约 ${delayMs}ms`);
  }
  assert.ok(elapsed >= 2 * (delayMs - 10), `三次请求总耗时 ${elapsed.toFixed(1)}ms，应包含两次限速等待`);
});

test("默认限速为 900ms", async () => {
  const mock = createResponder({ details: { KRA081_DVD: F.detailKra081, KG532_DVD: F.detailKg532 } });
  const provider = createProvider({ fetchImpl: mock.fetchImpl });
  await Promise.all([provider.fetchDetail("KRA081_DVD"), provider.fetchDetail("KG532_DVD")]);

  assert.equal(mock.calls.length, 2);
  assert.equal(mock.stats.maxActive, 1);
  const gap = mock.calls[1].startedAt - mock.calls[0].finishedAt;
  assert.ok(gap >= 850, `默认请求间隔 ${gap.toFixed(1)}ms，应接近 900ms`);
  assert.ok(gap < 2500, `默认请求间隔 ${gap.toFixed(1)}ms，不应出现异常长等待`);
});
