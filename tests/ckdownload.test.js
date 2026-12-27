import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, extractSearchCards, parseDetail, supportsUrl } from "../src/providers/ckdownload.js";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/ckdownload/", import.meta.url));
const SEARCH_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "search_013.html"), "utf8");
const DETAIL_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "detail_013.html"), "utf8");

test("CK DOWNLOAD：标题搜索、详情字段与 BACK SNIPER 013", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes("/product/detail/")) {
      return new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    return new Response(SEARCH_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
  };
  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  assert.equal(supportsUrl("https://www.ck-download.com/product/detail/20073"), true);
  assert.equal(supportsUrl("https://www.ck-download.com/product/result?kw=BACK"), false);

  const cards = extractSearchCards(SEARCH_HTML);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, "20073");
  assert.equal(cards[0].title, "BACK SNIPER 013");

  const works = await provider.search("BACK SNIPER 013", { limit: 1 });
  assert.equal(works.length, 1);
  const work = works[0];
  assert.equal(work.source, "ck_download");
  assert.equal(work.code, "WEBS013-HD");
  assert.equal(work.title, "BACK SNIPER 013");
  assert.equal(work.releaseDate, "2020-08-06");
  assert.equal(work.runtime, 128);
  assert.equal(work.studio, "COAT WEST");
  assert.equal(work.label, "BACK SNIPER");
  assert.match(work.plot, /BACK SNIPERシリーズ最新作/);
  assert.deepEqual(work.actors.map((actor) => actor.name), ["阿須加", "星(SEI)", "修矢"]);
  assert.ok(work.tags.includes("フェラチオ"));
  assert.ok(work.tags.includes("体育会"));
  assert.ok(calls.some((url) => url.includes("only_nm=1") && url.includes("kw=BACK+SNIPER+013")));
});

test("CK DOWNLOAD：详情解析与 URL 引用", async () => {
  const detail = parseDetail(DETAIL_HTML, "https://www.ck-download.com/product/detail/20073");
  assert.equal(detail.code, "WEBS013-HD");
  assert.equal(detail.raw.productId, "20073");
  const fetchImpl = async () => new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  const work = await provider.fetchDetail("https://www.ck-download.com/product/detail/20073");
  assert.equal(work.title, "BACK SNIPER 013");
});
