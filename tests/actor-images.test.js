import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { createProvider } from "../src/providers/gvdb.js";
import { buildNfo } from "../src/export.js";
import { nowIso } from "../src/db.js";

const SEARCH_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<article id="post-117855">
  <div class="search-entry-inner clr">
    <div class="thumbnail">
      <a href="https://md.gvdb.org/117855/" class="thumbnail-link">
        <img width="72" height="96" src="https://md.gvdb.org/wp-content/uploads/2023/02/117855_50.jpg" class="attachment-thumbnail size-thumbnail wp-post-image" alt="水沢理央 Mizusawa Rio" />
      </a>
    </div>
    <div class="search-entry-content clr">
      <h2 class="search-entry-title entry-title"><a href="https://md.gvdb.org/117855/">水沢理央 Mizusawa Rio</a></h2>
      <div class="search-entry-summary clr" itemprop="text">
        <p> Name: 水沢理央 Mizusawa Rio Age: Height: Weight: P-Size: Works: [ KO-VIDEO ] [DEP64] 猥褻カメラ012 (2012.12)</p>
      </div>
    </div>
  </div>
</article>
</body></html>`;

test("GVDB：按演员名找演员卡上的头像缩略图", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, statusText: "OK", text: async () => SEARCH_HTML };
  };
  const provider = createProvider({ fetchImpl, delayMs: 0, cache: new Map() });
  const hit = await provider.findActorAvatar("水沢理央");
  assert.ok(hit);
  assert.equal(hit.name, "水沢理央 Mizusawa Rio");
  assert.equal(hit.id, "117855");
  assert.equal(hit.avatarUrl, "https://md.gvdb.org/wp-content/uploads/2023/02/117855_50.jpg");
  assert.ok(calls[0].includes("?s="));
  assert.equal(await provider.findActorAvatar("zzzznotexist"), null);
  assert.equal(await provider.findActorAvatar(""), null);
});

test("服务：从 GVDB 刮削演员海报写入 actor_images，NFO 的 actor/thumb 输出", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-actor-img-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    app.service.store.upsertWork(
      {
        source: "gvwiki",
        externalId: "w1",
        code: "DEP64",
        title: "猥褻カメラ012",
        actors: [{ name: "水沢理央" }, { name: "无此人" }],
      },
      "GV WiKi",
    );
    const workId = app.service.store.db.prepare("SELECT id FROM works WHERE external_id = 'w1'").get().id;
    app.service.createProvider = (id) => ({
      info: { id, name: "GVDB", kind: "database" },
      async findActorAvatar(name) {
        if (name === "水沢理央") {
          return {
            name: "水沢理央 Mizusawa Rio",
            id: "117855",
            avatarUrl: "https://md.gvdb.org/wp-content/uploads/2023/02/117855_50.jpg",
            url: "https://md.gvdb.org/117855/",
          };
        }
        return null;
      },
    });
    const job = app.service.startActorImageScrape();
    for (;;) {
      const current = app.service.getJob(job.id);
      if (["done", "failed", "cancelled"].includes(current.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const finished = app.service.getJob(job.id);
    assert.equal(finished.status, "done");
    assert.equal(finished.result.succeeded, 1);
    assert.equal(finished.result.noResult, 1);

    const row = app.service.store.db.prepare("SELECT * FROM actor_images WHERE name = ?").get("水沢理央");
    assert.ok(row);
    assert.equal(row.avatar_url, "https://md.gvdb.org/wp-content/uploads/2023/02/117855_50.jpg");

    // 作品读取时演员带上 thumb
    const localized = app.service._localizeWork(app.service.store.getWork(workId));
    const actor = localized.actors.find((item) => item.name === "水沢理央");
    assert.equal(actor.thumb, "https://md.gvdb.org/wp-content/uploads/2023/02/117855_50.jpg");
    // 再跑一次不重复刮削
    const second = app.service.startActorImageScrape();
    for (;;) {
      const current = app.service.getJob(second.id);
      if (["done", "failed", "cancelled"].includes(current.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(app.service.getJob(second.id).result.total, 0);

    const nfo = buildNfo(localized);
    assert.match(
      nfo,
      /<actor>\s*<name>水沢理央<\/name>\s*<thumb>https:\/\/md\.gvdb\.org\/wp-content\/uploads\/2023\/02\/117855_50\.jpg<\/thumb>\s*<type>Actor<\/type>/,
    );
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("NFO（Emby 标准）：发行日期写 premiered，无效系列不写 set", () => {
  const nfo = buildNfo({
    title: "T",
    originalTitle: "T",
    code: "KDE057",
    releaseDate: "2012-08-22",
    series: "-",
    studio: "KO COMPANY",
    actors: [],
    tags: [],
  });
  assert.match(nfo, /<premiered>2012-08-22<\/premiered>/);
  assert.match(nfo, /<releasedate>2012-08-22<\/releasedate>/);
  assert.ok(!nfo.includes("<set>"));
  assert.ok(!nfo.includes("<tag>"), "不把番号/厂牌写成 tag");

  const withSeries = buildNfo({ title: "T", code: "KDE057", series: "猥褻カメラ", actors: [], tags: [] });
  assert.match(withSeries, /<set>\s*<name>猥褻カメラ<\/name>\s*<\/set>/);
});

test("HTTP API：POST /api/actors/scrape 返回演员海报刮削任务", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-actor-api-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  const server = http.createServer(app.handler);
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/actors/scrape`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 202);
    const data = await response.json();
    assert.ok(data.job && data.job.type === "actor");
  } finally {
    server.close();
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("导出演员头像：写入影片目录 .actors/<演员名>.jpg，已存在时跳过", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-actor-artwork-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, "T-001.mp4"), "demo");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const scanJob = app.service.startScan(root.id);
    for (;;) {
      const j = app.service.getJob(scanJob.id);
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const file = app.service.listFiles({}).files[0];
    const workId = app.service.store.upsertWork(
      { source: "gvwiki", externalId: "art1", code: "T-001", title: "T", actors: [{ name: "水沢理央" }, { name: "无图演员" }] },
      "GV WiKi",
    );
    app.service.store.db
      .prepare("INSERT INTO actor_images (name, source, source_url, avatar_url, updated_at) VALUES (?, 'gvdb', '', ?, ?)")
      .run("水沢理央", "https://md.gvdb.org/wp-content/uploads/2023/02/117855_50.jpg", nowIso());
    app.service.store.db
      .prepare("UPDATE files SET matched_work_id = ?, match_status = 'applied', nfo_written = 1 WHERE id = ?")
      .run(workId, file.id);
    app.service.http.buffer = async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" });

    const waitJob = async (jobId) => {
      for (;;) {
        const j = app.service.getJob(jobId);
        if (["done", "failed", "cancelled"].includes(j.status)) return j;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const done = await waitJob(app.service.startActorArtworkExport().id);
    assert.equal(done.status, "done");
    assert.equal(done.result.succeeded, 1);
    assert.equal(done.result.total, 1);
    const target = path.join(mediaDir, ".actors", "水沢理央.jpg");
    assert.ok(fs.existsSync(target), "应在影片目录写 .actors/<演员名>.jpg");
    assert.deepEqual([...fs.readFileSync(target)], [0xff, 0xd8, 0xff, 0xd9]);

    const again = await waitJob(app.service.startActorArtworkExport().id);
    assert.equal(again.result.succeeded, 0);
    assert.equal(again.result.skipped, 1);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
