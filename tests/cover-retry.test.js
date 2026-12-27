import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GV_FIXTURES = path.join(HERE, "fixtures", "gvwiki");
const fixture = (name) => fs.readFileSync(path.join(GV_FIXTURES, name), "utf8");

async function waitJob(app, job) {
  for (;;) {
    const current = app.service.getJob(job.id);
    if (["done", "failed", "cancelled"].includes(current.status)) return current;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function scanFile(app, mediaDir, name) {
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, name), "demo");
  const root = await app.service.addRoot(mediaDir);
  const job = app.service.startScan(root.id);
  for (;;) {
    const current = app.service.getJob(job.id);
    if (["done", "failed"].includes(current.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return app.service.listFiles({}).files[0];
}

function gvwikiFixtureFetch() {
  return async (url, init = {}) => {
    const u = new URL(url);
    const method = String(init.method || "GET").toUpperCase();
    if (u.pathname === "/search" && method === "GET" && !u.search) {
      const headers = new Headers({ "content-type": "text/html; charset=utf-8" });
      headers.append("set-cookie", "csrftoken=test-csrf-cookie; Path=/; SameSite=Lax");
      headers.append("set-cookie", "gdaydid=test-visitor-id; Path=/; HttpOnly");
      return new Response(fixture("search_get.html"), { status: 200, headers });
    }
    if (u.pathname === "/search" && method === "POST") {
      const headers = new Headers({ location: "/search?q=KG532&r=vm" });
      headers.append("set-cookie", "gsscher=test-session; Path=/; HttpOnly");
      return new Response(null, { status: 302, headers });
    }
    if (u.pathname === "/search" && method === "GET") return new Response(fixture("search_post_KG532.html"), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    if (u.pathname === "/video/WwrKevV") return new Response(fixture("detail_KG532.html"), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("Not found", { status: 404 });
  };
}

test("补全缺失封面：已有封面 URL 但本地海报缺失时重新下载并写回 NFO", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-cover-retry-"));
  const mediaDir = path.join(tmp, "media");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanFile(app, mediaDir, "A-001 作品.mp4");
    const workId = app.service.store.upsertWork({
      source: "gvwiki", sourceName: "GV WiKi", externalId: "cover-1", code: "A-001", title: "作品",
      coverUrl: "https://www.gvwiki.com/media/vimg/a.webp", tags: [], actors: [],
    }, "GV WiKi");
    app.service.store.db
      .prepare("UPDATE files SET matched_work_id = ?, match_status = 'applied', confidence = 0.9, poster_written = 0, poster_path = NULL WHERE id = ?")
      .run(workId, file.id);
    app.service.http.buffer = async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" });

    const job = await waitJob(app, app.service.startMissingCoverRetry());
    assert.equal(job.status, "done", JSON.stringify(job));
    assert.equal(job.total, 1);
    assert.equal(job.succeeded, 1);
    assert.equal(job.skipped, 0);
    assert.equal(job.failed, 0);
    const row = app.service.getFileRow(file.id);
    assert.equal(row.poster_written, 1);
    assert.ok(row.poster_path && fs.existsSync(row.poster_path));
    assert.equal(row.nfo_written, 1);
    assert.ok(row.nfo_path && fs.existsSync(row.nfo_path));
    assert.match(fs.readFileSync(row.nfo_path, "utf8"), /<thumb aspect="poster">/);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("补全缺失封面：无封面 URL 时按同作品候选搜索封面并下载", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-cover-search-"));
  const mediaDir = path.join(tmp, "media");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanFile(app, mediaDir, "KG532.mp4");
    const workId = app.service.store.upsertWork({
      source: "gvwiki", sourceName: "GV WiKi", externalId: "WwrKevV", code: "KG532",
      title: "DGS -男子学園スポーツ特待生-", coverUrl: "", tags: [], actors: [],
    }, "GV WiKi");
    app.service.store.db
      .prepare("UPDATE files SET matched_work_id = ?, match_status = 'applied', confidence = 0.9, poster_written = 0, poster_path = NULL WHERE id = ?")
      .run(workId, file.id);
    const allOffExceptGvwiki = Object.fromEntries(listProviderInfo().map((provider) => [provider.id, { enabled: provider.id === "gvwiki" }]));
    app.service.updateSettings({ requestDelayMs: 300, providers: allOffExceptGvwiki });
    app.service.fetchImpl = gvwikiFixtureFetch();
    app.service.http.buffer = async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" });

    const job = await waitJob(app, app.service.startMissingCoverRetry());
    assert.equal(job.status, "done", JSON.stringify(job));
    assert.equal(job.succeeded, 1, JSON.stringify(job));
    const work = app.service.store.getWork(workId);
    assert.equal(work.coverUrl, "https://www.gvwiki.com/media/vimg/2026/12/26/m/mw60j.webp");
    const row = app.service.getFileRow(file.id);
    assert.equal(row.poster_written, 1);
    assert.ok(row.poster_path && fs.existsSync(row.poster_path));
    assert.equal(row.path, path.join(mediaDir, "KG532.mp4"), "补封面不得移动或重命名影片");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("补全缺失封面：搜索不到且所有来源不可用时计入跳过，不改动原状态", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-cover-skip-"));
  const mediaDir = path.join(tmp, "media");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const file = await scanFile(app, mediaDir, "B-002.mp4");
    const workId = app.service.store.upsertWork({
      source: "gvwiki", sourceName: "GV WiKi", externalId: "cover-2", code: "B-002", title: "无封面作品", coverUrl: "", tags: [], actors: [],
    }, "GV WiKi");
    app.service.store.db
      .prepare("UPDATE files SET matched_work_id = ?, match_status = 'applied', confidence = 0.9, poster_written = 0, poster_path = NULL WHERE id = ?")
      .run(workId, file.id);
    app.service.updateSettings({ providers: Object.fromEntries(listProviderInfo().map((provider) => [provider.id, { enabled: false }])) });
    app.service.http.buffer = async () => { throw new Error("不应下载不存在的封面"); };
    const job = await waitJob(app, app.service.startMissingCoverRetry());
    assert.equal(job.status, "done", JSON.stringify(job));
    assert.equal(job.total, 1);
    assert.equal(job.succeeded, 0);
    assert.equal(job.skipped, 1);
    assert.equal(job.failed, 0);
    const row = app.service.getFileRow(file.id);
    assert.equal(row.match_status, "applied");
    assert.equal(row.poster_written, 0);
    assert.equal(app.service.store.getWork(workId).coverUrl, "");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
