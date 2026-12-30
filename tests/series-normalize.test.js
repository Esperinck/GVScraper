import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { planSeriesTitle } from "../src/parser.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("planSeriesTitle：不同来源的系列写法统一成「系列名 卷号」", () => {
  const cases = [
    ["美尻犯 XXIV", "美尻犯", "美尻犯 24"],
    ["美尻犯XXIII", "美尻犯", "美尻犯 23"],
    ["美尻犯X", "美尻犯", "美尻犯 10"],
    ["生撮り8", "生撮り", "生撮り 8"],
    ["【Secret Film】 生撮り 8 -欲情少年密撮-", "生撮り", "生撮り 8"],
    ["CLIMAX VIII", "CLIMAX", "CLIMAX 8"],
    ["BACK SNIPER 011", "BACK SNIPER", "BACK SNIPER 11"],
    ["ぶらりちん道中四 アイドル温泉", "ぶらりちん道中", "ぶらりちん道中 4"],
    ["スペルマバイオレンス -第十二章- 種馬VS最強種壷", "スペルマバイオレンス", "スペルマバイオレンス 12"],
    ["猥褻カメラ011", "猥褻カメラ", "猥褻カメラ 11"],
  ];
  for (const [title, series, expected] of cases) {
    const plan = planSeriesTitle(title, series);
    assert.ok(plan, `${title} 应识别为系列卷号`);
    assert.equal(plan.title, expected, title);
  }

  // 已经统一过、没有卷号、或不是「系列 + 卷号」结构时不动
  assert.equal(planSeriesTitle("生撮り 8", "生撮り"), null);
  assert.equal(planSeriesTitle("美尻犯 24", "美尻犯"), null);
  assert.equal(planSeriesTitle("美尻犯", "美尻犯"), null);
  assert.equal(planSeriesTitle("裏美尻犯", "美尻犯"), null);
  assert.equal(planSeriesTitle("Hello! 玖生 2nd Season 中出し解禁", "Hello!"), null);
  assert.equal(planSeriesTitle("完全収録コンプリートMAX", ""), null);

  // 没有 series 字段时用 inferSeriesName 推断；推断出的系列名要在库里出现过（inferredCounts）
  const inferredCounts = new Map([["美尻犯", 2]]);
  assert.equal(
    planSeriesTitle("【Secret Film】 美尻犯IX -淫肛密戯-", ""),
    null,
    "没有任何共享证据时不靠推断改标题",
  );
  const inferred = planSeriesTitle("【Secret Film】 美尻犯IX -淫肛密戯-", "", { inferredCounts });
  assert.ok(inferred);
  assert.equal(inferred.title, "美尻犯 9");
  assert.equal(inferred.inferred, true);
});

test("作品库「统一系列命名」：只改能确认系列卷号的作品，dryRun 不写库", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-series-normalize-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const add = (work) => app.service.store.upsertWork({ source: "test", ...work }, "测试来源");
    const ids = {
      a: add({ externalId: "a", code: "KSF211", title: "美尻犯 XXIV", series: "美尻犯" }),
      b: add({ externalId: "b", code: "KSF203", title: "美尻犯XXIII", series: "美尻犯" }),
      c: add({ externalId: "c", code: "KSF101", title: "【Secret Film】 生撮り 8 -欲情少年密撮-", series: "" }),
      d: add({ externalId: "d", code: "KSF111", title: "生撮り 8", series: "" }),
      e: add({ externalId: "e", code: "KBEA328", title: "CLIMAX VIII", series: "CLIMAX" }),
      f: add({ externalId: "f", code: "KSF999", title: "美尻犯", series: "美尻犯" }),
      g: add({ externalId: "g", code: "ZZZ001", title: "Hello! 玖生 2nd Season 中出し解禁", series: "Hello!" }),
    };
    const titles = () =>
      Object.fromEntries(app.service.store.db.prepare("SELECT id, title FROM works").all().map((row) => [row.id, row.title]));

    const preview = app.service.normalizeSeriesTitles({ dryRun: true });
    assert.equal(preview.dryRun, true);
    assert.equal(preview.changed, 4, "a/b/c/e 应识别；d 已是标准写法，f（没卷号）与 g（玖生不是第 9 卷）不动");
    assert.equal(titles()[ids.a], "美尻犯 XXIV", "dryRun 不写库");

    const applied = app.service.normalizeSeriesTitles();
    assert.equal(applied.changed, 4);
    const after = titles();
    assert.equal(after[ids.a], "美尻犯 24");
    assert.equal(after[ids.b], "美尻犯 23");
    assert.equal(after[ids.c], "生撮り 8");
    assert.equal(after[ids.d], "生撮り 8");
    assert.equal(after[ids.e], "CLIMAX 8");
    assert.equal(after[ids.f], "美尻犯");
    assert.equal(after[ids.g], "Hello! 玖生 2nd Season 中出し解禁");

    // 再跑一次没有可改的
    assert.equal(app.service.normalizeSeriesTitles().changed, 0);
    const op = app.service.store.db
      .prepare("SELECT type, message FROM operations WHERE type = 'series-normalize' ORDER BY id DESC LIMIT 1")
      .get();
    assert.ok(op && /统一系列命名/.test(op.message));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("HTTP API：POST /api/works/normalize-series 支持 dryRun 预览与确认写入", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-series-api-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  const server = http.createServer(app.handler);
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    app.service.store.upsertWork(
      { source: "test", externalId: "x", code: "KSF211", title: "美尻犯 XXIV", series: "美尻犯" },
      "测试来源",
    );
    const post = async (body) => {
      const response = await fetch(`${base}/api/works/normalize-series`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: response.status, data: await response.json() };
    };
    const preview = await post({ dryRun: true });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.dryRun, true);
    assert.equal(preview.data.changed, 1);
    assert.equal(preview.data.items[0].before, "美尻犯 XXIV");
    assert.equal(preview.data.items[0].after, "美尻犯 24");

    const applied = await post({});
    assert.equal(applied.status, 200);
    assert.equal(applied.data.changed, 1);
    const row = app.service.store.db.prepare("SELECT title FROM works WHERE external_id = 'x'").get();
    assert.equal(row.title, "美尻犯 24");
  } finally {
    server.close();
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("界面：作品库工具栏提供独立的「统一系列命名」按钮", () => {
  const appJs = fs.readFileSync(path.join(ROOT, "src", "web", "app.js"), "utf8");
  assert.match(appJs, /action: "normalize-series-titles"/);
  assert.match(appJs, /label: state\.seriesNormalizeSubmitting \? "正在读取…" : "统一系列命名"/);
  assert.match(appJs, /async function normalizeSeriesTitles\(\)/);
  assert.match(appJs, /\/api\/works\/normalize-series/);
  assert.match(appJs, /kind: "normalize-series-titles"/);
  const serverJs = fs.readFileSync(path.join(ROOT, "src", "app.js"), "utf8");
  assert.match(serverJs, /pathname === "\/api\/works\/normalize-series"/);
});
