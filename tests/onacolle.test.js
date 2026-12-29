import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createProvider, extractSearchCards, parseDetail, supportsUrl } from "../src/providers/onacolle.js";
import { listProviderInfo } from "../src/providers/index.js";
import { selectRoutedProviderIds } from "../src/providers/routing.js";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/onacolle/", import.meta.url));
const SEARCH_HTML = fs.readFileSync(`${FIXTURE_DIR}search.html`, "utf8");
const DETAIL_HTML = fs.readFileSync(`${FIXTURE_DIR}detail.html`, "utf8");

test("ONA COLLE：标题搜索、年龄 cookie 复用与详情解析", async () => {
  const calls = [];
  const ageResponse = new Response(null, {
    status: 302,
    headers: [
      ["set-cookie", "age_check=test-age; Path=/; HttpOnly"],
      ["set-cookie", "media_addiction_session=test-session; Path=/; HttpOnly"],
    ],
  });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {} });
    if (String(url).includes("/age/verify")) return ageResponse;
    if (String(url).includes("/search?")) {
      return new Response(SEARCH_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (String(url).includes("/video/654")) {
      return new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    throw new Error(`unexpected url: ${url}`);
  };
  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  assert.equal(supportsUrl("https://ona-colle.net/video/654"), true);
  assert.equal(supportsUrl("https://ona-colle.net/search?keyword=x"), false);

  const cards = extractSearchCards(SEARCH_HTML);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].id, "654");
  assert.equal(cards[0].coverUrl, "https://ona-colle.net/api/photo/fVCg7nfKO9kU/480/480");
  assert.equal(cards[0].releaseDate, "2026-12-25");

  const works = await provider.search("Premium", { limit: 2 });
  assert.equal(works.length, 2);
  assert.equal(works[0].source, "onacolle");
  assert.equal(works[0].externalId, "OC-392");
  assert.equal(works[0].code, "OC-392");
  assert.equal(works[0].runtime, 23);
  assert.equal(works[0].releaseDate, "2026-12-25");
  assert.equal(works[0].coverUrl, "https://ona-colle.net/api/photo/fVCg7nfKO9kU/480/480");
  assert.deepEqual(works[0].actors, [{ name: "secret" }]);
  assert.deepEqual(works[0].tags, ["ノンケ", "オナニー"]);
  assert.match(works[0].plot, /サンプル動画の説明/);

  const ageCalls = calls.filter((call) => call.url.includes("/age/verify"));
  const siteCalls = calls.filter((call) => !call.url.includes("/age/verify"));
  assert.equal(ageCalls.length, 1, "年龄 cookie 应在实例内复用");
  assert.ok(siteCalls.every((call) => String(call.headers.Cookie || "").includes("age_check=test-age")));
  assert.ok(siteCalls.every((call) => String(call.headers.Cookie || "").includes("media_addiction_session=test-session")));

  const detail = await provider.fetchDetail("https://ona-colle.net/video/654");
  assert.equal(detail.externalId, "OC-392");
  assert.equal(calls.filter((call) => call.url.includes("/age/verify")).length, 1);
});

test("ONA COLLE 详情解析：官方商品链接、商品说明与缺少官链时的回退", () => {
  const detail = parseDetail(DETAIL_HTML, "https://ona-colle.net/video/654");
  assert.equal(detail.code, "OC-392");
  assert.equal(detail.title, "『Premiumシリーズ』極秘マッチョモデルSHOW TIME！シャワーショーやオイルショー！TOP SECRET Cumshot披露！");
  assert.equal(detail.raw.detailId, "654");
  assert.equal(detail.raw.officialUrl, "https://www.mediaaddiction-escort.com/oc-392");

  const noCode = parseDetail(DETAIL_HTML.replace("mediaaddiction-escort.com/oc-392", "example.com/unknown"), "https://ona-colle.net/video/652");
  assert.equal(noCode.code, "");
  assert.equal(noCode.externalId, "onacolle:652");
  assert.equal(
    parseDetail(`<span>2026/10/31</span>${DETAIL_HTML}`, "https://ona-colle.net/video/654").releaseDate,
    "2026-12-25",
    "正文公开日应优先于相关推荐卡片的日期",
  );
});

test("ONA COLLE：标题关键词可路由；番号检索同样遍历全部来源", () => {
  const providers = listProviderInfo();
  const settings = {
    providers: Object.fromEntries(providers.map((provider) => [provider.id, { enabled: true }])),
  };
  const byTitle = selectRoutedProviderIds({
    providers,
    settings,
    parsed: { code: "", title: "ONA COLLE 新作" },
  });
  assert.ok(byTitle.includes("onacolle"));
  const byCode = selectRoutedProviderIds({
    providers,
    settings,
    parsed: { code: "OC-392", title: "" },
  });
  assert.ok(byCode.includes("onacolle"));
  assert.equal(providers.find((provider) => provider.id === "onacolle").group, "japan");
});
