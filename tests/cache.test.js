import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { TtlMap } from "../src/cache.js";
import { codeQueryVariants } from "../src/codes.js";
import { listProviderInfo } from "../src/providers/index.js";

test("TtlMap：兼容 Map、按 TTL 过期、超过容量淘汰最旧条目", async () => {
  assert.equal(new TtlMap() instanceof Map, true);
  const cache = new TtlMap({ ttlMs: 30, maxSize: 2 });
  cache.set("a", 1);
  cache.set("b", 2);
  assert.equal(cache.get("a"), 1);
  assert.equal(cache.has("b"), true);
  cache.set("c", 3);
  assert.equal(cache.has("a"), false, "超出容量应淘汰最旧条目");
  assert.equal(cache.get("b"), 2);
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(cache.has("b"), false, "过期条目应失效");
  assert.equal(cache.get("c"), undefined);
});

test("服务：provider 缓存跨搜索复用，且不同来源命名空间隔离", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-cache-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const gv1 = app.service._providerCache("gvwiki");
    const gv2 = app.service._providerCache("gvwiki");
    const gvdb = app.service._providerCache("gvdb");
    assert.equal(gv1, gv2);
    assert.notEqual(gv1, gvdb);
    gv1.set("detail:abc", { title: "x" });
    assert.deepEqual(gv2.get("detail:abc"), { title: "x" });
    assert.equal(gvdb.get("detail:abc"), undefined);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("查询排序：官方来源优先尝试现行 K 前缀，再尝试旧前缀", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-query-order-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const info = listProviderInfo().find((p) => p.id === "kocompany");
    const ordered = app.service._queriesForProvider("kocompany", codeQueryVariants("PDR30"), info);
    assert.deepEqual(ordered.slice(0, 2), ["KPAN030", "KPAN30"]);
    assert.ok(ordered.indexOf("PDR030") > 1);
    assert.ok(ordered.indexOf("PDR30") > 1);
    const hunkInfo = listProviderInfo().find((p) => p.id === "hunk_channel");
    const hunkOrdered = app.service._queriesForProvider("hunk_channel", codeQueryVariants("KPP-1132"), hunkInfo);
  assert.equal(hunkOrdered[0], "KPP-1132", "HUNK 的 KPP 搜索优先连字符原写法");
  const gvdbInfo = listProviderInfo().find((p) => p.id === "gvdb");
  const gvdbOrdered = app.service._queriesForProvider("gvdb", codeQueryVariants("PDR38"), gvdbInfo);
  assert.deepEqual(gvdbOrdered, codeQueryVariants("PDR38"), "资料库不应把 PDR38 改写成先查 KPAN038");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("服务搜索每个来源只请求 6 条候选，减少详情页预抓", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-search-limit-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    let seenLimit = null;
    const fakeProvider = {
      info: { id: "fake", name: "Fake" },
      search: async (_query, options) => {
        seenLimit = options?.limit;
        return [];
      },
    };
    const result = await app.service._searchProvider(fakeProvider, ["test"], { code: "", title: "test", actors: [] }, 0.2);
    assert.equal(seenLimit, 6);
    assert.deepEqual(result.ranked, []);
    assert.equal(result.error, null);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("GV WiKi 搜索间隔预约：后续搜索自动等待，避免同时穿透每分钟上限", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-gvwiki-throttle-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    app.service.updateSettings({ gvwikiSearchIntervalMs: 3000 });
    await app.service._throttleProviderSearch("gvwiki");
    app.service.providerSearchNextAt.set("gvwiki", Date.now() + 80);
    const started = Date.now();
    await app.service._throttleProviderSearch("gvwiki");
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 70, `应等待预约时间槽，实际 ${elapsed}ms`);
    assert.ok(app.service.providerSearchNextAt.get("gvwiki") >= started + 3000);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
