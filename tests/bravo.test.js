import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import {
  createProvider,
  extractCoverUrl,
  extractGallery,
  info,
  normalizeCode,
  supportsUrl,
} from "../src/providers/bravo.js";
import { allProviderImageHosts } from "../src/providers/index.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/bravo/${name}`, import.meta.url), "utf8");
const F = {
  listBravo: fixture("list_bravo.html"),
  listEmpty: fixture("list_empty.html"),
  detail388: fixture("detail_BR-388.html"),
  detail069: fixture("detail_BR-069.html"),
  detail342: fixture("detail_BR-342.html"),
  legacy180: fixture("detail_legacy_br-180.html"),
  missing: fixture("detail_missing.html"),
};
const LIST_PATHS = ["/best", "/bravo", "/oooops", "/ajito", "/lucifer", "/gaysian"];
const HTML_HEADERS = { "content-type": "text/html; charset=UTF-8" };

function htmlResponse(body, { status = 200, statusText = "" } = {}) {
  return new Response(body, { status, statusText, headers: HTML_HEADERS });
}

/** 记录每次请求的 URL、时间与并发数；所有响应都来自本地 fixture 或内存里的 404。 */
function createResponder(routes = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const pathname = target.pathname;
    const call = {
      url: String(url),
      pathname,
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
      if (LIST_PATHS.includes(pathname)) {
        entry = typeof routes.list === "function" ? routes.list(pathname) : routes.list;
      } else if (/^\/dvds\/\d{1,4}$/.test(pathname)) {
        entry = routes.details?.[pathname] ?? routes.details?.[pathname.slice(6)];
      } else {
        entry = routes.pages?.[pathname];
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

const listCallCount = (calls) => calls.filter((call) => LIST_PATHS.includes(call.pathname)).length;

test("info 与 supportsUrl：仅接受 bravo-japan.com 两个官方主机", () => {
  assert.equal(info.id, "bravo_works");
  assert.equal(info.name, "BRAVO WORKS");
  assert.equal(info.kind, "official");
  assert.equal(info.mode, "按需查询");
  assert.equal(info.homepage, "https://www.bravo-japan.com/");
  assert.deepEqual([...info.hosts], ["www.bravo-japan.com", "bravo-japan.com"]);
  assert.deepEqual([...info.codePrefixes], ["BR"]);
  assert.ok(info.titleKeywords.includes("BRAVO WORKS"));
  assert.ok(info.description.length > 10);

  assert.equal(supportsUrl("https://www.bravo-japan.com/dvds/388"), true);
  assert.equal(supportsUrl("http://bravo-japan.com/br-180"), true);
  assert.equal(supportsUrl(new URL("https://www.bravo-japan.com/")), true);
  assert.equal(supportsUrl("https://static.wixstatic.com/media/3b5bfe_x.jpg"), false);
  assert.equal(supportsUrl("https://bravo-japan.com.evil.example/dvds/388"), false);
  assert.equal(supportsUrl("https://user:pass@www.bravo-japan.com/dvds/388"), false);
  assert.equal(supportsUrl("javascript:alert(1)"), false);
  assert.equal(supportsUrl(""), false);
  assert.equal(supportsUrl(null), false);
});

test("normalizeCode：BR 番号的大小写/连字符/下划线/销售后缀/前导零", () => {
  assert.equal(normalizeCode("br388"), "BR-388");
  assert.equal(normalizeCode("BR-388"), "BR-388");
  assert.equal(normalizeCode("BR_388_DVD"), "BR-388");
  assert.equal(normalizeCode("br 388"), "BR-388");
  assert.equal(normalizeCode("BR-69"), "BR-069");
  assert.equal(normalizeCode("br-069-dl"), "BR-069");
  assert.equal(normalizeCode("  ＢＲ－３８８ "), "BR-388");
  assert.equal(normalizeCode("XYZ-1"), "XYZ-1");
  assert.equal(normalizeCode(""), "");
  assert.equal(normalizeCode(null), "");
});

test("fetchDetail 接受番号、站内路径、externalId 与绝对 URL，并命中缓存", async () => {
  const { provider, calls } = makeProvider({
    details: { "/dvds/388": F.detail388, "/dvds/342": F.detail342 },
    pages: { "/br-180": F.legacy180 },
  });
  const byCode = await provider.fetchDetail("BR-388");
  const byObject = await provider.fetchDetail({ externalId: "BR-388" });
  const byPath = await provider.fetchDetail("/dvds/388");
  const byUrl = await provider.fetchDetail("https://www.bravo-japan.com/dvds/388");
  const byDigits = await provider.fetchDetail("388");
  const byShortCode = await provider.fetchDetail("br388");
  assert.equal(byCode.code, "BR-388");
  assert.equal(byCode.sourceUrl, "https://www.bravo-japan.com/dvds/388");
  for (const work of [byObject, byPath, byUrl, byDigits, byShortCode]) {
    assert.equal(work.externalId, "BR-388");
    assert.equal(work.title, byCode.title);
  }
  // 同一作品只发一次请求（编号 388 的详情缓存）。
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, "/dvds/388");
  assert.equal(calls[0].method, "GET");
  assert.match(calls[0].headers["User-Agent"], /Mozilla\/5\.0/);
  assert.equal(calls[0].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(calls[0].hasSignal, true);

  const other = await provider.fetchDetail({ externalId: "BR-342" });
  assert.equal(other.code, "BR-342");
  assert.equal(other.label, "Lucifer");
  const legacy = await provider.fetchDetail("https://www.bravo-japan.com/br-180");
  assert.equal(legacy.code, "BR-180");
  assert.deepEqual(
    calls.map((call) => call.pathname),
    ["/dvds/388", "/dvds/342", "/br-180"],
  );
});

test("详情解析（/dvds/388）：标题、简介、发行日、时长、レーベル、封面与样例图", async () => {
  const { provider } = makeProvider({ details: { "/dvds/388": F.detail388 } });
  const work = await provider.fetchDetail("BR-388");

  assert.equal(work.source, "bravo_works");
  assert.equal(work.externalId, "BR-388");
  assert.equal(work.sourceUrl, "https://www.bravo-japan.com/dvds/388");
  assert.equal(work.code, "BR-388");
  assert.equal(work.title, "22歳の物語-変態ミキヤのコスプレ性癖-");
  assert.equal(work.originalTitle, work.title);
  assert.ok(work.plot.startsWith("22歳になったミキヤがナマ解禁！"));
  assert.match(work.plot, /★PART 1 「種付け解禁！野球ユニ５P」/);
  assert.equal(work.releaseDate, "2026-12-25");
  assert.equal(work.runtime, 95);
  assert.equal(work.studio, "BRAVO WORKS");
  assert.equal(work.label, "BRAVO!");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(
    work.coverUrl,
    "https://static.wixstatic.com/media/3b5bfe_a3225ad1a0344d16ad6ce37c2c625f16~mv2.jpg",
  );
  assert.equal(work.sampleImages.length, 2);
  for (const url of work.sampleImages) {
    assert.match(url, /^https:\/\/static\.wixstatic\.com\/media\//);
    assert.notEqual(url, work.coverUrl);
  }
  assert.equal(work.fanartUrl, work.sampleImages[0]);
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.tags, []);
  assert.equal(work.raw.layout, "dvds");
  assert.equal(work.raw.productId, "388");
  assert.equal(work.raw.price, "8,500円");
  assert.equal(work.raw.discs, 1);
  assert.equal(work.raw.note, "製品に目線はありません");
});

test("旧版式 /br-180：og:title 去前缀、AJITO、8 张样例图", async () => {
  const { provider } = makeProvider({ pages: { "/br-180": F.legacy180 } });
  const work = await provider.fetchDetail("https://www.bravo-japan.com/br-180");
  assert.equal(work.code, "BR-180");
  assert.equal(work.title, "大狂筋KEIJI コンプリートBOX");
  assert.ok(work.plot.startsWith("筋肉兄貴KEIJI完全コンプリート版登場！"));
  assert.equal(work.releaseDate, "2016-10-15");
  assert.equal(work.runtime, 380);
  assert.equal(work.label, "AJITO");
  assert.equal(work.studio, "BRAVO WORKS");
  assert.equal(
    work.coverUrl,
    "https://static.wixstatic.com/media/3b5bfe_db88f08ce4e8424aad8a1f2db86148f5~mv2.jpg",
  );
  assert.equal(work.sampleImages.length, 8);
  assert.ok(work.sampleImages.every((url) => url.startsWith("https://static.wixstatic.com/media/")));
  assert.equal(work.fanartUrl, work.sampleImages[0]);
  assert.equal(work.raw.layout, "legacy");
  assert.equal(work.raw.productId, "180");
  assert.equal(work.raw.price, "9,800円");
});

test("其他子厂牌：BR-069（ooooPS!!）与 BR-342（Lucifer）字段完整", async () => {
  const { provider } = makeProvider({
    details: { "/dvds/069": F.detail069, "/dvds/342": F.detail342 },
  });
  const old = await provider.fetchDetail("BR-069");
  assert.equal(old.code, "BR-069");
  assert.equal(old.title, "JUICY F★CK!!");
  assert.equal(old.releaseDate, "2012-02-10");
  assert.equal(old.runtime, 260);
  assert.equal(old.label, "ooooPS!!");
  assert.equal(old.raw.discs, 2);
  assert.equal(old.raw.price, "8,800円");
  assert.equal(old.sampleImages.length, 2);
  assert.ok(old.plot.startsWith("ooooPS!! 初のベスト盤！！"));

  const lucifer = await provider.fetchDetail("/dvds/342");
  assert.equal(lucifer.code, "BR-342");
  assert.equal(lucifer.title, "SUPERBOYS エレクチオンBOX");
  assert.equal(lucifer.releaseDate, "2024-08-11");
  assert.equal(lucifer.runtime, 500);
  assert.equal(lucifer.label, "Lucifer");
  assert.equal(lucifer.raw.discs, 4);
  assert.equal(lucifer.raw.note, "製品に目線はありません");
  assert.equal(lucifer.sampleImages.length, 2);
});

test("search 番号直达：不发目录页请求；limit=0/空查询返回 []", async () => {
  const { provider, calls } = makeProvider({ details: { "/dvds/388": F.detail388 } });
  const direct = await provider.search("BR-388");
  assert.equal(direct.length, 1);
  assert.equal(direct[0].code, "BR-388");
  assert.equal(direct[0].title, "22歳の物語-変態ミキヤのコスプレ性癖-");
  assert.deepEqual(
    calls.map((call) => call.pathname),
    ["/dvds/388"],
  );

  assert.equal((await provider.search("br388"))[0].code, "BR-388");
  assert.equal((await provider.search("388"))[0].code, "BR-388");
  assert.equal((await provider.search("BR-388 22歳の物語"))[0].code, "BR-388");
  assert.equal(calls.length, 1, "番号查询的重复调用应命中详情缓存");

  assert.deepEqual(await provider.search("BR-999"), []);
  assert.equal(calls.length, 2);
  assert.deepEqual(await provider.search("BR-388", { limit: 0 }), []);
  assert.deepEqual(await provider.search(""), []);
  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search(null), []);
  assert.equal(calls.length, 2);
  assert.equal(listCallCount(calls), 0);
});

test("search 关键词：从公开目录页筛标题、按需补详情、详情失败保留真实线索", async () => {
  const { provider, calls } = makeProvider({
    list: F.listBravo,
    details: { "/dvds/388": F.detail388 },
  });

  const fallback = await provider.search("メス堕ち");
  assert.deepEqual(
    fallback.map((work) => work.code),
    ["BR-387", "BR-380"],
  );
  for (const work of fallback) {
    assert.equal(work.source, "bravo_works");
    assert.match(work.title, /メス堕ち/);
    assert.equal(work.releaseDate, null);
    assert.match(work.raw.detailError, /未找到作品/);
    assert.deepEqual(work.sampleImages, []);
  }
  assert.equal(listCallCount(calls), 6, "六个公开目录页各请求一次");
  assert.equal(calls.filter((call) => call.pathname === "/dvds/387").length, 1);
  assert.equal(calls.filter((call) => call.pathname === "/dvds/380").length, 1);

  const detailed = await provider.search("22歳の物語");
  assert.equal(detailed.length, 1);
  assert.equal(detailed[0].code, "BR-388");
  assert.equal(detailed[0].title, "22歳の物語-変態ミキヤのコスプレ性癖-");
  assert.equal(detailed[0].label, "BRAVO!");
  assert.equal(detailed[0].raw.detailError, undefined);
  assert.equal(listCallCount(calls), 6, "目录页候选命中缓存，不重复请求");

  const limited = await provider.search("メス堕ち", { limit: 1 });
  assert.equal(limited.length, 1);
  assert.equal(limited[0].code, "BR-387");
  assert.equal(listCallCount(calls), 6);
});

test("search 无结果：空目录页与不匹配关键词都返回 []，不编造", async () => {
  const empty = makeProvider({ list: F.listEmpty });
  assert.deepEqual(await empty.provider.search("メス堕ち"), []);
  assert.equal(listCallCount(empty.calls), 6);
  assert.equal(empty.calls.length, 6);

  const noMatch = makeProvider({ list: F.listBravo });
  assert.deepEqual(await noMatch.provider.search("存在しない作品XYZ"), []);
  assert.equal(listCallCount(noMatch.calls), 6);
  assert.equal(noMatch.calls.length, 6, "标题不匹配时不请求任何详情页");
});

test("404/错误页与非法引用抛出清晰中文错误", async () => {
  const { provider } = makeProvider({
    details: { "/dvds/999": { status: 404, body: "<html><body>not found</body></html>" } },
  });
  await assert.rejects(provider.fetchDetail("BR-999"), /BRAVO WORKS 未找到作品：BR-999/);
  await assert.rejects(provider.fetchDetail("/dvds/999"), /未找到作品：BR-999/);
  await assert.rejects(provider.fetchDetail("XYZ-99"), /无效的 BRAVO WORKS 番号/);
  await assert.rejects(provider.fetchDetail("12345"), /无效的 BRAVO WORKS 番号/);
  await assert.rejects(provider.fetchDetail("https://evil.example/dvds/388"), /仅支持 www\.bravo-japan\.com/);
  await assert.rejects(
    provider.fetchDetail("https://www.bravo-japan.com/search?q=BR-388"),
    /仅支持 \/dvds\/<番号> 或 \/br-<作品>/,
  );
  await assert.rejects(provider.fetchDetail("   "), /需要作品番号或详情页 URL/);
  await assert.rejects(provider.fetchDetail(388), TypeError);
  await assert.rejects(provider.fetchDetail({}), /需要作品番号或详情页 URL/);

  const soft = makeProvider({ details: { "/dvds/998": F.missing } });
  await assert.rejects(soft.provider.fetchDetail("BR-998"), /未找到作品：BR-998/);
});

test("HTTP 错误与无效响应：请求失败会带上状态码", async () => {
  const { provider } = makeProvider({
    details: { "/dvds/388": { status: 500, statusText: "Internal Server Error", body: "oops" } },
  });
  await assert.rejects(provider.fetchDetail("BR-388"), /HTTP 500 Internal Server Error/);

  const broken = createProvider({ fetchImpl: async () => null, delayMs: 0 });
  await assert.rejects(broken.fetchDetail("BR-388"), /响应无效/);
});

test("限速与串行：并发调用也串行执行，间隔不小于 delayMs", async () => {
  const { provider, calls, stats } = makeProvider(
    { details: { "/dvds/388": F.detail388, "/dvds/069": F.detail069 } },
    { delayMs: 60 },
  );
  const [a, b] = await Promise.all([provider.fetchDetail("BR-388"), provider.fetchDetail("BR-069")]);
  assert.equal(a.code, "BR-388");
  assert.equal(b.code, "BR-069");
  assert.equal(stats.maxActive, 1);
  assert.equal(calls.length, 2);
  const gap = calls[1].startedAt - calls[0].finishedAt;
  assert.ok(gap >= 45, `相邻请求间隔应接近 delayMs，实际 ${gap.toFixed(1)}ms`);
});

test("缓存：注入 cache 生效，返回副本互不污染", async () => {
  const cache = new Map();
  const { provider, calls } = makeProvider(
    { details: { "/dvds/388": F.detail388 } },
    { cache },
  );
  const first = await provider.fetchDetail("BR-388");
  assert.ok(cache.size >= 1);
  first.title = "MUTATED";
  first.sampleImages.push("https://evil.example/x.jpg");
  first.actors.push({ name: "x" });
  first.raw.code = "MUTATED";
  first.raw.nested = { changed: true };
  const second = await provider.fetchDetail("BR-388");
  assert.notEqual(first, second);
  assert.notEqual(first.sampleImages, second.sampleImages);
  assert.equal(second.title, "22歳の物語-変態ミキヤのコスプレ性癖-");
  assert.equal(second.sampleImages.length, 2);
  assert.deepEqual(second.actors, []);
  assert.equal(second.raw.code, "BR-388");
  assert.equal(second.raw.nested, undefined);
  assert.equal(calls.length, 1);
});

test("参数校验：delayMs/timeoutMs/baseUrl/fetchImpl 非法时明确报错", () => {
  assert.throws(() => createProvider({ delayMs: -1 }), RangeError);
  assert.throws(() => createProvider({ delayMs: Number.NaN }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0 }), RangeError);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /baseUrl 不是有效 URL/);
  assert.throws(() => createProvider({ baseUrl: "ftp://www.bravo-japan.com" }), /baseUrl 仅支持 http\/https/);
  assert.throws(() => createProvider({ fetchImpl: null }), TypeError);
  // 合法但非默认的 baseUrl 会被规范化并用于生成详情地址。
  const custom = createProvider({ fetchImpl: async () => htmlResponse(""), baseUrl: "https://www.bravo-japan.com/", delayMs: 0 });
  assert.equal(typeof custom.search, "function");
  assert.equal(typeof custom.fetchDetail, "function");
  assert.equal(typeof custom.supportsUrl, "function");
});

// /dvds/099 这类新版 Wix Studio 页面没有 wixui-image 容器：封面只在 og:image 与 alt=作品名的 <img> 里，
// 图库节点改成带 data-hook="gallery-item-image-img" 的 <img>。
const NEW_LAYOUT_HTML = `<!DOCTYPE html><html><head>
<meta property="og:image" content="https://static.wixstatic.com/media/3b5bfe_7a7b375d5bbb48a6acd4c71621e977ea~mv2.jpg/v1/fill/w_998,h_635,al_c,q_85/BR-099soldout.jpg">
</head><body>
<img src="https://static.wixstatic.com/media/11062b_63b1ed2e773e4f6088d3b1ff2f087d16f000.jpg/v1/fill/w_288,h_162,al_c,q_80,enc_avif/11062b_63b1ed2e773e4f6088d3b1ff2f087d16f000.jpg" alt="">
<img sizes="42px" src="https://static.wixstatic.com/media/3b5bfe_a6977e0b270847ef96c44cb345a9c047~mv2.jpg/v1/fill/w_42,h_42,al_c,q_80/3b5bfe_a6977e0b270847ef96c44cb345a9c047~mv2.jpg" alt="">
<img src="https://static.wixstatic.com/media/3b5bfe_7a7b375d5bbb48a6acd4c71621e977ea~mv2.jpg/v1/fill/w_751,h_476,al_c,q_80,usm_0.66_1.00_0.01,enc_avif,quality_auto/br281jk_998_635.jpg" alt="恋するケツマン男子❤︎" style="object-fit:cover" fetchpriority="high">
<img id="3b5bfe_15c1dc1779c14405822f8277bdff62d8mv2" class="gallery-item-visible gallery-item gallery-item-preloaded" data-hook="gallery-item-image-img" data-idx="0" src="https://static.wixstatic.com/media/3b5bfe_15c1dc1779c14405822f8277bdff62d8~mv2.jpg/v1/fit/w_945,h_532,q_90,enc_avif,quality_auto/3b5bfe_15c1dc1779c14405822f8277bdff62d8~mv2.jpg" alt="" loading="eager">
<img id="3b5bfe_1dd64aca38bf4f2dbef4e9eaa287b03dmv2" class="gallery-item-visible gallery-item gallery-item-preloaded" data-hook="gallery-item-image-img" data-idx="1" src="https://static.wixstatic.com/media/3b5bfe_1dd64aca38bf4f2dbef4e9eaa287b03d~mv2.jpg/v1/fit/w_945,h_532,q_90,enc_avif,quality_auto/3b5bfe_1dd64aca38bf4f2dbef4e9eaa287b03d~mv2.jpg" alt="" loading="eager">
</body></html>`;

test("新版 Wix Studio 详情页（/dvds/099）：没有 wixui-image 时用 og:image 兜底封面，并读出图库", () => {
  const title = "恋するケツマン男子❤︎";
  assert.equal(
    extractCoverUrl(NEW_LAYOUT_HTML, title),
    "https://static.wixstatic.com/media/3b5bfe_7a7b375d5bbb48a6acd4c71621e977ea~mv2.jpg",
  );
  // 没有 og:image 时按 alt=作品名 找封面图。
  const withoutOg = NEW_LAYOUT_HTML.replace(/<meta property="og:image"[^>]*>/, "");
  assert.equal(
    extractCoverUrl(withoutOg, title),
    "https://static.wixstatic.com/media/3b5bfe_7a7b375d5bbb48a6acd4c71621e977ea~mv2.jpg",
  );
  // 新图库节点 data-hook="gallery-item-image-img"。
  assert.deepEqual(extractGallery(NEW_LAYOUT_HTML), [
    "https://static.wixstatic.com/media/3b5bfe_15c1dc1779c14405822f8277bdff62d8~mv2.jpg",
    "https://static.wixstatic.com/media/3b5bfe_1dd64aca38bf4f2dbef4e9eaa287b03d~mv2.jpg",
  ]);
});

test("BRAVO WORKS：封面所在 Wix 静态 CDN 已加入图片代理白名单", () => {
  assert.ok(info.imageHosts.includes("static.wixstatic.com"));
  assert.ok(allProviderImageHosts().includes("static.wixstatic.com"));
});
