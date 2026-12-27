import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { enrichCandidate, isSameWork } from "../src/merge.js";

const baseOfficial = {
  source: "games_video", sourceName: "GAMES VIDEO", externalId: "HNK-190", code: "HNK-190",
  title: "MOTONARI〜第四集〜", actors: [], plot: "", tags: [], sampleImages: [],
  releaseDate: "2026-10-16", runtime: 235, studio: "HUNK VIDEO", label: "HUNK VIDEO",
  coverUrl: "https://www.games-video.co.jp/a.jpg", raw: { code: "HNK-190" },
};
const gvwikiPeer = {
  source: "gvwiki", sourceName: "GV WiKi", externalId: "abc", code: "HNK-190", title: "MOTONARI〜第四集〜",
  actors: [{ name: "雄斗" }, { name: "かわだ" }], plot: "完整的剧情简介".repeat(5), tags: ["筋肉", "体育会"],
  sampleImages: ["https://www.gvwiki.com/1.webp", "https://www.gvwiki.com/2.webp"], raw: { codes: ["HNK-190"] },
};
const gvdbPeer = {
  source: "gvdb", sourceName: "GVDB", externalId: "gvdb:HNK-190", code: "HNK-190", title: "MOTONARI〜第四集〜",
  actors: [{ name: "雄斗 Yuto" }, { name: "かわだ Kawada" }, { name: "本郷 Hongo" }],
  tags: ["HUNK VIDEO", "体育会"], raw: { codes: ["HNK-190"], releaseMonth: "2026-10" },
};

test("isSameWork 只按编号键判断，同标题不同番号不合并", () => {
  assert.equal(isSameWork(baseOfficial, gvwikiPeer), true);
  assert.equal(isSameWork({ ...baseOfficial, externalId: "X", code: "OTHER-1" }, { ...gvwikiPeer, code: "OTHER-2" }), false);
  assert.equal(
    isSameWork({ code: "PDR-019", raw: { codes: ["PDR-019", "KPAN019"] } }, { code: "KPAN019", raw: { codes: ["KPAN019", "PDR-019"] } }),
    true,
  );
  assert.equal(isSameWork({ code: "" }, { code: "" }), false);
});

test("enrichCandidate：官方字段优先，仅补齐缺口演员/剧情/标签/样例图", () => {
  const merged = enrichCandidate(baseOfficial, [gvwikiPeer, gvdbPeer]);
  assert.equal(merged.source, "games_video");
  assert.equal(merged.externalId, "HNK-190");
  assert.equal(merged.title, "MOTONARI〜第四集〜");
  assert.equal(merged.coverUrl, "https://www.games-video.co.jp/a.jpg");
  assert.equal(merged.releaseDate, "2026-10-16");
  assert.equal(merged.runtime, 235);
  // actors：选最完整的 gvdb 一份（3 人），不把多语言别名叠加成 5 条
  assert.deepEqual(merged.actors.map((a) => a.name), ["雄斗 Yuto", "かわだ Kawada", "本郷 Hongo"]);
  assert.equal(merged.plot, gvwikiPeer.plot);
  assert.deepEqual(merged.tags, ["筋肉", "体育会", "HUNK VIDEO"]);
  assert.deepEqual(merged.sampleImages, gvwikiPeer.sampleImages);
  assert.ok(merged.raw.enrichment.fields.includes("actors"));
  assert.ok(merged.raw.enrichment.fields.includes("plot"));
  assert.ok(merged.raw.enrichment.sources.includes("GVDB"));
  // 原对象不被修改
  assert.deepEqual(baseOfficial.actors, []);
  assert.equal(baseOfficial.plot, "");
});

test("enrichCandidate：以 GV WiKi 为主时从官网补时长/系列/发行日", () => {
  const primary = {
    source: "gvwiki", sourceName: "GV WiKi", externalId: "abc", code: "HNK-190", title: "MOTONARI〜第四集〜",
    actors: [{ name: "雄斗" }], plot: "已有剧情", tags: ["筋肉"], releaseDate: null, runtime: null, series: "",
    sampleImages: [], raw: {},
  };
  const official = { ...baseOfficial, series: "MOTONARI" };
  const merged = enrichCandidate(primary, [official, gvdbPeer]);
  assert.equal(merged.releaseDate, "2026-10-16");
  assert.equal(merged.runtime, 235);
  assert.equal(merged.series, "MOTONARI");
  assert.equal(merged.plot, "已有剧情", "已有剧情不应被覆盖");
  assert.deepEqual(merged.actors, [{ name: "雄斗" }], "已有演员不应被替换");
  assert.deepEqual(merged.tags, ["筋肉"]);
});

test("enrichCandidate：别名番号（PDR↔KPAN、ERS↔KERO raw.codes）可跨来源补全", () => {
  const primary = { source: "kocompany", code: "KPAN019", title: "赤い糸", actors: [], plot: "", tags: [] };
  const peer = { source: "gvwiki", code: "PDR19", title: "赤い糸", actors: [{ name: "敦貴" }], plot: "剧情", raw: { codes: ["PDR19", "KPAN019"] } };
  const merged = enrichCandidate(primary, [peer]);
  assert.equal(merged.code, "KPAN019");
  assert.equal(merged.plot, "剧情");
  assert.deepEqual(merged.actors, [{ name: "敦貴" }]);
  assert.ok(merged.raw.codes.includes("PDR19"));
});

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

test("API：选用官方候选时写入数据库/NFO 的是跨来源补全后的元数据", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-merge-"));
  const media = path.join(tmp, "media");
  await fsp.mkdir(media, { recursive: true });
  await fsp.writeFile(path.join(media, "HNK-190.mp4"), "demo");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  const server = http.createServer(app.handler);
  try {
    const port = await listen(server);
    const base = `http://127.0.0.1:${port}`;
    const call = async (p, method = "GET", body) => {
      const res = await fetch(base + p, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      return res.json();
    };
    const root = (await call("/api/roots", "POST", { path: media })).root;
    const job = (await call("/api/scan", "POST", { rootId: root.id })).job;
    for (;;) {
      const j = await call(`/api/jobs/${job.id}`);
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const file = (await call("/api/files")).files[0];
    const candidates = [
      { ...baseOfficial, score: 0.95, reasons: ["编号一致"] },
      { ...gvwikiPeer, score: 0.94, reasons: ["编号一致"] },
      { ...gvdbPeer, score: 0.9, reasons: ["编号一致"] },
    ];
    app.service.store.db.prepare("UPDATE files SET candidates_json = ?, match_status = 'candidates' WHERE id = ?").run(JSON.stringify(candidates), file.id);
    const selected = await call(`/api/files/${file.id}/select`, "POST", { candidateIndex: 0 });
    assert.equal(selected.file.status, "ready");
    assert.equal(selected.work.title, "MOTONARI〜第四集〜");
    assert.equal(selected.work.actors.length, 3);
    assert.equal(selected.work.plot, gvwikiPeer.plot);
    assert.ok(selected.nfoPreview.includes("<name>本郷 Hongo</name>"));
    assert.ok(selected.nfoPreview.includes("<plot>"));
    assert.ok(selected.work.enrichment.fields.includes("plot"));
  } finally {
    await new Promise((resolve) => server.close(resolve)).catch(() => {});
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
