import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { WEB_ROOT, VERSION, resolvePaths } from "./config.js";
import { Store } from "./db.js";
import { AppError, badRequest, notFound } from "./errors.js";
import { allProviderImageHosts } from "./providers/index.js";
import { normalizeImageContentType } from "./images.js";
import { isAllowedLanHostname, isLoopbackHostname, listLanAddresses } from "./network.js";
import { Service } from "./service.js";
import { pickDirectory } from "./fs-picker.js";
import { listDirectories } from "./fs-browser.js";

const STATIC_FILES = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/favicon.ico": { file: "favicon.ico", type: "image/x-icon" },
  "/favicon.svg": { file: "favicon.svg", type: "image/svg+xml" },
  "/favicon-32.png": { file: "favicon-32.png", type: "image/png" },
  "/apple-touch-icon.png": { file: "apple-touch-icon.png", type: "image/png" },
  "/easter-egg.mp4": { file: "easter-egg.mp4", type: "video/mp4" },
};

const MIME_BY_EXT = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

const MAX_JSON_BYTES = 2 * 1024 * 1024;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * 本地服务的写接口防护：
 * - 默认仅允许回环 Host（避免 DNS rebinding 把恶意域名解析到 127.0.0.1）；
 * - 开启局域网访问后，额外允许 IP 字面量与常见内网主机名；
 * - Origin / Referer 若存在必须与 Host 同源（阻止跨站表单/fetch 简单请求）；
 * - 带请求体的写方法必须是 application/json（阻止 text/plain 等 CORS 简单请求）。
 */
function assertSafeWrite(req, method, { lanAccess = false } = {}) {
  if (!WRITE_METHODS.has(method)) return;
  const hostHeader = String(req.headers.host || "");
  let hostUrl;
  try {
    hostUrl = new URL(`http://${hostHeader}`);
  } catch {
    throw new AppError(400, "BAD_HOST", "Host 请求头无效");
  }
  if (!isLoopbackHostname(hostUrl.hostname)) {
    if (!lanAccess) throw new AppError(403, "FORBIDDEN_HOST", "写接口仅允许通过本机回环地址访问");
    if (!isAllowedLanHostname(hostUrl.hostname)) throw new AppError(403, "FORBIDDEN_HOST", "已拒绝该主机名的写请求");
  }
  if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") {
    throw new AppError(403, "CROSS_SITE_BLOCKED", "已拒绝跨站写请求");
  }
  for (const raw of [req.headers.origin, req.headers.referer]) {
    if (!raw) continue;
    let parsed;
    try {
      parsed = new URL(String(raw));
    } catch {
      throw new AppError(403, "BAD_ORIGIN", "请求来源无效");
    }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.host.toLowerCase() !== hostUrl.host.toLowerCase()) {
      throw new AppError(403, "CROSS_ORIGIN_BLOCKED", "已拒绝跨源写请求");
    }
  }
  if (["POST", "PUT", "PATCH"].includes(method)) {
    const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "写请求必须使用 application/json");
    }
  }
}

function baseHeaders(res, extra = {}) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  for (const [key, value] of Object.entries(extra)) res.setHeader(key, value);
}

function sendJson(res, status, data) {
  if (res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(data), "utf8");
  baseHeaders(res, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.writeHead(status);
  res.end(body);
}

function sendText(res, status, text, contentType = "text/plain; charset=utf-8") {
  if (res.writableEnded) return;
  const body = Buffer.from(text, "utf8");
  baseHeaders(res, {
    "Content-Type": contentType,
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.writeHead(status);
  res.end(body);
}

async function readJson(req, maxBytes = MAX_JSON_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new AppError(413, "PAYLOAD_TOO_LARGE", "请求体过大");
    chunks.push(chunk);
  }
  if (!total) return {};
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest("请求体不是有效的 JSON");
  }
}

function hostAllowed(hostname, allowedHosts) {
  const host = String(hostname || "").toLowerCase();
  return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

async function streamFile(res, filePath, contentType, cacheControl = "no-cache") {
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    throw notFound("文件不存在");
  }
  if (!stat.isFile()) throw notFound("文件不存在");
  baseHeaders(res, {
    "Content-Type": contentType,
    "Content-Length": stat.size,
    "Cache-Control": cacheControl,
  });
  res.writeHead(200);
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("end", resolve);
    stream.pipe(res);
  });
}

/**
 * 组装 HTTP handler、Store 与 Service。测试可直接用 http.createServer(app.handler)。
 */
export function createApp({ dataDir, lanAccess: lanAccessForced = false } = {}) {
  const paths = resolvePaths(dataDir);
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  fs.mkdirSync(paths.imageCacheDir, { recursive: true });
  fs.mkdirSync(paths.customCoversDir, { recursive: true });
  const store = new Store(paths.dbPath);
  const service = new Service({ store, paths });
  const lanAccessAllowed = () => lanAccessForced === true || service.getSettings().lanAccess === true;
  const allowedImageHosts = allProviderImageHosts();
  const imageMemory = new Map();
  const imageFetchLocks = new Map();
  const imageFailures = new Map();
  const imageFetchQueue = [];
  const IMAGE_FETCH_CONCURRENCY = 4;
  const IMAGE_FAILURE_TTL_MS = 30 * 1000;
  let imageFetchActive = 0;
  let memoryBytes = 0;

  function drainImageFetchQueue() {
    while (imageFetchActive < IMAGE_FETCH_CONCURRENCY && imageFetchQueue.length) {
      const entry = imageFetchQueue.shift();
      imageFetchActive += 1;
      Promise.resolve()
        .then(entry.task)
        .then(entry.resolve, entry.reject)
        .finally(() => {
          imageFetchActive -= 1;
          drainImageFetchQueue();
        });
    }
  }

  function withImageFetchSlot(task) {
    return new Promise((resolve, reject) => {
      imageFetchQueue.push({ task, resolve, reject });
      drainImageFetchQueue();
    });
  }

  function rememberImageFailure(key, message) {
    imageFailures.set(key, { message, expiresAt: Date.now() + IMAGE_FAILURE_TTL_MS });
    if (imageFailures.size > 1000) {
      const oldest = imageFailures.keys().next().value;
      imageFailures.delete(oldest);
    }
  }

  async function getProxyImage(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw badRequest("图片 URL 无效");
    }
    if (!["http:", "https:"].includes(parsed.protocol)) throw badRequest("仅支持 http/https 图片");
    if (!hostAllowed(parsed.hostname, allowedImageHosts)) throw badRequest("不允许代理该域名的图片");
    const key = crypto.createHash("sha256").update(parsed.href).digest("hex");
    const failed = imageFailures.get(key);
    if (failed && failed.expiresAt > Date.now()) {
      throw new AppError(502, "IMAGE_FETCH_FAILED", failed.message);
    }
    if (failed) imageFailures.delete(key);
    const cached = imageMemory.get(key);
    if (cached) return cached;
    const bytesPath = path.join(paths.imageCacheDir, `${key}.bin`);
    const metaPath = path.join(paths.imageCacheDir, `${key}.json`);
    try {
      const [buffer, metaRaw] = await Promise.all([fsp.readFile(bytesPath), fsp.readFile(metaPath, "utf8")]);
      const meta = JSON.parse(metaRaw);
      if (buffer.length && meta.contentType) {
        const value = { buffer, contentType: meta.contentType };
        rememberImage(key, value);
        return value;
      }
    } catch {
      // cache miss
    }
    if (imageFetchLocks.has(key)) return imageFetchLocks.get(key);
    const task = (async () => {
      let fetched;
      try {
        const authHeaders = await service.imageRequestHeaders(parsed.href);
        fetched = await withImageFetchSlot(() =>
          service.http.buffer(parsed.href, {
            delayMs: 0,
            bypassQueue: true,
            maxBytes: 12 * 1024 * 1024,
            headers: {
              Referer: `${parsed.origin}/`,
              Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
              ...authHeaders,
            },
          }),
        );
      } catch (error) {
        const wrapped = new AppError(502, "IMAGE_FETCH_FAILED", `图片加载失败：${error.message || error}`);
        rememberImageFailure(key, wrapped.message);
        throw wrapped;
      }
      const type = normalizeImageContentType(fetched.contentType, fetched.buffer);
      if (!type.startsWith("image/") || type === "image/svg+xml") {
        const wrapped = new AppError(502, "IMAGE_FETCH_FAILED", `远端返回的不是受支持的图片（${type || "unknown"}）`);
        rememberImageFailure(key, wrapped.message);
        throw wrapped;
      }
      imageFailures.delete(key);
      const value = { buffer: fetched.buffer, contentType: type };
      rememberImage(key, value);
      try {
        await Promise.all([fsp.writeFile(bytesPath, value.buffer), fsp.writeFile(metaPath, JSON.stringify({ contentType: type, url: parsed.href, fetchedAt: new Date().toISOString() }))]);
      } catch {
        // 磁盘缓存失败不影响本次响应。
      }
      return value;
    })();
    imageFetchLocks.set(key, task);
    try {
      return await task;
    } finally {
      imageFetchLocks.delete(key);
    }
  }

  function rememberImage(key, value) {
    if (!imageMemory.has(key)) memoryBytes += value.buffer.length;
    imageMemory.set(key, value);
    while (imageMemory.size > 100 || memoryBytes > 96 * 1024 * 1024) {
      const oldestKey = imageMemory.keys().next().value;
      const oldest = imageMemory.get(oldestKey);
      imageMemory.delete(oldestKey);
      memoryBytes -= oldest?.buffer.length || 0;
    }
  }

  async function handleApi(req, res, url, pathname) {
    const method = req.method || "GET";
    assertSafeWrite(req, method, { lanAccess: lanAccessAllowed() });
    const coverUpload = method === "POST" && /^\/api\/files\/\d+\/cover$/.test(pathname);
    const body = ["POST", "PUT", "PATCH"].includes(method)
      ? await readJson(req, coverUpload ? 14 * 1024 * 1024 : MAX_JSON_BYTES)
      : {};
    const seg = pathname.split("/").filter(Boolean); // ["api", ...]
    if (seg[0] !== "api") throw notFound();
    let match;

    if (method === "GET" && pathname === "/api/health") {
      const settings = service.getSettings();
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        node: process.version,
        dataDir: paths.dataDir,
        network: service.dashboard().network,
        lanAccess: settings.lanAccess === true,
        localPort: settings.localPort,
        lanAddresses: listLanAddresses(),
      });
    }
    if (method === "POST" && pathname === "/api/fs/pick-directory") {
      return sendJson(res, 200, await pickDirectory(body.initialPath || ""));
    }
    if (method === "GET" && pathname === "/api/fs/directories") {
      return sendJson(res, 200, await listDirectories(url.searchParams.get("path") || ""));
    }
    if (method === "GET" && pathname === "/api/dashboard") return sendJson(res, 200, service.dashboard());

    if (pathname === "/api/settings") {
      if (method === "GET") return sendJson(res, 200, service.getSettingsPayload());
      if (method === "PUT") return sendJson(res, 200, service.updateSettings(body));
      throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
    }

    if (pathname === "/api/roots") {
      if (method === "GET") return sendJson(res, 200, { roots: service.listRoots() });
      if (method === "POST") return sendJson(res, 201, { root: await service.addRoot(body.path) });
      throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
    }
    if ((match = pathname.match(/^\/api\/roots\/(\d+)$/))) {
      if (method === "DELETE") return sendJson(res, 200, service.removeRoot(Number(match[1])));
      throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
    }

    if (method === "POST" && pathname === "/api/scan") {
      return sendJson(res, 202, { job: service.startScan(body.rootId ?? null) });
    }
    if (method === "POST" && pathname === "/api/apply") {
      return sendJson(res, 202, {
        job: service.startBatchApply(body.fileIds, {
      writeNfo: body.writeNfo,
      downloadPoster: body.downloadPoster,
      downloadFanart: body.downloadFanart,
      minConfidence: body.minConfidence,
    }),
      });
    }
    if (method === "POST" && pathname === "/api/covers/retry") {
      return sendJson(res, 202, { job: service.startMissingCoverRetry(body.fileIds) });
    }
    if (method === "POST" && pathname === "/api/nfo/sync-tags") {
      return sendJson(res, 202, { job: service.startNfoTagSync() });
    }
    if (method === "POST" && pathname === "/api/actors/scrape") {
      return sendJson(res, 202, { job: service.startActorImageScrape({ force: Boolean(body && body.force) }) });
    }
    if (method === "POST" && pathname === "/api/actors/artwork") {
      return sendJson(res, 202, { job: service.startActorArtworkExport({ force: Boolean(body && body.force) }) });
    }
    if (method === "POST" && pathname === "/api/search") {
      return sendJson(res, 202, { job: service.startBatchSearch(body.fileIds, { query: body.query || "" }) });
    }
    if (method === "POST" && pathname === "/api/cleanup") {
      return sendJson(res, 202, { job: service.startCleanupOrphans() });
    }

    if (method === "GET" && pathname === "/api/files") {
      const params = url.searchParams;
      return sendJson(
        res,
        200,
        service.listFiles({
        status: params.get("status") || "all",
        q: params.get("q") || "",
        rootId: params.get("rootId"),
        cover: params.get("cover") || "",
          limit: params.get("limit") || 50,
          offset: params.get("offset") || 0,
        }),
      );
    }
    if ((match = pathname.match(/^\/api\/files\/(\d+)$/))) {
      if (method === "GET") {
        await service.ensureFileDuration(Number(match[1]));
        return sendJson(res, 200, service.getFileDetail(Number(match[1])));
      }
      throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
    }
    if ((match = pathname.match(/^\/api\/files\/(\d+)\/cover$/))) {
      if (method === "POST") return sendJson(res, 200, await service.setCustomCover(Number(match[1]), body.dataUrl));
      if (method === "DELETE") return sendJson(res, 200, await service.clearCustomCover(Number(match[1])));
      throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
    }
    if ((match = pathname.match(/^\/api\/files\/(\d+)\/(search|select|reset|ignore|archive|apply|open)$/))) {
      const fileId = Number(match[1]);
      const action = match[2];
      if (method !== "POST") throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
      if (action === "search") return sendJson(res, 200, await service.searchFile(fileId, { query: body.query || "", force: Boolean(body.force) }));
      if (action === "select") return sendJson(res, 200, service.selectCandidate(fileId, body.candidateIndex));
      if (action === "reset") return sendJson(res, 200, service.resetFile(fileId));
      if (action === "ignore") return sendJson(res, 200, service.ignoreFile(fileId));
      if (action === "archive") return sendJson(res, 200, await service.archiveFile(fileId));
      if (action === "apply") return sendJson(res, 200, await service.applyFile(fileId, body));
      if (action === "open") return sendJson(res, 200, await service.openFileTarget(fileId, body.target));
    }
    if (method === "POST" && pathname === "/api/files/reset") {
      return sendJson(res, 200, service.resetFiles(body.fileIds));
    }
    if (method === "POST" && pathname === "/api/files/reselect-ready") {
      return sendJson(res, 200, service.reselectReadyFiles());
    }
    if (method === "POST" && pathname === "/api/files/archive") {
      return sendJson(res, 200, await service.archiveFiles(body.fileIds));
    }

    if (method === "POST" && pathname === "/api/import/url") {
      return sendJson(res, 200, await service.importUrl(body.url, body.fileId ?? null));
    }
    if (method === "GET" && pathname === "/api/works") {
      const params = url.searchParams;
      return sendJson(
        res,
        200,
        service.listWorks({
          q: params.get("q") || "",
          limit: params.get("limit") || 50,
          offset: params.get("offset") || 0,
        }),
      );
    }
    if (method === "POST" && pathname === "/api/works/normalize-series") {
      return sendJson(res, 200, service.normalizeSeriesTitles({ dryRun: Boolean(body && body.dryRun) }));
    }
    if (method === "GET" && pathname === "/api/jobs") {
      return sendJson(res, 200, { jobs: service.listJobs(url.searchParams.get("limit") || 20) });
    }
    if ((match = pathname.match(/^\/api\/jobs\/([^/]+)$/))) {
      if (method === "GET") return sendJson(res, 200, service.getJob(decodeURIComponent(match[1])));
      throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
    }
    if ((match = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/))) {
      if (method === "POST") return sendJson(res, 200, { job: service.cancelJob(decodeURIComponent(match[1])) });
      throw new AppError(405, "METHOD_NOT_ALLOWED", "不支持该请求方法");
    }
    if (method === "GET" && pathname === "/api/activity") {
      return sendJson(res, 200, { activity: store.listOperations(url.searchParams.get("limit") || 20) });
    }
    if (method === "GET" && pathname === "/api/providers") {
      return sendJson(res, 200, { providers: service.getSettingsPayload().providers });
    }
    if (method === "GET" && pathname === "/api/image") {
      const target = url.searchParams.get("url");
      if (!target) throw badRequest("缺少 url 参数");
      const image = await getProxyImage(target);
      baseHeaders(res, {
        "Content-Type": image.contentType,
        "Content-Length": image.buffer.length,
        "Cache-Control": "public, max-age=86400",
      });
      res.writeHead(200);
      res.end(image.buffer);
      return;
    }
    if (method === "GET" && (match = pathname.match(/^\/api\/poster\/(\d+)$/))) {
      const row = service.getFileRow(Number(match[1]));
      if (!row.poster_path || !row.poster_written) throw notFound("尚未生成本地海报");
      const type = MIME_BY_EXT[path.extname(row.poster_path).toLowerCase()] || "application/octet-stream";
      return streamFile(res, row.poster_path, type, "no-cache");
    }
    if (method === "GET" && (match = pathname.match(/^\/api\/custom-cover\/(\d+)$/))) {
      const row = service.getFileRow(Number(match[1]));
      if (!row.custom_cover_path || !fs.existsSync(row.custom_cover_path)) throw notFound("尚未上传自定义封面");
      const type = MIME_BY_EXT[path.extname(row.custom_cover_path).toLowerCase()] || "application/octet-stream";
      return streamFile(res, row.custom_cover_path, type, "no-cache");
    }
    throw notFound("接口不存在");
  }

  async function handler(req, res) {
    const method = req.method || "GET";
    let url;
    try {
      url = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      return sendText(res, 400, "Bad Request");
    }
    let pathname = url.pathname;
    if (pathname.length > 1) pathname = pathname.replace(/\/+$/, "");
    try {
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        await handleApi(req, res, url, pathname);
        return;
      }
      if (method === "GET" || method === "HEAD") {
        const logoMatch = /^\/provider-logos\/([a-z0-9_-]+)\.png$/i.exec(pathname);
        const entry = STATIC_FILES[pathname] || (logoMatch
          ? { file: `provider-logos/${logoMatch[1]}.png`, type: "image/png" }
          : null);
        if (entry) {
          const filePath = path.join(WEB_ROOT, entry.file);
          let data;
          try {
            data = await fsp.readFile(filePath);
          } catch {
            throw new AppError(503, "WEB_NOT_READY", "前端静态文件缺失");
          }
          baseHeaders(res, {
            "Content-Type": entry.type,
            "Content-Length": data.length,
          "Cache-Control": "no-cache",
          "Content-Security-Policy":
            "default-src 'self'; img-src 'self' data: blob:; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
          });
          res.writeHead(200);
          res.end(method === "HEAD" ? undefined : data);
          return;
        }
        if (pathname === "/favicon.ico") {
          res.writeHead(204);
          res.end();
          return;
        }
      }
      sendText(res, 404, "Not Found");
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof AppError) {
        sendJson(res, error.status, { error: { code: error.code, message: error.message } });
      } else {
        if (!process.env.GVSCRAPER_QUIET) console.error("[GVScraper]", error);
        sendJson(res, 500, { error: { code: "INTERNAL_ERROR", message: `服务器内部错误：${error.message || error}` } });
      }
    }
  }

  return {
    handler,
    service,
    store,
    paths,
    close() {
      store.close();
    },
  };
}
