// 独立 QA 审计回归测试（离线：仅本地回环 HTTP + 临时目录，不访问外网、不启动浏览器）。
// 约定：QA-PASS 为契约/安全通过项；QA-REG（原 BUG-xx）为审计发现、并行修复后转正的常驻回归。
// BUG-01~09 已全部修复并验证通过，均作为常驻回归保留；QA_SHOW_BUGS 环境变量已无跳过副作用。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { buildNfo } from "../src/export.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

/** 启动一个隔离的临时 App + 回环 HTTP 服务。 */
async function startFixture(prefix = "gvscraper-qa-") {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const mediaDir = path.join(tmp, "媒体 库 (テスト) [特典]");
  const dataDir = path.join(tmp, "data");
  await fsp.mkdir(mediaDir, { recursive: true });
  const app = createApp({ dataDir });
  const server = http.createServer(app.handler);
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}`;
  async function call(pathname, { method = "GET", body, headers } = {}) {
    const response = await fetch(base + pathname, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json", ...(headers || {}) } : headers,
      body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    });
    const type = response.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, data, headers: response.headers, contentType: type };
  }
  async function waitJob(jobId) {
    for (let i = 0; i < 250; i += 1) {
      const { data } = await call(`/api/jobs/${jobId}`);
      if (["done", "failed", "cancelled"].includes(data.status)) return data;
      await sleep(20);
    }
    throw new Error("job timeout");
  }
  async function cleanup() {
    await new Promise((resolve) => server.close(resolve)).catch(() => {});
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
  return { tmp, mediaDir, dataDir, app, server, base, call, waitJob, cleanup };
}

async function addRootAndScan(fx, filename, content = "fake video bytes") {
  await fsp.writeFile(path.join(fx.mediaDir, filename), content);
  const added = await fx.call("/api/roots", { method: "POST", body: { path: fx.mediaDir } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const rootId = added.data.root.id;
  const scan = await fx.call("/api/scan", { method: "POST", body: { rootId } });
  assert.equal(scan.status, 202);
  const job = await fx.waitJob(scan.data.job.id);
  assert.equal(job.status, "done", JSON.stringify(job));
  const list = await fx.call("/api/files");
  assert.equal(list.data.total, 1, JSON.stringify(list.data));
  return { rootId, file: list.data.files[0] };
}

function makeCandidate(overrides = {}) {
  return {
    source: "gvwiki",
    sourceName: "GV WiKi",
    externalId: "WwrKevV",
    sourceUrl: "https://www.gvwiki.com/video/WwrKevV",
    code: "KG532",
    title: "DGS -男子学園スポーツ特待生-",
    originalTitle: "DGS -男子学園スポーツ特待生-",
    plot: "第一行\n第二行",
    releaseDate: "2027-01-08",
    runtime: 180,
    studio: "KO-VIDEO",
    label: "裸王-RAOH-",
    series: "その他",
    rating: 4.5,
    coverUrl: "https://www.gvwiki.com/media/test-cover.webp",
    sampleImages: ["https://www.gvwiki.com/media/test-cover.webp"],
    actors: [{ name: "敦貴" }, { name: "北尾慎吾" }],
    tags: ["筋肉・ガチムチ"],
    score: 0.96,
    reasons: ["编号一致", "标题高度相似 100%"],
    ...overrides,
  };
}

function injectCandidates(app, fileId, candidates) {
  app.service.store.db
    .prepare("UPDATE files SET candidates_json = ?, confidence = ?, match_status = 'candidates' WHERE id = ?")
    .run(JSON.stringify(candidates), Number(candidates[0]?.score || 0), fileId);
}

function stubImageOk(app, bytes = [0xff, 0xd8, 0xff, 0xd9, 0x47, 0x56]) {
  const calls = [];
  app.service.http.buffer = async (url) => {
    calls.push(url);
    return { buffer: Buffer.from(bytes), contentType: "image/jpeg" };
  };
  return calls;
}

/* ------------------------------------------------------------------------- */
/* 通过项：CSP / 前端转义 / 路由契约                                          */
/* ------------------------------------------------------------------------- */

test("QA-PASS：静态响应带严格 CSP 与安全头，前端不使用 innerHTML 等危险写入", async () => {
  const fx = await startFixture();
  try {
    const index = await fx.call("/");
    assert.equal(index.status, 200);
    const csp = index.headers.get("content-security-policy") || "";
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(index.headers.get("x-content-type-options"), "nosniff");
    assert.equal(index.headers.get("x-frame-options"), "DENY");

    const html = await fsp.readFile(path.join(projectRoot, "src", "web", "index.html"), "utf8");
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), "index.html 不应包含内联脚本");
    assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html), "index.html 不应包含内联事件处理器");
    assert.ok(!/javascript:/i.test(html), "index.html 不应包含 javascript: 链接");

    const front = await fsp.readFile(path.join(projectRoot, "src", "web", "app.js"), "utf8");
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function", "srcdoc"]) {
      assert.ok(!front.includes(sink), `前端不应使用 ${sink}`);
    }
  } finally {
    await fx.cleanup();
  }
});

test("QA-PASS：前端调用的 API 路径均在后端有对应路由", async () => {
  const front = await fsp.readFile(path.join(projectRoot, "src", "web", "app.js"), "utf8");
  const backend = await fsp.readFile(path.join(projectRoot, "src", "app.js"), "utf8");
  for (const literal of ["/api/dashboard", "/api/health", "/api/settings", "/api/roots", "/api/scan", "/api/apply"]) {
    assert.ok(front.includes(literal), `前端缺少 ${literal}`);
    assert.ok(backend.includes(`"${literal}"`), `后端缺少 ${literal}`);
  }
  for (const re of [/\\\/api\\\/files\\\/\(\\d\+\)\$/, /\/api\/import\/url/, /\/api\/works/, /\/api\/jobs/, /\/api\/image/, /poster\\\//]) {
    assert.match(backend, re);
  }
  assert.ok(front.includes("/search`"), "前端应调用 /api/files/:id/search");
  assert.ok(front.includes("/select`"), "前端应调用 /api/files/:id/select");
  assert.ok(front.includes("/apply`"), "前端应调用 /api/files/:id/apply");
  assert.ok(front.includes("/ignore`"), "前端应调用 /api/files/:id/ignore");
  assert.ok(front.includes("/reset`"), "前端应调用 /api/files/:id/reset");
  assert.ok(front.includes("/cancel`"), "前端应调用 /api/jobs/:id/cancel");
});

/* ------------------------------------------------------------------------- */
/* 通过项：Windows 特殊文件名、XML 转义、导出与备份                              */
/* ------------------------------------------------------------------------- */

test("QA-PASS：中文/日文/空格/括号/全角符号文件名可完成扫描→应用→备份", async () => {
  const fx = await startFixture();
  try {
    const filename = "[KG532] 日本語 タイトル (特典) ＆ 100% #1 [1080p].mp4";
    const { file } = await addRootAndScan(fx, filename);
    assert.equal(file.code, "KG532");
    assert.equal(file.filename, filename);
    injectCandidates(fx.app, file.id, [makeCandidate({ title: "A & B <C> \"D\" 'E' 日本語" })]);
    const selected = await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
    assert.equal(selected.status, 200, JSON.stringify(selected.data));
    stubImageOk(fx.app);
    const applied = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: true, downloadFanart: false } });
    assert.equal(applied.status, 200, JSON.stringify(applied.data));
    assert.equal(applied.data.file.status, "applied");
    const { nfoPath, posterPath } = applied.data.outputs;
    assert.equal(path.basename(nfoPath), path.basename(filename, ".mp4") + ".nfo");
    assert.equal(path.basename(posterPath), path.basename(filename, ".mp4") + "-poster.jpg");
    assert.ok(fs.existsSync(nfoPath));
    assert.ok(fs.existsSync(posterPath));
    const nfo = await fsp.readFile(nfoPath, "utf8");
    assert.ok(nfo.includes("<title>A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos; 日本語</title>"));
    assert.ok(nfo.includes(`<thumb aspect="poster">${path.basename(posterPath)}</thumb>`));
    const poster = await fx.call(`/api/poster/${file.id}`);
    assert.equal(poster.status, 200);
    assert.equal(poster.headers.get("content-type"), "image/jpeg");

    // 再次应用：旧 NFO 必须先进入备份目录。
    const firstNfo = nfo;
    await fsp.writeFile(nfoPath, firstNfo + "<!-- touched -->");
    const again = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: true, downloadFanart: false } });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.ok(again.data.backupDir && fs.existsSync(again.data.backupDir), "应有备份目录");
    const backupNfo = path.join(again.data.backupDir, path.basename(nfoPath));
    assert.ok(fs.existsSync(backupNfo), "旧 NFO 应被备份");
    assert.ok((await fsp.readFile(backupNfo, "utf8")).includes("<!-- touched -->"));
    assert.ok(!(await fsp.readFile(nfoPath, "utf8")).includes("<!-- touched -->"));
  } finally {
    await fx.cleanup();
  }
});

test("QA-PASS：buildNfo 转义 XML 元字符并剔除非法控制字符", () => {
  const nfo = buildNfo({
    source: "gvwiki",
    externalId: "id&<>\"'",
    sourceUrl: "https://www.gvwiki.com/video/x?a=1&b=2",
    code: "KG532",
    title: "标题\u0000\u0008 & <script>alert(1)</script> \"x\" 'y'",
    plot: "a\r\nb\u001f c",
    actors: [{ name: "A & B" }],
    tags: ["x<y>"],
    rating: 4.5,
  });
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(nfo), "不得包含 XML 1.0 非法控制字符");
  assert.ok(nfo.includes("<title>标题 &amp; &lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; &apos;y&apos;</title>"));
  assert.ok(nfo.includes("<name>A &amp; B</name>"));
  assert.ok(nfo.includes("<genre>x&lt;y&gt;</genre>"));
  assert.ok(nfo.includes('<uniqueid type="gvwiki" default="true">id&amp;&lt;&gt;&quot;&apos;</uniqueid>'));
  assert.ok(nfo.includes("<website>https://www.gvwiki.com/video/x?a=1&amp;b=2</website>"));
});

/* ------------------------------------------------------------------------- */
/* 缺陷回归（todo）：每条都真实复现一个缺陷                                    */
/* ------------------------------------------------------------------------- */

test(
  "QA-REG（原 BUG-01，审计期间已修复）：Windows 大小写重命名后重扫不产生重复索引",
  async () => {
    if (process.platform !== "win32") return;
    const fx = await startFixture();
    try {
      const { file } = await addRootAndScan(fx, "[KG532] Case Rename Test.mp4");
      const dir = path.dirname(file.path);
      const tmpName = path.join(dir, "__qa_case_tmp__.mp4");
      await fsp.rename(file.path, tmpName);
      await fsp.rename(tmpName, path.join(dir, "[KG532] case rename test.mp4"));
      const scan = await fx.call("/api/scan", { method: "POST", body: { rootId: (await fx.call("/api/roots")).data.roots[0].id } });
      const job = await fx.waitJob(scan.data.job.id);
      assert.equal(job.status, "done", JSON.stringify(job));
      const list = await fx.call("/api/files");
      assert.equal(list.data.total, 1, `期望 1 条索引，实际 ${list.data.total} 条：${JSON.stringify(list.data.files.map((f) => f.path))}`);
      assert.equal(list.data.files[0].id, file.id);
      assert.equal(list.data.files[0].path, path.join(dir, "[KG532] case rename test.mp4"));
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "QA-REG（原 BUG-02，审计期间已修复）：改用另一候选重新应用时不得沿用上一作品的旧海报",
  async () => {
    const fx = await startFixture();
    try {
      const { file } = await addRootAndScan(fx, "[KG532] poster switch.mp4");
      injectCandidates(fx.app, file.id, [
        makeCandidate({ externalId: "AAA111", coverUrl: "https://www.gvwiki.com/media/a.jpg", score: 0.97 }),
        makeCandidate({ externalId: "BBB222", coverUrl: "https://www.gvwiki.com/media/b.jpg", score: 0.93 }),
      ]);
      stubImageOk(fx.app);
      await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
      const first = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: true } });
      assert.equal(first.status, 200, JSON.stringify(first.data));
      assert.equal(first.data.file.posterWritten, true);
      const oldPoster = first.data.outputs.posterPath;

      // 选择另一个作品，不下载新海报。
      await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 1 } });
      const second = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: false } });
      assert.equal(second.status, 200, JSON.stringify(second.data));
      assert.equal(second.data.file.work.externalId, "BBB222");
      assert.equal(second.data.file.posterWritten, false, `旧海报 ${oldPoster} 被错误沿用`);
      assert.equal(second.data.file.localPosterUrl, null);
      const detail = await fx.call(`/api/files/${file.id}`);
      assert.ok(!detail.data.nfoPreview.includes("-poster.jpg"), "NFO 不应引用上一作品的海报");

      // 切换到第三个作品且下载失败：同样不应保留旧海报。
      injectCandidates(fx.app, file.id, [
        makeCandidate({ externalId: "CCC333", coverUrl: "https://www.gvwiki.com/media/c.jpg", score: 0.95 }),
      ]);
      await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
      fx.app.service.http.buffer = async () => {
        throw new Error("模拟下载失败");
      };
      const third = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: true } });
      assert.equal(third.status, 200, JSON.stringify(third.data));
      assert.ok(third.data.warnings.length >= 1);
      assert.equal(third.data.file.posterWritten, false, "下载失败后仍把旧海报标记为已写入");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "QA-REG（原 BUG-03，审计期间已修复）：应用部分输出失败时不得留下半写入状态",
  async () => {
    const fx = await startFixture();
    try {
      const { file } = await addRootAndScan(fx, "[KG532] partial write.mp4");
      injectCandidates(fx.app, file.id, [makeCandidate()]);
      stubImageOk(fx.app);
      await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
      // 故障注入：仅让海报的最终 rename 失败（NFO 的 rename 正常）。
      const originalRename = fsp.rename;
      fsp.rename = async (from, to) => {
        if (String(to).endsWith("-poster.jpg")) throw new Error("QA injected rename failure");
        return originalRename.call(fsp, from, to);
      };
      let res;
      try {
        res = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: true } });
      } finally {
        fsp.rename = originalRename;
      }
      assert.equal(res.status, 500, `应返回失败，实际 ${res.status} ${JSON.stringify(res.data)}`);
      const detail = await fx.call(`/api/files/${file.id}`);
      const nfoOnDisk = fs.existsSync(path.join(path.dirname(file.path), path.basename(file.path, ".mp4") + ".nfo"));
      assert.ok(
        detail.data.file.status === "applied" || !nfoOnDisk,
        `接口失败但 NFO 已被写入（nfoOnDisk=${nfoOnDisk}），状态仍为 ${detail.data.file.status}`,
      );
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "QA-REG（原 BUG-04，审计期间已修复）：import/url 合并候选不应把已应用文件降级并清空已选作品",
  async () => {
    const fx = await startFixture();
    try {
      const { file } = await addRootAndScan(fx, "[KG532] import after apply.mp4");
      injectCandidates(fx.app, file.id, [makeCandidate({ externalId: "WwrKevV" })]);
      stubImageOk(fx.app);
      await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
      const applied = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: false } });
      assert.equal(applied.status, 200, JSON.stringify(applied.data));
      assert.equal(applied.data.file.status, "applied");

      // 离线伪造 gvwiki 详情页响应，不访问外网。
      const fixtureHtml = await fsp.readFile(path.join(here, "fixtures", "gvwiki", "detail_KG532.html"), "utf8");
      fx.app.service.fetchImpl = async () => new Response(fixtureHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
      const imported = await fx.call("/api/import/url", { method: "POST", body: { url: "https://www.gvwiki.com/video/WwrKevV", fileId: file.id } });
      assert.equal(imported.status, 200, JSON.stringify(imported.data));
      const detail = await fx.call(`/api/files/${file.id}`);
      assert.equal(detail.data.file.status, "applied", "已应用文件不应被手动导入降级");
      assert.ok(detail.data.work, "已选作品引用被清空");
      assert.ok(fs.existsSync(applied.data.outputs.nfoPath), "旧输出文件仍在磁盘上，索引却已丢失 applied 状态");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "QA-REG（原 BUG-05，审计期间已修复）：仅接受同源 JSON 的写请求，跨源 text/plain POST 应被拒绝",
  async () => {
    const fx = await startFixture();
    try {
      const added = await fx.call("/api/roots", { method: "POST", body: { path: fx.mediaDir } });
      assert.equal(added.status, 201);
      const res = await fx.call("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "https://evil.example" },
        body: JSON.stringify({ rootId: added.data.root.id }),
      });
      assert.ok([401, 403, 415].includes(res.status), `跨源 text/plain 写请求被接受：HTTP ${res.status} ${JSON.stringify(res.data)}`);
      assert.equal(res.headers.get("access-control-allow-origin"), null);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "QA-REG（原 BUG-06，审计期间已修复）：顶层 NFO <rating> 应按 Kodi 的 0–10 分制输出",
  async () => {
    const nfo = buildNfo({ source: "gvwiki", externalId: "x", title: "t", rating: 4.5 });
    assert.ok(nfo.includes("  <rating>9</rating>"), `顶层 rating 应为 9，实际：${/ <rating>[^<]+<\/rating>/.exec(nfo)?.[0]}`);
    assert.ok(nfo.includes('<rating name="GVScraper" max="5" default="true">'));
    assert.ok(nfo.includes("      <value>4.5</value>"));
  },
);

test(
  "QA-REG（原 BUG-07，审计期间已修复）：概览统计的 works/actors 与作品库一致（不统计孤儿作品）",
  async () => {
    const fx = await startFixture();
    try {
      const { file } = await addRootAndScan(fx, "[KG532] orphan work.mp4");
      injectCandidates(fx.app, file.id, [makeCandidate()]);
      await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
      const before = await fx.call("/api/works");
      const dashBefore = await fx.call("/api/dashboard");
      assert.equal(before.data.total, 1);
      assert.equal(dashBefore.data.stats.works, 1);
      await fx.call(`/api/files/${file.id}/reset`, { method: "POST", body: {} });
      const after = await fx.call("/api/works");
      const dashAfter = await fx.call("/api/dashboard");
      assert.equal(after.data.total, 0);
      assert.equal(dashAfter.data.stats.works, after.data.total, `概览 works=${dashAfter.data.stats.works}，作品库 total=${after.data.total}`);
      assert.equal(dashAfter.data.stats.actors, 0, `概览 actors=${dashAfter.data.stats.actors}，作品库已无作品`);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "QA-REG（原 BUG-08，审计期间已修复）：select 传 candidateIndex=null 应判为无效序号",
  async () => {
    const fx = await startFixture();
    try {
      const { file } = await addRootAndScan(fx, "[KG532] null index.mp4");
      injectCandidates(fx.app, file.id, [
        makeCandidate({ externalId: "AAA111" }),
        makeCandidate({ externalId: "BBB222", score: 0.9 }),
      ]);
      const res = await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: null } });
      assert.equal(res.status, 400, `null 序号被接受并选中：${res.data?.work?.externalId || res.data?.error?.message}`);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "QA-REG（原 BUG-09，审计期间已修复）：POST /api/files/:id/search 不应把已应用文件降级并清空已选作品",
  async () => {
    const fx = await startFixture();
    try {
      const { file } = await addRootAndScan(fx, "[KG532] search after apply.mp4");
      injectCandidates(fx.app, file.id, [makeCandidate()]);
      stubImageOk(fx.app);
      await fx.call(`/api/files/${file.id}/select`, { method: "POST", body: { candidateIndex: 0 } });
      const applied = await fx.call(`/api/files/${file.id}/apply`, { method: "POST", body: { downloadPoster: true } });
      assert.equal(applied.status, 200, JSON.stringify(applied.data));
      assert.equal(applied.data.file.status, "applied");
      // 离线让所有来源请求失败，再触发一次重新搜索（不访问外网）。
      fx.app.service.fetchImpl = async () => {
        throw new Error("QA offline stub: network disabled");
      };
      const searched = await fx.call(`/api/files/${file.id}/search`, { method: "POST", body: { force: true } });
      assert.equal(searched.status, 200, JSON.stringify(searched.data));
      assert.equal(searched.data.file.status, "applied", "已应用文件被搜索接口降级（实际落到 error/candidates/unmatched）");
      assert.ok(searched.data.work && searched.data.work.externalId === "WwrKevV", "已选作品引用被清空");
      assert.ok(fs.existsSync(applied.data.outputs.nfoPath), "旧输出仍在磁盘上");
    } finally {
      await fx.cleanup();
    }
  },
);
