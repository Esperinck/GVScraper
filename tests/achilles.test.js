import test from "node:test";
import assert from "node:assert/strict";
import { createProvider, info, parseDetail, parseListingCards, supportsUrl } from "../src/providers/achilles_matrix.js";
import { listProviderInfo } from "../src/providers/index.js";
import { selectRoutedProviderIds } from "../src/providers/routing.js";

const DETAIL_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>axvn155 - Achilles matrix</title></head><body>
<div class="row">
  <div class="h3" style="color:white;"><span style="font-size: 10px;">バーチャル顔射 ver.65</span><br>水泳部大学生</div>
  <div class="panel panel-simple slider-for">
    <img src="/wp-content/uploads/2026/10/axvn155-1.jpg" class="img-responsive panel-img" alt="ゲイビデオ サンプル画像">
    <img src="/wp-content/uploads/2026/10/axvn155-2.jpg" class="img-responsive panel-img" alt="ゲイビデオ サンプル画像">
    <img src="/wp-content/uploads/2026/10/axvn155-3.jpg" class="img-responsive panel-img" alt="ゲイビデオ サンプル画像">
  </div>
  <table id="staff">
    <tr><th>タグ</th><td><div id="tag"><a href="https://achilles-matrix.com/product_tag/ona/" rel="tag">オナニー</a></div><div id="tag"><a href="https://achilles-matrix.com/product_tag/kyoupan/" rel="tag">競パン</a></div></td></tr>
    <tr><th>価格</th><td>￥1080</td></tr>
    <tr><th>分数</th><td>25分</td></tr>
    <tr><th>発売日時</th><td>2026年10月08日</td></tr>
    <tr><th>画質</th><td>【HD】・約30fps</td></tr>
    <tr><th>備考</th><td>本編に顔ぼかしはありません。</td></tr>
    <tr><th>内容</th><td>ゴリマッチョ大学水泳部のバーチャル顔射。<br />競パンから早く出たそうな浮き出る巨根！</td></tr>
  </table>
</div>
</body></html>`;

const LISTING_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<div class="col-md-3 col-sm-4 col-xs-6" style="margin:0px;padding:0px;">
  <div class="panel panel-simple" >
    <div class="panel-body">
      <a href="https://achilles-matrix.com/product/axvn155-7/"><img src="/wp-content/uploads/2026/10/axvn155.jpg" class="img-responsive panel-img" alt="ゲイビデオ サンプル画像"></a>
    </div>
    <a href="https://achilles-matrix.com/product/axvn155-7/"> <div class="panel-head">
      <h3 class="panel-title-name"><span style="font-size:0.7rem;">バーチャル顔射 ver.65</span><br>水泳部大学生</h3>
      <div class="panel-title-pro2">ゴリマッチョ大学水泳部のバーチャル顔射。[…]</div>
    </div></a>
  </div>
</div>
<div class="col-md-3 col-sm-4 col-xs-6" style="margin:0px;padding:0px;">
  <div class="panel panel-simple" >
    <div class="panel-body">
      <a href="https://achilles-matrix.com/product/axvn154-8/"><img src="/wp-content/uploads/2026/09/axvn154.jpg" class="img-responsive panel-img" alt="ゲイビデオ サンプル画像"></a>
    </div>
    <a href="https://achilles-matrix.com/product/axvn154-8/"> <div class="panel-head">
      <h3 class="panel-title-name"><span style="font-size:0.7rem;">バーチャル顔射 ver.64</span><br>野球部大学生</h3>
      <div class="panel-title-pro2">バーチャル顔射の最新作。[…]</div>
    </div></a>
  </div>
</div>
</body></html>`;

const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc><![CDATA[https://achilles-matrix.com/product/axvn155-7/]]></loc><lastmod>2026-10-20T00:00:00+00:00</lastmod></url>
<url><loc><![CDATA[https://achilles-matrix.com/product/axvn154-8/]]></loc></url>
</urlset>`;

function makeFetch({ detail = DETAIL_HTML, listing = LISTING_HTML, sitemap = SITEMAP_XML, onRequest = null } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const href = String(url);
    calls.push(href);
    const response = onRequest ? await onRequest(href) : null;
    if (response) return response;
    if (href.includes("product-sitemap.xml")) {
      return { ok: true, status: 200, statusText: "OK", text: async () => sitemap };
    }
    if (/\/video\/(?:page\/\d+\/)?$/.test(new URL(href).pathname)) {
      return { ok: true, status: 200, statusText: "OK", text: async () => (href.includes("page/2") ? "<html></html>" : listing) };
    }
    if (href.includes("/product/")) {
      return { ok: true, status: 200, statusText: "OK", text: async () => detail };
    }
    return { ok: false, status: 404, statusText: "Not Found", text: async () => "not found" };
  };
  return { fetchImpl, calls };
}

function newProvider(options = {}) {
  const mock = makeFetch(options);
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache: new Map() });
  return { provider, ...mock };
}

test("info 与 supportsUrl：只接受 achilles-matrix.com 的作品页", () => {
  assert.equal(info.id, "achilles_matrix");
  assert.equal(info.name, "Achilles Matrix");
  assert.equal(info.kind, "official");
  assert.ok(info.codePrefixes.includes("AXVN"));
  assert.ok(info.codePrefixes.includes("ACM"), "Men's Rush / GVDB 用 ACM 前缀，同一作品也要能路由到本站");
  assert.equal(supportsUrl("https://achilles-matrix.com/product/axvn155-7/"), true);
  assert.equal(supportsUrl("https://achilles-matrix.com/product/axvn001"), true);
  assert.equal(supportsUrl("https://achilles-matrix.com/video/"), false);
  assert.equal(supportsUrl("https://evil.example/product/axvn155/"), false);
  assert.equal(supportsUrl("not a url"), false);
});

test("详情解析：番号、系列 + 作品名、发售日、时长、标签、内容与剧照", () => {
  const work = parseDetail(DETAIL_HTML, "https://achilles-matrix.com/product/axvn155-7/");
  assert.equal(work.source, "achilles_matrix");
  assert.equal(work.code, "ACM-155");
  assert.deepEqual(work.codes, ["ACM-155", "AXVN-155"]);
  assert.equal(work.title, "バーチャル顔射 ver.65 水泳部大学生");
  assert.equal(work.series, "バーチャル顔射", "系列名去掉 ver.N 卷号后缀");
  assert.equal(work.releaseDate, "2026-10-08");
  assert.equal(work.runtime, 25);
  assert.deepEqual(work.tags, ["オナニー", "競パン"]);
  assert.equal(work.studio, "Achilles Matrix");
  assert.equal(work.plot, "ゴリマッチョ大学水泳部のバーチャル顔射。\n競パンから早く出たそうな浮き出る巨根！");
  assert.equal(work.coverUrl, "https://achilles-matrix.com/wp-content/uploads/2026/10/axvn155-1.jpg");
  assert.deepEqual(work.sampleImages, [
    "https://achilles-matrix.com/wp-content/uploads/2026/10/axvn155-2.jpg",
    "https://achilles-matrix.com/wp-content/uploads/2026/10/axvn155-3.jpg",
  ]);
  assert.equal(work.raw.price, "￥1080");
  assert.equal(work.raw.quality, "【HD】・約30fps");
  assert.equal(work.raw.seriesLabel, "バーチャル顔射 ver.65");
  assert.equal(work.raw.workTitle, "水泳部大学生");
  // 番号由作品页 slug 决定：带后缀的 slug 也能还原出新番号。
  assert.equal(parseDetail(DETAIL_HTML, "https://achilles-matrix.com/product/axvn001/").code, "ACM-001");
});

test("列表卡片：链接、封面、系列名与作品名", () => {
  const cards = parseListingCards(LISTING_HTML);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].url, "https://achilles-matrix.com/product/axvn155-7/");
  assert.equal(cards[0].code, "ACM-155");
  assert.equal(cards[0].title, "バーチャル顔射 ver.65 水泳部大学生");
  assert.equal(cards[0].coverUrl, "https://achilles-matrix.com/wp-content/uploads/2026/10/axvn155.jpg");
  assert.equal(cards[1].code, "ACM-154");
});

test("search：番号检索走 product-sitemap 映射，再取详情", async () => {
  const { provider, calls } = newProvider();
  const works = await provider.search("AXVN155");
  assert.equal(works.length, 1);
  assert.equal(works[0].code, "ACM-155");
  assert.ok(calls.some((url) => url.endsWith("/product-sitemap.xml")));
  assert.ok(calls.some((url) => url === "https://achilles-matrix.com/product/axvn155-7/"));
  // 同一实例再次查询命中缓存，不再访问网络。
  const before = calls.length;
  const again = await provider.search("AXVN-155");
  assert.equal(again.length, 1);
  assert.equal(calls.length, before);
  // Men's Rush / GVDB 的 ACM 写法也命中同一作品，返回同一组番号。
  const acm = await provider.search("ACM155");
  assert.equal(acm.length, 1);
  assert.equal(acm[0].code, "ACM-155");
  assert.deepEqual(acm[0].codes, ["ACM-155", "AXVN-155"]);
});

test("search：标题关键词遍历 /video/ 列表页并补详情", async () => {
  const { provider } = newProvider();
  const works = await provider.search("バーチャル顔射", { limit: 2 });
  assert.equal(works.length, 2);
  assert.deepEqual(
    works.map((work) => work.code),
    ["ACM-155", "ACM-154"],
  );
  // 列表卡片上的封面优先于详情页第一张剧照。
  assert.equal(works[0].coverUrl, "https://achilles-matrix.com/wp-content/uploads/2026/10/axvn155.jpg");
  assert.deepEqual(
    (await provider.search("野球部", { limit: 2 })).map((work) => work.code),
    ["ACM-154"],
  );
});

test("空查询、limit=0 不发请求；未知番号与 404 返回空结果", async () => {
  const { provider, calls } = newProvider();
  assert.deepEqual(await provider.search(""), []);
  assert.deepEqual(await provider.search("AXVN155", { limit: 0 }), []);
  assert.equal(calls.length, 0);

  const missing = newProvider({
    onRequest: async (href) => {
      if (href.includes("/product/")) {
        return { ok: false, status: 404, statusText: "Not Found", text: async () => "ページが見つかりませんでした" };
      }
      return null;
    },
  });
  assert.deepEqual(await missing.provider.search("AXVN999"), []);
});

test("fetchDetail：支持作品页 URL、番号与对象引用", async () => {
  const { provider } = newProvider();
  const byUrl = await provider.fetchDetail("https://achilles-matrix.com/product/axvn155-7/");
  assert.equal(byUrl.code, "ACM-155");
  const byCode = await provider.fetchDetail("axvn155");
  assert.equal(byCode.code, "ACM-155");
  const byObject = await provider.fetchDetail({ externalId: "AXVN-155" });
  assert.equal(byObject.title, "バーチャル顔射 ver.65 水泳部大学生");
  await assert.rejects(() => provider.fetchDetail("https://evil.example/product/axvn155/"), /Achilles Matrix/);
  await assert.rejects(() => provider.fetchDetail(""), /Achilles Matrix/);
});

test("路由与来源注册：ACM / AXVN 两种写法会路由到 achilles_matrix", () => {
  const providers = listProviderInfo();
  const entry = providers.find((provider) => provider.id === "achilles_matrix");
  assert.ok(entry, "应在来源列表中注册");
  assert.equal(entry.logo, "/provider-logos/achilles_matrix.png");
  assert.equal(entry.group, "japan");
  const settings = { providers: {}, providerGroups: { japan: { enabled: true } } };
  const routed = selectRoutedProviderIds({ providers, settings, parsed: { code: "AXVN155", title: "" } });
  assert.ok(routed.includes("achilles_matrix"));
  const acm = selectRoutedProviderIds({ providers, settings, parsed: { code: "ACM022", title: "" } });
  assert.ok(acm.includes("achilles_matrix"), "ACM 与 AXVN 是同一作品的不同写法");
  assert.ok(acm.includes("mensrush"), "Men's Rush 站内也有 ACM 商品（ID 形如 ACM-022_DL）");
});
