import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, extractSearchCards, parseDetail, supportsUrl } from "../src/providers/koshop.js";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/koshop/", import.meta.url));
const SEARCH_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "search.html"), "utf8");
const DETAIL_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "detail.html"), "utf8");

test("KO-SHOP：word 搜索、product_id 详情与商品字段解析", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes("/products/detail.php")) {
      return new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (String(url).includes("/products/list.php")) {
      return new Response(SEARCH_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    throw new Error(`unexpected url: ${url}`);
  };
  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  assert.equal(supportsUrl("https://www.ko-shop.com/products/detail.php?product_id=43017"), true);
  assert.equal(supportsUrl("https://www.ko-shop.com/products/list.php?word=KG532"), false);

  const cards = extractSearchCards(SEARCH_HTML);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, "43017");
  assert.equal(cards[0].title, "DGS -男子学園スポーツ特待生-");

  const works = await provider.search("KG532", { limit: 1 });
  assert.equal(works.length, 1);
  const work = works[0];
  assert.equal(work.source, "ko_shop");
  assert.equal(work.code, "KG532");
  assert.equal(work.title, "DGS -男子学園スポーツ特待生-");
  assert.equal(work.releaseDate, "2027-01-08");
  assert.equal(work.runtime, 180);
  assert.equal(work.studio, "KOカンパニー");
  assert.equal(work.series, "KO");
  assert.match(work.plot, /全5パート180分収録/);
  assert.match(work.coverUrl, /\/upload\/save_image\/1\/KG532\.jpg/);
  assert.equal(work.sampleImages.length, 10);
  assert.ok(work.tags.includes("さわやか・カッコイイ系"));
  assert.ok(work.tags.includes("体育会系"));
  assert.ok(work.tags.includes("アナルセックス"));
  assert.ok(calls.some((url) => url.includes("list.php?word=KG532")));
});

test("KO-SHOP：详情解析不依赖搜索页，支持 URL 引用", async () => {
  const detail = parseDetail(DETAIL_HTML, "https://www.ko-shop.com/products/detail.php?product_id=43017");
  assert.equal(detail.code, "KG532");
  assert.equal(detail.raw.productId, "43017");
  assert.equal(detail.raw.productCode, "KG532");

  const fetchImpl = async () => new Response(DETAIL_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
  const provider = createProvider({ fetchImpl, delayMs: 0, timeoutMs: 5000 });
  const work = await provider.fetchDetail("https://www.ko-shop.com/products/detail.php?product_id=43017");
  assert.equal(work.code, "KG532");
});
