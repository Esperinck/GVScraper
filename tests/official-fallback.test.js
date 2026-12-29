import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";

function work(code, title) {
  return {
    externalId: `fake-${code}`,
    code,
    title,
    coverUrl: "",
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags: [],
    raw: { codes: [code] },
  };
}

function fakeProvider(id, name, kind, search) {
  return {
    info: { id, name, kind, hosts: [], codePrefixes: [], titleKeywords: [] },
    supportsUrl: () => false,
    search,
    fetchDetail: async () => {
      throw new Error("not used");
    },
  };
}

async function scanOne(app, filename) {
  const mediaDir = path.join(path.dirname(app.paths.dataDir), "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, filename), "demo");
  const root = await app.service.addRoot(mediaDir);
  const job = app.service.startScan(root.id);
  for (;;) {
    const current = app.service.getJob(job.id);
    if (["done", "failed"].includes(current.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return app.service.listFiles({}).files[0];
}

test("未登记番号前缀：首轮即遍历全部已启用来源并命中官网", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-official-fallback-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "【Mix】Ist-001.mp4");
    app.service.updateSettings({
      providers: Object.fromEntries(
        listProviderInfo().map((p) => [p.id, { enabled: ["gvdb", "mensrush", "hunk_channel"].includes(p.id) }]),
      ),
    });
    const queries = { gvdb: [], hunk_channel: [], mensrush: [] };
    const providers = {
      gvdb: fakeProvider("gvdb", "GVDB", "database", async (query) => {
        queries.gvdb.push(query);
        return [];
      }),
      hunk_channel: fakeProvider("hunk_channel", "HUNK CHANNEL", "official", async (query) => {
        queries.hunk_channel.push(query);
        return [];
      }),
      mensrush: fakeProvider("mensrush", "Men's Rush.tv", "official", async (query) => {
        queries.mensrush.push(query);
        if (!/IST-?001/i.test(query)) return [];
        return [work("IST-001", "人気AV男優上原千明登場！美顔面美ボディ！これぞプロオナニスト！！")];
      }),
    };
    app.service.createProvider = (id) => providers[id];
    const detail = await app.service.searchFile(file.id);
    assert.equal(detail.candidates.length, 1);
    assert.equal(detail.candidates[0].source, "mensrush");
    assert.equal(detail.candidates[0].code, "IST-001");
    assert.ok(detail.candidates[0].score >= 0.9);
    assert.ok(queries.mensrush.length > 0, "官网应收到番号查询（首轮即遍历全部来源）");
    assert.ok(queries.hunk_channel.length > 0, "未登记前缀的官网同样在首轮被查询");
    const operations = app.service.store.db
      .prepare("SELECT detail_json FROM operations WHERE type = 'search' AND file_id = ? ORDER BY id DESC LIMIT 1")
      .get(file.id);
    const opDetail = JSON.parse(operations.detail_json || "{}");
    assert.equal(opDetail.officialFallback, undefined, "番号检索已覆盖全部来源，不再有单独的官网回退阶段");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("文件名里的 Climax 分部序号不会被当成番号", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-climax-part-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "【Mix】Climax6 Kbea294.mp4");
    app.service.updateSettings({
      providers: Object.fromEntries(listProviderInfo().map((p) => [p.id, { enabled: p.id === "kocompany" }])),
    });
    app.service.createProvider = () =>
      fakeProvider("kocompany", "KO VIDEO", "official", async (query) =>
        /KBEA-?294/i.test(query) ? [work("KBEA294", "CLIMAX VI")] : [],
      );
    const detail = await app.service.searchFile(file.id, { query: "KBEA294" });
    assert.equal(detail.candidates.length, 1);
    assert.equal(detail.candidates[0].code, "KBEA294");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
