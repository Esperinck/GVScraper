import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, info, parseDetail, supportsUrl } from "../src/providers/str8boys.js";
import { parseFilename } from "../src/parser.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "str8boys");
const searchHtml = fs.readFileSync(path.join(fixtures, "search-sbm-0688.html"), "utf8");
const detailHtml = fs.readFileSync(path.join(fixtures, "detail-sbm-0688.html"), "utf8");

function htmlResponse(text, url = "https://str8boys2023.com/") {
  return { ok: true, status: 200, url, text: async () => text };
}

test("STR8 BOYS 官方搜索与详情解析", async () => {
  const calls = [];
  const provider = createProvider({
    delayMs: 0,
    fetchImpl: async (url) => {
      calls.push(String(url));
      if (String(url).includes("/Store/list.php?keywords=SBM-0688")) return htmlResponse(searchHtml, String(url));
      if (String(url) === "https://str8boys2023.com/Store/detail.php?did=904") return htmlResponse(detailHtml, String(url));
      return { ok: false, status: 404, url: String(url), text: async () => "" };
    },
  });
  const works = await provider.search("SBM-0688", { limit: 1 });
  assert.equal(works.length, 1);
  assert.equal(works[0].source, "str8boys");
  assert.equal(works[0].code, "SBM-0688");
  assert.equal(works[0].label, "STR8 BOYS");
  assert.equal(works[0].series, "THE FIRST TAKE");
  assert.equal(works[0].releaseDate, "2026-10-18");
  assert.equal(works[0].runtime, 21);
  assert.equal(works[0].sampleImages.length, 16);
  assert.match(works[0].coverUrl, /\/images\/SBM-0688\/0s\.jpg/);
  assert.ok(works[0].tags.includes("手コキ・フェラ"));
  assert.ok(calls.some((url) => url.includes("/Store/list.php?keywords=SBM-0688")));
});

test("STR8 BOYS 官方详情解析与 URL 支持", () => {
  const work = parseDetail(detailHtml, "https://str8boys2023.com/Store/detail.php?did=904");
  assert.equal(work.code, "SBM-0688");
  assert.equal(work.label, "STR8 BOYS");
  assert.equal(work.series, "THE FIRST TAKE");
  assert.equal(work.releaseDate, "2026-10-18");
  assert.equal(work.runtime, 21);
  assert.equal(work.sampleImages.length, 16);
  assert.ok(work.plot.includes("175cm65kg26歳"));
  assert.equal(supportsUrl("https://str8boys2023.com/Store/detail.php?did=904"), true);
  assert.equal(supportsUrl("https://str8boys2023.com/Store/list.php?keywords=SBM-0688"), false);
  assert.equal(supportsUrl("https://str8boys.com/Store/detail.php?did=904"), false);
  assert.equal(info.codePrefixes.includes("SBM"), true);
  assert.equal(parseFilename("SBM-0688_DL.mp4").code, "SBM-0688");
});
