import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, parseWorkPage, supportsUrl } from "../src/providers/inmu.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "inmu");
const searchJson = fs.readFileSync(path.join(fixtures, "search.json"), "utf8");
const pageJson = fs.readFileSync(path.join(fixtures, "page.json"), "utf8");

function jsonResponse(text, url = "https://wiki.yjsnpi.nu/") {
  return { ok: true, status: 200, url, text: async () => text };
}

test("淫夢Wiki 作品模板解析：厂牌/系列/发售日/时长/出演者/图片", () => {
  const data = JSON.parse(pageJson).parse;
  const work = parseWorkPage(data.wikitext["*"], {
    title: data.title,
    pageId: data.pageid,
    pageHref: "https://wiki.yjsnpi.nu/wiki/MEGA_PANIC_VOL.08_MEN'S%E3%82%A2%E3%83%8A%E3%83%ABFUCK",
  });
  assert.ok(work);
  assert.equal(work.studio, "COAT");
  assert.equal(work.label, "COAT");
  assert.equal(work.series, "MEGA PANIC VOL.08");
  assert.equal(work.releaseDate, "2001-06-15");
  assert.equal(work.runtime, 90);
  assert.deepEqual(work.actors.map((actor) => actor.name), ["あつし君", "翔", "コウ", "バットマン"]);
  assert.ok(work.coverUrl.includes("MGP8.jpg"));
  assert.ok(work.title.includes("MEGA PANIC"));
  assert.equal(work.externalId, "inmu:15057");
  assert.equal(supportsUrl("https://wiki.yjsnpi.nu/wiki/MEGA_PANIC_VOL.08_MEN%27S%E3%82%A2%E3%83%8A%E3%83%ABFUCK"), true);
  assert.equal(supportsUrl("https://evil.example/wiki/test"), false);
});

test("淫夢Wiki 模板商品番号与登场人物解析", () => {
  const wikitext = [
    "{{本編",
    "|レーベル = COAT",
    "|シリーズ = TEST SERIES",
    "|作品名 = テスト作品",
    "|商品番号 = HNK-190",
    "|発売日 = 2020年1月2日",
    "|収録時間 = 95分",
    "|画像 = test.jpg",
    "}}",
    "=== 登場人物 ===",
    "* [[甲]]",
    "* [[乙|乙さん]]",
    "",
  ].join("\n");
  const work = parseWorkPage(wikitext, { title: "TEST SERIES テスト作品", pageId: 1 });
  assert.equal(work.code, "HNK-190");
  assert.equal(work.releaseDate, "2020-01-02");
  assert.equal(work.runtime, 95);
  assert.deepEqual(work.actors.map((actor) => actor.name), ["甲", "乙さん"]);
});

test("淫夢Wiki 搜索与详情读取", async () => {
  const calls = [];
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      calls.push(String(url));
      if (String(url).includes("/w/rest.php/v1/search/page")) return jsonResponse(searchJson, String(url));
      if (String(url).includes("/w/api.php?action=parse")) return jsonResponse(pageJson, String(url));
      return { ok: false, status: 404, url: String(url), text: async () => "" };
    },
  });
  const works = await provider.search("MEN'SアナルFUCK", { limit: 1 });
  assert.equal(works.length, 1);
  assert.equal(works[0].studio, "COAT");
  assert.ok(calls.some((url) => url.includes("/w/rest.php/v1/search/page")));
  const detail = await provider.fetchDetail("https://wiki.yjsnpi.nu/wiki/MEGA_PANIC_VOL.08_MEN%27S%E3%82%A2%E3%83%8A%E3%83%ABFUCK");
  assert.equal(detail.code, "");
  assert.deepEqual(detail.actors.map((actor) => actor.name), ["あつし君", "翔", "コウ", "バットマン"]);
});
