// NS-CH（ns-ch.com）适配器离线测试。fixture 均为 2026-12 采集的真实公开页面/接口响应。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { info, supportsUrl, normalizeCode, createProvider } from "../src/providers/nsch.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures", "nsch");

function readFixture(name) {
  return fs.readFileSync(path.join(FIXTURES, name), "utf8");
}

const html = (file) => ({ file });
const json = (file) => ({ file, contentType: "application/json; charset=utf-8" });
const status = (code) => ({ status: code, body: "", contentType: "text/plain; charset=utf-8" });
const inline = (body, contentType = "text/html; charset=utf-8", code = 200) => ({ status: code, body, contentType });

function nsSearchRoute(predicate, result) {
  return (url) => {
    if (url.hostname !== "ns-ch.com" || url.pathname !== "/") return undefined;
    if (!url.searchParams.has("s")) return undefined;
    return predicate(url) ? result : undefined;
  };
}

function nsPostRoute(id, result) {
  return (url) =>
    url.hostname === "ns-ch.com" && url.pathname === `/wp-json/wp/v2/posts/${id}` ? result : undefined;
}

function hunkRoute(code, result) {
  return (url) =>
    url.hostname === "www.hunk-ch.com" &&
    url.pathname === "/movie_detail.php" &&
    url.searchParams.get("code") === code
      ? result
      : undefined;
}

function makeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    const parsed = new URL(String(url));
    calls.push({ href: parsed.href, at: performance.now() });
    for (const route of routes) {
      const result = route(parsed);
      if (result === undefined) continue;
      const headers = { "content-type": result.contentType || "text/html; charset=utf-8" };
      const body = result.file !== undefined ? readFixture(result.file) : result.body || "";
      return new Response(result.status && result.status !== 200 ? "" : body, {
        status: result.status || 200,
        headers,
      });
    }
    throw new Error(`unexpected fetch: ${parsed.href}`);
  };
  fn.calls = calls;
  fn.count = (needle) => calls.filter((call) => call.href.includes(needle)).length;
  return fn;
}

const options = (fetchImpl, extra = {}) => ({ fetchImpl, delayMs: 0, timeoutMs: 5000, ...extra });

test("info 与 supportsUrl：识别 ns-ch.com 域名与 NS 番号", () => {
  assert.equal(info.id, "ns_ch");
  assert.equal(info.kind, "official");
  assert.equal(info.mode, "按需查询");
  assert.match(info.homepage, /^https:\/\/ns-ch\.com\/$/);
  assert.ok(Object.isFrozen(info));
  assert.ok(info.hosts.includes("ns-ch.com"));
  assert.ok(info.hosts.includes("www.ns-ch.com"));
  assert.deepEqual([...info.codePrefixes], ["NS"]);
  assert.ok(info.titleKeywords.includes("西麻布撮影所"));

  assert.equal(supportsUrl("https://ns-ch.com/?s=test"), true);
  assert.equal(supportsUrl("https://www.ns-ch.com/"), true);
  assert.equal(supportsUrl(new URL("https://ns-ch.com/?p=74230")), true);
  assert.equal(supportsUrl("https://example.com/?p=1"), false);
  assert.equal(supportsUrl("https://ns-ch.com.evil.example/"), false);
  assert.equal(supportsUrl("ftp://ns-ch.com/"), false);
  assert.equal(supportsUrl("https://user:pass@ns-ch.com/"), false);
  assert.equal(supportsUrl(123), false);

  assert.equal(normalizeCode("ns1287"), "NS-1287");
  assert.equal(normalizeCode("NS_1287"), "NS-1287");
  assert.equal(normalizeCode("NS-46"), "NS-046");
  assert.equal(normalizeCode("ＮＳ－０４６"), "NS-046");
  assert.equal(normalizeCode("NS-1287-DVD"), "NS-1287");
});

test("搜索番号 NS-1287：站内数字搜索 + REST 元数据 + HUNK 官方详情补全", async () => {
  const fetchImpl = makeFetch([
    nsSearchRoute((url) => url.searchParams.get("s") === "1287", html("search_1287.html")),
    nsPostRoute("71544", json("post_71544.json")),
    hunkRoute("NS-1287", html("hunk_ns_1287_detail.html")),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
  ]);
  const provider = createProvider(options(fetchImpl));
  const works = await provider.search("NS-1287", { limit: 1 });
  assert.equal(works.length, 1);
  const work = works[0];

  assert.equal(work.source, "ns_ch");
  assert.equal(work.externalId, "71544");
  assert.equal(work.code, "NS-1287");
  assert.match(work.title, /西麻布撮影所No\.1287/);
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.studio, "西麻布撮影所");
  assert.equal(work.releaseDate, "2022-02-07");
  assert.equal(work.runtime, 20);
  assert.ok(work.plot.includes("外国人イケメン"));
  assert.equal(work.sampleImages.length, 2);
  assert.match(work.coverUrl, /ns-1287_top\.jpg$/);
  assert.ok(work.sampleImages.every((url) => url.startsWith("https://")));
  assert.ok(work.tags.includes("Full HD"));
  assert.equal(work.raw.postId, "71544");
  assert.equal(work.raw.codeSource, "listing_link");
  assert.equal(work.raw.storeEnriched, true);
  assert.equal(work.raw.storeTitleMatched, true);
  assert.match(work.sourceUrl, /^https:\/\/ns-ch\.com\/2026\/08\/23\//);

  // fetchDetail 接受 search 返回的 externalId，结果来自同一缓存。
  const again = await provider.fetchDetail(work.externalId);
  assert.equal(again.externalId, "71544");
  assert.equal(again.code, "NS-1287");
  assert.equal(fetchImpl.count("/wp-json/wp/v2/posts/71544"), 1);
});

test("关键词搜索：演员/标题关键词命中站点搜索并解析卡片详情", async () => {
  const fetchImpl = makeFetch([
    nsSearchRoute((url) => url.searchParams.get("s") === "瑛太", html("search_eita.html")),
    nsPostRoute("74284", json("post_74284.json")),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
  ]);
  const provider = createProvider(options(fetchImpl));
  const works = await provider.search("瑛太", { limit: 1 });
  assert.equal(works.length, 1);
  const work = works[0];

  assert.equal(work.externalId, "74284");
  assert.equal(work.code, "");
  assert.match(work.title, /^瑛太くんVol\.58/);
  assert.deepEqual(work.actors, [{ name: "瑛太" }]);
  assert.deepEqual(work.tags, []);
  assert.match(work.coverUrl, /^https:\/\/ns-ch\.com\/wp-content\/uploads\/2026\/12\//);
  assert.equal(work.releaseDate, null);
  assert.equal(work.plot, "");
  assert.deepEqual(work.sampleImages, []);
  assert.equal(work.raw.wpDate, "2026-12-25");
  assert.equal(work.raw.contentEmpty, true);
  assert.equal(work.raw.categories[0], "瑛太");
  // 非 NS 番号不触发 HUNK 外链抓取。
  assert.equal(fetchImpl.calls.some((call) => call.href.includes("hunk-ch.com")), false);
});

test("fetchDetail(74230)：按 ID 取 REST 详情，标题回查列表拿到 NS 番号", async () => {
  const fetchImpl = makeFetch([
    nsPostRoute("74230", json("post_74230.json")),
    nsSearchRoute(
      (url) => (url.searchParams.get("s") || "").startsWith("瑛太くんVol.46"),
      html("search_title43.html"),
    ),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
    hunkRoute("NS-2298", html("hunk_ns_2298_detail.html")),
  ]);
  const provider = createProvider(options(fetchImpl));
  const work = await provider.fetchDetail(74230);

  assert.equal(work.externalId, "74230");
  assert.equal(work.code, "NS-2298");
  assert.equal(
    work.title,
    "【西麻布撮影所：Full HD】瑛太くんVol.46 長身アスリート生掘りノンケとア◯ルセックス",
  );
  assert.deepEqual(work.actors, [{ name: "瑛太" }]);
  assert.deepEqual(work.raw.categories, ["瑛太"]);
  assert.equal(work.studio, "西麻布撮影所");
  assert.equal(work.releaseDate, "2026-12-21");
  assert.equal(work.runtime, 21);
  assert.ok(work.plot.length > 20);
  assert.equal(work.sampleImages.length, 9);
  assert.match(work.coverUrl, /ns-2298_top\.jpg$/);
  assert.ok(work.tags.includes("カラミ"));
  assert.equal(work.raw.codeSource, "title_lookup");
  assert.equal(work.raw.storeEnriched, true);
  assert.equal(work.raw.postId, "74230");
  assert.match(work.sourceUrl, /^https:\/\/ns-ch\.com\/2026\/12\/21\//);
});

test("fetchDetail('NS-2298')：站内标题无番号时用 HUNK 标题回查 NS-CH", async () => {
  const fetchImpl = makeFetch([
    nsSearchRoute((url) => url.searchParams.get("s") === "2298", html("search_2298_empty.html")),
    nsSearchRoute(
      (url) => (url.searchParams.get("s") || "").startsWith("瑛太くんVol.46"),
      html("search_title43.html"),
    ),
    nsPostRoute("74230", json("post_74230.json")),
    hunkRoute("NS-2298", html("hunk_ns_2298_detail.html")),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
  ]);
  const provider = createProvider(options(fetchImpl));
  const work = await provider.fetchDetail("NS-2298");

  assert.equal(work.externalId, "74230");
  assert.equal(work.code, "NS-2298");
  assert.equal(work.raw.codeSource, "listing_link");
  assert.equal(work.raw.storeEnriched, true);
  // 数字搜索空结果 → HUNK 官方标题 → NS-CH 标题搜索 → REST 详情。
  assert.equal(fetchImpl.count("s=2298"), 1);
  assert.equal(fetchImpl.count("/wp-json/wp/v2/posts/74230"), 1);
});

test("fetchDetail 接受详情页 URL：canonical 永久链接与 ?p= 均可", async () => {
  const rest = JSON.parse(readFixture("post_74230.json"));
  const canonical = rest.link;
  const fetchImpl = makeFetch([
    (url) =>
      url.hostname === "ns-ch.com" &&
      url.pathname === "/wp-json/wp/v2/posts" &&
      url.searchParams.has("slug")
        ? inline(JSON.stringify([{ id: 74230, link: canonical }]), "application/json; charset=utf-8")
        : undefined,
    nsPostRoute("74230", json("post_74230.json")),
    nsSearchRoute(
      (url) => (url.searchParams.get("s") || "").startsWith("瑛太くんVol.46"),
      html("search_title43.html"),
    ),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
    hunkRoute("NS-2298", html("hunk_ns_2298_detail.html")),
  ]);
  const provider = createProvider(options(fetchImpl));

  const byPermalink = await provider.fetchDetail(canonical);
  assert.equal(byPermalink.externalId, "74230");
  assert.equal(byPermalink.code, "NS-2298");

  const byQuery = await provider.fetchDetail("https://ns-ch.com/?p=74230");
  assert.equal(byQuery.externalId, "74230");
  const slugCall = fetchImpl.calls.find((call) => call.href.includes("slug="));
  assert.ok(slugCall, "应按 slug 查询 REST 以解析永久链接");
});

test("无结果与非法引用：空关键词/0 限额返回 []，错误抛出清晰中文", async () => {
  const fetchImpl = makeFetch([
    nsSearchRoute(() => true, html("search_2298_empty.html")),
    nsPostRoute("999999", status(404)),
    hunkRoute("NS-9999", status(404)),
    hunkRoute("NS-8888", status(404)),
    nsPostRoute("5", status(404)),
  ]);
  const provider = createProvider(options(fetchImpl));

  assert.deepEqual(await provider.search("", {}), []);
  assert.deepEqual(await provider.search("x", { limit: 0 }), []);
  assert.deepEqual(await provider.search("存在しないキーワード"), []);
  assert.deepEqual(await provider.search("NS-9999"), []);

  await assert.rejects(() => provider.fetchDetail("NS-8888"), /未找到番号/);
  await assert.rejects(() => provider.fetchDetail(999999), /未找到作品/);
  await assert.rejects(() => provider.fetchDetail("not a ref"), /无效的 NS-CH/);
  await assert.rejects(() => provider.fetchDetail("https://example.com/?p=1"), /仅支持 ns-ch\.com/);
  await assert.rejects(() => provider.fetchDetail("https://ns-ch.com/unknown/path"), /无法识别/);
});

test("相对图片 URL、HTML 实体与卡片外链跳转解析；详情失败时保留真实摘要", async () => {
  const cardHtml = `<!doctype html><html><body><main>
<div class="post_item" data-id="90001">
    <div class="post_item_image">
        <a href="https://www.games-af.com/jump.php?site_id=x&url=https%3A%2F%2Fwww.hunk-ch.com%2Fmovie_detail.php%3Fcode%3DNS-0042" target="_blank">
            <img src="/wp-content/uploads/2026/12/sample.jpg" alt="テスト&amp;&#x2642; &quot;作品&quot;">
        </a>
    </div>
</div>
</main></body></html>`;
  const fetchImpl = makeFetch([
    nsSearchRoute((url) => url.searchParams.get("s") === "テスト", inline(cardHtml)),
    nsPostRoute("90001", status(404)),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
  ]);
  const provider = createProvider(options(fetchImpl));
  const works = await provider.search("テスト", { limit: 1 });
  assert.equal(works.length, 1);
  const work = works[0];

  assert.equal(work.code, "NS-0042");
  assert.equal(work.title, 'テスト&♂ "作品"');
  assert.equal(work.coverUrl, "https://ns-ch.com/wp-content/uploads/2026/12/sample.jpg");
  assert.equal(work.raw.externalHost, "www.hunk-ch.com");
  assert.equal(work.raw.codeSource, "listing_link");
  assert.match(work.raw.detailError, /未找到作品/);
  assert.equal(work.sourceUrl, "https://ns-ch.com/?p=90001");
});

test("限速与缓存：请求串行间隔 >= delayMs，缓存返回互相独立的副本", async () => {
  const fetchImpl = makeFetch([
    nsPostRoute("74230", json("post_74230.json")),
    nsPostRoute("71544", json("post_71544.json")),
    nsSearchRoute(
      (url) => (url.searchParams.get("s") || "").startsWith("瑛太くんVol.46"),
      html("search_title43.html"),
    ),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
    hunkRoute("NS-2298", html("hunk_ns_2298_detail.html")),
    hunkRoute("NS-1287", html("hunk_ns_1287_detail.html")),
  ]);
  const provider = createProvider(options(fetchImpl, { delayMs: 40 }));

  const first = await provider.fetchDetail(74230);
  const second = await provider.fetchDetail(71544);
  assert.equal(first.code, "NS-2298");
  assert.equal(second.code, "NS-1287");

  const restCalls = fetchImpl.calls.filter((call) => call.href.includes("/wp-json/wp/v2/posts/"));
  assert.equal(restCalls.length, 2);
  assert.ok(restCalls[1].at - restCalls[0].at >= 30, "两次 REST 请求之间应按 delayMs 限速");

  const before = JSON.stringify(first.sampleImages);
  first.sampleImages.push("https://example.invalid/x.jpg");
  first.actors.push({ name: "mutation" });
  first.tags.push("mutation");
  first.raw.postId = "mutated";

  const cached = await provider.fetchDetail(74230);
  assert.equal(JSON.stringify(cached.sampleImages), before);
  assert.equal(cached.actors.some((actor) => actor.name === "mutation"), false);
  assert.equal(cached.tags.includes("mutation"), false);
  assert.equal(cached.raw.postId, "74230");
  assert.equal(fetchImpl.count("/wp-json/wp/v2/posts/74230"), 1);
});

test("外链补全失败时明确降级，不伪造字段", async () => {
  const fetchImpl = makeFetch([
    nsSearchRoute((url) => url.searchParams.get("s") === "1287", html("search_1287.html")),
    nsPostRoute("71544", json("post_71544.json")),
    hunkRoute("NS-1287", status(503)),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
  ]);
  const provider = createProvider(options(fetchImpl));
  const [work] = await provider.search("NS-1287", { limit: 1 });

  assert.equal(work.code, "NS-1287");
  assert.equal(work.title, "【西麻布撮影所：Full HD】西麻布撮影所No.1287");
  assert.equal(work.raw.storeEnriched, false);
  assert.match(work.raw.storeError, /HTTP 503/);
  assert.equal(work.plot, "");
  assert.equal(work.runtime, null);
  assert.equal(work.releaseDate, null);
  assert.deepEqual(work.sampleImages, []);
  assert.equal(work.coverUrl, "https://ns-ch.com/wp-content/uploads/2026/08/image-198.jpeg");
  assert.equal(work.studio, "西麻布撮影所");
});

test("enrichFromStore=false 时只读 NS-CH 本站公开页面", async () => {
  const fetchImpl = makeFetch([
    nsSearchRoute((url) => url.searchParams.get("s") === "1287", html("search_1287.html")),
    nsPostRoute("71544", json("post_71544.json")),
    nsSearchRoute(() => true, html("search_2298_empty.html")),
  ]);
  const provider = createProvider(options(fetchImpl, { enrichFromStore: false }));
  const [work] = await provider.search("NS-1287", { limit: 1 });

  assert.equal(work.code, "NS-1287");
  assert.equal(work.raw.storeEnriched, undefined);
  assert.equal(work.raw.storeError, undefined);
  assert.equal(work.releaseDate, null);
  assert.equal(work.studio, "西麻布撮影所");
  assert.equal(fetchImpl.calls.some((call) => call.href.includes("hunk-ch.com")), false);
});

test("createProvider 参数校验", () => {
  assert.throws(() => createProvider({ delayMs: -1 }), RangeError);
  assert.throws(() => createProvider({ timeoutMs: 0 }), RangeError);
  assert.throws(() => createProvider({ baseUrl: "not a url" }), /NS-CH 的 baseUrl/);
  assert.throws(() => createProvider({ storeBaseUrl: "ftp://example.com" }), /NS-CH 的 storeBaseUrl/);
  assert.throws(() => createProvider({ fetchImpl: null }), TypeError);
  const provider = createProvider({ fetchImpl: async () => new Response("", { status: 200 }), delayMs: 0 });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.supportsUrl, "function");
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");
});
