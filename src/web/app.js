/* ==========================================================================
   GVScraper · 本地影片档案
   原生 ES Module · 零外部依赖
   所有后端文本都通过 DOM textContent 写入，不拼接未知 HTML。
   ========================================================================== */

const API_BASE = location.protocol === "http:" || location.protocol === "https:" ? "" : "http://127.0.0.1:8765";
const SVG_NS = "http://www.w3.org/2000/svg";
const FILES_LIMIT = 50;
const FILES_PAGE_SIZES = [10, 30, 50, 100, 200];
const WORKS_LIMIT = 30;
const WORKS_PAGE_SIZES = [10, 30, 50, 100, 200];
const PAGE_SIZE_STORAGE_KEYS = {
  files: "gvscraper.files.pageSize",
  works: "gvscraper.works.pageSize",
};
const SEARCH_TIMEOUT = 120000;

function readStoredPageSize(kind, allowed, fallback) {
  try {
    const value = Number(localStorage.getItem(PAGE_SIZE_STORAGE_KEYS[kind]));
    if (allowed.includes(value)) return value;
  } catch {
    // 浏览器禁用本地存储时使用默认值。
  }
  return fallback;
}

function rememberPageSize(kind, value) {
  try {
    localStorage.setItem(PAGE_SIZE_STORAGE_KEYS[kind], String(value));
  } catch {
    // ignore
  }
}

const VIEW_META = {
  dashboard: { title: "概览", eyebrow: "GV ARCHIVE · 总览" },
  library: { title: "文件库", eyebrow: "GV LIBRARY · 文件" },
  works: { title: "作品库", eyebrow: "GV LIBRARY · 作品" },
  settings: { title: "设置", eyebrow: "PREFERENCES · 本地配置" },
};

const STATUS_META = {
  unmatched: { label: "待匹配" },
  noresult: { label: "无结果" },
  candidates: { label: "待确认" },
  ready: { label: "可应用" },
  applied: { label: "已完成" },
  ignored: { label: "已忽略" },
  error: { label: "错误" },
};

const LIBRARY_TABS = [
  { status: "all", label: "全部", countKey: "totalFiles" },
  { status: "unmatched", label: "待匹配", countKey: "unmatched" },
  { status: "noresult", label: "无结果", countKey: "noresult" },
  { status: "candidates", label: "待确认", countKey: "candidates" },
  { status: "ready", label: "可应用", countKey: "ready" },
  { status: "applied", label: "已完成", countKey: "applied" },
  { status: "ignored", label: "已忽略", countKey: "ignored" },
  { status: "error", label: "错误", countKey: "errors" },
];

const JOB_STATUS_META = {
  queued: { label: "排队中" },
  running: { label: "运行中" },
  done: { label: "已完成" },
  failed: { label: "失败" },
  cancelled: { label: "已取消" },
};

const SEARCHABLE_STATUSES = new Set(["unmatched", "noresult", "candidates", "error"]);
const IMPORTABLE_STATUSES = new Set(["unmatched", "noresult", "candidates", "error"]);
const APPLYABLE_STATUSES = new Set(["ready", "applied"]);
const ACTIVE_JOB_STATUSES = new Set(["queued", "running"]);
const VALID_LIBRARY_STATUSES = new Set(["all", "unmatched", "noresult", "candidates", "ready", "applied", "ignored", "error"]);

const DEFAULT_SETTINGS = {
  providers: { gvwiki: { enabled: true }, kocompany: { enabled: true } },
  providerGroups: { japan: { enabled: true } },
  localPort: 8765,
  lanAccess: false,
  ckDownloadLoginId: "",
  ckDownloadPassword: "",
  requestDelayMs: 900,
  gvwikiSearchIntervalMs: 8000,
  minAutoScore: 0.9,
  downloadPoster: true,
  downloadFanart: false,
  translateTags: true,
  renameEnabled: false,
  renameTemplate: "{code} - {title}{partSuffix}",
  renameMaxLength: 150,
  stripTitlePromotions: true,
  moveEnabled: false,
  moveToDir: "",
  folderPerWork: false,
  folderTemplate: "{code} {title}",
  folderGroupBy: "none",
  folderGroupPath: [],
  folderSeriesSubfolder: false,
};

const FOLDER_GROUP_OPTIONS = [
  { value: "none", label: "不分组" },
  { value: "label", label: "按厂牌（label，缺失回退制作商）" },
  { value: "studio", label: "按制作商（studio）" },
  { value: "codeSeries", label: "按番号系列（如 KPAN / BR / HNK）" },
  { value: "series", label: "按作品系列（如 美尻犯 / 生撮り）" },
];

// 可选的分类层级：选哪几类、按什么顺序，就逐层生成对应的文件夹。
const FOLDER_GROUP_LEVEL_OPTIONS = [
  { value: "studio", label: "厂商（studio）", sample: "KO VIDEO" },
  { value: "label", label: "厂牌（label）", sample: "DEEP" },
  { value: "series", label: "作品系列（series）", sample: "猥褻カメラ" },
  { value: "codeSeries", label: "番号系列（KPAN / BR 等）", sample: "KPAN" },
];

function normalizeFolderGroupPath(pathValue, legacyGroupBy, legacySeriesSubfolder) {
  const levels = [];
  const push = (value) => {
    const level = asText(value);
    if (!level || level === "none") return;
    if (!FOLDER_GROUP_LEVEL_OPTIONS.some((option) => option.value === level)) return;
    if (levels.includes(level)) return;
    levels.push(level);
  };
  if (Array.isArray(pathValue)) for (const item of pathValue) push(item);
  if (!levels.length) {
    const legacy = asText(legacyGroupBy) || "none";
    if (FOLDER_GROUP_OPTIONS.some((option) => option.value === legacy)) push(legacy);
    if (levels.length && legacySeriesSubfolder === true) push("series");
  }
  return levels.slice(0, 3);
}

const ICON_NAMES = new Set([
  "film", "dashboard", "file-text", "layers", "settings", "plus", "scan", "sparkles", "search", "refresh",
  "rotate-ccw", "x", "check", "check-circle", "alert-triangle", "alert-circle", "info", "folder", "trash",
  "chevron-left", "chevron-right", "chevron-down", "external", "link", "image", "images", "clock", "activity",
  "menu", "eye", "eye-off", "users", "tag", "calendar", "studio", "database", "signal", "arrow-right",
  "arrow-up-right", "save", "cancel", "copy", "clapper", "shield",
]);

const state = {
  view: "dashboard",
  health: { data: null, error: null, loading: true },
  healthRequestInFlight: false,
  dashboard: { data: null, loading: true, error: null },
  stats: null,
  roots: { items: [], loading: true, loaded: false, error: null },
  activity: { items: [], loading: true, loaded: false, error: null },
  jobs: [],
  jobsLoaded: false,
  jobsLoading: true,
  jobsError: null,
  jobsPollError: null,
  jobTimer: null,
  jobPollBusy: false,
  jobRefreshTimer: null,
  cancellingJobs: new Set(),
  verificationPromptKeys: new Set(),
  files: { items: [], total: 0, limit: FILES_LIMIT, offset: 0, loading: true, loaded: false, error: null, showSkeleton: true, key: null },
  library: { status: "all", q: "", rootId: "", cover: "", page: 1 },
  libraryAbort: null,
  selected: new Set(),
  inflight: new Map(),
  heroProvidersOpen: false,
  batch: {
    active: false, finished: false, cancelled: false, jobId: null, runId: 0, ids: [], index: 0, total: 0,
    succeeded: 0, noResult: 0, failed: 0, skipped: 0, currentId: null, currentName: "", cancelRequested: false,
    controller: null, errors: [], startedAt: null, finishedAt: null, preparing: false,
  },
  batchRunSeq: 0,
  batchResetSubmitting: false,
  bulkArchiveSubmitting: false,
  batchApplySubmitting: false,
  batchApplyAllPreparing: false,
  batchApplyThreshold: 0,
  pickingMoveDir: false,
  directoryPicker: null,
  batchDockOpen: false,
  coverRetrySubmitting: false,
  nfoSyncSubmitting: false,
  seriesNormalizeSubmitting: false,
  actorImageSubmitting: false,
  actorArtworkSubmitting: false,
  works: { items: [], total: 0, limit: WORKS_LIMIT, loading: true, loaded: false, error: null, showSkeleton: true, q: "", page: 1, key: null },
  worksAbort: null,
  settings: { data: null, providers: [], groups: [], loading: false, loaded: false, error: null },
  settingsDraft: null,
  settingsBaseline: null,
  settingsSaving: false,
  settingsSaveError: null,
  settingsReqInFlight: false,
  settingsReqSeq: 0,
  drawer: createEmptyDrawer(),
  drawerRendered: false,
  drawerRenderedFileId: null,
  modal: null,
  modalRendered: false,
  lastFocus: null,
  lastFocusBeforeModal: null,
  scanSubmitting: false,
  libraryReqSeq: 0,
  libraryMetaSeq: 0,
  worksReqSeq: 0,
  dashboardSeq: 0,
  detailSeq: 0,
  routeInitialized: false,
};

let fileSearchTimer = null;
let worksSearchTimer = null;
let mutationRefreshTimer = null;

function createEmptyDrawer() {
  return {
    fileId: null, detail: null, loading: false, error: null, busy: null, searching: false,
    searchStartedAt: 0, searchTimer: null, searchAbort: null, actionError: null, query: "",
    importUrl: "", importError: null, nfoExpanded: false, applyResult: null, selectingIndex: null, openTarget: null,
    collapsedSources: new Set(),
  };
}

/* --------------------------------------------------------------------------
   DOM / 基础工具
   -------------------------------------------------------------------------- */

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) appendChildren(parent, child);
    else if (child instanceof Node) parent.appendChild(child);
    else parent.appendChild(document.createTextNode(String(child)));
  }
}

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = String(value);
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key === "style" && typeof value === "object") {
        for (const [prop, val] of Object.entries(value)) {
          if (prop.startsWith("--")) node.style.setProperty(prop, val);
          else node.style[prop] = val;
        }
      } else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (["checked", "disabled", "selected", "value", "indeterminate", "readOnly", "required"].includes(key)) {
        node[key] = value;
      } else {
        node.setAttribute(key, value === true ? "" : String(value));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function svgIcon(name, extraClass = "") {
  const safe = ICON_NAMES.has(name) ? name : "film";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", `icon${extraClass ? ` ${extraClass}` : ""}`);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${safe}`);
  svg.appendChild(use);
  return svg;
}

function $(id) {
  return document.getElementById(id);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function asText(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function num(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isFiniteNumber(value) {
  if (value === null || value === undefined || value === "") return false;
  return Number.isFinite(Number(value));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function errorMessage(error, fallback = "操作失败") {
  if (error && typeof error.message === "string" && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}

function fmtInt(value) {
  const n = num(value, 0);
  try {
    return Math.round(n).toLocaleString("zh-CN");
  } catch {
    return String(Math.round(n));
  }
}

const dtfFull = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const dtfShort = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function parseDateValue(value) {
  if (value === null || value === undefined || value === "") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatDateTime(value, fallback = "—") {
  const d = parseDateValue(value);
  return d ? dtfFull.format(d) : fallback;
}

function formatShortDate(value, fallback = "—") {
  const d = parseDateValue(value);
  return d ? dtfShort.format(d) : fallback;
}

function formatRelative(value, fallback = "—") {
  const d = parseDateValue(value);
  if (!d) return fallback;
  const diff = Date.now() - d.getTime();
  if (diff < 0) return "刚刚";
  if (diff < 45000) return "刚刚";
  if (diff < 3600000) return `${Math.max(1, Math.round(diff / 60000))} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 172800000) return "昨天";
  if (diff < 2592000000) return `${Math.floor(diff / 86400000)} 天前`;
  return dtfFull.format(d);
}

function formatBytes(value) {
  if (!isFiniteNumber(value) || Number(value) < 0) return "—";
  let n = Number(value);
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do {
    n /= 1024;
    i += 1;
  } while (n >= 1024 && i < units.length - 1);
  const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return `${n.toFixed(digits)} ${units[i]}`;
}

function formatRuntimeLabel(value) {
  if (!isFiniteNumber(value) || Number(value) <= 0) return "";
  const total = Math.round(Number(value));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const clock =
    hours > 0
      ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`
      : `${String(minutes).padStart(2, "0")}:00`;
  return hours > 0 ? `${clock}（${total}分钟）` : clock;
}

function formatDurationLabel(value) {
  if (!isFiniteNumber(value) || Number(value) <= 0) return "";
  const total = Math.round(Number(value));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const clock =
    hours > 0
      ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  const totalMinutes = Math.max(1, Math.floor(total / 60));
  return hours > 0 ? `${clock}（${totalMinutes}分钟）` : clock;
}

function scorePercent(score, allowZero = false) {
  if (!isFiniteNumber(score)) return null;
  const n = Number(score);
  if (!allowZero && n <= 0) return null;
  return Math.round(clamp(n, 0, 1) * 100);
}

function safeHttpUrl(value) {
  const raw = asText(value).trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.href;
  } catch {
    return null;
  }
}

function apiImageUrl(raw) {
  const safe = safeHttpUrl(raw);
  if (!safe) return null;
  return `${API_BASE}/api/image?url=${encodeURIComponent(safe)}`;
}

function localPosterSrc(value) {
  const raw = asText(value);
  if (/^\/api\/(?:poster|custom-cover)\/\d+(?:\?[^#]*)?$/.test(raw)) return `${API_BASE}${raw}`;
  return null;
}

function posterTone(seed) {
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) sum = (sum + seed.charCodeAt(i) * (i + 3)) % 9973;
  return sum % 3;
}

function createPoster({ localPosterUrl = null, remoteUrl = "", title = "", code = "", className = "" } = {}) {
  const sources = [];
  const local = localPosterSrc(localPosterUrl);
  const remote = apiImageUrl(remoteUrl);
  if (local) sources.push(local);
  if (remote && remote !== local) sources.push(remote);
  const tone = posterTone(`${asText(code)}|${asText(title)}`);
  const frame = el("div", { class: `poster-frame poster-tone-${tone}${className ? ` ${className}` : ""}` });
  frame.appendChild(
    el(
      "div",
      { class: "poster-fallback", "aria-hidden": "true" },
      el("span", { class: "poster-mark", text: "GV ARCHIVE" }),
      svgIcon("film", "poster-glyph"),
      el("span", { class: "poster-code", text: asText(code) || "NO COVER" }),
    ),
  );
  if (sources.length) {
    const img = el("img", { alt: title ? `《${asText(title)}》封面` : "作品封面", loading: "lazy", decoding: "async" });
    let index = 0;
    img.addEventListener("load", () => {
      img.classList.add("is-loaded");
      frame.classList.remove("image-failed");
    });
    img.addEventListener("error", () => {
      img.classList.remove("is-loaded");
      index += 1;
      if (index < sources.length) img.src = sources[index];
      else frame.classList.add("image-failed");
    });
    img.src = sources[0];
    frame.appendChild(img);
  }
  return frame;
}

function getFileActors(file) {
  const raw = asArray(file?.parsedActors);
  return raw.map((item) => (typeof item === "string" ? item : asText(item?.name))).map((s) => s.trim()).filter(Boolean);
}

function getActorNames(list) {
  return asArray(list).map((item) => (typeof item === "string" ? item : asText(item?.name))).map((s) => s.trim()).filter(Boolean);
}

function normalizeStats(raw) {
  const src = asObject(raw);
  return {
    totalFiles: num(src.totalFiles, 0),
    unmatched: num(src.unmatched, 0),
    noresult: num(src.noresult, 0),
    candidates: num(src.candidates, 0),
    ready: num(src.ready, 0),
    applied: num(src.applied, 0),
    ignored: num(src.ignored, 0),
    errors: num(src.errors, 0),
    works: num(src.works, 0),
    actors: num(src.actors, 0),
  };
}

function statusMeta(status) {
  return STATUS_META[status] || { label: asText(status) || "未知" };
}

function statusBadge(status) {
  const key = asText(status) || "unmatched";
  return el("span", { class: "status-badge", dataset: { status: key }, text: statusMeta(key).label });
}

function jobBadge(status) {
  const key = asText(status) || "queued";
  return el("span", { class: "status-badge job-badge", dataset: { jobStatus: key }, text: (JOB_STATUS_META[key] || { label: key }).label });
}

function isSearchableStatus(status) {
  return SEARCHABLE_STATUSES.has(status);
}

function isImportableStatus(status) {
  return IMPORTABLE_STATUSES.has(status);
}

function isApplyableStatus(status) {
  return APPLYABLE_STATUSES.has(status);
}

function isJobActive(job) {
  return Boolean(job) && ACTIVE_JOB_STATUSES.has(job.status);
}

function fileKey(file) {
  if (!file || file.id === null || file.id === undefined) return "";
  return String(file.id);
}

function getAllProviders() {
  if (asArray(state.settings.providers).length) return state.settings.providers;
  return asArray(state.dashboard.data?.providers);
}

function providerEnabled(providerId) {
  const id = asText(providerId);
  if (!id) return false;
  const found = getAllProviders().find((p) => asText(p.id) === id);
  const settings = asObject(state.settings.data?.settings);
  const savedProviders = asObject(settings.providers);
  const independent = Object.prototype.hasOwnProperty.call(savedProviders, id)
    ? asObject(savedProviders[id]).enabled !== false
    : found
      ? found.enabled !== false
      : true;
  if (!independent) return false;
  const groupId = asText(found?.group) || "japan";
  const groups = settings.providerGroups
    ? asObject(settings.providerGroups)
    : asObject(state.dashboard.data?.providerGroups);
  return asObject(groups[groupId]).enabled !== false;
}

function getEnabledProviders() {
  return getAllProviders().filter((p) => providerEnabled(p.id));
}

function providerName(providerId) {
  const id = asText(providerId);
  const found = getAllProviders().find((p) => asText(p.id) === id);
  return asText(found?.name) || id || "未知来源";
}

function sourceTone(sourceId, sourceName = "") {
  const needle = `${asText(sourceId)} ${asText(sourceName)}`.toLowerCase();
  if (needle.includes("gvwiki") || needle.includes("gv wiki") || needle.includes("gv wiki")) return "gvwiki";
  if (needle.includes("ko")) return "kocompany";
  return "default";
}

function sourceBadge(sourceId, sourceName = "") {
  const name = asText(sourceName) || providerName(sourceId);
  return el("span", { class: "source-badge", dataset: { tone: sourceTone(sourceId, name) }, text: name });
}

function workIsSelected(candidate, work) {
  if (!candidate || !work) return false;
  return asText(candidate.source) === asText(work.source) && asText(candidate.externalId) === asText(work.externalId) && (asText(candidate.externalId) !== "" || asText(candidate.sourceUrl) === asText(work.sourceUrl));
}

function getApplyDefaults() {
  const s = asObject(state.settings.data?.settings);
  return {
    downloadPoster: s.downloadPoster !== false,
    downloadFanart: s.downloadFanart === true,
  };
}

function makeButton({ label, action, icon = "", variant = "outline", size = "", dataset = {}, title = "", disabled = false, type = "button", extraClass = "", ariaLabel = "" }) {
  const classes = ["btn"];
  if (variant) classes.push(`btn-${variant}`);
  if (size) classes.push(`btn-${size}`);
  if (extraClass) classes.push(extraClass);
  const attrs = { class: classes.join(" "), type, disabled };
  if (action) attrs.dataset = { action, ...dataset };
  if (title) attrs.title = title;
  if (ariaLabel) attrs["aria-label"] = ariaLabel;
  const btn = el("button", attrs);
  if (icon) btn.appendChild(svgIcon(icon));
  if (label) btn.appendChild(document.createTextNode(label));
  return btn;
}

/* --------------------------------------------------------------------------
   API 层
   -------------------------------------------------------------------------- */

async function api(path, { method = "GET", body, signal, timeoutMs = 20000, timeoutMessage = "请求超时，请稍后重试。" } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  let externalListening = false;

  try {
    if (signal) {
      if (signal.aborted) controller.abort();
      else {
        signal.addEventListener("abort", onExternalAbort, { once: true });
        externalListening = true;
      }
    }
    const headers = { Accept: "application/json" };
    const init = { method, headers, signal: controller.signal, cache: "no-store" };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, init);
    } catch (fetchError) {
      if (timedOut) {
        const err = new Error(timeoutMessage);
        err.code = "TIMEOUT";
        err.isTimeout = true;
        throw err;
      }
      if (fetchError && fetchError.name === "AbortError") {
        const err = new Error("请求已取消");
        err.code = "ABORTED";
        err.isAbort = true;
        throw err;
      }
      const err = new Error("无法连接本地服务，请确认 GVScraper 正在运行。");
      err.code = "NETWORK";
      err.cause = fetchError;
      throw err;
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    let data = null;
    let parseFailed = false;
    if (contentType.includes("json")) {
      try {
        data = await res.json();
      } catch {
        parseFailed = true;
      }
    } else {
      let text = "";
      try {
        text = await res.text();
      } catch {
        text = "";
      }
      if (text.trim()) {
        try {
          data = JSON.parse(text);
        } catch {
          parseFailed = true;
        }
      }
    }

    if (!res.ok) {
      const serverMessage = asObject(asObject(data).error).message;
      const err = new Error(asText(serverMessage).trim() || `请求失败（HTTP ${res.status}）`);
      err.status = res.status;
      err.code = asText(asObject(asObject(data).error).code) || "HTTP_ERROR";
      throw err;
    }
    if (data === null) {
      const err = new Error(parseFailed ? "服务器返回了无法解析的数据。" : "服务器返回了空响应。");
      err.code = "BAD_RESPONSE";
      throw err;
    }
    return data;
  } catch (error) {
    if (error && (error.status || error.code === "TIMEOUT" || error.code === "ABORTED" || error.code === "NETWORK" || error.code === "BAD_RESPONSE")) throw error;
    if (timedOut) {
      const err = new Error(timeoutMessage);
      err.code = "TIMEOUT";
      err.isTimeout = true;
      throw err;
    }
    if (error && error.name === "AbortError") {
      const err = new Error("请求已取消");
      err.code = "ABORTED";
      err.isAbort = true;
      throw err;
    }
    const err = new Error(errorMessage(error, "请求失败"));
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal && externalListening) signal.removeEventListener("abort", onExternalAbort);
  }
}

/* --------------------------------------------------------------------------
   Toast
   -------------------------------------------------------------------------- */

function dismissToast(node) {
  if (!node || !node.isConnected || node.classList.contains("is-leaving")) return;
  node.classList.add("is-leaving");
  setTimeout(() => node.remove(), 220);
}

function toast(message, type = "info", { duration } = {}) {
  const root = $("toast-root");
  if (!root) return;
  const kind = ["success", "error", "warning", "info"].includes(type) ? type : "info";
  const icons = { success: "check-circle", error: "alert-circle", warning: "alert-triangle", info: "info" };
  while (root.children.length >= 4) root.firstElementChild?.remove();
  const closeBtn = el("button", { class: "toast-close", type: "button", "aria-label": "关闭通知" }, svgIcon("x"));
  const node = el(
    "div",
    { class: `toast is-${kind}`, role: kind === "error" ? "alert" : "status" },
    svgIcon(icons[kind], "toast-icon"),
    el(
      "div",
      { class: "toast-body" },
      el("div", { class: "toast-message", text: asText(message) || "操作未完成" }),
    ),
    closeBtn,
  );
  root.appendChild(node);
  const ms = duration ?? (kind === "error" ? 6500 : kind === "warning" ? 5200 : 3800);
  const timer = setTimeout(() => dismissToast(node), ms);
  closeBtn.addEventListener("click", () => {
    clearTimeout(timer);
    dismissToast(node);
  });
}

/* --------------------------------------------------------------------------
   Chrome / 路由
   -------------------------------------------------------------------------- */

function updateTopbarJobPill() {
  const pill = $("topbar-job-pill");
  const text = $("topbar-job-text");
  if (!pill || !text) return;
  const active = state.jobs.filter(isJobActive);
  if (!active.length) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  text.textContent = `${active.length} 个任务运行中`;
}

function updateChrome() {
  const meta = VIEW_META[state.view] || VIEW_META.dashboard;
  document.title = `${meta.title} · GVScraper`;
  const titleEl = $("topbar-title");
  const eyebrowEl = $("topbar-eyebrow");
  if (titleEl) titleEl.textContent = meta.title;
  if (eyebrowEl) eyebrowEl.textContent = meta.eyebrow;

  document.querySelectorAll(".nav-item").forEach((link) => {
    const active = link.dataset.view === state.view;
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });

  const dataDir = asText(state.dashboard.data?.dataDir) || asText(state.health.data?.dataDir);
  const dirEl = $("sidebar-data-dir");
  if (dirEl) {
    dirEl.textContent = dataDir || (state.health.loading || state.dashboard.loading ? "读取中…" : "尚未连接");
    dirEl.title = dataDir || "";
  }
  const version = asText(state.health.data?.version) || asText(state.dashboard.data?.version) || "1.0.0";
  const versionEl = $("sidebar-version");
  if (versionEl) versionEl.textContent = `GVScraper v${version}`;

  const online = Boolean(state.health.data?.ok) && !state.health.error;
  const loading = state.health.loading && !state.health.data;
  const topPill = $("topbar-health");
  const topDot = $("topbar-health-dot");
  const topText = $("topbar-health-text");
  const sideDot = $("sidebar-status-dot");
  const sideText = $("sidebar-health-label");
  const stateName = loading ? "loading" : online ? "ok" : "offline";
  if (topPill) {
    topPill.dataset.state = stateName;
    topPill.title = online ? "本地服务连接正常，点击重新检查" : "检查本地服务状态";
  }
  for (const dot of [topDot, sideDot]) {
    if (!dot) continue;
    dot.classList.toggle("is-ok", stateName === "ok");
    dot.classList.toggle("is-offline", stateName === "offline");
    dot.classList.toggle("is-loading", stateName === "loading");
  }
  if (topText) topText.textContent = loading ? "正在连接" : online ? "本地服务正常" : "服务未连接";
  if (sideText) sideText.textContent = loading ? "连接中" : online ? "本地服务正常" : "服务未连接";
  updateTopbarJobPill();
}

function openSidebar() {
  document.body.classList.add("sidebar-open");
  $("menu-toggle")?.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
  if (!document.body.classList.contains("sidebar-open")) return;
  document.body.classList.remove("sidebar-open");
  $("menu-toggle")?.setAttribute("aria-expanded", "false");
}

function parseViewFromHash(rawHash = location.hash) {
  const raw = String(rawHash || "").replace(/^#\/?/, "").split("?")[0].trim().toLowerCase();
  return VIEW_META[raw] ? raw : "dashboard";
}

function navigateTo(view) {
  if (!VIEW_META[view]) return;
  closeSidebar();
  const targetHash = `#/${view}`;
  if (location.hash === targetHash) {
    handleRoute();
  } else {
    location.hash = targetHash;
  }
}

function handleRoute() {
  const view = parseViewFromHash();
  state.view = view;
  state.routeInitialized = true;
  closeSidebar();
  updateChrome();
  if (view !== "dashboard") ensureHealthLoaded();
  const main = $("view");
  if (main) main.scrollTop = 0;
  if (view === "dashboard") enterDashboard();
  else if (view === "library") enterLibrary();
  else if (view === "works") enterWorks();
  else enterSettings();
  window.scrollTo({ top: 0, behavior: "auto" });
}

/* --------------------------------------------------------------------------
   后台任务轮询
   -------------------------------------------------------------------------- */

function syncJobPolling() {
  const active = state.jobs.some((job) => isJobActive(job) && !job._pollLost);
  if (active && !state.jobTimer) {
    state.jobTimer = setInterval(() => {
      pollRunningJobs();
    }, 1400);
  } else if (!active && state.jobTimer) {
    clearInterval(state.jobTimer);
    state.jobTimer = null;
  }
}

function jobFinishedToast(job) {
  const typeLabel = job.type === "scan" ? "扫描" : job.type === "apply" ? "批量应用" : job.type === "cover" ? "补全封面" : job.type === "nfo" ? "同步 NFO 标签" : job.type === "search" ? "批量抓取" : job.type === "cleanup" ? "清理无主文件与空目录" : job.type === "actor" ? "刮削演员海报" : job.type === "actorart" ? "写入 .actors 头像" : "后台任务";
  const processed = num(job.processed, 0);
  const total = num(job.total, 0);
  if (job.status === "done") {
    const noResult = job.type === "search" ? num(job.noResult, 0) : 0;
    const hasIssue = num(job.failed, 0) > 0 || noResult > 0;
    toast(asText(job.message) || `${typeLabel}已完成（处理 ${processed}/${total}）。`, hasIssue ? "warning" : "success");
  } else if (job.status === "failed") {
    toast(`${typeLabel}失败：${asText(job.message) || "请查看任务错误详情"}`, "error");
  } else if (job.status === "cancelled") {
    toast(`${typeLabel}已取消 · 已处理 ${processed}/${total}。`, "info");
  }
}

function schedulePostJobRefresh() {
  clearTimeout(state.jobRefreshTimer);
  state.jobRefreshTimer = setTimeout(async () => {
    state.jobRefreshTimer = null;
    await refreshDashboard();
    if (state.files.loaded) await loadLibraryFiles({ showSkeleton: false });
    if (state.works.loaded) await loadWorks({ showSkeleton: false });
    if (state.drawer.fileId !== null && !state.drawer.busy && !state.drawer.searching) {
      await loadFileDetailSilently(state.drawer.fileId);
    }
  }, 180);
}

function onJobBecameTerminal(oldJob, job) {
  if (!oldJob || !job) return;
  jobFinishedToast(job);
  schedulePostJobRefresh();
}

function upsertJobAndPoll(job) {
  if (!job || typeof job !== "object" || job.id === undefined || job.id === null) return false;
  notifyJobVerification(job);
  const id = String(job.id);
  const idx = state.jobs.findIndex((item) => String(item.id) === id);
  if (idx < 0) return false;
  const old = state.jobs[idx];
  if (!isJobActive(old) && isJobActive(job)) return true;
  state.jobs[idx] = job;
  if (job.type === "search") syncBatchFromJob(job);
  if (isJobActive(old) && !isJobActive(job)) onJobBecameTerminal(old, job);
  updateChrome();
  syncJobPolling();
  renderJobRegions();
  return true;
}

function registerNewJob(job) {
  if (!job || typeof job !== "object" || job.id === undefined || job.id === null) return;
  notifyJobVerification(job);
  const id = String(job.id);
  if (state.jobs.some((item) => String(item.id) === id)) {
    handleJobUpdate(job);
    return;
  }
  state.jobs = [job, ...state.jobs].slice(0, 30);
  state.jobsLoaded = true;
  state.jobsLoading = false;
  state.jobsError = null;
  if (job.type === "search") syncBatchFromJob(job);
  updateChrome();
  syncJobPolling();
  renderJobRegions();
}

function handleJobUpdate(job) {
  if (upsertJobAndPoll(job)) return;
  registerNewJob(job);
}

async function pollRunningJobs() {
  if (state.jobPollBusy) return;
  const active = state.jobs.filter((job) => isJobActive(job) && !job._pollLost);
  if (!active.length) {
    syncJobPolling();
    return;
  }
  state.jobPollBusy = true;
  let anyOk = false;
  let lastError = null;
  await Promise.all(
    active.map(async (job) => {
      try {
        const updated = await api(`/api/jobs/${encodeURIComponent(job.id)}`, { timeoutMs: 8000 });
        anyOk = true;
        handleJobUpdate(updated);
      } catch (error) {
        lastError = error;
        if (error && error.status === 404) {
          const current = state.jobs.find((item) => String(item.id) === String(job.id));
          if (current && isJobActive(current)) current._pollLost = true;
        }
      }
    }),
  );
  state.jobPollBusy = false;
  if (anyOk) state.jobsPollError = null;
  else if (lastError) state.jobsPollError = errorMessage(lastError, "无法同步任务状态");
  updateChrome();
  syncJobPolling();
  renderJobRegions();
}

async function cancelJob(jobId) {
  const id = asText(jobId);
  if (!id || state.cancellingJobs.has(id)) return;
  state.cancellingJobs.add(id);
  renderJobRegions();
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST", body: {}, timeoutMs: 15000 });
    if (data?.job) handleJobUpdate(data.job);
    toast("已请求取消任务，当前正在处理的文件完成后停止。", "info");
  } catch (error) {
    toast(`取消任务失败：${errorMessage(error)}`, "error");
  } finally {
    state.cancellingJobs.delete(id);
    renderJobRegions();
  }
}

/* --------------------------------------------------------------------------
   仪表盘数据加载
   -------------------------------------------------------------------------- */

function applyDashboardPayload(data) {
  const src = asObject(data);
  state.dashboard.data = src;
  state.dashboard.loading = false;
  state.dashboard.error = null;
  state.stats = normalizeStats(src.stats);
  state.roots.loaded = true;
}

function applyJobsList(data) {
  const incoming = asArray(data?.jobs);
  const oldList = state.jobs;
  const oldById = new Map(oldList.map((job) => [String(job.id), job]));
  const merged = [];
  for (const job of incoming) {
    const id = String(job.id);
    const old = oldById.get(id);
    let next = job;
    if (old && isJobActive(old) && !isJobActive(job)) {
      // 服务端已进入终态，采用新状态并提示。
      onJobBecameTerminal(old, job);
    } else if (old && !isJobActive(old) && isJobActive(job)) {
      // 防止较早发出的列表请求覆盖刚轮询到的终态。
      next = old;
    }
    merged.push(next);
  }
  for (const old of oldList) {
    const id = String(old.id);
    if (isJobActive(old) && !old._pollLost && !merged.some((job) => String(job.id) === id)) merged.unshift(old);
  }
  state.jobs = merged.slice(0, 30);
  for (const job of state.jobs) {
    if (isJobActive(job)) notifyJobVerification(job);
  }
  state.jobsLoaded = true;
  state.jobsLoading = false;
  state.jobsError = null;
  const currentSearch = state.batch.jobId
    ? state.jobs.find((job) => String(job.id) === String(state.batch.jobId))
    : null;
  const activeSearch = state.jobs.find((job) => job.type === "search" && isJobActive(job));
  if (currentSearch) syncBatchFromJob(currentSearch);
  else if (activeSearch) syncBatchFromJob(activeSearch);
}

function syncMetaToCurrentView() {
  if (state.view === "library") {
    renderLibraryTabs();
    updateLibraryFilterControls();
    renderLibraryBulkbar();
  }
}

async function refreshJobsSnapshot() {
  try {
    const data = await api("/api/jobs?limit=12", { timeoutMs: 15000 });
    applyJobsList(data);
    state.jobsLoading = false;
    state.jobsError = null;
  } catch (error) {
    state.jobsLoading = false;
    state.jobsError = errorMessage(error, "无法同步后台任务");
  }
  updateChrome();
  syncJobPolling();
  if (state.view === "dashboard") renderDashboardView();
  renderJobRegions();
}

async function refreshDashboard({ notify = false } = {}) {
  const seq = ++state.dashboardSeq;
  const results = await Promise.allSettled([
    api("/api/dashboard", { timeoutMs: 15000 }),
    api("/api/roots", { timeoutMs: 15000 }),
    api("/api/health", { timeoutMs: 10000 }),
  ]);
  if (seq !== state.dashboardSeq) return;
  const [dashRes, rootsRes, healthRes] = results;
  let firstError = null;

  if (dashRes.status === "fulfilled") {
    applyDashboardPayload(dashRes.value);
  } else {
    const message = errorMessage(dashRes.reason, "加载概览失败");
    state.dashboard.error = message;
    state.dashboard.loading = false;
    if (!firstError) firstError = message;
  }

  if (rootsRes.status === "fulfilled") {
    state.roots.items = asArray(rootsRes.value?.roots);
    state.roots.loaded = true;
    state.roots.loading = false;
    state.roots.error = null;
  } else {
    const message = errorMessage(rootsRes.reason, "加载媒体目录失败");
    state.roots.loading = false;
    state.roots.error = message;
    if (!firstError) firstError = message;
  }

  if (healthRes.status === "fulfilled") {
    state.health = { data: healthRes.value, error: null, loading: false };
  } else {
    state.health = { data: null, error: errorMessage(healthRes.reason, "无法连接本地服务"), loading: false };
  }

  updateChrome();
  syncJobPolling();
  if (state.view === "dashboard") renderDashboardView();
  syncMetaToCurrentView();

  if (notify) {
    if (firstError) toast(`刷新失败：${firstError}`, "error");
    else toast("数据已刷新。", "success");
  }

  // 最近操作和后台任务属于次要面板；放在主概览之后加载，避免拖慢首屏。
  Promise.allSettled([
    api("/api/activity?limit=12", { timeoutMs: 15000 }),
    api("/api/jobs?limit=12", { timeoutMs: 15000 }),
  ]).then(([activityRes, jobsRes]) => {
    if (seq !== state.dashboardSeq) return;
    if (activityRes.status === "fulfilled") {
      state.activity.items = asArray(activityRes.value?.activity);
      state.activity.loaded = true;
      state.activity.loading = false;
      state.activity.error = null;
    } else {
      const message = errorMessage(activityRes.reason, "加载最近操作失败");
      state.activity.loading = false;
      state.activity.error = message;
    }
    if (jobsRes.status === "fulfilled") {
      applyJobsList(jobsRes.value);
    } else {
      const message = errorMessage(jobsRes.reason, "加载任务失败");
      state.jobsLoading = false;
      state.jobsError = message;
    }
    updateChrome();
    syncJobPolling();
    if (state.view === "dashboard") renderDashboardView();
    syncMetaToCurrentView();
  });
}

async function refreshHealthOnly(notify = false) {
  state.health.loading = true;
  updateChrome();
  try {
    const data = await api("/api/health", { timeoutMs: 8000 });
    state.health = { data, error: null, loading: false };
    updateChrome();
    if (notify) toast("本地服务连接正常。", "success");
    return true;
  } catch (error) {
    state.health = { data: null, error: errorMessage(error, "无法连接本地服务"), loading: false };
    updateChrome();
    if (notify) toast(`服务状态检查失败：${state.health.error}`, "error");
    return false;
  }
}

async function ensureHealthLoaded() {
  if (state.health.data || state.healthRequestInFlight) return;
  state.healthRequestInFlight = true;
  try {
    const data = await api("/api/health", { timeoutMs: 8000 });
    state.health = { data, error: null, loading: false };
  } catch (error) {
    state.health = { data: null, error: errorMessage(error, "无法连接本地服务"), loading: false };
  } finally {
    state.healthRequestInFlight = false;
    updateChrome();
  }
}

async function handleHealthClick() {
  const ok = await refreshHealthOnly(false);
  if (!ok) {
    toast(state.health.error || "无法连接本地服务。", "error");
    return;
  }
  toast("本地服务连接正常。", "success");
  if (state.view === "dashboard") {
    await refreshDashboard();
  } else if (state.view === "library") {
    await refreshLibraryMeta();
    await loadLibraryFiles({ showSkeleton: false });
  } else if (state.view === "works") {
    await loadWorks({ showSkeleton: false });
  } else if (state.view === "settings" && !state.settings.loaded) {
    loadSettingsData();
  }
}

function enterDashboard() {
  if (!state.dashboard.data) {
    state.dashboard.loading = true;
    state.dashboard.error = null;
  }
  if (!state.roots.loaded) {
    state.roots.loading = true;
    state.roots.error = null;
  }
  if (!state.activity.loaded) {
    state.activity.loading = true;
    state.activity.error = null;
  }
  if (!state.jobsLoaded) {
    state.jobsLoading = true;
    state.jobsError = null;
  }
  renderDashboardView();
  refreshDashboard();
}

/* --------------------------------------------------------------------------
   仪表盘渲染
   -------------------------------------------------------------------------- */

function buildPageLead(text, actions = []) {
  return el("div", { class: "page-lead" }, el("p", { text }), actions.length ? el("div", { class: "page-lead-actions" }, actions) : null);
}

function buildStateBlock({ icon = "info", tone = "", title, desc = "", actions = [], compact = false }) {
  const box = el("div", { class: `state-block${compact ? " is-compact" : ""}` });
  box.appendChild(el("div", { class: `state-icon${tone === "error" ? " is-error" : ""}` }, svgIcon(icon)));
  box.appendChild(el("div", { class: "state-title", text: title }));
  if (desc) box.appendChild(el("p", { class: "state-desc", text: desc }));
  if (actions.length) box.appendChild(el("div", { class: "state-actions" }, actions.map((cfg) => makeButton(cfg))));
  return box;
}

function buildInlineAlert({ tone = "info", icon = "info", text, action = null }) {
  const alert = el(
    "div",
    { class: `inline-alert is-${tone}`, role: tone === "error" ? "alert" : "status" },
    svgIcon(icon),
    el(
      "div",
      { class: "inline-alert-content" },
      el("div", { text }),
    ),
  );
  if (action) alert.appendChild(makeButton({ size: "sm", variant: "outline", ...action }));
  return alert;
}

function buildHero() {
  const stats = state.stats || normalizeStats({});
  const hasRoots = state.roots.items.length > 0;
  const enabledProviders = getEnabledProviders();
  const pendingCount = stats.unmatched + stats.errors + stats.noresult;
  const scanDisabled = state.scanSubmitting || !state.roots.loaded || !hasRoots;
  const scanTitle = state.scanSubmitting
    ? "正在启动扫描任务"
    : !state.roots.loaded
      ? "正在读取媒体目录"
      : !hasRoots
        ? "请先添加媒体目录"
        : "扫描全部媒体目录";
  const batchDisabled = state.batch.preparing || state.batch.active || !state.stats || pendingCount === 0;
  const batchTitle = state.batch.active
    ? "批量抓取进行中，可在右下角查看进度"
    : state.batch.preparing
      ? "正在整理待抓取文件列表"
      : !state.stats
        ? "正在读取片库状态"
        : pendingCount === 0
          ? "没有待匹配、错误或无结果的文件"
          : `批量抓取 ${pendingCount} 个待匹配、错误或无结果文件`;

  const subtitle = !state.stats
    ? "正在读取片库状态…"
    : stats.totalFiles === 0
      ? "还没有索引任何文件。添加媒体目录并扫描，即可开始整理片库。"
      : `已索引 ${fmtInt(stats.totalFiles)} 个文件，归档 ${fmtInt(stats.works)} 部作品、${fmtInt(stats.actors)} 位演员。索引与导出结果都保存在本机。`;

  const actions = el("div", { class: "hero-actions" });
  actions.appendChild(makeButton({ label: "添加媒体目录", action: "open-add-root", icon: "plus", variant: "primary" }));
  const scanBtn = el("button", { class: "btn btn-outline", type: "button", dataset: { action: "start-scan" }, disabled: scanDisabled, title: scanTitle });
  if (state.scanSubmitting) scanBtn.appendChild(el("span", { class: "spinner spinner-sm" }));
  else scanBtn.appendChild(svgIcon("scan"));
  scanBtn.appendChild(document.createTextNode(state.scanSubmitting ? "正在启动扫描…" : hasRoots && state.roots.loaded ? "扫描全部" : "扫描全部"));
  actions.appendChild(scanBtn);
  const batchBtn = el("button", { class: "btn btn-outline", type: "button", dataset: { action: "batch-fetch-dashboard" }, disabled: batchDisabled, title: batchTitle });
  if (state.batch.preparing || state.batch.active) batchBtn.appendChild(el("span", { class: "spinner spinner-sm" }));
  else batchBtn.appendChild(svgIcon("sparkles"));
  batchBtn.appendChild(document.createTextNode(state.batch.preparing ? "正在整理列表…" : state.batch.active ? "批量抓取进行中" : "批量抓取"));
  actions.appendChild(batchBtn);

  const meta = el("div", { class: "hero-meta" }, el("span", { class: "hero-meta-label", text: "已启用来源" }));
  if (enabledProviders.length) {
    const kindLabels = { official: "厂商", distributor: "分销商", database: "资料库", other: "其他" };
    const kindOrder = ["official", "distributor", "database", "other"];
    const kindOf = (provider) => {
      const value = asText(provider?.kind).toLowerCase();
      return /^[a-z]+$/.test(value) ? value : "database";
    };
    const byKind = new Map();
    for (const provider of enabledProviders) {
      const kind = kindOf(provider);
      const bucket = byKind.get(kind) || [];
      bucket.push(provider);
      byKind.set(kind, bucket);
    }
    meta.appendChild(el("span", { class: "hero-provider-total", text: `共 ${enabledProviders.length} 个` }));
    for (const kind of kindOrder) {
      const list = byKind.get(kind);
      if (!list || !list.length) continue;
      meta.appendChild(
        el("span", { class: `hero-provider-tag is-${kind}`, text: `${kindLabels[kind] || "其他"} ${list.length}` }),
      );
    }
    const open = state.heroProvidersOpen === true;
    const toggle = el("button", {
      class: `hero-provider-toggle${open ? " is-open" : ""}`,
      type: "button",
      "aria-expanded": open ? "true" : "false",
      dataset: { action: "toggle-hero-providers" },
      title: open ? "收起来源列表" : "展开来源列表",
    });
    toggle.appendChild(el("span", { text: open ? "收起" : "查看来源" }));
    toggle.appendChild(svgIcon("chevron-down", "hero-provider-toggle-icon"));
    meta.appendChild(toggle);
    if (open) {
      const panel = el("div", { class: "hero-provider-panel" });
      for (const kind of kindOrder) {
        const list = byKind.get(kind);
        if (!list || !list.length) continue;
        const names = list
          .map((provider) => asText(provider.name) || asText(provider.id) || "未命名来源")
          .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
        panel.appendChild(
          el(
            "div",
            { class: "hero-provider-group" },
            el("span", { class: `hero-provider-group-title is-${kind}`, text: `${kindLabels[kind] || "其他"}（${list.length}）` }),
            el("span", { class: "hero-provider-group-names", text: names.join(" · ") }),
          ),
        );
      }
      meta.appendChild(panel);
    }
  } else {
    meta.appendChild(el("span", { text: "尚未启用任何来源" }));
    meta.appendChild(makeButton({ label: "前往设置", action: "navigate-view", icon: "", variant: "ghost", size: "sm", dataset: { view: "settings" } }));
  }

  const content = el(
    "div",
    { class: "hero-content" },
    el("span", { class: "hero-eyebrow", text: "LOCAL FILM ARCHIVE" }),
    el("h2", { class: "hero-title", text: stats.totalFiles === 0 && state.stats ? "从整理本地片库开始" : "本地影片档案" }),
    el("p", { class: "hero-text", text: subtitle }),
    actions,
    meta,
  );

  const art = el(
    "div",
    { class: "hero-art", "aria-hidden": "true" },
    el("span", { class: "hero-art-glow" }),
    el(
      "div",
      { class: "hero-cards" },
      el("div", { class: "hero-card hc-1" }, el("div", { class: "hero-card-top" }, el("span", { class: "hero-card-no", text: "01" }), svgIcon("film")), el("span", { class: "hero-card-code", text: "ARCHIVE" })),
      el("div", { class: "hero-card hc-2" }, el("div", { class: "hero-card-top" }, el("span", { class: "hero-card-no", text: "02" }), svgIcon("clapper")), el("span", { class: "hero-card-code", text: "MATCH" })),
      el("div", { class: "hero-card hc-3" }, el("div", { class: "hero-card-top" }, el("span", { class: "hero-card-no", text: "03" }), svgIcon("save")), el("span", { class: "hero-card-code", text: "EXPORT" })),
    ),
    el("span", { class: "hero-art-caption", text: "INDEX · MATCH · EXPORT" }),
  );

  return el("section", { class: "hero" }, content, art);
}

function buildStatsGrid() {
  const stats = state.stats;
  const cards = [
    { key: "totalFiles", status: "all", tone: "neutral", icon: "film", label: "媒体文件", hint: stats ? `作品 ${fmtInt(stats.works)} · 演员 ${fmtInt(stats.actors)}` : "正在读取" },
    { key: "unmatched", status: "unmatched", tone: "slate", icon: "clock", label: "待匹配", hint: "等待抓取候选" },
    { key: "noresult", status: "noresult", tone: "dim", icon: "search", label: "无结果", hint: "已抓取但没有候选" },
    { key: "candidates", status: "candidates", tone: "amber", icon: "layers", label: "待确认", hint: "等待人工选用" },
    { key: "ready", status: "ready", tone: "blue", icon: "check-circle", label: "可应用", hint: "已选用，待写入" },
    { key: "applied", status: "applied", tone: "green", icon: "save", label: "已完成", hint: "NFO 与图片已写入" },
    { key: "ignored", status: "ignored", tone: "dim", icon: "eye-off", label: "已忽略", hint: "" },
  ];
  const grid = el("div", { class: "stats-grid" });
  for (const card of cards) {
    const value = stats ? fmtInt(stats[card.key]) : "—";
    const btn = el("button", {
      class: "stat-card",
      type: "button",
      dataset: { tone: card.tone, action: "open-library-status", status: card.status },
      "aria-label": `${card.label}：${value}${stats ? `，${card.hint || ""}` : ""}`,
    });
    btn.appendChild(el("span", { class: "stat-top" }, el("span", { class: "stat-icon" }, svgIcon(card.icon)), el("span", { class: "stat-label", text: card.label }), el("span", { class: "stat-arrow" }, svgIcon("arrow-up-right"))));
    btn.appendChild(el("span", { class: "stat-value", text: value }));
    const foot = el("span", { class: "stat-foot" });
    if (card.key === "ignored" && stats) {
      foot.appendChild(document.createTextNode("另有 "));
      foot.appendChild(el("span", { class: stats.errors > 0 ? "is-warn" : "", text: `${fmtInt(stats.errors)} 个错误` }));
    } else {
      foot.textContent = card.hint;
    }
    btn.appendChild(foot);
    grid.appendChild(btn);
  }
  return grid;
}

function buildProgressPanel() {
  const stats = state.stats || normalizeStats({});
  const segments = [
    ["applied", "已完成", stats.applied],
    ["ready", "可应用", stats.ready],
    ["candidates", "待确认", stats.candidates],
    ["unmatched", "待匹配", stats.unmatched],
    ["noresult", "无结果", stats.noresult],
    ["ignored", "已忽略", stats.ignored],
    ["errors", "错误", stats.errors],
  ];
  const total = Math.max(stats.totalFiles, segments.reduce((sum, item) => sum + item[2], 0));
  const pct = stats.totalFiles > 0 ? Math.round((stats.applied / stats.totalFiles) * 100) : 0;
  const bar = el("div", { class: "stack-bar", role: "img", "aria-label": `归档进度 ${pct}%` });
  if (total > 0) {
    for (const [key, label, value] of segments) {
      if (value <= 0) continue;
      bar.appendChild(el("span", { class: `stack-seg seg-${key}`, style: { width: `${(value / total) * 100}%` }, title: `${label} ${fmtInt(value)}` }));
    }
  }
  const legend = el("div", { class: "progress-legend" });
  for (const [key, label, value] of segments) {
    legend.appendChild(el("span", { class: "legend-item" }, el("span", { class: `legend-dot seg-${key}` }), label, el("span", { class: "legend-count", text: fmtInt(value) })));
  }
  return el(
    "section",
    { class: "panel archive-progress", "aria-label": "归档进度" },
    el("div", { class: "progress-head" }, el("span", { class: "progress-title" }, svgIcon("activity"), "归档进度"), el("span", { class: "progress-pct", text: stats.totalFiles > 0 ? `${pct}% 已应用到文件` : "等待索引" })),
    el("div", { class: "progress-main" }, bar, legend),
  );
}

function buildRootsPanel() {
  const panel = el("section", { class: "panel roots-panel" });
  const head = el(
    "div",
    { class: "panel-head" },
    el("div", { class: "panel-head-main" }, el("span", { class: "panel-head-icon" }, svgIcon("folder")), el("div", { class: "panel-title-wrap" }, el("h2", { class: "panel-title" }, "媒体目录", el("span", { class: "count-pill", text: String(state.roots.items.length) })), el("p", { class: "panel-desc", text: "只读取目录并建立索引，不移动或删除任何媒体文件。" }))),
    el("div", { class: "panel-actions" }, makeButton({ label: "添加目录", action: "open-add-root", icon: "plus", variant: "outline", size: "sm" })),
  );
  panel.appendChild(head);
  const body = el("div", { class: "panel-body" });
  if (state.roots.loading && !state.roots.items.length) {
    body.appendChild(
      el(
        "div",
        { class: "root-list" },
        [0, 1].map(() =>
          el("div", { class: "root-row" }, el("div", { class: "skeleton skeleton-circle", style: { width: "36px", height: "36px", flex: "0 0 auto" } }), el("div", { class: "root-main" }, el("div", { class: "skeleton skeleton-line", style: { width: "48%" } }), el("div", { class: "skeleton skeleton-line", style: { width: "32%", height: "10px" } }))),
        ),
      ),
    );
  } else if (state.roots.error && !state.roots.items.length) {
    body.appendChild(buildStateBlock({ compact: true, icon: "alert-circle", tone: "error", title: "无法读取媒体目录", desc: state.roots.error, actions: [{ label: "重试", action: "retry-dashboard", icon: "refresh", variant: "outline", size: "sm" }] }));
  } else if (!state.roots.items.length) {
    body.appendChild(buildStateBlock({ compact: true, icon: "folder", title: "还没有添加媒体目录", desc: "添加一个包含视频文件的本地目录，随后即可扫描并抓取作品信息。", actions: [{ label: "添加媒体目录", action: "open-add-root", icon: "plus", variant: "primary", size: "sm" }] }));
  } else {
    if (state.roots.error) body.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `目录列表刷新失败：${state.roots.error}` }));
    const list = el("div", { class: "root-list" });
    for (const root of state.roots.items) {
      const exists = root.exists !== false;
      const row = el("div", { class: "root-row" });
      row.appendChild(el("span", { class: `root-icon${exists ? "" : " is-missing"}`, "aria-hidden": "true" }, svgIcon(exists ? "folder" : "alert-triangle")));
      const main = el("div", { class: "root-main" });
      main.appendChild(el("div", { class: "root-path", text: asText(root.path) || "（空路径）" }));
      const meta = el("div", { class: "root-meta" });
      if (!exists) meta.appendChild(el("span", { class: "root-meta-item root-missing" }, svgIcon("alert-triangle"), "目录不存在或当前无法访问"));
      meta.appendChild(el("span", { class: "root-meta-item" }, svgIcon("film"), `${fmtInt(root.videoCount)} 个视频`));
      meta.appendChild(el("span", { class: "root-meta-item", title: formatDateTime(root.lastScanAt) }, svgIcon("clock"), root.lastScanAt ? `最近扫描 ${formatRelative(root.lastScanAt)}` : "尚未扫描"));
      main.appendChild(meta);
      row.appendChild(main);
      const actions = el("div", { class: "root-actions" });
      const scanBtn = makeButton({ label: "扫描", action: "start-scan", icon: "scan", variant: "ghost", size: "sm", dataset: { rootId: String(root.id) }, disabled: state.scanSubmitting, title: state.scanSubmitting ? "正在启动扫描任务" : "扫描此目录" });
      actions.appendChild(scanBtn);
      actions.appendChild(makeButton({ label: "", action: "delete-root", icon: "trash", variant: "ghost", size: "sm", extraClass: "btn-icon", dataset: { rootId: String(root.id) }, title: "移除目录索引", ariaLabel: `移除目录 ${asText(root.path)}` }));
      row.appendChild(actions);
      list.appendChild(row);
    }
    body.appendChild(list);
  }
  panel.appendChild(body);
  return panel;
}

function jobTypeLabel(type) {
  if (type === "scan") return "扫描媒体目录";
  if (type === "apply") return "批量应用元数据";
  if (type === "cover") return "补全缺失封面";
  if (type === "nfo") return "同步 NFO 中文标签";
  if (type === "actor") return "刮削演员海报";
  if (type === "actorart") return "写入 .actors 演员头像";
  if (type === "search") return "批量抓取候选";
  if (type === "cleanup") return "清理无主 NFO / 封面 / 空目录";
  return "后台任务";
}

function jobProgressPercent(job) {
  const total = num(job.total, 0);
  const processed = num(job.processed, 0);
  if (total > 0) return clamp(Math.round((processed / total) * 100), 0, 100);
  if (job.status === "done") return 100;
  return 0;
}

function buildJobItem(job) {
  const status = asText(job.status) || "queued";
  const active = isJobActive(job);
  const total = num(job.total, 0);
  const processed = num(job.processed, 0);
  const succeeded = num(job.succeeded, 0);
  const noResult = num(job.noResult, 0);
  const failed = num(job.failed, 0);
  const skipped = num(job.skipped, 0);
  const pct = jobProgressPercent(job);
  const item = el("article", { class: "job-item" });

  const top = el("div", { class: "job-top" });
  top.appendChild(el("span", { class: `job-icon${job.type === "apply" ? " is-apply" : ""}` }, svgIcon(job.type === "apply" ? "save" : job.type === "scan" ? "scan" : job.type === "cover" ? "image" : job.type === "nfo" ? "refresh" : job.type === "search" ? "sparkles" : job.type === "cleanup" ? "trash" : "activity")));
  top.appendChild(el("div", { class: "job-heading" }, el("div", { class: "job-title", text: jobTypeLabel(job.type) }), el("div", { class: "job-id", text: asText(job.id) })));
  top.appendChild(el("span", { class: "job-status" }, jobBadge(status)));
  if (active) {
    const cancelling = state.cancellingJobs.has(String(job.id));
    const cancelBtn = makeButton({ label: cancelling ? "取消中…" : "取消", action: "cancel-job", icon: cancelling ? "" : "cancel", variant: "ghost", size: "sm", dataset: { jobId: String(job.id) }, disabled: cancelling || Boolean(job._pollLost), title: job._pollLost ? "无法同步任务状态，暂时无法取消" : "请求取消任务", extraClass: "job-cancel" });
    if (cancelling) cancelBtn.prepend(el("span", { class: "spinner spinner-sm" }));
    top.appendChild(cancelBtn);
  }
  item.appendChild(top);

  const progressRow = el("div", { class: "job-progress-row" });
  const track = el("div", { class: "progress-track", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct), "aria-label": `${jobTypeLabel(job.type)}进度` });
  const fillClass = status === "done" ? " is-green" : status === "failed" ? " is-red" : status === "cancelled" ? " is-slate" : "";
  track.appendChild(el("div", { class: `progress-fill${fillClass}`, style: { width: `${pct}%` } }));
  progressRow.appendChild(track);
  progressRow.appendChild(el("span", { class: "job-counts", text: total > 0 ? `${processed}/${total}` : active ? "准备中" : "—" }));
  item.appendChild(progressRow);

  const info = el("div", { class: "job-info-row" });
  info.appendChild(el("span", { text: `已处理 ${processed}${total > 0 ? ` / ${total}` : ""}` }));
  info.appendChild(el("span", { class: "is-ok", text: `${job.type === "search" ? "有结果" : "成功"} ${succeeded}` }));
  if (job.type === "search" && noResult > 0) info.appendChild(el("span", { text: `无结果 ${noResult}` }));
  if (failed > 0) info.appendChild(el("span", { class: "is-bad", text: `失败 ${failed}` }));
  if (skipped > 0) info.appendChild(el("span", { text: `跳过 ${skipped}` }));
  info.appendChild(el("span", { title: formatDateTime(job.startedAt || job.createdAt) }, job.startedAt ? `开始于 ${formatRelative(job.startedAt)}` : job.createdAt ? `创建于 ${formatRelative(job.createdAt)}` : ""));
  item.appendChild(info);

  if (active && asText(job.current)) {
    item.appendChild(el("div", { class: "job-current" }, el("span", { class: "spinner spinner-sm", "aria-hidden": "true" }), el("span", { text: asText(job.current) })));
  }
  const message = asText(job.message);
  if (message) item.appendChild(el("div", { class: "job-message", text: message }));

  if (job._pollLost) {
    item.appendChild(el("div", { class: "job-poll-warn" }, svgIcon("alert-triangle"), "无法同步此任务的状态，请稍后刷新。"));
  }

  const errors = asArray(job.errors);
  if (errors.length) {
    const details = el("details", { class: "job-errors" });
    details.appendChild(el("summary", { text: `查看错误详情（${errors.length}）` }));
    const list = el("ul", { class: "job-error-list" });
    for (const err of errors) {
      const e = asObject(err);
      const filename = asText(e.filename);
      const messageText = asText(e.message) || "未知错误";
      list.appendChild(el("li", { text: filename ? `${filename}：${messageText}` : messageText }));
    }
    details.appendChild(list);
    item.appendChild(details);
  }
  return item;
}

function buildJobsPanel() {
  const jobs = state.jobs.slice(0, 6);
  const runningCount = state.jobs.filter(isJobActive).length;
  const panel = el("section", { class: "panel jobs-panel" });
  const title = el("h2", { class: "panel-title" }, "最近任务");
  if (runningCount > 0) title.appendChild(el("span", { class: "count-pill is-gold", text: `${runningCount} 个运行中` }));
  panel.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el("div", { class: "panel-head-main" }, el("span", { class: "panel-head-icon" }, svgIcon("clock")), el("div", { class: "panel-title-wrap" }, title, el("p", { class: "panel-desc", text: "扫描与批量应用会在后台执行，进度自动更新。" }))),
      el("div", { class: "panel-actions" }, makeButton({ label: "", action: "refresh-dashboard", icon: "refresh", variant: "ghost", size: "sm", extraClass: "btn-icon", title: "刷新任务与数据", ariaLabel: "刷新任务与数据" })),
    ),
  );
  const body = el("div", { class: "panel-body" });
  if (state.jobsLoading && !jobs.length) {
    const list = el("div", { class: "job-list" });
    for (let i = 0; i < 2; i += 1) {
      list.appendChild(el("div", { class: "job-item" }, el("div", { class: "skeleton skeleton-line", style: { width: "36%", height: "14px", marginBottom: "10px" } }), el("div", { class: "skeleton skeleton-line", style: { width: "100%", height: "6px", marginBottom: "8px" } }), el("div", { class: "skeleton skeleton-line", style: { width: "52%", height: "10px" } })));
    }
    body.appendChild(list);
  } else if (state.jobsError && !jobs.length) {
    body.appendChild(buildStateBlock({ compact: true, icon: "alert-circle", tone: "error", title: "无法读取任务列表", desc: state.jobsError, actions: [{ label: "重试", action: "retry-dashboard", icon: "refresh", variant: "outline", size: "sm" }] }));
  } else if (!jobs.length) {
    body.appendChild(buildStateBlock({ compact: true, icon: "activity", title: "还没有后台任务", desc: "扫描媒体目录或批量应用后，任务进度会显示在这里。" }));
  } else {
    if (state.jobsPollError) body.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `任务状态同步暂时中断，将自动重试：${state.jobsPollError}` }));
    if (state.jobsError) body.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `任务列表刷新失败：${state.jobsError}` }));
    const list = el("div", { class: "job-list" });
    for (const job of jobs) list.appendChild(buildJobItem(job));
    body.appendChild(list);
  }
  panel.appendChild(body);
  return panel;
}

function activityVisual(type) {
  const t = asText(type).toLowerCase();
  if (t.includes("scan")) return { icon: "scan", tone: "gold", label: "扫描" };
  if (t.includes("cleanup")) return { icon: "trash", tone: "red", label: "清理" };
  if (t.includes("batch_apply") || t.includes("apply")) return { icon: "save", tone: "green", label: "应用" };
  if (t.includes("search")) return { icon: "search", tone: "blue", label: "搜索" };
  if (t.includes("import")) return { icon: "link", tone: "gold", label: "导入" };
  if (t.includes("select")) return { icon: "check-circle", tone: "green", label: "选用" };
  if (t.includes("ignore")) return { icon: "eye-off", tone: "slate", label: "忽略" };
  if (t.includes("archive")) return { icon: "folder", tone: "slate", label: "旧档" };
  if (t.includes("reset")) return { icon: "rotate-ccw", tone: "red", label: "重置" };
  if (t.includes("setting")) return { icon: "settings", tone: "gold", label: "设置" };
  if (t.includes("error") || t.includes("fail")) return { icon: "alert-circle", tone: "red", label: "错误" };
  return { icon: "activity", tone: "slate", label: asText(type) || "操作" };
}

function formatActivityDetail(detail) {
  if (detail === null || detail === undefined) return "";
  if (typeof detail === "string") return detail.trim();
  if (typeof detail === "number") return String(detail);
  if (typeof detail === "object") {
    const parts = [];
    for (const key of ["count", "candidateCount", "autoSelected", "ok", "message"]) {
      if (detail[key] !== undefined && detail[key] !== null && typeof detail[key] !== "object") {
        if (key === "count") parts.push(`数量 ${detail[key]}`);
        else if (key === "candidateCount") parts.push(`候选 ${detail[key]}`);
        else if (key === "autoSelected") parts.push(detail[key] ? "自动选中" : "未自动选中");
        else parts.push(String(detail[key]));
      }
    }
    return parts.join(" · ");
  }
  return "";
}

function buildActivityPanel() {
  const panel = el("section", { class: "panel activity-panel" });
  panel.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el("div", { class: "panel-head-main" }, el("span", { class: "panel-head-icon" }, svgIcon("activity")), el("div", { class: "panel-title-wrap" }, el("h2", { class: "panel-title" }, "最近操作", el("span", { class: "count-pill", text: String(state.activity.items.length) })), el("p", { class: "panel-desc", text: "记录检索、选用、写入与设置变更。" }))),
      el("div", { class: "panel-actions" }, makeButton({ label: "", action: "refresh-dashboard", icon: "refresh", variant: "ghost", size: "sm", extraClass: "btn-icon", title: "刷新最近操作", ariaLabel: "刷新最近操作" })),
    ),
  );
  const body = el("div", { class: "panel-body" });
  if (state.activity.loading && !state.activity.items.length) {
    const list = el("div", { class: "activity-list" });
    for (let i = 0; i < 4; i += 1) {
      list.appendChild(el("div", { class: "activity-item" }, el("div", { class: "skeleton skeleton-circle", style: { width: "31px", height: "31px", flex: "0 0 auto" } }), el("div", { class: "activity-body" }, el("div", { class: "skeleton skeleton-line", style: { width: `${86 - i * 9}%`, marginBottom: "7px" } }), el("div", { class: "skeleton skeleton-line", style: { width: "28%", height: "9px" } }))));
    }
    body.appendChild(list);
  } else if (state.activity.error && !state.activity.items.length) {
    body.appendChild(buildStateBlock({ compact: true, icon: "alert-circle", tone: "error", title: "无法读取最近操作", desc: state.activity.error, actions: [{ label: "重试", action: "retry-dashboard", icon: "refresh", variant: "outline", size: "sm" }] }));
  } else if (!state.activity.items.length) {
    body.appendChild(buildStateBlock({ compact: true, icon: "activity", title: "还没有操作记录", desc: "搜索候选、选用作品或应用写入后，操作会记录在这里。" }));
  } else {
    if (state.activity.error) body.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `最近操作刷新失败：${state.activity.error}` }));
    const list = el("div", { class: "activity-list" });
    for (const entry of state.activity.items) {
      const a = asObject(entry);
      const visual = activityVisual(a.type);
      const item = el("div", { class: "activity-item" });
      item.appendChild(el("span", { class: "activity-icon", dataset: { tone: visual.tone }, "aria-hidden": "true" }, svgIcon(visual.icon)));
      const content = el("div", { class: "activity-body" });
      const message = asText(a.message) || visual.label;
      const fileId = Number(a.fileId);
      if (Number.isInteger(fileId) && fileId > 0) {
        content.appendChild(el("button", { class: "activity-message", type: "button", dataset: { action: "open-file", fileId: String(fileId) }, title: "打开文件详情", text: message }));
      } else {
        content.appendChild(el("div", { class: "activity-message", text: message }));
      }
      const meta = el("div", { class: "activity-meta" });
      meta.appendChild(el("span", { class: "activity-type", text: visual.label }));
      meta.appendChild(el("time", { datetime: asText(a.createdAt), title: formatDateTime(a.createdAt), text: formatRelative(a.createdAt) }));
      const detailText = formatActivityDetail(a.detail);
      if (detailText) meta.appendChild(el("span", { class: "activity-detail", text: detailText }));
      if (Number.isInteger(fileId) && fileId > 0) meta.appendChild(el("span", { class: "activity-type", text: "点击查看文件" }));
      content.appendChild(meta);
      item.appendChild(content);
      list.appendChild(item);
    }
    body.appendChild(list);
  }
  panel.appendChild(body);
  return panel;
}

function buildDashboardSkeleton() {
  const root = el("div", { class: "dashboard-skeleton" });
  root.appendChild(
    el(
      "div",
      { class: "panel", style: { height: "218px", marginBottom: "18px", padding: "30px 32px", display: "flex", flexDirection: "column", gap: "13px", justifyContent: "center" } },
      el("div", { class: "skeleton skeleton-line", style: { width: "160px", height: "10px" } }),
      el("div", { class: "skeleton skeleton-title", style: { width: "min(360px, 62%)", height: "34px" } }),
      el("div", { class: "skeleton skeleton-line", style: { width: "min(520px, 82%)" } }),
      el("div", { class: "skeleton skeleton-pill", style: { width: "310px", height: "40px", marginTop: "8px" } }),
    ),
  );
  const grid = el("div", { class: "stats-grid" });
  for (let i = 0; i < 6; i += 1) grid.appendChild(el("div", { class: "panel", style: { height: "136px", borderRadius: "16px", padding: "16px" } }, el("div", { class: "skeleton skeleton-line", style: { width: "54%", marginBottom: "14px" } }), el("div", { class: "skeleton skeleton-title", style: { width: "38%", height: "32px" } })));
  root.appendChild(grid);
  root.appendChild(el("div", { class: "panel", style: { height: "72px", marginBottom: "18px", borderRadius: "14px" } }));
  const lower = el("div", { class: "dashboard-grid" });
  lower.appendChild(el("div", { class: "panel", style: { height: "300px" } }));
  lower.appendChild(el("div", { class: "panel", style: { height: "300px" } }));
  root.appendChild(lower);
  return root;
}

function renderDashboardView() {
  const view = $("view");
  if (!view) return;
  const root = el("div", { class: "view-enter dashboard-view" });

  if (state.dashboard.loading && !state.dashboard.data) {
    root.appendChild(buildDashboardSkeleton());
    view.replaceChildren(root);
    return;
  }

  if (state.dashboard.error && !state.dashboard.data) {
    root.appendChild(buildPageLead("本地片库总览", []));
    root.appendChild(
      el(
        "section",
        { class: "panel" },
        buildStateBlock({
          icon: "alert-circle",
          tone: "error",
          title: "无法读取片库数据",
          desc: state.dashboard.error,
          actions: [{ label: "重新加载", action: "retry-dashboard", icon: "refresh", variant: "primary" }],
        }),
      ),
    );
    view.replaceChildren(root);
    return;
  }

  if (!state.dashboard.data) {
    root.appendChild(buildDashboardSkeleton());
    view.replaceChildren(root);
    return;
  }

  if (state.dashboard.error) {
    root.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `刷新失败，当前显示的是上次数据：${state.dashboard.error}`, action: { label: "重试", action: "refresh-dashboard", icon: "refresh", variant: "outline" } }));
    const spacer = el("div", { style: { height: "12px" } });
    root.appendChild(spacer);
  }

  root.appendChild(buildHero());
  root.appendChild(buildStatsGrid());
  root.appendChild(buildProgressPanel());
  root.appendChild(buildRootsPanel());

  const lower = el("div", { class: "dashboard-grid" });
  const jobsSlot = el("div", { id: "dashboard-jobs-region", class: "dashboard-jobs-slot" }, buildJobsPanel());
  const activitySlot = el("div", { id: "dashboard-activity-region" }, buildActivityPanel());
  lower.append(jobsSlot, activitySlot);
  root.appendChild(lower);
  view.replaceChildren(root);
}

function renderJobRegions() {
  updateTopbarJobPill();
  if (state.view === "dashboard") {
    const slot = $("dashboard-jobs-region");
    if (slot) slot.replaceChildren(buildJobsPanel());
  }
  if (state.view === "library") {
    renderActiveJobsStrip();
  }
}

/* --------------------------------------------------------------------------
   文件库
   -------------------------------------------------------------------------- */

function libraryHasActiveFilters() {
  return state.library.status !== "all" || Boolean(state.library.q.trim()) || Boolean(state.library.rootId) || Boolean(state.library.cover);
}

function currentLibraryFilterKey() {
  return `${state.library.status}|${state.library.rootId}|${state.library.cover}|${state.library.q.trim()}|${state.library.page}`;
}

function populateRootSelect(select, selectedValue) {
  const selected = asText(selectedValue);
  select.replaceChildren(el("option", { value: "", text: "全部目录" }));
  for (const root of state.roots.items) {
    const id = asText(root.id);
    if (!id) continue;
    select.appendChild(el("option", { value: id, text: asText(root.path) || `目录 #${id}` }));
  }
  if ([...select.options].some((opt) => opt.value === selected)) select.value = selected;
  else select.value = "";
}

function updateLibraryFilterControls() {
  if (state.view !== "library") return;
  const clearBtn = $("library-filter-clear");
  if (clearBtn) clearBtn.hidden = !libraryHasActiveFilters();
  const clearSearch = $("file-search-clear");
  if (clearSearch) clearSearch.hidden = !state.library.q;
  const rootSelect = $("library-root-filter");
  if (rootSelect) populateRootSelect(rootSelect, state.library.rootId);
  const coverSelect = $("library-cover-filter");
  if (coverSelect) coverSelect.value = state.library.cover;
}

function renderLibraryTabs() {
  const slot = $("library-tabs");
  if (!slot) return;
  const stats = state.stats;
  const frag = document.createDocumentFragment();
  for (const tab of LIBRARY_TABS) {
    const active = state.library.status === tab.status;
    const btn = el(
      "button",
      {
        class: `tab${active ? " is-active" : ""}`,
        type: "button",
        role: "tab",
        "aria-selected": active ? "true" : "false",
        dataset: { action: "set-library-status", status: tab.status },
      },
      el("span", { text: tab.label }),
    );
    if (stats) btn.appendChild(el("span", { class: "tab-count", text: fmtInt(stats[tab.countKey]) }));
    frag.appendChild(btn);
  }
  slot.replaceChildren(frag);
}

function renderLibraryBulkbar() {
  const slot = $("library-bulk-region");
  if (!slot) return;
  const key = currentLibraryFilterKey();
  const items = state.files.key === key ? asArray(state.files.items) : [];
  const selectedFiles = items.filter((file) => state.selected.has(fileKey(file)));
  const searchable = selectedFiles.filter((file) => isSearchableStatus(asText(file.status)));
  const applicable = selectedFiles.filter((file) => isApplyableStatus(asText(file.status)));
  const archiveable = selectedFiles.filter((file) => ["unmatched", "noresult"].includes(asText(file.status)));
  const count = selectedFiles.length;
  const anyInflight = state.inflight.size > 0;
  const searchBlocked = state.batch.active || state.batch.preparing || anyInflight;
  const searchTitle = state.batch.active || state.batch.preparing
    ? "已有批量抓取任务在进行"
    : anyInflight
      ? "有单个检索正在进行，请稍候"
      : searchable.length === 0
        ? "仅待匹配、无结果、待确认或错误状态的文件可搜索候选"
        : `为所选的 ${searchable.length} 个文件批量搜索候选`;
  const applyTitle = state.batchApplySubmitting
    ? "正在启动批量应用任务"
    : applicable.length === 0
      ? "仅可应用或已完成状态的文件可批量应用"
      : `选择置信度比例后批量应用所选的 ${applicable.length} 个文件`;

  const bar = el("div", { class: `bulk-bar${count > 0 ? " is-active" : ""}` });
  const info = el("div", { class: "bulk-info" });
  info.appendChild(el("span", { class: "bulk-check", "aria-hidden": "true" }, svgIcon("check")));
  const text = el("div", { class: "bulk-text" });
  const countRow = el("div", { class: "bulk-count-row" });
  countRow.appendChild(el("strong", { text: count > 0 ? `已选 ${count} 项` : "未选择文件" }));
  if (count > 0) countRow.appendChild(el("span", { text: `其中 ${searchable.length} 项可搜索 · ${applicable.length} 项可应用` }));
  text.appendChild(countRow);
  text.appendChild(el("div", { class: "bulk-hint", text: "勾选后可批量搜索候选、批量应用、移入旧档或批量重置；批量重置会二次确认并清空候选与已选作品。批量搜索仅针对待匹配、无结果、待确认、错误文件，批量应用仅针对可应用、已完成文件，并可按最低置信度比例筛选。移入旧档仅针对待匹配、无结果文件，会移动到所在媒体目录的「旧档」文件夹。" }));
  info.appendChild(text);

  const actions = el("div", { class: "bulk-actions" });
  const searchBtn = makeButton({
    label: `批量搜索候选${searchable.length ? `（${searchable.length}）` : ""}`,
    action: "bulk-search",
    icon: "sparkles",
    variant: "soft",
    size: "sm",
    disabled: searchable.length === 0 || searchBlocked,
    title: searchTitle,
  });
  const applyBtn = makeButton({
    label: state.batchApplySubmitting ? "正在启动…" : `批量应用${applicable.length ? `（${applicable.length}）` : ""}`,
    action: "bulk-apply",
    icon: state.batchApplySubmitting ? "" : "save",
    variant: "primary",
    size: "sm",
    disabled: applicable.length === 0 || state.batchApplySubmitting,
    title: applyTitle,
  });
  const resetBtn = makeButton({
    label: state.batchResetSubmitting ? "正在重置…" : `批量重置${count ? `（${count}）` : ""}`,
    action: "bulk-reset",
    icon: state.batchResetSubmitting ? "" : "rotate-ccw",
    variant: "outline",
    size: "sm",
    disabled: count === 0 || state.batchResetSubmitting || state.batch.active || state.batch.preparing,
    title: count === 0 ? "请先勾选要重置的文件" : `清空所选 ${count} 个文件的候选、已选作品和匹配状态`,
  });
  const archiveBtn = makeButton({
    label: state.bulkArchiveSubmitting ? "正在移入…" : `移入旧档${archiveable.length ? `（${archiveable.length}）` : ""}`,
    action: "bulk-archive",
    icon: state.bulkArchiveSubmitting ? "" : "folder",
    variant: "outline",
    size: "sm",
    disabled: archiveable.length === 0 || state.bulkArchiveSubmitting || state.batch.active || state.batch.preparing,
    title: archiveable.length === 0 ? "仅待匹配或无结果状态的文件可移入旧档" : `把所选的 ${archiveable.length} 个待匹配/无结果文件移动到所在媒体目录的「旧档」文件夹`,
  });
  if (state.batchApplySubmitting) applyBtn.prepend(el("span", { class: "spinner spinner-sm" }));
  if (state.batchResetSubmitting) resetBtn.prepend(el("span", { class: "spinner spinner-sm" }));
  if (state.bulkArchiveSubmitting) archiveBtn.prepend(el("span", { class: "spinner spinner-sm" }));
  actions.append(
    searchBtn,
    applyBtn,
    archiveBtn,
    resetBtn,
    makeButton({ label: "清除选择", action: "clear-selection", icon: "x", variant: "ghost", size: "sm", disabled: count === 0 }),
  );
  bar.append(info, actions);
  slot.replaceChildren(bar);
}

function headCheckboxState(items) {
  const keys = items.map(fileKey).filter(Boolean);
  const selectedOnPage = keys.filter((key) => state.selected.has(key)).length;
  return { all: keys.length > 0 && selectedOnPage === keys.length, some: selectedOnPage > 0 && selectedOnPage < keys.length };
}

function buildFileListSkeleton() {
  const wrap = el("section", { class: "panel file-table-wrap", "aria-label": "正在加载文件列表" });
  const body = el("div", { class: "table-skeleton" });
  for (let i = 0; i < 7; i += 1) {
    body.appendChild(
      el(
        "div",
        { class: "skeleton-row" },
        el("span", { class: "skeleton s-check" }),
        el("div", { class: "s-main" }, el("span", { class: "skeleton" }), el("span", { class: "skeleton" })),
        el("span", { class: "skeleton s-pill" }),
        el("span", { class: "skeleton s-pill", style: { width: "54px" } }),
        el("span", { class: "skeleton s-num" }),
      ),
    );
  }
  wrap.appendChild(body);
  return wrap;
}

function buildPageItems(page, pageCount) {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, "ellipsis", pageCount];
  if (page >= pageCount - 3) return [1, "ellipsis", pageCount - 4, pageCount - 3, pageCount - 2, pageCount - 1, pageCount];
  return [1, "ellipsis", page - 1, page, page + 1, "ellipsis", pageCount];
}

function buildPagination({ total, limit, page, action, unit = "条" }) {
  const pageCount = Math.max(1, Math.ceil(total / Math.max(1, limit)));
  const safePage = clamp(page, 1, pageCount);
  const start = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const end = Math.min(total, safePage * limit);
  const wrap = el("div", { class: "pagination" });
  wrap.appendChild(el("div", { class: "pagination-info" }, "显示第 ", el("strong", { text: `${start}–${end}` }), " 条，共 ", el("strong", { text: fmtInt(total) }), ` ${unit}`));
  if (pageCount > 1) {
    const controls = el("div", { class: "pagination-controls" });
    controls.appendChild(el("button", { class: "page-btn", type: "button", dataset: { action, page: String(safePage - 1) }, disabled: safePage <= 1, "aria-label": "上一页", title: "上一页" }, svgIcon("chevron-left")));
    for (const item of buildPageItems(safePage, pageCount)) {
      if (item === "ellipsis") controls.appendChild(el("span", { class: "page-ellipsis", text: "…" }));
      else {
        controls.appendChild(
          el(
            "button",
            {
              class: `page-btn${item === safePage ? " is-active" : ""}`,
              type: "button",
              dataset: { action, page: String(item) },
              "aria-label": `第 ${item} 页`,
              "aria-current": item === safePage ? "page" : undefined,
            },
            el("span", { text: String(item) }),
          ),
        );
      }
    }
    controls.appendChild(el("button", { class: "page-btn", type: "button", dataset: { action, page: String(safePage + 1) }, disabled: safePage >= pageCount, "aria-label": "下一页", title: "下一页" }, svgIcon("chevron-right")));
    wrap.appendChild(controls);
  }
  return wrap;
}

function isFileSearching(key) {
  if (state.inflight.has(key)) return true;
  return Boolean(state.batch.active && state.batch.currentId !== null && String(state.batch.currentId) === key);
}

function buildFileRow(file) {
  const key = fileKey(file);
  const idNum = Number(file.id);
  const status = asText(file.status) || "unmatched";
  const selected = state.selected.has(key);
  const work = file.work && typeof file.work === "object" ? file.work : null;
  const tr = el("tr", { class: selected ? "is-selected" : "", dataset: { action: "open-file", fileId: String(idNum) } });

  const checkTd = el("td", { class: "col-check" }, el("input", { class: "checkbox", type: "checkbox", checked: selected, "aria-label": `选择文件 ${asText(file.filename) || key}`, dataset: { selectFile: key } }));
  tr.appendChild(checkTd);

  const fileTd = el("td", { class: "col-file" });
  const main = el("div", { class: "file-main-cell" });
  const titleLine = el("div", { class: "file-title-line" });
  const code = asText(file.code);
  if (code) titleLine.appendChild(el("span", { class: "code-pill", text: code }));
  const partInfo = file.part && typeof file.part === "object" ? file.part : null;
  if (asText(partInfo?.label)) {
    titleLine.appendChild(
      el("span", {
        class: "part-pill",
        text: partInfo.total ? `${asText(partInfo.label)} · 共${partInfo.total}部` : asText(partInfo.label),
        title: `多部影片分部标记${partInfo.raw ? `（识别自 ${partInfo.raw}）` : ""}`,
      }),
    );
  }
  titleLine.appendChild(el("span", { class: "file-name", text: asText(file.filename) || "未命名文件", title: asText(file.filename) || "" }));
  main.appendChild(titleLine);
  const sub = el("div", { class: "file-sub" });
  if (status === "error" && asText(file.error)) {
    sub.classList.add("is-error");
    sub.appendChild(svgIcon("alert-triangle", "file-sub-icon"));
    sub.appendChild(el("span", { class: "file-sub-text", text: asText(file.error), title: asText(file.error) }));
  } else {
    let subText = asText(file.parsedTitle) || asText(work?.title) || "";
    const actors = getFileActors(file);
    if (actors.length) subText += `${subText ? " · " : ""}${actors.slice(0, 3).join("、")}${actors.length > 3 ? " 等" : ""}`;
    if (!subText) subText = status === "applied" ? "已归档到本地作品" : "尚未解析标题";
    sub.appendChild(el("span", { class: "file-sub-text", text: subText, title: subText }));
  }
  main.appendChild(sub);
  fileTd.appendChild(main);
  tr.appendChild(fileTd);

  const statusTd = el("td", { class: "col-status" }, statusBadge(status));
  tr.appendChild(statusTd);

  const scoreTd = el("td", { class: "col-score" });
  const pct = scorePercent(file.confidence);
  if (pct === null) scoreTd.appendChild(el("span", { class: "muted-cell", text: "—" }));
  else {
    scoreTd.appendChild(
      el(
        "div",
        { class: "score-cell", "aria-label": `置信度 ${pct}%` },
        el("span", { class: "score-num", text: `${pct}%` }),
        el("span", { class: "mini-score-bar" }, el("span", { style: { width: `${pct}%` } })),
      ),
    );
  }
  tr.appendChild(scoreTd);

  const sourceTd = el("td", { class: "col-source" });
  if (work) {
    sourceTd.appendChild(sourceBadge(work.source, work.sourceName || providerName(work.source)));
    if (asText(work.title)) sourceTd.title = asText(work.title);
  } else if (num(file.candidateCount, 0) > 0) {
    sourceTd.appendChild(el("span", { class: "candidate-pill", text: `${fmtInt(file.candidateCount)} 个候选` }));
  } else {
    sourceTd.appendChild(el("span", { class: "muted-cell", text: "—" }));
  }
  tr.appendChild(sourceTd);

  tr.appendChild(el("td", { class: "col-size" }, el("span", { class: "nowrap", text: formatBytes(file.size) })));
  tr.appendChild(el("td", { class: "col-updated" }, el("span", { class: "nowrap", text: formatShortDate(file.updatedAt), title: formatDateTime(file.updatedAt) })));

  const actionsTd = el("td", { class: "col-actions" });
  const actions = el("div", { class: "row-actions" });
  actions.appendChild(makeButton({ label: "详情", action: "open-file", icon: "eye", variant: "ghost", size: "sm", dataset: { fileId: String(idNum) }, title: "打开文件详情" }));
  if (isSearchableStatus(status)) {
    const searching = isFileSearching(key);
    const blocked = state.batch.active || state.batch.preparing || (state.inflight.size > 0 && !searching);
    const btn = makeButton({
      label: searching ? "搜索中" : "搜索",
      action: "quick-search",
      icon: searching ? "" : "sparkles",
      variant: "ghost",
      size: "sm",
      dataset: { fileId: String(idNum) },
      disabled: searching || blocked,
      title: searching ? "正在检索候选，请稍候" : blocked ? "等待当前检索结束后可搜索" : "用解析信息搜索候选",
    });
    if (searching) btn.prepend(el("span", { class: "spinner spinner-sm" }));
    actions.appendChild(btn);
  }
  actionsTd.appendChild(actions);
  tr.appendChild(actionsTd);
  return tr;
}

function buildFileTable(items) {
  const wrap = el("section", { class: "panel file-table-wrap" });
  if (state.files.error) {
    wrap.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `列表刷新失败，当前显示的是上次结果：${state.files.error}` }));
  }
  const table = el("table", { class: "file-table" });
  table.appendChild(
    el(
      "colgroup",
      null,
      el("col", { class: "col-check" }),
      el("col", { class: "col-file" }),
      el("col", { class: "col-status" }),
      el("col", { class: "col-score" }),
      el("col", { class: "col-source" }),
      el("col", { class: "col-size" }),
      el("col", { class: "col-updated" }),
      el("col", { class: "col-actions" }),
    ),
  );
  const headCheck = el("input", { class: "checkbox", type: "checkbox", "aria-label": "选择本页全部文件", dataset: { selectPage: "1" } });
  const thead = el(
    "thead",
    null,
    el(
      "tr",
      null,
      el("th", { class: "col-check" }, headCheck),
      el("th", { class: "col-file", text: "影片 / 文件" }),
      el("th", { class: "col-status", text: "状态" }),
      el("th", { class: "col-score", text: "置信度" }),
      el("th", { class: "col-source", text: "来源" }),
      el("th", { class: "col-size", text: "大小" }),
      el("th", { class: "col-updated", text: "更新" }),
      el("th", { class: "col-actions", text: "操作" }),
    ),
  );
  table.appendChild(thead);
  const tbody = el("tbody");
  for (const file of items) tbody.appendChild(buildFileRow(file));
  table.appendChild(tbody);
  const selectionState = headCheckboxState(items);
  headCheck.checked = selectionState.all;
  headCheck.indeterminate = selectionState.some;
  headCheck.disabled = items.length === 0;
  wrap.appendChild(table);
  wrap.appendChild(
    buildPagination({
      total: state.files.total,
      limit: state.files.limit || FILES_LIMIT,
      page: state.library.page,
      action: "page-files",
      unit: "个文件",
    }),
  );
  return wrap;
}

function libraryFilterSummary() {
  const parts = [];
  if (state.library.status !== "all") parts.push(`状态：${statusMeta(state.library.status).label}`);
  if (state.library.q.trim()) parts.push(`关键词：“${state.library.q.trim()}”`);
  if (state.library.cover) parts.push(`封面：${state.library.cover === "missing" ? "无封面" : "有封面"}`);
  if (state.library.rootId) {
    const root = state.roots.items.find((item) => String(item.id) === String(state.library.rootId));
    parts.push(`目录：${asText(root?.path) || `#${state.library.rootId}`}`);
  }
  return parts.join(" · ");
}

function renderLibraryList() {
  const slot = $("library-list-region");
  if (!slot) return;
  const key = currentLibraryFilterKey();
  const keyMatches = state.files.key === key;
  const items = keyMatches ? asArray(state.files.items) : [];
  const loadingSkeleton = state.files.loading && (state.files.showSkeleton || !keyMatches || items.length === 0);

  if (loadingSkeleton) {
    slot.replaceChildren(buildFileListSkeleton());
    return;
  }
  if (state.files.error && !items.length) {
    const box = el("section", { class: "panel" });
    box.appendChild(buildStateBlock({ icon: "alert-circle", tone: "error", title: "文件列表加载失败", desc: state.files.error, actions: [{ label: "重新加载", action: "retry-files", icon: "refresh", variant: "primary" }] }));
    slot.replaceChildren(box);
    return;
  }
  if (!items.length) {
    const box = el("section", { class: "panel" });
    if (libraryHasActiveFilters()) {
      box.appendChild(
        buildStateBlock({
          icon: "search",
          title: "没有符合条件的文件",
          desc: `当前筛选条件：${libraryFilterSummary()}。可以调整状态、关键词或目录，或者清除全部筛选。`,
          actions: [{ label: "清除筛选", action: "clear-filters", icon: "rotate-ccw", variant: "primary" }],
        }),
      );
    } else {
      box.appendChild(
        buildStateBlock({
          icon: "film",
          title: "片库还是空的",
          desc: "添加一个媒体目录并完成扫描后，视频文件会出现在这里。之后可以为文件搜索候选、选用作品并写入 NFO 与封面。",
          actions: [
            { label: "添加媒体目录", action: "open-add-root", icon: "plus", variant: "primary" },
            { label: "扫描全部", action: "start-scan", icon: "scan", variant: "outline", disabled: state.scanSubmitting || !state.roots.loaded || !state.roots.items.length, title: !state.roots.items.length ? "请先添加媒体目录" : "扫描全部媒体目录" },
          ],
        }),
      );
    }
    slot.replaceChildren(box);
    return;
  }
  slot.replaceChildren(buildFileTable(items));
}

function buildLibrarySearchField() {
  const input = el("input", { id: "file-search-input", type: "search", placeholder: "搜索文件名、编号、标题或演员…", value: state.library.q, autocomplete: "off", spellcheck: "false", "aria-label": "搜索文件" });
  const clearBtn = el("button", { id: "file-search-clear", class: "search-clear", type: "button", dataset: { action: "clear-file-search" }, "aria-label": "清除搜索关键词", title: "清除搜索", hidden: !state.library.q }, svgIcon("x"));
  return el("div", { class: "search-field" }, svgIcon("search"), input, clearBtn);
}

function buildRootFilter() {
  const select = el("select", { id: "library-root-filter", class: "filter-select", "aria-label": "按媒体目录筛选" });
  populateRootSelect(select, state.library.rootId);
  return el("div", { class: "filter-select-wrap" }, svgIcon("folder"), select, svgIcon("chevron-down", "filter-chevron"));
}

function buildCoverFilter() {
  const select = el("select", {
    id: "library-cover-filter",
    class: "filter-select",
    "aria-label": "按封面状态筛选",
    title: "无封面：既没有本地海报，也没有已选作品的封面 URL",
  });
  for (const [value, label] of [
    ["", "全部封面"],
    ["present", "有封面"],
    ["missing", "无封面"],
  ]) {
    select.appendChild(el("option", { value, text: label }));
  }
  select.value = state.library.cover;
  select.addEventListener("change", () => {
    state.library.cover = select.value;
    state.library.page = 1;
    state.selected.clear();
    updateLibraryFilterControls();
    renderLibraryBulkbar();
    loadLibraryFiles({ showSkeleton: true });
  });
  return el("div", { class: "filter-select-wrap" }, svgIcon("image"), select, svgIcon("chevron-down", "filter-chevron"));
}

function buildLibraryPageSizeControl() {
  const select = el("select", {
    id: "library-page-size",
    class: "works-page-size",
    "aria-label": "文件库每页数量",
    title: "每页显示的文件数量（会记住选择）",
  });
  for (const size of FILES_PAGE_SIZES) {
    const option = el("option", { value: String(size), text: String(size) });
    option.selected = size === (Number(state.files.limit) || FILES_LIMIT);
    select.appendChild(option);
  }
  select.addEventListener("change", () => {
    const next = Number(select.value);
    if (!FILES_PAGE_SIZES.includes(next)) return;
    state.files.limit = next;
    rememberPageSize("files", next);
    state.library.page = 1;
    state.selected.clear();
    renderLibraryBulkbar();
    loadLibraryFiles({ showSkeleton: true });
  });
  return el(
    "label",
    { class: "works-page-size-wrap", for: "library-page-size" },
    el("span", { text: "每页" }),
    select,
    el("span", { text: "个" }),
  );
}

function renderLibraryView() {
  const view = $("view");
  if (!view) return;
  const root = el("div", { class: "view-enter library-view" });
  root.appendChild(
    buildPageLead("按状态筛选、检索与批量处理已索引的媒体文件。匹配结果由你确认后才会写入 NFO 与图片。", [
      makeButton({
        label: state.batchApplyAllPreparing ? "正在汇总…" : "全部应用",
        action: "apply-all",
        icon: state.batchApplyAllPreparing ? "" : "save",
        variant: "primary",
        size: "sm",
        disabled: state.batchApplySubmitting || state.batchApplyAllPreparing,
        title: "不勾选当前页，汇总文件库中全部可应用/已完成文件并批量应用（不受分页与筛选影响）",
      }),
      makeButton({
        label: "清理无主文件/空目录",
        action: "cleanup-orphans",
        icon: "trash",
        variant: "outline",
        size: "sm",
        disabled: state.roots.loaded && !state.roots.items.length,
        title: state.roots.loaded && !state.roots.items.length ? "请先添加媒体目录" : "清理没有对应视频且未被文件库引用的 NFO、封面与剧照，并删除媒体目录内的空文件夹",
      }),
      makeButton({ label: "刷新", action: "refresh-files", icon: "refresh", variant: "outline", size: "sm" }),
    ]),
  );

  const filterPanel = el(
    "section",
    { class: "panel filter-panel" },
    el("div", { class: "tabs-scroll" }, el("div", { class: "status-tabs", id: "library-tabs", role: "tablist", "aria-label": "按状态筛选文件" })),
    el(
      "div",
      { class: "filter-toolbar" },
      buildLibrarySearchField(),
      buildRootFilter(),
      buildCoverFilter(),
      buildLibraryPageSizeControl(),
      el("button", { id: "library-filter-clear", class: "btn btn-ghost btn-sm filter-reset", type: "button", dataset: { action: "clear-filters" }, hidden: !libraryHasActiveFilters() }, svgIcon("rotate-ccw"), "清除筛选"),
    ),
  );
  root.appendChild(filterPanel);
  root.appendChild(el("div", { id: "library-bulk-region", class: "bulk-region" }));
  root.appendChild(el("div", { id: "library-job-strip", class: "job-strip", hidden: true }));
  root.appendChild(el("div", { id: "library-list-region" }));
  view.replaceChildren(root);

  const searchInput = $("file-search-input");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      state.library.q = searchInput.value;
      const clearBtn = $("file-search-clear");
      if (clearBtn) clearBtn.hidden = !state.library.q;
      updateLibraryFilterControls();
      state.selected.clear();
      for (const box of view.querySelectorAll("[data-select-file]")) box.checked = false;
      const pageBox = view.querySelector("[data-select-page]");
      if (pageBox) {
        pageBox.checked = false;
        pageBox.indeterminate = false;
      }
      for (const row of view.querySelectorAll(".file-table tbody tr.is-selected")) row.classList.remove("is-selected");
      renderLibraryBulkbar();
      clearTimeout(fileSearchTimer);
      fileSearchTimer = setTimeout(() => {
        state.library.page = 1;
        loadLibraryFiles({ showSkeleton: true });
      }, 320);
    });
  }
  const rootSelect = $("library-root-filter");
  if (rootSelect) {
    rootSelect.addEventListener("change", () => {
      state.library.rootId = rootSelect.value;
      state.library.page = 1;
      state.selected.clear();
      updateLibraryFilterControls();
      renderLibraryBulkbar();
      loadLibraryFiles({ showSkeleton: true });
    });
  }
  renderLibraryTabs();
  renderLibraryBulkbar();
  renderLibraryList();
  renderActiveJobsStrip();
}

function enterLibrary() {
  const key = currentLibraryFilterKey();
  const fresh = state.files.loaded && state.files.key === key && !state.files.error;
  renderLibraryView();
  loadLibraryFiles({ showSkeleton: !fresh });
  refreshLibraryMeta();
}

async function refreshLibraryMeta() {
  const seq = ++state.libraryMetaSeq;
  const [dashRes, rootsRes] = await Promise.allSettled([api("/api/dashboard", { timeoutMs: 15000 }), api("/api/roots", { timeoutMs: 15000 })]);
  if (seq !== state.libraryMetaSeq) return;
  if (dashRes.status === "fulfilled") {
    const data = asObject(dashRes.value);
    state.dashboard.data = data;
    state.dashboard.loading = false;
    state.dashboard.error = null;
    state.stats = normalizeStats(data.stats);
  }
  if (rootsRes.status === "fulfilled") {
    state.roots.items = asArray(rootsRes.value?.roots);
    state.roots.loaded = true;
    state.roots.loading = false;
    state.roots.error = null;
  }
  updateChrome();
  if (state.view === "library") {
    renderLibraryTabs();
    updateLibraryFilterControls();
    renderLibraryBulkbar();
  }
}

async function loadLibraryFiles({ showSkeleton = true } = {}) {
  const targetKey = currentLibraryFilterKey();
  const reqId = ++state.libraryReqSeq;
  try { state.libraryAbort?.abort(); } catch {}
  const controller = new AbortController();
  state.libraryAbort = controller;
  state.files.loading = true;
  state.files.error = null;
  state.files.showSkeleton = showSkeleton;
  if (state.view === "library") renderLibraryList();

  const params = new URLSearchParams();
  const limit = FILES_PAGE_SIZES.includes(Number(state.files.limit)) ? Number(state.files.limit) : FILES_LIMIT;
  if (state.library.status !== "all") params.set("status", state.library.status);
  const q = state.library.q.trim();
  if (q) params.set("q", q);
  if (state.library.rootId) params.set("rootId", state.library.rootId);
  if (state.library.cover) params.set("cover", state.library.cover);
  params.set("limit", String(limit));
  params.set("offset", String((Math.max(1, state.library.page) - 1) * limit));

  try {
    const data = await api(`/api/files?${params.toString()}`, { timeoutMs: 15000, signal: controller.signal });
    if (reqId !== state.libraryReqSeq) return;
    const total = num(data?.total, 0);
    const offset = (Math.max(1, state.library.page) - 1) * limit;
    if (total > 0 && offset >= total) {
      state.library.page = Math.max(1, Math.ceil(total / limit));
      state.files.loading = false;
      loadLibraryFiles({ showSkeleton: true });
      return;
    }
    state.files.items = asArray(data?.files);
    state.files.total = total;
    state.files.limit = num(data?.limit, limit) || limit;
    state.files.offset = num(data?.offset, offset);
    state.files.loaded = true;
    state.files.error = null;
    state.files.key = targetKey;
    state.files.loading = false;
    const visibleKeys = new Set(state.files.items.map(fileKey).filter(Boolean));
    for (const id of [...state.selected]) if (!visibleKeys.has(id)) state.selected.delete(id);
  } catch (error) {
    if (reqId !== state.libraryReqSeq) return;
    if (error?.isAbort) return;
    state.files.loading = false;
    state.files.error = errorMessage(error, "加载文件列表失败");
  } finally {
    if (state.libraryAbort === controller) state.libraryAbort = null;
  }

  if (state.view === "library") {
    renderLibraryTabs();
    renderLibraryBulkbar();
    renderLibraryList();
  }
}

function renderActiveJobsStrip() {
  const slot = $("library-job-strip");
  if (!slot) return;
  const active = state.jobs.filter(isJobActive);
  if (!active.length) {
    slot.hidden = true;
    slot.replaceChildren();
    return;
  }
  slot.hidden = false;
  const frag = document.createDocumentFragment();
  if (state.jobsPollError) frag.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `任务状态同步暂时中断，将自动重试：${state.jobsPollError}` }));
  const list = el("div", { class: "strip-jobs" });
  for (const job of active) {
    const pct = jobProgressPercent(job);
    const cancelling = state.cancellingJobs.has(String(job.id));
    const title = job.type === "scan" ? "正在扫描媒体目录" : job.type === "apply" ? "正在批量应用元数据" : job.type === "cover" ? "正在补全缺失封面" : job.type === "nfo" ? "正在同步 NFO 标签" : job.type === "search" ? "正在批量抓取候选" : job.type === "actor" ? "正在刮削演员海报" : job.type === "actorart" ? "正在写入 .actors 演员头像" : "后台任务";
    const count = num(job.total, 0) > 0 ? `${num(job.processed, 0)} / ${num(job.total, 0)}` : isJobActive(job) ? "准备中" : "—";
    const current = asText(job.current) || asText(job.message) || "等待任务开始…";
    const item = el("article", { class: "strip-job" });
    item.appendChild(el("span", { class: "job-icon" + (job.type === "apply" ? " is-apply" : "") }, svgIcon(job.type === "apply" ? "save" : job.type === "cover" ? "image" : job.type === "nfo" ? "refresh" : job.type === "search" ? "sparkles" : job.type === "actor" ? "users" : job.type === "actorart" ? "image" : "scan")));
    const main = el("div", { class: "strip-job-main" });
    main.appendChild(
      el(
        "div",
        { class: "strip-job-top" },
        el("span", { class: "strip-job-title", text: title }),
        jobBadge(asText(job.status) || "queued"),
        job._pollLost ? el("span", { class: "job-poll-warn" }, svgIcon("alert-triangle"), "状态同步中断") : null,
        el("span", { class: "strip-job-count", text: count }),
      ),
    );
    main.appendChild(el("div", { class: "progress-track" }, el("div", { class: `progress-fill${job.type === "apply" ? " is-green" : ""}`, style: { width: `${pct}%` } })));
    main.appendChild(el("div", { class: "strip-job-current", text: current, title: current }));
    item.appendChild(main);
    const cancelBtn = makeButton({ label: cancelling ? "取消中…" : "取消", action: "cancel-job", icon: cancelling ? "" : "cancel", variant: "ghost", size: "sm", dataset: { jobId: String(job.id) }, disabled: cancelling || Boolean(job._pollLost), title: job._pollLost ? "无法同步任务状态" : "请求取消任务" });
    if (cancelling) cancelBtn.prepend(el("span", { class: "spinner spinner-sm" }));
    item.appendChild(cancelBtn);
    list.appendChild(item);
  }
  frag.appendChild(list);
  slot.replaceChildren(frag);
}

function setLibraryStatus(status) {
  if (!VALID_LIBRARY_STATUSES.has(status) || state.library.status === status) return;
  state.library.status = status;
  state.library.page = 1;
  state.selected.clear();
  if (state.view === "library") {
    renderLibraryTabs();
    updateLibraryFilterControls();
    renderLibraryBulkbar();
    loadLibraryFiles({ showSkeleton: true });
  }
}

function clearLibraryFilters() {
  clearTimeout(fileSearchTimer);
  state.library.status = "all";
  state.library.q = "";
  state.library.rootId = "";
  state.library.cover = "";
  state.library.page = 1;
  state.selected.clear();
  const input = $("file-search-input");
  if (input) input.value = "";
  updateLibraryFilterControls();
  renderLibraryTabs();
  renderLibraryBulkbar();
  loadLibraryFiles({ showSkeleton: true });
}

function clearFileSearch() {
  clearTimeout(fileSearchTimer);
  state.library.q = "";
  state.library.page = 1;
  state.selected.clear();
  const input = $("file-search-input");
  if (input) {
    input.value = "";
    input.focus();
  }
  updateLibraryFilterControls();
  renderLibraryBulkbar();
  loadLibraryFiles({ showSkeleton: true });
}

function gotoLibraryPage(page) {
  const pageCount = Math.max(1, Math.ceil(state.files.total / Math.max(1, state.files.limit || FILES_LIMIT)));
  const next = clamp(Math.trunc(Number(page) || 1), 1, pageCount);
  if (next === state.library.page) return;
  state.library.page = next;
  state.selected.clear();
  loadLibraryFiles({ showSkeleton: true }).then(() => {
    const region = $("library-list-region");
    if (region) region.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function selectedSearchableItems() {
  const key = currentLibraryFilterKey();
  const items = state.files.key === key ? asArray(state.files.items) : [];
  return items
    .filter((file) => state.selected.has(fileKey(file)) && isSearchableStatus(asText(file.status)))
    .map((file) => ({ id: Number(file.id), name: asText(file.filename) || `文件 #${file.id}` }))
    .filter((item) => Number.isInteger(item.id) && item.id > 0);
}

function selectedLibraryFiles() {
  const key = currentLibraryFilterKey();
  const items = state.files.key === key ? asArray(state.files.items) : [];
  return items.filter((file) => state.selected.has(fileKey(file)));
}

function selectedApplicableFiles() {
  const key = currentLibraryFilterKey();
  const items = state.files.key === key ? asArray(state.files.items) : [];
  return items.filter((file) => state.selected.has(fileKey(file)) && isApplyableStatus(asText(file.status)));
}

function selectedApplicableIds() {
  return selectedApplicableFiles()
    .map((file) => Number(file.id))
    .filter((id) => Number.isInteger(id) && id > 0);
}

/* --------------------------------------------------------------------------
   检索任务：单文件快捷搜索与批量抓取
   -------------------------------------------------------------------------- */

function notifySearchResult(detail) {
  showVerificationPrompt(detail?.verification);
  const candidates = asArray(detail?.candidates);
  const count = candidates.length;
  const status = asText(detail?.file?.status);
  const errText = asText(detail?.file?.error);
  if (count > 0) {
    toast(`检索完成，找到 ${count} 个候选${status === "ready" ? "，已自动选中最高分" : ""}。`, "success");
  } else if (errText) {
    toast(`检索完成，但未找到候选：${errText}`, "warning");
  } else {
    toast("检索完成，未找到候选。可尝试其他关键词或手动导入作品链接。", "info");
  }
}

function showVerificationPrompt(sources, dedupeKey = "") {
  const notices = [];
  for (const item of asArray(sources)) {
    if (!item || !asText(item.source)) continue;
    if (!notices.some((existing) => existing.source === item.source)) notices.push(item);
  }
  if (!notices.length) return;
  if (dedupeKey && state.verificationPromptKeys.has(dedupeKey)) return;
  if (dedupeKey) state.verificationPromptKeys.add(dedupeKey);
  if (state.modal) {
    toast(`来源需要人工验证：${notices.map((item) => asText(item.sourceName) || asText(item.source)).join("、")}`, "warning");
    return;
  }
  const lines = notices.map((item) => {
    const name = asText(item.sourceName) || asText(item.source);
    const message = asText(item.message) || "来源要求人机验证或暂时限制访问。";
    const url = asText(item.url);
    return `${name}：${message}${url ? `\n${url}` : ""}`;
  });
  openModal({
    type: "confirm",
    kind: "source-verification",
    title: "来源需要人工验证",
    message: `以下来源要求人机验证或暂时限制访问，本次已跳过这些来源，其他来源结果仍会正常处理。\n\n${lines.join("\n\n")}\n\n请打开对应来源页面完成验证，或稍后重新搜索。`,
    confirmLabel: "知道了",
    busy: false,
    error: null,
  });
}

function notifyJobVerification(job) {
  if (!job || !asArray(job.verification).length) return;
  showVerificationPrompt(job.verification, `job:${job.id}`);
}

async function runMutationRefresh() {
  await refreshDashboard();
  if (state.files.loaded) await loadLibraryFiles({ showSkeleton: false });
  if (state.works.loaded) await loadWorks({ showSkeleton: false });
  if (state.drawer.fileId !== null && !state.drawer.busy && !state.drawer.searching) {
    await loadFileDetailSilently(state.drawer.fileId);
  }
}

function scheduleMutationRefresh() {
  clearTimeout(mutationRefreshTimer);
  mutationRefreshTimer = setTimeout(() => {
    mutationRefreshTimer = null;
    runMutationRefresh();
  }, 90);
}

async function quickSearchFile(id) {
  const idNum = Number(id);
  if (!Number.isInteger(idNum) || idNum <= 0) return;
  const key = String(idNum);
  if (state.inflight.has(key) || state.batch.active || state.batch.preparing || state.drawer.searching) return;
  if (state.inflight.size > 0) {
    toast("有单个检索正在进行，请稍候再试。", "info");
    return;
  }
  const file = state.files.items.find((item) => fileKey(item) === key);
  if (!file || !isSearchableStatus(asText(file.status))) return;

  const controller = new AbortController();
  state.inflight.set(key, { controller });
  if (state.view === "library") {
    renderLibraryList();
    renderLibraryBulkbar();
  }
  try {
    const data = await api(`/api/files/${encodeURIComponent(idNum)}/search`, {
      method: "POST",
      body: { force: true },
      signal: controller.signal,
      timeoutMs: SEARCH_TIMEOUT,
      timeoutMessage: "检索超时，请稍后重试或手动输入关键词。",
    });
    notifySearchResult(data);
    state.inflight.delete(key);
    if (state.view === "library") {
      renderLibraryList();
      renderLibraryBulkbar();
    }
    openFileDrawer(idNum, { initialDetail: data });
    scheduleMutationRefresh();
  } catch (error) {
    if (!error?.isAbort) toast(`检索失败：${errorMessage(error)}`, "error");
  } finally {
    state.inflight.delete(key);
    if (state.view === "library") {
      renderLibraryBulkbar();
      renderLibraryList();
    }
  }
}

async function fetchFilesForBatch(statusCsv) {
  const out = [];
  const seen = new Set();
  let offset = 0;
  for (let guard = 0; guard < 60; guard += 1) {
    const data = await api(`/api/files?status=${encodeURIComponent(statusCsv)}&limit=200&offset=${offset}`, { timeoutMs: 20000 });
    const page = asArray(data?.files);
    const total = num(data?.total, 0);
    for (const file of page) {
      const id = Number(file.id);
      if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        out.push({ id, name: asText(file.filename) || `文件 #${id}` });
      }
    }
    offset += page.length;
    if (!page.length || offset >= total) break;
  }
  return out;
}

async function fetchAllApplicableFiles() {
  const out = [];
  const seen = new Set();
  let offset = 0;
  for (let guard = 0; guard < 60; guard += 1) {
    const data = await api("/api/files?status=ready,applied&limit=200&offset=" + offset, { timeoutMs: 20000 });
    const page = asArray(data?.files);
    const total = num(data?.total, 0);
    for (const file of page) {
      const id = Number(file.id);
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        filename: asText(file.filename) || `文件 #${id}`,
        confidencePercent: Math.max(0, scorePercent(file.confidence, true) ?? 0),
      });
    }
    offset += page.length;
    if (!page.length || offset >= total) break;
  }
  return out;
}

function batchProcessed() {
  return state.batch.succeeded + state.batch.noResult + state.batch.failed + state.batch.skipped;
}

function syncBatchFromJob(job) {
  if (!job || job.type !== "search") return;
  const id = String(job.id);
  const changedJob = state.batch.jobId !== id;
  const wasActive = state.batch.active;
  const active = isJobActive(job);
  const terminal = ["done", "failed", "cancelled"].includes(asText(job.status));
  if (changedJob) state.batchDockOpen = true;
  Object.assign(state.batch, {
    jobId: id,
    active,
    finished: terminal,
    cancelled: job.status === "cancelled" || Boolean(job.cancelRequested && !active),
    total: num(job.total, 0),
    index: num(job.processed, 0),
    succeeded: num(job.succeeded, 0),
    noResult: num(job.noResult, 0),
    failed: num(job.failed, 0),
    skipped: num(job.skipped, 0),
    currentId: job.currentFileId ?? null,
    currentName: asText(job.current),
    cancelRequested: Boolean(job.cancelRequested),
    errors: asArray(job.errors).map((item) => ({
      name: asText(item?.filename) || (item?.fileId ? `文件 #${item.fileId}` : "文件"),
      message: asText(item?.message) || "检索失败",
    })),
    startedAt: job.startedAt ? Date.parse(job.startedAt) : null,
    finishedAt: job.finishedAt ? Date.parse(job.finishedAt) : null,
    preparing: false,
  });
  renderBatchDock();
  if (state.batch.active !== wasActive) {
    if (state.view === "library") {
      renderLibraryBulkbar();
      renderLibraryList();
    }
    if (state.view === "dashboard") renderDashboardView();
  }
}

function renderBatchDock() {
  const root = $("batch-dock");
  if (!root) return;
  const batch = state.batch;
  const renderKey = JSON.stringify({
    open: state.batchDockOpen,
    active: batch.active,
    finished: batch.finished,
    cancelled: batch.cancelled,
    total: batch.total,
    processed: batchProcessed(),
    succeeded: batch.succeeded,
    noResult: batch.noResult,
    failed: batch.failed,
    skipped: batch.skipped,
    currentId: batch.currentId,
    currentName: batch.currentName,
    cancelRequested: batch.cancelRequested,
    errorCount: batch.errors.length,
    errors: batch.errors.slice(0, 2).map((item) => `${item.name}:${item.message}`),
  });
  if (root.dataset.renderKey === renderKey && (root.childElementCount > 0 || (!batch.active && !batch.finished))) return;
  root.dataset.renderKey = renderKey;
  if (!batch.active && !batch.finished) {
    root.replaceChildren();
    return;
  }
  const processed = batchProcessed();
  const total = batch.total;
  const pct = total > 0 ? Math.round((processed / total) * 100) : 0;
  const title = batch.active ? "正在批量抓取候选" : batch.cancelled ? "批量抓取已取消" : "批量抓取完成";
  const chipIcon = batch.active ? "sparkles" : batch.cancelled ? "alert-triangle" : batch.failed > 0 ? "alert-circle" : "check-circle";
  const chipText = batch.active
    ? `批量抓取 ${processed}/${total}`
    : batch.cancelled
      ? `抓取已取消 ${processed}/${total}`
      : `抓取完成 ${processed}/${total}`;
  const wrapper = el("div", { class: "topbar-task" });
  const chip = el("button", {
    class: `topbar-task-chip${batch.active ? " is-running" : batch.cancelled ? " is-cancelled" : batch.failed > 0 ? " is-failed" : " is-success"}`,
    type: "button",
    dataset: { action: "toggle-batch-dock" },
    "aria-expanded": state.batchDockOpen ? "true" : "false",
    title: `${title}：已处理 ${processed} / ${total} 个文件`,
  });
  chip.appendChild(el("span", { class: "topbar-task-icon", "aria-hidden": "true" }, batch.active ? el("span", { class: "spinner spinner-sm" }) : svgIcon(chipIcon)));
  chip.appendChild(el("span", { class: "topbar-task-text", text: chipText }));
  chip.appendChild(el("span", { class: "topbar-task-progress", "aria-hidden": "true" }, el("span", { style: { width: `${pct}%` } })));
  wrapper.appendChild(chip);

  if (state.batchDockOpen) {
    const card = el("div", { class: `batch-card${batch.active ? "" : " is-done"}${batch.active ? "" : batch.cancelled ? " is-cancelled" : batch.failed > 0 ? "" : " is-success"}`, role: "status", "aria-live": "polite" });
    const head = el("div", { class: "batch-head" });
    const icon = el("span", { class: "batch-icon" }, batch.active ? svgIcon("sparkles") : svgIcon(batch.cancelled ? "alert-triangle" : batch.failed > 0 ? "alert-circle" : "check-circle"));
    head.appendChild(icon);
    head.appendChild(el("div", { class: "batch-title-wrap" }, el("div", { class: "batch-title", text: title }), el("div", { class: "batch-count", text: total > 0 ? `已处理 ${processed} / ${total} 个文件` : "等待文件列表" })));
    if (!batch.active) head.appendChild(el("button", { class: "batch-close", type: "button", dataset: { action: "dismiss-batch" }, "aria-label": "关闭批量任务面板", title: "关闭" }, svgIcon("x")));
    card.appendChild(head);

    card.appendChild(el("div", { class: "batch-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct), "aria-label": "批量抓取进度" }, el("span", { style: { width: `${pct}%` } })));

    if (batch.active) {
      const current = batch.cancelRequested ? "正在取消，等待当前检索结束…" : batch.currentName || "准备检索下一个文件…";
      card.appendChild(el("div", { class: "batch-current" }, svgIcon("search"), el("span", { text: current, title: current })));
    } else if (batch.errors.length) {
      const errList = el("div", { class: "warning-list" });
      for (const err of batch.errors.slice(0, 2)) {
        errList.appendChild(el("div", { class: "warning-item" }, svgIcon("alert-circle"), el("span", { text: `${err.name}：${err.message}` })));
      }
      card.appendChild(errList);
      if (batch.errors.length > 2) card.appendChild(el("div", { class: "batch-stats", text: `另有 ${batch.errors.length - 2} 个文件失败，可在文件库筛选「错误」查看结果。` }));
    }

    const stats = el("div", { class: "batch-stats" }, el("span", { class: "ok", text: `有结果 ${batch.succeeded}` }), batch.noResult > 0 ? el("span", { text: `无结果 ${batch.noResult}` }) : null, el("span", { class: "bad", text: `失败 ${batch.failed}` }), batch.skipped > 0 ? el("span", { class: "skip", text: `跳过 ${batch.skipped}` }) : null);
    card.appendChild(stats);

    const actions = el("div", { class: "batch-actions" });
    if (batch.active) {
      actions.appendChild(makeButton({ label: batch.cancelRequested ? "正在取消…" : "取消任务", action: "cancel-batch", icon: batch.cancelRequested ? "" : "cancel", variant: "ghost", size: "sm", disabled: batch.cancelRequested }));
    } else {
      actions.appendChild(makeButton({ label: "查看文件库", action: "batch-view-library", icon: "file-text", variant: "outline", size: "sm" }));
      actions.appendChild(makeButton({ label: "关闭", action: "dismiss-batch", icon: "", variant: "ghost", size: "sm" }));
    }
    card.appendChild(actions);
    wrapper.appendChild(card);
  }

  root.replaceChildren(wrapper);
}

function openBatchFetchModal() {
  if (state.batch.active || state.batch.preparing) return;
  if (state.inflight.size > 0) {
    toast("有单个检索正在进行，请稍候再试。", "info");
    return;
  }
  const stats = state.stats || normalizeStats({});
  openModal({
    type: "batch-fetch",
    busy: false,
    error: null,
    includeUnmatched: true,
    includeError: true,
    includeNoResult: false,
    counts: {
      unmatched: stats.unmatched,
      error: stats.errors,
      noresult: stats.noresult,
    },
  });
}

function buildBatchFetchModal(m) {
  const busy = Boolean(m.busy);
  const counts = asObject(m.counts);
  const dialog = el("form", {
    id: "batch-fetch-form",
    class: "modal-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "modal-title",
    "aria-describedby": "modal-message",
    novalidate: true,
    tabindex: "-1",
  });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("span", { class: "modal-icon", "aria-hidden": "true" }, svgIcon("sparkles")));
  head.appendChild(
    el(
      "div",
      { class: "modal-title-wrap" },
      el("h2", { class: "modal-title", id: "modal-title", text: "全局刮削 · 选择文件分类" }),
      el(
        "p",
        {
          class: "modal-desc",
          id: "modal-message",
          text: "勾选本次要抓取候选的文件分类。待匹配与错误默认勾选；已经抓取过但没有候选的「无结果」文件默认不勾选，需要时再勾上重新检索。",
        },
      ),
    ),
  );
  head.appendChild(el("button", { class: "icon-btn modal-close", type: "button", dataset: { action: "close-modal" }, "aria-label": "关闭弹窗", disabled: busy }, svgIcon("x")));
  dialog.appendChild(head);

  const body = el("div", { class: "modal-body" });
  const options = el("div", { class: "modal-options" });
  const addCheckboxRow = (id, key, checked, title, desc) => {
    const row = el("label", { class: "checkbox-row", for: id });
    const inputOptions = {
      id,
      class: "checkbox",
      type: "checkbox",
      checked: Boolean(checked),
      disabled: busy,
    };
    if (id === "batch-fetch-unmatched") inputOptions.dataset = { modalFocus: "1" };
    const input = el("input", inputOptions);
    input.addEventListener("change", () => {
      if (state.modal && state.modal.type === "batch-fetch") state.modal[key] = input.checked;
    });
    row.append(
      input,
      el(
        "span",
        { class: "checkbox-row-text" },
        el("span", { class: "checkbox-row-title", text: title }),
        el("span", { class: "checkbox-row-desc", text: desc }),
      ),
    );
    return row;
  };
  options.appendChild(
    addCheckboxRow("batch-fetch-unmatched", "includeUnmatched", m.includeUnmatched, `待匹配（${fmtInt(counts.unmatched || 0)}）`, "从未抓取过候选的文件"),
  );
  options.appendChild(
    addCheckboxRow("batch-fetch-error", "includeError", m.includeError, `错误（${fmtInt(counts.error || 0)}）`, "上次抓取时来源异常、未完成检索的文件"),
  );
  options.appendChild(
    addCheckboxRow(
      "batch-fetch-noresult",
      "includeNoResult",
      m.includeNoResult,
      `无结果（${fmtInt(counts.noresult || 0)}）`,
      "已经抓取过但所有来源都没有候选的文件；勾选后会用当前设置重新抓一次。",
    ),
  );
  body.appendChild(options);
  body.appendChild(
    el(
      "div",
      { class: "inline-alert is-error modal-error", id: "modal-error", role: "alert", hidden: !m.error },
      svgIcon("alert-circle"),
      el("div", { class: "inline-alert-content", text: asText(m.error) }),
    ),
  );
  dialog.appendChild(body);

  const footer = el("div", { class: "modal-footer" });
  footer.appendChild(el("button", { class: "btn btn-ghost", type: "button", dataset: { action: "close-modal" }, disabled: busy, text: "取消" }));
  const submit = el("button", { class: "btn btn-primary", type: "submit", disabled: busy });
  if (busy) {
    submit.appendChild(el("span", { class: "spinner spinner-sm" }));
    submit.appendChild(document.createTextNode("正在整理列表…"));
  } else {
    submit.appendChild(svgIcon("sparkles"));
    submit.appendChild(document.createTextNode("开始抓取"));
  }
  footer.appendChild(submit);
  dialog.appendChild(footer);
  return dialog;
}

async function handleBatchFetchSubmit() {
  const m = state.modal;
  if (!m || m.type !== "batch-fetch" || m.busy) return;
  const statuses = [];
  if (m.includeUnmatched) statuses.push("unmatched");
  if (m.includeError) statuses.push("error");
  if (m.includeNoResult) statuses.push("noresult");
  if (!statuses.length) {
    m.error = "请至少勾选一个文件分类。";
    renderModal();
    return;
  }
  m.busy = true;
  m.error = null;
  renderModal();
  try {
    const items = await fetchFilesForBatch(statuses.join(","));
    if (!items.length) {
      if (state.modal && state.modal.type === "batch-fetch") {
        state.modal.busy = false;
        state.modal.error = "所选分类下没有需要抓取的文件。";
        renderModal();
      }
      return;
    }
    state.modal = null;
    state.modalRendered = false;
    state.lastFocusBeforeModal = null;
    renderModal();
    await beginBatchSearch(items);
  } catch (error) {
    if (state.modal && state.modal.type === "batch-fetch") {
      state.modal.busy = false;
      state.modal.error = errorMessage(error, "准备批量抓取失败");
      renderModal();
    }
    toast(`准备批量抓取失败：${errorMessage(error)}`, "error");
  }
}

async function startBatchFromSelection() {
  if (state.batch.active || state.batch.preparing) return;
  if (state.inflight.size > 0) {
    toast("有单个检索正在进行，请稍候再试。", "info");
    return;
  }
  const items = selectedSearchableItems();
  if (!items.length) {
    toast("所选文件中没有可搜索的项（仅支持待匹配、待确认、错误状态）。", "info");
    return;
  }
  state.selected.clear();
  if (state.view === "library") {
    renderLibraryBulkbar();
    renderLibraryList();
  }
  await beginBatchSearch(items);
}

async function beginBatchSearch(items) {
  if (!Array.isArray(items) || !items.length || state.batch.active || state.batch.preparing) return;
  state.batch.preparing = true;
  if (state.view === "dashboard") renderDashboardView();
  if (state.view === "library") renderLibraryBulkbar();
  try {
    const data = await api("/api/search", {
      method: "POST",
      body: { fileIds: items.map((item) => Number(item.id)).filter((id) => Number.isInteger(id) && id > 0) },
      timeoutMs: 20000,
    });
    const job = data?.job;
    if (!job) throw new Error("服务端未返回批量任务。");
    state.batchDockOpen = true;
    registerNewJob(job);
    syncBatchFromJob(job);
    toast("批量抓取已在后台开始，刷新页面不会中断。", "success");
  } catch (error) {
    toast(`启动批量抓取失败：${errorMessage(error)}`, "error");
  } finally {
    state.batch.preparing = false;
    renderBatchDock();
    if (state.view === "dashboard") renderDashboardView();
    if (state.view === "library") {
      renderLibraryBulkbar();
      renderLibraryList();
    }
  }
}

function cancelBatch() {
  if (!state.batch.active || !state.batch.jobId) return;
  state.batch.cancelRequested = true;
  renderBatchDock();
  cancelJob(state.batch.jobId);
  if (state.view === "library") renderLibraryBulkbar();
}

function dismissBatch() {
  if (state.batch.active) return;
  state.batch.finished = false;
  state.batch.cancelled = false;
  state.batch.jobId = null;
  state.batch.ids = [];
  state.batch.errors = [];
  state.batch.total = 0;
  state.batch.index = 0;
  state.batch.succeeded = 0;
  state.batch.noResult = 0;
  state.batch.failed = 0;
  state.batch.skipped = 0;
  state.batchDockOpen = false;
  renderBatchDock();
}

function openBatchApplyDialog() {
  if (state.batchApplySubmitting) return;
  const files = selectedApplicableFiles();
  if (!files.length) {
    toast("请选择状态为「可应用」或「已完成」的文件。", "info");
    return;
  }
  openModal({
    type: "batch-apply",
    scope: "selected",
    files: files.map((file) => ({
      id: Number(file.id),
      filename: asText(file.filename),
      confidencePercent: Math.max(0, scorePercent(file.confidence, true) ?? 0),
    })),
    thresholdPercent: clamp(Number(state.batchApplyThreshold) || 0, 0, 100),
    busy: false,
    error: null,
  });
}

async function openBatchApplyAllDialog() {
  if (state.batchApplySubmitting || state.batchApplyAllPreparing) return;
  state.batchApplyAllPreparing = true;
  try {
    const files = await fetchAllApplicableFiles();
    if (!files.length) {
      toast("文件库中没有可应用或已完成的文件。", "info");
      return;
    }
    openModal({
      type: "batch-apply",
      scope: "all",
      files,
      thresholdPercent: clamp(Number(state.batchApplyThreshold) || 0, 0, 100),
      busy: false,
      error: null,
    });
  } catch (error) {
    toast(`读取可应用文件失败：${errorMessage(error)}`, "error");
  } finally {
    state.batchApplyAllPreparing = false;
  }
}

function openCleanupOrphansDialog() {
  openModal({
    type: "confirm",
    kind: "cleanup-orphans",
    title: "清理无主 NFO / 封面 / 空目录",
    message:
      "将扫描所有媒体目录，删除没有对应视频、且未被文件库引用的 .nfo、-poster.*、-fanart.* 文件。\n\n" +
      "随后还会递归删除媒体目录内的空文件夹，但不会删除已添加的媒体根目录。\n\n" +
      "不会删除视频文件，也不会删除仍被文件库记录引用的输出文件。清理完成后会在“最近操作”中记录删除数量与路径。",
    confirmLabel: "开始清理",
    tone: "danger",
    busy: false,
    error: null,
  });
}

function batchApplyEligibleFiles(modal) {
  const threshold = clamp(Number(modal?.thresholdPercent) || 0, 0, 100);
  return asArray(modal?.files).filter((file) => Number(file.confidencePercent || 0) >= threshold);
}

async function confirmBatchApplyModal() {
  const m = state.modal;
  if (!m || m.type !== "batch-apply" || m.busy) return;
  const threshold = clamp(Number(m.thresholdPercent) || 0, 0, 100);
  const allFiles = asArray(m.files);
  const eligible = batchApplyEligibleFiles(m);
  if (!eligible.length) {
    m.error = "当前阈值下没有可应用的文件，请降低置信度比例。";
    renderModal();
    return;
  }
  const defaults = getApplyDefaults();
  m.busy = true;
  m.error = null;
  state.batchApplySubmitting = true;
  renderModal();
  if (state.view === "library") renderLibraryBulkbar();
  try {
    const data = await api("/api/apply", {
      method: "POST",
      body: {
        // 发送全部已选文件 + 阈值，由后端把低于阈值的文件计入“跳过”，而不是失败。
        fileIds: allFiles.map((file) => file.id),
        minConfidence: threshold / 100,
        writeNfo: true,
        downloadPoster: defaults.downloadPoster,
        downloadFanart: defaults.downloadFanart,
      },
      timeoutMs: 20000,
    });
    if (!data?.job) throw new Error("服务未返回任务信息。");
    state.batchApplyThreshold = threshold;
    state.modal = null;
    state.modalRendered = false;
    state.lastFocusBeforeModal = null;
    renderModal();
    state.selected.clear();
    registerNewJob(data.job);
    toast(
      `批量应用任务已启动：共 ${allFiles.length} 个，置信度 ≥ ${threshold}%（预计应用 ${eligible.length} 个${allFiles.length > eligible.length ? `，跳过 ${allFiles.length - eligible.length} 个` : ""}）。`,
      "success",
    );
  } catch (error) {
    if (state.modal && state.modal.type === "batch-apply") {
      state.modal.busy = false;
      state.modal.error = errorMessage(error, "启动批量应用失败");
      renderModal();
    }
    toast(`启动批量应用失败：${errorMessage(error)}`, "error");
  } finally {
    state.batchApplySubmitting = false;
    if (state.view === "library") {
      renderLibraryBulkbar();
      renderLibraryList();
    }
  }
}

/* --------------------------------------------------------------------------
   文件详情抽屉
   -------------------------------------------------------------------------- */

function syncInert() {
  const modalOpen = Boolean(state.modal);
  const drawerOpen = state.drawer.fileId !== null;
  const app = $("app-shell");
  if (app) app.inert = modalOpen || drawerOpen;
  const drawerLayer = document.querySelector("#drawer-root .drawer-layer");
  if (drawerLayer) drawerLayer.inert = modalOpen;
  document.body.classList.toggle("drawer-open", drawerOpen);
  document.body.classList.toggle("modal-open", modalOpen);
}

function getTopDialog() {
  if (state.modal) return document.querySelector("#modal-root .modal-dialog");
  if (state.drawer.fileId !== null) return document.querySelector("#drawer-root .drawer");
  return null;
}

function updateDrawerElapsed() {
  const span = document.querySelector("[data-drawer-elapsed]");
  if (!span || !state.drawer.searching) return;
  const seconds = Math.max(0, Math.floor((Date.now() - state.drawer.searchStartedAt) / 1000));
  let text = `已等待 ${seconds} 秒`;
  if (seconds >= 20) text = `已等待 ${seconds} 秒 · 来源响应较慢，可继续等待或取消`;
  else if (seconds >= 5) text = `已等待 ${seconds} 秒 · 来源较多，正在逐一比对`;
  span.textContent = text;
  span.classList.toggle("is-slow", seconds >= 5);
}

function clearDrawerSearchTimer() {
  if (state.drawer.searchTimer) {
    clearInterval(state.drawer.searchTimer);
    state.drawer.searchTimer = null;
  }
}

function startDrawerSearchTimer() {
  clearDrawerSearchTimer();
  state.drawer.searchTimer = setInterval(updateDrawerElapsed, 500);
  updateDrawerElapsed();
}

function buildDrawerHeader(drawerState, file) {
  const subtitle = asText(file?.filename) || (drawerState.fileId !== null ? `文件 #${drawerState.fileId}` : "");
  return el(
    "header",
    { class: "drawer-header" },
    el(
      "div",
      { class: "drawer-header-main" },
      el("span", { class: "drawer-header-icon", "aria-hidden": "true" }, svgIcon("file-text")),
      el("div", { class: "drawer-title-wrap" }, el("h2", { class: "drawer-title", id: "drawer-title", text: "文件详情" }), el("div", { class: "drawer-subtitle", text: subtitle, title: subtitle })),
    ),
    el("button", { class: "icon-btn drawer-close", type: "button", dataset: { action: "close-drawer" }, "aria-label": "关闭文件详情", title: "关闭（Esc）" }, svgIcon("x")),
  );
}

function buildDrawerSkeleton() {
  return el(
    "div",
    { class: "drawer-scroll" },
    el(
      "div",
      { class: "drawer-skeleton" },
      el("div", { class: "drawer-skeleton-top" }, el("div", { class: "skeleton drawer-skeleton-poster" }), el("div", { class: "drawer-skeleton-info" }, el("div", { class: "skeleton" }), el("div", { class: "skeleton" }), el("div", { class: "skeleton" }), el("div", { class: "skeleton" }))),
      el("div", { class: "skeleton drawer-skeleton-panel" }),
      el("div", { class: "skeleton drawer-skeleton-panel" }),
      el("div", { class: "skeleton drawer-skeleton-panel" }),
    ),
  );
}

function buildDrawerError(drawerState) {
  return el(
    "div",
    { class: "drawer-scroll" },
    buildStateBlock({
      icon: "alert-circle",
      tone: "error",
      title: "无法加载文件详情",
      desc: drawerState.error || "请稍后重试。",
      actions: [{ label: "重试", action: "retry-drawer", icon: "refresh", variant: "primary" }],
    }),
  );
}

function buildDrawerHero(file, work) {
  const hero = el("div", { class: "drawer-hero" });
  hero.appendChild(
    createPoster({
      localPosterUrl: file?.customCoverUrl || file?.localPosterUrl || work?.localPosterUrl || null,
      remoteUrl: work?.coverUrl || work?.fanartUrl || "",
      title: asText(work?.title) || asText(file?.parsedTitle) || asText(file?.filename) || "",
      code: asText(work?.code) || asText(file?.code) || "",
      className: "drawer-poster",
    }),
  );

  const summary = el("div", { class: "drawer-summary" });
  const badges = el("div", { class: "drawer-badges" }, statusBadge(file?.status));
  const code = asText(work?.code) || asText(file?.code);
  if (code) badges.appendChild(el("span", { class: "code-pill", text: code }));
  if (work) badges.appendChild(sourceBadge(work.source, work.sourceName || providerName(work.source)));
  summary.appendChild(badges);

  const title = asText(work?.title) || asText(file?.parsedTitle) || asText(file?.filename) || "未命名文件";
  summary.appendChild(el("h3", { class: "drawer-title-text", text: title }));
  const originalTitle = asText(work?.originalTitle);
  if (originalTitle && originalTitle !== title) summary.appendChild(el("div", { class: "drawer-original", text: originalTitle }));
  const filename = asText(file?.filename);
  if (filename) summary.appendChild(el("div", { class: "drawer-filename" }, svgIcon("file-text"), el("code", { text: filename })));

  const flags = el("div", { class: "flag-row" });
  flags.appendChild(el("span", { class: `flag-pill${file?.nfoWritten ? " is-on" : ""}` }, svgIcon("file-text"), file?.nfoWritten ? "NFO 已写入" : "NFO 未写入"));
  flags.appendChild(el("span", { class: `flag-pill${file?.posterWritten ? " is-post" : ""}` }, svgIcon("image"), file?.posterWritten ? "封面已写入" : "封面未写入"));
  summary.appendChild(flags);
  const fileActions = el("div", { class: "drawer-file-actions" });
  fileActions.appendChild(
    makeButton({
      label: "打开影片",
      action: "open-video",
      icon: "play",
      variant: "soft",
      size: "sm",
      title: "用系统默认播放器打开影片文件",
    }),
  );
  fileActions.appendChild(
    makeButton({
      label: "打开所在文件夹",
      action: "open-folder",
      icon: "folder",
      variant: "ghost",
      size: "sm",
      title: "在文件资源管理器中打开影片所在文件夹",
    }),
  );
  if (["unmatched", "noresult"].includes(asText(file?.status))) {
    fileActions.appendChild(
      makeButton({
        label: "移入旧档",
        action: "archive-file",
        icon: "folder",
        variant: "ghost",
        size: "sm",
        title: "移动到所在媒体目录的「旧档」文件夹",
      }),
    );
  }
  const coverInput = el("input", {
    id: "drawer-cover-input",
    type: "file",
    accept: "image/jpeg,image/png,image/webp,image/gif,image/avif",
    hidden: true,
  });
  coverInput.addEventListener("change", () => handleDrawerCoverUpload(coverInput));
  fileActions.appendChild(
    makeButton({
      label: "上传封面",
      action: "upload-cover",
      icon: "image",
      variant: "soft",
      size: "sm",
      title: "上传本地图片作为此文件的自定义封面",
    }),
  );
  if (file?.customCoverUrl) {
    fileActions.appendChild(
      makeButton({
        label: "清除封面",
        action: "clear-cover",
        icon: "trash",
        variant: "ghost",
        size: "sm",
        title: "清除此文件的自定义封面",
      }),
    );
  }
  fileActions.appendChild(coverInput);
  summary.appendChild(fileActions);
  hero.appendChild(summary);

  const meta = el("div", { class: "meta-grid" });
  const addMeta = (label, value, { mono = false, empty = false, titleAttr = "" } = {}) => {
    const val = el("div", { class: `meta-value${mono ? " mono" : ""}${empty || !asText(value) ? " is-empty" : ""}`, text: asText(value) || "—", title: titleAttr || undefined });
    meta.appendChild(el("div", { class: "meta-item" }, el("span", { class: "meta-label", text: label }), val));
  };
  const actors = getFileActors(file);
  addMeta("片库编号", code, { mono: true, empty: !code });
  addMeta("解析标题", asText(file?.parsedTitle), { empty: !asText(file?.parsedTitle), titleAttr: asText(file?.parsedTitle) });
  addMeta("解析演员", actors.length ? actors.join("、") : "", { empty: actors.length === 0, titleAttr: actors.join("、") });
  addMeta("扩展名", asText(file?.ext), { mono: true, empty: !asText(file?.ext) });
  const runtimeMinutes = Number(work?.runtime);
  const durationSeconds = Number(file?.durationSeconds);
  const durationText = isFiniteNumber(durationSeconds) && durationSeconds > 0 ? formatDurationLabel(durationSeconds) : formatRuntimeLabel(runtimeMinutes);
  addMeta(
    "影片时长",
    durationText,
    { mono: true, empty: !durationText },
  );
  addMeta("文件大小", formatBytes(file?.size), { mono: true, empty: !isFiniteNumber(file?.size) });
  addMeta("候选数量", `${fmtInt(file?.candidateCount)} 个`, { mono: true });
  addMeta("最近更新", formatDateTime(file?.updatedAt), { empty: !parseDateValue(file?.updatedAt) });
  addMeta("首次扫描", formatDateTime(file?.scannedAt), { empty: !parseDateValue(file?.scannedAt) });
  hero.appendChild(meta);
  hero.appendChild(el("div", { class: "path-box", text: asText(file?.path) || "（无文件路径）" }));
  return hero;
}

function buildSearchSection(drawerState, work) {
  const section = el("section", { class: "drawer-section" });
  const head = el("div", { class: "drawer-section-head" });
  head.appendChild(el("h3", { class: "drawer-section-title" }, svgIcon("sparkles"), "搜索候选"));
  head.appendChild(el("span", { class: "drawer-section-hint", text: work ? "重新搜索会刷新候选，并按阈值重新判定自动选中" : "按关键词查询已启用来源，通常需要 5–20 秒" }));
  section.appendChild(head);

  const busy = Boolean(drawerState.busy) || Boolean(drawerState.searching);
  const form = el("form", { id: "drawer-search-form", class: "drawer-search", novalidate: true });
  const input = el("input", {
    id: "drawer-search-input",
    class: "input",
    type: "search",
    placeholder: "可选：输入编号、片名或演员，留空则用解析信息",
    value: asText(drawerState.query),
    autocomplete: "off",
    spellcheck: "false",
    disabled: busy,
    "aria-label": "搜索关键词",
  });
  const wrap = el("div", { class: "search-input-wrap" }, svgIcon("search"), input);
  const btn = el("button", { class: "btn btn-soft", type: "submit", disabled: busy });
  if (drawerState.searching) {
    btn.appendChild(el("span", { class: "spinner spinner-sm" }));
    btn.appendChild(document.createTextNode("检索中…"));
  } else {
    btn.appendChild(svgIcon("sparkles"));
    btn.appendChild(document.createTextNode(asText(drawerState.query).trim() ? "按关键词搜索" : "搜索候选"));
  }
  form.append(wrap, btn);
  section.appendChild(form);
  section.appendChild(el("p", { class: "field-hint", text: "按番号检索会遍历所有已启用来源（不再只查登记过前缀的来源），紧凑写法查不到时会再用带连字符写法兜底；耗时可能为 30–90 秒，检索期间可以继续查看或取消等待。" }));
  return section;
}

function buildSearchLoader() {
  const body = el("div", { class: "search-loader-body" });
  body.appendChild(el("div", { class: "search-loader-title", text: "正在检索候选作品" }));
  body.appendChild(el("div", { class: "search-loader-text", text: "正在通过已启用的来源检索、评分并去重，通常需要 5–20 秒。来源较多时请耐心等待。" }));
  const foot = el("div", { class: "search-loader-foot" });
  foot.appendChild(el("span", { class: "search-elapsed", dataset: { drawerElapsed: "1" }, text: "已等待 0 秒" }));
  foot.appendChild(makeButton({ label: "取消等待", action: "cancel-drawer-search", icon: "x", variant: "ghost", size: "sm" }));
  body.appendChild(foot);
  return el("div", { class: "search-loader", role: "status", "aria-live": "polite" }, el("div", { class: "search-loader-visual", "aria-hidden": "true" }, svgIcon("film", "reel-spinner")), body);
}

function candidateMetaItem(iconName, text) {
  return el("span", { class: "candidate-meta-item" }, svgIcon(iconName), el("span", { text }));
}

function buildCandidateCard(candidateRaw, index, work, status, drawerState) {
  const c = asObject(candidateRaw);
  const selected = workIsSelected(c, work);
  const title = asText(c.title) || "未命名作品";
  const original = asText(c.originalTitle);
  const card = el("article", { class: `candidate-card${selected ? " is-selected" : ""}` });

  const posterWrap = el(
    "div",
    { class: "candidate-poster" },
    createPoster({ remoteUrl: c.coverUrl || c.fanartUrl || "", title, code: asText(c.code) }),
    el("span", { class: "candidate-rank", text: `#${String(index + 1).padStart(2, "0")}` }),
  );
  card.appendChild(posterWrap);

  const body = el("div", { class: "candidate-body" });
  const top = el("div", { class: "candidate-top" });
  const sourceWrap = el("div", { class: "candidate-source-wrap" }, sourceBadge(c.source, c.sourceName || providerName(c.source)));
  if (selected) sourceWrap.appendChild(el("span", { class: "candidate-selected-badge" }, svgIcon("check"), "当前选用"));
  top.appendChild(sourceWrap);

  const pct = scorePercent(c.score, true);
  const scoreWrap = el("div", { class: "candidate-score-wrap" }, el("div", { class: "candidate-score" }, el("strong", { text: pct === null ? "—" : `${pct}%` }), el("small", { text: "置信度" })));
  if (pct !== null) scoreWrap.appendChild(el("div", { class: "score-track", "aria-hidden": "true" }, el("div", { class: "score-fill", style: { width: `${pct}%` } })));
  top.appendChild(scoreWrap);
  body.appendChild(top);

  body.appendChild(el("h4", { class: "candidate-title", text: title }));
  if (original && original !== title) body.appendChild(el("div", { class: "candidate-original", text: original }));

  const meta = el("div", { class: "candidate-meta" });
  if (asText(c.code)) meta.appendChild(candidateMetaItem("tag", asText(c.code)));
  if (asText(c.releaseDate)) meta.appendChild(candidateMetaItem("calendar", `发行 ${asText(c.releaseDate)}`));
    if (isFiniteNumber(c.runtime) && Number(c.runtime) > 0) meta.appendChild(candidateMetaItem("clock", formatRuntimeLabel(c.runtime)));
  if (asText(c.studio)) meta.appendChild(candidateMetaItem("studio", asText(c.studio)));
  if (asText(c.label)) meta.appendChild(candidateMetaItem("layers", asText(c.label)));
  if (asText(c.series)) meta.appendChild(candidateMetaItem("film", asText(c.series)));
  if (isFiniteNumber(c.rating) && Number(c.rating) > 0) meta.appendChild(candidateMetaItem("sparkles", `评分 ${Number(c.rating).toFixed(1)}`));
  if (meta.childNodes.length) body.appendChild(meta);

  const actors = getActorNames(c.actors);
  if (actors.length) {
    const row = el("div", { class: "candidate-detail-row" }, el("span", { class: "candidate-detail-label", text: "演员" }));
    const chips = el("div", { class: "chips-row" });
    for (const name of actors) chips.appendChild(el("span", { class: "chip", text: name }));
    row.appendChild(chips);
    body.appendChild(row);
  }

  const tags = asArray(c.tags).map((tag) => asText(tag).trim()).filter(Boolean);
  if (tags.length) {
    const row = el("div", { class: "candidate-detail-row" }, el("span", { class: "candidate-detail-label", text: "标签" }));
    const chips = el("div", { class: "chips-row" });
    for (const tag of tags.slice(0, 10)) chips.appendChild(el("span", { class: "chip is-tag", text: tag }));
    if (tags.length > 10) chips.appendChild(el("span", { class: "chip is-tag", text: `+${tags.length - 10}` }));
    row.appendChild(chips);
    body.appendChild(row);
  }

  const plot = asText(c.plot);
  if (plot) body.appendChild(el("p", { class: "candidate-plot", text: plot, title: plot.length > 220 ? plot : undefined }));

  const reasons = asArray(c.reasons).map((reason) => asText(reason).trim()).filter(Boolean);
  if (reasons.length) {
    const reasonList = el("div", { class: "reason-list" });
    for (const reason of reasons.slice(0, 5)) reasonList.appendChild(el("span", { class: "reason-chip" }, svgIcon("check"), reason));
    if (reasons.length > 5) reasonList.appendChild(el("span", { class: "reason-chip", text: `+${reasons.length - 5}` }));
    body.appendChild(reasonList);
  }

  const actions = el("div", { class: "candidate-actions" });
  const href = safeHttpUrl(c.sourceUrl);
  if (href) {
    actions.appendChild(el("a", { class: "candidate-link", href, target: "_blank", rel: "noopener noreferrer", title: "在新标签页打开来源作品页" }, svgIcon("external"), "查看原站"));
  } else {
    actions.appendChild(el("span", { class: "muted", style: { fontSize: "11px" }, text: "无可用原站链接" }));
  }

  const selectingThis = drawerState.busy === "select" && drawerState.selectingIndex === index;
  const pickDisabled = Boolean(drawerState.busy) || Boolean(drawerState.searching) || status === "ignored" || selected;
  let pickLabel = "选用";
  if (selected) pickLabel = "已选用";
  else if (status === "ignored") pickLabel = "已忽略";
  else if (selectingThis) pickLabel = "选用中…";
  const pickBtn = el(
    "button",
    {
      class: `btn candidate-pick${selected ? " is-picked" : ""}`,
      type: "button",
      dataset: { action: "select-candidate", index: String(index) },
      disabled: pickDisabled,
      title: selected ? "当前已选用此候选" : status === "ignored" ? "请先重置匹配" : selectingThis ? "正在选用…" : "选用此候选作品",
    },
  );
  if (selected) pickBtn.appendChild(svgIcon("check"));
  else if (selectingThis) pickBtn.appendChild(el("span", { class: "spinner spinner-sm" }));
  pickBtn.appendChild(document.createTextNode(pickLabel));
  actions.appendChild(pickBtn);
  body.appendChild(actions);
  card.appendChild(body);
  return card;
}

function buildCandidateEmptyState(status, detail) {
  if (status === "ignored") {
    return buildStateBlock({ compact: true, icon: "eye-off", title: "文件已忽略", desc: "重置匹配后可重新搜索候选或导入作品链接。" });
  }
  if (status === "applied" && detail.work) {
    return buildStateBlock({ compact: true, icon: "info", title: "暂无候选记录", desc: "该文件已经应用了所选作品，但当前没有保留候选列表。" });
  }
  if (status === "ready" && detail.work) {
    return buildStateBlock({ compact: true, icon: "info", title: "暂无候选记录", desc: "该文件已经选用作品；可以重新搜索候选，或直接查看 NFO 预览。" });
  }
  const isError = status === "error";
  const desc = isError
    ? asText(detail?.file?.error) || "所有启用的来源均未返回可用结果。"
    : "点击「搜索候选」让已启用来源按编号与标题检索；也可以输入关键词重试，或在下方粘贴作品详情页链接手动导入。";
  const actions = !["applied", "ignored"].includes(status) ? [{ label: "立即搜索候选", action: "drawer-search-default", icon: "sparkles", variant: "primary", size: "sm" }] : [];
  return buildStateBlock({ compact: true, icon: isError ? "alert-circle" : "sparkles", title: isError ? "未找到匹配候选" : "还没有候选作品", desc, actions });
}

function buildCandidatesSection(drawerState, detail, status) {
  const candidates = asArray(detail.candidates);
  const section = el("section", { class: "drawer-section" });
  const head = el("div", { class: "drawer-section-head" });
  const title = el("h3", { class: "drawer-section-title" }, svgIcon("layers"), "候选对比");
  if (!drawerState.searching) title.appendChild(el("span", { class: "count-pill", text: String(candidates.length) }));
  head.appendChild(title);
  head.appendChild(el("span", { class: "drawer-section-hint", text: drawerState.searching ? "正在比对来源结果" : "按数据源归类显示，点击来源标题可折叠/展开" }));
  section.appendChild(head);
  if (drawerState.searching) {
    section.appendChild(buildSearchLoader());
    return section;
  }
  if (!candidates.length) {
    section.appendChild(buildCandidateEmptyState(status, detail));
    return section;
  }
  const groups = new Map();
  candidates.forEach((candidate, index) => {
    const source = asText(candidate?.source) || "unknown";
    if (!groups.has(source)) {
      groups.set(source, {
        source,
        sourceName: asText(candidate?.sourceName) || providerName(source),
        items: [],
      });
    }
    groups.get(source).items.push({ candidate, index });
  });
  const groupWrap = el("div", { class: "candidate-groups" });
  for (const group of groups.values()) {
    groupWrap.appendChild(buildCandidateSourceGroup(group, detail.work || null, status, drawerState));
  }
  section.appendChild(groupWrap);
  return section;
}

function buildCandidateSourceGroup(group, work, status, drawerState) {
  const collapsed = Boolean(drawerState.collapsedSources?.has(group.source));
  const bestCandidate = group.items[0]?.candidate || null;
  const bestPct = scorePercent(bestCandidate?.score, true);
  const wrap = el("section", {
    class: `candidate-source-group${collapsed ? " is-collapsed" : ""}`,
    dataset: { source: group.source },
  });
  const header = el(
    "button",
    {
      class: "candidate-source-group-head",
      type: "button",
      dataset: { action: "toggle-candidate-source", source: group.source },
      "aria-expanded": collapsed ? "false" : "true",
      title: collapsed ? "展开该来源的候选" : "收起该来源的候选",
    },
    svgIcon(collapsed ? "chevron-right" : "chevron-down", "group-chevron"),
    sourceBadge(group.source, group.sourceName),
    el("span", { class: "count-pill", text: String(group.items.length) }),
    el("span", {
      class: "candidate-source-group-meta",
      text: `最高 ${bestPct === null ? "—" : `${bestPct}%`}`,
    }),
  );
  wrap.appendChild(header);
  if (collapsed) {
    const bestTitle = asText(bestCandidate?.title);
    if (bestTitle) wrap.appendChild(el("div", { class: "candidate-source-group-summary", text: bestTitle }));
  } else {
    const list = el("div", { class: "candidate-list" });
    for (const { candidate, index } of group.items) {
      list.appendChild(buildCandidateCard(candidate, index, work, status, drawerState));
    }
    wrap.appendChild(list);
  }
  return wrap;
}

function buildApplyResult(result) {
  const outputs = asObject(result.outputs);
  const warnings = asArray(result.warnings).map((w) => asText(w)).filter(Boolean);
  const box = el("div", { class: "apply-result" });
  box.appendChild(el("div", { class: "apply-result-head" }, svgIcon(warnings.length ? "alert-triangle" : "check-circle"), warnings.length ? `已写入，但有 ${warnings.length} 条警告` : "已写入输出文件"));
  const list = el("div", { class: "output-list" });
  const rows = [
    ["NFO", outputs.nfoPath, "未写入"],
    ["封面", outputs.posterPath, "未写入"],
    ["剧照", outputs.fanartPath, "未写入"],
    ["备份", result.backupDir, "无需备份"],
  ];
  for (const [label, value, emptyLabel] of rows) {
    const text = asText(value);
    list.appendChild(el("div", { class: "output-row" }, el("span", { class: "output-label", text: label }), el("span", { class: `output-path${text ? "" : " is-empty"}`, text: text || emptyLabel })));
  }
  box.appendChild(list);
  if (warnings.length) {
    const warningList = el("div", { class: "warning-list" });
    for (const warning of warnings) warningList.appendChild(el("div", { class: "warning-item" }, svgIcon("alert-triangle"), el("span", { text: warning })));
    box.appendChild(warningList);
  }
  return box;
}

function buildNfoSection(drawerState, detail) {
  const section = el("section", { class: "drawer-section" });
  section.appendChild(el("div", { class: "drawer-section-head" }, el("h3", { class: "drawer-section-title" }, svgIcon("file-text"), "NFO 预览"), el("span", { class: "drawer-section-hint", text: "写入前可在此核对元数据" })));
  const nfoText = typeof detail.nfoPreview === "string" ? detail.nfoPreview : "";
  const panel = el("div", { class: "nfo-panel" });
  if (nfoText) {
    const collapsed = !drawerState.nfoExpanded && nfoText.length > 320;
    const lineCount = nfoText.split(/\r?\n/).length;
    const toolbar = el("div", { class: "nfo-toolbar" });
    toolbar.appendChild(el("div", { class: "nfo-toolbar-left" }, svgIcon("file-text"), el("span", { text: `${lineCount} 行 · 只读预览` })));
    const tools = el("div", { class: "nfo-toolbar-actions" });
    if (nfoText.length > 320) {
      const toggle = makeButton({ label: drawerState.nfoExpanded ? "收起" : "展开全文", action: "toggle-nfo", icon: "chevron-down", variant: "ghost", size: "sm", title: drawerState.nfoExpanded ? "收起 NFO 预览" : "展开完整 NFO" });
      if (drawerState.nfoExpanded) toggle.querySelector(".icon")?.classList.add("icon-flip");
      tools.appendChild(toggle);
    }
    tools.appendChild(makeButton({ label: "复制", action: "copy-nfo", icon: "copy", variant: "ghost", size: "sm", title: "复制 NFO 内容" }));
    toolbar.appendChild(tools);
    panel.appendChild(toolbar);
    const pre = el("pre", { class: `nfo-pre${collapsed ? " is-collapsed" : ""}`, tabindex: "0", "aria-label": "NFO 预览内容" });
    pre.textContent = nfoText;
    panel.appendChild(pre);
  } else {
    panel.appendChild(el("div", { class: "nfo-empty", text: detail.work ? "暂无 NFO 预览；应用后会生成并写入同名 .nfo 文件。" : "选用候选后，这里会显示生成的 NFO 预览。应用时将写入同名 .nfo 文件。" }));
  }
  section.appendChild(panel);
  if (drawerState.applyResult) section.appendChild(buildApplyResult(drawerState.applyResult));
  return section;
}

function buildManualImportSection(drawerState, status) {
  if (status === "applied" || status === "ignored") return null;
  const section = el("section", { class: "drawer-section" });
  const box = el("div", { class: "manual-import" });
  box.appendChild(el("div", { class: "manual-import-head" }, el("span", { class: "manual-import-icon", "aria-hidden": "true" }, svgIcon("link")), el("span", { class: "manual-import-title", text: "手动导入候选" })));
  if (!isImportableStatus(status)) {
    box.appendChild(el("div", { class: "manual-import-desc", text: "当前已经选用候选。如需通过作品链接重新导入，请先重置匹配，再粘贴来源站点的作品详情页链接。" }));
    section.appendChild(box);
    return section;
  }
  box.appendChild(el("div", { class: "manual-import-desc", text: "候选没有命中？粘贴 GV WiKi 或 KO VIDEO 的作品详情页链接，解析为一个候选后由你手动选用（不会自动选中）。" }));
  const busy = Boolean(drawerState.busy) || Boolean(drawerState.searching);
  const form = el("form", { id: "import-url-form", class: "manual-import-form", novalidate: true });
  const input = el("input", {
    id: "drawer-import-input",
    class: "input",
    type: "text",
    inputmode: "url",
    placeholder: "https://来源站点/作品详情页…",
    value: asText(drawerState.importUrl),
    autocomplete: "off",
    spellcheck: "false",
    disabled: busy,
    "aria-label": "作品详情页链接",
    "aria-describedby": "drawer-import-error",
  });
  const btn = el("button", { class: "btn btn-outline", type: "submit", disabled: busy });
  if (drawerState.busy === "import") {
    btn.appendChild(el("span", { class: "spinner spinner-sm" }));
    btn.appendChild(document.createTextNode("解析中…"));
  } else {
    btn.appendChild(svgIcon("link"));
    btn.appendChild(document.createTextNode("解析并加入候选"));
  }
  form.append(input, btn);
  box.appendChild(form);
  box.appendChild(el("p", { class: "field-error", id: "drawer-import-error", role: "alert", text: asText(drawerState.importError), hidden: !drawerState.importError }));
  section.appendChild(box);
  return section;
}

function buildDrawerFooter(drawerState, detail, status) {
  const candidates = asArray(detail.candidates);
  const footer = el("footer", { class: "drawer-footer" });
  const side = el("div", { class: "drawer-footer-side" });
  const busy = Boolean(drawerState.busy) || Boolean(drawerState.searching);

  const ignoreBtn = el("button", {
    class: "btn btn-ghost btn-sm",
    type: "button",
    dataset: { action: "ignore-file" },
    disabled: busy || status === "ignored",
    title: status === "ignored" ? "文件已忽略" : "忽略此文件（不删除任何文件）",
  });
  if (drawerState.busy === "ignore") ignoreBtn.appendChild(el("span", { class: "spinner spinner-sm" }));
  else ignoreBtn.appendChild(svgIcon("eye-off"));
  ignoreBtn.appendChild(document.createTextNode(drawerState.busy === "ignore" ? "忽略中…" : "忽略"));
  side.appendChild(ignoreBtn);

  const canReset = !(status === "unmatched" && !detail.work && candidates.length === 0);
  const resetBtn = el("button", {
    class: "btn btn-ghost btn-sm",
    type: "button",
    dataset: { action: "open-reset-confirm" },
    disabled: busy || !canReset,
    title: canReset ? "清空候选与匹配，回到待匹配" : "当前没有可重置的匹配",
  });
  if (drawerState.busy === "reset") resetBtn.appendChild(el("span", { class: "spinner spinner-sm" }));
  else resetBtn.appendChild(svgIcon("rotate-ccw"));
  resetBtn.appendChild(document.createTextNode(drawerState.busy === "reset" ? "重置中…" : "重置"));
  side.appendChild(resetBtn);

  const main = el("div", { class: "drawer-footer-main" });
  const defaults = getApplyDefaults();
  const savedSettings = getSavedSettings();
  const orgLabels = [];
  if (savedSettings.renameEnabled) orgLabels.push("重命名");
  if (savedSettings.moveEnabled) orgLabels.push("移动");
  if (savedSettings.folderPerWork) orgLabels.push("独立文件夹");
  {
    const levels = normalizeFolderGroupPath(savedSettings.folderGroupPath, savedSettings.folderGroupBy, savedSettings.folderSeriesSubfolder);
    if (levels.length) {
      const names = { studio: "厂商", label: "厂牌", series: "作品系列", codeSeries: "番号系列" };
      orgLabels.push(`按 ${levels.map((level) => names[level] || level).join(" → ")} 建目录`);
    }
  }
  const canApply = isApplyableStatus(status);
  let noteText;
  if (status === "ignored") noteText = "已忽略的文件不能应用，请先重置匹配。";
  else if (!canApply) noteText = "请先选用一个候选，再应用到此文件。";
  else noteText = `将写入 NFO${defaults.downloadPoster ? "、封面" : ""}${defaults.downloadFanart ? "、剧照" : ""}${orgLabels.length ? `，并按设置${orgLabels.join("、")}` : ""}${status === "applied" ? "（重新应用会先备份已有输出）" : ""}`;
  main.appendChild(el("div", { class: "drawer-footer-note", text: noteText }));

  const applyBtn = el("button", {
    class: "btn btn-primary",
    type: "button",
    dataset: { action: "apply-file" },
    disabled: busy || !canApply,
    title: !canApply ? "请先选用一个候选" : status === "applied" ? "重新应用并覆盖已有输出（自动备份）" : "应用并写入 NFO、图片，并按设置整理文件",
  });
  if (drawerState.busy === "apply") {
    applyBtn.appendChild(el("span", { class: "spinner spinner-sm" }));
    applyBtn.appendChild(document.createTextNode("正在写入…"));
  } else {
    applyBtn.appendChild(svgIcon("save"));
    applyBtn.appendChild(document.createTextNode(status === "applied" ? "重新应用" : "应用此作品"));
  }
  main.appendChild(applyBtn);
  footer.append(side, main);
  return footer;
}

function buildDrawerBody(drawerState, detail) {
  const file = asObject(detail.file);
  const status = asText(file.status);
  const body = el("div", { class: "drawer-body" });
  body.appendChild(buildDrawerHero(file, detail.work || null));

  if (status === "ignored") {
    body.appendChild(buildInlineAlert({ tone: "info", icon: "eye-off", text: "此文件已忽略。重置匹配后可重新搜索候选或导入作品链接。" }));
  }
  const fileError = asText(file.error);
  if (fileError) {
    body.appendChild(buildInlineAlert({ tone: status === "error" ? "error" : "warning", icon: "alert-triangle", text: status === "error" ? `匹配未完成：${fileError}` : `来源提示：${fileError}` }));
  }
  if (drawerState.actionError) {
    body.appendChild(buildInlineAlert({ tone: "error", icon: "alert-circle", text: `操作失败：${drawerState.actionError}` }));
  }
  if (!["applied", "ignored"].includes(status)) body.appendChild(buildSearchSection(drawerState, detail.work || null));
  body.appendChild(buildCandidatesSection(drawerState, detail, status));
  body.appendChild(buildNfoSection(drawerState, detail));
  const importSection = buildManualImportSection(drawerState, status);
  if (importSection) body.appendChild(importSection);
  return body;
}

function renderDrawer() {
  const root = $("drawer-root");
  if (!root) return;
  const d = state.drawer;
  if (d.fileId === null) {
    root.replaceChildren();
    state.drawerRendered = false;
    state.drawerRenderedFileId = null;
    syncInert();
    return;
  }
  const previousScroll = root.querySelector(".drawer-scroll");
  const sameFile = Boolean(state.drawerRendered) && state.drawerRenderedFileId === d.fileId;
  const savedScroll = sameFile && previousScroll ? previousScroll.scrollTop : 0;
  const animate = !state.drawerRendered;

  const layer = el("div", { class: "drawer-layer" });
  const backdrop = el("div", { class: `drawer-backdrop${animate ? "" : " no-anim"}`, dataset: { action: "close-drawer" } });
  const drawer = el("aside", {
    class: `drawer${animate ? "" : " no-anim"}`,
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "drawer-title",
    tabindex: "-1",
  });
  const detail = d.detail && typeof d.detail === "object" ? d.detail : null;
  const file = detail?.file ? asObject(detail.file) : null;
  drawer.appendChild(buildDrawerHeader(d, file));

  if (detail) {
    const scroll = el("div", { class: "drawer-scroll" });
    scroll.appendChild(buildDrawerBody(d, detail));
    drawer.appendChild(scroll);
    drawer.appendChild(buildDrawerFooter(d, detail, asText(file?.status)));
  } else if (d.error) {
    drawer.appendChild(buildDrawerError(d));
  } else {
    drawer.appendChild(buildDrawerSkeleton());
  }
  layer.append(backdrop, drawer);
  root.replaceChildren(layer);
  if (sameFile && savedScroll > 0) {
    const scroller = drawer.querySelector(".drawer-scroll");
    if (scroller) scroller.scrollTop = savedScroll;
  }
  state.drawerRendered = true;
  state.drawerRenderedFileId = d.fileId;
  syncInert();
  updateDrawerElapsed();
  if (sameFile && document.activeElement === document.body) {
    drawer.focus({ preventScroll: true });
  }
}

function openFileDrawer(fileId, { initialDetail = null } = {}) {
  const id = Number(fileId);
  if (!Number.isInteger(id) || id <= 0) return;
  closeSidebar();
  if (state.drawer.fileId === null) {
    state.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  clearDrawerSearchTimer();
  try {
    state.drawer.searchAbort?.abort();
  } catch {
    // ignore
  }
  ++state.detailSeq;
  const hasInitial = initialDetail && typeof initialDetail === "object";
  state.drawer = createEmptyDrawer();
  state.drawer.fileId = id;
  state.drawer.detail = hasInitial ? initialDetail : null;
  state.drawer.loading = !hasInitial;
  state.drawerRendered = false;
  state.drawerRenderedFileId = null;
  renderDrawer();
  requestAnimationFrame(() => {
    const closeBtn = document.querySelector("#drawer-root .drawer-close");
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  });
  if (!hasInitial) loadDrawerDetail(id);
}

async function loadDrawerDetail(id) {
  const seq = ++state.detailSeq;
  if (state.drawer.fileId === id) {
    state.drawer.loading = true;
    state.drawer.error = null;
    renderDrawer();
  }
  try {
    const data = await api(`/api/files/${encodeURIComponent(id)}`, { timeoutMs: 15000 });
    if (seq !== state.detailSeq || state.drawer.fileId !== id) return;
    state.drawer.detail = data;
    state.drawer.loading = false;
    state.drawer.error = null;
    renderDrawer();
  } catch (error) {
    if (seq !== state.detailSeq || state.drawer.fileId !== id) return;
    state.drawer.loading = false;
    state.drawer.error = errorMessage(error, "加载文件详情失败");
    renderDrawer();
  }
}

async function loadFileDetailSilently(id) {
  if (state.drawer.fileId !== id || state.drawer.busy || state.drawer.searching) return;
  try {
    const data = await api(`/api/files/${encodeURIComponent(id)}`, { timeoutMs: 15000 });
    if (state.drawer.fileId !== id || state.drawer.busy || state.drawer.searching) return;
    state.drawer.detail = data;
    state.drawer.loading = false;
    state.drawer.error = null;
    renderDrawer();
  } catch {
    // 静默刷新失败时保留当前内容，不打断用户。
  }
}

function closeDrawer() {
  if (state.drawer.fileId === null) return;
  clearDrawerSearchTimer();
  try {
    state.drawer.searchAbort?.abort();
  } catch {
    // ignore
  }
  ++state.detailSeq;
  state.drawer = createEmptyDrawer();
  state.drawerRendered = false;
  state.drawerRenderedFileId = null;
  renderDrawer();
  const target = state.lastFocus;
  state.lastFocus = null;
  if (target && target.isConnected) {
    setTimeout(() => {
      try {
        target.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }, 0);
  }
}

async function startDrawerSearch() {
  const d = state.drawer;
  const id = d.fileId;
  if (id === null || d.busy || d.searching) return;
  const status = asText(d.detail?.file?.status);
  if (status === "applied" || status === "ignored") return;
  if (state.inflight.size > 0 || state.batch.active || state.batch.preparing) {
    toast("有检索任务正在进行，请等待完成后再试。", "info");
    return;
  }
  const query = asText(d.query).trim();
  d.query = query;
  d.searching = true;
  d.busy = "search";
  d.actionError = null;
  d.searchStartedAt = Date.now();
  const controller = new AbortController();
  d.searchAbort = controller;
  startDrawerSearchTimer();
  renderDrawer();
  try {
    const body = { force: true };
    if (query) body.query = query;
    const data = await api(`/api/files/${encodeURIComponent(id)}/search`, {
      method: "POST",
      body,
      signal: controller.signal,
      timeoutMs: SEARCH_TIMEOUT,
      timeoutMessage: "检索超时，结果可能尚未返回。可稍后重试或缩短关键词。",
    });
    clearDrawerSearchTimer();
    if (state.drawer.fileId === id && state.drawer.searchAbort === controller) {
      state.drawer.detail = data;
      state.drawer.busy = null;
      state.drawer.searching = false;
      state.drawer.searchAbort = null;
      state.drawer.actionError = null;
      renderDrawer();
    }
    notifySearchResult(data);
    scheduleMutationRefresh();
  } catch (error) {
    clearDrawerSearchTimer();
    if (state.drawer.fileId === id && state.drawer.searchAbort === controller) {
      state.drawer.busy = null;
      state.drawer.searching = false;
      state.drawer.searchAbort = null;
      if (error?.isAbort) {
        toast("已停止等待。来源站可能仍在后台处理，稍后刷新即可查看最新结果。", "info");
      } else {
        state.drawer.actionError = errorMessage(error, "检索失败");
        toast(`检索失败：${state.drawer.actionError}`, "error");
      }
      renderDrawer();
    } else if (!error?.isAbort) {
      toast(`检索失败：${errorMessage(error)}`, "error");
    }
  }
}

function cancelDrawerSearch() {
  if (!state.drawer.searching) return;
  try {
    state.drawer.searchAbort?.abort();
  } catch {
    // ignore
  }
}

async function selectCandidate(index) {
  const idx = Number(index);
  const d = state.drawer;
  const id = d.fileId;
  if (id === null || d.busy || d.searching || !Number.isInteger(idx)) return;
  const candidate = asArray(d.detail?.candidates)[idx];
  if (!candidate) return;
  const status = asText(d.detail?.file?.status);
  if (status === "ignored") {
    toast("已忽略的文件请先重置后再选用。", "info");
    return;
  }
  if (workIsSelected(candidate, d.detail?.work)) {
    toast("该候选已经是当前选用的作品。", "info");
    return;
  }
  d.busy = "select";
  d.selectingIndex = idx;
  d.actionError = null;
  renderDrawer();
  try {
    const data = await api(`/api/files/${encodeURIComponent(id)}/select`, { method: "POST", body: { candidateIndex: idx }, timeoutMs: 20000 });
    if (state.drawer.fileId === id) {
      const cur = state.drawer;
      cur.detail = data;
      cur.busy = null;
      cur.selectingIndex = null;
      cur.actionError = null;
      cur.applyResult = null;
      cur.nfoExpanded = false;
      renderDrawer();
    }
    toast(`已选用：${asText(data?.work?.title) || asText(candidate.title) || "候选作品"}`, "success");
    scheduleMutationRefresh();
  } catch (error) {
    if (state.drawer.fileId === id) {
      state.drawer.busy = null;
      state.drawer.selectingIndex = null;
      state.drawer.actionError = errorMessage(error, "选用候选失败");
      renderDrawer();
    }
    toast(`选用失败：${errorMessage(error)}`, "error");
  }
}

async function applyCurrentFile() {
  const d = state.drawer;
  const id = d.fileId;
  if (id === null || d.busy || d.searching) return;
  const status = asText(d.detail?.file?.status);
  if (!isApplyableStatus(status)) {
    toast("请先选用一个候选作品，再应用。", "info");
    return;
  }
  const defaults = getApplyDefaults();
  d.busy = "apply";
  d.actionError = null;
  renderDrawer();
  try {
    const data = await api(`/api/files/${encodeURIComponent(id)}/apply`, {
      method: "POST",
      body: { writeNfo: true, downloadPoster: defaults.downloadPoster, downloadFanart: defaults.downloadFanart },
      signal: undefined,
      timeoutMs: 120000,
      timeoutMessage: "写入超时，文件可能仍在处理中，请稍后刷新查看。",
    });
    if (state.drawer.fileId === id) {
      const cur = state.drawer;
      if (cur.detail) {
        cur.detail = { ...cur.detail, file: data?.file || cur.detail.file, work: data?.work || cur.detail.work };
      }
      cur.busy = null;
      cur.actionError = null;
      cur.applyResult = { outputs: asObject(data?.outputs), backupDir: data?.backupDir ?? null, warnings: asArray(data?.warnings) };
      cur.nfoExpanded = false;
      renderDrawer();
    }
    const warningCount = asArray(data?.warnings).length;
    toast(warningCount ? `已应用，但有 ${warningCount} 条警告，请查看写入结果。` : "已应用并写入输出文件。", warningCount ? "warning" : "success");
    scheduleMutationRefresh();
  } catch (error) {
    if (state.drawer.fileId === id) {
      state.drawer.busy = null;
      state.drawer.actionError = errorMessage(error, "应用失败");
      renderDrawer();
    }
    toast(`应用失败：${errorMessage(error)}`, "error");
  }
}

async function ignoreCurrentFile() {
  const d = state.drawer;
  const id = d.fileId;
  if (id === null || d.busy || d.searching) return;
  const status = asText(d.detail?.file?.status);
  if (status === "ignored") return;
  d.busy = "ignore";
  d.actionError = null;
  renderDrawer();
  try {
    const data = await api(`/api/files/${encodeURIComponent(id)}/ignore`, { method: "POST", body: {}, timeoutMs: 20000 });
    if (state.drawer.fileId === id) {
      const cur = state.drawer;
      cur.detail = data;
      cur.busy = null;
      cur.actionError = null;
      cur.applyResult = null;
      renderDrawer();
    }
    toast("已忽略此文件。可在抽屉中重置匹配以恢复。", "success");
    scheduleMutationRefresh();
  } catch (error) {
    if (state.drawer.fileId === id) {
      state.drawer.busy = null;
      state.drawer.actionError = errorMessage(error, "忽略失败");
      renderDrawer();
    }
    toast(`忽略失败：${errorMessage(error)}`, "error");
  }
}

function openResetConfirm() {
  const d = state.drawer;
  if (d.fileId === null || d.busy || d.searching || !d.detail) return;
  const status = asText(d.detail?.file?.status);
  const candidates = asArray(d.detail?.candidates);
  if (status === "unmatched" && !d.detail.work && candidates.length === 0) return;
  const filename = asText(d.detail?.file?.filename) || `文件 #${d.fileId}`;
  openModal({
    type: "confirm",
    kind: "reset-file",
    fileId: d.fileId,
    title: "重置此文件的匹配？",
    message: `将清空「${filename}」的候选列表与已选作品，状态回到「待匹配」。\n\n已经写入的 NFO、封面和剧照不会被删除，直到你重新应用。`,
    confirmLabel: "重置匹配",
    tone: "danger",
    busy: false,
    error: null,
  });
}

function openBulkResetConfirm() {
  if (state.batchResetSubmitting) return;
  const files = selectedLibraryFiles();
  const ids = files
    .map((file) => Number(file.id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) {
    toast("请先勾选要重置的文件。", "info");
    return;
  }
  openModal({
    type: "confirm",
    kind: "reset-files",
    fileIds: ids,
    title: `批量重置 ${ids.length} 个文件的匹配？`,
    message:
      `将清空所选 ${ids.length} 个文件的候选列表和已选作品，状态回到「待匹配」。\n\n` +
      "已经写入的 NFO、封面和剧照不会被删除，直到你重新应用。\n\n此操作不可撤销。",
    confirmLabel: "重置匹配",
    tone: "danger",
    busy: false,
    error: null,
  });
}

function openArchiveFileConfirm() {
  const d = state.drawer;
  if (d.fileId === null || d.busy || d.searching) return;
  const status = asText(d.detail?.file?.status);
  if (!["unmatched", "noresult"].includes(status)) {
    toast("仅待匹配或无结果的文件可以移入旧档。", "info");
    return;
  }
  const filename = asText(d.detail?.file?.filename) || `文件 #${d.fileId}`;
  openModal({
    type: "confirm",
    kind: "archive-file",
    fileId: d.fileId,
    title: "将此影片移入旧档？",
    message: `将把「${filename}」移动到所在媒体目录下的「旧档」文件夹。\n\n文件夹会自动创建；不会删除文件，也不会改变匹配状态。`,
    confirmLabel: "移入旧档",
    busy: false,
    error: null,
  });
}

function openBulkArchiveConfirm() {
  if (state.bulkArchiveSubmitting) return;
  const files = selectedLibraryFiles().filter((file) => ["unmatched", "noresult"].includes(asText(file.status)));
  const ids = files.map((file) => Number(file.id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) {
    toast("请先勾选待匹配或无结果的文件。", "info");
    return;
  }
  openModal({
    type: "confirm",
    kind: "archive-files",
    fileIds: ids,
    title: `将 ${ids.length} 个待匹配/无结果影片移入旧档？`,
    message:
      `将把所选 ${ids.length} 个文件分别移动到所在媒体目录下的「旧档」文件夹，重名文件会自动追加序号。\n\n` +
      "不会删除文件，也不会改变匹配状态。",
    confirmLabel: "移入旧档",
    busy: false,
    error: null,
  });
}

async function resetCurrentFile(fileId) {
  const id = Number(fileId);
  const d = state.drawer;
  if (d.fileId !== id || d.busy) return;
  d.busy = "reset";
  d.actionError = null;
  d.selectingIndex = null;
  closeModal(true);
  renderDrawer();
  try {
    const data = await api(`/api/files/${encodeURIComponent(id)}/reset`, { method: "POST", body: {}, timeoutMs: 20000 });
    if (state.drawer.fileId === id) {
      const cur = state.drawer;
      cur.detail = data;
      cur.busy = null;
      cur.applyResult = null;
      cur.actionError = null;
      cur.nfoExpanded = false;
      cur.importError = null;
      cur.importUrl = "";
      cur.query = "";
      renderDrawer();
    }
    toast("匹配已重置，文件回到「待匹配」。", "success");
    scheduleMutationRefresh();
  } catch (error) {
    if (state.drawer.fileId === id) {
      state.drawer.busy = null;
      state.drawer.actionError = errorMessage(error, "重置失败");
      renderDrawer();
    }
    toast(`重置失败：${errorMessage(error)}`, "error");
  }
}

async function importManualUrl() {
  const d = state.drawer;
  const id = d.fileId;
  if (id === null || d.busy || d.searching) return;
  const status = asText(d.detail?.file?.status);
  if (!isImportableStatus(status)) return;
  const url = asText(d.importUrl).trim();
  let invalidMessage = "";
  if (!url) invalidMessage = "请输入作品详情页链接。";
  else {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") invalidMessage = "仅支持 http 或 https 链接。";
    } catch {
      invalidMessage = "链接格式无效，请粘贴完整的 http(s) 地址。";
    }
  }
  if (invalidMessage) {
    d.importError = invalidMessage;
    renderDrawer();
    const input = $("drawer-import-input");
    if (input) input.focus();
    return;
  }
  d.importError = null;
  d.actionError = null;
  d.busy = "import";
  renderDrawer();
  try {
    const data = await api("/api/import/url", { method: "POST", body: { url, fileId: id }, timeoutMs: 60000, timeoutMessage: "解析链接超时，请稍后重试。" });
    if (state.drawer.fileId === id) {
      let fresh = null;
      try {
        fresh = await api(`/api/files/${encodeURIComponent(id)}`, { timeoutMs: 15000 });
      } catch {
        fresh = null;
      }
      if (state.drawer.fileId === id) {
        const cur = state.drawer;
        if (fresh) cur.detail = fresh;
        else if (cur.detail && data?.candidate) {
          const existing = asArray(cur.detail.candidates).filter((c) => !workIsSelected(c, data.candidate));
          cur.detail = { ...cur.detail, candidates: [data.candidate, ...existing], work: cur.detail.work || null };
          if (cur.detail.file) cur.detail.file = { ...cur.detail.file, status: "candidates", candidateCount: existing.length + 1 };
        }
        cur.busy = null;
        cur.actionError = null;
        cur.importError = null;
        cur.importUrl = "";
        renderDrawer();
      }
    }
    toast(`已加入候选：${asText(data?.candidate?.title) || "手动导入的作品"}。请核对后选用。`, "success");
    scheduleMutationRefresh();
  } catch (error) {
    if (state.drawer.fileId === id) {
      state.drawer.busy = null;
      state.drawer.importError = errorMessage(error, "解析链接失败");
      renderDrawer();
      const input = $("drawer-import-input");
      if (input) {
        input.focus();
        input.select?.();
      }
    }
    toast(`解析链接失败：${errorMessage(error)}`, "error");
  }
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 降级到 execCommand
    }
  }
  const area = el("textarea", { style: { position: "fixed", top: "-1000px", left: "-1000px", opacity: "0" } });
  area.value = text;
  document.body.appendChild(area);
  area.focus();
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

async function copyNfo() {
  const text = typeof state.drawer.detail?.nfoPreview === "string" ? state.drawer.detail.nfoPreview : "";
  if (!text) {
    toast("当前没有可复制的 NFO 内容。", "info");
    return;
  }
  const ok = await copyText(text);
  toast(ok ? "NFO 内容已复制到剪贴板。" : "复制失败，请手动选择 NFO 文本复制。", ok ? "success" : "warning");
}

/* --------------------------------------------------------------------------
   作品库
   -------------------------------------------------------------------------- */

function currentWorksKey() {
  return `${state.works.q.trim()}|${state.works.page}|${state.works.limit || WORKS_LIMIT}`;
}

function enterWorks() {
  const key = currentWorksKey();
  const fresh = state.works.loaded && state.works.key === key && !state.works.error;
  renderWorksView();
  loadWorks({ showSkeleton: !fresh });
}

function renderWorksCount() {
  const slot = $("works-count");
  if (!slot) return;
  if (!state.works.loaded) {
    slot.textContent = state.works.loading ? "正在读取作品…" : "";
    return;
  }
  slot.replaceChildren("共 ", el("strong", { text: fmtInt(state.works.total) }), " 部作品");
}

async function loadWorks({ showSkeleton = true } = {}) {
  const targetKey = currentWorksKey();
  const reqId = ++state.worksReqSeq;
  try { state.worksAbort?.abort(); } catch {}
  const controller = new AbortController();
  state.worksAbort = controller;
  state.works.loading = true;
  state.works.error = null;
  state.works.showSkeleton = showSkeleton;
  if (state.view === "works") {
    renderWorksCount();
    renderWorksList();
  }
  const params = new URLSearchParams();
  const q = state.works.q.trim();
  const limit = Math.max(1, Number(state.works.limit) || WORKS_LIMIT);
  if (q) params.set("q", q);
  params.set("limit", String(limit));
  params.set("offset", String((Math.max(1, state.works.page) - 1) * limit));
  try {
    const data = await api(`/api/works?${params.toString()}`, { timeoutMs: 15000, signal: controller.signal });
    if (reqId !== state.worksReqSeq) return;
    const total = num(data?.total, 0);
    const offset = (Math.max(1, state.works.page) - 1) * limit;
    if (total > 0 && offset >= total) {
      state.works.page = Math.max(1, Math.ceil(total / limit));
      state.works.loading = false;
      loadWorks({ showSkeleton: true });
      return;
    }
    state.works.items = asArray(data?.works);
    state.works.total = total;
    state.works.loaded = true;
    state.works.error = null;
    state.works.key = targetKey;
    state.works.loading = false;
  } catch (error) {
    if (reqId !== state.worksReqSeq) return;
    if (error?.isAbort) return;
    state.works.loading = false;
    state.works.error = errorMessage(error, "加载作品库失败");
  } finally {
    if (state.worksAbort === controller) state.worksAbort = null;
  }
  if (state.view === "works") {
    renderWorksCount();
    renderWorksList();
  }
}

function buildWorkCard(workRaw) {
  const work = asObject(workRaw);
  const files = asArray(work.files).map((f) => asObject(f)).filter((f) => Number.isInteger(Number(f.id)) && Number(f.id) > 0);
  const firstFileId = files.length ? Number(files[0].id) : null;
  const title = asText(work.title) || "未命名作品";
  const original = asText(work.originalTitle);
  const code = asText(work.code);
  const card = el("article", { class: "work-card", dataset: firstFileId !== null ? { action: "open-work-file", fileId: String(firstFileId) } : {} });

  const posterWrap = el("div", { class: "work-poster-wrap" });
  posterWrap.appendChild(createPoster({ localPosterUrl: work.localPosterUrl, remoteUrl: work.coverUrl || work.fanartUrl || "", title, code }));
  const overlay = el("div", { class: "work-poster-overlay" });
  if (code) overlay.appendChild(el("span", { class: "work-code-overlay", text: code, title: code }));
  else overlay.appendChild(el("span"));
  const fileCount = files.length || num(work.fileCount, 0);
  overlay.appendChild(el("span", { class: "work-file-overlay" }, svgIcon("file-text"), `${fmtInt(fileCount)} 个文件`));
  posterWrap.appendChild(overlay);
  card.appendChild(posterWrap);

  const body = el("div", { class: "work-body" });
  body.appendChild(el("h3", { class: "work-title", text: title, title }));
  if (original && original !== title) body.appendChild(el("div", { class: "work-original", text: original, title: original }));

  const meta = el("div", { class: "work-meta" });
  if (asText(work.releaseDate)) meta.appendChild(el("span", { class: "work-meta-item" }, svgIcon("calendar"), el("span", { text: asText(work.releaseDate) })));
  if (asText(work.studio)) meta.appendChild(el("span", { class: "work-meta-item", title: asText(work.studio) }, svgIcon("studio"), el("span", { text: asText(work.studio) })));
    if (isFiniteNumber(work.runtime) && Number(work.runtime) > 0) meta.appendChild(el("span", { class: "work-meta-item" }, svgIcon("clock"), el("span", { text: formatRuntimeLabel(work.runtime) })));
  if (meta.childNodes.length) body.appendChild(meta);

  const actors = getActorNames(work.actors);
  const tags = asArray(work.tags).map((tag) => asText(tag).trim()).filter(Boolean);
  const chips = el("div", { class: "work-chips" });
  if (actors.length) {
    for (const name of actors.slice(0, 3)) chips.appendChild(el("span", { class: "chip", text: name }));
    if (actors.length > 3) chips.appendChild(el("span", { class: "chip", text: `+${actors.length - 3}` }));
  } else if (tags.length) {
    for (const tag of tags.slice(0, 2)) chips.appendChild(el("span", { class: "chip is-tag", text: tag }));
  }
  if (chips.childNodes.length) body.appendChild(chips);
  body.appendChild(el("div", { class: "work-spacer" }));

  const sourceName = asText(work.sourceName) || (asText(work.source) ? providerName(work.source) : "");
  const foot = el("div", { class: "work-foot" });
  foot.appendChild(el("span", { class: "work-source-name", text: sourceName ? `来源 · ${sourceName}` : "已归档作品", title: sourceName }));
  foot.appendChild(makeButton({ label: "查看文件", action: "open-work-file", icon: "arrow-right", variant: "ghost", size: "sm", dataset: { fileId: firstFileId !== null ? String(firstFileId) : "" }, disabled: firstFileId === null, title: firstFileId === null ? "该作品暂无关联文件" : "打开对应文件详情", extraClass: "work-open-btn" }));
  body.appendChild(foot);
  card.appendChild(body);
  return card;
}

function buildWorksSkeleton() {
  const grid = el("div", { class: "works-skeleton", "aria-label": "正在加载作品" });
  for (let i = 0; i < 8; i += 1) {
    grid.appendChild(
      el(
        "div",
        { class: "work-skel" },
        el("div", { class: "skeleton skeleton-poster" }),
        el("div", { class: "work-skel-body" }, el("div", { class: "skeleton skeleton-line", style: { width: "78%", height: "14px" } }), el("div", { class: "skeleton skeleton-line" }), el("div", { class: "skeleton skeleton-line" })),
      ),
    );
  }
  return grid;
}

function renderWorksList() {
  const slot = $("works-list-region");
  if (!slot) return;
  const key = currentWorksKey();
  const keyMatches = state.works.key === key;
  const items = keyMatches ? asArray(state.works.items) : [];
  if (state.works.loading && (state.works.showSkeleton || !keyMatches || items.length === 0)) {
    slot.replaceChildren(buildWorksSkeleton());
    return;
  }
  if (state.works.error && !items.length) {
    slot.replaceChildren(
      el(
        "section",
        { class: "panel" },
        buildStateBlock({
          icon: "alert-circle",
          tone: "error",
          title: "作品库加载失败",
          desc: state.works.error,
          actions: [{ label: "重新加载", action: "retry-works", icon: "refresh", variant: "primary" }],
        }),
      ),
    );
    return;
  }
  if (!items.length) {
    const withQuery = Boolean(state.works.q.trim());
    slot.replaceChildren(
      el(
        "section",
        { class: "panel" },
        buildStateBlock({
          icon: withQuery ? "search" : "film",
          title: withQuery ? "没有找到匹配的作品" : "作品库还是空的",
          desc: withQuery ? `没有标题、编号、演员或厂牌匹配“${state.works.q.trim()}”。可以换一个关键词，或清除搜索查看全部作品。` : "在文件库中选用候选并应用后，作品会归档到这里，方便回看元数据与对应文件。",
          actions: withQuery
            ? [{ label: "清除搜索", action: "clear-works-search", icon: "rotate-ccw", variant: "primary" }]
            : [{ label: "前往文件库", action: "go-library", icon: "file-text", variant: "primary" }],
        }),
      ),
    );
    return;
  }
  const frag = document.createDocumentFragment();
  if (state.works.error) frag.appendChild(buildInlineAlert({ tone: "warning", icon: "alert-triangle", text: `作品库刷新失败，当前显示的是上次结果：${state.works.error}` }));
  const grid = el("div", { class: "works-grid" });
  for (const work of items) grid.appendChild(buildWorkCard(work));
  frag.appendChild(grid);
  const pager = buildPagination({ total: state.works.total, limit: state.works.limit || WORKS_LIMIT, page: state.works.page, action: "page-works", unit: "部作品" });
  pager.classList.add("panel-pager");
  frag.appendChild(pager);
  slot.replaceChildren(frag);
}

function renderWorksView() {
  const view = $("view");
  if (!view) return;
  const root = el("div", { class: "view-enter works-view" });
  root.appendChild(buildPageLead("这里汇集已经选用并归档的作品。点击卡片可打开对应文件的详情，核对 NFO 与已写入的输出。", []));

  const input = el("input", { id: "works-search-input", type: "search", placeholder: "搜索作品标题、编号、演员或厂牌…", value: state.works.q, autocomplete: "off", spellcheck: "false", "aria-label": "搜索作品" });
  const clearBtn = el("button", { id: "works-search-clear", class: "search-clear", type: "button", dataset: { action: "clear-works-search" }, "aria-label": "清除作品搜索", title: "清除搜索", hidden: !state.works.q }, svgIcon("x"));
  const pageSizeSelect = el("select", {
    id: "works-page-size",
    class: "works-page-size",
    "aria-label": "作品库每页数量",
    title: "每页显示的作品数量",
  });
  for (const size of WORKS_PAGE_SIZES) {
    const option = el("option", { value: String(size), text: String(size) });
    option.selected = size === (state.works.limit || WORKS_LIMIT);
    pageSizeSelect.appendChild(option);
  }
  pageSizeSelect.addEventListener("change", () => {
    const next = Number(pageSizeSelect.value);
    if (!WORKS_PAGE_SIZES.includes(next)) return;
    state.works.limit = next;
    rememberPageSize("works", next);
    state.works.page = 1;
    loadWorks({ showSkeleton: true });
  });
  const pageSizeWrap = el(
    "label",
    { class: "works-page-size-wrap", for: "works-page-size" },
    el("span", { text: "每页" }),
    pageSizeSelect,
    el("span", { text: "部" }),
  );
  const toolbar = el(
    "section",
    { class: "panel works-toolbar" },
    el("div", { class: "search-field" }, svgIcon("search"), input, clearBtn),
    el("span", { class: "works-count", id: "works-count" }),
    pageSizeWrap,
    makeButton({
      label: state.coverRetrySubmitting ? "正在启动…" : "补全缺失封面",
      action: "retry-missing-covers",
      icon: state.coverRetrySubmitting ? "" : "image",
      variant: "soft",
      size: "sm",
      disabled: state.coverRetrySubmitting,
      title: "对已应用影片中缺失封面/本地海报的记录再次搜索补全",
    }),
    makeButton({
      label: state.nfoSyncSubmitting ? "正在启动…" : "同步中文标签到 NFO",
      action: "sync-nfo-tags",
      icon: state.nfoSyncSubmitting ? "" : "refresh",
      variant: "soft",
      size: "sm",
      disabled: state.nfoSyncSubmitting,
      title: "把已应用影片 NFO 中的 <genre> 标签重写为当前中文译文，供其它影视软件导入",
    }),
    makeButton({
      label: state.seriesNormalizeSubmitting ? "正在读取…" : "统一系列命名",
      action: "normalize-series-titles",
      icon: state.seriesNormalizeSubmitting ? "" : "layers",
      variant: "soft",
      size: "sm",
      disabled: state.seriesNormalizeSubmitting,
      title: "把同一系列作品的标题统一成「系列名 卷号」（阿拉伯数字），消除不同来源的写法差异",
    }),
    makeButton({
      label: state.actorImageSubmitting ? "正在启动…" : "刮削演员海报",
      action: "scrape-actor-images",
      icon: state.actorImageSubmitting ? "" : "users",
      variant: "soft",
      size: "sm",
      disabled: state.actorImageSubmitting,
      title: "从 GVDB 演员卡刮削演员头像（按演员名），用于作品演员与 NFO 的 <actor><thumb>",
    }),
    makeButton({
      label: state.actorArtworkSubmitting ? "正在启动…" : "写入 .actors 头像",
      action: "export-actor-artwork",
      icon: state.actorArtworkSubmitting ? "" : "image",
      variant: "soft",
      size: "sm",
      disabled: state.actorArtworkSubmitting,
      title: "把已刮到的演员头像下载到每个影片目录的 .actors/<演员名>.jpg（Emby 4.8+ 读取的本地演员头像）",
    }),
    makeButton({ label: "刷新", action: "refresh-works", icon: "refresh", variant: "ghost", size: "sm" }),
  );
  root.appendChild(toolbar);
  root.appendChild(el("div", { id: "works-list-region" }));
  view.replaceChildren(root);

  input.addEventListener("input", () => {
    state.works.q = input.value;
    if (clearBtn) clearBtn.hidden = !input.value;
    clearTimeout(worksSearchTimer);
    worksSearchTimer = setTimeout(() => {
      state.works.page = 1;
      loadWorks({ showSkeleton: true });
    }, 320);
  });
  renderWorksCount();
  renderWorksList();
}

function clearWorksSearch() {
  clearTimeout(worksSearchTimer);
  state.works.q = "";
  state.works.page = 1;
  const input = $("works-search-input");
  if (input) {
    input.value = "";
    input.focus();
  }
  const clearBtn = $("works-search-clear");
  if (clearBtn) clearBtn.hidden = true;
  loadWorks({ showSkeleton: true });
}

function gotoWorksPage(page) {
  const pageCount = Math.max(1, Math.ceil(state.works.total / Math.max(1, state.works.limit || WORKS_LIMIT)));
  const next = clamp(Math.trunc(Number(page) || 1), 1, pageCount);
  if (next === state.works.page) return;
  state.works.page = next;
  loadWorks({ showSkeleton: true }).then(() => {
    const region = $("works-list-region");
    if (region) region.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

async function retryMissingCovers() {
  if (state.coverRetrySubmitting) return;
  state.coverRetrySubmitting = true;
  if (state.view === "works") renderWorksView();
  try {
    const data = await api("/api/covers/retry", { method: "POST", body: {}, timeoutMs: 20000 });
    if (!data?.job) throw new Error("服务未返回任务信息。");
    registerNewJob(data.job);
    toast("已开始检查已刮削影片的缺失封面，进度见顶栏任务状态。", "success");
  } catch (error) {
    toast(`启动封面补全失败：${errorMessage(error)}`, "error");
  } finally {
    state.coverRetrySubmitting = false;
    if (state.view === "works") renderWorksView();
  }
}

async function syncNfoTags() {
  if (state.nfoSyncSubmitting) return;
  state.nfoSyncSubmitting = true;
  if (state.view === "works") renderWorksView();
  try {
    const data = await api("/api/nfo/sync-tags", { method: "POST", body: {}, timeoutMs: 20000 });
    if (!data?.job) throw new Error("服务未返回任务信息。");
    registerNewJob(data.job);
    toast("已开始同步 NFO 中文标签，进度见顶栏任务状态。", "success");
  } catch (error) {
    toast(`启动 NFO 标签同步失败：${errorMessage(error)}`, "error");
  } finally {
    state.nfoSyncSubmitting = false;
    if (state.view === "works") renderWorksView();
  }
}

async function normalizeSeriesTitles() {
  if (state.seriesNormalizeSubmitting) return;
  state.seriesNormalizeSubmitting = true;
  if (state.view === "works") renderWorksView();
  try {
    const data = await api("/api/works/normalize-series", { method: "POST", body: { dryRun: true }, timeoutMs: 30000 });
    const changed = Number(data?.changed) || 0;
    const items = asArray(data?.items);
    if (!changed) {
      toast("没有需要统一标题的系列作品。", "info");
      return;
    }
    const preview = items
      .slice(0, 12)
      .map((item) => `${asText(item.before)} → ${asText(item.after)}`)
      .join("\n");
    const more = changed > 12 ? `\n…… 其余 ${changed - 12} 部同理` : "";
    openModal({
      type: "confirm",
      kind: "normalize-series-titles",
      title: "统一系列作品命名格式",
      message: `将把 ${changed} 部系列作品的标题统一成「系列名 卷号」（阿拉伯数字），例如：\n${preview}${more}\n\n只改作品库里的标题；已写入的 NFO 不会自动重写，需要时重新应用对应文件。`,
      confirmLabel: `统一 ${changed} 部`,
      busy: false,
      error: null,
    });
  } catch (error) {
    toast(`读取待统一的系列作品失败：${errorMessage(error)}`, "error");
  } finally {
    state.seriesNormalizeSubmitting = false;
    if (state.view === "works") renderWorksView();
  }
}

async function scrapeActorImages() {
  if (state.actorImageSubmitting) return;
  state.actorImageSubmitting = true;
  if (state.view === "works") renderWorksView();
  try {
    const data = await api("/api/actors/scrape", { method: "POST", body: {}, timeoutMs: 20000 });
    if (!data?.job) throw new Error("服务未返回任务信息。");
    registerNewJob(data.job);
    toast("已开始从 GVDB 刮削演员海报，进度见顶栏任务状态。", "success");
  } catch (error) {
    toast(`启动演员海报刮削失败：${errorMessage(error)}`, "error");
  } finally {
    state.actorImageSubmitting = false;
    if (state.view === "works") renderWorksView();
  }
}

async function exportActorArtwork() {
  if (state.actorArtworkSubmitting) return;
  state.actorArtworkSubmitting = true;
  if (state.view === "works") renderWorksView();
  try {
    const data = await api("/api/actors/artwork", { method: "POST", body: {}, timeoutMs: 20000 });
    if (!data?.job) throw new Error("服务未返回任务信息。");
    registerNewJob(data.job);
    toast("已开始把演员头像写入 .actors 目录，进度见顶栏任务状态。", "success");
  } catch (error) {
    toast(`启动 .actors 头像写入失败：${errorMessage(error)}`, "error");
  } finally {
    state.actorArtworkSubmitting = false;
    if (state.view === "works") renderWorksView();
  }
}

/* --------------------------------------------------------------------------
   设置
   -------------------------------------------------------------------------- */

function normalizeSettingsPayload(data) {
  const raw = asObject(data);
  const saved = asObject(raw.settings);
  const providerMap = { ...asObject(DEFAULT_SETTINGS.providers), ...asObject(saved.providers) };
  const providerGroups = { ...asObject(DEFAULT_SETTINGS.providerGroups), ...asObject(saved.providerGroups) };
  const folderGroupPath = normalizeFolderGroupPath(saved.folderGroupPath, saved.folderGroupBy, saved.folderSeriesSubfolder);
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      ...saved,
    providers: providerMap,
    providerGroups,
    ckDownloadLoginId: typeof saved.ckDownloadLoginId === "string" ? saved.ckDownloadLoginId : "",
    ckDownloadPassword: typeof saved.ckDownloadPassword === "string" ? saved.ckDownloadPassword : "",
    localPort: isFiniteNumber(saved.localPort) ? clamp(Math.round(Number(saved.localPort)), 1024, 65535) : DEFAULT_SETTINGS.localPort,
    lanAccess: saved.lanAccess === true,
    requestDelayMs: isFiniteNumber(saved.requestDelayMs) ? Number(saved.requestDelayMs) : DEFAULT_SETTINGS.requestDelayMs,
      gvwikiSearchIntervalMs: isFiniteNumber(saved.gvwikiSearchIntervalMs) ? Number(saved.gvwikiSearchIntervalMs) : DEFAULT_SETTINGS.gvwikiSearchIntervalMs,
      minAutoScore: isFiniteNumber(saved.minAutoScore) ? Number(saved.minAutoScore) : DEFAULT_SETTINGS.minAutoScore,
      downloadPoster: saved.downloadPoster !== false,
      downloadFanart: saved.downloadFanart === true,
      translateTags: saved.translateTags !== false,
      renameEnabled: saved.renameEnabled === true,
      renameTemplate: typeof saved.renameTemplate === "string" && saved.renameTemplate.trim() ? saved.renameTemplate : DEFAULT_SETTINGS.renameTemplate,
      renameMaxLength: isFiniteNumber(saved.renameMaxLength) ? clamp(Math.round(Number(saved.renameMaxLength)), 20, 200) : DEFAULT_SETTINGS.renameMaxLength,
      stripTitlePromotions: saved.stripTitlePromotions !== false,
      moveEnabled: saved.moveEnabled === true,
      moveToDir: typeof saved.moveToDir === "string" ? saved.moveToDir : "",
      folderPerWork: saved.folderPerWork === true,
      folderTemplate: typeof saved.folderTemplate === "string" && saved.folderTemplate.trim() ? saved.folderTemplate : DEFAULT_SETTINGS.folderTemplate,
    folderGroupPath,
    folderGroupBy: folderGroupPath[0] || "none",
    folderSeriesSubfolder: folderGroupPath.slice(1).includes("series"),
    },
    providers: asArray(raw.providers),
    groups: asArray(raw.groups),
  };
}

function getSavedSettings() {
  const saved = asObject(state.settings.data?.settings);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    providers: { ...asObject(DEFAULT_SETTINGS.providers), ...asObject(saved.providers) },
    providerGroups: { ...asObject(DEFAULT_SETTINGS.providerGroups), ...asObject(saved.providerGroups) },
  };
}

function getSettingsProviders() {
  const list = asArray(state.settings.data?.providers);
  if (list.length) return list;
  return asArray(state.dashboard.data?.providers);
}

function getSettingsGroups() {
  const configured = asArray(state.settings.groups).filter((group) => asText(group?.id));
  if (configured.length) return configured;
  const groups = [];
  const seen = new Set();
  for (const provider of getSettingsProviders()) {
    const id = asText(provider?.group) || "japan";
    if (seen.has(id)) continue;
    seen.add(id);
    groups.push({ id, name: asText(provider?.groupName) || (id === "japan" ? "日本厂商" : "其他厂商") });
  }
  return groups;
}

function makeSettingsDraft(settings, providers) {
  const src = asObject(settings);
  const base = DEFAULT_SETTINGS;
  const draftProviders = {};
  for (const [id, val] of Object.entries(asObject(src.providers))) {
    draftProviders[id] = { ...asObject(val), enabled: asObject(val).enabled !== false };
  }
  for (const provider of asArray(providers)) {
    const id = asText(provider?.id);
    if (!id) continue;
    const existing = draftProviders[id];
    draftProviders[id] = existing
      ? { ...existing, enabled: existing.enabled !== false }
      : { enabled: provider.enabled !== false };
  }
  const draftGroups = {};
  for (const [id, val] of Object.entries(asObject(src.providerGroups))) {
    draftGroups[id] = { ...asObject(val), enabled: asObject(val).enabled !== false };
  }
  const score = isFiniteNumber(src.minAutoScore) ? clamp(Number(src.minAutoScore), 0, 1) : base.minAutoScore;
  const folderGroupPath = normalizeFolderGroupPath(src.folderGroupPath, src.folderGroupBy, src.folderSeriesSubfolder);
  return {
    providers: draftProviders,
    providerGroups: draftGroups,
    ckDownloadLoginId: typeof src.ckDownloadLoginId === "string" ? src.ckDownloadLoginId : "",
    ckDownloadPassword: typeof src.ckDownloadPassword === "string" ? src.ckDownloadPassword : "",
    localPort: isFiniteNumber(src.localPort) ? clamp(Math.round(Number(src.localPort)), 1024, 65535) : base.localPort,
    lanAccess: src.lanAccess === true,
    requestDelayMs: isFiniteNumber(src.requestDelayMs) ? Number(src.requestDelayMs) : base.requestDelayMs,
    gvwikiSearchIntervalMs: isFiniteNumber(src.gvwikiSearchIntervalMs) ? Number(src.gvwikiSearchIntervalMs) : base.gvwikiSearchIntervalMs,
    minAutoPercent: Math.round(score * 10000) / 100,
    downloadPoster: src.downloadPoster !== false,
    downloadFanart: src.downloadFanart === true,
    translateTags: src.translateTags !== false,
    renameEnabled: src.renameEnabled === true,
    renameTemplate: typeof src.renameTemplate === "string" && src.renameTemplate.trim() ? src.renameTemplate : base.renameTemplate,
    renameMaxLength: isFiniteNumber(src.renameMaxLength) ? clamp(Math.round(Number(src.renameMaxLength)), 20, 200) : base.renameMaxLength,
    stripTitlePromotions: src.stripTitlePromotions !== false,
    moveEnabled: src.moveEnabled === true,
    moveToDir: typeof src.moveToDir === "string" ? src.moveToDir : "",
    folderPerWork: src.folderPerWork === true,
    folderTemplate: typeof src.folderTemplate === "string" && src.folderTemplate.trim() ? src.folderTemplate : base.folderTemplate,
    folderGroupPath,
    folderGroupBy: folderGroupPath[0] || "none",
    folderSeriesSubfolder: folderGroupPath.slice(1).includes("series"),
  };
}

function makeSettingsSnapshot(draft) {
  const d = asObject(draft);
  const enabled = {};
  const providers = asObject(d.providers);
  for (const key of Object.keys(providers).sort()) enabled[key] = asObject(providers[key]).enabled !== false;
  const groups = {};
  const providerGroups = asObject(d.providerGroups);
  for (const key of Object.keys(providerGroups).sort()) groups[key] = asObject(providerGroups[key]).enabled !== false;
  const delayRaw = d.requestDelayMs;
  const gvwikiIntervalRaw = d.gvwikiSearchIntervalMs;
  const renameMaxLengthRaw = d.renameMaxLength;
  const pctRaw = d.minAutoPercent;
  return {
    providers: enabled,
    providerGroups: groups,
    ckDownloadLoginId: asText(d.ckDownloadLoginId),
    ckDownloadPassword: asText(d.ckDownloadPassword),
    localPort: Number(d.localPort),
    lanAccess: Boolean(d.lanAccess),
    delay: delayRaw === "" || delayRaw === null || delayRaw === undefined ? null : Number(delayRaw),
    gvwikiInterval: gvwikiIntervalRaw === "" || gvwikiIntervalRaw === null || gvwikiIntervalRaw === undefined ? null : Number(gvwikiIntervalRaw),
    autoPercent: pctRaw === "" || pctRaw === null || pctRaw === undefined ? null : Number(pctRaw),
    poster: Boolean(d.downloadPoster),
    fanart: Boolean(d.downloadFanart),
    translateTags: Boolean(d.translateTags),
    renameEnabled: Boolean(d.renameEnabled),
    renameTemplate: asText(d.renameTemplate).trim(),
    renameMaxLength: renameMaxLengthRaw === "" || renameMaxLengthRaw === null || renameMaxLengthRaw === undefined ? null : Number(renameMaxLengthRaw),
    stripTitlePromotions: d.stripTitlePromotions !== false,
    moveEnabled: Boolean(d.moveEnabled),
    moveToDir: asText(d.moveToDir).trim(),
    folderPerWork: Boolean(d.folderPerWork),
    folderTemplate: asText(d.folderTemplate).trim(),
    folderGroupPath: normalizeFolderGroupPath(d.folderGroupPath, d.folderGroupBy, d.folderSeriesSubfolder).join(","),
    folderGroupBy: asText(d.folderGroupBy) || "none",
    folderSeriesSubfolder: Boolean(d.folderSeriesSubfolder),
  };
}

function validateSettingsDraft(draft = state.settingsDraft) {
  const d = asObject(draft);
  const errors = { localPortError: "", delayError: "", gvwikiIntervalError: "", renameMaxLengthError: "", thresholdError: "", organizeError: "" };
  const localPortRaw = d.localPort;
  const localPort = Number(localPortRaw);
  if (
    localPortRaw === "" ||
    localPortRaw === null ||
    localPortRaw === undefined ||
    !Number.isFinite(localPort) ||
    !Number.isInteger(localPort) ||
    localPort < 1024 ||
    localPort > 65535
  ) {
    errors.localPortError = "请输入 1024–65535 之间的整数端口。";
  }
  const delayRaw = d.requestDelayMs;
  const delay = Number(delayRaw);
  if (delayRaw === "" || delayRaw === null || delayRaw === undefined || String(delayRaw).trim() === "" || !Number.isFinite(delay) || delay < 300 || delay > 5000) {
    errors.delayError = "请输入 300–5000 之间的毫秒数。";
  }
  const gvwikiIntervalRaw = d.gvwikiSearchIntervalMs;
  const gvwikiInterval = Number(gvwikiIntervalRaw);
  if (
    gvwikiIntervalRaw === "" ||
    gvwikiIntervalRaw === null ||
    gvwikiIntervalRaw === undefined ||
    String(gvwikiIntervalRaw).trim() === "" ||
    !Number.isFinite(gvwikiInterval) ||
    gvwikiInterval < 3000 ||
    gvwikiInterval > 30000
  ) {
    errors.gvwikiIntervalError = "请输入 3000–30000 之间的毫秒数。";
  }
  const renameMaxLengthRaw = d.renameMaxLength;
  const renameMaxLength = Number(renameMaxLengthRaw);
  if (
    renameMaxLengthRaw === "" ||
    renameMaxLengthRaw === null ||
    renameMaxLengthRaw === undefined ||
    String(renameMaxLengthRaw).trim() === "" ||
    !Number.isFinite(renameMaxLength) ||
    !Number.isInteger(renameMaxLength) ||
    renameMaxLength < 20 ||
    renameMaxLength > 200
  ) {
    errors.renameMaxLengthError = "请输入 20–200 之间的整数。";
  }
  const pctRaw = d.minAutoPercent;
  const pct = Number(pctRaw);
  if (pctRaw === "" || pctRaw === null || pctRaw === undefined || String(pctRaw).trim() === "" || !Number.isFinite(pct) || pct < 50 || pct > 100) {
    errors.thresholdError = "请输入 50–100 之间的百分比。";
  }
  const renameTemplate = asText(d.renameTemplate).trim();
  const folderTemplate = asText(d.folderTemplate).trim();
  const moveToDir = asText(d.moveToDir).trim();
  if (d.renameEnabled && !renameTemplate) errors.organizeError = "已启用重命名，请填写重命名模板。";
  else if (renameTemplate.length > 250) errors.organizeError = "重命名模板最多 250 个字符。";
  else if (d.folderPerWork && !folderTemplate) errors.organizeError = "已启用独立作品文件夹，请填写文件夹模板。";
  else if (folderTemplate.length > 250) errors.organizeError = "文件夹模板最多 250 个字符。";
  else if (d.moveEnabled && !moveToDir) errors.organizeError = "已启用移动文件，请填写移动目标目录。";
  else if (moveToDir.length > 1000) errors.organizeError = "移动目标目录路径过长。";
  return errors;
}

function isSettingsDirty() {
  if (!state.settingsDraft || !state.settingsBaseline) return false;
  return JSON.stringify(makeSettingsSnapshot(state.settingsDraft)) !== JSON.stringify(state.settingsBaseline);
}

function clearSettingsSaveError() {
  if (state.settingsSaveError === null && !$("settings-save-error")) return;
  state.settingsSaveError = null;
  $("settings-save-error")?.remove();
}

function markSettingsEdited() {
  clearSettingsSaveError();
  updateSettingsDirtyUI();
}

function updateSettingsDirtyUI() {
  const draft = state.settingsDraft;
  if (!draft) return;
  const errors = validateSettingsDraft(draft);
  const setFieldError = (key, message) => {
    const errEl = $(`settings-${key}-error`);
    const wrap = $(`settings-${key}-wrap`);
    const input = $(`settings-${key}-number`);
    if (errEl) {
      errEl.textContent = message || "";
      errEl.hidden = !message;
    }
    if (wrap) wrap.classList.toggle("is-invalid", Boolean(message));
    if (input) input.setAttribute("aria-invalid", message ? "true" : "false");
  };
  setFieldError("local-port", errors.localPortError);
  setFieldError("delay", errors.delayError);
  setFieldError("gvwiki-interval", errors.gvwikiIntervalError);
  setFieldError("rename-maxlength", errors.renameMaxLengthError);
  setFieldError("threshold", errors.thresholdError);
  const organizeErrEl = $("settings-organize-error");
  if (organizeErrEl) {
    organizeErrEl.textContent = errors.organizeError || "";
    organizeErrEl.hidden = !errors.organizeError;
  }
  const dirty = isSettingsDirty();
  const hasErrors = Boolean(errors.localPortError || errors.delayError || errors.gvwikiIntervalError || errors.renameMaxLengthError || errors.thresholdError || errors.organizeError);
  const label = $("settings-state-label");
  if (label) {
    label.dataset.dirty = dirty ? "true" : "false";
    label.textContent = state.settingsSaving ? "正在保存设置…" : hasErrors ? "请修正标红的设置项" : dirty ? "有未保存的更改" : "所有更改已保存";
  }
  const saveBtn = $("settings-save-btn");
  if (saveBtn) saveBtn.disabled = state.settingsSaving || !dirty || hasErrors;
  const resetBtn = $("settings-reset-btn");
  if (resetBtn) resetBtn.disabled = state.settingsSaving || !dirty;
}

function applySettingsPayload(payload, resetDraft = true) {
  state.settings.data = payload;
  state.settings.providers = payload.providers;
  state.settings.groups = payload.groups || [];
  state.settings.loaded = true;
  state.settings.loading = false;
  state.settings.error = null;
  if (resetDraft) {
    state.settingsDraft = makeSettingsDraft(payload.settings, payload.providers);
    state.settingsBaseline = makeSettingsSnapshot(state.settingsDraft);
    state.settingsSaveError = null;
  }
}

function enterSettings() {
  if (!state.settings.loaded && !state.settings.loading) {
    state.settings.loading = true;
    state.settings.error = null;
  }
  renderSettingsView();
  if (!state.settings.loaded) loadSettingsData();
}

async function loadSettingsData() {
  if (state.settingsReqInFlight) return;
  state.settingsReqInFlight = true;
  const seq = ++state.settingsReqSeq;
  state.settings.loading = true;
  state.settings.error = null;
  if (state.view === "settings") renderSettingsView();
  try {
    const data = await api("/api/settings", { timeoutMs: 15000 });
    if (seq !== state.settingsReqSeq) return;
    applySettingsPayload(normalizeSettingsPayload(data), true);
  } catch (error) {
    if (seq !== state.settingsReqSeq) return;
    state.settings.loading = false;
    state.settings.error = errorMessage(error, "加载设置失败");
    if (!state.settings.data) {
      state.settingsDraft = null;
      state.settingsBaseline = null;
    }
  } finally {
    state.settingsReqInFlight = false;
  }
  if (state.view === "settings") renderSettingsView();
}

function buildProvidersSection() {
  const providers = getSettingsProviders();
  const section = el("section", { class: "panel settings-section" });
  const title = el("h2", { class: "panel-title" }, "来源站点", el("span", { class: "count-pill", text: String(providers.length) }));
  section.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        { class: "panel-head-main" },
        el("span", { class: "panel-head-icon" }, svgIcon("signal")),
        el("div", { class: "panel-title-wrap" }, title, el("p", { class: "panel-desc", text: "点击开关启用来源；卡片保留官网跳转，悬停可查看来源说明。" })),
      ),
    ),
  );
  const body = el("div", { class: "settings-section-body" });
  if (!providers.length) {
    body.appendChild(buildInlineAlert({ tone: "info", icon: "info", text: "后端尚未返回可配置的数据来源。" }));
  } else {
    const kindLabels = { official: "厂商", distributor: "分销商", database: "资料库", other: "其他" };
    const kindOrder = ["official", "distributor", "database", "other"];
    const kindOf = (provider) => {
      const value = asText(provider?.kind).toLowerCase();
      return /^[a-z]+$/.test(value) ? value : "database";
    };
    const initialOf = (provider) => {
      const name = asText(provider?.name) || asText(provider?.id);
      const match = /[A-Za-z0-9]/.exec(name);
      return (match ? match[0] : name.slice(0, 1) || "#").toUpperCase();
    };
    const compareProviders = (a, b) => {
      const byInitial = initialOf(a).localeCompare(initialOf(b), "en", { sensitivity: "base" });
      if (byInitial) return byInitial;
      return (asText(a?.name) || asText(a?.id)).localeCompare(asText(b?.name) || asText(b?.id), "en", {
        sensitivity: "base",
        numeric: true,
      });
    };
    const groups = getSettingsGroups().map((group) => ({ ...group }));
    const knownGroups = new Set(groups.map((group) => group.id));
    for (const provider of providers) {
      const groupId = asText(provider?.group) || "japan";
      if (knownGroups.has(groupId)) continue;
      knownGroups.add(groupId);
      groups.push({ id: groupId, name: asText(provider?.groupName) || "其他厂商" });
    }
    for (const group of groups) {
      const groupId = asText(group.id);
      const groupProviders = providers.filter((provider) => (asText(provider?.group) || "japan") === groupId);
      if (!groupProviders.length) continue;
      const groupDraft = asObject(state.settingsDraft.providerGroups[groupId]);
      const groupEnabled = groupDraft.enabled !== false;
      const groupSection = el("section", {
        class: `provider-group${groupEnabled ? "" : " is-off"}`,
        dataset: { providerGroup: groupId },
      });
      const groupHead = el("div", { class: "provider-group-head" });
      const groupTitle = el("div", { class: "provider-group-title" });
      groupTitle.appendChild(el("h3", { text: `${asText(group.name) || groupId}（${groupProviders.length}）` }));
      groupTitle.appendChild(
        el("p", {
          class: "provider-group-desc",
          text: "总开关：关闭后本组来源不参与搜索，各来源独立开关保持不变。",
        }),
      );
      groupHead.appendChild(groupTitle);
      const groupToggle = el("label", {
        class: "switch provider-group-toggle",
        title: `启用${asText(group.name) || groupId}总开关`,
      });
      const groupInput = el("input", {
        type: "checkbox",
        class: "switch-input",
        checked: groupEnabled,
        "aria-label": `${asText(group.name) || groupId}总开关`,
        dataset: { providerGroupToggle: groupId },
      });
      groupInput.addEventListener("change", () => {
        const current = asObject(state.settingsDraft.providerGroups[groupId]);
        state.settingsDraft.providerGroups[groupId] = { ...current, enabled: groupInput.checked };
        groupSection.classList.toggle("is-off", !groupInput.checked);
        markSettingsEdited();
      });
      groupToggle.append(groupInput, el("span", { class: "switch-track" }, el("span", { class: "switch-thumb" })));
      groupHead.appendChild(groupToggle);
      groupSection.appendChild(groupHead);

      for (const kind of kindOrder) {
        const kindProviders = groupProviders
          .filter((provider) => kindOf(provider) === kind)
          .sort(compareProviders);
        if (!kindProviders.length) continue;
        const kindBlock = el("section", {
          class: "provider-kind-block",
          dataset: { providerKind: kind },
        });
        kindBlock.appendChild(
          el(
            "div",
            { class: "provider-kind-head" },
            el("h4", { text: `${kindLabels[kind]}（${kindProviders.length}）` }),
          ),
        );
        const list = el("div", { class: "provider-grid" });
        for (const provider of kindProviders) {
          const p = asObject(provider);
          const id = asText(p.id);
          if (!id) continue;
          const draftProvider = asObject(state.settingsDraft.providers[id]);
          const enabled = draftProvider.enabled !== false;
          const name = asText(p.name) || id;
          const row = el("article", {
            class: `provider-card${enabled ? "" : " is-off"}`,
            dataset: { providerRow: id },
            title: [asText(p.description), asText(p.mode)].filter(Boolean).join("\n"),
          });
          const top = el("div", { class: "provider-card-top" });
          const logo = asText(p.logo);
          top.appendChild(
            el(
              "span",
              { class: `provider-logo is-${kind}`, "aria-hidden": "true" },
              logo
                ? el("img", { src: logo, alt: "", loading: "lazy", decoding: "async" })
                : name.slice(0, 1).toUpperCase(),
            ),
          );
          top.appendChild(el("span", { class: "provider-name", text: name, title: name }));
          const gearAction =
            id === "ck_download"
              ? { title: "CK DOWNLOAD 登录设置", label: "打开 CK DOWNLOAD 登录设置", open: openCkLoginModal }
              : id === "gvwiki"
                ? { title: "GV WiKi 搜索间隔设置", label: "打开 GV WiKi 搜索间隔设置", open: openGvwikiSettingsModal }
                : null;
          if (gearAction) {
            const gear = el(
              "button",
              {
                class: "icon-btn provider-gear",
                type: "button",
                title: gearAction.title,
                "aria-label": gearAction.label,
              },
              svgIcon("settings"),
            );
            gear.addEventListener("click", (event) => {
              event.preventDefault();
              event.stopPropagation();
              gearAction.open();
            });
            top.appendChild(gear);
          }
          const toggle = el("label", { class: "switch provider-toggle", title: `启用 ${name}` });
          const input = el("input", { type: "checkbox", class: "switch-input", checked: enabled, "aria-label": `启用 ${name}`, dataset: { providerToggle: id } });
          input.addEventListener("change", () => {
            const current = asObject(state.settingsDraft.providers[id]);
            state.settingsDraft.providers[id] = { ...current, enabled: input.checked };
            row.classList.toggle("is-off", !input.checked);
            markSettingsEdited();
          });
          toggle.append(input, el("span", { class: "switch-track" }, el("span", { class: "switch-thumb" })));
          top.appendChild(toggle);
          row.appendChild(top);

          const meta = el("div", { class: "provider-card-meta" });
          meta.appendChild(el("span", { class: `provider-kind is-${kind}`, text: kindLabels[kind] || "来源" }));
          const href = safeHttpUrl(p.homepage);
          if (href) {
            meta.appendChild(
              el(
                "a",
                { class: "provider-site-link", href, target: "_blank", rel: "noopener noreferrer", title: `打开 ${name} 官网`, "aria-label": `打开 ${name} 官网` },
                svgIcon("external"),
                el("span", { text: "站点" }),
              ),
            );
          }
          row.appendChild(meta);
          list.appendChild(row);
        }
        kindBlock.appendChild(list);
        groupSection.appendChild(kindBlock);
      }
      body.appendChild(groupSection);
    }
  }
  section.appendChild(body);
  return section;
}

function buildRangeSetting({ key, prop, label, desc, icon, current, min, max, step, unit, inputMode = "decimal" }) {
  const row = el("div", { class: "setting-row" });
  const main = el(
    "div",
    { class: "setting-row-main" },
    el("span", { class: "setting-row-icon", "aria-hidden": "true" }, svgIcon(icon)),
    el("div", { class: "setting-text" }, el("label", { class: "setting-label", for: `settings-${key}-number`, text: label }), el("p", { class: "setting-desc", text: desc })),
  );
  const control = el("div", { class: "setting-control" });
  const rangeRow = el("div", { class: "range-control" });
  const range = el("input", { id: `settings-${key}-range`, class: "range-input", type: "range", min: String(min), max: String(max), step: String(step), value: String(current), "aria-label": `${label}滑块` });
  const wrap = el("span", { class: "unit-input-wrap", id: `settings-${key}-wrap` });
  const number = el("input", {
    id: `settings-${key}-number`,
    class: "unit-input",
    type: "number",
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(current),
    inputmode: inputMode,
    "aria-describedby": `settings-${key}-error`,
  });
  wrap.append(number, el("span", { class: "unit-label", text: unit }));
  rangeRow.append(range, wrap);
  control.append(rangeRow, el("span", { class: "field-error", id: `settings-${key}-error`, role: "alert", hidden: true }));
  row.append(main, control);

  range.addEventListener("input", () => {
    state.settingsDraft[prop] = range.value;
    number.value = range.value;
    markSettingsEdited();
  });
  number.addEventListener("input", () => {
    state.settingsDraft[prop] = number.value;
    if (number.value.trim() !== "" && Number.isFinite(Number(number.value))) {
      range.value = String(clamp(Number(number.value), min, max));
    }
    markSettingsEdited();
  });
  return row;
}

function buildMatchSection() {
  const section = el("section", { class: "panel settings-section" });
  section.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        { class: "panel-head-main" },
        el("span", { class: "panel-head-icon" }, svgIcon("sparkles")),
        el("div", { class: "panel-title-wrap" }, el("h2", { class: "panel-title", text: "匹配与请求" }), el("p", { class: "panel-desc", text: "控制请求来源站点的节奏，以及候选自动选中的置信度阈值。" })),
      ),
    ),
  );
  const body = el("div", { class: "settings-section-body" });
  const list = el("div", { class: "setting-list" });
  const draft = state.settingsDraft;
  list.appendChild(
    buildRangeSetting({
      key: "delay",
      prop: "requestDelayMs",
      label: "请求间隔",
      desc: "同一来源两次请求之间的最短间隔（300–5000 毫秒）。间隔越大，对来源站越温和，检索耗时也越长。",
      icon: "clock",
      current: draft.requestDelayMs,
      min: 300,
      max: 5000,
      step: 50,
      unit: "ms",
    }),
  );
  list.appendChild(
    buildRangeSetting({
      key: "threshold",
      prop: "minAutoPercent",
      label: "自动选中阈值",
      desc: "最高分候选达到该阈值时会被自动选用（50%–100%）。低于阈值的候选需要你手动确认。",
      icon: "check-circle",
      current: draft.minAutoPercent,
      min: 50,
      max: 100,
      step: 1,
      unit: "%",
    }),
  );
  body.appendChild(list);
  section.appendChild(body);
  return section;
}

function buildServerSection() {
  const draft = state.settingsDraft;
  const section = el("section", { class: "panel settings-section" });
  section.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        { class: "panel-head-main" },
        el("span", { class: "panel-head-icon" }, svgIcon("signal")),
        el(
          "div",
          { class: "panel-title-wrap" },
          el("h2", { class: "panel-title", text: "本地服务" }),
          el("p", { class: "panel-desc", text: "控制 Web 界面监听的端口与局域网访问。修改端口或局域网访问后需要重启 GVScraper 才会生效。" }),
        ),
      ),
    ),
  );
  const body = el("div", { class: "settings-section-body" });
  const list = el("div", { class: "setting-list" });
  const row = el("div", { class: "setting-row" });
  row.appendChild(
    el(
      "div",
      { class: "setting-row-main" },
      el("span", { class: "setting-row-icon", "aria-hidden": "true" }, svgIcon("signal")),
      el(
        "div",
        { class: "setting-text" },
        el("label", { class: "setting-label", for: "settings-local-port-number", text: "本地端口" }),
        el("p", {
          class: "setting-desc",
          text: "默认仅监听 127.0.0.1；开启局域网访问后监听 0.0.0.0。默认 8765，可用范围 1024–65535；如果端口已被占用，启动时会自动尝试下一个端口。",
        }),
      ),
    ),
  );
  const control = el("div", { class: "setting-control" });
  const wrap = el("span", { class: "unit-input-wrap", id: "settings-local-port-wrap" });
  const input = el("input", {
    id: "settings-local-port-number",
    class: "unit-input",
    type: "number",
    min: "1024",
    max: "65535",
    step: "1",
    value: String(draft.localPort),
    inputmode: "numeric",
    "aria-describedby": "settings-local-port-error",
  });
  input.addEventListener("input", () => {
    state.settingsDraft.localPort = input.value;
    markSettingsEdited();
  });
  wrap.append(input, el("span", { class: "unit-label", text: "端口" }));
  control.append(wrap, el("span", { class: "field-error", id: "settings-local-port-error", role: "alert", hidden: true }));
  row.appendChild(control);
  list.appendChild(row);
  list.appendChild(
    buildSwitchSettingRow({
      icon: "signal",
      label: "允许局域网访问",
      desc: "开启后监听 0.0.0.0，同一局域网内的设备可通过 http://本机IP:端口 访问本页面。写操作仍会校验同源与 Host。保存后需重启 GVScraper 生效。",
      checked: Boolean(draft.lanAccess),
      settingKey: "lanAccess",
    }),
  );
  const lanAddresses = Array.isArray(state.health?.data?.lanAddresses) ? state.health.data.lanAddresses : [];
  if (draft.lanAccess && lanAddresses.length) {
    const port = Number(draft.localPort) || DEFAULT_SETTINGS.localPort;
    list.appendChild(
      el(
        "div",
        { class: "setting-row" },
        el(
          "div",
          { class: "setting-row-main" },
          el("span", { class: "setting-row-icon", "aria-hidden": "true" }, svgIcon("link")),
          el(
            "div",
            { class: "setting-text" },
            el("div", { class: "setting-label", text: "局域网访问地址" }),
            el("p", {
              class: "setting-desc",
              text: lanAddresses.map((ip) => `http://${ip}:${port}`).join("  "),
            }),
          ),
        ),
      ),
    );
  }
  body.appendChild(list);
  section.appendChild(body);
  return section;
}

function buildSwitchSettingRow({ icon, tone = "", label, desc, checked, settingKey }) {
  const row = el("div", { class: "setting-row" });
  row.appendChild(
    el(
      "div",
      { class: "setting-row-main" },
      el("span", { class: `setting-row-icon${tone ? ` is-${tone}` : ""}`, "aria-hidden": "true" }, svgIcon(icon)),
      el("div", { class: "setting-text" }, el("div", { class: "setting-label", text: label }), el("p", { class: "setting-desc", text: desc })),
    ),
  );
  const control = el("div", { class: "setting-control" });
  const toggle = el("label", { class: "switch", title: label });
  const input = el("input", { type: "checkbox", class: "switch-input", checked, "aria-label": label, dataset: { settingToggle: settingKey } });
  input.addEventListener("change", () => {
    state.settingsDraft[settingKey] = input.checked;
    markSettingsEdited();
  });
  toggle.append(input, el("span", { class: "switch-track" }, el("span", { class: "switch-thumb" })));
  control.appendChild(toggle);
  row.appendChild(control);
  return row;
}

function buildOutputSection() {
  const draft = state.settingsDraft;
  const section = el("section", { class: "panel settings-section" });
  section.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        { class: "panel-head-main" },
        el("span", { class: "panel-head-icon" }, svgIcon("save")),
        el("div", { class: "panel-title-wrap" }, el("h2", { class: "panel-title", text: "默认下载选项" }), el("p", { class: "panel-desc", text: "单文件应用与批量应用都会默认使用以下选项；可在应用前于设置中调整。" })),
      ),
    ),
  );
  const body = el("div", { class: "settings-section-body" });
  const list = el("div", { class: "setting-list" });
  list.appendChild(
    buildSwitchSettingRow({
      icon: "image",
      label: "下载并写入封面",
      desc: "应用时下载主封面，保存为本地 poster，并在界面与导出 NFO 中引用。关闭后不会为此文件写入封面。",
      checked: Boolean(draft.downloadPoster),
      settingKey: "downloadPoster",
    }),
  );
  list.appendChild(
    buildSwitchSettingRow({
      icon: "images",
      tone: "green",
      label: "下载并写入剧照",
      desc: "应用时额外下载横图或剧照并保存到视频旁。会增加来源站请求与写入时间；只有在候选提供剧照时才会写入。",
      checked: Boolean(draft.downloadFanart),
      settingKey: "downloadFanart",
    }),
  );
  const nfoRow = el(
    "div",
    { class: "setting-row" },
    el(
      "div",
      { class: "setting-row-main" },
      el("span", { class: "setting-row-icon", "aria-hidden": "true" }, svgIcon("file-text")),
      el("div", { class: "setting-text" }, el("div", { class: "setting-label", text: "写入 NFO 元数据" }), el("p", { class: "setting-desc", text: "应用时始终在视频旁生成同名 .nfo 文件，记录标题、演员、标签、简介与来源信息。" })),
    ),
    el("div", { class: "setting-control" }, el("span", { class: "static-option" }, svgIcon("check"), "始终启用")),
  );
  list.appendChild(nfoRow);
  body.appendChild(list);
  section.appendChild(body);
  return section;
}

function buildOrganizeSection() {
  const draft = state.settingsDraft;
  const section = el("section", { class: "panel settings-section" });
  section.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        { class: "panel-head-main" },
        el("span", { class: "panel-head-icon" }, svgIcon("folder")),
        el(
          "div",
          { class: "panel-title-wrap" },
          el("h2", { class: "panel-title", text: "文件整理与重命名" }),
          el("p", { class: "panel-desc", text: "应用刮削结果时可按模板重命名影片、移动到新目录，并为每部作品建立独立文件夹（影片、NFO、海报、剧照一起归档）。关闭时保持当前“原目录旁路写入”的行为。" }),
        ),
      ),
    ),
  );
  const body = el("div", { class: "settings-section-body" });
  const list = el("div", { class: "setting-list" });
  list.appendChild(
    buildSwitchSettingRow({
      icon: "file-text",
      label: "应用时重命名影片",
      desc: "按下方模板重命名视频文件本身，保留原扩展名；新番号优先（如 PDR19 + KPAN019 使用 KPAN019）。",
      checked: Boolean(draft.renameEnabled),
      settingKey: "renameEnabled",
    }),
  );
  list.appendChild(
    buildSwitchSettingRow({
      icon: "folder",
      tone: "green",
      label: "应用后移动影片到目标目录",
      desc: "刮削成功后把影片与 NFO/封面/剧照一起移动到下方目标目录；未配置目录时无法启用。",
      checked: Boolean(draft.moveEnabled),
      settingKey: "moveEnabled",
    }),
  );
  list.appendChild(
    buildSwitchSettingRow({
      icon: "layers",
      label: "为每部作品建立独立文件夹",
      desc: "在目标目录（未启用移动时为影片当前目录）下按模板建立作品文件夹，影片、NFO、海报、剧照全部放入其中。",
      checked: Boolean(draft.folderPerWork),
      settingKey: "folderPerWork",
    }),
  );

  const addInputRow = ({ id, prop, label, desc, icon, placeholder, value, browse = false }) => {
    const row = el("div", { class: "setting-row organize-input-row" });
    row.appendChild(
      el(
        "div",
        { class: "setting-row-main" },
        el("span", { class: "setting-row-icon", "aria-hidden": "true" }, svgIcon(icon)),
        el("div", { class: "setting-text" }, el("label", { class: "setting-label", for: id, text: label }), el("p", { class: "setting-desc", text: desc })),
      ),
    );
    const control = el("div", { class: "setting-control organize-input-control" });
    const input = el("input", {
      id,
      class: "organize-input",
      type: "text",
      value: asText(value),
      placeholder,
      autocomplete: "off",
      spellcheck: "false",
      "aria-describedby": "settings-organize-error",
    });
    input.addEventListener("input", () => {
      state.settingsDraft[prop] = input.value;
      markSettingsEdited();
    });
    if (browse) {
      const pathRow = el("div", { class: "organize-input-actions" });
      pathRow.appendChild(input);
      const browseBtn = el("button", {
        class: "btn btn-soft btn-sm path-pick-btn",
        type: "button",
        title: "打开目录选择窗口",
        disabled: Boolean(state.pickingMoveDir),
      });
      if (state.pickingMoveDir) {
        browseBtn.append(el("span", { class: "spinner spinner-sm" }), document.createTextNode("正在读取目录…"));
      } else {
        browseBtn.append(svgIcon("folder"), document.createTextNode("选择目录…"));
      }
      browseBtn.addEventListener("click", () => chooseMoveDirWithSystem());
      pathRow.appendChild(browseBtn);
      control.appendChild(pathRow);
    } else {
      control.appendChild(input);
    }
    row.appendChild(control);
    return row;
  };

  list.appendChild(
    addInputRow({
      id: "settings-rename-template",
      prop: "renameTemplate",
      label: "重命名模板",
      icon: "clapper",
      desc: "可自由组合普通文字、括号、连字符与 {变量}；例：[KO-精选] {newcode} - {title}{partSuffix}。模板未含分部变量时会自动追加「- 第N部」。",
      placeholder: "{newcode} - {title}{partSuffix}",
      value: draft.renameTemplate,
    }),
  );
  list.appendChild(
    buildRangeSetting({
      key: "rename-maxlength",
      prop: "renameMaxLength",
      label: "重命名最大字符数",
      desc: "重命名后的文件名（不含扩展名）最多保留的字符数，范围 20–200，默认 150。超出部分会自动截断，扩展名始终保留。",
      icon: "file-text",
      current: draft.renameMaxLength,
      min: 20,
      max: 200,
      step: 1,
      unit: "字",
    }),
  );
  list.appendChild(
    buildSwitchSettingRow({
      icon: "clapper",
      label: "重命名/文件夹标题去除宣传与画质标签",
      desc: "启用后，标题中的【カピバラワークス：Full HD】【配信限定】【高画質】等宣传/画质标签不会进入 {title}；原始作品元数据和 NFO 标题保持不变，仍可用 {originalTitle} 取原文。",
      checked: draft.stripTitlePromotions !== false,
      settingKey: "stripTitlePromotions",
    }),
  );
  list.appendChild(
    addInputRow({
      id: "settings-folder-template",
      prop: "folderTemplate",
      label: "作品文件夹模板",
      icon: "folder",
      desc: "每部作品独立文件夹的名称；例：{code} {title} 或 [{studio}] {newcode}。上下部默认放同一作品文件夹；若想每部单独成夹可加 {partLabel}。",
      placeholder: "{code} {title}",
      value: draft.folderTemplate,
    }),
  );
﻿  {
    const levelSamples = Object.fromEntries(FOLDER_GROUP_LEVEL_OPTIONS.map((option) => [option.value, option.sample]));
    const levels = normalizeFolderGroupPath(draft.folderGroupPath, draft.folderGroupBy, draft.folderSeriesSubfolder);
    const selects = [];
    const preview = el("p", { class: "setting-desc folder-level-preview", id: "settings-folder-level-preview" });
    const updatePreview = () => {
      const picked = selects.map((node) => node.value).filter(Boolean);
      if (!picked.length) {
        preview.textContent = "当前不分组：影片直接放在目标目录下。";
        return;
      }
      const parts = picked.map((level) => levelSamples[level] || level);
      if (draft.folderPerWork) parts.push("作品文件夹");
      const sep = String.fromCharCode(92);
      preview.textContent = `示例：${parts.join(` ${sep} `)} ${sep} 影片.mp4`;
    };
    const row = el("div", { class: "setting-row organize-input-row folder-level-row" });
    row.appendChild(
      el(
        "div",
        { class: "setting-row-main" },
        el("span", { class: "setting-row-icon", "aria-hidden": "true" }, svgIcon("layers")),
        el(
          "div",
          { class: "setting-text" },
          el("label", { class: "setting-label", for: "settings-folder-level-1", text: "文件夹分类层级（可多选，按层次生成目录）" }),
          el("p", {
            class: "setting-desc",
            text: "选择按哪几类逐层建立文件夹：第 1 层在最上，第 2、3 层逐级往里。厂商取 studio，厂牌取 label（缺失回退制作商），作品系列取 series（缺失时从标题卷号前缀推断），番号系列取新番号前缀（KPAN019 → KPAN）。例如「厂牌 → 作品系列」得到 D:\\GV\\DEEP\\猥褻カメラ\\影片.mp4；「厂商 → 厂牌 → 系列」得到 D:\\GV\\KO VIDEO\\DEEP\\猥褻カメラ\\影片.mp4。即使未启用「为每部作品建立独立文件夹」也会建这些目录；启用时它们位于作品文件夹之上。同一厂商/系列的不同写法（大小写、空格、顺序、别名）会合并进同一个目录。",
          }),
          preview,
        ),
      ),
    );
    const control = el("div", { class: "setting-control organize-input-control folder-level-control" });
    for (let index = 0; index < 3; index += 1) {
      const select = el("select", {
        id: `settings-folder-level-${index + 1}`,
        class: "organize-input organize-select",
        "aria-label": `第 ${index + 1} 层分类`,
      });
      select.appendChild(el("option", { value: "", text: index === 0 ? "不分组" : "（不选）" }));
      for (const option of FOLDER_GROUP_LEVEL_OPTIONS) {
        const node = el("option", { value: option.value, text: option.label });
        node.selected = option.value === (levels[index] || "");
        select.appendChild(node);
      }
      if (!levels[index]) select.value = "";
      select.addEventListener("change", () => {
        const next = [];
        for (const node of selects) {
          if (!node.value || next.includes(node.value)) continue;
          next.push(node.value);
        }
        for (let i = 0; i < selects.length; i += 1) selects[i].value = next[i] || "";
        const picked = next.slice(0, 3);
        state.settingsDraft.folderGroupPath = picked;
        state.settingsDraft.folderGroupBy = picked[0] || "none";
        state.settingsDraft.folderSeriesSubfolder = picked.slice(1).includes("series");
        updatePreview();
        markSettingsEdited();
      });
      selects.push(select);
      control.appendChild(select);
    }
    updatePreview();
    row.appendChild(control);
    list.appendChild(row);
  }
  list.appendChild(
    addInputRow({
      id: "settings-move-dir",
      prop: "moveToDir",
      label: "移动目标目录",
      icon: "database",
      desc: "启用移动后使用的目标根目录。目录不存在时会在应用时自动创建，并加入媒体目录索引。",
      placeholder: "D:\\GV Organized",
      value: draft.moveToDir,
      browse: true,
    }),
  );
  body.appendChild(list);
  body.appendChild(
    el("p", {
      class: "field-hint organize-token-help",
      text: "可用变量：{code} / {codes}（统一展示同一作品的全部同系列番号，如 KPP-1132 + CAPY-1132、KPAN019 + PDR19；重命名和文件夹命名共用）、{newcode}（只取现行新番号）、{sourcecode}（来源原番号）、{title}、{originalTitle}、{actors}（顿号分隔）、{actor}（首位演员）、{studio}、{label}、{series}、{date}、{year}、{runtime}、{rating}；分部变量：{part}（数字/前/后）、{partLabel}（第1部/前篇）、{partTotal}（共几部）、{partOf}（1/2）、{partSuffix}（自动“ - 第1部”，无分部时为空，建议放在模板末尾）。其他文字与标点原样保留；Windows 非法字符会被替换为空格。",
    }),
  );
  body.appendChild(el("span", { class: "field-error", id: "settings-organize-error", role: "alert", hidden: true }));
  section.appendChild(body);
  return section;
}

function buildTagLocalizationSection() {
  const draft = state.settingsDraft;
  const section = el("section", { class: "panel settings-section" });
  section.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        { class: "panel-head-main" },
        el("span", { class: "panel-head-icon" }, svgIcon("tag")),
        el(
          "div",
          { class: "panel-title-wrap" },
          el("h2", { class: "panel-title", text: "标签本地汉化" }),
          el("p", { class: "panel-desc", text: "候选、作品库与应用写入 NFO 的标签统一按内置本地词典转为简体中文；完全离线，不调用网络翻译。关闭后保留来源原文。" }),
        ),
      ),
    ),
  );
  const body = el("div", { class: "settings-section-body" });
  const list = el("div", { class: "setting-list" });
  list.appendChild(
    buildSwitchSettingRow({
      icon: "tag",
      label: "刮削后将标签汉化为简体中文",
      desc: "如「スリム・細め → 苗条・偏瘦」「中出し → 内射」「巨根」等；品牌/未知标签保留原文。词典位于 src/tag-glossary.js，可自行补充词条，修改后重启生效。",
      checked: draft.translateTags !== false,
      settingKey: "translateTags",
    }),
  );
  body.appendChild(list);
  body.appendChild(
    el("p", {
      class: "field-hint organize-token-help",
      text: "汉化在读取候选/作品和写入 NFO 时按设置实时进行，不会破坏数据库中保存的来源原文；开启或关闭后刷新界面即可切换显示。",
    }),
  );
  section.appendChild(body);
  return section;
}

function buildSettingsFooter() {
  const footer = el("div", { class: "settings-footer" });
  footer.appendChild(el("span", { class: "settings-state", id: "settings-state-label", dataset: { dirty: "false" }, text: "所有更改已保存" }));
  const actions = el(
    "div",
    { class: "settings-footer-actions" },
    el("button", { id: "settings-reset-btn", class: "btn btn-ghost", type: "button", dataset: { action: "settings-reset" } }, svgIcon("rotate-ccw"), "撤销更改"),
    el("button", { id: "settings-save-btn", class: "btn btn-primary", type: "submit" }, svgIcon("save"), "保存设置"),
  );
  footer.appendChild(actions);
  if (state.settingsSaveError) {
    footer.appendChild(el("div", { class: "inline-alert is-error settings-save-error", id: "settings-save-error", role: "alert" }, svgIcon("alert-circle"), el("div", { class: "inline-alert-content", text: `保存失败：${state.settingsSaveError}` })));
  }
  return footer;
}

function buildAboutSection() {
  const version = asText(state.health.data?.version) || asText(state.dashboard.data?.version) || "1.0.0";
  const section = el("section", { class: "panel settings-section" });
  section.appendChild(
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        { class: "panel-head-main" },
        el("span", { class: "panel-head-icon" }, svgIcon("info")),
        el(
          "div",
          { class: "panel-title-wrap" },
          el("h2", { class: "panel-title", text: "关于" }),
          el("p", { class: "panel-desc", text: "GVScraper 项目与开发者信息。" }),
        ),
      ),
    ),
  );
  const body = el("div", { class: "settings-section-body" });
  const list = el("div", { class: "about-list" });
  const addRow = (label, valueNode) => {
    list.appendChild(
      el(
        "div",
        { class: "about-row" },
        el("span", { class: "about-label", text: label }),
        el("span", { class: "about-value" }, valueNode),
      ),
    );
  };
  addRow("开发者", "Esperinck");
  addRow("版本", `v${version}`);
  addRow(
    "GitHub",
    el(
      "a",
      {
        class: "about-link",
        href: "https://github.com/Esperinck/GVScraper",
        target: "_blank",
        rel: "noopener noreferrer",
      },
      svgIcon("external"),
      "Esperinck/GVScraper",
    ),
  );
  addRow(
    "开源协议",
    el(
      "a",
      {
        class: "about-link",
        href: "https://github.com/Esperinck/GVScraper/blob/main/LICENSE",
        target: "_blank",
        rel: "noopener noreferrer",
        title: "GNU General Public License v3.0",
      },
      svgIcon("external"),
      "GPL-3.0",
    ),
  );
  body.appendChild(list);
  section.appendChild(body);
  return section;
}

function buildSettingsSkeleton() {
  return el(
    "div",
    { class: "view-enter settings-skeleton" },
    el("div", { class: "skeleton skeleton-line", style: { width: "46%", height: "14px", marginBottom: "4px" } }),
    el("div", { class: "skeleton skeleton-panel" }),
    el("div", { class: "skeleton skeleton-panel" }),
    el("div", { class: "skeleton skeleton-panel" }),
  );
}

function renderSettingsView() {
  const view = $("view");
  if (!view) return;
  if (state.settings.loading && !state.settings.data) {
    view.replaceChildren(buildSettingsSkeleton());
    return;
  }
  if (state.settings.error && !state.settings.data) {
    const root = el("div", { class: "view-enter" });
    root.appendChild(buildPageLead("配置数据来源、请求节奏与默认写入选项。更改只保存在本机，保存后立即生效。", []));
    root.appendChild(
      el(
        "section",
        { class: "panel" },
        buildStateBlock({
          icon: "alert-circle",
          tone: "error",
          title: "无法读取设置",
          desc: state.settings.error,
          actions: [{ label: "重新加载", action: "retry-settings", icon: "refresh", variant: "primary" }],
        }),
      ),
    );
    view.replaceChildren(root);
    return;
  }
  if (!state.settingsDraft) {
    state.settingsDraft = makeSettingsDraft(state.settings.data?.settings || DEFAULT_SETTINGS, getSettingsProviders());
    state.settingsBaseline = makeSettingsSnapshot(state.settingsDraft);
  }
  const root = el("div", { class: "view-enter settings-view" });
  root.appendChild(buildPageLead("配置数据来源、请求节奏与默认写入选项。更改只保存在本机；本地端口修改后需重启生效。", []));
  const form = el("form", { id: "settings-form", class: "settings-form", novalidate: true, autocomplete: "off" });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    saveSettings();
  });
  form.append(buildProvidersSection(), buildMatchSection(), buildServerSection(), buildOutputSection(), buildTagLocalizationSection(), buildOrganizeSection(), buildAboutSection(), buildSettingsFooter());
  root.appendChild(form);
  view.replaceChildren(root);
  updateSettingsDirtyUI();
}

async function saveSettings() {
  if (state.settingsSaving || !state.settingsDraft) return;
  const draft = state.settingsDraft;
  const errors = validateSettingsDraft(draft);
  updateSettingsDirtyUI();
  if (errors.localPortError || errors.delayError || errors.gvwikiIntervalError || errors.renameMaxLengthError || errors.thresholdError || errors.organizeError) {
    toast("请先修正标红的设置项。", "warning");
    const target = errors.localPortError
      ? $("settings-local-port-number")
      : errors.delayError
        ? $("settings-delay-number")
        : errors.gvwikiIntervalError
        ? $("settings-gvwiki-interval-number")
        : errors.renameMaxLengthError
          ? $("settings-rename-maxlength-number")
          : errors.thresholdError
          ? $("settings-threshold-number")
          : errors.organizeError.includes("分组")
          ? $("settings-folder-level-1") || $("settings-organize-error")
          : errors.organizeError.includes("文件夹")
            ? $("settings-folder-template") || $("settings-organize-error")
            : errors.organizeError.includes("移动")
              ? $("settings-move-dir") || $("settings-organize-error")
              : $("settings-rename-template") || $("settings-organize-error");
    target?.focus();
    return;
  }
  if (!isSettingsDirty()) {
    toast("没有需要保存的更改。", "info");
    return;
  }
  const providers = {};
  for (const [id, value] of Object.entries(asObject(draft.providers))) {
    providers[id] = { ...asObject(value), enabled: asObject(value).enabled !== false };
  }
  const providerGroups = {};
  for (const [id, value] of Object.entries(asObject(draft.providerGroups))) {
    providerGroups[id] = { ...asObject(value), enabled: asObject(value).enabled !== false };
  }
  const body = {
    providers,
    providerGroups,
    ckDownloadLoginId: asText(draft.ckDownloadLoginId).trim(),
    ckDownloadPassword: asText(draft.ckDownloadPassword),
    localPort: Math.round(Number(draft.localPort)),
    lanAccess: Boolean(draft.lanAccess),
    requestDelayMs: Number(draft.requestDelayMs),
    gvwikiSearchIntervalMs: Number(draft.gvwikiSearchIntervalMs),
    minAutoScore: Math.round(Number(draft.minAutoPercent) * 100) / 10000,
    downloadPoster: Boolean(draft.downloadPoster),
    downloadFanart: Boolean(draft.downloadFanart),
    translateTags: Boolean(draft.translateTags),
    renameEnabled: Boolean(draft.renameEnabled),
    renameTemplate: asText(draft.renameTemplate).trim(),
    renameMaxLength: Math.round(Number(draft.renameMaxLength)),
    stripTitlePromotions: draft.stripTitlePromotions !== false,
    moveEnabled: Boolean(draft.moveEnabled),
    moveToDir: asText(draft.moveToDir).trim(),
    folderPerWork: Boolean(draft.folderPerWork),
    folderTemplate: asText(draft.folderTemplate).trim(),
    folderGroupPath: normalizeFolderGroupPath(draft.folderGroupPath, draft.folderGroupBy, draft.folderSeriesSubfolder),
    folderGroupBy: asText(draft.folderGroupBy) || "none",
    folderSeriesSubfolder: Boolean(draft.folderSeriesSubfolder),
  };
  state.settingsSaving = true;
  clearSettingsSaveError();
  const saveBtn = $("settings-save-btn");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.replaceChildren(el("span", { class: "spinner spinner-sm" }), document.createTextNode("保存中…"));
  }
  const statusEl = $("settings-state-label");
  if (statusEl) statusEl.textContent = "正在保存设置…";
  const resetBtn = $("settings-reset-btn");
  if (resetBtn) resetBtn.disabled = true;
  const portChanged = Number(draft.localPort) !== Number(state.settingsBaseline?.localPort);
  const lanChanged = Boolean(draft.lanAccess) !== Boolean(state.settingsBaseline?.lanAccess);

  try {
    const data = await api("/api/settings", { method: "PUT", body, timeoutMs: 20000 });
    const payload = normalizeSettingsPayload(data);
    applySettingsPayload(payload, true);
    state.settingsSaving = false;
    toast(
      portChanged || lanChanged ? "设置已保存。本地端口/局域网访问将在重启 GVScraper 后生效。" : "设置已保存。",
      "success",
    );
    if (state.view === "settings") renderSettingsView();
  } catch (error) {
    state.settingsSaving = false;
    state.settingsSaveError = errorMessage(error, "保存设置失败");
    toast(`保存设置失败：${state.settingsSaveError}`, "error");
    if (state.view === "settings") renderSettingsView();
  }
}

function resetSettingsDraft() {
  if (state.settingsSaving || !state.settings.data) return;
  if (!isSettingsDirty()) return;
  state.settingsDraft = makeSettingsDraft(state.settings.data.settings, getSettingsProviders());
  state.settingsBaseline = makeSettingsSnapshot(state.settingsDraft);
  state.settingsSaveError = null;
  if (state.view === "settings") renderSettingsView();
  toast("已撤销未保存的更改。", "info");
}

/* --------------------------------------------------------------------------
   弹窗
   -------------------------------------------------------------------------- */

function buildEasterEggModal() {
  const dialog = el("div", {
    class: "modal-dialog easter-egg-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-label": "彩蛋视频",
    tabindex: "-1",
    dataset: { modalFocus: "" },
  });
  const video = el("video", {
    class: "easter-egg-video",
    src: "/easter-egg.mp4",
    controls: true,
    autoplay: true,
    loop: true,
    playsinline: true,
    preload: "auto",
  });
  dialog.appendChild(video);
  dialog.appendChild(
    el(
      "button",
      {
        class: "icon-btn easter-egg-close",
        type: "button",
        dataset: { action: "close-modal" },
        "aria-label": "关闭彩蛋",
        title: "关闭",
      },
      svgIcon("x"),
    ),
  );
  return dialog;
}

function openEasterEgg() {
  if (state.modal) return;
  openModal({ type: "easter-egg" });
  const video = $("modal-root")?.querySelector("video");
  if (video) {
    const play = video.play();
    if (play && typeof play.catch === "function") play.catch(() => {});
  }
}

function renderModal() {
  const root = $("modal-root");
  if (!root) return;
  const m = state.modal;
  if (!m) {
    root.replaceChildren();
    state.modalRendered = false;
    syncInert();
    return;
  }
  const animate = !state.modalRendered;
  state.modalRendered = true;
  const dialog = m.type === "add-root"
    ? buildAddRootModal(m)
    : m.type === "batch-apply"
      ? buildBatchApplyModal(m)
      : m.type === "batch-fetch"
        ? buildBatchFetchModal(m)
      : m.type === "ck-login"
        ? buildCkLoginModal(m)
      : m.type === "gvwiki-settings"
        ? buildGvwikiSettingsModal(m)
      : m.type === "easter-egg"
        ? buildEasterEggModal(m)
        : buildConfirmModal(m);
  const backdrop = el("div", { class: `modal-backdrop${animate ? "" : " no-anim"}`, dataset: { action: "close-modal" } });
  if (!animate) dialog.classList.add("no-anim");
  root.replaceChildren(el("div", { class: "modal-layer" }, backdrop, dialog));
  syncInert();
}

function focusModalTarget() {
  const root = $("modal-root");
  if (!root) return;
  const target = root.querySelector("[data-modal-focus]") || root.querySelector(".modal-dialog");
  if (target) target.focus({ preventScroll: true });
}

function openModal(modal) {
  if (!modal) return;
  state.lastFocusBeforeModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.modal = modal;
  state.modalRendered = false;
  renderModal();
  focusModalTarget();
}

function closeModal(force = false, restoreFocus = true) {
  const m = state.modal;
  if (!m) return;
  if (!force && m.busy) return;
  try {
    $("modal-root")?.querySelector("video")?.pause();
  } catch {}
  state.modal = null;
  state.modalRendered = false;
  renderModal();
  const target = state.lastFocusBeforeModal;
  state.lastFocusBeforeModal = null;
  if (restoreFocus && target && target.isConnected) {
    setTimeout(() => {
      try {
        target.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }, 0);
  }
}

function directoryPickerRoot() {
  let root = $("directory-picker-root");
  if (!root) {
    root = el("div", { id: "directory-picker-root" });
    document.body.appendChild(root);
  }
  return root;
}

function closeDirectoryPicker(selectedPath = null) {
  const picker = state.directoryPicker;
  if (!picker) return;
  state.directoryPicker = null;
  renderDirectoryPicker();
  const resolve = picker.resolve;
  picker.resolve = null;
  if (resolve) resolve(selectedPath || null);
  const target = picker.previousFocus;
  if (target && target.isConnected) {
    setTimeout(() => {
      try {
        target.focus({ preventScroll: true });
      } catch {}
    }, 0);
  }
}

async function loadDirectory(inputPath = "") {
  const picker = state.directoryPicker;
  if (!picker) return;
  const requested = asText(inputPath).trim();
  picker.loading = true;
  picker.error = null;
  picker.input = requested;
  renderDirectoryPicker();
  try {
    const data = await api(`/api/fs/directories?path=${encodeURIComponent(requested)}`, { timeoutMs: 15000 });
    if (state.directoryPicker !== picker) return;
    picker.path = asText(data?.path);
    picker.input = picker.path;
    picker.parent = asText(data?.parent);
    picker.roots = asArray(data?.roots);
    picker.directories = asArray(data?.directories);
    picker.loading = false;
    picker.error = null;
    renderDirectoryPicker();
  } catch (error) {
    if (state.directoryPicker !== picker) return;
    picker.loading = false;
    picker.error = errorMessage(error, "读取目录失败");
    picker.path = "";
    picker.parent = "";
    picker.roots = [];
    picker.directories = [];
    renderDirectoryPicker();
  }
}

function openDirectoryPicker(initialPath = "") {
  if (state.directoryPicker) return Promise.resolve(null);
  return new Promise((resolve) => {
    const picker = {
      path: "",
      input: asText(initialPath),
      parent: "",
      roots: [],
      directories: [],
      loading: true,
      error: null,
      resolve,
      previousFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    };
    state.directoryPicker = picker;
    renderDirectoryPicker();
    loadDirectory(picker.input);
  });
}

function renderDirectoryPicker() {
  const root = directoryPickerRoot();
  const picker = state.directoryPicker;
  if (!picker) {
    root.replaceChildren();
    return;
  }
  const loading = Boolean(picker.loading);
  const currentPath = asText(picker.path);
  const dialog = el("section", {
    class: "modal-dialog directory-picker-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "directory-picker-title",
    tabindex: "-1",
  });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("span", { class: "modal-icon", "aria-hidden": "true" }, svgIcon("folder")));
  head.appendChild(
    el(
      "div",
      { class: "modal-title-wrap" },
      el("h2", { class: "modal-title", id: "directory-picker-title", text: "选择目录" }),
      el("p", { class: "modal-desc", text: "进入文件夹后点击「选择当前目录」，也可以直接输入路径。" }),
    ),
  );
  const closeBtn = el("button", { class: "icon-btn modal-close", type: "button", "aria-label": "关闭目录选择", title: "关闭" }, svgIcon("x"));
  closeBtn.addEventListener("click", () => closeDirectoryPicker(null));
  head.appendChild(closeBtn);
  dialog.appendChild(head);

  const body = el("div", { class: "modal-body directory-picker-body" });
  const pathRow = el("div", { class: "directory-picker-path-row" });
  const pathInput = el("input", {
    id: "directory-picker-path",
    class: "modal-input directory-picker-path",
    type: "text",
    value: asText(picker.input) || currentPath,
    placeholder: "输入目录路径",
    "aria-label": "目录路径",
  });
  const goBtn = el("button", { class: "btn btn-outline", type: "button", text: "前往" });
  const go = () => loadDirectory(pathInput.value);
  goBtn.addEventListener("click", go);
  pathInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      go();
    }
  });
  pathRow.append(pathInput, goBtn);
  body.appendChild(pathRow);

  const roots = el("div", { class: "directory-picker-roots" });
  for (const rootItem of asArray(picker.roots)) {
    const value = asText(rootItem?.path);
    if (!value) continue;
    const button = el("button", { class: "directory-picker-root", type: "button", text: asText(rootItem?.name) || value });
    button.disabled = loading;
    button.addEventListener("click", () => loadDirectory(value));
    roots.appendChild(button);
  }
  if (picker.roots.length) body.appendChild(roots);

  const upBtn = el("button", { class: "directory-picker-item directory-picker-up", type: "button" }, svgIcon("chevron-left"), el("span", { text: "上级目录" }));
  upBtn.disabled = loading || !asText(picker.parent);
  upBtn.addEventListener("click", () => {
    if (asText(picker.parent)) loadDirectory(picker.parent);
  });
  body.appendChild(upBtn);

  const list = el("div", { class: "directory-picker-list" });
  if (loading) {
    list.appendChild(el("div", { class: "directory-picker-empty" }, el("span", { class: "spinner spinner-sm" }), document.createTextNode("正在读取目录…")));
  } else if (picker.error) {
    list.appendChild(el("div", { class: "directory-picker-empty is-error", text: picker.error }));
  } else if (!picker.directories.length) {
    list.appendChild(el("div", { class: "directory-picker-empty", text: "当前目录没有子文件夹" }));
  } else {
    for (const directory of picker.directories) {
      const item = el("button", {
        class: "directory-picker-item",
        type: "button",
        title: asText(directory.path),
      }, svgIcon("folder"), el("span", { text: asText(directory.name) }));
      item.addEventListener("click", () => loadDirectory(directory.path));
      list.appendChild(item);
    }
  }
  body.appendChild(list);
  if (currentPath && !loading && !picker.error) {
    body.appendChild(el("div", { class: "directory-picker-current" }, el("span", { text: "当前目录：" }), el("code", { text: currentPath })));
  }
  dialog.appendChild(body);

  const foot = el("div", { class: "modal-footer" });
  const cancelBtn = el("button", { class: "btn btn-ghost", type: "button", text: "取消" });
  cancelBtn.addEventListener("click", () => closeDirectoryPicker(null));
  const selectBtn = el("button", { class: "btn btn-primary", type: "button", disabled: loading || Boolean(picker.error) || !currentPath });
  selectBtn.append(svgIcon("check"), "选择当前目录");
  selectBtn.addEventListener("click", () => closeDirectoryPicker(currentPath));
  foot.append(cancelBtn, selectBtn);
  dialog.appendChild(foot);

  const backdrop = el("div", { class: "modal-backdrop" });
  backdrop.addEventListener("click", () => closeDirectoryPicker(null));
  root.replaceChildren(el("div", { class: "modal-layer directory-picker-layer" }, backdrop, dialog));
}

async function chooseSystemDirectory(initialPath) {
  return openDirectoryPicker(initialPath);
}

async function chooseMoveDirWithSystem() {
  if (state.pickingMoveDir || !state.settingsDraft) return;
  state.pickingMoveDir = true;
  if (state.view === "settings") renderSettingsView();
  try {
    const selected = await chooseSystemDirectory(state.settingsDraft.moveToDir);
    if (selected) {
      state.settingsDraft.moveToDir = selected;
      state.settingsSaveError = null;
    }
  } catch (error) {
    toast(`打开目录选择窗口失败：${errorMessage(error)}`, "error");
  } finally {
    state.pickingMoveDir = false;
    if (state.view === "settings") renderSettingsView();
  }
}

function openCkLoginModal() {
  if (!state.settingsDraft) return;
  openModal({
    type: "ck-login",
    loginId: asText(state.settingsDraft.ckDownloadLoginId),
    password: asText(state.settingsDraft.ckDownloadPassword),
    error: null,
  });
}

function buildCkLoginModal(m) {
  const dialog = el("form", {
    id: "ck-login-form",
    class: "modal-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "modal-title",
    novalidate: true,
    autocomplete: "off",
    tabindex: "-1",
  });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("span", { class: "modal-icon", "aria-hidden": "true" }, svgIcon("settings")));
  head.appendChild(
    el(
      "div",
      { class: "modal-title-wrap" },
      el("h2", { class: "modal-title", id: "modal-title", text: "CK DOWNLOAD 登录" }),
      el("p", { class: "modal-desc", text: "登录后可读取 CK DOWNLOAD 的封面和剧照。账号只保存在本机设置。" }),
    ),
  );
  head.appendChild(el("button", { class: "icon-btn modal-close", type: "button", dataset: { action: "close-modal" }, "aria-label": "关闭弹窗" }, svgIcon("x")));
  dialog.appendChild(head);

  const body = el("div", { class: "modal-body" });
  const makeField = (id, label, value, type, autocomplete, placeholder, focus) => {
    const field = el("div", { class: "modal-field" });
    field.appendChild(el("label", { class: "modal-label", for: id, text: label }));
    const input = el("input", {
      id,
      class: "input modal-input",
      type,
      value,
      placeholder,
      autocomplete,
      spellcheck: "false",
      ...(focus ? { dataset: { modalFocus: "1" } } : {}),
    });
    input.addEventListener("input", () => {
      if (!state.modal || state.modal.type !== "ck-login") return;
      if (type === "password") state.modal.password = input.value;
      else state.modal.loginId = input.value;
      if (state.modal.error) {
        state.modal.error = null;
        const errEl = $("modal-error");
        if (errEl) errEl.hidden = true;
      }
    });
    field.appendChild(input);
    body.appendChild(field);
  };
  const focusPassword = Boolean(asText(m.loginId));
  makeField("ck-login-id", "登录 ID", asText(m.loginId), "text", "username", "CK DOWNLOAD 登录 ID", !focusPassword);
  makeField("ck-login-password", "登录密码", asText(m.password), "password", "current-password", "CK DOWNLOAD 登录密码", focusPassword);
  body.appendChild(
    el(
      "div",
      { class: "modal-note" },
      svgIcon("shield"),
      el("span", { text: "留空则匿名访问。也可用环境变量 CK_DOWNLOAD_LOGIN_ID / CK_DOWNLOAD_PASSWORD 提供账号。" }),
    ),
  );
  body.appendChild(el("div", { class: "inline-alert is-error modal-error", id: "modal-error", role: "alert", hidden: !m.error }, svgIcon("alert-circle"), el("div", { class: "inline-alert-content", text: asText(m.error) })));
  dialog.appendChild(body);

  const footer = el("div", { class: "modal-footer" });
  footer.appendChild(el("button", { class: "btn btn-ghost", type: "button", dataset: { action: "close-modal" }, text: "取消" }));
  const submit = el("button", { class: "btn btn-primary", type: "submit" }, svgIcon("check"), "确定");
  footer.appendChild(submit);
  dialog.appendChild(footer);
  return dialog;
}

function handleCkLoginSubmit() {
  const m = state.modal;
  if (!m || m.type !== "ck-login") return;
  const loginId = asText(m.loginId).trim();
  const password = asText(m.password);
  if (Boolean(loginId) !== Boolean(password)) {
    m.error = "请同时填写登录 ID 和密码，或全部留空。";
    renderModal();
    return;
  }
  state.settingsDraft.ckDownloadLoginId = loginId;
  state.settingsDraft.ckDownloadPassword = password;
  markSettingsEdited();
  closeModal();
  toast("CK DOWNLOAD 登录信息已填入设置，请点击页面底部「保存设置」保存。", "info");
}

function openGvwikiSettingsModal() {
  if (!state.settingsDraft) return;
  openModal({
    type: "gvwiki-settings",
    value: asText(state.settingsDraft.gvwikiSearchIntervalMs),
    error: null,
  });
}

function buildGvwikiSettingsModal(m) {
  const dialog = el("form", {
    id: "gvwiki-settings-form",
    class: "modal-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "modal-title",
    novalidate: true,
    autocomplete: "off",
    tabindex: "-1",
  });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("span", { class: "modal-icon", "aria-hidden": "true" }, svgIcon("settings")));
  head.appendChild(
    el(
      "div",
      { class: "modal-title-wrap" },
      el("h2", { class: "modal-title", id: "modal-title", text: "GV WiKi 搜索间隔" }),
      el("p", { class: "modal-desc", text: "GV WiKi 每分钟有搜索次数上限。两次搜索至少间隔该时间，程序会自动排队等待。" }),
    ),
  );
  head.appendChild(el("button", { class: "icon-btn modal-close", type: "button", dataset: { action: "close-modal" }, "aria-label": "关闭弹窗" }, svgIcon("x")));
  dialog.appendChild(head);

  const body = el("div", { class: "modal-body" });
  const field = el("div", { class: "modal-field" });
  field.appendChild(el("label", { class: "modal-label", for: "gvwiki-interval-number", text: "搜索间隔（毫秒）" }));
  const input = el("input", {
    id: "gvwiki-interval-number",
    class: "input modal-input",
    type: "number",
    min: "3000",
    max: "30000",
    step: "1000",
    value: asText(m.value),
    inputmode: "numeric",
    dataset: { modalFocus: "1" },
    "aria-describedby": "modal-error",
  });
  input.addEventListener("input", () => {
    if (!state.modal || state.modal.type !== "gvwiki-settings") return;
    state.modal.value = input.value;
    if (state.modal.error) {
      state.modal.error = null;
      const errEl = $("modal-error");
      if (errEl) errEl.hidden = true;
    }
  });
  field.appendChild(input);
  field.appendChild(el("p", { class: "field-hint", text: "范围 3000–30000 毫秒，建议 8000–15000 毫秒。" }));
  body.appendChild(field);
  body.appendChild(el("div", { class: "modal-note" }, svgIcon("shield"), el("span", { text: "间隔越大，越不容易触发 GV WiKi 搜索上限，但批量检索耗时也会增加。" })));
  body.appendChild(el("div", { class: "inline-alert is-error modal-error", id: "modal-error", role: "alert", hidden: !m.error }, svgIcon("alert-circle"), el("div", { class: "inline-alert-content", text: asText(m.error) })));
  dialog.appendChild(body);

  const footer = el("div", { class: "modal-footer" });
  footer.appendChild(el("button", { class: "btn btn-ghost", type: "button", dataset: { action: "close-modal" }, text: "取消" }));
  footer.appendChild(el("button", { class: "btn btn-primary", type: "submit" }, svgIcon("check"), "确定"));
  dialog.appendChild(footer);
  return dialog;
}

function handleGvwikiSettingsSubmit() {
  const m = state.modal;
  if (!m || m.type !== "gvwiki-settings") return;
  const value = Number(m.value);
  if (!Number.isFinite(value) || value < 3000 || value > 30000) {
    m.error = "请输入 3000–30000 之间的毫秒数。";
    renderModal();
    return;
  }
  state.settingsDraft.gvwikiSearchIntervalMs = Math.round(value);
  markSettingsEdited();
  closeModal();
  toast("GV WiKi 搜索间隔已填入设置，请点击页面底部「保存设置」保存。", "info");
}

function buildAddRootModal(m) {
  const busy = Boolean(m.busy);
  const picking = Boolean(m.picking);
  const dialog = el("form", {
    id: "add-root-form",
    class: "modal-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "modal-title",
    novalidate: true,
    autocomplete: "off",
    tabindex: "-1",
  });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("span", { class: "modal-icon", "aria-hidden": "true" }, svgIcon("folder")));
  head.appendChild(
    el(
      "div",
      { class: "modal-title-wrap" },
      el("h2", { class: "modal-title", id: "modal-title", text: "添加媒体目录" }),
      el("p", { class: "modal-desc", text: "输入本机或已挂载的媒体目录路径。扫描只会读取目录并建立索引，不改动视频文件。" }),
    ),
  );
  head.appendChild(el("button", { class: "icon-btn modal-close", type: "button", dataset: { action: "close-modal" }, "aria-label": "关闭弹窗", disabled: busy || picking }, svgIcon("x")));
  dialog.appendChild(head);

  const body = el("div", { class: "modal-body" });
  const field = el("div", { class: "modal-field" });
  field.appendChild(el("label", { class: "modal-label", for: "add-root-path", text: "目录路径" }));
  const input = el("input", {
    id: "add-root-path",
    class: "input modal-input",
    type: "text",
    placeholder: "例如：D:\\GV 或 /Volumes/Media/GV",
    value: asText(m.path),
    autocomplete: "off",
    spellcheck: "false",
    disabled: busy || picking,
    dataset: { modalFocus: "1" },
    "aria-describedby": "modal-error",
  });
  const pathRow = el("div", { class: "path-picker-row" });
  pathRow.appendChild(input);
  const pickBtn = el("button", {
    class: "btn btn-soft path-pick-btn",
    type: "button",
    title: "打开目录选择窗口",
    disabled: busy || picking,
  });
  if (picking) {
    pickBtn.append(el("span", { class: "spinner spinner-sm" }), document.createTextNode("正在读取目录…"));
  } else {
    pickBtn.append(svgIcon("folder"), document.createTextNode("选择目录…"));
  }
  pickBtn.addEventListener("click", async () => {
    if (m.picking || m.busy) return;
    m.picking = true;
    m.error = null;
    renderModal();
    try {
      const selected = await chooseSystemDirectory(m.path);
      if (state.modal && state.modal.type === "add-root") {
        state.modal.picking = false;
        if (selected) {
          state.modal.path = selected;
          state.modal.error = null;
        }
        renderModal();
        if (selected) focusAddRootInput(true);
      }
    } catch (error) {
      if (state.modal && state.modal.type === "add-root") {
        state.modal.picking = false;
      state.modal.error = errorMessage(error, "打开目录选择窗口失败");
        renderModal();
      }
    toast(`打开目录选择窗口失败：${errorMessage(error)}`, "error");
    }
  });
  pathRow.appendChild(pickBtn);
  field.appendChild(pathRow);
  body.appendChild(field);

  const options = el("div", { class: "modal-options" });
  const row = el("label", { class: "checkbox-row" });
  row.appendChild(el("input", { id: "add-root-scan", class: "checkbox", type: "checkbox", checked: Boolean(m.scanAfter), disabled: busy || picking }));
  row.appendChild(el("span", { class: "checkbox-row-text" }, el("span", { class: "checkbox-row-title", text: "添加后立即扫描此目录" }), el("span", { class: "checkbox-row-desc", text: "自动创建后台扫描任务，进度会显示在概览与文件库。" })));
  options.appendChild(row);
  body.appendChild(options);
  body.appendChild(el("div", { class: "modal-note" }, svgIcon("shield"), el("span", { text: "GVScraper 不会移动、重命名或删除目录中的媒体文件。" })));
  const errorBox = el("div", { class: "inline-alert is-error modal-error", id: "modal-error", role: "alert", hidden: !m.error }, svgIcon("alert-circle"), el("div", { class: "inline-alert-content", text: asText(m.error) }));
  body.appendChild(errorBox);
  dialog.appendChild(body);

  const footer = el("div", { class: "modal-footer" });
  footer.appendChild(el("button", { class: "btn btn-ghost", type: "button", dataset: { action: "close-modal" }, disabled: busy || picking, text: "取消" }));
  const submit = el("button", { class: "btn btn-primary", type: "submit", disabled: busy || picking });
  if (busy) {
    submit.appendChild(el("span", { class: "spinner spinner-sm" }));
    submit.appendChild(document.createTextNode("正在添加…"));
  } else {
    submit.appendChild(svgIcon("plus"));
    submit.appendChild(document.createTextNode("添加目录"));
  }
  footer.appendChild(submit);
  dialog.appendChild(footer);
  return dialog;
}

function updateBatchApplyModalPreview(modal) {
  const m = modal || state.modal;
  if (!m || m.type !== "batch-apply") return;
  const files = asArray(m.files);
  const threshold = clamp(Number(m.thresholdPercent) || 0, 0, 100);
  const eligible = batchApplyEligibleFiles(m);
  const skipped = files.length - eligible.length;
  const preview = $("batch-apply-preview");
  if (preview) {
    preview.textContent = eligible.length
      ? `将应用 ${eligible.length} 个，跳过 ${skipped} 个（最低置信度 ≥ ${threshold}%）。`
      : `当前阈值 ≥ ${threshold}% 下没有可应用文件，请降低阈值。`;
  }
  const confirm = $("batch-apply-confirm");
  if (confirm) {
    confirm.disabled = Boolean(m.busy) || eligible.length === 0;
    const textEl = $("batch-apply-confirm-text");
    if (textEl) {
      textEl.textContent = m.busy ? "正在启动…" : eligible.length ? `开始应用（${eligible.length}）` : "没有符合条件的文件";
    }
  }
  const range = $("batch-apply-threshold-range");
  if (range && range.value !== String(threshold)) range.value = String(threshold);
}

function buildBatchApplyModal(m) {
  const busy = Boolean(m.busy);
  const files = asArray(m.files);
  const threshold = clamp(Number(m.thresholdPercent) || 0, 0, 100);
  const eligible = batchApplyEligibleFiles(m);
  const dialog = el("form", {
    id: "batch-apply-form",
    class: "modal-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "modal-title",
    "aria-describedby": "modal-message",
    novalidate: true,
    tabindex: "-1",
  });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("span", { class: "modal-icon", "aria-hidden": "true" }, svgIcon("save")));
  head.appendChild(
    el(
      "div",
      { class: "modal-title-wrap" },
      el("h2", { class: "modal-title", id: "modal-title", text: `${m.scope === "all" ? "全部应用" : "批量应用"} · 置信度筛选` }),
      el("p", {
        class: "modal-desc",
        id: "modal-message",
        text:
          m.scope === "all"
            ? `已汇总文件库中全部 ${files.length} 个可应用/已完成文件，不受当前分页与筛选影响。` +
              "选择最低置信度比例，低于该比例的文件会跳过，不报错、不改动；已完成的文件会按当前整理设置重新应用。"
            : `已选 ${files.length} 个可应用文件。选择最低置信度比例，低于该比例的文件会跳过，不报错、不改动。`,
      }),
    ),
  );
  head.appendChild(el("button", { class: "icon-btn modal-close", type: "button", dataset: { action: "close-modal" }, "aria-label": "关闭弹窗", disabled: busy }, svgIcon("x")));
  dialog.appendChild(head);

  const body = el("div", { class: "modal-body" });
  const field = el("div", { class: "modal-field" });
  field.appendChild(el("label", { class: "modal-label", for: "batch-apply-threshold-number", text: "最低置信度" }));
  const rangeRow = el("div", { class: "range-control" });
  const range = el("input", {
    id: "batch-apply-threshold-range",
    class: "range-input",
    type: "range",
    min: "0",
    max: "100",
    step: "1",
    value: String(threshold),
    "aria-label": "最低置信度百分比滑块",
    disabled: busy,
  });
  const numberWrap = el("span", { class: "unit-input-wrap" });
  const number = el("input", {
    id: "batch-apply-threshold-number",
    class: "unit-input",
    type: "number",
    min: "0",
    max: "100",
    step: "1",
    value: String(threshold),
    inputmode: "numeric",
    "aria-describedby": "batch-apply-preview",
    disabled: busy,
    dataset: { modalFocus: "1" },
  });
  numberWrap.append(number, el("span", { class: "unit-label", text: "%" }));
  rangeRow.append(range, numberWrap);
  field.appendChild(rangeRow);
  field.appendChild(el("div", { class: "field-hint", text: "例如 90 表示只应用置信度 ≥ 90% 的文件；0 表示全部应用。阈值会同时提交给后端作为最终校验。" }));
  body.appendChild(field);

  body.appendChild(
    el(
      "div",
      { class: "modal-note" },
      svgIcon("info"),
      el("span", { id: "batch-apply-preview", text: eligible.length ? `将应用 ${eligible.length} 个，跳过 ${files.length - eligible.length} 个（最低置信度 ≥ ${threshold}%）。` : `当前阈值 ≥ ${threshold}% 下没有可应用文件，请降低阈值。` }),
    ),
  );
  body.appendChild(el("div", { class: "modal-note" }, svgIcon("shield"), el("span", { text: "低于阈值的文件会计入任务的“跳过”，不会报错，也不会写入 NFO/封面或移动文件。" })));
  body.appendChild(el("div", { class: "inline-alert is-error modal-error", id: "modal-error", role: "alert", hidden: !m.error }, svgIcon("alert-circle"), el("div", { class: "inline-alert-content", text: asText(m.error) })));
  dialog.appendChild(body);

  range.addEventListener("input", () => {
    m.thresholdPercent = clamp(Number(range.value) || 0, 0, 100);
    if (number) number.value = String(m.thresholdPercent);
    updateBatchApplyModalPreview(m);
  });
  number.addEventListener("input", () => {
    const value = Number(number.value);
    m.thresholdPercent = Number.isFinite(value) ? clamp(value, 0, 100) : 0;
    updateBatchApplyModalPreview(m);
  });
  range.addEventListener("change", () => {
    m.thresholdPercent = clamp(Number(range.value) || 0, 0, 100);
    if (number) number.value = String(m.thresholdPercent);
    updateBatchApplyModalPreview(m);
  });
  number.addEventListener("change", () => {
    const value = Number(number.value);
    m.thresholdPercent = Number.isFinite(value) ? clamp(value, 0, 100) : 0;
    updateBatchApplyModalPreview(m);
  });

  const footer = el("div", { class: "modal-footer" });
  footer.appendChild(el("button", { class: "btn btn-ghost", type: "button", dataset: { action: "close-modal" }, disabled: busy, text: "取消" }));
  const confirm = el("button", { class: "btn btn-primary", type: "submit", id: "batch-apply-confirm", disabled: busy || eligible.length === 0 });
  if (busy) confirm.appendChild(el("span", { class: "spinner spinner-sm" }));
  else confirm.appendChild(svgIcon("save"));
  confirm.appendChild(el("span", { id: "batch-apply-confirm-text", text: busy ? "正在启动…" : eligible.length ? `开始应用（${eligible.length}）` : "没有符合条件的文件" }));
  footer.appendChild(confirm);
  dialog.appendChild(footer);
  return dialog;
}

function buildConfirmModal(m) {
  const busy = Boolean(m.busy);
  const danger = m.tone === "danger";
  const dialog = el("div", {
    class: `modal-dialog${danger ? " is-danger" : ""}`,
    role: "alertdialog",
    "aria-modal": "true",
    "aria-labelledby": "modal-title",
    "aria-describedby": "modal-message",
    tabindex: "-1",
  });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("span", { class: "modal-icon", "aria-hidden": "true" }, svgIcon(m.kind === "delete-root" ? "trash" : m.kind === "source-verification" ? "shield" : "rotate-ccw")));
  head.appendChild(el("div", { class: "modal-title-wrap" }, el("h2", { class: "modal-title", id: "modal-title", text: asText(m.title) || "确认操作" })));
  head.appendChild(el("button", { class: "icon-btn modal-close", type: "button", dataset: { action: "close-modal" }, "aria-label": "关闭弹窗", disabled: busy }, svgIcon("x")));
  dialog.appendChild(head);

  const body = el("div", { class: "modal-body" });
  body.appendChild(el("p", { class: "modal-confirm-message", id: "modal-message", text: asText(m.message) }));
  body.appendChild(el("div", { class: "inline-alert is-error modal-error", id: "modal-error", role: "alert", hidden: !m.error }, svgIcon("alert-circle"), el("div", { class: "inline-alert-content", text: asText(m.error) })));
  dialog.appendChild(body);

  const footer = el("div", { class: "modal-footer" });
  footer.appendChild(el("button", { class: "btn btn-ghost", type: "button", dataset: { action: "close-modal" }, disabled: busy, text: "取消" }));
  const confirm = el("button", { class: `btn ${danger ? "btn-danger" : "btn-primary"}`, type: "button", dataset: { action: "modal-confirm" }, disabled: busy });
  if (busy) confirm.appendChild(el("span", { class: "spinner spinner-sm" }));
  else confirm.appendChild(svgIcon(m.kind === "delete-root" ? "trash" : m.kind === "source-verification" ? "check" : "rotate-ccw"));
  confirm.appendChild(document.createTextNode(busy ? "处理中…" : asText(m.confirmLabel) || "确认"));
  footer.appendChild(confirm);
  dialog.appendChild(footer);
  return dialog;
}

function focusAddRootInput(select = false) {
  const input = $("add-root-path");
  if (!input) return;
  input.focus();
  if (select) input.select?.();
}

function openAddRootModal() {
  closeSidebar();
  openModal({ type: "add-root", path: "", scanAfter: true, busy: false, picking: false, error: null });
}

async function handleAddRootSubmit() {
  const m = state.modal;
  if (!m || m.type !== "add-root" || m.busy) return;
  const path = asText(m.path).trim();
  if (!path) {
    m.error = "请输入媒体目录的完整路径。";
    renderModal();
    focusAddRootInput();
    return;
  }
  const scanAfter = Boolean(m.scanAfter);
  m.busy = true;
  m.error = null;
  renderModal();
  try {
    const data = await api("/api/roots", { method: "POST", body: { path }, timeoutMs: 20000 });
    const root = data?.root || null;
    state.modal = null;
    state.modalRendered = false;
    state.lastFocusBeforeModal = null;
    renderModal();
    toast("媒体目录已添加。", "success");
    await refreshDashboard();
    if (scanAfter && root && root.id !== undefined && root.id !== null) await startScan(root.id);
  } catch (error) {
    if (state.modal && state.modal.type === "add-root") {
      state.modal.busy = false;
      state.modal.error = errorMessage(error, "添加目录失败");
      renderModal();
      focusAddRootInput(true);
    }
    toast(`添加目录失败：${errorMessage(error)}`, "error");
  }
}

function openDeleteRootConfirm(rawRootId) {
  const root = state.roots.items.find((item) => String(item.id) === String(rawRootId));
  if (!root) {
    toast("目录记录不存在，请刷新后重试。", "error");
    return;
  }
  openModal({
    type: "confirm",
    kind: "delete-root",
    rootId: root.id,
    title: "移除媒体目录？",
    message: `将移除「${asText(root.path) || `目录 #${root.id}`}」的索引记录。\n\n此操作不会删除或修改磁盘上的任何媒体文件，但该目录不会再参与扫描。`,
    confirmLabel: "移除目录",
    tone: "danger",
    busy: false,
    error: null,
  });
}

async function confirmModalAction() {
  const m = state.modal;
  if (!m || m.type !== "confirm" || m.busy) return;
  if (m.kind === "source-verification") {
    closeModal();
    return;
  }
  if (m.kind === "normalize-series-titles") {
    m.busy = true;
    m.error = null;
    renderModal();
    try {
      const data = await api("/api/works/normalize-series", { method: "POST", body: { dryRun: false }, timeoutMs: 60000 });
      state.modal = null;
      state.modalRendered = false;
      state.lastFocusBeforeModal = null;
      renderModal();
      toast(`已统一 ${Number(data?.changed) || 0} 部作品标题。`, "success");
      scheduleMutationRefresh();
      if (state.view === "works") loadWorks({ showSkeleton: true });
    } catch (error) {
      if (state.modal && state.modal.kind === "normalize-series-titles") {
        state.modal.busy = false;
        state.modal.error = errorMessage(error, "统一系列命名失败");
        renderModal();
      }
      toast(`统一系列命名失败：${errorMessage(error)}`, "error");
    }
    return;
  }
  if (m.kind === "cleanup-orphans") {
    m.busy = true;
    m.error = null;
    renderModal();
    try {
      const data = await api("/api/cleanup", { method: "POST", body: {}, timeoutMs: 20000 });
      if (!data?.job) throw new Error("服务未返回清理任务信息。");
      state.modal = null;
      state.modalRendered = false;
      state.lastFocusBeforeModal = null;
      renderModal();
      registerNewJob(data.job);
      toast("已开始后台清理无主 NFO / 封面。", "success");
    } catch (error) {
      if (state.modal && state.modal.kind === "cleanup-orphans") {
        state.modal.busy = false;
        state.modal.error = errorMessage(error, "启动清理任务失败");
        renderModal();
      }
      toast(`启动清理任务失败：${errorMessage(error)}`, "error");
    }
    return;
  }
  if (m.kind === "reset-files") {
    m.busy = true;
    m.error = null;
    state.batchResetSubmitting = true;
    renderModal();
    if (state.view === "library") renderLibraryBulkbar();
    try {
      const data = await api("/api/files/reset", {
        method: "POST",
        body: { fileIds: m.fileIds },
        timeoutMs: 30000,
      });
      state.batchResetSubmitting = false;
      state.selected.clear();
      state.modal = null;
      state.modalRendered = false;
      state.lastFocusBeforeModal = null;
      renderModal();
      if (state.view === "library") renderLibraryBulkbar();
      toast(`已批量重置 ${Number(data?.reset) || m.fileIds.length} 个文件。`, "success");
      scheduleMutationRefresh();
    } catch (error) {
      state.batchResetSubmitting = false;
      if (state.modal && state.modal.kind === "reset-files") {
        state.modal.busy = false;
        state.modal.error = errorMessage(error, "批量重置失败");
        renderModal();
      }
      if (state.view === "library") renderLibraryBulkbar();
      toast(`批量重置失败：${errorMessage(error)}`, "error");
    }
    return;
  }
  if (m.kind === "reset-file") {
    await resetCurrentFile(m.fileId);
    return;
  }
  if (m.kind === "archive-file") {
    m.busy = true;
    m.error = null;
    renderModal();
    const id = m.fileId;
    try {
      const data = await api(`/api/files/${encodeURIComponent(id)}/archive`, {
        method: "POST",
        body: {},
        timeoutMs: 30000,
      });
      state.modal = null;
      state.modalRendered = false;
      state.lastFocusBeforeModal = null;
      renderModal();
      if (state.drawer.fileId === id) {
        state.drawer.detail = data;
        state.drawer.busy = null;
        state.drawer.actionError = null;
        renderDrawer();
      }
      toast("已移入旧档。", "success");
      scheduleMutationRefresh();
    } catch (error) {
      if (state.modal) {
        state.modal.busy = false;
        state.modal.error = errorMessage(error, "移入旧档失败");
        renderModal();
      }
      toast(`移入旧档失败：${errorMessage(error)}`, "error");
    }
    return;
  }
  if (m.kind === "archive-files") {
    m.busy = true;
    m.error = null;
    state.bulkArchiveSubmitting = true;
    renderModal();
    if (state.view === "library") renderLibraryBulkbar();
    try {
      const data = await api("/api/files/archive", {
        method: "POST",
        body: { fileIds: m.fileIds },
        timeoutMs: 120000,
      });
      state.bulkArchiveSubmitting = false;
      state.selected.clear();
      state.modal = null;
      state.modalRendered = false;
      state.lastFocusBeforeModal = null;
      renderModal();
      if (state.view === "library") {
        renderLibraryBulkbar();
        renderLibraryList();
      }
      const skipped = Number(data?.skipped) || 0;
      const failed = Number(data?.failed) || 0;
      const extra = [skipped ? `跳过 ${skipped}` : "", failed ? `失败 ${failed}` : ""].filter(Boolean).join("，");
      toast(
        `已移入旧档 ${Number(data?.moved) || 0} 个文件${extra ? `（${extra}）` : ""}。`,
        failed ? "warning" : "success",
      );
      scheduleMutationRefresh();
    } catch (error) {
      state.bulkArchiveSubmitting = false;
      if (state.modal && state.modal.kind === "archive-files") {
        state.modal.busy = false;
        state.modal.error = errorMessage(error, "批量移入旧档失败");
        renderModal();
      }
      if (state.view === "library") renderLibraryBulkbar();
      toast(`批量移入旧档失败：${errorMessage(error)}`, "error");
    }
    return;
  }
  if (m.kind === "delete-root") {
    m.busy = true;
    m.error = null;
    renderModal();
    try {
      await api(`/api/roots/${encodeURIComponent(m.rootId)}`, { method: "DELETE", timeoutMs: 15000 });
      state.modal = null;
      state.modalRendered = false;
      state.lastFocusBeforeModal = null;
      renderModal();
      toast("已移除媒体目录索引，磁盘上的媒体文件未被修改。", "success");
      await refreshDashboard();
      if (state.files.loaded) await loadLibraryFiles({ showSkeleton: false });
      if (state.works.loaded) await loadWorks({ showSkeleton: false });
      if (state.drawer.fileId !== null && !state.drawer.busy && !state.drawer.searching) await loadFileDetailSilently(state.drawer.fileId);
    } catch (error) {
      if (state.modal) {
        state.modal.busy = false;
        state.modal.error = errorMessage(error, "移除目录失败");
        renderModal();
      }
      toast(`移除目录失败：${errorMessage(error)}`, "error");
    }
  }
}

/* --------------------------------------------------------------------------
   扫描 / 根目录操作
   -------------------------------------------------------------------------- */

async function startScan(rawRootId) {
  if (state.scanSubmitting) return;
  let rootId = null;
  if (rawRootId !== undefined && rawRootId !== null && rawRootId !== "") {
    const n = Number(rawRootId);
    if (!Number.isFinite(n)) return;
    rootId = n;
  }
  state.scanSubmitting = true;
  if (state.view === "dashboard") renderDashboardView();
  if (state.view === "library") renderLibraryBulkbar();
  try {
    const body = rootId !== null ? { rootId } : {};
    const data = await api("/api/scan", { method: "POST", body, timeoutMs: 20000 });
    if (!data?.job) throw new Error("服务未返回扫描任务。");
    registerNewJob(data.job);
    toast(rootId !== null ? "已开始扫描所选目录。" : "已开始扫描全部媒体目录。", "success");
  } catch (error) {
    toast(`启动扫描失败：${errorMessage(error)}`, "error");
  } finally {
    state.scanSubmitting = false;
    if (state.view === "dashboard") renderDashboardView();
    if (state.view === "library") renderLibraryBulkbar();
  }
}

/* --------------------------------------------------------------------------
   事件委托
   -------------------------------------------------------------------------- */

function onViewClick(event) {
  const source = event.target instanceof Element ? event.target : null;
  const target = source ? source.closest("[data-action]") : null;
  if (!target) return;
  const view = $("view");
  if (!view || !view.contains(target)) return;
  if (target.tagName === "TR" && source.closest("button, a, input, select, textarea, label, summary, details")) return;
  const action = target.dataset.action;
  switch (action) {
    case "refresh-dashboard":
      refreshDashboard({ notify: true });
      break;
    case "retry-dashboard":
      state.dashboard.loading = true;
      state.dashboard.error = null;
      if (state.view === "dashboard") renderDashboardView();
      refreshDashboard();
      break;
    case "open-add-root":
      openAddRootModal();
      break;
    case "start-scan":
      startScan(target.dataset.rootId);
      break;
    case "batch-fetch-dashboard":
      openBatchFetchModal();
      break;
    case "open-library-status": {
      const status = VALID_LIBRARY_STATUSES.has(target.dataset.status) ? target.dataset.status : "all";
      state.library.status = status;
      state.library.page = 1;
      state.selected.clear();
      navigateTo("library");
      break;
    }
    case "navigate-view":
      navigateTo(target.dataset.view);
      break;
    case "toggle-hero-providers":
      state.heroProvidersOpen = !state.heroProvidersOpen;
      renderDashboardView();
      break;
    case "refresh-files":
      loadLibraryFiles({ showSkeleton: true });
      refreshLibraryMeta();
      break;
    case "retry-files":
      loadLibraryFiles({ showSkeleton: true });
      break;
    case "set-library-status":
      setLibraryStatus(target.dataset.status);
      break;
    case "clear-filters":
      clearLibraryFilters();
      break;
    case "clear-file-search":
      clearFileSearch();
      break;
    case "page-files":
      gotoLibraryPage(Number(target.dataset.page));
      break;
    case "clear-selection":
      state.selected.clear();
      if (state.view === "library") {
        renderLibraryBulkbar();
        renderLibraryList();
      }
      break;
    case "bulk-search":
      startBatchFromSelection();
      break;
    case "bulk-apply":
      openBatchApplyDialog();
      break;
    case "bulk-reset":
      openBulkResetConfirm();
      break;
    case "bulk-archive":
      openBulkArchiveConfirm();
      break;
    case "apply-all":
      openBatchApplyAllDialog();
      break;
    case "cleanup-orphans":
      openCleanupOrphansDialog();
      break;
    case "quick-search":
      quickSearchFile(Number(target.dataset.fileId));
      break;
    case "open-file":
    case "open-work-file": {
      const id = Number(target.dataset.fileId);
      if (Number.isInteger(id) && id > 0) openFileDrawer(id);
      break;
    }
    case "cancel-job":
      cancelJob(target.dataset.jobId);
      break;
    case "delete-root":
      openDeleteRootConfirm(target.dataset.rootId);
      break;
    case "refresh-works":
    case "retry-works":
      loadWorks({ showSkeleton: true });
      break;
    case "retry-missing-covers":
      retryMissingCovers();
      break;
    case "sync-nfo-tags":
      syncNfoTags();
      break;
    case "normalize-series-titles":
      normalizeSeriesTitles();
      break;
    case "scrape-actor-images":
      scrapeActorImages();
      break;
    case "export-actor-artwork":
      exportActorArtwork();
      break;
    case "clear-works-search":
      clearWorksSearch();
      break;
    case "page-works":
      gotoWorksPage(Number(target.dataset.page));
      break;
    case "go-library":
      navigateTo("library");
      break;
    case "go-dashboard":
      navigateTo("dashboard");
      break;
    case "go-works":
      navigateTo("works");
      break;
    case "retry-settings":
      if (!state.settingsReqInFlight) {
        state.settings.error = null;
        state.settings.loading = true;
        state.settings.loaded = false;
        renderSettingsView();
        loadSettingsData();
      }
      break;
    case "settings-reset":
      resetSettingsDraft();
      break;
    default:
      break;
  }
}

function onViewChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.matches("[data-select-file]")) {
    const key = target.dataset.selectFile;
    if (!key) return;
    if (target.checked) state.selected.add(key);
    else state.selected.delete(key);
    if (state.view === "library") {
      renderLibraryList();
      renderLibraryBulkbar();
    }
    return;
  }
  if (target.matches("[data-select-page]")) {
    const key = currentLibraryFilterKey();
    const items = state.files.key === key ? asArray(state.files.items) : [];
    for (const file of items) {
      const k = fileKey(file);
      if (!k) continue;
      if (target.checked) state.selected.add(k);
      else state.selected.delete(k);
    }
    if (state.view === "library") {
      renderLibraryList();
      renderLibraryBulkbar();
    }
  }
}

async function openFileTarget(target) {
  const fileId = state.drawer.fileId;
  if (fileId === null || state.drawer.openTarget) return;
  state.drawer.openTarget = target;
  try {
    const data = await api(`/api/files/${encodeURIComponent(fileId)}/open`, {
      method: "POST",
      body: { target },
      timeoutMs: 20000,
    });
    if (!data?.ok) throw new Error("服务未确认打开操作。");
    toast(target === "folder" ? "已打开影片所在文件夹。" : "已用系统默认播放器打开影片。", "success");
  } catch (error) {
    toast(`打开失败：${errorMessage(error)}`, "error");
  } finally {
    state.drawer.openTarget = null;
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

async function handleDrawerCoverUpload(input) {
  const file = input?.files?.[0] || null;
  if (input) input.value = "";
  if (!file) return;
  const d = state.drawer;
  const id = d.fileId;
  if (id === null || d.busy || d.searching) return;
  if (!file.type || !file.type.startsWith("image/") || file.type === "image/svg+xml") {
    toast("请选择 JPEG、PNG、WebP、GIF 或 AVIF 图片。", "warning");
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    toast("图片不能超过 8MB。", "warning");
    return;
  }
  d.busy = "cover";
  d.actionError = null;
  renderDrawer();
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const data = await api(`/api/files/${encodeURIComponent(id)}/cover`, {
      method: "POST",
      body: { dataUrl },
      timeoutMs: 30000,
    });
    if (state.drawer.fileId === id) {
      state.drawer.detail = data;
      state.drawer.busy = null;
      state.drawer.actionError = null;
    }
    renderDrawer();
    toast("自定义封面已更新。", "success");
    scheduleMutationRefresh();
  } catch (error) {
    if (state.drawer.fileId === id) {
      state.drawer.busy = null;
      state.drawer.actionError = errorMessage(error, "上传封面失败");
    }
    renderDrawer();
    toast(`上传封面失败：${errorMessage(error)}`, "error");
  }
}

async function clearDrawerCover() {
  const d = state.drawer;
  const id = d.fileId;
  if (id === null || d.busy || d.searching) return;
  d.busy = "cover";
  d.actionError = null;
  renderDrawer();
  try {
    const data = await api(`/api/files/${encodeURIComponent(id)}/cover`, { method: "DELETE", timeoutMs: 20000 });
    if (state.drawer.fileId === id) {
      state.drawer.detail = data;
      state.drawer.busy = null;
      state.drawer.actionError = null;
    }
    renderDrawer();
    toast("自定义封面已清除。", "info");
    scheduleMutationRefresh();
  } catch (error) {
    if (state.drawer.fileId === id) {
      state.drawer.busy = null;
      state.drawer.actionError = errorMessage(error, "清除封面失败");
    }
    renderDrawer();
    toast(`清除封面失败：${errorMessage(error)}`, "error");
  }
}

function onDrawerClick(event) {
  const source = event.target instanceof Element ? event.target : null;
  const target = source ? source.closest("[data-action]") : null;
  const root = $("drawer-root");
  if (!target || !root || !root.contains(target)) return;
  switch (target.dataset.action) {
    case "close-drawer":
      closeDrawer();
      break;
    case "retry-drawer":
      if (state.drawer.fileId !== null) {
        state.drawer.error = null;
        loadDrawerDetail(state.drawer.fileId);
      }
      break;
    case "drawer-search-default":
      startDrawerSearch();
      break;
    case "cancel-drawer-search":
      cancelDrawerSearch();
      break;
    case "select-candidate":
      selectCandidate(Number(target.dataset.index));
      break;
    case "toggle-candidate-source": {
      const source = asText(target.dataset.source);
      if (!source) break;
      const collapsed = state.drawer.collapsedSources instanceof Set ? state.drawer.collapsedSources : new Set();
      state.drawer.collapsedSources = collapsed;
      if (collapsed.has(source)) collapsed.delete(source);
      else collapsed.add(source);
      renderDrawer();
      break;
    }
    case "toggle-nfo":
      state.drawer.nfoExpanded = !state.drawer.nfoExpanded;
      renderDrawer();
      break;
    case "copy-nfo":
      copyNfo();
      break;
    case "open-reset-confirm":
      openResetConfirm();
      break;
    case "apply-file":
      applyCurrentFile();
      break;
    case "open-video":
      openFileTarget("file");
      break;
    case "open-folder":
      openFileTarget("folder");
      break;
    case "upload-cover":
      $("drawer-cover-input")?.click();
      break;
    case "clear-cover":
      clearDrawerCover();
      break;
    case "ignore-file":
      ignoreCurrentFile();
      break;
    case "archive-file":
      openArchiveFileConfirm();
      break;
    default:
      break;
  }
}

function onDrawerSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.id === "drawer-search-form") {
    event.preventDefault();
    startDrawerSearch();
  } else if (form.id === "import-url-form") {
    event.preventDefault();
    importManualUrl();
  }
}

function onDrawerInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "drawer-search-input") {
    state.drawer.query = target.value;
  } else if (target.id === "drawer-import-input") {
    state.drawer.importUrl = target.value;
    if (state.drawer.importError) {
      state.drawer.importError = null;
      const errEl = $("drawer-import-error");
      if (errEl) {
        errEl.hidden = true;
        errEl.textContent = "";
      }
    }
  }
}

function onModalClick(event) {
  const source = event.target instanceof Element ? event.target : null;
  const target = source ? source.closest("[data-action]") : null;
  const root = $("modal-root");
  if (!target || !root || !root.contains(target)) return;
  if (target.dataset.action === "close-modal") closeModal();
  else if (target.dataset.action === "modal-confirm") confirmModalAction();
}

function onModalSubmit(event) {
  const form = event.target;
  if (form instanceof HTMLFormElement && form.id === "add-root-form") {
    event.preventDefault();
    handleAddRootSubmit();
  } else if (form instanceof HTMLFormElement && form.id === "batch-apply-form") {
    event.preventDefault();
    confirmBatchApplyModal();
  } else if (form instanceof HTMLFormElement && form.id === "batch-fetch-form") {
    event.preventDefault();
    handleBatchFetchSubmit();
  } else if (form instanceof HTMLFormElement && form.id === "ck-login-form") {
    event.preventDefault();
    handleCkLoginSubmit();
  } else if (form instanceof HTMLFormElement && form.id === "gvwiki-settings-form") {
    event.preventDefault();
    handleGvwikiSettingsSubmit();
  }
}

function onModalInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "add-root-path" && state.modal && state.modal.type === "add-root") {
    state.modal.path = target.value;
    if (state.modal.error) {
      state.modal.error = null;
      const errEl = $("modal-error");
      if (errEl) {
        errEl.hidden = true;
        const content = errEl.querySelector(".inline-alert-content");
        if (content) content.textContent = "";
      }
    }
  }
}

function onModalChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "add-root-scan" && state.modal && state.modal.type === "add-root") {
    state.modal.scanAfter = target.checked;
  }
}

function onBatchClick(event) {
  const source = event.target instanceof Element ? event.target : null;
  const target = source ? source.closest("[data-action]") : null;
  if (!target) return;
  const action = target.dataset.action;
  if (action === "toggle-batch-dock") {
    state.batchDockOpen = !state.batchDockOpen;
    renderBatchDock();
  } else if (action === "cancel-batch") cancelBatch();
  else if (action === "dismiss-batch") dismissBatch();
  else if (action === "batch-view-library") {
    dismissBatch();
    navigateTo("library");
  }
}

function handleJobPillClick() {
  if (state.view === "dashboard") {
    $("dashboard-jobs-region")?.scrollIntoView({ behavior: "smooth", block: "center" });
  } else {
    navigateTo("dashboard");
    setTimeout(() => {
      $("dashboard-jobs-region")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 420);
  }
}

function onGlobalKeydown(event) {
  if (event.key === "Escape") {
    if (state.directoryPicker) {
      event.preventDefault();
      closeDirectoryPicker(null);
      return;
    }
    if (state.modal) {
      if (!state.modal.busy) {
        event.preventDefault();
        closeModal();
      }
      return;
    }
    if (document.body.classList.contains("sidebar-open")) {
      event.preventDefault();
      closeSidebar();
      return;
    }
    if (state.drawer.fileId !== null) {
      event.preventDefault();
      closeDrawer();
    }
    return;
  }
  if (event.key !== "Tab") return;
  const dialog = getTopDialog();
  if (!dialog) return;
  const focusables = Array.from(
    dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'),
  ).filter((node) => !node.hidden && node.getClientRects().length > 0 && !node.closest("[inert]"));
  if (!focusables.length) {
    event.preventDefault();
    dialog.focus({ preventScroll: true });
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || !dialog.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !dialog.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

function bindGlobalEvents() {
  window.addEventListener("hashchange", handleRoute);
  window.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener("beforeunload", (event) => {
    if (isSettingsDirty()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  $("menu-toggle")?.addEventListener("click", () => {
    if (document.body.classList.contains("sidebar-open")) closeSidebar();
    else openSidebar();
  });
  $("sidebar-backdrop")?.addEventListener("click", closeSidebar);
  $("sidebar")?.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest(".nav-item")) closeSidebar();
  });
  $("topbar-job-pill")?.addEventListener("click", handleJobPillClick);
  $("topbar-health")?.addEventListener("click", handleHealthClick);
  $("brand-logo")?.addEventListener("click", openEasterEgg);
  $("view")?.addEventListener("click", onViewClick);
  $("view")?.addEventListener("change", onViewChange);
  $("drawer-root")?.addEventListener("click", onDrawerClick);
  $("drawer-root")?.addEventListener("submit", onDrawerSubmit);
  $("drawer-root")?.addEventListener("input", onDrawerInput);
  $("modal-root")?.addEventListener("click", onModalClick);
  $("modal-root")?.addEventListener("submit", onModalSubmit);
  $("modal-root")?.addEventListener("input", onModalInput);
  $("modal-root")?.addEventListener("change", onModalChange);
  $("batch-dock")?.addEventListener("click", onBatchClick);
}

function init() {
  bindGlobalEvents();
  state.files.limit = readStoredPageSize("files", FILES_PAGE_SIZES, FILES_LIMIT);
  state.works.limit = readStoredPageSize("works", WORKS_PAGE_SIZES, WORKS_LIMIT);
  updateChrome();
  const rawView = String(location.hash || "").replace(/^#\/?/, "").split("?")[0].trim().toLowerCase();
  if (!location.hash || !VIEW_META[rawView]) {
    history.replaceState(null, "", "#/dashboard");
  }
  handleRoute();
  refreshJobsSnapshot();
}

init();
