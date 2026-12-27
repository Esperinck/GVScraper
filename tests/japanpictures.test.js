import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  info,
  createProvider,
  supportsUrl,
  normalizeCode,
  parseEntryPage,
  isAccessGatePage,
} from "../src/providers/japanpictures.js";

const FIXTURE_DIR = new URL("./fixtures/japanpictures/", import.meta.url);

function fixtureBytes(name) {
  return fs.readFileSync(new URL(name, FIXTURE_DIR));
}

function htmlResponse(bytes, contentType = "text/html") {
  return new Response(bytes, { status: 200, headers: { "content-type": contentType } });
}

function certificateError() {
  const error = new TypeError("fetch failed");
  error.cause = Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" });
  return error;
}

const STORE_SEARCH = "https://store.japan-pic.com/advanced_search_result.php";
const STORE_DETAIL = "https://store.japan-pic.com/product_info.php";
const ENTRY_URL = "http://www.japan-pic.com/";

function productHtml() {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<title>Next Door-ネクストドア- 004｜JAPAN PICTURES INTERNATIONAL</title>
<meta property="og:image" content="/images/products/DIGI-100203.jpg">
</head><body>
<table>
<tr><td class="pageHeading">Next Door-ネクストドア- 004</td></tr>
<tr><td><table>
<tr><td>型番</td><td>DIGI-100203</td></tr>
<tr><td>発売日</td><td>2010年02月27日</td></tr>
<tr><td>収録時間</td><td>120分</td></tr>
<tr><td>シリーズ</td><td>Next Door</td></tr>
<tr><td>ジャンル</td><td>体育会系、筋肉</td></tr>
<tr><td>出演</td><td>テスト太郎</td></tr>
</table></td></tr>
<tr><td class="product_description">第一段落<br>第二段落</td></tr>
</table>
<img src="/images/t1/logo.jpg" alt="JAPAN PICTURES INTERNATIONAL">
<img src="/images/products/DIGI-100203_2.jpg" alt="sample">
</body></html>`;
}

function listingHtml() {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>検索結果｜JAPAN PICTURES INTERNATIONAL</title></head>
<body><table><tr>
<td><a href="/product_info.php?products_id=123"><img src="images/DIGI-100203.jpg" alt="Next Door-ネクストドア- 004"></a></td>
</tr></table></body></html>`;
}

test("info: japan_pictures 元数据", () => {
  assert.equal(info.id, "japan_pictures");
  assert.equal(info.kind, "official");
  assert.equal(info.homepage, "http://www.japan-pic.com/");
  assert.deepEqual([...info.hosts], ["www.japan-pic.com", "japan-pic.com", "store.japan-pic.com"]);
  assert.equal(Object.isFrozen(info), true);
  for (const prefix of ["JP", "DIGI", "EJAP"]) assert.ok(info.codePrefixes.includes(prefix));
  assert.ok(info.titleKeywords.includes("JAPAN PICTURES"));
});

test("supportsUrl: 仅接受 japan-pic.com 的 http/https 页面", () => {
  assert.equal(supportsUrl("http://www.japan-pic.com/"), true);
  assert.equal(supportsUrl("https://www.japan-pic.com/"), true);
  assert.equal(supportsUrl("http://japan-pic.com/"), true);
  assert.equal(supportsUrl("https://store.japan-pic.com/product_info.php?products_id=1"), true);
  assert.equal(supportsUrl("https://example.com/"), false);
  assert.equal(supportsUrl("ftp://www.japan-pic.com/"), false);
  assert.equal(supportsUrl("https://user:pass@store.japan-pic.com/"), false);
  assert.equal(supportsUrl("javascript:alert(1)"), false);
  assert.equal(supportsUrl(""), false);
});

test("parseEntryPage: 解析真实入口页（Shift_JIS）", () => {
  const html = new TextDecoder("shift_jis").decode(fixtureBytes("entry_splash.html"));
  const entry = parseEntryPage(html, "http://www.japan-pic.com/");
  assert.equal(entry.title, "JAPAN PICTURES");
  assert.equal(entry.storeUrl, "https://store.japan-pic.com/");
  assert.equal(entry.noindex, true);
  assert.ok(entry.images.includes("http://www.japan-pic.com/images/enter1.gif"));
  assert.ok(entry.images.includes("http://www.japan-pic.com/images/jplogo.jpg"));
});

test("parseEntryPage: 非入口页抛出清晰错误", () => {
  assert.throws(() => parseEntryPage("<html><head><title>Other</title></head><body>nothing</body></html>"), /无法识别/);
  assert.throws(() => parseEntryPage(""), /入口页为空/);
});

test("isAccessGatePage: 真实 2022 商店同意页（EUC-JP）判定为拦截页", () => {
  const gateHtml = new TextDecoder("euc-jp").decode(fixtureBytes("store_cookie_check_2022.html"));
  assert.equal(isAccessGatePage(gateHtml), true);
  const entryHtml = new TextDecoder("shift_jis").decode(fixtureBytes("entry_splash.html"));
  assert.equal(isAccessGatePage(entryHtml), false);
  assert.equal(isAccessGatePage("<html><body>18歳未満の方はご利用いただけません。同意して入場</body></html>"), true);
});

test("normalizeCode: 去销售后缀、括号与空白并大写", () => {
  assert.equal(normalizeCode(" digi-100203_DVD "), "DIGI-100203");
  assert.equal(normalizeCode("【JP-PB2】"), "JP-PB2");
  assert.equal(normalizeCode("EJAP-00014 BLU-RAY"), "EJAP-00014");
  assert.equal(normalizeCode(""), "");
});

test("search: 空关键词 / limit 0 直接返回 []，不发请求", async () => {
  let calls = 0;
  const provider = createProvider({
    fetchImpl: async () => {
      calls += 1;
      throw new Error("should not be called");
    },
    delayMs: 0,
  });
  assert.deepEqual(await provider.search(""), []);
  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search("JP-PB2", { limit: 0 }), []);
  assert.equal(calls, 0);
});

test("search: 商店证书失败时降级为清晰中文错误，并确认入口页商店链接（缓存入口）", async () => {
  const calls = [];
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      const href = String(url);
      calls.push(href);
      if (href.startsWith(STORE_SEARCH)) throw certificateError();
      if (href === ENTRY_URL) return htmlResponse(fixtureBytes("entry_splash.html"));
      throw new Error(`unexpected ${href}`);
    },
  });
  await assert.rejects(provider.search("JP-PB2"), (error) => {
    assert.equal(error.code, "JAPANPICTURES_STORE_UNREACHABLE");
    assert.match(error.message, /证书已过期/);
    assert.match(error.message, /https:\/\/store\.japan-pic\.com\//);
    assert.equal(error.cause.cause.code, "CERT_HAS_EXPIRED");
    return true;
  });
  await assert.rejects(provider.search("Next Door"), (error) => error.code === "JAPANPICTURES_STORE_UNREACHABLE");
  assert.equal(calls.filter((href) => href === ENTRY_URL).length, 1, "入口页应走缓存，只请求一次");
  assert.equal(calls.filter((href) => href.startsWith(STORE_SEARCH)).length, 2);
});

test("search: 商店返回同意/年龄确认页时明确报错，不绕过", async () => {
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      if (String(url).startsWith(STORE_SEARCH)) {
        return htmlResponse(fixtureBytes("store_cookie_check_2022.html"));
      }
      throw new Error(`unexpected ${url}`);
    },
  });
  await assert.rejects(provider.search("JP-PB2"), (error) => error.code === "JAPANPICTURES_AGE_GATE");
});

test("search + fetchDetail: 商店可用（mock）时解析列表、详情与缓存", async () => {
  const calls = [];
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      const href = String(url);
      calls.push(href);
      if (href.startsWith(STORE_SEARCH)) return htmlResponse(listingHtml());
      if (href.startsWith(STORE_DETAIL)) return htmlResponse(productHtml());
      throw new Error(`unexpected ${href}`);
    },
  });

  const works = await provider.search("DIGI-100203");
  assert.equal(works.length, 1);
  const work = works[0];
  assert.equal(work.source, "japan_pictures");
  assert.equal(work.externalId, "123");
  assert.equal(work.code, "DIGI-100203");
  assert.equal(work.title, "Next Door-ネクストドア- 004");
  assert.equal(work.plot, "第一段落\n第二段落");
  assert.equal(work.releaseDate, "2010-02-27");
  assert.equal(work.runtime, 120);
  assert.equal(work.studio, "JAPAN PICTURES");
  assert.equal(work.series, "Next Door");
  assert.deepEqual(work.tags, ["体育会系", "筋肉"]);
  assert.deepEqual(work.actors, [{ name: "テスト太郎" }]);
  assert.equal(work.coverUrl, "https://store.japan-pic.com/images/products/DIGI-100203.jpg");
  assert.deepEqual(work.sampleImages, ["https://store.japan-pic.com/images/products/DIGI-100203_2.jpg"]);
  assert.equal(work.sourceUrl, "https://store.japan-pic.com/product_info.php?products_id=123");

  const detailCalls = () => calls.filter((href) => href.startsWith(STORE_DETAIL)).length;
  assert.equal(detailCalls(), 1);
  const again = await provider.fetchDetail({ externalId: "123" });
  assert.deepEqual(again, work);
  assert.equal(detailCalls(), 1, "详情应命中缓存");
});

test("search: 商店搜索无结果返回 []", async () => {
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      assert.ok(String(url).startsWith(STORE_SEARCH));
      return htmlResponse("<html><head><title>検索結果</title></head><body>該当する商品はありません</body></html>");
    },
  });
  assert.deepEqual(await provider.search("zzzz-no-such"), []);
});

test("fetchDetail: 支持 products_id/数字/番号/详情 URL，非法引用清晰报错", async () => {
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async () => {
      throw certificateError();
    },
  });
  for (const bad of [
    "",
    "https://example.com/product_info.php?products_id=1",
    "https://store.japan-pic.com/",
    "https://store.japan-pic.com/product_info.php",
    "https://store.japan-pic.com/product_info.php?products_id=abc",
    "https://store.japan-pic.com/main.php?cPath=1",
    "あいう",
  ]) {
    await assert.rejects(provider.fetchDetail(bad), (error) => {
      assert.ok(error instanceof Error);
      assert.equal(error.code, undefined);
      return true;
    });
  }
  await assert.rejects(provider.fetchDetail("https://store.japan-pic.com/product_info.php?products_id=999"), (error) => {
    assert.equal(error.code, "JAPANPICTURES_STORE_UNREACHABLE");
    return true;
  });
  await assert.rejects(provider.fetchDetail("DIGI-100203"), (error) => {
    assert.equal(error.code, "JAPANPICTURES_STORE_UNREACHABLE");
    assert.match(error.message, /证书已过期/);
    return true;
  });
  await assert.rejects(provider.fetchDetail("japan_pictures:77"), (error) => {
    assert.equal(error.code, "JAPANPICTURES_STORE_UNREACHABLE");
    return true;
  });
});

test("fetchDetail: 番号未匹配商品时报未找到", async () => {
  const provider = createProvider({
    delayMs: 0,
    storeBaseUrl: "http://127.0.0.1:9", // 仅用于构造存储 URL，fetchImpl 全部接管
    fetchImpl: async (url) => {
      if (String(url).includes("advanced_search_result.php")) return htmlResponse(listingHtml());
      return htmlResponse(productHtml());
    },
  });
  await assert.rejects(provider.fetchDetail("JP-PB2"), /未找到/);
});

test("参数校验: delayMs/timeoutMs/fetchImpl/baseUrl", () => {
  assert.throws(() => createProvider({ delayMs: -1 }), /delayMs/);
  assert.throws(() => createProvider({ timeoutMs: 0 }), /timeoutMs/);
  assert.throws(() => createProvider({ fetchImpl: null }), /fetchImpl/);
  assert.throws(() => createProvider({ baseUrl: "ftp://www.japan-pic.com/" }), /baseUrl/);
  assert.throws(() => createProvider({ storeBaseUrl: "not a url" }), /storeBaseUrl/);
});

test("限速: 同一实例内请求串行，不并发", async () => {
  let active = 0;
  let maxActive = 0;
  const provider = createProvider({
    delayMs: 10,
    fetchImpl: async (url) => {
      const href = String(url);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      if (href.startsWith(STORE_SEARCH)) return htmlResponse(listingHtml());
      if (href.startsWith(STORE_DETAIL)) return htmlResponse(productHtml());
      throw new Error(`unexpected ${href}`);
    },
  });
  const [first, second] = await Promise.all([provider.search("DIGI"), provider.fetchDetail("123")]);
  assert.equal(first.length, 1);
  assert.equal(second.externalId, "123");
  assert.equal(maxActive, 1);
});
