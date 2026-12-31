import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { DEFAULT_SETTINGS, VERSION, VIDEO_EXTENSIONS, deepMerge } from "./config.js";
import { getUniversalFetch, networkBridgeInfo } from "./bridge.js";
import {
  cleanCode,
  codeHyphenVariants,
  codeParts,
  codePrefixVariants,
  codeQueryVariants,
  codesEquivalent,
  isCodeLike,
  stripSalesSuffix,
  workCodeKeys,
} from "./codes.js";
import { nowIso, safeJsonArray, workRowToPublic } from "./db.js";
import { AppError, badRequest, notFound } from "./errors.js";
import { openLocalPath } from "./open-path.js";
import { applyWorkToFile, buildNfo, replaceNfoGenres } from "./export.js";
import { PoliteHttp } from "./http.js";
import { chooseDefaultCandidate, dedupeCandidates, rankCandidates, scoreCandidate } from "./match.js";
import { enrichCandidate, isSameWork } from "./merge.js";
import { FOLDER_GROUP_LEVELS, FOLDER_GROUP_MODES, buildOrganizationPlan, resolveFolderGroupName, seriesGroupKey } from "./organize.js";
import {
  cleanSearchTitle,
  inferSeriesName,
  normalizeTitleForCompare,
  parseFilename,
  planSeriesTitle,
  titleSearchVariants,
} from "./parser.js";
import { probeDurationSeconds } from "./duration.js";
import { localizeCandidateTags, localizeWorkTags } from "./localize.js";
import { isPlaceholderImageUrl, normalizeImageContentType, sanitizeWorkImages } from "./images.js";
import {
  createProviderById,
  isKnownProvider,
  isKnownProviderGroup,
  listProviderGroups,
  listProviderInfo,
  providerEnabledBySettings,
} from "./providers/index.js";
import { routeMeta, selectRoutedProviderIds } from "./providers/routing.js";
import { scanRoots } from "./scan.js";
import { TtlMap } from "./cache.js";

const FILE_STATUSES = new Set(["unmatched", "noresult", "candidates", "ready", "applied", "ignored", "error"]);
const SEARCH_RESULT_LIMIT = 6;
// 精确番号查询只需要最相关的少量候选；减少来源详情页预抓，显著缩短单文件耗时。
const CODE_SEARCH_RESULT_LIMIT = 3;
const PROVIDER_CACHE_TTL_MS = 10 * 60 * 1000;

function verificationFromProviderError(providerId, providerName, error, info) {
  const message = String(error?.message || error || "");
  const code = String(error?.code || "");
  const status = Number(error?.status || 0);
  const direct = code === "GVDB_BLOCKED" || code === "BLOCKED";
  const challengeText =
    /人机校验|人机验证|验证码|Cloudflare|Just a moment|Attention Required|Imunify360|cf-mitigated|challenge-platform|bot-protection|Access Denied|captcha/i.test(
      message,
    );
  const blockedStatus = [403, 429, 503].includes(status) || /HTTP\s+(?:403|429|503)\b/.test(message);
  if (!direct && !challengeText && !blockedStatus) return null;
  return {
    source: providerId,
    sourceName: providerName || providerId,
    status: status >= 400 ? status : null,
    message,
    url: String(error?.url || info?.homepage || ""),
  };
}

function fsPathKey(value) {
  const resolved = path.resolve(String(value || ""));
  return process.platform === "win32" || process.platform === "darwin" ? resolved.toLowerCase() : resolved;
}

function sidecarOwnerBase(filename) {
  const name = String(filename || "");
  const nfo = /^(.*)\.nfo$/i.exec(name);
  if (nfo) return { kind: "nfo", base: nfo[1] };
  const image = /^(.*)-(?:poster|fanart)\.(?:jpe?g|png|webp|gif|avif)$/i.exec(name);
  if (image) return { kind: "artwork", base: image[1] };
  return null;
}

// Windows / 文件系统留下的缓存与缩略图文件：目录里只剩它们时，删掉这些杂项再移除目录。
const JUNK_FILE_NAMES = new Set([
  "thumbs.db",
  "thumbs.db:encryptable",
  "ehthumbs.db",
  "desktop.ini",
  ".ds_store",
  ".directory",
  ".apdisk",
]);

function isJunkFileName(name) {
  const lower = String(name || "").toLowerCase();
  if (!lower) return false;
  if (JUNK_FILE_NAMES.has(lower)) return true;
  // macOS 的 AppleDouble 资源分支（._xxx）与带 CR 的 Icon 文件
  return lower.startsWith("._") || lower === "icon\r";
}

/** .actors 目录里的演员头像文件名（Emby 按 NFO 里的演员名匹配，只清掉路径非法字符）。 */
function actorArtworkFilename(name) {
  const raw = String(name ?? "").normalize("NFC").trim();
  if (!raw) return "";
  const safe = raw
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  return safe || "";
}
const PROVIDER_CACHE_MAX_ENTRIES = 500;
const CUSTOM_COVER_MIME_EXT = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

function workToSummary(work, localPosterUrl = null) {
  if (!work) return null;
  return {
    id: work.id,
    source: work.source,
    sourceName: work.sourceName,
    externalId: work.externalId,
    code: work.code,
    title: work.title,
    originalTitle: work.originalTitle,
    releaseDate: work.releaseDate,
    studio: work.studio,
    label: work.label,
    series: work.series,
    rating: work.rating,
    actors: work.actors,
    tags: work.tags,
    coverUrl: work.coverUrl,
    sourceUrl: work.sourceUrl,
    localPosterUrl,
  };
}

function normalizeStoredCandidate(candidate) {
  const actors = (candidate.actors || [])
    .map((actor) => (typeof actor === "string" ? actor : actor?.name))
    .map((name) => String(name || "").trim())
    .filter(Boolean)
    .map((name) => ({ name }));
  const tags = [...new Set((candidate.tags || []).map(String).map((s) => s.trim()).filter(Boolean))];
  const sampleImages = [...new Set((candidate.sampleImages || []).map(String).filter(Boolean))].filter((url) => !isPlaceholderImageUrl(url));
  const stored = {
    source: String(candidate.source || ""),
    sourceName: String(candidate.sourceName || candidate.source || ""),
    externalId: String(candidate.externalId || ""),
    sourceUrl: String(candidate.sourceUrl || ""),
    // 商品编号末尾的销售介质后缀（ACM-022_DL、KKE0022_DVD 等）不进入番号本体。
    code: stripSalesSuffix(String(candidate.code || "")).toUpperCase(),
    title: String(candidate.title || "").trim(),
    originalTitle: String(candidate.originalTitle || candidate.title || "").trim(),
    plot: String(candidate.plot || "").trim(),
    releaseDate: candidate.releaseDate || null,
    runtime: Number.isFinite(Number(candidate.runtime)) && candidate.runtime !== null ? Number(candidate.runtime) : null,
    studio: String(candidate.studio || "").trim(),
    label: String(candidate.label || "").trim(),
    series: String(candidate.series || "").trim(),
    director: String(candidate.director || "").trim(),
    rating: Number.isFinite(Number(candidate.rating)) && candidate.rating !== null ? Number(candidate.rating) : null,
    coverUrl: isPlaceholderImageUrl(candidate.coverUrl) ? "" : String(candidate.coverUrl || ""),
    fanartUrl: isPlaceholderImageUrl(candidate.fanartUrl) ? "" : String(candidate.fanartUrl || ""),
    sampleImages,
    actors,
    tags,
    score: Number(Number(candidate.score || 0).toFixed(4)),
    reasons: Array.isArray(candidate.reasons) ? candidate.reasons.map(String) : [],
  };
  if (candidate.raw && typeof candidate.raw === "object") stored.raw = candidate.raw;
  return stored;
}

function guessImageExt(url) {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    if ([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"].includes(ext)) return ext === ".jpeg" ? ".jpg" : ext;
  } catch {
    // ignore
  }
  return ".jpg";
}

export class Service {
  constructor({ store, paths, http, providerFactory } = {}) {
    this.store = store;
    this.paths = paths;
    this.createProvider = providerFactory || createProviderById;
    this.fetchImpl = getUniversalFetch();
    this.http = http || new PoliteHttp({ delayMs: this.getSettings().requestDelayMs, fetchImpl: this.fetchImpl });
    this.openPath = openLocalPath;
    this.http.delayMs = this.getSettings().requestDelayMs;
    this.jobs = new Map();
    this.jobSeq = 0;
    this.jobChain = Promise.resolve();
    // 某些公共来源（如 GVDB）会临时 403/人机校验；短暂熔断，避免每个文件都重复等待并污染错误提示。
    this.providerCooldowns = new Map();
    // 跨搜索共享各 provider 的搜索结果/详情缓存；上下部与批量同番号文件可复用。
    this.providerCaches = new Map();
    this.posterExistenceCache = new Map();
    // GV WiKi 有每分钟搜索次数上限；用跨搜索的串行预约间隔，避免触发上限后整源被跳过。
    this.providerSearchNextAt = new Map();
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  getSettings() {
    const saved = this.store.getSetting("settings", {}) || {};
    const merged = deepMerge(DEFAULT_SETTINGS, saved);
    // 已下线的来源可能仍留在旧 settings 中（例如 comma_official）。
    // 读取时统一丢弃，保存时也不会再把它写回，兼容旧数据库和旧客户端。
    const knownProviderIds = new Set(listProviderInfo().map((provider) => provider.id));
    merged.providers = Object.fromEntries(
      Object.entries(merged.providers || {}).filter(([id]) => knownProviderIds.has(id)),
    );
    const knownGroupIds = new Set(listProviderGroups().map((group) => group.id));
    merged.providerGroups = Object.fromEntries(
      Object.entries(merged.providerGroups || {}).filter(([id]) => knownGroupIds.has(id)),
    );
    return merged;
  }

  getSettingsPayload() {
    const settings = this.getSettings();
    const providers = listProviderInfo().map((provider) => ({
      ...provider,
      enabled: settings.providers?.[provider.id]?.enabled !== false,
    }));
    const groups = listProviderGroups().map((group) => ({
      ...group,
      enabled: settings.providerGroups?.[group.id]?.enabled !== false,
    }));
    return { settings, providers, groups };
  }

  /**
   * 整理分组用的厂牌词表 + 系列→主厂牌映射（按厂牌出现次数取众数）。
   * - knownGroupLabels：库中出现过的厂牌/制作商名，用来识别 series 字段是否其实是厂牌名，
   *   也用来识别旧分组目录（如 KO VIDEO / SECRET FILM / S. STAR）。
   * - seriesLabelMap：同一系列里个别来源缺厂牌或挂在副厂牌时，仍归入系列的主厂牌目录。
   * 结果按 works 表的数量与最后更新时间缓存，写入新作品后自动失效。
   */
  getOrganizationVocabulary() {
    const stats = this.store.db.prepare("SELECT COUNT(*) AS n, MAX(updated_at) AS t FROM works").get();
    const cacheKey = `${stats?.n || 0}|${stats?.t || ""}`;
    if (this._organizationVocabulary && this._organizationVocabulary.cacheKey === cacheKey) {
      return this._organizationVocabulary;
    }
    const rows = this.store.db.prepare("SELECT DISTINCT label, studio FROM works").all();
    const known = new Set();
    for (const row of rows) {
      for (const value of [row.label, row.studio]) {
        const text = String(value || "").trim();
        if (text && text !== "-") known.add(text);
      }
    }
    const knownGroupLabels = [...known];
    // 同一分组/系列的多种写法按归一化键合并，统一使用库中出现最多的那一种作为目录名。
    const nameCounts = new Map();
    const countName = (value) => {
      const display = String(value || "").trim();
      if (!display || display === "-") return;
      const key = seriesGroupKey(display);
      if (!key) return;
      const bucket = nameCounts.get(key) || new Map();
      bucket.set(display, (bucket.get(display) || 0) + 1);
      nameCounts.set(key, bucket);
    };
    for (const row of rows) {
      countName(row.label);
      countName(row.studio);
    }
    for (const row of this.store.db.prepare("SELECT series FROM works").all()) countName(row.series);
    const groupNames = {};
    for (const [key, bucket] of nameCounts) {
      const [best] = [...bucket.entries()].sort(
        (a, b) => b[1] - a[1] || b[0].length - a[0].length || String(a[0]).localeCompare(String(b[0]), "ja"),
      );
      groupNames[key] = best[0];
    }
    const works = this.store.db.prepare("SELECT title, original_title, series, label FROM works").all();
    const buckets = new Map();
    const vocabulary = { knownGroupLabels, seriesFallback: "", groupNames };
    const seriesCounts = {};
    for (const work of works) {
      const seriesName = resolveFolderGroupName(work, "series", vocabulary);
      if (seriesName) {
        const seriesKey = seriesGroupKey(seriesName);
        if (seriesKey) seriesCounts[seriesKey] = (seriesCounts[seriesKey] || 0) + 1;
      }
      const label = String(work.label || "").trim();
      if (!label || label === "-") continue;
      const key = seriesGroupKey(seriesName);
      if (!key) continue;
      const bucket = buckets.get(key) || new Map();
      bucket.set(label, (bucket.get(label) || 0) + 1);
      buckets.set(key, bucket);
    }
    const seriesLabelMap = {};
    for (const [key, bucket] of buckets) {
      const [best] = [...bucket.entries()].sort(
        (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "ja"),
      );
      seriesLabelMap[key] = best[0];
    }
    this._organizationVocabulary = { cacheKey, knownGroupLabels, groupNames, seriesFallback: "", seriesLabelMap, seriesCounts };
    return this._organizationVocabulary;
  }

  /** 整理（分组文件夹）需要的设置：用户设置 + 厂牌词表 + 系列→厂牌映射。 */
  getOrganizationSettings(overrides = {}) {
    const settings = { ...this.getSettings(), ...overrides };
    const vocabulary = this.getOrganizationVocabulary();
    settings.knownGroupLabels = vocabulary.knownGroupLabels;
    settings.groupNames = vocabulary.groupNames;
    settings.seriesLabelMap = vocabulary.seriesLabelMap;
    settings.seriesCounts = vocabulary.seriesCounts;
    return settings;
  }

  updateSettings(patch) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw badRequest("设置格式无效");
    const current = this.getSettings();
    const clean = {};
    if (patch.providers && typeof patch.providers === "object" && !Array.isArray(patch.providers)) {
      clean.providers = {};
      for (const [id, value] of Object.entries(patch.providers)) {
        // 旧客户端可能继续提交已经下线的来源；忽略而不是阻断其他设置保存。
        if (!isKnownProvider(id)) continue;
        if (!value || typeof value !== "object") throw badRequest(`来源 ${id} 设置无效`);
        if (value.enabled !== undefined) {
          if (typeof value.enabled !== "boolean") throw badRequest("来源开关必须是布尔值");
          clean.providers[id] = { enabled: value.enabled };
        }
      }
    }
    if (patch.providerGroups && typeof patch.providerGroups === "object" && !Array.isArray(patch.providerGroups)) {
      clean.providerGroups = {};
      for (const [id, value] of Object.entries(patch.providerGroups)) {
        if (!isKnownProviderGroup(id)) throw badRequest(`未知数据来源分组：${id}`);
        if (!value || typeof value !== "object") throw badRequest(`来源分组 ${id} 设置无效`);
        if (value.enabled !== undefined) {
          if (typeof value.enabled !== "boolean") throw badRequest("来源分组总开关必须是布尔值");
          clean.providerGroups[id] = { enabled: value.enabled };
        }
      }
    }
    if (patch.requestDelayMs !== undefined) {
      const n = Number(patch.requestDelayMs);
      if (!Number.isFinite(n) || n < 300 || n > 5000) throw badRequest("请求间隔需在 300–5000 毫秒之间");
      clean.requestDelayMs = Math.round(n);
    }
    if (patch.localPort !== undefined) {
      const n = Number(patch.localPort);
      if (!Number.isInteger(n) || n < 1024 || n > 65535) throw badRequest("本地端口需在 1024–65535 之间");
      clean.localPort = n;
    }
    if (patch.gvwikiSearchIntervalMs !== undefined) {
      const n = Number(patch.gvwikiSearchIntervalMs);
      if (!Number.isFinite(n) || n < 3000 || n > 30000) throw badRequest("GV WiKi 搜索间隔需在 3000–30000 毫秒之间");
      clean.gvwikiSearchIntervalMs = Math.round(n);
    }
    if (patch.minAutoScore !== undefined) {
      const n = Number(patch.minAutoScore);
      if (!Number.isFinite(n) || n < 0.5 || n > 1) throw badRequest("自动选中阈值需在 0.5–1 之间");
      clean.minAutoScore = Math.round(n * 100) / 100;
    }
    for (const key of ["downloadPoster", "downloadFanart", "translateTags", "renameEnabled", "stripTitlePromotions", "moveEnabled", "folderPerWork", "folderSeriesSubfolder", "lanAccess"]) {
      if (patch[key] !== undefined) {
        if (typeof patch[key] !== "boolean") throw badRequest(`${key} 必须是布尔值`);
        clean[key] = patch[key];
      }
    }
    for (const [key, label] of [
      ["renameTemplate", "重命名模板"],
      ["folderTemplate", "作品文件夹模板"],
    ]) {
      if (patch[key] !== undefined) {
        if (typeof patch[key] !== "string") throw badRequest(`${label}必须是文本`);
        const value = patch[key].trim();
        if (value.length > 250) throw badRequest(`${label}过长（最多 250 个字符）`);
        clean[key] = value;
      }
    }
    if (patch.renameMaxLength !== undefined) {
      const n = Number(patch.renameMaxLength);
      if (!Number.isFinite(n) || n < 20 || n > 200) throw badRequest("重命名最大字符数需在 20–200 之间");
      clean.renameMaxLength = Math.round(n);
    }
    if (patch.ckDownloadLoginId !== undefined) {
      if (typeof patch.ckDownloadLoginId !== "string") throw badRequest("CK DOWNLOAD 登录 ID 必须是文本");
      const value = patch.ckDownloadLoginId.trim();
      if (value.length > 200) throw badRequest("CK DOWNLOAD 登录 ID 过长（最多 200 个字符）");
      clean.ckDownloadLoginId = value;
    }
    if (patch.ckDownloadPassword !== undefined) {
      if (typeof patch.ckDownloadPassword !== "string") throw badRequest("CK DOWNLOAD 登录密码必须是文本");
      if (patch.ckDownloadPassword.length > 500) throw badRequest("CK DOWNLOAD 登录密码过长（最多 500 个字符）");
      clean.ckDownloadPassword = patch.ckDownloadPassword;
    }
    if (patch.moveToDir !== undefined) {
      if (typeof patch.moveToDir !== "string") throw badRequest("移动目标目录必须是路径文本");
      const value = patch.moveToDir.trim();
      if (value.length > 1000) throw badRequest("移动目标目录路径过长");
      clean.moveToDir = value;
    }
    if (patch.folderGroupBy !== undefined) {
      const value = String(patch.folderGroupBy || "none");
      if (!FOLDER_GROUP_MODES.includes(value)) throw badRequest("上级分组方式只能是 none / label / studio / codeSeries / series");
      clean.folderGroupBy = value;
      // 旧版的单级分组设置同时写成层级列表，新版的 folderGroupPath 是层级来源。
      clean.folderGroupPath = value === "none" ? [] : [value];
    }
    if (patch.folderGroupPath !== undefined) {
      if (!Array.isArray(patch.folderGroupPath)) throw badRequest("文件夹分类层级必须是数组");
      const levels = [];
      for (const item of patch.folderGroupPath) {
        const value = String(item || "");
        if (!value || value === "none") continue;
        if (!FOLDER_GROUP_LEVELS.includes(value)) {
          throw badRequest("文件夹分类层级只能是 studio / label / series / codeSeries");
        }
        if (!levels.includes(value)) levels.push(value);
      }
      if (levels.length > 3) throw badRequest("文件夹分类最多三层（" + FOLDER_GROUP_LEVELS.join(" / ") + "）");
      clean.folderGroupPath = levels;
      clean.folderGroupBy = levels[0] || "none";
      clean.folderSeriesSubfolder = levels.slice(1).includes("series");
    }
    const merged = deepMerge(current, clean);
    if (merged.renameEnabled && !String(merged.renameTemplate || "").trim()) throw badRequest("已启用重命名，请填写重命名模板");
    if (merged.folderPerWork && !String(merged.folderTemplate || "").trim()) throw badRequest("已启用作品文件夹，请填写文件夹模板");
    if (merged.moveEnabled && !String(merged.moveToDir || "").trim()) throw badRequest("已启用移动文件，请先设置移动目标目录");
    this.store.setSetting("settings", merged);
    this.providerCooldowns.clear();
    this.http.delayMs = merged.requestDelayMs;
    this.store.addOperation("settings", "更新刮削设置", null, {
      localPort: merged.localPort,
      requestDelayMs: merged.requestDelayMs,
      minAutoScore: merged.minAutoScore,
      renameEnabled: merged.renameEnabled,
      moveEnabled: merged.moveEnabled,
      folderPerWork: merged.folderPerWork,
    });
    return this.getSettingsPayload();
  }

  // ---------------------------------------------------------------------------
  // Roots / scan
  // ---------------------------------------------------------------------------

  serializeRoot(root) {
    let exists = false;
    try {
      exists = fs.statSync(root.path).isDirectory();
    } catch {
      exists = false;
    }
    const videoCount = this.store.db.prepare("SELECT COUNT(*) AS n FROM files WHERE root_id = ?").get(root.id).n;
    return {
      id: root.id,
      path: root.path,
      exists,
      videoCount,
      lastScanAt: root.last_scan_at || null,
      createdAt: root.created_at,
    };
  }

  listRoots() {
    return this.store.db.prepare("SELECT * FROM roots ORDER BY id ASC").all().map((r) => this.serializeRoot(r));
  }

  async addRoot(inputPath) {
    let raw = typeof inputPath === "string" ? inputPath.trim() : "";
    if (raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))) {
      raw = raw.slice(1, -1).trim();
    }
    if (!raw) throw badRequest("请输入媒体目录路径");
    const resolved = path.resolve(raw);
    let stat;
    try {
      stat = await fsp.stat(resolved);
    } catch {
      throw badRequest(`目录不存在或无法访问：${resolved}`);
    }
    if (!stat.isDirectory()) throw badRequest(`路径不是目录：${resolved}`);
    let row = this.store.db.prepare("SELECT * FROM roots WHERE path = ? COLLATE NOCASE").get(resolved);
    if (!row) {
      try {
        const info = this.store.db.prepare("INSERT INTO roots(path, created_at) VALUES (?, ?)").run(resolved, nowIso());
        row = this.store.db.prepare("SELECT * FROM roots WHERE id = ?").get(Number(info.lastInsertRowid));
        this.store.addOperation("root", `添加媒体目录：${resolved}`, null, { rootId: row.id });
      } catch (error) {
        if (!String(error.message).includes("UNIQUE")) throw error;
        row = this.store.db.prepare("SELECT * FROM roots WHERE path = ? COLLATE NOCASE").get(resolved);
      }
    }
    return this.serializeRoot(row);
  }

  removeRoot(id) {
    const rootId = Number(id);
    const row = this.store.db.prepare("SELECT * FROM roots WHERE id = ?").get(rootId);
    if (!row) throw notFound("媒体目录不存在");
    this.store.db.prepare("DELETE FROM roots WHERE id = ?").run(rootId);
    this.store.addOperation("root", `移除媒体目录索引：${row.path}`, null, { rootId });
    return { ok: true };
  }

  _newJob(type, message) {
    const job = {
      id: `job_${crypto.randomBytes(4).toString("hex")}`,
      type,
      status: "queued",
      total: 0,
      processed: 0,
      succeeded: 0,
      noResult: 0,
      failed: 0,
      skipped: 0,
      current: "",
      currentFileId: null,
    message,
    errors: [],
    verification: [],
      startedAt: null,
      finishedAt: null,
      createdAt: nowIso(),
      result: null,
      cancelRequested: false,
      _seq: ++this.jobSeq,
    };
    this.jobs.set(job.id, job);
    this._pruneJobs();
    return job;
  }

  _pruneJobs() {
    if (this.jobs.size <= 80) return;
    const finished = [...this.jobs.values()]
      .filter((j) => !["queued", "running"].includes(j.status))
      .sort((a, b) => a._seq - b._seq);
    for (const job of finished) {
      if (this.jobs.size <= 60) break;
      this.jobs.delete(job.id);
    }
  }

  _publicJob(job) {
    if (!job) return null;
    const { _seq, ...rest } = job;
    return rest;
  }

  _enqueue(job, task) {
    const run = this.jobChain.then(async () => {
      if (job.cancelRequested) {
        job.status = "cancelled";
        job.message = "任务已取消";
        job.finishedAt = nowIso();
        return;
      }
      job.status = "running";
      job.startedAt = nowIso();
      try {
        job.result = await task(job);
        job.status = job.cancelRequested ? "cancelled" : "done";
        if (job.cancelRequested && !job.message.includes("取消")) job.message = `任务已取消，${job.message}`;
      } catch (error) {
        job.status = "failed";
        job.message = error.message || "任务执行失败";
        job.errors.push({ fileId: null, filename: null, message: job.message });
      } finally {
        job.current = "";
        job.finishedAt = nowIso();
      }
    });
    this.jobChain = run.catch(() => {});
    return run;
  }

  getJob(id) {
    const job = this.jobs.get(String(id));
    if (!job) throw notFound("任务不存在或已过期");
    return this._publicJob(job);
  }

  listJobs(limit = 20) {
    return [...this.jobs.values()]
      .sort((a, b) => b._seq - a._seq)
      .slice(0, Math.max(1, Math.min(100, Number(limit) || 20)))
      .map((job) => this._publicJob(job));
  }

  cancelJob(id) {
    const job = this.jobs.get(String(id));
    if (!job) throw notFound("任务不存在或已过期");
    if (["queued", "running"].includes(job.status)) job.cancelRequested = true;
    return this._publicJob(job);
  }

  startScan(rootId = null) {
    let roots;
    if (rootId !== null && rootId !== undefined && rootId !== "") {
      const row = this.store.db.prepare("SELECT * FROM roots WHERE id = ?").get(Number(rootId));
      if (!row) throw notFound("媒体目录不存在");
      roots = [row];
    } else {
      roots = this.store.db.prepare("SELECT * FROM roots ORDER BY id ASC").all();
    }
    if (!roots.length) throw badRequest("请先添加至少一个媒体目录");
    const job = this._newJob("scan", "准备扫描媒体目录…");
    this._enqueue(job, async (j) => {
      j.message = `正在扫描 ${roots.length} 个目录…`;
      const totals = await scanRoots(this.store, roots, {
        isCancelled: () => j.cancelRequested,
        onProgress: (event) => {
          if (event.type === "found") {
            j.total = event.total;
            j.current = event.current || "";
          } else if (event.type === "processed") {
            j.processed += 1;
            if (event.outcome === "added" || event.outcome === "updated") j.succeeded += 1;
            else if (event.outcome === "skipped") j.skipped += 1;
          } else if (event.type === "error") {
            j.failed += 1;
            j.errors.push({ fileId: null, filename: event.current || null, message: event.error });
          }
        },
      });
      j.total = totals.found;
      j.succeeded = totals.added + totals.updated;
      j.skipped = totals.skipped;
      j.failed = totals.errors;
      j.message = "扫描完成，正在读取影片时长…";
      const duration = await this._probeMissingDurations({
        isCancelled: () => j.cancelRequested,
        onProgress: (event) => {
          if (event.type === "duration") j.current = event.current || "";
        },
      });
      const durationText = duration.total ? `；时长读取 ${duration.probed}/${duration.total}` : "";
      const msg = `扫描完成：新增 ${totals.added}，更新 ${totals.updated}，跳过 ${totals.skipped}，失效移除 ${totals.removed}${durationText}`;
      j.message = j.cancelRequested ? `扫描已取消；已处理：新增 ${totals.added}，更新 ${totals.updated}，跳过 ${totals.skipped}` : msg;
      this.store.addOperation("scan", j.message, null, { totals, duration, rootIds: roots.map((r) => r.id) });
      return totals;
    });
    return this._publicJob(job);
  }

  startCleanupOrphans() {
    const roots = this.store.db.prepare("SELECT * FROM roots ORDER BY id ASC").all();
    if (!roots.length) throw badRequest("请先添加至少一个媒体目录");
    const job = this._newJob("cleanup", "准备扫描无主 NFO / 封面…");
    this._enqueue(job, async (j) => {
      j.message = `正在扫描 ${roots.length} 个媒体目录中的无主 NFO / 封面…`;
      const referenced = new Set();
      const fileRows = this.store.db.prepare("SELECT path, nfo_path, poster_path, fanart_path FROM files").all();
      for (const row of fileRows) {
        for (const value of [row.path, row.nfo_path, row.poster_path, row.fanart_path]) {
          if (value) referenced.add(fsPathKey(value));
        }
      }
      const orphans = [];
      const seenOrphans = new Set();
      const errors = [];
      let scannedDirs = 0;
      const stack = roots.map((root) => root.path).filter(Boolean);
      while (stack.length) {
        if (j.cancelRequested) break;
        const dir = stack.pop();
        let entries;
        try {
          entries = await fsp.readdir(dir, { withFileTypes: true });
        } catch (error) {
          errors.push({ fileId: null, filename: dir, message: `无法读取目录：${error.message || error}` });
          continue;
        }
        scannedDirs += 1;
        const videoBases = new Set();
        const sidecars = [];
        const childDirs = [];
        for (const entry of entries) {
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            childDirs.push(path.join(dir, entry.name));
            continue;
          }
          if (!entry.isFile()) continue;
          const ext = path.extname(entry.name).toLowerCase();
          if (VIDEO_EXTENSIONS.has(ext)) {
            videoBases.add(entry.name.slice(0, -ext.length).toLowerCase());
            continue;
          }
          const sidecar = sidecarOwnerBase(entry.name);
          if (sidecar && sidecar.base) sidecars.push({ ...sidecar, path: path.join(dir, entry.name) });
        }
        for (const sidecar of sidecars) {
          const key = fsPathKey(sidecar.path);
          if (referenced.has(key)) continue;
          if (videoBases.has(sidecar.base.toLowerCase())) continue;
          if (seenOrphans.has(key)) continue;
          seenOrphans.add(key);
          orphans.push(sidecar.path);
        }
        for (const child of childDirs) stack.push(child);
      }

      j.total = orphans.length;
      j.processed = 0;
      j.succeeded = 0;
      j.failed = 0;
      let bytesFreed = 0;
      const removedFiles = [];
      for (const target of orphans) {
        if (j.cancelRequested) break;
        j.current = target;
        j.message = `正在清理无主 NFO / 封面（${j.processed + 1}/${j.total}）…`;
        try {
          const stat = await fsp.stat(target).catch(() => null);
          await fsp.rm(target, { force: true });
          bytesFreed += Number(stat?.size || 0);
          j.succeeded += 1;
          removedFiles.push(target);
        } catch (error) {
          j.failed += 1;
          j.errors.push({ fileId: null, filename: target, message: `删除失败：${error.message || error}` });
        } finally {
          j.processed += 1;
        }
      }
      const removedDirs = [];
      const removedJunk = [];
      let failedDirs = 0;
      async function pruneEmptyDirs(dir, isRoot = false) {
        let entries;
        try {
          entries = await fsp.readdir(dir, { withFileTypes: true });
        } catch (error) {
          if (error?.code !== "ENOENT") {
            failedDirs += 1;
            errors.push({ fileId: null, filename: dir, message: `无法读取待清理目录：${error.message || error}` });
          }
          return false;
        }
        for (const entry of entries) {
          if (j.cancelRequested) return false;
          if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
          await pruneEmptyDirs(path.join(dir, entry.name), false);
          if (j.cancelRequested) return false;
        }
        if (j.cancelRequested || isRoot) return false;
        let remaining;
        try {
          remaining = await fsp.readdir(dir, { withFileTypes: true });
        } catch (error) {
          if (error?.code !== "ENOENT") {
            failedDirs += 1;
            errors.push({ fileId: null, filename: dir, message: `无法读取待清理目录：${error.message || error}` });
          }
          return false;
        }
        const removeDir = async () => {
          try {
            await fsp.rmdir(dir);
            removedDirs.push(dir);
            return true;
          } catch (error) {
            if (error?.code !== "ENOENT" && error?.code !== "ENOTEMPTY") {
              failedDirs += 1;
              errors.push({ fileId: null, filename: dir, message: `删除空文件夹失败：${error.message || error}` });
            }
            return false;
          }
        };
        if (!remaining.length) return removeDir();
        // 目录里只剩系统缓存/缩略图（Thumbs.db、desktop.ini、.DS_Store…）时，先删这些杂项再移除目录。
        if (!remaining.every((entry) => entry.isFile() && isJunkFileName(entry.name))) return false;
        let junkFailed = false;
        for (const entry of remaining) {
          const target = path.join(dir, entry.name);
          try {
            const stat = await fsp.stat(target).catch(() => null);
            await fsp.rm(target, { force: true });
            bytesFreed += Number(stat?.size || 0);
            removedJunk.push(target);
          } catch (error) {
            junkFailed = true;
            failedDirs += 1;
            errors.push({ fileId: null, filename: target, message: `删除系统缓存文件失败：${error.message || error}` });
          }
        }
        if (junkFailed) return false;
        return removeDir();
      }
      if (!j.cancelRequested) {
        j.message = "正在清理空文件夹…";
        for (const root of roots) {
          if (j.cancelRequested) break;
          await pruneEmptyDirs(root.path, true);
        }
      }
      for (const error of errors) j.errors.push(error);
      const outcome = {
        roots: roots.length,
        scannedDirs,
        orphanCandidates: orphans.length,
        removed: j.succeeded,
        failed: j.failed,
        bytesFreed,
        removedFiles: removedFiles.slice(0, 200),
        removedFolders: removedDirs.length,
        failedFolders: failedDirs,
        removedFolderPaths: removedDirs.slice(0, 200),
        removedJunkFiles: removedJunk.length,
        removedJunkPaths: removedJunk.slice(0, 200),
      };
      j.message = j.cancelRequested
        ? `无主文件清理已取消：已删除 ${j.succeeded} 个文件、${removedDirs.length} 个空文件夹（含清除 ${removedJunk.length} 个 Thumbs.db 等系统缓存），剩余 ${Math.max(0, j.total - j.processed)} 个文件`
        : `无主文件清理完成：删除 ${j.succeeded} 个文件、${removedDirs.length} 个空文件夹（含清除 ${removedJunk.length} 个 Thumbs.db 等系统缓存），失败 ${j.failed} 个文件，释放 ${bytesFreed} 字节`;
      this.store.addOperation("cleanup", j.message, null, outcome);
      return outcome;
    });
    return this._publicJob(job);
  }

  // ---------------------------------------------------------------------------
  // Files / candidates
  // ---------------------------------------------------------------------------

  _localizeTagsEnabled() {
    return this.getSettings().translateTags !== false;
  }

  _localizeWork(work) {
    if (!work) return work;
    const clean = sanitizeWorkImages(work);
    const localized = this._localizeTagsEnabled() ? localizeWorkTags(clean) : clean;
    return this._attachActorImages(localized);
  }

  /** 演员名 → 头像地址（来自 actor_images 表，按表内容变化自动刷新缓存）。 */
  _actorImageMap() {
    const stats = this.store.db.prepare("SELECT COUNT(*) AS n, MAX(updated_at) AS t FROM actor_images").get();
    const key = `${stats?.n || 0}|${stats?.t || ""}`;
    if (this._actorImageCache && this._actorImageCache.key === key) return this._actorImageCache.map;
    const map = new Map();
    for (const row of this.store.db.prepare("SELECT name, avatar_url FROM actor_images").all()) {
      const name = String(row.name || "").trim();
      const url = String(row.avatar_url || "").trim();
      if (name && url && !map.has(name)) map.set(name, url);
    }
    this._actorImageCache = { key, map };
    return map;
  }

  /** 给作品演员补上 thumb（刮到的演员海报），写 NFO 时进 <actor><thumb>。 */
  _attachActorImages(work) {
    if (!work || !Array.isArray(work.actors) || !work.actors.length) return work;
    const map = this._actorImageMap();
    if (!map.size) return work;
    let changed = false;
    const actors = work.actors.map((actor) => {
      const name = typeof actor === "string" ? actor : actor?.name || "";
      const thumb = map.get(String(name).trim()) || "";
      if (!thumb) return actor;
      if (actor && typeof actor === "object" && actor.thumb === thumb) return actor;
      changed = true;
      return { ...(actor && typeof actor === "object" ? actor : { name: String(name).trim() }), thumb };
    });
    return changed ? { ...work, actors } : work;
  }

  _localizeCandidate(candidate) {
    if (!candidate) return candidate;
    const clean = sanitizeWorkImages(candidate);
    if (!this._localizeTagsEnabled()) return clean;
    return localizeCandidateTags(clean);
  }

  _posterExists(row) {
    if (!row.poster_written || !row.poster_path) return false;
    const cached = this.posterExistenceCache.get(row.poster_path);
    if (cached && cached.expiresAt > Date.now()) return cached.exists;
    const exists = fs.existsSync(row.poster_path);
    this.posterExistenceCache.set(row.poster_path, { exists, expiresAt: Date.now() + 30 * 1000 });
    if (this.posterExistenceCache.size > 1000) {
      const oldest = this.posterExistenceCache.keys().next().value;
      this.posterExistenceCache.delete(oldest);
    }
    return exists;
  }

  _fileSummary(row, workCache = null) {
    const posterExists = this._posterExists(row);
    const localPosterUrl = posterExists ? `/api/poster/${row.id}` : null;
    const customCoverExists = Boolean(row.custom_cover_path && fs.existsSync(row.custom_cover_path));
    const customCoverUrl = customCoverExists
      ? `/api/custom-cover/${row.id}?v=${encodeURIComponent(row.updated_at || "")}`
      : null;
    const part = parseFilename(row.filename || row.path).part || null;
    const rawWork = row.matched_work_id
      ? (workCache ? workCache.get(row.matched_work_id) || null : this.store.getWork(row.matched_work_id))
      : null;
    const work = this._localizeWork(rawWork);
    const candidates = safeJsonArray(row.candidates_json);
    return {
      id: row.id,
      filename: row.filename,
      path: row.path,
      dir: row.dir,
      ext: row.ext,
      size: Number(row.size || 0),
      durationSeconds: row.duration_seconds === null || row.duration_seconds === undefined ? null : Number(row.duration_seconds),
      code: row.code || "",
      parsedTitle: row.parsed_title || "",
      parsedActors: safeJsonArray(row.parsed_actors_json),
      part,
      status: row.match_status,
      confidence: Number(row.confidence || 0),
      candidateCount: candidates.length,
      error: row.error || null,
      nfoWritten: Boolean(row.nfo_written),
      posterWritten: posterExists,
      localPosterUrl,
      customCoverUrl,
      work: workToSummary(work, localPosterUrl),
      updatedAt: row.updated_at,
      scannedAt: row.scanned_at,
    };
  }

  getFileRow(id) {
    const row = this.store.db.prepare("SELECT * FROM files WHERE id = ?").get(Number(id));
    if (!row) throw notFound("文件记录不存在");
    return row;
  }

  async ensureFileDuration(id) {
    const row = this.getFileRow(id);
    if (row.duration_seconds !== null && row.duration_seconds !== undefined) return Number(row.duration_seconds);
    const seconds = await probeDurationSeconds(row.path);
    const value = seconds && seconds > 0 ? Math.round(seconds) : 0;
    this.store.db.prepare("UPDATE files SET duration_seconds = ? WHERE id = ?").run(value, row.id);
    return value;
  }

  async _probeMissingDurations({ isCancelled = () => false, onProgress = () => {}, concurrency = 2 } = {}) {
    const rows = this.store.db.prepare("SELECT id, path FROM files WHERE duration_seconds IS NULL").all();
    let next = 0;
    let probed = 0;
    let failed = 0;
    const worker = async () => {
      for (;;) {
        if (isCancelled()) return;
        const row = rows[next];
        next += 1;
        if (!row) return;
        const seconds = await probeDurationSeconds(row.path);
        const value = seconds && seconds > 0 ? Math.round(seconds) : 0;
        this.store.db.prepare("UPDATE files SET duration_seconds = ? WHERE id = ?").run(value, row.id);
        if (value > 0) probed += 1;
        else failed += 1;
        onProgress({ type: "duration", current: path.basename(row.path), outcome: value > 0 ? "ok" : "failed" });
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()));
    return { total: rows.length, probed, failed };
  }

  async openFileTarget(id, target = "file") {
    const row = this.getFileRow(id);
    const kind = String(target || "file").toLowerCase();
    if (kind !== "file" && kind !== "folder") throw badRequest("打开目标只能是 file 或 folder");
    const chosen = kind === "folder" ? path.dirname(row.path) : row.path;
    if (!fs.existsSync(chosen)) {
      if (kind === "folder") throw new AppError(409, "FOLDER_MISSING", "影片所在文件夹不存在或已被移动");
      throw new AppError(409, "FILE_MISSING", "影片文件不存在或已被移动");
    }
    await this.openPath(chosen, kind === "folder" ? { activate: true } : undefined);
    return { ok: true, target: kind, path: chosen };
  }

  listFiles({ status = "all", q = "", rootId = null, cover = "", limit = 50, offset = 0 } = {}) {
    const lim = Math.max(1, Math.min(200, Number(limit) || 50));
    const off = Math.max(0, Number(offset) || 0);
    const where = [];
    const params = [];
    const statusRaw = String(status || "all").trim();
    if (statusRaw && statusRaw !== "all") {
      const statuses = statusRaw.split(",").map((s) => s.trim()).filter(Boolean);
      for (const s of statuses) {
        if (!FILE_STATUSES.has(s)) throw badRequest(`未知文件状态：${s}`);
      }
      if (statuses.length) {
        where.push(`f.match_status IN (${statuses.map(() => "?").join(",")})`);
        params.push(...statuses);
      }
    }
    if (rootId !== null && rootId !== undefined && rootId !== "") {
      where.push("f.root_id = ?");
      params.push(Number(rootId));
    }
    const query = String(q || "").trim();
    if (query) {
      const like = `%${query}%`;
      where.push("(f.filename LIKE ? OR f.code LIKE ? OR f.parsed_title LIKE ? OR w.title LIKE ? OR w.original_title LIKE ? OR w.actors_json LIKE ?)");
      params.push(like, like, like, like, like, like);
    }
    const coverRaw = String(cover || "").trim().toLowerCase();
    if (coverRaw && !["missing", "present"].includes(coverRaw)) throw badRequest("封面筛选只能是 missing 或 present");
    const hasCoverSql =
      "((f.poster_written = 1 AND f.poster_path IS NOT NULL AND TRIM(f.poster_path) <> '') OR (w.cover_url IS NOT NULL AND TRIM(w.cover_url) <> ''))";
    if (coverRaw === "missing") where.push(`NOT ${hasCoverSql}`);
    if (coverRaw === "present") where.push(hasCoverSql);
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = this.store.db
      .prepare(`SELECT COUNT(*) AS n FROM files f LEFT JOIN works w ON w.id = f.matched_work_id ${whereSql}`)
      .get(...params).n;
    const rows = this.store.db
      .prepare(
        `SELECT f.* FROM files f LEFT JOIN works w ON w.id = f.matched_work_id
         ${whereSql}
         ORDER BY f.updated_at DESC, f.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, lim, off);
    const workIds = [...new Set(rows.map((row) => row.matched_work_id).filter((id) => id))];
    const workCache = new Map();
    if (workIds.length) {
      const workRows = this.store.db
        .prepare(`SELECT * FROM works WHERE id IN (${workIds.map(() => "?").join(",")})`)
        .all(...workIds);
      for (const work of workRows) workCache.set(work.id, workRowToPublic(work));
    }
    return { total, limit: lim, offset: off, files: rows.map((row) => this._fileSummary(row, workCache)) };
  }

  getFileDetail(id) {
    const row = this.getFileRow(id);
    const file = this._fileSummary(row);
    const candidates = safeJsonArray(row.candidates_json).map((candidate) => this._localizeCandidate(candidate));
    const work = row.matched_work_id ? this._localizeWork(this.store.getWork(row.matched_work_id)) : null;
    if (work) work.localPosterUrl = file.customCoverUrl || file.localPosterUrl;
    const selectedIndex = work
      ? candidates.findIndex((c) => c.source === work.source && c.externalId === work.externalId)
      : -1;
    let nfoPreview = null;
    if (work) {
      let base = row.path.slice(0, row.path.length - row.ext.length);
      if (row.match_status === "ready") {
        try {
          const plan = buildOrganizationPlan({ row, work, settings: this.getOrganizationSettings() });
          base = plan.targetPath.slice(0, plan.targetPath.length - row.ext.length);
        } catch {
          // 未配置完整时预览保持当前文件名；真正应用时会给出明确配置错误。
        }
      }
      let posterFilename = null;
      let fanartFilename = null;
      if (row.poster_written && row.poster_path) {
        posterFilename = path.basename(row.poster_path);
      } else if (row.match_status === "ready") {
        const settings = this.getSettings();
        if (settings.downloadPoster && row.custom_cover_path && fs.existsSync(row.custom_cover_path)) {
          posterFilename = `${path.basename(base)}-poster${path.extname(row.custom_cover_path)}`;
        } else if (settings.downloadPoster && work.coverUrl) {
          posterFilename = `${path.basename(base)}-poster${guessImageExt(work.coverUrl)}`;
        }
        if (settings.downloadFanart) {
          const fanartUrl = work.fanartUrl || (work.sampleImages || []).find((u) => u && u !== work.coverUrl) || "";
          if (fanartUrl) fanartFilename = `${path.basename(base)}-fanart${guessImageExt(fanartUrl)}`;
        }
      }
      if (row.fanart_written && row.fanart_path) fanartFilename = path.basename(row.fanart_path);
      nfoPreview = buildNfo(work, { posterFilename, fanartFilename, groupSettings: this.getOrganizationSettings() });
    }
    return { file, candidates, work, nfoPreview };
  }

  async setCustomCover(id, dataUrl) {
    const row = this.getFileRow(id);
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(String(dataUrl || "").trim());
    if (!match) throw badRequest("请选择有效的图片文件");
    const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (!buffer.length) throw badRequest("图片内容为空");
    if (buffer.length > 10 * 1024 * 1024) throw badRequest("图片过大（最多 10MB）");
    const type = normalizeImageContentType("", buffer);
    const ext = CUSTOM_COVER_MIME_EXT[type];
    if (!ext || type === "image/svg+xml") throw badRequest("仅支持 JPEG、PNG、WebP、GIF、AVIF 图片");
    const dir = this.paths.customCoversDir || path.join(this.paths.dataDir, "custom-covers");
    await fsp.mkdir(dir, { recursive: true });
    const target = path.join(dir, `file-${row.id}-${Date.now()}${ext}`);
    await fsp.writeFile(target, buffer);
    this.store.db.prepare("UPDATE files SET custom_cover_path = ?, updated_at = ? WHERE id = ?").run(target, nowIso(), row.id);
    if (row.custom_cover_path && row.custom_cover_path !== target) {
      await fsp.rm(row.custom_cover_path, { force: true }).catch(() => {});
    }
    this.store.addOperation("cover", `上传自定义封面：${row.filename}`, row.id, { customCover: true });
    return this.getFileDetail(row.id);
  }

  async clearCustomCover(id) {
    const row = this.getFileRow(id);
    const oldPath = row.custom_cover_path;
    this.store.db.prepare("UPDATE files SET custom_cover_path = NULL, updated_at = ? WHERE id = ?").run(nowIso(), row.id);
    if (oldPath) await fsp.rm(oldPath, { force: true }).catch(() => {});
    this.store.addOperation("cover", `清除自定义封面：${row.filename}`, row.id, { customCover: false });
    return this.getFileDetail(row.id);
  }

  _queriesFor(parsed, explicitQuery) {
    if (explicitQuery && String(explicitQuery).trim()) {
      const raw = String(explicitQuery).trim();
      return isCodeLike(raw) ? codeQueryVariants(raw) : [raw];
    }
    const queries = [];
    if (parsed.code) queries.push(...codeQueryVariants(parsed.code));
    const title = String(parsed.title || "").trim();
    if (title && title.toLowerCase() !== String(parsed.code || "").toLowerCase()) {
      for (const variant of titleSearchVariants(title)) {
        const value = variant.length > 100 ? variant.slice(0, 100) : variant;
        if (value && !queries.includes(value)) queries.push(value);
      }
    }
    // 去重并限制关键词数量，避免异常文件名触发过量来源请求。
    return [...new Set(queries.filter(Boolean))].slice(0, 12);
  }

  _providerCache(providerId) {
    if (!this.providerCaches.has(providerId)) {
      this.providerCaches.set(
        providerId,
        new TtlMap({ ttlMs: PROVIDER_CACHE_TTL_MS, maxSize: PROVIDER_CACHE_MAX_ENTRIES }),
      );
    }
    return this.providerCaches.get(providerId);
  }

  _providerAuthOptions(settings = this.getSettings()) {
    return {
      loginId: String(settings.ckDownloadLoginId || process.env.CK_DOWNLOAD_LOGIN_ID || "").trim(),
      password: String(settings.ckDownloadPassword || process.env.CK_DOWNLOAD_PASSWORD || ""),
    };
  }

  async imageRequestHeaders(url) {
    try {
      const host = new URL(String(url)).hostname.toLowerCase();
      if (!host.endsWith("ck-download.com")) return {};
      const settings = this.getSettings();
      const provider = this.createProvider("ck_download", {
        delayMs: settings.requestDelayMs,
        fetchImpl: this.fetchImpl,
        cache: this._providerCache("ck_download"),
        ...this._providerAuthOptions(settings),
      });
      const authHeaders = typeof provider.getAuthHeaders === "function" ? await provider.getAuthHeaders() : {};
      return {
        Referer: "https://www.ck-download.com/",
        ...authHeaders,
      };
    } catch {
      return {};
    }
  }

  _queriesForProvider(providerId, queries, providerInfo) {
    const info = providerInfo || listProviderInfo().find((item) => item.id === providerId);
    if (!info) return queries;
    const prefixes = routeMeta(info).prefixes;
    const ranked = queries.map((query, index) => {
      let priority = 3;
      if (isCodeLike(query)) {
        const normalized = cleanCode(query).replace(/[^A-Z0-9]/g, "");
        const matched = prefixes.some((prefix) => normalized === prefix || normalized.startsWith(prefix));
        if (!prefixes.length || matched) {
          // 各站检索索引普遍按带连字符的官方写法建立（ACM-022、KPP-1132、GV-…），
          // 带连字符的写法排在任何紧凑写法之前，对所有来源生效。
          priority = query.includes("-") ? 0 : 1;
          if (info.kind === "official" && normalized.startsWith("K")) priority -= 1;
        } else if (query.includes("-")) {
          // 未登记前缀的连字符写法仍排在标题之前。
          priority = 2;
        }
      } else {
        priority = 2;
      }
      return { query, index, priority };
    });
    // 官方厂牌优先尝试其现行 K 前缀，再尝试旧前缀；标题回退保持在代码变体之后。
    return ranked.sort((a, b) => a.priority - b.priority || a.index - b.index).map((item) => item.query);
  }

  _providerCooldownActive(providerId) {
    const until = this.providerCooldowns.get(providerId) || 0;
    if (until <= Date.now()) {
      if (until) this.providerCooldowns.delete(providerId);
      return false;
    }
    return true;
  }

  async _throttleProviderSearch(providerId) {
    if (providerId !== "gvwiki") return;
    const interval = Number(this.getSettings().gvwikiSearchIntervalMs) || 0;
    if (interval <= 0) return;
    const now = Date.now();
    const reservedAt = Math.max(now, this.providerSearchNextAt.get(providerId) || 0);
    // 先预约下一个时间槽再等待，多个并发搜索/批量文件不会同时穿透限速。
    this.providerSearchNextAt.set(providerId, reservedAt + interval);
    if (reservedAt > now) await new Promise((resolve) => setTimeout(resolve, reservedAt - now));
  }

  _markProviderFailure(providerId, error) {
    const status = Number(error?.status || 0);
    const message = String(error?.message || error || "");
    const blocked =
      error?.code === "GVDB_BLOCKED" ||
      status === 403 ||
      status === 429 ||
      status === 503 ||
      /HTTP\s+(?:403|429|503)\b|Imunify360|bot-protection|少々お待ち|Just a moment|人机校验|検索回数|上限に達|レート制限|rate limit/i.test(message);
    if (!blocked) return false;
    const cooldownMs = status === 429 ? 2 * 60 * 1000 : 5 * 60 * 1000;
    this.providerCooldowns.set(providerId, Date.now() + cooldownMs);
    return true;
  }

  async _searchProvider(provider, queries, parsed, minScore) {
    let lastError = null;
    const providerId = provider.info?.id || "";
    let collected = [];
    const mergeRanked = (ranked) => {
      if (!ranked.length) return collected;
      collected = dedupeCandidates([...collected, ...ranked]).sort(
        (a, b) => Number(b.score || 0) - Number(a.score || 0),
      );
      return collected;
    };
    const fileCodeQueries = new Set(parsed?.code ? codeQueryVariants(parsed.code) : []);
    const fileCodeParts = parsed?.code ? codeParts(parsed.code) : null;
    const fileCodePrefixes = new Set(parsed?.code ? codePrefixVariants(parsed.code) : []);
    // 文件名只有番号、没有实质标题时，官方站点按旧番号搜索返回的新番号（如 KUR137 → KKUR137）
    // 应视为同一作品；仅在站点确实接受了文件番号的查询时放宽。
    const allowRelaxedCode =
      Boolean(parsed?.code) &&
      fileCodeQueries.size > 0 &&
      (!parsed.title || isCodeLike(parsed.title));
    for (const query of queries) {
      let works;
      try {
        await this._throttleProviderSearch(providerId);
        works = await provider.search(query, {
          limit: isCodeLike(query) ? CODE_SEARCH_RESULT_LIMIT : SEARCH_RESULT_LIMIT,
        });
      } catch (error) {
        lastError = error;
        break; // 网络/来源级错误不换关键词重试，避免放大请求。
      }
      const withSource = (Array.isArray(works) ? works : []).map((work) => ({
        ...work,
        source: work.source || provider.info.id,
        sourceName: provider.info.name,
      }));
      let ranked = rankCandidates(parsed, withSource, { minScore });
      if (!ranked.length && allowRelaxedCode && isCodeLike(query) && fileCodeQueries.has(query)) {
        const relaxed = [];
        for (const work of withSource) {
          const parts = codeParts(work.code || "");
          if (!parts.prefix || parts.number === null || parts.number !== fileCodeParts.number) continue;
          if (!fileCodePrefixes.has(parts.prefix)) continue;
          const scored = scoreCandidate({ ...parsed, code: work.code || parsed.code, codes: [] }, work);
          if (scored.score >= minScore) relaxed.push({ ...work, score: scored.score, reasons: scored.reasons });
        }
        if (relaxed.length) {
          ranked = relaxed.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
        }
      }
      if (ranked.length) {
        // 番号查询命中即返回；标题变体则继续尝试更精确的写法，
        // 直到出现高置信候选（例如 GV Wi Ki 需「生撮り 11」、KO TUBE 需「生撮り11」）。
        if (isCodeLike(query)) return { ranked, error: null };
        mergeRanked(ranked);
        const best = Math.max(...ranked.map((item) => Number(item.score || 0)));
        if (best >= 0.8) return { ranked: collected.slice(0, 20), error: null };
      }
    }
    // 连字符不是所有来源的索引都一致：紧凑写法全部失败后，再尝试带连字符的
    // 官方写法。只在失败后追加，避免给正常命中的来源增加请求；
    // 对所有来源生效，不依赖单个来源的开关。
    if (!lastError && parsed?.code) {
      const attempted = new Set(queries);
      for (const query of codeHyphenVariants(parsed.code)) {
        if (attempted.has(query)) continue;
        let works;
        try {
          await this._throttleProviderSearch(providerId);
          works = await provider.search(query, {
            limit: isCodeLike(query) ? CODE_SEARCH_RESULT_LIMIT : SEARCH_RESULT_LIMIT,
          });
        } catch (error) {
          lastError = error;
          break;
        }
        const withSource = (Array.isArray(works) ? works : []).map((work) => ({
          ...work,
          source: work.source || provider.info.id,
          sourceName: provider.info.name,
        }));
        const ranked = rankCandidates(parsed, withSource, { minScore });
        if (ranked.length) return { ranked, error: null };
      }
    }
    if (collected.length) return { ranked: collected.slice(0, 20), error: null };
    return { ranked: [], error: lastError };
  }

  async searchFile(id, { query = "", force = false } = {}) {
    const row = this.getFileRow(id);
    // 已选用/已应用/已忽略是明确的用户决定：搜索接口不得覆盖 matched_work_id、状态或已写入输出。
    // 需要重新搜索时先走 reset（重置匹配），再搜索；UI 本身也只对 unmatched/candidates/error 提供搜索。
    if (["ready", "applied", "ignored"].includes(row.match_status)) {
      return this.getFileDetail(row.id);
    }
    // 旧索引可能用早期解析规则写入（例如 GER7 未识别为番号、标题带【Mix】前缀）；
    // 每次搜索时按当前规则重新解析文件名，无需用户重新扫描整个目录即可享受改进。
    const reparsed = parseFilename(row.filename || row.path);
    const parsedCode = reparsed.code || row.code || "";
    const parsedActors = reparsed.actors?.length ? reparsed.actors : safeJsonArray(row.parsed_actors_json);
    const parsed = {
      code: parsedCode,
      title: reparsed.title || cleanSearchTitle(row.parsed_title || "", parsedCode),
      actors: parsedActors,
    };
    if (parsed.code !== (row.code || "") || parsed.title !== (row.parsed_title || "") || JSON.stringify(parsedActors) !== JSON.stringify(safeJsonArray(row.parsed_actors_json))) {
      this.store.db
        .prepare("UPDATE files SET code = ?, parsed_title = ?, parsed_actors_json = ?, updated_at = ? WHERE id = ?")
        .run(parsed.code, parsed.title, JSON.stringify(parsedActors), nowIso(), row.id);
    }
    const settings = this.getSettings();
    const providerInfos = listProviderInfo();
    const enabledIds = selectRoutedProviderIds({
      providers: providerInfos,
      settings,
      parsed,
      explicitQuery: query,
    });
    if (!enabledIds.length) throw badRequest("没有启用任何数据来源，请先在设置中开启");
    const queries = this._queriesFor(parsed, query);
    if (!queries.length) throw badRequest("文件名中没有可用的编号或标题，请手动输入关键词");

    // 手动输入的标题关键词、以及去掉拉丁转写/卷号后的标题，都应参与候选评分；
    // 否则文件名里的 "Bijirihan 美尻犯1" 这类前缀会把正确结果压到过滤线以下。
    const explicitText = query && !isCodeLike(String(query).trim()) ? String(query).trim() : "";
    let rankParsed = parsed;
    if (explicitText) {
      rankParsed = { ...parsed, title: explicitText };
    } else if (!parsed.code) {
      const variants = titleSearchVariants(parsed.title).filter((variant) => variant !== parsed.title);
      const simple = variants.filter((variant) => !/\s[-–—]\s/.test(variant));
      const rankTitle = (simple.length ? simple : variants).sort((a, b) => b.length - a.length)[0];
      if (rankTitle) rankParsed = { ...parsed, title: rankTitle };
    }

    const rawCandidates = [];
    const errors = [];
    const verification = [];
    const skippedProviders = [];
    let manufacturerNoResult = false;
    let secondaryScrape = null;
    let successfulProviders = 0;
    const providerNames = new Map(providerInfos.map((p) => [p.id, p.name || p.id]));
    const providerInfoById = new Map(providerInfos.map((p) => [p.id, p]));
    const runProviderSearch = async (pid, providerQueries, rankForQuery = rankParsed) => {
      const info = providerInfoById.get(pid);
      if (this._providerCooldownActive(pid)) {
        return { pid, info, skipped: true };
      }
      try {
        const provider = this.createProvider(pid, {
          delayMs: settings.requestDelayMs,
          fetchImpl: this.fetchImpl,
          cache: this._providerCache(pid),
          ...this._providerAuthOptions(settings),
        });
        const { ranked, error } = await this._searchProvider(provider, providerQueries, rankForQuery, 0.2);
        return { pid, info, ranked, error };
      } catch (error) {
        return { pid, info, caughtError: error };
      }
    };

    // GVDB 先解析番号/标题，再用解析结果去扩张其他来源的查询与路由。
    // 其余来源仍并行请求；每个来源内部保留原队列与 delayMs，避免同站并发突刺。
    let phaseTwoIds = enabledIds;
    let phaseTwoQueries = queries;
    let phaseTwoParsed = rankParsed;
    const providerOutcomes = [];
    const gvdbEnabled = enabledIds.includes("gvdb") && !this._providerCooldownActive("gvdb");
    if (gvdbEnabled) {
      const gvdbInfo = providerInfoById.get("gvdb");
      const gvdbOutcome = await runProviderSearch(
        "gvdb",
        this._queriesForProvider("gvdb", queries, gvdbInfo),
      );
      providerOutcomes.push(gvdbOutcome);
      phaseTwoIds = enabledIds.filter((pid) => pid !== "gvdb");
      if (!gvdbOutcome.skipped && !gvdbOutcome.error && !gvdbOutcome.caughtError && gvdbOutcome.ranked?.length) {
        const resolvedCodes = [];
        const resolvedTitles = [];
        for (const candidate of gvdbOutcome.ranked.slice(0, 3)) {
          for (const code of workCodeKeys(candidate).codes) {
            if (code && !resolvedCodes.some((existing) => codesEquivalent(existing, code))) resolvedCodes.push(code);
          }
          const title = String(candidate.title || "").trim().slice(0, 100);
          if (title && !resolvedTitles.includes(title)) resolvedTitles.push(title);
        }
        phaseTwoQueries = [...new Set([...resolvedCodes, ...resolvedTitles, ...queries])].slice(0, 16);
        phaseTwoParsed = { ...rankParsed, codes: resolvedCodes };
        const expandedIds = new Set(phaseTwoIds);
        for (const code of resolvedCodes) {
          for (const pid of selectRoutedProviderIds({ providers: providerInfos, settings, parsed: { code, title: "" } })) {
            expandedIds.add(pid);
          }
        }
        for (const title of resolvedTitles) {
          for (const pid of selectRoutedProviderIds({ providers: providerInfos, settings, parsed: { code: "", title } })) {
            expandedIds.add(pid);
          }
        }
        expandedIds.delete("gvdb");
        phaseTwoIds = [...expandedIds];
      }
    }
    providerOutcomes.push(
      ...(await Promise.all(
        phaseTwoIds.map((pid) =>
          runProviderSearch(pid, this._queriesForProvider(pid, phaseTwoQueries, providerInfoById.get(pid)), phaseTwoParsed),
        ),
      )),
    );
    for (const outcome of providerOutcomes) {
      const { pid, info, ranked = [], error, caughtError, skipped } = outcome;
      if (skipped) {
        skippedProviders.push(providerNames.get(pid) || pid);
        continue;
      }
      rawCandidates.push(...ranked);
      if (caughtError) {
        errors.push(`${pid}：${caughtError.message || caughtError}`);
        const blocked = verificationFromProviderError(pid, providerNames.get(pid), caughtError, info);
        if (blocked) verification.push(blocked);
        this._markProviderFailure(pid, caughtError);
      } else if (error) {
        errors.push(`${info?.name || providerNames.get(pid) || pid}：${error.message || error}`);
        const blocked = verificationFromProviderError(pid, providerNames.get(pid), error, info);
        if (blocked) verification.push(blocked);
        this._markProviderFailure(pid, error);
      } else {
        successfulProviders += 1;
        if (info?.kind === "official" && ranked.length === 0) manufacturerNoResult = true;
      }
    }
    // 无番号且首轮无结果时，用清理后的标题回退检索各官网（例如「美尻犯」系列）。
    // 只对含日文的纯标题文件触发，避免普通番号检索扩大请求范围。
    let titleFallback = null;
    if (!rawCandidates.length && !parsed.code && !explicitText) {
      const alreadyQueried = new Set(providerOutcomes.map((outcome) => outcome.pid));
      const fallbackIds = providerInfos
        .filter((info) => providerEnabledBySettings(info, settings))
        .map((info) => info.id)
        .filter((pid) => !alreadyQueried.has(pid) && !this._providerCooldownActive(pid));
      if (fallbackIds.length) {
        const fallbackQueries = queries.slice(0, 3);
        const fallbackErrors = [];
        titleFallback = { providers: fallbackIds, queries: fallbackQueries };
        const fallbackOutcomes = await Promise.all(
          fallbackIds.map((pid) =>
            runProviderSearch(
              pid,
              this._queriesForProvider(pid, fallbackQueries, providerInfoById.get(pid)),
              rankParsed,
            ),
          ),
        );
        for (const outcome of fallbackOutcomes) {
          const { pid, info, ranked = [], error, caughtError, skipped } = outcome;
          if (skipped) {
            skippedProviders.push(providerNames.get(pid) || pid);
            continue;
          }
          rawCandidates.push(...ranked.filter((candidate) => Number(candidate.score || 0) >= 0.3));
          if (caughtError) {
            fallbackErrors.push(`${pid}：${caughtError.message || caughtError}`);
            const blocked = verificationFromProviderError(pid, providerNames.get(pid), caughtError, info);
            if (blocked) verification.push(blocked);
            this._markProviderFailure(pid, caughtError);
          } else if (error) {
            fallbackErrors.push(`${info?.name || providerNames.get(pid) || pid}：${error.message || error}`);
            const blocked = verificationFromProviderError(pid, providerNames.get(pid), error, info);
            if (blocked) verification.push(blocked);
            this._markProviderFailure(pid, error);
          } else {
            successfulProviders += 1;
            if (info?.kind === "official" && ranked.length === 0) manufacturerNoResult = true;
          }
        }
        if (fallbackErrors.length) titleFallback.errors = fallbackErrors;
      }
    }
    // 二次刮削：GVDB / GV WiKi 已识别正确番号但当前没有可用封面时，
    // 仅在“文件名番号错误”或“厂商页面首轮搜索无结果”的情况下，用发现的番号重跑厂商来源。
    const hasCover = rawCandidates.some((candidate) => candidate.coverUrl && !isPlaceholderImageUrl(candidate.coverUrl));
    const gvCoverless = rawCandidates
      .filter(
        (candidate) =>
          (candidate.source === "gvwiki" || candidate.source === "gvdb") &&
          !(candidate.coverUrl && !isPlaceholderImageUrl(candidate.coverUrl)),
      )
      .sort((a, b) => (b.score || 0) - (a.score || 0));
    const discoveredCodes = [];
    for (const candidate of gvCoverless.slice(0, 3)) {
      for (const code of workCodeKeys(candidate).codes) {
        if (code && !discoveredCodes.some((existing) => codesEquivalent(existing, code))) discoveredCodes.push(code);
      }
    }
    const filenameCodeWrong =
      !parsed.code || !discoveredCodes.some((code) => codesEquivalent(parsed.code, code));
    const crossCode = discoveredCodes.some(
      (code) => !parsed.code || !codesEquivalent(parsed.code, code),
    );
    if (!hasCover && gvCoverless.length && discoveredCodes.length && (filenameCodeWrong || manufacturerNoResult || crossCode)) {
      const master = gvCoverless[0];
      const secondaryCodes = discoveredCodes.slice(0, 4);
      let providerHits = 0;
      for (const code of secondaryCodes) {
        const secondaryParsed = {
          code,
          title: master.title || parsed.title,
          actors: (master.actors || []).map((actor) => (typeof actor === "string" ? actor : actor?.name)).filter(Boolean),
        };
        const routedIds = selectRoutedProviderIds({ providers: providerInfos, settings, parsed: secondaryParsed });
        // 二次刮削的目的就是补厂商官网的封面：只在这里挑官网（首轮番号检索已覆盖全部来源）。
        const officialIds = routedIds.filter((pid) => providerInfoById.get(pid)?.kind === "official");
        const codeQueries = this._queriesFor({ code, title: "" }, "");
        const titleQueries = this._queriesFor({ code: "", title: master.title || parsed.title || "" }, "");
        for (const pid of officialIds) {
          if (this._providerCooldownActive(pid)) continue;
          const info = providerInfoById.get(pid);
          try {
            const provider = this.createProvider(pid, {
              delayMs: settings.requestDelayMs,
              fetchImpl: this.fetchImpl,
              cache: this._providerCache(pid),
              ...this._providerAuthOptions(settings),
            });
            const providerQueries = this._queriesForProvider(pid, [...new Set([...codeQueries, ...titleQueries])], info);
            if (!providerQueries.length) continue;
            const { ranked, error } = await this._searchProvider(
              provider,
              providerQueries,
              secondaryParsed,
              0.2,
            );
            rawCandidates.push(...ranked);
            providerHits += ranked.length;
            if (error) {
              errors.push(`${provider.info.name}：${error.message || error}`);
              const blocked = verificationFromProviderError(pid, providerNames.get(pid), error, info);
              if (blocked) verification.push(blocked);
              this._markProviderFailure(pid, error);
            }
          } catch (error) {
            errors.push(`${pid}：${error.message || error}`);
            const blocked = verificationFromProviderError(pid, providerNames.get(pid), error, info);
            if (blocked) verification.push(blocked);
            this._markProviderFailure(pid, error);
          }
        }
      }
      secondaryScrape = {
        triggered: true,
        reason: filenameCodeWrong ? "filename_code_wrong" : manufacturerNoResult ? "manufacturer_no_result" : "cross_code",
        filenameCodeWrong,
        manufacturerNoResult,
        crossCode,
        codes: secondaryCodes,
        providerHits,
      };
    }
    const candidates = dedupeCandidates(rawCandidates).sort(
      (a, b) => (b.score || 0) - (a.score || 0) || String(a.title).localeCompare(String(b.title), "ja"),
    );
    const stored = candidates.map((c) => normalizeStoredCandidate(c));
    const top = stored[0] || null;
    const autoChoice = chooseDefaultCandidate(stored, {
      minAutoScore: settings.minAutoScore,
      minTitleSimilarity: 0.6,
    });
    const now = nowIso();
    let status;
    let errorText = null;
    let matchedWorkId = null;
    let confidence = top ? top.score : 0;
    if (top) {
      errorText = errors.length ? errors.join("；") : null;
      if (autoChoice.autoSelect && autoChoice.candidate) {
        const chosen = autoChoice.candidate;
        const enrichedTop = enrichCandidate(chosen, stored.filter((item) => item !== chosen));
        matchedWorkId = this.store.upsertWork(enrichedTop, enrichedTop.sourceName);
        status = "ready";
        confidence = chosen.score;
      } else {
        status = "candidates";
      }
    } else {
      // 只要至少一个来源正常完成了检索，其他来源的 403/限流不应把“无结果”误标成整体错误。
      // 检索过但没有候选的文件单独归为「无结果」，与从未检索过的「待匹配」区分开。
      status = successfulProviders === 0 && (errors.length > 0 || skippedProviders.length > 0) ? "error" : "noresult";
      if (errors.length && successfulProviders > 0) {
        errorText = `${errors.join("；")}（其他来源已完成检索，未找到候选）`;
      } else if (errors.length) {
        errorText = errors.join("；");
      } else if (skippedProviders.length) {
        errorText = `已跳过暂时不可用的来源：${skippedProviders.join("、")}；其余来源未找到候选`;
      } else {
        errorText = "未找到匹配候选，可尝试手动输入关键词或导入详情页 URL";
      }
    }
    this.store.db
      .prepare(
        `UPDATE files SET candidates_json = ?, match_status = ?, confidence = ?, matched_work_id = ?,
           error = ?, updated_at = ? WHERE id = ?`,
      )
      .run(stored.length ? JSON.stringify(stored) : null, status, confidence, matchedWorkId, errorText, now, row.id);
    const detail = this.getFileDetail(row.id);
    const verificationNotices = [];
    for (const item of verification) {
      if (!verificationNotices.some((existing) => existing.source === item.source)) verificationNotices.push(item);
    }
    if (verificationNotices.length) detail.verification = verificationNotices;
    const selected = matchedWorkId ? detail.work?.title : null;
    this.store.addOperation(
      "search",
      `搜索候选：${row.filename} → ${stored.length} 个候选${selected ? `，自动选中「${selected}」` : autoChoice.reason === "title_divergence" ? "（各来源标题差异过大，等待手动选择）" : ""}${errorText && stored.length ? `（部分来源异常）` : ""}`,
      row.id,
      {
        candidateCount: stored.length,
        autoSelected: Boolean(matchedWorkId),
        errors,
        successfulProviders,
        skippedProviders,
        autoDecision: {
          reason: autoChoice.reason,
          autoSelect: autoChoice.autoSelect,
          titleSimilarity: autoChoice.titleSimilarity,
          selectedSource: autoChoice.autoSelect ? autoChoice.candidate?.source || "" : "",
          sources: autoChoice.sources,
          ...(autoChoice.divergentPair ? { divergentPair: autoChoice.divergentPair } : {}),
        },
        ...(verificationNotices.length ? { verification: verificationNotices } : {}),
        ...(matchedWorkId ? { enrichment: detail.work?.raw?.enrichment || null } : {}),
        ...(secondaryScrape ? { secondaryScrape } : {}),
        ...(titleFallback ? { titleFallback } : {}),
      },
    );
    return detail;
  }

  selectCandidate(id, candidateIndex) {
    const row = this.getFileRow(id);
    const candidates = safeJsonArray(row.candidates_json).map((item) => sanitizeWorkImages(item));
    // 只接受真正的 JSON 整数；Number(null)/Number("") 会静默变成 0，必须显式拒绝。
    if (typeof candidateIndex !== "number" || !Number.isInteger(candidateIndex) || candidateIndex < 0 || candidateIndex >= candidates.length) {
      throw badRequest("候选序号无效");
    }
    const index = candidateIndex;
    const candidate = candidates[index];
    if (!candidate?.source || !candidate?.externalId) throw badRequest("候选数据不完整");
    const enriched = enrichCandidate(candidate, candidates.filter((_, i) => i !== index));
    const workId = this.store.upsertWork(enriched, enriched.sourceName || enriched.source);
    if (row.matched_work_id !== workId) {
      // 改选其他作品时，旧旁路输出不再属于当前选择；下次应用会归档并清理旧文件。
      this.store.db
        .prepare(
          `UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = ?, error = NULL,
             nfo_path = NULL, poster_path = NULL, fanart_path = NULL,
             nfo_written = 0, poster_written = 0, fanart_written = 0, applied_at = NULL,
             updated_at = ? WHERE id = ?`,
        )
        .run(workId, Number(candidate.score || 0), nowIso(), row.id);
    } else {
      this.store.db
        .prepare(
          `UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = ?, error = NULL,
             updated_at = ? WHERE id = ?`,
        )
        .run(workId, Number(candidate.score || 0), nowIso(), row.id);
    }
    this.store.addOperation("select", `选用候选：${row.filename} → ${candidate.title}`, row.id, {
      source: candidate.source,
      externalId: candidate.externalId,
      score: candidate.score,
      enrichment: enriched.raw?.enrichment || null,
    });
    return this.getFileDetail(row.id);
  }

  resetFile(id) {
    const row = this.getFileRow(id);
    this.store.db
      .prepare(
        `UPDATE files SET match_status = 'unmatched', candidates_json = NULL, matched_work_id = NULL,
           confidence = 0, error = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(nowIso(), row.id);
    this.store.addOperation("reset", `重置匹配：${row.filename}`, row.id);
    return this.getFileDetail(row.id);
  }

  resetFiles(fileIds) {
    if (!Array.isArray(fileIds)) throw badRequest("fileIds 必须是数组");
    const ids = [...new Set(
      fileIds
        .map((value) => Number(value))
        .filter((id) => Number.isInteger(id) && id > 0),
    )];
    if (!ids.length) throw badRequest("请选择要重置的文件");
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.store.db
      .prepare(`SELECT id, filename FROM files WHERE id IN (${placeholders}) ORDER BY id ASC`)
      .all(...ids);
    if (!rows.length) throw badRequest("所选文件不存在");
    const now = nowIso();
    const update = this.store.db.prepare(
      `UPDATE files SET match_status = 'unmatched', candidates_json = NULL, matched_work_id = NULL,
         confidence = 0, error = NULL, updated_at = ? WHERE id = ?`,
    );
    let resetCount = 0;
    const resetIds = [];
    for (const row of rows) {
      const result = update.run(now, row.id);
      if (result.changes) {
        resetCount += 1;
        resetIds.push(row.id);
      }
    }
    this.store.addOperation("reset", `批量重置匹配：${resetCount} 个文件`, null, {
      count: resetCount,
      fileIds: resetIds.slice(0, 200),
    });
    return { ok: true, reset: resetCount, fileIds: resetIds };
  }

  _lastSelectionWasAuto(fileId) {
    const ops = this.store.db
      .prepare(
        "SELECT type, detail_json FROM operations WHERE file_id = ? AND type IN ('select','search') ORDER BY id DESC LIMIT 40",
      )
      .all(fileId);
    for (const op of ops) {
      if (op.type === "select") return false;
      try {
        const detail = JSON.parse(op.detail_json || "{}");
        if (detail?.autoSelected === true) return true;
      } catch {
        // ignore
      }
    }
    return false;
  }

  /**
   * 按当前候选选择优先级（含 GV Wi Ki 偏好）重新评估“待应用”文件。
   * 只更新此前由自动搜索选中的文件；用户手动选用的文件保持不变。
   */
  reselectReadyFiles() {
    const settings = this.getSettings();
    const rows = this.store.db
      .prepare(
        "SELECT * FROM files WHERE match_status = 'ready' AND matched_work_id IS NOT NULL AND candidates_json IS NOT NULL ORDER BY id ASC",
      )
      .all();
    const update = this.store.db.prepare(
      `UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = ?, error = NULL,
         nfo_path = NULL, poster_path = NULL, fanart_path = NULL,
         nfo_written = 0, poster_written = 0, fanart_written = 0, applied_at = NULL,
         updated_at = ? WHERE id = ?`,
    );
    let changed = 0;
    let unchanged = 0;
    let notAuto = 0;
    let skippedManual = 0;
    const changes = [];
    for (const row of rows) {
      const candidates = safeJsonArray(row.candidates_json);
      if (!candidates.length) continue;
      if (!this._lastSelectionWasAuto(row.id)) {
        skippedManual += 1;
        continue;
      }
      const choice = chooseDefaultCandidate(candidates, {
        minAutoScore: settings.minAutoScore,
        minTitleSimilarity: 0.6,
      });
      if (!choice.autoSelect || !choice.candidate) {
        notAuto += 1;
        continue;
      }
      const current = this.store.getWork(row.matched_work_id);
      if (
        current &&
        current.source === choice.candidate.source &&
        current.externalId === choice.candidate.externalId
      ) {
        unchanged += 1;
        continue;
      }
      const workId = this.store.upsertWork(
        choice.candidate,
        choice.candidate.sourceName || choice.candidate.source,
      );
      update.run(workId, Number(choice.candidate.score || 0), nowIso(), row.id);
      changed += 1;
      changes.push({
        fileId: row.id,
        filename: row.filename,
        from: current ? { source: current.source, code: current.code, title: current.title } : null,
        to: {
          source: choice.candidate.source,
          code: choice.candidate.code || "",
          title: choice.candidate.title || "",
        },
        reason: choice.reason,
      });
    }
    const message = `按当前优先级重选待应用文件：更新 ${changed}，未变化 ${unchanged}，非自动候选 ${notAuto}，保留手动选择 ${skippedManual}`;
    this.store.addOperation("reselect", message, null, {
      total: rows.length,
      changed,
      unchanged,
      notAuto,
      skippedManual,
      changes: changes.slice(0, 200),
    });
    return { ok: true, total: rows.length, changed, unchanged, notAuto, skippedManual, changes };
  }

  ignoreFile(id) {
    const row = this.getFileRow(id);
    this.store.db
      .prepare("UPDATE files SET match_status = 'ignored', error = NULL, updated_at = ? WHERE id = ?")
      .run(nowIso(), row.id);
    this.store.addOperation("ignore", `忽略文件：${row.filename}`, row.id);
    return this.getFileDetail(row.id);
  }

  _archiveRootFor(row) {
    if (row.root_id !== null && row.root_id !== undefined) {
      const root = this.store.db.prepare("SELECT path FROM roots WHERE id = ?").get(row.root_id);
      if (root?.path) return path.resolve(root.path);
    }
    const roots = this.store.db.prepare("SELECT path FROM roots ORDER BY length(path) DESC").all();
    const filePath = path.resolve(row.path);
    for (const root of roots) {
      const relative = path.relative(path.resolve(root.path), filePath);
      if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) return path.resolve(root.path);
    }
    return path.dirname(filePath);
  }

  async _uniqueArchivePath(dir, filename) {
    const ext = path.extname(filename);
    const stem = filename.slice(0, filename.length - ext.length) || filename;
    let target = path.join(dir, filename);
    let index = 2;
    while (fs.existsSync(target)) {
      target = path.join(dir, `${stem} (${index})${ext}`);
      index += 1;
    }
    return target;
  }

  async _relocateFile(source, target) {
    try {
      await fsp.rename(source, target);
    } catch (error) {
      if (error?.code !== "EXDEV") throw error;
      await fsp.copyFile(source, target);
      await fsp.unlink(source);
    }
  }

  async _moveRowToArchive(row) {
    const rootPath = this._archiveRootFor(row);
    const archiveDir = path.join(rootPath, "旧档");
    const relative = path.relative(archiveDir, path.resolve(row.path));
    if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
      return { skipped: true, reason: "already-archived", path: row.path };
    }
    await fsp.mkdir(archiveDir, { recursive: true });
    const targetVideo = await this._uniqueArchivePath(archiveDir, row.filename || path.basename(row.path));
    await this._relocateFile(row.path, targetVideo);
    const targetStem = path.basename(targetVideo, path.extname(targetVideo));
    const updates = { nfo_path: row.nfo_path, poster_path: row.poster_path, fanart_path: row.fanart_path };
    const warnings = [];
    for (const [field, suffix] of [
      ["nfo_path", ""],
      ["poster_path", "-poster"],
      ["fanart_path", "-fanart"],
    ]) {
      const oldPath = row[field];
      if (!oldPath || oldPath === row.path || !fs.existsSync(oldPath)) continue;
      try {
        const targetSidecar = await this._uniqueArchivePath(archiveDir, `${targetStem}${suffix}${path.extname(oldPath)}`);
        await this._relocateFile(oldPath, targetSidecar);
        updates[field] = targetSidecar;
      } catch (error) {
        warnings.push(`${path.basename(oldPath)} 移动失败：${error.message || error}`);
      }
    }
    this.store.db
      .prepare(
        `UPDATE files SET path = ?, dir = ?, filename = ?,
           nfo_path = ?, poster_path = ?, fanart_path = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        targetVideo,
        path.dirname(targetVideo),
        path.basename(targetVideo),
        updates.nfo_path,
        updates.poster_path,
        updates.fanart_path,
        nowIso(),
        row.id,
      );
    this.store.addOperation("archive", `移入旧档：${row.filename} → ${targetVideo}`, row.id, {
      from: row.path,
      to: targetVideo,
      archiveDir,
      warnings,
    });
    return { moved: true, path: targetVideo, archiveDir, warnings, from: row.path };
  }

  /** 将单个待匹配 / 无结果文件移动到所在媒体目录的「旧档」文件夹。 */
  async archiveFile(id) {
    const row = this.getFileRow(id);
    if (!["unmatched", "noresult"].includes(row.match_status)) throw badRequest("仅待匹配或无结果的文件可以移入旧档");
    const result = await this._moveRowToArchive(row);
    if (result.skipped) throw badRequest("该文件已经在旧档文件夹中");
    return this.getFileDetail(row.id);
  }

  /** 批量将待匹配 / 无结果文件移动到各自媒体目录的「旧档」文件夹。 */
  async archiveFiles(fileIds) {
    if (!Array.isArray(fileIds)) throw badRequest("fileIds 必须是数组");
    const ids = [...new Set(fileIds.map((value) => Number(value)).filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length) throw badRequest("请选择要移入旧档的文件");
    const rows = this.store.db
      .prepare(`SELECT * FROM files WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY id ASC`)
      .all(...ids);
    if (!rows.length) throw badRequest("所选文件不存在");
    let moved = 0;
    let skipped = 0;
    let failed = 0;
    const movedIds = [];
    const movedPaths = [];
    const errors = [];
    for (const row of rows) {
      if (!["unmatched", "noresult"].includes(row.match_status)) {
        skipped += 1;
        continue;
      }
      try {
        const result = await this._moveRowToArchive(row);
        if (result.skipped) {
          skipped += 1;
        } else {
          moved += 1;
          movedIds.push(row.id);
          movedPaths.push({ fileId: row.id, from: result.from, to: result.path, warnings: result.warnings });
        }
      } catch (error) {
        failed += 1;
        errors.push({ fileId: row.id, filename: row.filename, message: error.message || String(error) });
      }
    }
    this.store.addOperation(
      "archive_batch",
      `批量移入旧档：成功 ${moved}，跳过 ${skipped}，失败 ${failed}`,
      null,
      { moved, skipped, failed, movedIds: movedIds.slice(0, 200), movedPaths: movedPaths.slice(0, 200), errors },
    );
    return { ok: true, moved, skipped, failed, movedIds, errors };
  }

  async applyFile(id, options = {}) {
    const row = this.getFileRow(id);
    if (!["ready", "applied"].includes(row.match_status)) throw badRequest("请先为文件选用一个候选作品");
    if (!row.matched_work_id) throw badRequest("尚未为该文件选择作品");
    const work = this._localizeWork(this.store.getWork(row.matched_work_id));
    if (!work) throw badRequest("关联的作品记录不存在，请重新搜索");
    const settings = this.getOrganizationSettings();
    const opts = {
      writeNfo: options.writeNfo !== false,
      downloadPoster: options.downloadPoster ?? settings.downloadPoster,
      downloadFanart: options.downloadFanart ?? settings.downloadFanart,
      renameEnabled: options.renameEnabled ?? settings.renameEnabled,
      renameTemplate: options.renameTemplate ?? settings.renameTemplate,
      renameMaxLength: options.renameMaxLength ?? settings.renameMaxLength,
      stripTitlePromotions: options.stripTitlePromotions ?? settings.stripTitlePromotions,
      moveEnabled: options.moveEnabled ?? settings.moveEnabled,
      moveToDir: options.moveToDir ?? settings.moveToDir,
      folderPerWork: options.folderPerWork ?? settings.folderPerWork,
      folderTemplate: options.folderTemplate ?? settings.folderTemplate,
      folderGroupBy: options.folderGroupBy ?? settings.folderGroupBy,
      folderSeriesSubfolder: options.folderSeriesSubfolder ?? settings.folderSeriesSubfolder,
      folderGroupPath: options.folderGroupPath ?? settings.folderGroupPath,
      knownGroupLabels: settings.knownGroupLabels,
      groupNames: settings.groupNames,
      seriesLabelMap: settings.seriesLabelMap,
      seriesCounts: settings.seriesCounts,
    };
    const result = await applyWorkToFile({
      store: this.store,
      paths: this.paths,
      http: this.http,
      fileId: row.id,
      work,
      options: opts,
    });
    this.posterExistenceCache.clear();
    const detail = this.getFileDetail(row.id);
    return {
      ok: true,
      file: detail.file,
      work: detail.work,
      outputs: result.outputs,
      backupDir: result.backupDir,
      warnings: result.warnings || [],
      organization: result.organization || null,
    };
  }

  /**
   * 把已应用文件 NFO 中的 <genre> 列表同步为当前标签汉化结果。
   * 只重写 genre 节点，其它字段、缩进以及用户手动修改保持不变。
   */
  async syncNfoGenreTags({ isCancelled = () => false, onProgress = () => {} } = {}) {
    const rows = this.store.db
      .prepare(
        "SELECT id, filename, nfo_path, matched_work_id FROM files WHERE nfo_path IS NOT NULL AND TRIM(nfo_path) <> '' AND matched_work_id IS NOT NULL ORDER BY id",
      )
      .all();
    const result = { total: rows.length, updated: 0, unchanged: 0, skipped: 0, failed: 0, errors: [] };
    const workCache = new Map();
    for (const row of rows) {
      if (isCancelled()) break;
      let outcome = "skipped";
      try {
        if (!row.nfo_path || !fs.existsSync(row.nfo_path)) {
          outcome = "skipped";
        } else {
          let work = workCache.get(row.matched_work_id);
          if (work === undefined) {
            const raw = this.store.getWork(row.matched_work_id);
            work = raw ? this._localizeWork(raw) : null;
            workCache.set(row.matched_work_id, work);
          }
          if (!work) {
            outcome = "skipped";
          } else {
            const before = await fsp.readFile(row.nfo_path, "utf8");
            const after = replaceNfoGenres(before, work.tags || []);
            if (after === null) {
              outcome = "failed";
              result.errors.push({ fileId: row.id, filename: row.filename, message: "NFO 缺少 </movie> 节点，无法写入标签" });
            } else if (after === before) {
              outcome = "unchanged";
            } else {
              await fsp.writeFile(row.nfo_path, after, "utf8");
              outcome = "updated";
            }
          }
        }
      } catch (error) {
        outcome = "failed";
        result.errors.push({ fileId: row.id, filename: row.filename, message: error.message || String(error) });
      }
      if (outcome === "updated") result.updated += 1;
      else if (outcome === "unchanged") result.unchanged += 1;
      else if (outcome === "failed") result.failed += 1;
      else result.skipped += 1;
      onProgress({ current: row.filename || "", outcome });
    }
    return result;
  }

  /** 可选维护任务：将已应用文件的 NFO 标签批量同步为中文。 */
  startNfoTagSync() {
    const total = this.store.db
      .prepare(
        "SELECT COUNT(*) AS n FROM files WHERE nfo_path IS NOT NULL AND TRIM(nfo_path) <> '' AND matched_work_id IS NOT NULL",
      )
      .get().n;
    const job = this._newJob("nfo", "准备同步 NFO 中文标签…");
    job.total = Number(total || 0);
    this._enqueue(job, async (j) => {
      if (!j.total) {
        j.message = "没有需要同步标签的已应用 NFO。";
        this.store.addOperation("nfo_sync", j.message, null, { total: 0 });
        return { total: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
      }
      j.message = `正在把 NFO 标签同步为中文（共 ${j.total} 个）…`;
      const result = await this.syncNfoGenreTags({
        isCancelled: () => j.cancelRequested,
        onProgress: ({ current, outcome }) => {
          j.current = current || "";
          j.processed += 1;
          if (outcome === "updated") j.succeeded += 1;
          else if (outcome === "failed") j.failed += 1;
          else if (outcome === "skipped") j.skipped += 1;
        },
      });
      if (result.errors.length) j.errors.push(...result.errors.slice(0, 100));
      j.message = j.cancelRequested
        ? `NFO 标签同步已取消：更新 ${result.updated}，未变化 ${result.unchanged}`
        : `NFO 标签同步完成：更新 ${result.updated}，未变化 ${result.unchanged}，跳过 ${result.skipped}，失败 ${result.failed}`;
      const summary = { total: result.total, updated: result.updated, unchanged: result.unchanged, skipped: result.skipped, failed: result.failed };
      this.store.addOperation("nfo_sync", j.message, null, summary);
      return summary;
    });
    return this._publicJob(job);
  }

  /**
   * 刮削演员海报：从 GVDB 演员卡抓演员头像（只有 GVDB 有），写入 actor_images 表；
   * 之后作品读取与写 NFO 时自动带上 <actor><thumb>。
   */
  startActorImageScrape({ force = false } = {}) {
    const names = (() => {
      const set = new Set();
      for (const row of this.store.db.prepare("SELECT actors_json FROM works").all()) {
        for (const actor of safeJsonArray(row.actors_json)) {
          const name = typeof actor === "string" ? actor : actor?.name;
          const text = String(name || "").trim();
          if (text) set.add(text);
        }
      }
      return [...set];
    })();
    const job = this._newJob("actor", "准备刮削演员海报（GVDB）…");
    this._enqueue(job, async (j) => {
      const existing = new Set(
        this.store.db.prepare("SELECT name FROM actor_images").all().map((row) => String(row.name)),
      );
      const targets = force ? names : names.filter((name) => !existing.has(name));
      j.total = targets.length;
      if (!targets.length) {
        j.message = names.length ? "所有演员都已有海报，无需刮削。" : "作品库里还没有演员。";
        this.store.addOperation("actor_images", j.message, null, { total: 0 });
        return { total: 0, succeeded: 0, noResult: 0, failed: 0 };
      }
      const settings = this.getSettings();
      const provider = this.createProvider("gvdb", {
        delayMs: settings.requestDelayMs,
        fetchImpl: this.fetchImpl,
        cache: this._providerCache("gvdb"),
      });
      if (typeof provider.findActorAvatar !== "function") {
        throw new Error("当前 GVDB 来源不支持演员海报刮削");
      }
      const upsert = this.store.db.prepare(
        `INSERT INTO actor_images (name, source, source_url, avatar_url, updated_at) VALUES (?, 'gvdb', ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET source = excluded.source, source_url = excluded.source_url,
           avatar_url = excluded.avatar_url, updated_at = excluded.updated_at`,
      );
      let succeeded = 0;
      let noResult = 0;
      let failed = 0;
      const errors = [];
      j.message = `正在从 GVDB 刮削演员海报（共 ${targets.length} 人）…`;
      for (const name of targets) {
        if (j.cancelRequested) break;
        j.current = name;
        try {
          const hit = await provider.findActorAvatar(name);
          if (hit && hit.avatarUrl) {
            upsert.run(name, hit.url || "", hit.avatarUrl, nowIso());
            succeeded += 1;
            j.succeeded = succeeded;
          } else {
            noResult += 1;
            j.noResult = noResult;
            // 记一条空头像，避免每次刮削都反复查询同一个找不到头像的演员（force 可强制重试）。
            upsert.run(name, "", "", nowIso());
          }
        } catch (error) {
          failed += 1;
          j.failed = failed;
          if (errors.length < 50) errors.push(`${name}：${error.message || error}`);
          this._markProviderFailure("gvdb", error);
          if (this._providerCooldownActive("gvdb")) {
            j.message = "GVDB 暂时限流或有人机校验，已中止演员海报刮削";
            break;
          }
        }
        j.processed += 1;
        j.message = `正在从 GVDB 刮削演员海报（${j.processed}/${targets.length}）…`;
      }
      if (errors.length) {
        j.errors.push(...errors.map((message) => ({ fileId: null, filename: null, message })));
      }
      j.message = j.cancelRequested
        ? `演员海报刮削已取消：成功 ${succeeded}，无结果 ${noResult}，失败 ${failed}`
        : `演员海报刮削完成：成功 ${succeeded}，无结果 ${noResult}，失败 ${failed}`;
      const summary = { total: targets.length, succeeded, noResult, failed };
      this.store.addOperation("actor_images", j.message, null, summary);
      return summary;
    });
    return this._publicJob(job);
  }

  /**
   * 把已刮到的演员头像写入每个影片所在目录的 .actors/<演员名>.jpg（Emby 4.8+ 本地演员头像约定）。
   * 只为「已应用且写过 NFO」的文件写，演员必须有刮到的头像；目标文件已存在且非 force 时跳过。
   */
  startActorArtworkExport({ force = false } = {}) {
    const job = this._newJob("actorart", "准备写入演员头像到 .actors…");
    this._enqueue(job, async (j) => {
      const rows = this.store.db
        .prepare(
          `SELECT id, path, matched_work_id FROM files
           WHERE matched_work_id IS NOT NULL AND match_status = 'applied' AND nfo_written = 1
           ORDER BY id`,
        )
        .all();
      const map = this._actorImageMap();
      const plans = [];
      const seenTargets = new Set();
      if (map.size) {
        for (const row of rows) {
          const work = this.store.getWork(row.matched_work_id);
          if (!work) continue;
          const dir = path.dirname(row.path);
          for (const actor of work.actors || []) {
            const name = typeof actor === "string" ? actor : actor?.name || "";
            const trimmed = String(name).trim();
            if (!trimmed) continue;
            const url = map.get(trimmed);
            if (!url) continue;
            const filename = actorArtworkFilename(trimmed);
            if (!filename) continue;
            const target = path.join(dir, ".actors", `${filename}.jpg`);
            const key = fsPathKey(target);
            if (seenTargets.has(key)) continue;
            seenTargets.add(key);
            plans.push({ target, url });
          }
        }
      }
      j.total = plans.length;
      if (!plans.length) {
        j.message = map.size
          ? "没有可写入的演员头像（影片没有头像或演员名对不上）。"
          : "还没有刮到演员头像，请先执行「刮削演员海报」。";
        this.store.addOperation("actor_artwork", j.message, null, { total: 0 });
        return { total: 0, succeeded: 0, skipped: 0, failed: 0 };
      }
      let succeeded = 0;
      let skipped = 0;
      let failed = 0;
      const errors = [];
      const downloaded = new Map();
      j.message = `正在写入演员头像 .actors（共 ${plans.length} 个）…`;
      for (const plan of plans) {
        if (j.cancelRequested) break;
        j.current = plan.target;
        try {
          if (!force && fs.existsSync(plan.target)) {
            skipped += 1;
            j.skipped = skipped;
          } else {
            let buffer = downloaded.get(plan.url) || null;
            if (!buffer) {
              const result = await this.http.buffer(plan.url, {
                maxBytes: 8 * 1024 * 1024,
                headers: {
                  Referer: `${new URL(plan.url).origin}/`,
                  Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
                },
              });
              const type = normalizeImageContentType(result.contentType, result.buffer);
              if (!type.startsWith("image/") || type === "image/svg+xml") {
                throw new Error(`返回内容不是受支持的图片 (${type || "unknown"})`);
              }
              buffer = result.buffer;
              downloaded.set(plan.url, buffer);
            }
            await fsp.mkdir(path.dirname(plan.target), { recursive: true });
            await fsp.writeFile(plan.target, buffer);
            succeeded += 1;
            j.succeeded = succeeded;
          }
        } catch (error) {
          failed += 1;
          j.failed = failed;
          if (errors.length < 50) {
            errors.push({ fileId: null, filename: plan.target, message: `写入演员头像失败：${error.message || error}` });
          }
        }
        j.processed += 1;
        j.message = `正在写入演员头像 .actors（${j.processed}/${j.total}）…`;
      }
      if (errors.length) j.errors.push(...errors);
      j.message = j.cancelRequested
        ? `演员头像 .actors 导出已取消：写入 ${succeeded}，跳过 ${skipped}，失败 ${failed}`
        : `演员头像 .actors 导出完成：写入 ${succeeded}，跳过 ${skipped}，失败 ${failed}`;
      const summary = { total: plans.length, succeeded, skipped, failed, errors };
      this.store.addOperation("actor_artwork", j.message, null, summary);
      return summary;
    });
    return this._publicJob(job);
  }

  startBatchApply(fileIds, options = {}) {
    if (!Array.isArray(fileIds) || !fileIds.length) throw badRequest("请选择要应用的文件");
    const ids = [...new Set(fileIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw badRequest("文件 ID 列表无效");
    let minConfidence = 0;
    if (options.minConfidence !== undefined && options.minConfidence !== null && options.minConfidence !== "") {
      const value = Number(options.minConfidence);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw badRequest("置信度筛选比例需在 0–1 之间");
      minConfidence = Math.round(value * 10000) / 10000;
    }
    const job = this._newJob("apply", "准备批量应用…");
    job.total = ids.length;
    job.minConfidence = minConfidence;
    this._enqueue(job, async (j) => {
      const succeededIds = [];
      const skippedIds = [];
      j.message = `正在写入 NFO/封面并按设置整理文件（共 ${ids.length} 个${minConfidence > 0 ? `，置信度 ≥ ${Math.round(minConfidence * 100)}%` : ""}）…`;
      for (const id of ids) {
        if (j.cancelRequested) break;
        const row = this.store.db.prepare("SELECT id, filename, match_status, confidence FROM files WHERE id = ?").get(id);
        j.current = row?.filename || `文件 #${id}`;
        try {
          if (!row) throw new Error("文件记录不存在");
          if (!["ready", "applied"].includes(row.match_status)) throw new Error("当前状态不可应用，请先选用候选作品");
          if (Number(row.confidence || 0) < minConfidence) {
            j.skipped += 1;
            skippedIds.push(id);
            continue;
          }
          await this.applyFile(id, options);
          j.succeeded += 1;
          succeededIds.push(id);
        } catch (error) {
          j.failed += 1;
          j.errors.push({ fileId: id, filename: row?.filename || null, message: error.message || String(error) });
        } finally {
          j.processed += 1;
        }
      }
      const skippedText = j.skipped ? `，跳过 ${j.skipped}` : "";
      j.message = j.cancelRequested
        ? `批量应用已取消：成功 ${j.succeeded}${skippedText}，失败 ${j.failed}`
        : `批量应用完成：成功 ${j.succeeded}${skippedText}，失败 ${j.failed}`;
      this.store.addOperation("batch_apply", j.message, null, { succeededIds, skippedIds, failed: j.errors, minConfidence });
      return { succeededIds, skippedIds, failed: j.errors };
    });
    return this._publicJob(job);
  }

  startBatchSearch(fileIds, options = {}) {
    if (!Array.isArray(fileIds) || !fileIds.length) throw badRequest("请选择要抓取候选的文件");
    const ids = [...new Set(fileIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw badRequest("文件 ID 列表无效");
    const query = typeof options.query === "string" ? options.query.trim() : "";
    const job = this._newJob("search", "准备批量抓取候选…");
    job.total = ids.length;
    this._enqueue(job, async (j) => {
      j.message = `正在批量抓取候选（共 ${ids.length} 个文件）…`;
      for (let index = 0; index < ids.length; index += 1) {
        if (j.cancelRequested) break;
        const id = ids[index];
        let row = null;
        try {
          row = this.store.db.prepare("SELECT id, filename, match_status FROM files WHERE id = ?").get(id);
        } catch {
          row = null;
        }
        j.current = row?.filename || `文件 #${id}`;
        j.currentFileId = row?.id ?? null;
        j.message = `正在检索候选（${index + 1}/${ids.length}）…`;
        try {
          if (!row) {
            j.skipped += 1;
            continue;
          }
          if (["ready", "applied", "ignored"].includes(row.match_status)) {
            j.skipped += 1;
            continue;
          }
        const detail = await this.searchFile(id, { query, force: true });
        for (const notice of detail.verification || []) {
          const existing = j.verification.find((item) => item.source === notice.source);
          if (existing) existing.count = (existing.count || 1) + 1;
          else j.verification.push({ ...notice, fileId: id, filename: row.filename, count: 1 });
        }
        if (Array.isArray(detail.candidates) && detail.candidates.length) j.succeeded += 1;
        else j.noResult += 1;
        } catch (error) {
          j.failed += 1;
          j.errors.push({ fileId: id, filename: row?.filename || null, message: error.message || String(error) });
        } finally {
          j.processed += 1;
        }
      }
      j.currentFileId = null;
      const summaryText = `有结果 ${j.succeeded}，无结果 ${j.noResult}，失败 ${j.failed}，跳过 ${j.skipped}`;
      j.message = j.cancelRequested ? `批量抓取已取消：${summaryText}` : `批量抓取完成：${summaryText}`;
      this.store.addOperation("search_batch", j.message, null, {
        total: ids.length,
        succeeded: j.succeeded,
        noResult: j.noResult,
        failed: j.failed,
        skipped: j.skipped,
        errors: j.errors,
        ...(j.verification.length ? { verification: j.verification } : {}),
      });
      return { succeeded: j.succeeded, noResult: j.noResult, failed: j.failed, skipped: j.skipped, errors: j.errors };
    });
    return this._publicJob(job);
  }

  async importUrl(url, fileId = null) {
    let parsedUrl;
    try {
      parsedUrl = new URL(String(url || "").trim());
    } catch {
      throw badRequest("URL 格式无效");
    }
    if (!["http:", "https:"].includes(parsedUrl.protocol)) throw badRequest("仅支持 http/https 链接");
    const settings = this.getSettings();
    const infoList = listProviderInfo();
    let provider = null;
    for (const info of infoList) {
      if (!providerEnabledBySettings(info, settings)) continue;
      const candidateProvider = this.createProvider(info.id, {
        delayMs: settings.requestDelayMs,
        fetchImpl: this.fetchImpl,
        cache: this._providerCache(info.id),
        ...this._providerAuthOptions(settings),
      });
      if (candidateProvider.supportsUrl(parsedUrl.href)) {
        provider = candidateProvider;
        break;
      }
    }
    if (!provider) throw badRequest("该链接不属于已启用的数据来源（支持 GV WiKi 与 KO VIDEO 详情页）");
    let work;
    try {
      work = await provider.fetchDetail(parsedUrl.href);
    } catch (error) {
      throw new AppError(502, "PROVIDER_ERROR", `解析链接失败：${error.message || error}`);
    }
    if (!work?.title) throw new AppError(502, "PROVIDER_ERROR", "来源页面未解析到有效作品信息");
    const candidate = normalizeStoredCandidate({
      ...work,
      source: work.source || provider.info.id,
      sourceName: provider.info.name,
      score: 1,
      reasons: ["手动导入链接"],
    });
    if (fileId === null || fileId === undefined || fileId === "") return { candidate: this._localizeCandidate(candidate) };
    const row = this.getFileRow(fileId);
    const existing = safeJsonArray(row.candidates_json).map((c) => normalizeStoredCandidate(c));
    const merged = dedupeCandidates([candidate, ...existing]);
    if (["ready", "applied", "ignored"].includes(row.match_status)) {
      // 已选/已应用/已忽略状态的当前决定优先：导入只补充候选列表，不降级状态、不清空作品引用或输出。
      this.store.db
        .prepare("UPDATE files SET candidates_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(merged), nowIso(), row.id);
    } else {
      this.store.db
        .prepare(
          `UPDATE files SET candidates_json = ?, match_status = 'candidates', matched_work_id = NULL,
             confidence = ?, error = NULL, updated_at = ? WHERE id = ?`,
        )
        .run(JSON.stringify(merged), Number(merged[0]?.score || 0), nowIso(), row.id);
    }
    this.store.addOperation("import_url", `手动导入链接：${row.filename} → ${candidate.title}`, row.id, {
      url: parsedUrl.href,
      source: candidate.source,
    });
    return { candidate: this._localizeCandidate(candidate), file: this._fileSummary(this.getFileRow(row.id)) };
  }

  async _findCoverCandidate(work) {
    const settings = this.getSettings();
    const providerInfos = listProviderInfo();
    const parsed = {
      code: work.code || "",
      title: work.title || "",
      actors: (work.actors || []).map((actor) => (typeof actor === "string" ? actor : actor?.name)).filter(Boolean),
    };
    const enabledIds = selectRoutedProviderIds({ providers: providerInfos, settings, parsed });
    if (!enabledIds.length) return null;
    const queries = this._queriesFor(parsed, "");
    if (!queries.length) return null;
    const infoById = new Map(providerInfos.map((item) => [item.id, item]));
    for (const pid of enabledIds) {
      if (this._providerCooldownActive(pid)) continue;
      try {
      const provider = this.createProvider(pid, {
        delayMs: settings.requestDelayMs,
        fetchImpl: this.fetchImpl,
        cache: this._providerCache(pid),
        ...this._providerAuthOptions(settings),
      });
        const providerQueries = this._queriesForProvider(pid, queries, infoById.get(pid));
        const { ranked, error } = await this._searchProvider(provider, providerQueries, parsed, 0.2);
        if (error) {
          this._markProviderFailure(pid, error);
          continue;
        }
        const match = ranked.find(
          (candidate) => candidate.coverUrl && !isPlaceholderImageUrl(candidate.coverUrl) && isSameWork(work, candidate),
        );
        if (match) return match;
      } catch (error) {
        this._markProviderFailure(pid, error);
      }
    }
    return null;
  }

  /**
   * 可选功能：对已经应用（applied）但封面/本地海报缺失的影片重新搜索并补写封面。
   * 只补齐缺失的封面/剧照字段与本地输出，不改动来源、番号、标题或整理路径。
   */
  startMissingCoverRetry(fileIds = []) {
    let ids = null;
    if (Array.isArray(fileIds) && fileIds.length) {
      ids = [...new Set(fileIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
      if (!ids.length) throw badRequest("文件 ID 列表无效");
    }
    const job = this._newJob("cover", "检查已刮削影片的缺失封面…");
    this._enqueue(job, async (j) => {
      const rows = ids
        ? this.store.db
            .prepare(`SELECT id, filename, path, ext, poster_path, poster_written, matched_work_id FROM files WHERE match_status = 'applied' AND matched_work_id IS NOT NULL AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id`)
            .all(...ids)
        : this.store.db
            .prepare("SELECT id, filename, path, ext, poster_path, poster_written, matched_work_id FROM files WHERE match_status = 'applied' AND matched_work_id IS NOT NULL ORDER BY id")
            .all();
      const targets = [];
      const groups = new Map();
      for (const row of rows) {
        const work = this.store.getWork(row.matched_work_id);
        if (!work) continue;
        const coverMissing = !work.coverUrl || isPlaceholderImageUrl(work.coverUrl);
        const posterExists = Boolean(row.poster_written && row.poster_path && fs.existsSync(row.poster_path));
        if (!coverMissing && posterExists) continue;
        targets.push(row);
        if (!groups.has(row.matched_work_id)) groups.set(row.matched_work_id, { work, rows: [] });
        groups.get(row.matched_work_id).rows.push(row);
      }
      j.total = targets.length;
      if (!groups.size) {
        j.message = "所有已刮削影片的封面/海报都完整，无需补全。";
        this.store.addOperation("cover_retry", j.message, null, { total: 0 });
        return { succeeded: 0, skipped: 0, failed: 0 };
      }
      const applyOptions = {
        writeNfo: true,
        downloadPoster: true,
        downloadFanart: false,
        renameEnabled: false,
        moveEnabled: false,
        folderPerWork: false,
        folderGroupBy: "none",
      };
      const errors = [];
      let filled = 0;
      let skipped = 0;
      let failed = 0;
      j.message = `正在补全缺失封面（共 ${targets.length} 个已刮削文件）…`;
      for (const [workId, group] of groups) {
        if (j.cancelRequested) break;
        let work = group.work;
        if (!work.coverUrl || isPlaceholderImageUrl(work.coverUrl)) {
          const candidate = await this._findCoverCandidate(work);
          if (candidate?.coverUrl) {
            work = sanitizeWorkImages({
              ...work,
              coverUrl: candidate.coverUrl,
              fanartUrl: work.fanartUrl || candidate.fanartUrl || "",
              sampleImages: work.sampleImages && work.sampleImages.length ? work.sampleImages : candidate.sampleImages || [],
            });
            this.store.db
              .prepare("UPDATE works SET cover_url = ?, fanart_url = ?, sample_images_json = ?, updated_at = ? WHERE id = ?")
              .run(work.coverUrl, work.fanartUrl || "", JSON.stringify(work.sampleImages || []), nowIso(), workId);
          } else {
            for (const row of group.rows) {
              j.current = row.filename;
              j.skipped += 1;
              j.processed += 1;
              skipped += 1;
            }
            continue;
          }
        }
        for (const row of group.rows) {
          if (j.cancelRequested) break;
          j.current = row.filename;
          try {
            await applyWorkToFile({
              store: this.store,
              paths: this.paths,
              http: this.http,
              fileId: row.id,
              work: this._localizeWork(work),
              options: applyOptions,
            });
            const after = this.store.db.prepare("SELECT poster_written FROM files WHERE id = ?").get(row.id);
            if (after?.poster_written) {
              j.succeeded += 1;
              filled += 1;
            } else {
              j.failed += 1;
              failed += 1;
              const message = "未能下载封面海报（来源封面不可用）";
              errors.push({ fileId: row.id, filename: row.filename, message });
              j.errors.push({ fileId: row.id, filename: row.filename, message });
            }
          } catch (error) {
            j.failed += 1;
            failed += 1;
            errors.push({ fileId: row.id, filename: row.filename, message: error.message || String(error) });
            j.errors.push({ fileId: row.id, filename: row.filename, message: error.message || String(error) });
          } finally {
            j.processed += 1;
          }
        }
      }
      j.message = j.cancelRequested
        ? `补全封面已取消：成功 ${filled}，跳过 ${skipped}，失败 ${failed}`
        : `补全封面完成：成功 ${filled}，跳过 ${skipped}，失败 ${failed}`;
      this.store.addOperation("cover_retry", j.message, null, { succeeded: filled, skipped, failed, errors });
      return { succeeded: filled, skipped, failed, errors };
    });
    return this._publicJob(job);
  }

  listWorks({ q = "", limit = 50, offset = 0 } = {}) {
    const lim = Math.max(1, Math.min(200, Number(limit) || 50));
    const off = Math.max(0, Number(offset) || 0);
    const { total, rows } = this.store.listWorks(q, lim, off);
    const workIds = rows.map((row) => row.id);
    const filesByWork = new Map();
    if (workIds.length) {
      const fileRows = this.store.db
        .prepare(
          `SELECT matched_work_id, id, filename, match_status, poster_path, poster_written, size
           FROM files WHERE matched_work_id IN (${workIds.map(() => "?").join(",")}) ORDER BY id`,
        )
        .all(...workIds);
      for (const file of fileRows) {
        if (!filesByWork.has(file.matched_work_id)) filesByWork.set(file.matched_work_id, []);
        filesByWork.get(file.matched_work_id).push(file);
      }
    }
    const works = rows.map((row) => {
      const work = this._localizeWork(workRowToPublic(row));
      const files = filesByWork.get(row.id) || [];
      const posterFile = files.find((f) => this._posterExists(f));
      return {
        ...work,
        localPosterUrl: posterFile ? `/api/poster/${posterFile.id}` : null,
        fileCount: files.length,
        files: files.map((f) => ({ id: f.id, filename: f.filename, status: f.match_status, size: Number(f.size || 0) })),
      };
    });
    return { total, works };
  }

  /**
   * 统一系列作品标题格式：把不同来源的写法（「美尻犯XXIII」「美尻犯 XXIV」「生撮り8」
   * 「【Secret Film】 生撮り 8 -欲情少年密撮-」「CLIMAX VIII」）统一成「系列名 卷号」（阿拉伯数字）。
   * 只在能确认「系列名 + 卷号」时改标题，其它作品保持不动。
   * dryRun=true 只返回将要改动的清单，不写库。
   */
  normalizeSeriesTitles({ dryRun = false } = {}) {
    const rows = this.store.db.prepare("SELECT id, source, code, title, series FROM works ORDER BY id").all();
    const inferredCounts = new Map();
    for (const row of rows) {
      const inferred = inferSeriesName(row.title || "");
      if (!inferred) continue;
      const key = normalizeTitleForCompare(inferred);
      if (key) inferredCounts.set(key, (inferredCounts.get(key) || 0) + 1);
    }
    const items = [];
    for (const row of rows) {
      const plan = planSeriesTitle(row.title || "", row.series || "", { inferredCounts });
      if (!plan) continue;
      items.push({
        id: row.id,
        source: row.source || "",
        code: row.code || "",
        before: row.title,
        after: plan.title,
        series: plan.series,
        volume: plan.volume,
        inferred: plan.inferred,
      });
    }
    if (!dryRun && items.length) {
      const now = nowIso();
      const update = this.store.db.prepare("UPDATE works SET title = ?, updated_at = ? WHERE id = ?");
      this.store.transaction(() => {
        for (const item of items) update.run(item.after, now, item.id);
      });
      this.store.addOperation(
        "series-normalize",
        `统一系列命名：${items.length} 部作品的标题改为「系列名 卷号」`,
        null,
        { changed: items.length },
      );
    }
    return {
      total: rows.length,
      changed: items.length,
      dryRun: Boolean(dryRun),
      items: items.slice(0, 200),
    };
  }

  dashboard() {
    const counts = { total: 0, unmatched: 0, noresult: 0, candidates: 0, ready: 0, applied: 0, ignored: 0, error: 0 };
    for (const row of this.store.db.prepare("SELECT match_status AS status, COUNT(*) AS n FROM files GROUP BY match_status").all()) {
      counts[row.status] = row.n;
      counts.total += row.n;
    }
    const works = this.store.db
      .prepare("SELECT COUNT(*) AS n FROM works w WHERE EXISTS (SELECT 1 FROM files f WHERE f.matched_work_id = w.id)")
      .get().n;
    const actorSet = new Set();
    for (const row of this.store.db
      .prepare(
        "SELECT w.actors_json FROM works w WHERE EXISTS (SELECT 1 FROM files f WHERE f.matched_work_id = w.id) GROUP BY w.id",
      )
      .all()) {
      for (const actor of safeJsonArray(row.actors_json)) {
        const name = typeof actor === "string" ? actor : actor?.name;
        if (name) actorSet.add(String(name));
      }
    }
    const settings = this.getSettings();
    const providers = listProviderInfo().map((p) => ({
      ...p,
      enabled: settings.providers?.[p.id]?.enabled !== false,
    }));
    const providerGroups = listProviderGroups().map((group) => ({
      ...group,
      enabled: settings.providerGroups?.[group.id]?.enabled !== false,
    }));
    return {
      stats: {
        totalFiles: counts.total,
        unmatched: counts.unmatched,
        noresult: counts.noresult,
        candidates: counts.candidates,
        ready: counts.ready,
        applied: counts.applied,
        ignored: counts.ignored,
        errors: counts.error,
        works,
        actors: actorSet.size,
      },
      recentJobs: this.listJobs(6),
      providers,
      providerGroups,
      dataDir: this.paths.dataDir,
      version: VERSION,
      network: networkBridgeInfo(),
    };
  }
}
