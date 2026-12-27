import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";

const TITLE = "DGS -男子学園スポーツ特待生-";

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

function gvwikiCandidate(coverUrl = "") {
  return {
    externalId: "WwrKevV",
    code: "KG532",
    title: TITLE,
    coverUrl,
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags: [],
    raw: { codes: ["KG532"] },
  };
}

function koCandidate(coverUrl) {
  return {
    externalId: "ko-KG532",
    code: "KG532",
    title: TITLE,
    coverUrl,
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags: [],
    raw: { codes: ["KG532"] },
  };
}

async function scanOne(app, filename) {
  const dataDir = app.paths.dataDir;
  const mediaDir = path.join(path.dirname(dataDir), `media-${Date.now()}-${Math.random().toString(16).slice(2)}`);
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

function setupProviders(app, { kotube = false } = {}) {
  const enabledIds = new Set(["gvwiki", "gvdb", "kocompany"]);
  app.service.updateSettings({
    providers: Object.fromEntries(listProviderInfo().map((provider) => [provider.id, { enabled: enabledIds.has(provider.id) }])),
  });
  const calls = { gvwiki: [], gvdb: [], kocompany: [] };
  const providers = {
    gvwiki: fakeProvider("gvwiki", "GV WiKi", "database", async (query) => {
      calls.gvwiki.push(query);
      return [gvwikiCandidate("")];
    }),
    gvdb: fakeProvider("gvdb", "GVDB", "database", async (query) => {
      calls.gvdb.push(query);
      return [];
    }),
    kocompany: fakeProvider("kocompany", "KO VIDEO", "official", async (query) => {
      calls.kocompany.push(query);
      if (kotube === "no-result-then-cover") {
        return calls.kocompany.length === 1 ? [] : [koCandidate("https://example.com/kg532-cover.jpg")];
      }
      if (kotube === "title-only") {
        return query === TITLE ? [koCandidate("https://example.com/kg532-cover.jpg")] : [];
      }
      if (kotube === "no-cover") return [koCandidate("")];
      return [koCandidate("https://example.com/kg532-cover.jpg")];
    }),
  };
  app.service.createProvider = (id) => providers[id];
  return calls;
}

test("二次刮削：文件名无番号时用 GV WiKi 发现的番号重搜厂商并取得封面", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-secondary-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, `${TITLE}.mp4`);
    const calls = setupProviders(app);
    const detail = await app.service.searchFile(file.id);
    assert.ok(calls.kocompany.length >= 1, "应由 GV WiKi 番号触发厂商二次搜索");
    assert.ok(calls.kocompany.every((query) => query.includes("KG532")));
    assert.ok(detail.candidates.some((candidate) => candidate.source === "kocompany" && candidate.coverUrl));
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.secondaryScrape.triggered, true);
    assert.equal(op.detail.secondaryScrape.filenameCodeWrong, true);
    assert.equal(op.detail.secondaryScrape.reason, "filename_code_wrong");
    assert.ok(op.detail.secondaryScrape.codes.includes("KG532"));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("二次刮削：番号正确但厂商页无结果时，用 GV 番号重试并补出封面", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-secondary-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "KG532.mp4");
    const calls = setupProviders(app, { kotube: "no-result-then-cover" });
    const detail = await app.service.searchFile(file.id);
    assert.equal(calls.kocompany.length, 2, "应在厂商首轮无结果后进行第二次番号搜索");
    assert.equal(detail.work?.coverUrl, "https://example.com/kg532-cover.jpg");
    assert.equal(detail.work?.source, "kocompany");
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.secondaryScrape.manufacturerNoResult, true);
    assert.equal(op.detail.secondaryScrape.reason, "manufacturer_no_result");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("二次刮削：文件名番号正确且厂商已有结果时不做二次搜索", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-secondary-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "KG532.mp4");
    const calls = setupProviders(app, { kotube: "no-cover" });
    const detail = await app.service.searchFile(file.id);
    assert.equal(calls.kocompany.length, 1, "厂商已有结果时不应二次搜索");
    assert.ok(detail.candidates.every((candidate) => !candidate.coverUrl));
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.secondaryScrape, undefined);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("二次刮削：官方番号查不到时用 GV 标题回退", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-secondary-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "KG532.mp4");
    const calls = setupProviders(app, { kotube: "title-only" });
    const detail = await app.service.searchFile(file.id);
    assert.ok(calls.kocompany.some((query) => query === TITLE), "官方番号无结果后应使用 GV 标题重试");
    assert.equal(detail.work?.coverUrl, "https://example.com/kg532-cover.jpg");
    assert.equal(detail.work?.source, "kocompany");
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.secondaryScrape.triggered, true);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("二次刮削：GVDB 的 CAPY/KPP 交叉番号会触发 HUNK 二次搜索", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-secondary-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "CAPY-1005 作品.mp4");
    const enabledIds = new Set(["gvdb", "hunk_channel"]);
    app.service.updateSettings({
      providers: Object.fromEntries(listProviderInfo().map((provider) => [provider.id, { enabled: enabledIds.has(provider.id) }])),
    });
    const hunkCalls = [];
    const gvdb = fakeProvider("gvdb", "GVDB", "database", async () => [
      {
        externalId: "gvdb:CAPY-1005",
        code: "CAPY-1005",
        title: "作品",
        coverUrl: "",
        fanartUrl: "",
        sampleImages: [],
        actors: [],
        tags: [],
        raw: { codes: ["CAPY-1005", "KPP-1006"] },
      },
    ]);
    const hunk = fakeProvider("hunk_channel", "HUNK CHANNEL", "official", async (query) => {
      hunkCalls.push(query);
      return [
        {
          externalId: "KPP-1006",
          code: "KPP-1006",
          title: "作品",
          coverUrl: "https://www.hunk-ch.com/cover.jpg",
          fanartUrl: "",
          sampleImages: [],
          actors: [],
          tags: [],
          raw: { code: "KPP-1006" },
        },
      ];
    });
    app.service.createProvider = (id) => (id === "gvdb" ? gvdb : id === "hunk_channel" ? hunk : undefined);
    const detail = await app.service.searchFile(file.id);
    assert.ok(hunkCalls.length >= 1, "交叉番号 KPP-1006 应触发 HUNK 官方二次搜索");
    assert.ok(hunkCalls.some((query) => query.replace(/[^A-Z0-9]/g, "") === "KPP1006"));
    assert.equal(detail.work?.coverUrl, "https://www.hunk-ch.com/cover.jpg");
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.secondaryScrape.triggered, true);
    assert.equal(op.detail.secondaryScrape.reason, "cross_code");
    assert.equal(op.detail.secondaryScrape.crossCode, true);
    assert.ok(op.detail.secondaryScrape.codes.includes("KPP-1006"));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
