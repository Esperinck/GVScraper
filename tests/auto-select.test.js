import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { chooseDefaultCandidate } from "../src/match.js";
import { listProviderInfo } from "../src/providers/index.js";

const BASE_TITLE =
  "大好評原宿ジャニ系ゆーやが男のフェラテクに堕ちてアナルまで。。美青年ミルクをどっぴゅん!!";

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

function candidate(sourceId, code, title, coverUrl = "") {
  return {
    externalId: `${sourceId}:${code}`,
    code,
    title,
    coverUrl,
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags: [],
    raw: { code },
  };
}

async function scanOne(app, filename) {
  const mediaDir = path.join(path.dirname(app.paths.dataDir), `media-${Date.now()}-${Math.random().toString(16).slice(2)}`);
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

function setupProviders(app, hunkWorks, gvdbWorks) {
  const enabledIds = new Set(["hunk_channel", "gvdb"]);
  app.service.updateSettings({
    providers: Object.fromEntries(listProviderInfo().map((provider) => [provider.id, { enabled: enabledIds.has(provider.id) }])),
  });
  const providers = {
    hunk_channel: fakeProvider("hunk_channel", "HUNK CHANNEL", "official", async () => hunkWorks),
    gvdb: fakeProvider("gvdb", "GVDB", "database", async () => gvdbWorks),
  };
  app.service.createProvider = (id) => providers[id];
}

test("多来源默认选择：标题相似时优先有封面的候选", () => {
  const choice = chooseDefaultCandidate(
    [
      { source: "gvdb", code: "CAPY-113", title: BASE_TITLE, score: 0.98, coverUrl: "" },
      {
        source: "hunk_channel",
        code: "KPP-0113",
        title: `【カピバラワークス：Full HD】${BASE_TITLE}`,
        score: 0.93,
        coverUrl: "https://www.hunk-ch.com/cover.jpg",
      },
      { source: "gvwiki", code: "CAPY-113", title: BASE_TITLE, score: 0.96, coverUrl: "" },
    ],
    { minAutoScore: 0.9 },
  );
  assert.equal(choice.autoSelect, true);
  assert.equal(choice.reason, "cover_preferred");
  assert.equal(choice.candidate.source, "hunk_channel");
  assert.ok(choice.titleSimilarity >= 0.6);
});

test("多来源默认选择：置信度相似且 GV Wi Ki 有封面时优先 GV Wi Ki", () => {
  const choice = chooseDefaultCandidate(
    [
      { source: "gvdb", code: "CAPY-113", title: BASE_TITLE, score: 0.98, coverUrl: "" },
      {
        source: "hunk_channel",
        code: "KPP-0113",
        title: BASE_TITLE,
        score: 0.97,
        coverUrl: "https://www.hunk-ch.com/cover.jpg",
      },
      {
        source: "gvwiki",
        code: "CAPY-113",
        title: BASE_TITLE,
        score: 0.95,
        coverUrl: "https://www.gvwiki.com/media/cover.jpg",
      },
    ],
    { minAutoScore: 0.9 },
  );
  assert.equal(choice.candidate.source, "gvwiki");
  assert.equal(choice.autoSelect, true);
  assert.equal(choice.reason, "gvwiki_preferred");
});

test("多来源默认选择：都没有封面时也优先 GV Wi Ki", () => {
  const choice = chooseDefaultCandidate(
    [
      { source: "gvdb", code: "CAPY-113", title: BASE_TITLE, score: 0.98, coverUrl: "" },
      { source: "hunk_channel", code: "KPP-0113", title: BASE_TITLE, score: 0.96, coverUrl: "" },
      { source: "gvwiki", code: "CAPY-113", title: BASE_TITLE, score: 0.93, coverUrl: "" },
    ],
    { minAutoScore: 0.9 },
  );
  assert.equal(choice.candidate.source, "gvwiki");
  assert.equal(choice.autoSelect, true);
  assert.equal(choice.reason, "gvwiki_preferred");
});

test("多来源默认选择：标题差异过大时不自动选择，等待手动确认", () => {
  const choice = chooseDefaultCandidate(
    [
      { source: "hunk_channel", code: "KPP-0113", title: "全く別の作品タイトル", score: 0.95, coverUrl: "" },
      { source: "gvdb", code: "KPP-0113", title: "まったく関係のない別作品です", score: 0.94, coverUrl: "" },
    ],
    { minAutoScore: 0.9 },
  );
  assert.equal(choice.autoSelect, false);
  assert.equal(choice.reason, "title_divergence");
  assert.ok(choice.titleSimilarity < 0.6);
});

test("搜索：多源标题相似但最高分无封面时，自动选择有封面的来源", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-autoselect-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, `KPP-0113 ${BASE_TITLE}.mp4`);
    setupProviders(
      app,
      [candidate("hunk_channel", "KPP-0113", `【カピバラワークス：Full HD】${BASE_TITLE}`, "https://www.hunk-ch.com/cover.jpg")],
      [candidate("gvdb", "KPP-0113", BASE_TITLE)],
    );
    const detail = await app.service.searchFile(file.id);
    assert.equal(detail.file.status, "ready");
    assert.equal(detail.work.source, "hunk_channel");
    assert.equal(detail.work.coverUrl, "https://www.hunk-ch.com/cover.jpg");
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.autoSelected, true);
    assert.equal(op.detail.autoDecision.reason, "cover_preferred");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("搜索：多源标题差异过大时不自动选中，文件停在待确认", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-autoselect-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanOne(app, "KPP-0113.mp4");
    setupProviders(
      app,
      [candidate("hunk_channel", "KPP-0113", "全く別の作品タイトル")],
      [candidate("gvdb", "KPP-0113", "まったく関係のない別作品です")],
    );
    const detail = await app.service.searchFile(file.id);
    assert.equal(detail.file.status, "candidates");
    assert.equal(detail.work, null);
    const op = app.service.store.listOperations(20).find((item) => item.type === "search" && item.fileId === file.id);
    assert.equal(op.detail.autoSelected, false);
    assert.equal(op.detail.autoDecision.reason, "title_divergence");
    assert.ok(op.detail.autoDecision.titleSimilarity < 0.6);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
