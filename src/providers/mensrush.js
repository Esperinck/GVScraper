// Men's Rush.TV（mensrush.tv）公开页面适配器。仅使用 Node 内置能力。
//
// 实测（2026-12，无需登录）：
// - 入口 https://www.mensrush.tv/ 是 18 岁确认页；直接请求 /top.php 即可，无需 cookie。
// - 搜索：GET /list.php?keyword=<关键词>&page=<0 起页号>，服务端渲染，每页 42 项；
//   结果卡片为 section.movie_lists > div.movie_box > a[href="single.php?id=<ID>"]，
//   锚点内含封面 <img> 与标题 <p>。分页链接文字为「次へ」，页码从 0 开始。
// - 详情：GET /single.php?id=<ID>；ID 形如 MR-KR2430_DL、GT-2863_DL，带 _DL 后缀且大小写不敏感；
//   缺少 _DL 或未知 ID 时页面只返回「商品がありません。」。
// - 公开字段：标题、再生時間（分）、ビデオサイズ、モデル（list.php?mid=）、
//   メーカー（list.php?maid=）、ジャンル（list.php?geid=）、作品詳細、封面与作品ダイジェスト图。
// - 站点不公开发行日、系列、导演、评分；详情 h2 的长标题会被截断成约 35 字 +「⋯」。
//   这些缺口保持空值并在 raw 标注，不编造。
// - 检索只走公开页面，不处理会员登录、付费播放地址或下载地址。

export const info = Object.freeze({
  id: "mensrush",
  name: "Men's Rush.TV",
  homepage: "https://www.mensrush.tv/",
  description:
    "Men's Rush.TV（メンズラッシュ）官方配信站：公开搜索 list.php?keyword=... 与详情 single.php?id=...，解析作品编号、标题、时长、厂牌（メーカー）、演员、标签、简介、封面与样例图；发行日、系列、导演、评分未公开。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.mensrush.tv", "mensrush.tv"]),
  // 站点自有厂牌「メンズラッシュ」（MR-KR / MR-ON / MR-NK / MR-TK）与 GET-film（GT、TOU）。
  // ACM 是 Achilles Matrix（官网 slug 写作 AXVN，站内商品 ID 形如 ACM-022_DL）。
  // 其他代销厂牌（JUS / CAPY / GONA / HAR / FANS 等）各有官方站，默认不纳入路由以免重复请求。
  codePrefixes: Object.freeze(["MR", "GT", "TOU", "RSA", "CAPY", "BOB", "ACM"]),
  titleKeywords: Object.freeze(["メンズラッシュ", "Men's Rush", "Men's Rush.TV", "mensrush", "GET-film", "ゲットフィルム"]),
  // 站内搜索按商品 ID 子串匹配（ACM-022_DL），紧凑写法 ACM022 查不到；
  // 连字符兜底对所有来源统一生效（见 service._searchProvider）。
});

const DEFAULT_BASE_URL = "https://www.mensrush.tv";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;
const ID_RE = /^[A-Z0-9][A-Z0-9_-]{1,63}$/;
const DEFAULT_LIMIT = 8;
const MAX_RESULTS = 100;
const MAX_SEARCH_PAGES = 3;
const TITLE_ELLIPSIS_RE = /[…⋯]\s*$/u;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  laquo: "«",
  raquo: "»",
  middot: "·",
  times: "×",
  divide: "÷",
  plusmn: "±",
  yen: "¥",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  bull: "•",
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, ref) => {
    if (ref[0] === "#") {
      const hex = ref[1] === "x" || ref[1] === "X";
      const codePoint = Number.parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10);
      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[ref.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

function stripInvisible(value) {
  return String(value ?? "").replace(/[\u200b-\u200d\ufeff]/g, "");
}

function collapseWhitespace(value) {
  return stripInvisible(String(value ?? "").replace(/\u00a0/g, " ")).replace(/\s+/g, " ").trim();
}

function stripComments(html) {
  return String(html ?? "").replace(/<!--[\s\S]*?-->/g, "");
}

function htmlToText(fragment) {
  const cleaned = stripComments(fragment).replace(
    /<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    " ",
  );
  return collapseWhitespace(decodeEntities(cleaned.replace(/<[^>]*>/g, " ")));
}

function getAttribute(attrs, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, "i");
  const match = pattern.exec(String(attrs ?? ""));
  if (!match) return "";
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

function safeUrl(value, baseUrl) {
  try {
    return new URL(String(value ?? "").trim(), baseUrl);
  } catch {
    return null;
  }
}

function resolveHttpUrl(value, baseUrl) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const url = safeUrl(raw, baseUrl);
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.href : "";
}

function extractAnchors(fragment) {
  const anchors = [];
  const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(stripComments(fragment))) !== null) {
    const attrs = match[1];
    anchors.push({
      attrs,
      html: match[2],
      href: getAttribute(attrs, "href"),
      text: htmlToText(match[2]),
    });
  }
  return anchors;
}

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

// ---------- 番号与 URL ----------

// “gt-2863_dl”“GT-2863”“ＧＴ－２８６３”统一为站内番号写法 “GT-2863”。
export function normalizeCode(productCode) {
  let code = stripInvisible(String(productCode ?? "").normalize("NFKC")).trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  code = code.replace(/[\s\u3000]+/g, "").replace(/[‐‑‒–—―−ー]/g, "-");
  return code.toUpperCase();
}

// 站内 single.php 只认带 _DL 的 ID；站内 ID 大小写不敏感，统一大写保存。
function canonicalId(rawId) {
  const code = normalizeCode(rawId);
  if (!code) return "";
  return code.endsWith("_DL") ? code : `${code}_DL`;
}

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Men's Rush.TV 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Men's Rush.TV 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function listUrlFor(keyword, page, baseUrl) {
  const url = new URL("/list.php", baseUrl);
  url.searchParams.set("keyword", keyword);
  if (page > 0) url.searchParams.set("page", String(page));
  return url.href;
}

function detailUrlFor(productId, baseUrl) {
  const url = new URL("/single.php", baseUrl);
  url.searchParams.set("id", productId);
  return url.href;
}

function parseDetailRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || value.code || "";
  if (typeof value !== "string") throw new TypeError("Men's Rush.TV 需要作品编号或详情页 URL 字符串");
  const trimmed = value.trim();
  if (!trimmed) throw new Error("Men's Rush.TV 需要作品编号或详情页 URL");

  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/") || /single\.php/i.test(trimmed);
  let productId = trimmed;
  if (looksLikeUrl) {
    const url = safeUrl(trimmed, baseUrl);
    if (!url) throw new Error(`无效的 Men's Rush.TV 详情页 URL：${trimmed}`);
    if (!supportsUrl(url.href)) {
      throw new Error("仅支持 www.mensrush.tv / mensrush.tv 域名的 Men's Rush.TV 详情页");
    }
    if (!/^\/single\.php$/i.test(url.pathname)) {
      throw new Error("仅支持 /single.php?id=<商品ID> 形式的 Men's Rush.TV 详情页 URL");
    }
    productId = String(url.searchParams.get("id") ?? "").trim();
    if (!productId) throw new Error("Men's Rush.TV 详情页 URL 缺少 id 参数");
  }

  const canonical = canonicalId(productId);
  if (!canonical || !ID_RE.test(canonical)) {
    throw new Error(`无效的 Men's Rush.TV 商品编号：${productId}`);
  }
  return canonical;
}

// ---------- 列表页 ----------

function extractListItems(html, baseUrl) {
  const works = [];
  const seen = new Set();
  const sectionPattern = /<section\b[^>]*class\s*=\s*["'][^"']*\bmovie_lists\b[^"']*["'][^>]*>([\s\S]*?)<\/section>/gi;
  const cleanHtml = stripComments(html);
  let sectionMatch;
  while ((sectionMatch = sectionPattern.exec(cleanHtml)) !== null) {
    const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let anchorMatch;
    while ((anchorMatch = anchorPattern.exec(sectionMatch[1])) !== null) {
      const attrs = anchorMatch[1];
      const link = safeUrl(getAttribute(attrs, "href"), baseUrl);
      if (!link || !/\/single\.php$/i.test(link.pathname)) continue;
      const externalId = canonicalId(link.searchParams.get("id") ?? "");
      if (!externalId || !ID_RE.test(externalId) || seen.has(externalId)) continue;

      const inner = anchorMatch[2];
      const imgMatch = /<img\b([^>]*)>/i.exec(inner);
      const imgAttrs = imgMatch ? imgMatch[1] : "";
      let imageSrc = getAttribute(imgAttrs, "src");
      if (!imageSrc || /^data:/i.test(imageSrc)) {
        imageSrc = getAttribute(imgAttrs, "data-src") || getAttribute(imgAttrs, "data-original");
      }
      const pMatch = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(inner);
      const title = pMatch ? htmlToText(pMatch[1]) : collapseWhitespace(getAttribute(imgAttrs, "alt"));
      if (!title) continue;

      seen.add(externalId);
      works.push({
        source: info.id,
        externalId,
        sourceUrl: detailUrlFor(externalId, baseUrl),
        code: normalizeCode(externalId),
        title,
        originalTitle: title,
        plot: "",
        releaseDate: null,
        runtime: null,
        studio: "",
        label: "",
        series: "",
        director: "",
        rating: null,
        coverUrl: resolveHttpUrl(imageSrc, baseUrl),
        fanartUrl: "",
        sampleImages: [],
        actors: [],
        tags: [],
        raw: { productId: externalId, rawTitle: title, listOnly: true },
      });
    }
  }
  return works;
}

// 分页「次へ」链接的页码；没有下一页返回 null。
function findNextPage(html, currentPage, baseUrl) {
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const cleanHtml = stripComments(html);
  let nextPage = null;
  let match;
  while ((match = anchorPattern.exec(cleanHtml)) !== null) {
    const text = htmlToText(match[2]);
    if (!text.startsWith("次")) continue;
    const link = safeUrl(getAttribute(match[1], "href"), baseUrl);
    if (!link || !/\/list\.php$/i.test(link.pathname)) continue;
    const page = Number(link.searchParams.get("page"));
    if (!Number.isInteger(page) || page <= currentPage) continue;
    if (nextPage === null || page < nextPage) nextPage = page;
  }
  return nextPage;
}

// ---------- 详情页 ----------

function extractDetailTitle(html) {
  const match = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetail_title\b[^"']*["'][^>]*>[\s\S]*?<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(
    html,
  );
  return match ? htmlToText(match[1]) : "";
}

function extractFieldBlock(html) {
  const startMatch = /<div\b[^>]*class\s*=\s*["'][^"']*\bmovie_detail\b[^"']*["'][^>]*>/i.exec(html);
  if (!startMatch) return "";
  const start = startMatch.index;
  const plotMatch = /<h3\b[^>]*>\s*作品詳細\s*<\/h3>/i.exec(html.slice(start));
  const end = plotMatch ? start + plotMatch.index : Math.min(html.length, start + 6000);
  return html.slice(start, end);
}

function parseRuntime(text) {
  const value = String(text ?? "").normalize("NFKC");
  const minutes = /(\d+)\s*分/.exec(value);
  if (minutes) {
    const number = Number(minutes[1]);
    return number > 0 ? number : null;
  }
  const hours = /(\d+(?:\.\d+)?)\s*時間/.exec(value);
  if (hours) {
    const number = Math.round(Number(hours[1]) * 60);
    return number > 0 ? number : null;
  }
  return null;
}

function extractPlot(html) {
  const startMatch = /<h3\b[^>]*>\s*作品詳細\s*<\/h3>/i.exec(html);
  if (!startMatch) return "";
  const rest = html.slice(startMatch.index + startMatch[0].length);
  const endMatch = /<h3\b[^>]*>\s*作品ダイジェスト\s*<\/h3>/i.exec(rest);
  let region = endMatch ? rest.slice(0, endMatch.index) : rest.slice(0, 20000);
  region = stripComments(region).replace(/<p>\s*<font[^>]*>\s*作品の検索には[\s\S]*?<\/p>/gi, "");
  region = region.replace(/\r\n?/g, "\n");
  region = region.replace(/<br\b[^>]*>/gi, "\n");
  region = region.replace(/<\/p\s*>/gi, "\n\n");
  region = region.replace(/<[^>]*>/g, "");
  const lines = decodeEntities(region)
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function extractCoverUrl(html, baseUrl) {
  const match = /<div\b[^>]*class\s*=\s*["'][^"']*\bplayer\b[^"']*["'][^>]*>[\s\S]*?<img\b([^>]*)>/i.exec(html);
  if (!match) return "";
  const attrs = match[1];
  let src = getAttribute(attrs, "src");
  if (!src || /^data:/i.test(src)) src = getAttribute(attrs, "data-src") || getAttribute(attrs, "data-original");
  return resolveHttpUrl(src, baseUrl);
}

function extractSampleImages(html, baseUrl) {
  const digestAt = html.indexOf("<h3>作品ダイジェスト</h3>");
  const region = digestAt >= 0 ? html.slice(digestAt) : html;
  const urls = [];
  const pattern = /<a\b([^>]*)>/gi;
  let match;
  while ((match = pattern.exec(region)) !== null) {
    const attrs = match[1];
    if (!/\bglightbox\b/i.test(attrs)) continue;
    if (!/data-gallery\s*=/i.test(attrs)) continue;
    const href = resolveHttpUrl(getAttribute(attrs, "href"), baseUrl);
    if (href && !urls.includes(href)) urls.push(href);
  }
  return urls;
}

function parseDetailHtml(html, productId, baseUrl) {
  if (/商品がありません/.test(html)) {
    throw new Error(`Men's Rush.TV 未找到作品：${normalizeCode(productId)}`);
  }
  const rawTitle = extractDetailTitle(html);
  if (!rawTitle) throw new Error(`Men's Rush.TV 详情页无法识别标题：${normalizeCode(productId)}`);
  const title = rawTitle;
  // 站点截断的长标题约 35 字并以「⋯」结尾；短标题结尾的省略号按正常标题处理。
  const titleTruncated = title.length >= 30 && TITLE_ELLIPSIS_RE.test(title);

  const block = extractFieldBlock(html);
  const fieldText = htmlToText(block);

  let studio = "";
  let series = "";
  const actorNames = [];
  const tagNames = [];
  for (const anchor of extractAnchors(block)) {
    const link = safeUrl(anchor.href, baseUrl);
    if (!link) continue;
    if (link.searchParams.has("mid")) pushUnique(actorNames, anchor.text);
    else if (link.searchParams.has("maid")) {
      if (!studio) studio = anchor.text;
    } else if (link.searchParams.has("seid") || link.searchParams.has("sid")) {
      if (!series) series = anchor.text;
    } else if (link.searchParams.has("geid")) pushUnique(tagNames, anchor.text);
  }

  const runtimeMatch = /再生時間[（(]ページ数[）)]\s*[:：]\s*([^<]+)/i.exec(block);
  const runtime = runtimeMatch ? parseRuntime(runtimeMatch[1]) : parseRuntime(fieldText);
  const sizeMatch = /ビデオサイズ\s*[:：]\s*([0-9]+\s*[×xX]\s*[0-9]+)/.exec(block);
  const sampleImages = extractSampleImages(html, baseUrl);

  return {
    source: info.id,
    externalId: productId,
    sourceUrl: detailUrlFor(productId, baseUrl),
    code: normalizeCode(productId),
    title,
    originalTitle: title,
    plot: extractPlot(html),
    // 公开详情页没有发行日、系列、导演、评分字段。
    releaseDate: null,
    runtime,
    studio,
    label: "",
    series,
    director: "",
    rating: null,
    coverUrl: extractCoverUrl(html, baseUrl),
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    actors: actorNames.map((name) => ({ name })),
    tags: tagNames,
    raw: {
      productId,
      rawTitle,
      titleTruncated,
      maker: studio,
      videoSize: sizeMatch ? collapseWhitespace(sizeMatch[1]) : "",
      detailRestricted: !block,
    },
  };
}

// ---------- 排序 ----------

function fold(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function compact(value) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

// 站内搜索已按关键词命中（番号、演员、厂牌、标签等）；这里只把编号/标题精确命中提前，其余保持站内顺序。
function relevanceScore(work, query) {
  const q = fold(query);
  const qCompact = compact(query);
  if (!qCompact) return 0;
  const qCodeCompact = compact(normalizeCode(query));
  const rawCompact = compact(work.externalId);
  const codeCompact = compact(work.code);
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;

  if (fold(work.externalId) === q || (rawCompact === qCompact && qCompact.length >= 3)) score += 1200;
  else if (qCodeCompact && (codeCompact === qCompact || codeCompact === qCodeCompact)) score += 1100;
  else if (
    qCompact.length >= 3 &&
    /^[a-z0-9-]+$/.test(qCompact) &&
    (codeCompact.startsWith(qCompact) || rawCompact.startsWith(qCompact))
  ) {
    score += 600;
  }

  if (title) {
    if (title === q || titleCompact === qCompact) score += 900;
    else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 700;
    else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 500;
  }
  return score;
}

function rankWorks(works, query) {
  return works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
}

function cloneWork(work) {
  return structuredClone(work);
}

function normalizeLimit(value) {
  if (value === undefined) return DEFAULT_LIMIT;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(Math.floor(number), MAX_RESULTS);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("Men's Rush.TV 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("Men's Rush.TV 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("Men's Rush.TV 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `mensrush:${baseUrl}:${kind}:${id}`;

  async function request(url) {
    const run = queue.then(async () => {
      if (lastFinishedAt !== null) {
        const remaining = delayMs - (performance.now() - lastFinishedAt);
        if (remaining > 0) await sleep(remaining);
      }
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: {
            "User-Agent": userAgent,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ja,en;q=0.8",
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response || typeof response.text !== "function") {
          throw new Error("Men's Rush.TV 请求失败：响应无效");
        }
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`Men's Rush.TV 请求失败：HTTP ${response.status}${detail}`);
          error.status = response.status;
          throw error;
        }
        return await response.text();
      } finally {
        lastFinishedAt = performance.now();
      }
    });
    // 队列只负责串行与间隔，错误仍由调用方的 Promise 处理。
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function fetchDetail(ref) {
    const productId = parseDetailRef(ref, baseUrl);
    const key = cacheKey("detail", productId);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(detailUrlFor(productId, baseUrl));
    const work = parseDetailHtml(html, productId, baseUrl);
    cache.set(key, work);
    return cloneWork(work);
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : String(query).trim();
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : DEFAULT_LIMIT);
    if (!keyword || max === 0) return [];

    const summaries = [];
    const seen = new Set();
    const visitedPages = new Set();
    let page = 0;
    let fetchedPages = 0;
    while (summaries.length < max && fetchedPages < MAX_SEARCH_PAGES && !visitedPages.has(page)) {
      visitedPages.add(page);
      const key = cacheKey("list", `${keyword}:${page}`);
      let pageData = cache.get(key);
      if (!pageData) {
        const html = await request(listUrlFor(keyword, page, baseUrl));
        pageData = {
          items: extractListItems(html, baseUrl),
          nextPage: findNextPage(html, page, baseUrl),
        };
        cache.set(key, pageData);
      }
      for (const item of pageData.items) {
        if (seen.has(item.externalId)) continue;
        seen.add(item.externalId);
        summaries.push(item);
      }
      fetchedPages += 1;
      if (summaries.length >= max || pageData.nextPage === null) break;
      page = pageData.nextPage;
    }

    const top = rankWorks(summaries, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        // 补全剧情、时长、演员、厂牌与剧照；详情失败时仍保留列表页可用线索。
        const detail = await fetchDetail(summary.externalId);
        if (detail.raw && detail.raw.titleTruncated && summary.title) {
          // 详情 h2 长标题被截断时，用列表页上的完整标题补全。
          const prefix = detail.title.replace(TITLE_ELLIPSIS_RE, "");
          if (prefix && summary.title.length > detail.title.length && summary.title.startsWith(prefix)) {
            detail.title = summary.title;
            detail.originalTitle = summary.title;
            detail.raw.titleRecoveredFromList = true;
          }
        }
        works.push(detail);
      } catch (error) {
        const fallback = cloneWork(summary);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        works.push(fallback);
      }
    }
    return works;
  }

  return { info, supportsUrl, search, fetchDetail };
}
