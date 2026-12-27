import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createProvider,
  extractSearchCards,
  parseDetail,
  supportsUrl,
} from "../src/providers/boystudio.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "boystudio");
const searchHtml = fs.readFileSync(path.join(fixtures, "search-kizaki.html"), "utf8");
const detailBoy = fs.readFileSync(path.join(fixtures, "detail-boy-709.html"), "utf8");
const detailHoney = fs.readFileSync(path.join(fixtures, "detail-honey-238.html"), "utf8");

function htmlResponse(text, url = "https://boy-studio.com/") {
  return { ok: true, status: 200, url, text: async () => text };
}

test("BOY STUDIO 搜索卡片解析", () => {
  const cards = extractSearchCards(searchHtml, "https://boy-studio.com/");
  const card = cards.find((item) => item.id === "5458");
  assert.ok(card);
  assert.equal(card.title, "木崎凪のオイルプレイが えちえちすぎる！");
  assert.equal(card.url, "https://boy-studio.com/videos/5458/");
  assert.ok(card.coverUrl.includes("cdn.boy-studio.tokyo"));
  assert.equal(supportsUrl("https://boy-studio.com/videos/5458/"), true);
  assert.equal(supportsUrl("https://boy-studio.com/videos/?q=BOY"), false);
  assert.equal(supportsUrl("https://evil.example/videos/5458/"), false);
});

test("BOY STUDIO 详情解析：BOY 品番与 Honey Go Round 复合品番", () => {
  const boy = parseDetail(detailBoy, "https://boy-studio.com/videos/5458/");
  assert.equal(boy.code, "BOY-709");
  assert.equal(boy.title, "木崎凪のオイルプレイが えちえちすぎる！");
  assert.equal(boy.label, "BOY");
  assert.equal(boy.studio, "BOY");
  assert.equal(boy.releaseDate, "2026-12-25");
  assert.equal(boy.runtime, 65);
  assert.deepEqual(boy.actors.map((actor) => actor.name), ["木崎凪"]);
  assert.ok(boy.coverUrl.includes("thumb_995cbabc3b0e48dd8857d418610327b1.webp"));
  assert.ok(boy.tags.includes("潮吹き"));

  const honey = parseDetail(detailHoney, "https://boy-studio.com/videos/5462/");
  assert.equal(honey.code, "Honey Go Round-238");
  assert.equal(honey.label, "Honey Go Round");
  assert.equal(honey.series, "SEXPOT JAPAN");
  assert.equal(honey.releaseDate, "2026-12-26");
  assert.equal(honey.runtime, 29);
  assert.equal(honey.actors.length, 0);
  assert.equal(honey.sampleImages.length, 10);
  assert.ok(honey.plot.includes("色白美形ノンケコンカフェBOY"));
});

test("BOY STUDIO 搜索与 URL 详情读取", async () => {
  const calls = [];
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      calls.push(String(url));
      if (String(url).includes("/videos/?q=")) return htmlResponse(searchHtml, String(url));
      if (String(url) === "https://boy-studio.com/videos/5458/") return htmlResponse(detailBoy, String(url));
      return { ok: false, status: 404, url: String(url), text: async () => "" };
    },
  });
  const results = await provider.search("木崎凪", { limit: 1 });
  assert.equal(results.length, 1);
  assert.equal(results[0].code, "BOY-709");
  const detail = await provider.fetchDetail("https://boy-studio.com/videos/5458/");
  assert.equal(detail.code, "BOY-709");
  assert.ok(calls.some((url) => url.includes("q=%E6%9C%A8%E5%B4%8E%E5%87%AA")));
});

test("BOY STUDIO 标题带标点时回退到去标点关键词", async () => {
  const queries = [];
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      const target = String(url);
      if (target.includes("/videos/?q=")) {
        const q = new URL(target).searchParams.get("q") || "";
        queries.push(q);
        return htmlResponse(q === "木崎凪のオイルプレイが えちえちすぎる" ? searchHtml : "<html></html>", target);
      }
      if (target === "https://boy-studio.com/videos/5458/") return htmlResponse(detailBoy, target);
      return { ok: false, status: 404, url: target, text: async () => "" };
    },
  });
  const results = await provider.search("木崎凪のオイルプレイが えちえちすぎる!", { limit: 1 });
  assert.equal(results[0].code, "BOY-709");
  assert.deepEqual(queries, ["木崎凪のオイルプレイが えちえちすぎる!", "木崎凪のオイルプレイが えちえちすぎる"]);
});
